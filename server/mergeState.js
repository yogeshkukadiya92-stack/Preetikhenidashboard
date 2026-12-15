// Compare JSON without relying on PostgreSQL's JSONB property order.
const fingerprint = value => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
const equal = (a, b) => fingerprint(a) === fingerprint(b);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
export class StateConflict extends Error {
  constructor() { super('This record changed elsewhere. Your changes have not been synced.'); }
}

// Rows without stable IDs (including legacy array rows) are a multiset.
// Apply only the local insertions and removals, preserving unrelated remote rows.
function mergeRows(base, local, remote) {
  // Visit, session and form edits can change different fields on the same row.
  const keyed = rows => rows.every(row => record(row) && typeof row.id === 'string' && row.id)
    && new Set(rows.map(row => row.id)).size === rows.length;
  if ([base, local, remote].every(keyed)) {
    const index = rows => Object.fromEntries(rows.map(row => [row.id, row]));
    const before = index(base), after = index(local), current = index(remote);
    for (const row of local) {
      if (!Object.hasOwn(before, row.id) && Object.hasOwn(current, row.id) && !equal(row, current[row.id])) throw new StateConflict();
    }
    const merged = mergeState(before, after, current);
    const ids = new Set([...local, ...remote].map(row => row.id));
    return [...ids].filter(id => Object.hasOwn(merged, id)).map(id => merged[id]);
  }
  const counts = rows => {
    const map = new Map();
    for (const row of rows) {
      const key = fingerprint(row);
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  };
  const before = counts(base), after = counts(local), current = counts(remote);
  const removed = new Map();
  const added = new Map();
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(key) || 0, now = after.get(key) || 0, other = current.get(key) || 0;
    if (was === now) continue;
    if (other !== was && other !== now) throw new StateConflict();
    if (other === now) {
      if (now < was && local.some(row => !before.has(fingerprint(row)) && !current.has(fingerprint(row)))) throw new StateConflict();
      continue;
    }
    if (now < was) removed.set(key, was - now);
    else added.set(key, now - was);
  }
  const take = (map, row) => {
    const key = fingerprint(row);
    if (!map.get(key)) return false;
    map.set(key, map.get(key) - 1);
    return true;
  };
  const kept = remote.filter(row => !take(removed, row));
  const inserts = local.filter(row => take(added, row));
  for (const row of inserts) {
    if (!record(row)) continue;
    const id = row.id || row.invoice || (row.name && row.clientId);
    if (id && kept.some(item => (item?.id || item?.invoice || item?.clientId) === id)) throw new StateConflict();
  }
  return [...inserts, ...kept];
}

export function mergeState(base, local, remote) {
  if (equal(local, remote) || equal(local, base)) return remote;
  if (equal(base, remote)) return local;
  if (Array.isArray(local) && Array.isArray(remote) && (base == null || Array.isArray(base))) {
    return mergeRows(base ?? [], local, remote);
  }
  if (record(local) && record(remote) && (base == null || record(base))) {
    const output = { ...remote };
    for (const key of new Set([...Object.keys(base ?? {}), ...Object.keys(local)])) {
      const read = obj => obj && Object.hasOwn(obj, key) ? obj[key] : undefined;
      const merged = key === 'updatedAt' && typeof read(local) === 'string' && typeof read(remote) === 'string'
        ? [read(local), read(remote)].sort().at(-1) : mergeState(read(base), read(local), read(remote));
      if (merged === undefined) delete output[key];
      else Object.defineProperty(output, key, { value: merged, enumerable: true, configurable: true, writable: true });
    }
    return output;
  }
  throw new StateConflict();
}

export async function persistState(db, branch, key, base, value) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { rows } = await db.query('SELECT value FROM app_state WHERE branch=$1 AND key=$2', [branch, key]);
    const merged = rows.length ? mergeState(base, value, rows[0].value) : value;
    const params = [branch, key, JSON.stringify(merged)];
    const result = rows.length
      ? await db.query('UPDATE app_state SET value=$3::jsonb, updated_at=now() WHERE branch=$1 AND key=$2 AND value=$4::jsonb', [...params, JSON.stringify(rows[0].value)])
      : await db.query('INSERT INTO app_state (branch,key,value) VALUES ($1,$2,$3::jsonb) ON CONFLICT DO NOTHING', params);
    if (result.rowCount) return merged;
  }
  throw new StateConflict();
}
