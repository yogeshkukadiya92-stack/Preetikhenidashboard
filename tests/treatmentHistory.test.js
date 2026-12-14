import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { isTreatmentKey, saveTreatments } from '../server/treatmentHistory.js';
import { mayAccessKey } from '../server/branchAccess.js';

const key = 'moms-pathshala:Main Branch:Treatment Plans:rows:v2';
test('recovery is scoped to treatment keys in the permitted branch', () => {
  assert.ok(isTreatmentKey(key));
  assert.ok(isTreatmentKey('moms-pathshala:North:treatment-templates:v2'));
  assert.equal(isTreatmentKey('moms-pathshala:North:diet-plans:v1'), false);
  assert.equal(mayAccessKey({ branch: 'North' }, key, true), false);
});

test('atomic recovery, repeated rows, stale writes and rollback', { skip: !process.env.TREATMENT_TEST_PGHOST }, async () => {
  const pool = new pg.Pool({ host: process.env.TREATMENT_TEST_PGHOST, database: 'postgres', max: 1 });
  try {
    await pool.query(`CREATE TEMP TABLE app_state (branch text,key text,value jsonb, updated_at timestamptz, PRIMARY KEY(branch,key));
      CREATE TEMP TABLE treatment_history (branch text,key text,entry jsonb);`);
    const save = (value, expected) => saveTreatments(pool, 'workspace', key, value, expected);
    const rows = async table => (await pool.query('SELECT * FROM ' + table)).rows;
    const plan = ['Patient A','Service'];
    assert.ok(await save([plan, plan], null));
    assert.ok(await save([plan], [plan, plan]));
    assert.deepEqual((await rows('treatment_history')).map(r => r.entry), [plan]);
    assert.equal(await save([], [plan, plan]), false);
    assert.ok(await save([plan, plan], [plan]));
    assert.equal((await rows('treatment_history')).length, 1);
    await pool.query("ALTER TABLE app_state ADD CONSTRAINT fail_test CHECK (value <> '[]'::jsonb)");
    await assert.rejects(save([], [plan, plan]), { code: '23514' });
    assert.equal((await rows('treatment_history')).length, 1);
    assert.deepEqual((await rows('app_state'))[0].value, [plan, plan]);
    const results = await Promise.all([save([plan], [plan, plan]), save([['B']], [plan, plan])]);
    assert.deepEqual(results.sort(), [false, true]);
  } finally { await pool.end(); }
});
