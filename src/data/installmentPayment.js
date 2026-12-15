function paise(value) {
  const text = String(value ?? '').replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return 0;
  const n = Math.round(Number(text) * 100);
  return Number.isSafeInteger(n) ? n : 0;
}

export function installmentPayment(form) {
  const rows = form.installments;
  if (!Array.isArray(rows) || !rows.length) return null;
  const scheduled = rows.reduce((sum, row) => sum + paise(row.amount), 0);
  const total = form.amount === '' || form.amount == null ? scheduled : paise(form.amount);
  const receipts = rows.filter(row => row.completed);
  const paid = receipts.reduce((sum, row) => sum + paise(row.amount), 0);
  const modes = new Set(receipts.map(row => row.paymentMode || ''));
  const difference = total - scheduled;
  let error = '';
  if (rows.some(row => !paise(row.amount))) error = 'Enter a positive amount with up to two decimal places for each installment.';
  else if (rows.some(row => !row.dueDate)) error = 'Enter each installment date.';
  else if (difference) error = 'Installments are ₹' + Math.abs(difference) / 100 + (difference > 0 ? ' below' : ' above') + ' the invoice total.';
  return {
    scheduled: scheduled / 100, error,
    payment: {
      ...form, amount: total / 100, paidAmount: paid / 100, pendingAmount: (total - paid) / 100,
      status: !paid ? 'Pending' : paid === total ? 'Paid' : 'Partial',
      paidOn: receipts.map(row => row.dueDate).sort().at(-1) || '',
      paymentMode: modes.size > 1 ? 'Mixed' : receipts[0]?.paymentMode || '',
    },
  };
}

// Split only reconciled receipts. Preserve legacy invoices with inconsistent schedules.
export function paymentReceipts(row) {
  const schedule = installmentPayment(row);
  if (!schedule || schedule.error || row.paidAmount == null || row.paidAmount === ''
    || paise(row.paidAmount) !== paise(schedule.payment.paidAmount)) return [row];
  return row.installments.filter(item => item.completed).map(item => ({
    ...row, paidOn: item.dueDate, paymentMode: item.paymentMode, paidAmount: item.amount,
  }));
}
