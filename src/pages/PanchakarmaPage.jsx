import './panchCourses.css';
import { saveCareRecord } from '../data/cloudStore.js';
import { patientGroups, normalize, sortedDays, dayText, mergeCourse } from '../data/panchCourses.js';
import { useEffect, useMemo, useState } from 'react';
import { Card } from '../components/ui.jsx';
import { useBranch } from '../context/BranchContext.jsx';
import { loadLiveDashboardData } from '../data/liveData.js';
import { CARE_STORAGE, carePatients, readCareState, newCareId, enrollmentBalance, receivedAmount, isoToday } from '../data/carePrograms.js';
import { Field, Modal } from './CareProgramPage.jsx';

const paymentModes = ['', 'Cash', 'GPay'];
const paymentLabel = entry => [dateLabel(entry.date), money(entry.amount), entry.paymentMode].filter(Boolean).join(' · ');
const completionOptions = [{ value: '', label: 'Select status' }, { value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }];
const completionLabel = value => value === 'Yes' || value === 'No' ? value : 'Not recorded';
const money = value => `₹ ${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const dateLabel = value => value ? value.split('-').reverse().join('/') : '—';
export function PanchakarmaPage() {
  const { currentBranch, branchKey } = useBranch();
  const [revision, refresh] = useState(0);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const update = () => refresh(v => v + 1);
    const events = ['storage', 'moms-pathshala:cloud-hydrated', 'moms-pathshala:care-updated'];
    events.forEach(e => window.addEventListener(e, update));
    return () => events.forEach(e => window.removeEventListener(e, update));
  }, []);
  const state = useMemo(() => readCareState(window.localStorage, currentBranch), [currentBranch, revision]);
  const live = useMemo(() => loadLiveDashboardData(currentBranch), [currentBranch, revision]);
  const patients = carePatients(live.clients);
  const automaticPatients = [];
  const enrollments = state.enrollments.filter(e => e.program === 'panchakarma');
  const identity = value => String(value || '').trim().toLowerCase();
  const phone = value => String(value || '').replace(/\D/g, '').slice(-10);
  const samePatient = (entry, name, mobile) => mobile && phone(entry.mobile)
    ? phone(entry.mobile) === phone(mobile)
    : identity(entry.patientName) === identity(name);
  live.appointments.forEach(appointment => {
    const name = Array.isArray(appointment) ? appointment[0] : appointment.Client ?? appointment.client ?? appointment.patientName;
    const mobile = Array.isArray(appointment) ? appointment[1] : appointment.Mobile ?? appointment.mobile;
    const service = Array.isArray(appointment) ? appointment[4] : appointment.Service ?? appointment.service ?? appointment.Type ?? appointment.type;
    if (!/panch(?:a)?karma/i.test(String(service || '')) || !name) return;
    if (automaticPatients.some(entry => samePatient(entry, name, mobile))) return;
    const patient = patients.find(entry => samePatient({ patientName: entry.name, mobile: entry.mobile }, name, mobile));
    automaticPatients.push({
      id: `appointment-panchakarma:${patient?.key || phone(mobile) || identity(name)}`,
      program: 'panchakarma', patientName: patient?.name || name,
      patientKey: patient?.key || '', clientId: patient?.id || '', mobile: patient?.mobile || mobile || '',
      name: 'Panchakarma', totalSessions: 1, serviceIds: [], status: 'Active',
      treatmentDays: [], paymentEntries: [], openingPaidAmount: 0, fee: '', remainingPayment: 0,
    });
  });
  const visibleAppointments = automaticPatients.filter(row =>
    !state.dismissedPanchakarmaAppointments.includes(row.id) &&
    !enrollments.some(entry => samePatient(entry, row.patientName, row.mobile))
  );
  const rows = [...enrollments, ...visibleAppointments].filter(e => `${e.patientName} ${e.name}`.toLowerCase().includes(search.toLowerCase()));
  const update = (key, value) => setDraft(d => ({ ...d, [key]: value }));
  const courseDays = row => row ? (row.treatmentDays || state.sessions.filter(s => s.enrollmentId === row.id).sort((a,b) => a.date.localeCompare(b.date)).map(s => ({ date: s.date, staff: s.therapist || '' }))) : [];
  const [expandedKey, setExpandedKey] = useState('');
  const [merge, setMerge] = useState(null);
  const [visitIndex, setVisitIndex] = useState(null);
  const [original, setOriginal] = useState(null);
  const visit = draft?.treatmentDays[visitIndex];
  const changeDay = changes => setDraft(d=>({...d,treatmentDays:d.treatmentDays.map((day,i)=>i===visitIndex ? {...day,...changes} : day)}));
  const fee = row => row.fee != null && row.fee !== '' ? Number(row.fee) : enrollmentBalance(row,live.payments).received + Number(row.remainingPayment || 0);
  const opening = row => enrollmentBalance(row,live.payments).received - (row.paymentEntries || []).reduce((sum, entry) => sum + Number(entry.amount), 0) - live.payments.filter(p => p.careEnrollmentId === row.id).reduce((sum, p) => sum + receivedAmount(p), 0);
  const summary = row => {
    const paid = enrollmentBalance(row,live.payments).received;
    return row.treatmentDays.map((d,i)=>'Day '+(i+1)+' · '+dateLabel(d.date)).join(', ') +
      ' — Total '+money(row.fee)+' · Paid '+money(paid)+' · Pending '+money(row.fee-paid);
  };
  const key = branchKey(CARE_STORAGE);
  const check = (latest, row) => {
    if (JSON.stringify(latest.enrollments.find(e=>e.id===row.id)) !== JSON.stringify(row)) throw Error('This record changed. Reopen it before saving.');
  };
  let preview;
  if (merge?.ids.length) {
    try {
      const main = {...merge.main, openingPaidAmount:opening(merge.main), fee:fee(merge.main)};
      preview = mergeCourse(main, merge.copies.filter(r=>merge.ids.includes(r.id)),live.payments,state.sessions);
      preview.remainingPayment = preview.fee - enrollmentBalance(preview,live.payments).received;
      if (preview.remainingPayment < 0) throw Error('Payments exceed the fee. Review receipts first.');
    } catch (e) { preview = {error:e.message}; }
  }
  const combine = async () => {
    if (!preview || preview.error) return setError(preview?.error || 'Select entries to merge.');
    if (!window.confirm(summary(preview) + '\nMerge these entries for the same patient and course?')) return;
    try {
      const raw = window.localStorage.getItem(key);
      const latest = readCareState(window.localStorage,currentBranch);
      check(latest,merge.main);
      merge.copies.filter(r=>merge.ids.includes(r.id)).forEach(r=>check(latest,r));
      if (latest.sessions.some(s=>merge.ids.includes(s.enrollmentId))) throw Error('Check linked appointments.');
      await saveCareRecord(key,raw,{enrollments:latest.enrollments.filter(r=>!merge.ids.includes(r.id)).map(r=>r.id===preview.id ? preview : r)});
      setMerge(null);
      setMessage('Merged successfully. ' + summary(preview));
    } catch(e) { setError(e.message); }
  };
  const restoreDay = async (row,index) => {
    try {
      const raw = window.localStorage.getItem(key);
      const latest = readCareState(window.localStorage,currentBranch);
      check(latest,row);
      const day = row.removedDays[index];
      if (courseDays(row).some(d=>d.date===day.date)) throw Error('A visit already exists for this date.');
      const treatmentDays = sortedDays([...courseDays(row),day]);
      const restored = {...row,treatmentDays,startDate:treatmentDays[0].date,removedDays:row.removedDays.filter((_,i)=>i!==index)};
      await saveCareRecord(key,raw,{enrollments:latest.enrollments.map(r=>r.id===row.id ? restored : r)});
      setMessage('Day restored.');
    } catch(e) { setMessage(e.message); }
  };
  const open = (row, logVisit = false, index) => {
    setError('');
    setMessage('');
    setOriginal(enrollments.includes(row) ? row : null);
    const days = sortedDays(courseDays(row));
    const today = isoToday();
    const found = days.findIndex(d=>d.date===today);
    const target = index ?? (found < 0 ? days.length : found);
    setVisitIndex(logVisit ? target : null);
    if (logVisit) {
      const existing = days[target];
      const staffName = existing?.staffName ?? row.staffName ?? '';
      days[target] = existing ? {...existing, staffName, treatment:dayText(existing)} :
        {date:found < 0 ? today : '', staffName,staff:staffName,treatment:'',remark:''};
    }
    setDraft({ doctorName: '', staffName: '', duration: '', dose: '', patientEntryMode: 'existing', patientName: '', patientKey: '', name: '', totalSessions: 1, installmentDate: '', feedbackTaken: '', reviewGiven: '', feedbackBy: '', feedbackDate: '', reviewBy: '', reviewDate: '', ...row,
      fee: row ? fee(row) : '',
      openingPaidAmount: row ? opening(row) : 0,
      newPayment: '', paymentMode: '', paymentDate: logVisit ? days[target].date : today,
      treatmentDays: days });
  };
  const remove = async row => {
    if (!window.confirm(`Delete the Panchkarma entry for ${row.patientName} (${row.name})? This removes its treatment days and visit payment history.`)) return;
    try {
      const latest = readCareState(window.localStorage, currentBranch);
      if (loadLiveDashboardData(currentBranch).payments.some(payment => payment.careEnrollmentId === row.id)) {
        setMessage('This entry has linked receipts. Remove the linked receipts in Payments before deleting the Panchkarma entry.');
        return;
      }
      const remaining = latest.enrollments.filter(entry => entry.id !== row.id);
      const appointment = automaticPatients.find(entry => entry.id === row.id || samePatient(row, entry.patientName, entry.mobile));
      const dismissed = new Set(latest.dismissedPanchakarmaAppointments);
      if (appointment && !remaining.some(entry => entry.program === 'panchakarma' && samePatient(entry, appointment.patientName, appointment.mobile))) {
        dismissed.add(appointment.id);
      }
      if (enrollments.includes(row)) check(latest,row);
      await saveCareRecord(key,window.localStorage.getItem(key),{
        ...latest,
        enrollments: remaining,
        sessions: latest.sessions.filter(session => session.enrollmentId !== row.id),
        dismissedPanchakarmaAppointments: [...dismissed],
      });
      setMessage('Panchkarma entry deleted.');
    } catch {
      setMessage('Could not delete the Panchkarma entry. Please try again.');
    }
  };
  const save = async () => {
    const directEntry = draft.patientEntryMode === 'direct';
    const patient = directEntry ? null : patients.find(p => p.key === draft.patientKey);
    if (!draft.id && (directEntry ? !draft.patientName.trim() : !patient)) {
      setError(directEntry ? 'Enter the patient name.' : 'Select a patient name.'); return;
    }
    if (!draft.name.trim() || !Number.isInteger(Number(draft.totalSessions)) || Number(draft.totalSessions) < 1) { setError('Enter the type of Panchkarma and total days suggested by doctor.'); return; }
    if (visitIndex !== null && !visit.treatment?.trim()) return setError('Enter the treatment done.');
    if (new Set(draft.treatmentDays.map(d=>d.date)).size !== draft.treatmentDays.length) return setError('This date already has a visit. Edit that day instead.');
    if (draft.treatmentDays.some(d => !d.date)) { setError('Enter a date for each day.'); return; }
    if (draft.fee === '' || !Number.isFinite(Number(draft.fee)) || Number(draft.fee) < 0) { setError('Enter a valid total service amount.'); return; }
    if (!Number.isFinite(Number(draft.openingPaidAmount)) || Number(draft.openingPaidAmount) < 0) { setError('Enter a valid earlier paid amount.'); return; }
    if (!Number.isFinite(Number(draft.newPayment)) || Number(draft.newPayment) < 0) { setError('Enter a valid payment amount.'); return; }
    if (Number(draft.newPayment) > 0 && !draft.paymentDate) { setError('Enter the payment date.'); return; }
    if (Number(draft.newPayment) > 0 && !paymentModes.slice(1).includes(draft.paymentMode)) { setError('Select Cash or GPay for this payment.'); return; }
    try {
      const latest = readCareState(window.localStorage, currentBranch);
      const latestPayments = loadLiveDashboardData(currentBranch).payments;
      if (original) check(latest,original);
      const existing = latest.enrollments.find(e => e.id === draft.id);
      if (draft.id && !existing && (!visibleAppointments.some(row => row.id === draft.id) || latest.dismissedPanchakarmaAppointments.includes(draft.id))) {
        setError('This entry is no longer available. Close the form and reopen the patient list.'); return;
      }
      if (!draft.id && matchingCourses.some(row =>
        identity(row.name) === identity(draft.name) && courseDays(row).length < row.totalSessions
      ) && !window.confirm('This patient may already have an unfinished course of this type. Select Cancel and use Log visit to continue it, or OK to create a separate course.')) return;
      const balance = enrollmentBalance(draft, latestPayments);
      const dueInPaise = Math.round(Number(draft.fee) * 100) - Math.round(balance.received * 100) - Math.round(Number(draft.newPayment) * 100);
      if (dueInPaise < 0) { setError('Total service amount cannot be less than the payments received.'); return; }
      const paymentEntries = [...(draft.paymentEntries || [])];
      if (Number(draft.newPayment) > 0) paymentEntries.push({ id: newCareId(), amount: Number(draft.newPayment), date: draft.paymentDate, paymentMode: draft.paymentMode });
      const row = { ...draft, openingPaidAmount: Number(draft.openingPaidAmount), paymentEntries, id: draft.id || newCareId(), program: 'panchakarma', patientKey: draft.patientKey || `direct:${newCareId()}`, patientName: patient?.name || draft.patientName.trim(), clientId: patient?.id || draft.clientId, mobile: patient?.mobile || draft.mobile,
        totalSessions: Number(draft.totalSessions), startDate: draft.treatmentDays[0]?.date || (existing?.treatmentDays ? '' : draft.startDate) || '', serviceIds: draft.serviceIds || [], status: draft.status || 'Active', fee: Number(draft.fee), remainingPayment: dueInPaise / 100 };
      delete row.newPayment; delete row.paymentMode; delete row.paymentDate; delete row.patientEntryMode;
      row.treatmentDays = sortedDays(row.treatmentDays);
      row.startDate = row.treatmentDays[0]?.date || row.startDate;
      const next = existing ? latest.enrollments.map(e=>e.id===row.id ? row : e) : [row,...latest.enrollments];
      await saveCareRecord(key,window.localStorage.getItem(key),{enrollments:next});
      setExpandedKey(patientGroups([row])[0][0]);
      setDraft(null); setMessage('Panchkarma record saved.');
    } catch(e) { setError(e.message); }
  };
  const selectedPatient = draft && patients.find(patient => patient.key === draft.patientKey);
  const matchingCourses = draft && !draft.id
    ? enrollments.filter(row => samePatient(row, selectedPatient?.name || draft.patientName, selectedPatient?.mobile))
    : [];
  return <div className="care-page care-panchakarma">
    <div className="care-page-heading"><h1>Panchkarma</h1><button className="pill primary-action" onClick={() => open()}>+ Add Patient</button></div>
    {message && <p className="care-notice" role="status">{message}</p>}
    <Card title="Patients">
      <Field label="Search patient" value={search} onChange={setSearch}/>
      <div className="pc-list">
        {patientGroups(rows).map(([key, courses]) => {
          const expanded = expandedKey === key;
          const first = courses[0];
          const single = courses.length === 1;
          const count = courseDays(first).length;
          const balance = enrollmentBalance(first, live.payments);
          return <section key={key} className="pc-profile">
            <button type="button" className="pc-summary" aria-expanded={expanded} onClick={() => setExpandedKey(expanded ? '' : key)}>
              <strong>{expanded ? '▾' : '▸'} {first.patientName}</strong>
              <span>{single ? first.name : courses.length + ' records'}</span>
              {single && enrollments.includes(first) && <>
                <span>{count} / {first.totalSessions} days {count >= first.totalSessions && '· Completed'}
                  <progress value={count} max={first.totalSessions}/></span>
                <span>Total <b>{money(fee(first))}</b></span>
                <span>Paid <b>{money(balance.received)}</b></span>
                <span>Pending <b>{money(Math.max(0, fee(first)-balance.received))}</b></span>
              </>}
            </button>
            {expanded && courses.map(row => {
              if (!enrollments.includes(row)) return <div className="pc-course" key={row.id}>
                <button className="pill primary-action" onClick={() => open(row)}>Start treatment</button>
                <button className="pill" onClick={() => remove(row)}>Dismiss appointment</button>
              </div>;
              const days = courseDays(row);
              const paid = enrollmentBalance(row, live.payments).received;
              const copies = enrollments.filter(other => other.id !== row.id && Number(other.totalSessions) === 1 &&
                normalize(row.patientName) === normalize(other.patientName) && normalize(row.name) === normalize(other.name));
              const todayIndex = days.findIndex(d => d.date === isoToday());
              return <article className="pc-course" key={row.id}>
                <div className="pc-actions">
                  <strong>{row.name} · {days.length}/{row.totalSessions} days {days.length >= row.totalSessions && '· Completed'}</strong>
                  <button className="pill primary-action" onClick={() => open(row, true)}>
                    {todayIndex >= 0 ? "Edit today's treatment" : days.length >= row.totalSessions ? '+ Extra day' : "+ Add today's treatment"}
                  </button>
                  <button className="pill" onClick={() => open(row)}>Edit course</button>
                  <button className="pill" onClick={() => remove(row)}>Delete course</button>
                </div>
                <p>Doctor: {row.doctorName || '—'} · Staff: {row.staffName || '—'} · Duration: {row.duration || '—'} · Dose: {row.dose || '—'}</p>
                {!single && <p>Total {money(fee(row))} · Paid {money(paid)} · Pending {money(Math.max(0,fee(row)-paid))}</p>}
                <div className="care-table-wrap"><table className="care-table">
                  <thead><tr>{['Day','Date','Treatment / Observation','Staff','Payment','Action'].map(label => <th key={label}>{label}</th>)}</tr></thead>
                  <tbody>{Array.from({length:Math.max(days.length, Math.min(365, Number(row.totalSessions)))}, (_,i) => {
                    const day = days[i];
                    return <tr key={i}><td>Day {i+1}</td><td>{day ? dateLabel(day.date) : 'Pending'}</td>
                      <td>{day && <>{dayText(day) || '—'}<small>{day.remark}</small></>}</td>
                      <td>{day && (day.staffName || row.staffName || '—')}</td>
                      <td>{day && (row.paymentEntries || []).filter(p => p.date === day.date).map(p => money(p.amount)).join(' + ')}</td>
                      <td>{day ? <button className="pill" onClick={() => open(row,true,i)}>Edit</button> :
                        i === days.length && <button className="pill" onClick={() => open(row,true,i)}>+ Add</button>}</td></tr>;
                  })}</tbody>
                </table></div>
                <details><summary>Payments, feedback &amp; review</summary>
                  <p>Earlier payments: {money(opening(row))} · Installment: {dateLabel(row.installmentDate)}</p>
                  {(row.paymentEntries || []).map(p => <p key={p.id}>{paymentLabel(p)}</p>)}
                  {live.payments.filter(p=>p.careEnrollmentId===row.id).map((p,i)=><p key={i}>Linked receipt · {money(receivedAmount(p))}</p>)}
                  <p>Feedback: {completionLabel(row.feedbackTaken)} · {row.feedbackBy} {dateLabel(row.feedbackDate)}</p>
                  <p>Google review: {completionLabel(row.reviewGiven)} · {row.reviewBy} {dateLabel(row.reviewDate)}</p>
                </details>
                {!!row.removedDays?.length && <details><summary>Removed days ({row.removedDays.length})</summary>
                  {row.removedDays.map((day,i) => <p key={i}>{dateLabel(day.date)} · {dayText(day)}
                    <button className="pill" onClick={() => restoreDay(row,i)}>Restore</button></p>)}
                </details>}
                {row.totalSessions > 1 && copies.length > 0 && <button className="pill" onClick={() => {
                  setMerge({main:row, copies, ids:[]}); setError(''); setMessage('');
                }}>Merge duplicate days</button>}
              </article>;
            })}
          </section>;
        })}
        {!rows.length && <p className="care-empty">No Panchkarma records found.</p>}
      </div>
    </Card>
    {merge && <Modal title="Merge duplicate days" onClose={() => setMerge(null)} onSave={combine} error={error}>
      <div className="care-full">
        <strong>{merge.main.patientName} · {merge.main.name} · {merge.main.totalSessions} days</strong>
        <p>Keep this course fee and opening payment. Combine dated payments by receipt ID. Count each date once and retain original records in the course backup.</p>
        {merge.copies.map(item => <label className="pc-choice" key={item.id}>
          <input type="checkbox" checked={merge.ids.includes(item.id)} onChange={e=>setMerge({...merge,ids:e.target.checked ? [...merge.ids,item.id] : merge.ids.filter(id=>id!==item.id)})}/>
          {item.patientName} · {item.mobile || 'No mobile'} · {courseDays(item).map(d=>dateLabel(d.date)).join(', ')} · Total {money(fee(item))} · Paid {money(enrollmentBalance(item,live.payments).received)}
        </label>)}
        {preview && <p role="status">{preview.error || summary(preview)}</p>}
      </div>
    </Modal>}
    {draft && visitIndex !== null && <Modal title={'Day ' + (visitIndex+1) + ' · ' + draft.patientName} onClose={() => setDraft(null)} onSave={save} error={error}>
      <div className="care-full"><strong>{draft.name} · {draft.totalSessions} days</strong>
        <p>Doctor: {draft.doctorName || '—'} · Duration: {draft.duration || '—'} · Dose: {draft.dose || '—'}</p></div>
      <Field label="Date" type="date" required value={visit.date} onChange={date=>{changeDay({date});update('paymentDate',date);}}/>
      <Field label="Staff" value={visit.staffName} onChange={staffName=>changeDay({staffName,staff:staffName})}/>
      <Field label="Treatment done" type="textarea" value={visit.treatment} onChange={treatment=>changeDay({treatment})}/>
      <Field label="Improvement / remark" type="textarea" value={visit.remark} onChange={remark=>changeDay({remark})}/>
      <Field label="Payment received (optional)" type="number" step="0.01" min="0" value={draft.newPayment} onChange={v=>update('newPayment',v)}/>
      {Number(draft.newPayment)>0 && <Field label="Payment mode" options={paymentModes} required value={draft.paymentMode} onChange={v=>update('paymentMode',v)}/>}
      <div className="care-full">Pending {money(Math.max(0,draft.fee-enrollmentBalance(draft,live.payments).received-Number(draft.newPayment || 0)))}</div>
    </Modal>}
    {draft && visitIndex === null && <Modal title="Panchkarma" onClose={() => setDraft(null)} onSave={save} error={error}>
      <fieldset className="care-full care-form-grid panchkarma-details-box">
        <legend>Doctor details</legend>
        <Field label="Doctor name" value={draft.doctorName} onChange={v => update('doctorName',v)}/>
      {!draft.id && <div className="care-full">
        <Field label="Patient entry" value={draft.patientEntryMode} onChange={v => setDraft(d => ({ ...d, patientEntryMode: v, patientKey: '', patientName: '' }))} options={[{value:'existing',label:'Select existing patient'},{value:'direct',label:'Type patient name (without consultation)'}]}/>
      </div>}
      {draft.id ? <div className="field-block"><span>Patient name</span><strong>{draft.patientName}</strong></div> : draft.patientEntryMode === 'direct' ?
        <Field label="Patient name" required value={draft.patientName} onChange={v => update('patientName',v)}/> :
        <Field label="Patient name" required value={draft.patientKey} onChange={v => update('patientKey',v)} options={[{value:'',label:'Select patient'},...patients.map(p => ({value:p.key,label:p.name}))]}/>}

      {matchingCourses.length > 0 && <div className="care-full">
        <h3>Continue an existing course</h3>
        {matchingCourses.map(row => <button type="button" className="pill" key={row.id} onClick={() => open(row, courseDays(row).length < row.totalSessions)}>
          {courseDays(row).length < row.totalSessions ? 'Log visit' : 'Edit course'} · {courseDays(row).length}/{row.totalSessions} days · {row.name} · {dateLabel(row.startDate)}
        </button>)}
        <p className="care-hint">Use Log visit to keep the saved service amount and payment history. Use the fields below to start a new course.</p>
      </div>}
      <Field label="Type of Panchkarma" required value={draft.name} onChange={v => update('name',v)}/>
      <Field label="Duration (include unit, e.g. minutes or days)" value={draft.duration} onChange={v => update('duration',v)}/>
      <Field label="Dose (include unit)" value={draft.dose} onChange={v => update('dose',v)}/>
      <Field label="Total days suggested by doctor" type="number" min="1" step="1" required value={draft.totalSessions} onChange={v => update('totalSessions',v)}/>
      </fieldset>
      <fieldset className="care-full care-form-grid panchkarma-details-box">
        <legend>Staff details & payment</legend>
        <Field label="Staff name" value={draft.staffName} onChange={v => update('staffName',v)}/>
      <div className="care-full"><h3>Day and date</h3>{draft.treatmentDays.map((day,i) => <div className="care-form-grid" key={i}>
        <Field label={`Day ${i+1} date`} type="date" required value={day.date} onChange={v => update('treatmentDays',draft.treatmentDays.map((d,j) => j===i ? {...d,date:v} : d))}/>
        <Field label={`Day ${i+1} staff / previous notes`} value={day.staff} onChange={v => update('treatmentDays',draft.treatmentDays.map((d,j) => j===i ? {...d,staff:v,...(d.staffName != null ? {staffName:v} : {})} : d))}/>
        <Field label={`Day ${i+1} treatment`} value={day.treatment} onChange={v=>update('treatmentDays',draft.treatmentDays.map((d,j)=>j===i ? {...d,treatment:v} : d))}/>
        <button type="button" className="pill" onClick={() => setDraft(d=>({...d, treatmentDays:d.treatmentDays.filter((_,j)=>j!==i), removedDays:day.date ? [...(d.removedDays || []),day] : d.removedDays}))}>Remove day {i+1}</button>
      </div>)}<button type="button" className="pill" onClick={() => setDraft(current => ({
        ...current,
        treatmentDays: [...current.treatmentDays, { date: '', staff: '' }],
      }))}>+ Add day</button></div>
      <Field label="Total service amount" type="number" min="0" step="0.01" required value={draft.fee} onChange={v => update('fee',v)}/>
      <div className="field-block"><Field label="Earlier paid amount" type="number" min="0" step="0.01" value={draft.openingPaidAmount} onChange={v => update('openingPaidAmount',v)}/><button type="button" className="pill" onClick={() => update('openingPaidAmount', 0)}>Clear earlier amount</button></div>
      <div className="field-block"><span>Already paid (automatic)</span><strong>{money(enrollmentBalance(draft,live.payments).received)}</strong></div>
      <Field label="Add payment this visit" type="number" min="0" step="0.01" value={draft.newPayment} onChange={v => update('newPayment',v)}/>
      <Field label="Payment mode" value={draft.paymentMode} options={paymentModes} required={Number(draft.newPayment) > 0} onChange={v => update('paymentMode',v)}/>
      <Field label="Payment date" type="date" value={draft.paymentDate} onChange={v => update('paymentDate',v)}/>
      <div className="field-block"><span>Pending amount (automatic)</span><strong>{money(Math.max(0, Number(draft.fee || 0) - enrollmentBalance(draft,live.payments).received - Number(draft.newPayment || 0)))}</strong></div>
      {(draft.paymentEntries || []).length > 0 && <div className="care-full"><h3>Payment history</h3>{draft.paymentEntries.map((entry, index) => <p key={entry.id}>{paymentLabel(entry)} <button type="button" className="pill" onClick={() => update('paymentEntries', draft.paymentEntries.filter((_, i) => i !== index))}>Remove payment</button></p>)}</div>}
      <Field label="Installment date" type="date" value={draft.installmentDate} onChange={v => update('installmentDate',v)}/>
      </fieldset>
      <Field label="Feedback taken?" value={draft.feedbackTaken} onChange={v => update('feedbackTaken',v)} options={completionOptions}/>
      <Field label="Google review given?" value={draft.reviewGiven} onChange={v => update('reviewGiven',v)} options={completionOptions}/>
      <Field label="Feedback taken by" value={draft.feedbackBy} onChange={v => update('feedbackBy',v)}/><Field label="Feedback date" type="date" value={draft.feedbackDate} onChange={v => update('feedbackDate',v)}/>
      <Field label="Google review taken by" value={draft.reviewBy} onChange={v => update('reviewBy',v)}/><Field label="Google review date" type="date" value={draft.reviewDate} onChange={v => update('reviewDate',v)}/>
    </Modal>}
  </div>;
}
