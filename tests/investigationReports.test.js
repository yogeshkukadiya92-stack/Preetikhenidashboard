import assert from 'node:assert/strict';
import test from 'node:test';
import { collectReports, combineInvestigation } from '../src/data/investigationReports.js';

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
