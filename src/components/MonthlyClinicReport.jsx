import { useMemo, useState } from 'react';
import { Card } from './ui.jsx';
import { buildMonthlyClinicReport } from '../data/monthlyClinicReport.js';
const money = value => `₹ ${value.toLocaleString('en-IN')}`;
export function MonthlyClinicReport({ data, branch }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  const [filters, setFilters] = useState({ type: '', source: '', service: '', mode: '' });
  const [patientFilters, setPatientFilters] = useState({ search: '', type: '', service: '', source: '' });
  const report = useMemo(() => buildMonthlyClinicReport(data, month, filters), [data, month, filters]);
  const normalize = value => String(value ?? '').trim().toLowerCase();
  const sourceOptions = [...new Map(report.patients.map(p => {
    const source = p.source?.trim() || 'Unknown';
    return [normalize(source), source];
  })).values()].sort((a, b) => a.localeCompare(b));
  const visiblePatients = report.patients.filter(p => {
    const services = p.services || [p.service];
    const query = normalize(patientFilters.search);
    return (!query || [p.name, p.id, p.mobile].some(value => normalize(value).includes(query)))
      && (!patientFilters.type || p.type === patientFilters.type)
      && (!patientFilters.service || services.includes(patientFilters.service) || (services.includes('Skin & Hair') && ['Skin', 'Hair'].includes(patientFilters.service)))
      && (!patientFilters.source || normalize(p.source?.trim() || 'Unknown') === normalize(patientFilters.source));
  });
  const patientSelect = (field, label, values) => <label className="field-block"><span>{label}</span><select className="lead-input" value={patientFilters[field]} onChange={e => setPatientFilters(f => ({ ...f, [field]: e.target.value }))}><option value="">All</option>{values.map(value => <option key={value} value={value}>{value}</option>)}</select></label>;
  const sum = (mode, category) => report.collections.filter(p => (!mode || p.mode === mode) && (!category || p.category === category)).reduce((n, p) => n + p.amount, 0);
  const cards = [
    ['Total Patients', report.patients.length], ['New Patients', report.patients.filter(p => p.type === 'New').length],
    ['Old Patients', report.patients.filter(p => p.type === 'Old').length], ['Social Media Patients', report.patients.filter(p => p.sourceGroup === 'Social Media').length],
    ...['Weight Loss', 'Skin', 'Hair', 'Panchakarma', 'Garbhsanskar'].map(service => [service, report.patients.filter(p => (p.services || [p.service]).includes(service) || ((p.services || [p.service]).includes('Skin & Hair') && ['Skin', 'Hair'].includes(service))).length]),
    ['Consultation / File Charge · Total', money(sum('', 'File Charge'))], ['Consultation / File Charge · GPay', money(sum('GPay', 'File Charge'))], ['Consultation / File Charge · Cash', money(sum('Cash', 'File Charge'))],
    ['Total Collection', money(sum())], ['All Fees · GPay', money(sum('GPay'))], ['All Fees · Cash', money(sum('Cash'))], ['Unclassified Fees', money(sum('', 'Unclassified'))], ['Other / Unknown Mode', money(sum('Other / Unknown'))],
  ];
  const select = (field, label, values) => <label className="field-block"><span>{label}</span><select className="lead-input" value={filters[field]} onChange={e => setFilters(f => ({ ...f, [field]: e.target.value }))}><option value="">All</option>{values.map(v => <option key={v}>{v}</option>)}</select></label>;
  return <Card title="Monthly Patient & Collection Report" subtitle={`${branch} · Month-end summary`} className="monthly-clinic-report">
    <div className="monthly-report-filters">
      <label className="field-block"><span>Report Month</span><input className="lead-input" type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value); }} /></label>
      {select('type', 'Patient Type', ['New', 'Old'])}{select('source', 'Patient Source', ['Social Media', 'Other', 'Unknown'])}
      {select('service', 'Service', [...new Set(['Weight Loss', 'Skin', 'Hair', 'Garbhsanskar', ...report.services])])}
      {select('mode', 'Collection Mode', ['GPay', 'Cash', 'Other / Unknown'])}
      <button className="pill" type="button" onClick={() => setFilters({ type: '', source: '', service: '', mode: '' })}>Reset Filters</button>
    </div>
    <p className="subtle">Unique patients with a registration, programme enrolment, completed programme session or non-cancelled appointment in this month. New = first recorded date in this month; old = earlier date. Mode filters collections; patient filters apply to both. Only received amounts count as collection.</p>
    <div className="monthly-report-stats">{cards.map(([label, value]) => <div className="mini-stat" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <p className="subtle">Skin & Hair patients appear in both service counts. Consultation totals include only received payments with Fee Type “File Charge”. Medicine, treatment, package, other consultation and unclassified fees are excluded.{report.unknownDates ? ` ${report.unknownDates} patient(s) have no recorded date and are excluded.` : ''}</p>
    <div className="monthly-report-filters" role="group" aria-label="Patient list filters">
      <label className="field-block"><span>Search patients</span><input className="lead-input" type="search" placeholder="Name, patient ID or mobile" value={patientFilters.search} onChange={e => setPatientFilters(f => ({ ...f, search: e.target.value }))} /></label>
      {patientSelect('type', 'Patient Type', ['New', 'Old', 'Unknown'])}
      {patientSelect('service', 'Service', [...new Set(['Skin', 'Hair', ...report.services])])}
      {patientSelect('source', 'Source / Reference', sourceOptions)}
      <button className="pill" type="button" onClick={() => setPatientFilters({ search: '', type: '', service: '', source: '' })}>Reset Patient Filters</button>
    </div>
    <p className="subtle" aria-live="polite">Showing {visiblePatients.length} of {report.patients.length} patients. These filters apply to the patient list.</p>
    <div className="table-wrap"><table><thead><tr><th>Patient</th><th>Patient ID</th><th>Type</th><th>Service</th><th>Source / Reference</th></tr></thead><tbody>{visiblePatients.map(p => <tr key={p.key}><td>{p.name}</td><td>{p.id || '—'}</td><td>{p.type}</td><td>{(p.services || [p.service]).join(', ')}</td><td>{p.source || 'Unknown'}</td></tr>)}</tbody></table>{!visiblePatients.length && <p className="subtle">No patients match this month and filters.</p>}</div>
  </Card>;
}
