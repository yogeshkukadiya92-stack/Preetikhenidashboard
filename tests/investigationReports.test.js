import assert from 'node:assert/strict';
import test from 'node:test';
import { collectReports, combineInvestigation, previousResult, reportParameters } from '../src/data/investigationReports.js';

test('saving a date replaces its results and preserves other dates and legacy notes', () => {
  const original = [
    { investigation: 'Other lab note\n\nDate: 02/12/2026\nHB: 13.7\nSGPT: 27\n\nDate: 02/12/2026\nTSH: 5.8' },
    { investigation: 'Date: 10/12/2026\nHB: 12' },
  ];
  const saved = combineInvestigation(original, [], {
    date: '2026-12-02',
    results: { HB: '14', SGPT: '', TSH: '5.8' },
  });

  assert.deepEqual([...collectReports(saved)], [
    ['2026-12-02', { HB: '14', TSH: '5.8' }],
    ['2026-12-10', { HB: '12' }],
  ]);
  assert.equal(saved[0].investigation.match(/Date: 02\/12\/2026/g).length, 1);
  assert.match(saved[0].investigation, /Other lab note/);
  assert.equal(saved[1].investigation, '');

  const completed = combineInvestigation(original, saved);
  assert.deepEqual(collectReports(completed), collectReports(saved));
});

test('new dates start with only their own results and can be cleared', () => {
  const original = [{ investigation: 'Date: 02/12/2026\nHB: 13.7' }];
  const saved = combineInvestigation(original, [], { date: '2026-12-10', results: { TSH: '0' } });
  assert.deepEqual(collectReports(saved).get('2026-12-10'), { TSH: '0' });
  const cleared = combineInvestigation(saved, [], { date: '2026-12-10', results: { TSH: '' } });
  assert.deepEqual(collectReports(cleared).get('2026-12-10'), {});
  assert.deepEqual(collectReports(cleared).get('2026-12-02'), { HB: '13.7' });
});

test('configured limits distinguish high, low, boundaries and missing results', async () => {
  const { investigationRangeStatus: status } = await import('../src/data/investigationReports.js');
  const range = { min: '2', max: '5' };
  assert.equal(status('6', range), 'high');
  assert.equal(status('1', range), 'low');
  assert.equal(status('2', range), 'normal');
  assert.equal(status('5', range), 'normal');
  assert.equal(status('', range), '');
  assert.equal(status('negative', range), '');
  assert.equal(status('6', {}), '');
  assert.equal(status('0', { min: '0' }), 'normal');
  assert.equal(status('6', { max: '5' }), 'high');
  assert.equal(status('1', { min: '5', max: '2' }), 'invalid');
});

test('custom parameters survive saving and compare only with earlier dated values', () => {
  const name = 'Extra · Test A';
  const sections = combineInvestigation([{ investigation: 'Note' }], [], {
    date: '2026-12-01', results: { [name]: '4.9' },
  });
  const reports = collectReports(sections);
  assert.ok(reportParameters(...reports.values()).includes(name));
  reports.set('2026-12-02', { HB: '12' });
  reports.set('2026-12-03', { [name]: '20' });
  assert.deepEqual(previousResult(reports, '2026-12-03', name, '10'), {
    date: '2026-12-01', value: '4.9', increased: true,
  });
  assert.equal(previousResult(reports, '2026-12-03', name, '4.90').increased, false);
  assert.equal(previousResult(reports, '2026-12-03', name, '<5'), null);
  assert.equal(previousResult(reports, '2026-12-01', name, '10'), null);
});
