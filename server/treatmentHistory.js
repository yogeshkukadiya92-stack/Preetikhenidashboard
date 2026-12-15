export const isTreatmentKey = key => /^moms-pathshala:.+:(Treatment Plans:rows|treatment-templates):v2$/.test(key);

export function saveTreatments(pool, branch, key, value, expected, fallback, linked = []) {
  return saveLinkedRows(pool, branch, key, value, expected, linked, fallback ?? []);
}

export function saveVisitPayment(pool, branch, key, value, expected, journey) {
  return saveLinkedRows(pool, branch, key, value, expected, [journey]);
}

async function saveLinkedRows(pool, branch, key, value, expected, linked, historyFallback) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Serialize the first insert too, when there is no row to lock yet.
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const { rows } = await db.query(
      'SELECT value, value = $3::jsonb AS matches FROM app_state WHERE branch=$1 AND key=$2 FOR UPDATE',
      [branch, key, JSON.stringify(expected ?? null)]);
    if (expected !== undefined && (rows.length ? !rows[0].matches : expected !== null)) {
      await db.query('ROLLBACK');
      return false;
    }
    // All linked records must agree, even when another workstation edits one.
    for (const change of linked) {
      const params = [branch, change.key, JSON.stringify(change.value)];
      const result = change.expected === null
        ? await db.query('INSERT INTO app_state (branch,key,value) VALUES ($1,$2,$3::jsonb) ON CONFLICT DO NOTHING', params)
        : await db.query('UPDATE app_state SET value=$3::jsonb, updated_at=now() WHERE branch=$1 AND key=$2 AND value=$4::jsonb',
          [...params, JSON.stringify(change.expected)]);
      if (!result.rowCount) {
        await db.query('ROLLBACK');
        return false;
      }
    }
    if (historyFallback !== undefined) {
      const before = rows[0]?.value ?? historyFallback;
      // EXCEPT ALL accounts for repeated, identical rows. JSONB ignores object key order.
      await db.query(`INSERT INTO treatment_history (branch, key, entry)
        SELECT $1, $2, removed.item FROM (
          SELECT jsonb_array_elements($3::jsonb) AS item
          EXCEPT ALL SELECT jsonb_array_elements($4::jsonb)
        ) removed`, [branch, key, JSON.stringify(before), JSON.stringify(value)]);
    }
    await db.query(`INSERT INTO app_state (branch,key,value) VALUES ($1,$2,$3::jsonb)
      ON CONFLICT (branch,key) DO UPDATE SET value=excluded.value, updated_at=now()`,
      [branch, key, JSON.stringify(value)]);
    await db.query('COMMIT');
    return true;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
