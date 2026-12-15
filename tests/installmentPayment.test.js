import test from 'node:test';
import assert from 'node:assert/strict';
import { installmentPayment } from '../src/data/installmentPayment.js';
import { buildMonthlyClinicReport } from '../src/data/monthlyClinicReport.js';

const first = { amount: '400.10', completed: true, dueDate: '2026-11-17', paymentMode: 'Cash' };
const second = { amount: '599.90', completed: false, dueDate: '2026-12-15', paymentMode: 'GPay' };
const draft = { invoice: 'INV-1', amount: '1000', paidAmount: '1000', status: 'Paid', installments: [first, second] };

test('completed rows replace stale totals and survive reopening', () => {
  const { payment, error } = installmentPayment(draft);
  assert.equal(error, '');
  assert.deepEqual([payment.paidAmount, payment.pendingAmount, payment.status, payment.paidOn], [400.1, 599.9, 'Partial', first.dueDate]);
  assert.deepEqual(installmentPayment(JSON.parse(JSON.stringify(payment))).payment, payment);
  const unpaid = installmentPayment({ ...draft, installments: [{ ...first, completed: false }, second] }).payment;
  assert.deepEqual([unpaid.status, unpaid.paidAmount, unpaid.pendingAmount, unpaid.paidOn], ['Pending', 0, 1000, '']);
});

test('invoice mismatch, missing amount or date block save', () => {
  assert.equal(installmentPayment({ ...draft, amount: '' }).payment.amount, 1000);
  for (const amount of ['999', '1001']) assert.ok(installmentPayment({ ...draft, amount }).error);
  for (const patch of [{ amount: '' }, { amount: '-1' }, { dueDate: '' }])
    assert.ok(installmentPayment({ ...draft, installments: [first, { ...second, ...patch }] }).error);
  assert.equal(installmentPayment({ installments: [] }), null);
});

test('monthly report counts each completed receipt once in its month and mode', () => {
  const { payment } = installmentPayment({ ...draft, installments: [first, { ...second, completed: true }] });
  assert.deepEqual([payment.status, payment.pendingAmount, payment.paymentMode], ['Paid', 0, 'Mixed']);
  const report = month => buildMonthlyClinicReport({ payments: [payment] }, month).collections.map(r => [r.mode, r.amount]);
  assert.deepEqual(report('2026-11'), [['Cash', 400.1]]);
  assert.deepEqual(report('2026-12'), [['GPay', 599.9]]);
});
