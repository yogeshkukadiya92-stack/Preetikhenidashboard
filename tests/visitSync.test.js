import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createServer } from 'vite';
import { saveVisitPayment } from '../server/treatmentHistory.js';

const prefix = 'moms-pathshala:Main Branch:';
const payments = prefix + 'ayurflow-payments:rows:v3';
const journeys = prefix + 'client-journeys:v1';
const invoice = { invoice: 'INV-001', amount: 100, client: 'Test' };
const visit = { Test: { visits: [{ id: 'one', billing: true, paymentData: invoice }] } };

test('payment and visit survive reload together and stale writes roll back', { skip: !process.env.TREATMENT_TEST_PGHOST }, async () => {
  const pool = new pg.Pool({ host: process.env.TREATMENT_TEST_PGHOST, database: 'postgres', max: 1 });
  try {
    await pool.query('CREATE TEMP TABLE app_state (branch text,key text,value jsonb, updated_at timestamptz, PRIMARY KEY(branch,key))');
    const save = (rows, before, expected, value) => saveVisitPayment(pool, 'workspace', payments, rows, before, { key: journeys, expected, value });
    assert.ok(await save([invoice], null, null, visit));
    assert.equal(await save([], [invoice], {}, {}), false);
    assert.equal(await save([], [], visit, {}), false);
    await pool.query("ALTER TABLE app_state ADD CONSTRAINT fail_test CHECK (value <> '[]'::jsonb)");
    await assert.rejects(save([], [invoice], visit, {}), { code: '23514' });
    const { rows } = await pool.query('SELECT key,value FROM app_state');
    assert.deepEqual(Object.fromEntries(rows.map(r => [r.key, r.value])), { [payments]: [invoice], [journeys]: visit });
  } finally { await pool.end(); }
});

test('a failed payment stays uncommitted and late refreshes cannot revert a confirmed visit', async () => {
  const server = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
  const fetch = globalThis.fetch;
  class Storage {
    getItem(k) { return this[k] ?? null; }
    setItem(k,v) { this[k] = v; }
  }
  globalThis.window = Object.assign(new EventTarget(), { Storage, localStorage: new Storage(), sessionStorage: new Storage(), setTimeout, clearTimeout });
  try {
    window.sessionStorage.setItem(prefix.replace('Main Branch:', 'auth-session:v1'), JSON.stringify({email: 'test@example.org', expiresAt: Date.now()+60000, isAdmin:true}));
    const cloud = await server.ssrLoadModule('/src/data/cloudStore.js');
    cloud.installCloudSync();
    const save = () => cloud.commitVisitPayment(payments, [], [invoice], { key: journeys, expected: null, value: visit });
    globalThis.fetch = async () => new Response(null, {status:503});
    await assert.rejects(save(), /not be confirmed/);
    assert.equal(window.localStorage.getItem(payments), null);
    assert.equal(window.localStorage.getItem(journeys), null);
    const stale = () => Response.json([{ key: journeys, value: {} }]);
    let finish;
    globalThis.fetch = () => new Promise(resolve => { finish = () => resolve(stale()); });
    const old = cloud.hydrateCloudState();
    globalThis.fetch = async (url, options) => {
      assert.ok(url.startsWith('/api/visit-payment/'));
      assert.deepEqual(JSON.parse(options.body).linked[0].value, visit);
      return new Response(null, {status:204});
    };
    await save();
    finish();
    await old;
    assert.deepEqual(JSON.parse(window.localStorage.getItem(journeys)), visit);
    assert.deepEqual(JSON.parse(window.localStorage.getItem(payments)), [invoice]);
    globalThis.fetch = () => new Promise(resolve => { finish = () => resolve(stale()); });
    const slow = cloud.hydrateCloudState();
    globalThis.fetch = async () => Response.json([{ key: journeys, value: visit }]);
    await cloud.hydrateCloudState();
    finish();
    await slow;
    assert.deepEqual(JSON.parse(window.localStorage.getItem(journeys)), visit);
  } finally {
    globalThis.fetch = fetch;
    delete globalThis.window;
    await server.close();
  }
});

test('offline edits stay queued across refresh, role changes and a later retry', async () => {
  const server = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  const fetch = globalThis.fetch;
  class Storage {
    getItem(k) { return this[k] ?? null; }
    setItem(k,v) { this[k] = v; }
    removeItem(k) { delete this[k]; }
  }
  const storage = new Storage();
  globalThis.window = Object.assign(new EventTarget(), {Storage, localStorage:storage, sessionStorage:new Storage(), setTimeout, clearTimeout});
  const signIn = isAdmin => window.sessionStorage.setItem('moms-pathshala:auth-session:v1',
    JSON.stringify({email:isAdmin ? 'admin@example.org' : 'staff@example.org', expiresAt:Date.now()+60000, branch:'Other', isAdmin}));
  try {
    signIn(true);
    const cloud = await server.ssrLoadModule('/src/data/cloudStore.js');
    const key = prefix + 'Appointments:rows:v3';
    storage.setItem(key, '["old"]');
    cloud.installCloudSync();
    globalThis.fetch = async (_, options) => options.method === 'PUT'
      ? new Response(null, {status:503}) : Response.json([{key,value:['old']}]);
    storage.setItem(key, '["new","old"]');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(cloud.syncStatus().failed,true);
    await cloud.hydrateCloudState();
    assert.equal(storage.getItem(key),'["new","old"]');
    signIn(false);
    await cloud.hydrateCloudState();
    assert.equal(storage.getItem(key),null);
    signIn(true);
    const writes=[];
    globalThis.fetch = async (_, options) => {
      if (options.method !== 'PUT') return Response.json([{key,value:['remote','old']}]);
      writes.push(JSON.parse(options.body));
      return Response.json({value:['new','remote','old']});
    };
    await cloud.hydrateCloudState();
    assert.deepEqual(writes,[{value:['new','old'],base:['old']}]);
    assert.equal(storage.getItem(key),'["new","remote","old"]');
    assert.equal(cloud.syncStatus().count,0);
  } finally {
    globalThis.fetch=fetch;
    delete globalThis.window;
    await server.close();
  }
});

test('treatment save retries a failed visit journal and rechecks merged snapshots', async () => {
  const server = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false }, appType: 'custom' });
  const previousFetch = globalThis.fetch;
  class Storage {
    getItem(key) { return this[key] ?? null; }
    setItem(key, value) { this[key] = String(value); }
    removeItem(key) { delete this[key]; }
  }
  globalThis.window = Object.assign(new EventTarget(), { Storage, localStorage: new Storage(), sessionStorage: new Storage(), setTimeout, clearTimeout });
  const plans = prefix + 'Treatment Plans:rows:v2';
  const local = { Test: { visits: [{ id: 'one' }] } };
  const merged = { ...local, Other: { visits: [] } };
  try {
    window.sessionStorage.setItem('moms-pathshala:auth-session:v1', JSON.stringify({ email: 'test@example.org', expiresAt: Date.now() + 60000, isAdmin: true }));
    const cloud = await server.ssrLoadModule('/src/data/cloudStore.js');
    cloud.installCloudSync();
    globalThis.fetch = async () => new Response(null, { status: 503 });
    window.localStorage.setItem(journeys, JSON.stringify(local));
    await cloud.retryPending();
    const next = { Test: { visits: [{ id: 'one', treatment: true }] } };
    const save = (expected, value) => cloud.commitTreatment(plans, [], [['Test', 'plan']], [{ key: journeys, expected, value }]);
    await assert.rejects(save(local, next), /Visit sync could not be completed/);
    assert.equal(window.localStorage.getItem(plans), null);
    assert.equal(cloud.syncStatus().failed, true);
    globalThis.fetch = async () => new Response(null, { status: 409 });
    await assert.rejects(save(local, next), /Another edit conflicts/);
    assert.equal(window.localStorage.getItem(plans), null);
    const calls = [];
    let attempts = 0;
    globalThis.fetch = async (url, options) => {
      if (url.endsWith(encodeURIComponent(journeys))) {
        assert.equal(options.keepalive, false);
        if (++attempts === 1) return new Response(null, { status: 503 });
      }
      calls.push({ url, body: JSON.parse(options.body) });
      return url.endsWith(encodeURIComponent(journeys)) ? Response.json({ value: merged }) : new Response(null, { status: 204 });
    };
    await assert.rejects(save(local, next), error => error.conflict === true);
    assert.equal(attempts, 2);
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(window.localStorage.getItem(journeys)), merged);
    await save(merged, { ...merged, ...next });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].body.linked[0].expected, merged);
    assert.deepEqual(JSON.parse(window.localStorage.getItem(journeys)), { ...merged, ...next });
    assert.equal(cloud.syncStatus().count, 0);
  } finally {
    globalThis.fetch = previousFetch;
    delete globalThis.window;
    await server.close();
  }
});
