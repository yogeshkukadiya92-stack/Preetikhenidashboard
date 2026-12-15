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
    && key !== PENDING_KEY;
}

function readPending() {
  try { return JSON.parse(window.localStorage.getItem(PENDING_KEY) ?? '{}'); } catch { return {}; }
}

function writePending(pending) {
  originalSetItem.call(window.localStorage, PENDING_KEY, JSON.stringify(pending));
}

function queuePending(key, value) {
  writePending({ ...readPending(), [key]: value });
}

function clearPending(key, syncedValue) {
  const pending = readPending();
  if (pending[key] !== syncedValue) return;
  delete pending[key];
  writePending(pending);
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
  if (!response.ok) throw new Error(`Cloud storage request failed (${response.status}).`);
  return response.status === 204 ? null : response.json();
}

async function performCloudSync(key, value) {
  if (!shouldSync(key)) return;
  let parsedValue;
  try { parsedValue = JSON.parse(value); } catch { parsedValue = value; }
  await request(`/api/app-state/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: JSON.stringify({ branch: 'workspace', value: parsedValue }),
  });
  clearPending(key, value);
}

export function syncCloudValue(key, value) {
  if (!shouldSync(key)) return Promise.resolve();
  const previous = syncChains.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(() => performCloudSync(key, value));
  syncChains.set(key, next);
  return next.finally(() => {
    if (syncChains.get(key) === next) syncChains.delete(key);
  });
}

export async function hydrateCloudState() {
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
        && !key.startsWith(allowedPrefix)) window.localStorage.removeItem(key);
    });
  }
  const revisionsAtRequest = new Map(localRevisions);
  const pendingAtRequest = readPending();
  const rows = await request('/api/app-state?branch=workspace');
  if (!Array.isArray(rows)) return 0;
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
  const pendingEntries = Object.entries(pending).filter(([key]) => shouldSync(key));
  if (pendingEntries.length) await Promise.allSettled(pendingEntries.map(([key, value]) => syncCloudValue(key, value)));
  if (updatedKeys.length) {
    window.dispatchEvent(new CustomEvent('moms-pathshala:cloud-hydrated', { detail: { keys: updatedKeys } }));
    window.dispatchEvent(new Event('storage'));
  }
  return changedKeys;
}

export function installCloudSync() {
  if (syncInstalled) return;
  syncInstalled = true;
  window.Storage.prototype.setItem = function cloudSyncedSetItem(key, value) {
    const unchanged = this.getItem(key) === String(value);
    originalSetItem.call(this, key, value);
    if (!unchanged && this === window.localStorage && shouldSync(String(key)) && !cloudSyncPaused()) {
      localRevisions.set(String(key), (localRevisions.get(String(key)) ?? 0) + 1);
      queuePending(String(key), String(value));
      syncCloudValue(String(key), String(value)).catch(() => {});
    }
  };
}


export async function saveCareRecord(key, raw, changes) {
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
  originalSetItem.call(window.localStorage, key, JSON.stringify(value));
  window.dispatchEvent(new Event('moms-pathshala:care-updated'));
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
export async function commitTreatment(key, displayed, next, linked) {
  // Adding a medicine to the catalog may still be syncing when Save is clicked.
  if (linked) await Promise.allSettled(linked.map(change => syncChains.get(change.key)));
  const pending = readPending();
  if (linked?.some(change => !shouldSync(change.key) || Object.hasOwn(pending, change.key))) {
    throw Error('Visit sync is pending. Keep this form open and try again in a moment.');
  }
  if (!shouldSync(key) || cloudSyncPaused() || Object.hasOwn(pending, key)) {
    throw new Error('Sync is pending. Keep this form open and try again after reconnecting.');
  }
  const raw = window.localStorage.getItem(key);
  const expected = JSON.parse(raw);
  const conflict = 'The list changed. Check the latest records before trying again.';
  if (raw !== null && JSON.stringify(expected) !== JSON.stringify(displayed)) throw new Error(conflict);
  try {
    await request('/api/app-state/' + encodeURIComponent(key), {
      method: 'PUT',
      body: JSON.stringify({ value: next, expected, linked, fallback: raw === null ? displayed : undefined }),
    });
  } catch (error) {
    if (error.message.includes('(409)')) throw new Error(conflict);
    throw new Error('Save could not be confirmed. Check your connection and the list before retrying.');
  }
  try {
    for (const change of [{ key, value: next }, ...(linked ?? [])]) {
      localRevisions.set(change.key, (localRevisions.get(change.key) ?? 0) + 1);
      originalSetItem.call(window.localStorage, change.key, JSON.stringify(change.value));
    }
  } catch {
    throw new Error('Saved on the server. Browser storage is full. Free space and reload before editing again.');
  }
  window.dispatchEvent(new Event('storage'));
}
