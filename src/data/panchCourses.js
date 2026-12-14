export const normalize = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
const phone = row => String(row.mobile || '').replace(/\D/g, '').slice(-10);
const id = row => normalize(row.clientId || (row.patientKey?.startsWith('id:') ? row.patientKey.slice(3) : ''));

export function patientGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = id(row) ? 'id:' + id(row) : normalize(row.patientName) + ':' + phone(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.entries()];
}

export const sortedDays = days => [...days].sort((a,b) => a.date.localeCompare(b.date));
export const dayText = day => day.treatment ?? day.staff ?? '';

export function mergeCourse(main, copies, payments, sessions) {
  const all = [main, ...copies];
  if (!copies.length || new Set(all.map(r => r.id)).size !== all.length ||
    all.some(r => r.program !== 'panchakarma' || normalize(r.patientName) !== normalize(main.patientName) ||
      normalize(r.name) !== normalize(main.name)) ||
    [id, phone].some(field => new Set(all.map(field).filter(Boolean)).size > 1)) {
    throw Error('Check the patient and treatment before merging.');
  }
  if (copies.some(r => payments.some(p => p.careEnrollmentId === r.id) || sessions.some(s => s.enrollmentId === r.id))) {
    throw Error('A separate entry has linked receipts or appointments. Review those before merging.');
  }
  const byDate = new Map(), receipts = new Map();
  for (const row of all) {
    if (!row.treatmentDays?.length || row.treatmentDays.some(d => !d.date)) throw Error('Enter the missing visit dates first.');
    for (const day of row.treatmentDays) {
      const previous = byDate.get(day.date);
      if (!previous) byDate.set(day.date, {...day});
      else {
        const combine = (...parts) => [...new Set(parts.filter(Boolean))].join(' · ');
        previous.treatment = combine(dayText(previous), dayText(day));
        previous.remark = combine(previous.remark, day.remark);
        previous.staff = combine(previous.staffName || main.staffName, day.staffName || row.staffName);
        previous.staffName = previous.staff;
      }
    }
    for (const entry of row.paymentEntries || []) {
      if (!entry.id || (receipts.has(entry.id) && JSON.stringify(receipts.get(entry.id)) !== JSON.stringify(entry))) throw Error('Check the receipt IDs before merging.');
      receipts.set(entry.id, entry);
    }
  }
  const treatmentDays = sortedDays(byDate.values());
  return {...main, treatmentDays, startDate:treatmentDays[0].date, paymentEntries:[...receipts.values()],
    mergeHistory:[...(main.mergeHistory || []), {at:new Date().toISOString(), originals:all.map(({mergeHistory,...row})=>row)}]};
}
