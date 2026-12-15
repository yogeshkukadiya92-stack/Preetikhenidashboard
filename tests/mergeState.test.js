import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { mergeState, persistState, StateConflict } from '../server/mergeState.js';

test('stale lists preserve concurrent additions, deliberate removals and repeated rows', () => {
  const base = [['A'], ['B'], ['B']];
  assert.deepEqual(mergeState(base, [['new'], ...base], [['C'], ...base]), [['new'], ['C'], ...base]);
  assert.deepEqual(mergeState(base, [['A'], ['B']], [['C'], ...base]), [['C'], ['A'], ['B']]);
  assert.deepEqual(mergeState(base, [['D'], ...base], [['C'], ['D'], ...base]), [['C'], ['D'], ...base]);
  assert.deepEqual(mergeState(base, [['D'], ...base], [['B'], ['B']]), [['D'], ['B'], ['B']]);
  assert.throws(() => mergeState([['A']], [['B']], [['C']]), StateConflict);
  assert.throws(() => mergeState([], [{invoice:'INV1',amount:100}], [{invoice:'INV1',amount:200}]), StateConflict);
});

test('another visit edit cannot undo a payment or treatment', () => {
  const base = { A: { visits: [{ id: '1', appointment: true }] } };
  const next = { A: { visits: [{ id: '1', appointment: true, diet: true }] } };
  const saved = { A: { visits: [{ id: '1', appointment: true, treatment: true, billing: true }] } };
  const merged = mergeState(base, next, saved);
  assert.deepEqual(merged.A.visits, [{ id:'1', appointment:true, treatment:true, billing:true, diet:true }]);
  assert.throws(() => mergeState(base, {A:{visits:[]}}, saved), StateConflict);
  assert.throws(() => mergeState([{id:'1',name:'A'}], [{id:'1',name:'B'}], [{id:'1',name:'C'}]), StateConflict);
});

test('different operations tabs survive interleaved saves', () => {
  const base = { medicines: [], services: [] };
  assert.deepEqual(mergeState(base, {...base, medicines:['A']}, {...base, services:['B']}), {medicines:['A'],services:['B']});
});

test('concurrent PostgreSQL inserts persist and retries do not duplicate', {skip: !process.env.TREATMENT_TEST_PGHOST}, async () => {
  const pool = new pg.Pool({host:process.env.TREATMENT_TEST_PGHOST, database:'postgres'});
  const schema = 'test_merge_' + process.pid;
  await pool.query('CREATE SCHEMA ' + schema);
  const sessions = await Promise.all([pool.connect(),pool.connect()]);
  try {
    for (const db of sessions) await db.query('SET search_path TO ' + schema);
    await sessions[0].query('CREATE TABLE app_state (branch text,key text,value jsonb,updated_at timestamptz,PRIMARY KEY(branch,key))');
    await Promise.all(sessions.map((db,i) => persistState(db,'workspace','list',null,[{id:String(i)}])));
    const rows = await persistState(sessions[0],'workspace','list',null,[{id:'0'}]);
    assert.deepEqual(rows.map(r=>r.id).sort(),['0','1']);
  } finally {
    sessions.forEach(db => db.release());
    await pool.query('DROP SCHEMA '+schema+' CASCADE');
    await pool.end();
  }
});
