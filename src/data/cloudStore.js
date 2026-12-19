import { clearAuthSession, getAuthSession } from './auth.js';

const originalSetItem = globalThis.window?.Storage.prototype.setItem;
let syncInstalled = false;
let refreshInstalled = false;
let syncPausedUntil = 0;
const syncChains = new Map();
const localRevisions = new Map();
const PENDING_KEY = 'moms-pathshala:cloud-pending:v2';
const REFRESH_INTERVAL_MS = 5_000;
const API_REQUEST_TIMEOUT_MS = 10_000;
const LOGIN_HYDRATION_PAUSE_MS = API_REQUEST_TIMEOUT_MS + 2_000;

export const CLOUD_STORAGE_CONFIGURED = true;

function shouldSync(key) {
  const session = getAuthSession();
  if (!session) return false;
  const permitted = session.isAdmin || key.startsWith(`moms-pathshala:${session.branch}:`);
  return permitted && (key.startsWith('moms-pathshala:') || key.startsWith('ayurflow:'))
    && !key.includes(':auth-session:')
    && !key.includes(':supabase-session:')
    && !key.startsWith('moms-pathshala:submitted:')
    && key !== 'moms-pathshala:current-branch:v1'
    && key !== PENDING_KEY;
}

// Keep one journal per key so two tabs editing different lists cannot clear
// each other's work. The desired value is already durable in localStorage.
const journalPrefix = 'clinic-sync:v3:';
const failures = new Map();
let saving = 0;
let storageError = false;
const announce = () => window.dispatchEvent(new Event('clinic-sync-status'));

function legacyPending() {
  try { return JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? '{}'); } catch { return {}; }
}

function readPending() {
  const entries = legacyPending();
  for (const name of Object.keys(window.localStorage)) {
    if (name.startsWith(journalPrefix)) entries[name.slice(journalPrefix.length)] = window.localStorage.getItem(name);
  }
  return entries;
}

export function syncStatus() {
  const keys = Object.keys(readPending()).filter(shouldSync);
  return { count: keys.length + saving, storageError,
    conflict: keys.some(key => failures.get(key) === 409),
    failed: keys.some(key => failures.has(key)) };
}

function decode(raw) {
  try { return JSON.parse(raw); } catch { return raw; }
}

function queuePending(key, previous, value) {
  const storage = window.localStorage;
  const name = journalPrefix + key;
  const old = storage.getItem(name);
  const base = old ? JSON.parse(old).base : previous;
  const token = JSON.stringify({ base, id: crypto.randomUUID() });
  try {
    originalSetItem.call(storage, name, token);
    originalSetItem.call(storage, key, value);
  } catch (error) {
    if (old === null) storage.removeItem(name);
    else originalSetItem.call(storage, name, old);
    storageError = true;
    announce();
    throw error;
  }
  failures.delete(key);
  announce();
}

function cloudSyncPaused() {
  return Date.now() < syncPausedUntil;
}

export function pauseCloudSync(durationMs = LOGIN_HYDRATION_PAUSE_MS) {
  syncPausedUntil = Math.max(syncPausedUntil, Date.now() + durationMs);
}

export function resumeCloudSync() {
  syncPausedUntil = 0;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = API_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function request(path, options = {}) {
  const response = await fetchWithTimeout(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  if (response.status === 401 && getAuthSession()) {
    clearAuthSession();
    window.location.replace('/login');
  }
  if (!response.ok) throw Object.assign(new Error(`Cloud storage request failed (${response.status}).`), { status: response.status });
  return response.status === 204 ? null : response.json();
}

async function performCloudSync(key, token, background) {
  if (!shouldSync(key) || readPending()[key] !== token) return;
  const storage = window.localStorage;
  const name = journalPrefix + key;
  const journal = storage.getItem(name);
  const raw = journal ? storage.getItem(key) : token;
  if (raw === null) {
    // Registration can roll back its first local insert if a linked write fails.
    if (journal && JSON.parse(journal).base === null) storage.removeItem(name);
    return;
  }
  const value = decode(raw);
  const base = journal ? decode(JSON.parse(journal).base) : undefined;
  const body = JSON.stringify({ value, base: value && typeof value === 'object' ? base : undefined });
  const result = await request('/api/app-state/' + encodeURIComponent(key), {
    method: 'PUT', body, keepalive: background && new Blob([body]).size < 48000,
  });
  if (!shouldSync(key)) return;
  const latest = storage.getItem(name);
  if (latest && latest !== journal) {
    // A second local edit was made while the first was being acknowledged.
    // Its starting point is the submitted value, not the older snapshot.
    const entry = JSON.parse(latest);
    originalSetItem.call(storage, name, JSON.stringify({ ...entry, base: raw }));
  } else if (journal && latest === journal) {
    const merged = JSON.stringify(result?.value ?? value);
    if (merged !== raw) {
      originalSetItem.call(storage, key, merged);
      localRevisions.set(key, (localRevisions.get(key) ?? 0) + 1);
      window.dispatchEvent(new CustomEvent('moms-pathshala:cloud-hydrated', { detail: { keys: [key] } }));
      window.dispatchEvent(new Event('storage'));
    }
    if (storage.getItem(name) === journal) storage.removeItem(name);
  }
  const legacy = legacyPending();
  if (Object.hasOwn(legacy, key)) {
    delete legacy[key];
    originalSetItem.call(storage, PENDING_KEY, JSON.stringify(legacy));
  }
  failures.delete(key);
}

function syncCloudValue(key, background = true) {
  if (!shouldSync(key)) return Promise.resolve();
  const previous = syncChains.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    const run = async () => {
      const token = readPending()[key];
      if (token != null) await performCloudSync(key, token, background);
    };
    if (globalThis.navigator?.locks) await navigator.locks.request(journalPrefix + key, run);
    else await run();
  }).catch(error => {
    failures.set(key, error.status ?? 0);
    throw error;
  });
  syncChains.set(key, next);
  return next.finally(() => {
    if (syncChains.get(key) === next) syncChains.delete(key);
    announce();
  });
}

export function retryPending() {
  return Promise.allSettled(Object.keys(readPending()).filter(key => shouldSync(key) && !syncChains.has(key)).map(key => syncCloudValue(key)));
}

let refreshNumber = 0;
let appliedRefresh = 0;
export async function hydrateCloudState() {
  const refresh = ++refreshNumber;
  const session = getAuthSession();
  if (!session) return 0;
  if (!session.isAdmin) {
    // Keep cached records from a previous administrator login out of this browser session.
    const allowedPrefix = `moms-pathshala:${session.branch}:`;
    Object.keys(window.localStorage).forEach((key) => {
      if ((key.startsWith('moms-pathshala:') || key.startsWith('ayurflow:'))
        && key !== 'moms-pathshala:branches:v1'
        && key !== 'moms-pathshala:auth-session:v1'
        && key !== PENDING_KEY
        && !key.startsWith(allowedPrefix)) {
        const journal = window.localStorage.getItem(journalPrefix + key);
        if (journal) {
          // Keep unsent work in the retry queue, outside the active branch cache.
          const raw = window.localStorage.getItem(key);
          window.localStorage.removeItem(key);
          try {
            originalSetItem.call(window.localStorage, journalPrefix + key, JSON.stringify({ ...JSON.parse(journal), parked: raw }));
          } catch (error) {
            originalSetItem.call(window.localStorage, key, raw);
            throw error;
          }
        } else window.localStorage.removeItem(key);
      }
    });
  }
  const revisionsAtRequest = new Map(localRevisions);
  const pendingAtRequest = readPending();
  for (const [key, token] of Object.entries(pendingAtRequest)) {
    if (!shouldSync(key) || window.localStorage.getItem(key) !== null) continue;
    const journal = window.localStorage.getItem(journalPrefix + key);
    if (journal) {
      const { parked, ...entry } = JSON.parse(journal);
      if (parked == null) continue;
      originalSetItem.call(window.localStorage, journalPrefix + key, JSON.stringify(entry));
      try { originalSetItem.call(window.localStorage, key, parked); }
      catch (error) {
        originalSetItem.call(window.localStorage, journalPrefix + key, token);
        throw error;
      }
    } else originalSetItem.call(window.localStorage, key, token);
  }
  const rows = await request('/api/app-state?branch=workspace', { cache: 'no-store' });
  if (!Array.isArray(rows) || refresh < appliedRefresh || getAuthSession()?.email !== session.email) return 0;
  appliedRefresh = refresh;
  const pending = readPending();
  let changedKeys = 0;
  const updatedKeys = [];
  rows.forEach((row) => {
    if (!shouldSync(row.key)) return;
    // A refresh can return an older value even after the local write has synced.
    if (Object.hasOwn(pending, row.key) || Object.hasOwn(pendingAtRequest, row.key)
      || revisionsAtRequest.get(row.key) !== localRevisions.get(row.key)) return;
    const cloudValue = JSON.stringify(row.value);
    if (window.localStorage.getItem(row.key) !== cloudValue) {
      originalSetItem.call(window.localStorage, row.key, cloudValue);
      changedKeys += 1;
      updatedKeys.push(row.key);
    }
  });
  await retryPending();
  if (updatedKeys.length) {
    window.dispatchEvent(new CustomEvent('moms-pathshala:cloud-hydrated', { detail: { keys: updatedKeys } }));
    window.dispatchEvent(new Event('storage'));
  }
  return changedKeys;
}

export function installCloudSync() {
  if (syncInstalled) return;
  syncInstalled = true;
  window.addEventListener('storage', event => {
    if (event.key) localRevisions.set(event.key, (localRevisions.get(event.key) ?? 0) + 1);
  });
  window.addEventListener('online', retryPending);
  window.addEventListener('beforeunload', event => {
    if (!syncStatus().count) return;
    event.preventDefault();
    event.returnValue = true;
  });
  window.Storage.prototype.setItem = function cloudSyncedSetItem(key, value) {
    key = String(key);
    value = String(value);
    const previous = this.getItem(key);
    if (previous === value) return;
    if (this !== window.localStorage || !shouldSync(key) || cloudSyncPaused()) {
      originalSetItem.call(this, key, value);
      return;
    }
    queuePending(key, previous, value);
    localRevisions.set(key, (localRevisions.get(key) ?? 0) + 1);
    syncCloudValue(key).catch(() => {});
  };
}


export function saveCareRecord(key, raw, changes) {
  return trackSave(() => sendCareRecord(key, raw, changes));
}

async function sendCareRecord(key, raw, changes) {
  if (!shouldSync(key) || cloudSyncPaused() || Object.hasOwn(readPending(), key)) {
    throw Error('Sync is pending. Keep this form open and retry after reconnecting.');
  }
  const expectedCare = JSON.parse(raw);
  const value = { ...expectedCare, ...changes };
  try {
    await request('/api/app-state/' + encodeURIComponent(key), {
      method:'PUT', body:JSON.stringify({expectedCare, value}),
    });
  } catch (error) {
    if (error.message.includes('(409)')) throw Error('Records changed. Refresh and check the latest entries before saving.');
    throw Error('Save not confirmed. Check the latest entries before retrying.');
  }
  localRevisions.set(key, (localRevisions.get(key) || 0) + 1);
  if (shouldSync(key) && !Object.hasOwn(readPending(), key)) {
    originalSetItem.call(window.localStorage, key, JSON.stringify(value));
    window.dispatchEvent(new Event('moms-pathshala:care-updated'));
  }
}

export function installCloudRefresh() {
  if (refreshInstalled) return;
  refreshInstalled = true;
  window.setInterval(() => {
    // Refresh local cloud-backed data without reloading the page. Consumers that
    // need live updates subscribe to the storage or cloud-hydrated events.
    hydrateCloudState().catch(() => {});
  }, REFRESH_INTERVAL_MS);
}

export function treatmentHistory(key) {
  return request('/api/treatment-history/' + encodeURIComponent(key));
}

// Keep the modal open until the database confirms this exact change.
export function commitTreatment(key, displayed, next, linked) {
  return trackSave(() => sendRows('/api/app-state/', key, displayed, next, linked));
}

export function commitVisitPayment(key, displayed, next, journey) {
  return trackSave(() => sendRows('/api/visit-payment/', key, displayed, next, [journey]));
}

async function trackSave(send) {
  saving++;
  announce();
  try { return await send(); }
  finally { saving--; announce(); }
}

async function sendRows(endpoint, key, displayed, next, linked) {
  // Retry failed or restored journals too, rather than only waiting for an
  // existing request. Never submit the linked transaction before these settle.
  const keys = [key, ...(linked ?? []).map(change => change.key)];
  await Promise.allSettled(keys.map(async target => {
    await syncChains.get(target)?.catch(() => {});
    // Foreground requests do not share the browser's small keepalive quota.
    // Retry only the prerequisite sync, never an unconfirmed transaction.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!shouldSync(target) || cloudSyncPaused() || !Object.hasOwn(readPending(), target)) return;
      try {
        await syncCloudValue(target, false);
      } catch (error) {
        if (attempt || (error.status && ![408, 429, 502, 503, 504].includes(error.status))) throw error;
        await new Promise(resolve => window.setTimeout(resolve, 600));
      }
    }
  }));
  const pending = readPending();
  if (keys.some(target => !shouldSync(target))) {
    throw Error('Save blocked. Check your sign-in and branch access before retrying.');
  }
  const blocked = keys.filter(target => Object.hasOwn(pending, target));
  const statuses = blocked.map(target => failures.get(target));
  if (statuses.includes(409)) throw Error('Another edit conflicts with pending changes. Keep this form open and ask the team to review the conflicting records.');
  if (statuses.includes(403)) throw Error('The server denied access. Check your branch permissions before retrying.');
  if (blocked.length || cloudSyncPaused()) {
    const status = statuses.find(Boolean);
    throw Error('Visit sync could not be completed' + (status ? ' (HTTP ' + status + ')' : '') + '. Keep this form open and retry saving after reconnecting.');
  }
  const raw = window.localStorage.getItem(key);
  const expected = JSON.parse(raw);
  const conflict = 'The list changed. Check the latest records before trying again.';
  if ((raw !== null && JSON.stringify(expected) !== JSON.stringify(displayed))
    || linked?.some(change => JSON.stringify(JSON.parse(window.localStorage.getItem(change.key))) !== JSON.stringify(change.expected))) {
    throw Object.assign(new Error(conflict), { conflict: true });
  }
  try {
    await request(endpoint + encodeURIComponent(key), {
      method: 'PUT',
      body: JSON.stringify({ value: next, expected, linked, fallback: raw === null ? displayed : undefined }),
    });
  } catch (error) {
    if (error.message.includes('(409)')) {
      await hydrateCloudState().catch(() => {});
      throw Object.assign(new Error(conflict), { conflict: true });
    }
    throw new Error('Save could not be confirmed. Check your connection and the list before retrying.');
  }
  try {
    for (const change of [{ key, value: next }, ...(linked ?? [])]) {
      localRevisions.set(change.key, (localRevisions.get(change.key) ?? 0) + 1);
      if (shouldSync(change.key) && !Object.hasOwn(readPending(), change.key)) {
        originalSetItem.call(window.localStorage, change.key, JSON.stringify(change.value));
      }
    }
  } catch {
    throw new Error('Saved on the server. Browser storage is full. Free space and reload before editing again.');
  }
  window.dispatchEvent(new Event('storage'));
}
