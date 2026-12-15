import { buildTreatmentData } from '../src/data/treatmentSections.js';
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

test('visit, prescription and operations persist together or roll back on a stale edit', { skip: !process.env.TREATMENT_TEST_PGHOST }, async () => {
  const pool = new pg.Pool({ host: process.env.TREATMENT_TEST_PGHOST, database: 'postgres', max: 1 });
  try {
    await pool.query(`CREATE TEMP TABLE app_state (branch text,key text,value jsonb, updated_at timestamptz, PRIMARY KEY(branch,key));
      CREATE TEMP TABLE treatment_history (branch text,key text,entry jsonb);`);
    const journeys = key.replace('Treatment Plans:rows:v2', 'client-journeys:v1');
    const operations = key.replace('Treatment Plans:rows:v2', 'Operations:tabs:v3');
    const medicines = Array.from({ length: 5 }, (_, i) => ({ medicine: 'Item ' + i, dose: 'custom', timing: '' }));
    const treatmentData = buildTreatmentData([{ service: 'Service', goal: '', medicines }]);
    const visit = { id: 'second', treatment: true, treatmentData };
    const record = { A: { visits: [{ id: 'first' }, visit], activeVisitId: visit.id } };
    const plans = [['A', 'Service']];
    const linked = [
      { key: journeys, expected: null, value: record },
      { key: operations, expected: null, value: { treatments: plans } },
    ];
    const read = async name => (await pool.query('SELECT value FROM app_state WHERE key=$1', [name])).rows[0].value;
    assert.ok(await saveTreatments(pool, 'workspace', key, plans, null, [], linked));
    assert.deepEqual(await read(journeys), record);
    assert.deepEqual(await read(operations), { treatments: plans });
    linked[0] = { key: journeys, expected: record, value: {} };
    assert.equal(await saveTreatments(pool, 'workspace', key, [], plans, [], linked), false);
    assert.deepEqual(await read(journeys), record);
    assert.deepEqual(await read(key), plans);
    linked[1].expected = { treatments: plans };
    linked[0].expected = {};
    assert.equal(await saveTreatments(pool, 'workspace', key, [], plans, [], linked), false);
    assert.deepEqual(await read(journeys), record);
  } finally { await pool.end(); }
});


test('medicine-only treatment saves under its service regardless of section position', () => {
  const medicines = [1, 2, 3].map(i => ({ medicine: 'Item ' + i, dose: 'custom', timing: '' }));
  const filled = { service: 'Service A', goal: '', medicines };
  const blank = { service: 'Service B', goal: ' ', medicines: [{ medicine: ' ' }] };
  const single = buildTreatmentData([filled]);
  assert.equal(single.service, filled.service);
  assert.deepEqual(single.sections[0].medicines, medicines);
  assert.deepEqual(buildTreatmentData([blank, filled]), single);
  assert.deepEqual(buildTreatmentData([filled, blank]), single);
  assert.equal(buildTreatmentData([blank]), null);
  const both = buildTreatmentData([filled, { ...blank, goal: 'Follow up' }]);
  assert.deepEqual(both.sections.map(s => s.service), ['Service A', 'Service B']);
});
