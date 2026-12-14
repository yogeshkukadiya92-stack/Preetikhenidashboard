import { commitTreatment, treatmentHistory } from '../data/cloudStore.js';
import Installments, { missingInstallmentDate } from '../components/Installments.jsx';
import { sortMeals } from '../data/sortMeals.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { jsPDF } from 'jspdf';
import { ChevronRight } from '../components/icons.jsx';
import { ActionMenu, Card, StatusPill, Tag } from '../components/ui.jsx';
import { clearDietDraft, dietDraftKey, useDietDraft } from '../components/useDietDraft.js';
import { useBranch } from '../context/BranchContext.jsx';
import { readCareState, validateCareReceiptEdit } from '../data/carePrograms.js';
import { GenericModulePage } from './GenericModulePage.jsx';
import {
  accounts,
  clients,
  coachingBatches,
  communicationTemplates,
  forms,
  formResponses,
  integrations,
  inventoryItems,
  leads,
  packages,
  payments,
  portalFeatures,
  settingsItems,
  sheetTabs,
  staffRoles,
  syncPreviewRows,
  services,
  treatmentPlans,
  users,
} from '../data/appConfig.js';
import { loadAllLocalResponses, loadForms as loadSavedForms } from '../data/formStore.js';
import { getAuthSession, hashPassword, STAFF_PERMISSION_OPTIONS, getAllUsers, saveAuthUser, deleteAuthUser } from '../data/auth.js';
import { loadServiceCatalog, serviceNames } from '../data/serviceCatalog.js';
import { loadLiveDashboardData } from '../data/liveData.js';
import { appointmentVisitId, removeAppointmentFromJourneys } from '../data/appointmentJourney.js';
import {
  AYURVEDIC_GUIDELINES,
  CLINICAL_DIET_PRESETS,
  COMMON_MEAL_NAMES,
  DIET_GOAL_PRESETS,
  QUICK_MEAL_SLOTS,
} from './ClientJourneyPage.jsx';

function downloadText(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function sanitizeFilename(value, fallback = 'invoice') {
  const name = String(value ?? '').trim().replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '');
  return name || fallback;
}

function formatInvoiceAmount(value) {
  const amount = parseMoney(value);
  return amount ? `Rs. ${amount.toLocaleString('en-IN')}` : 'Rs. 0';
}

async function downloadPaymentInvoicePdf(row) {
  const payment = normalizePaymentRecord(row);
  const invoice = payment.invoice || nextInvoiceNumber([]);
  const issuedOn = payment.paidOn || new Date().toISOString().slice(0, 10);
  const pending = parseMoney(payment.pendingAmount);
  const status = payment.status || (pending > 0 ? 'Pending' : 'Paid');
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 16;
  const contentWidth = pageWidth - margin * 2;

  doc.setFillColor(14, 91, 82);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text("Mom's Pathshala", margin, 15);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('Care, consultation and treatment services', margin, 22);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('PAYMENT INVOICE', pageWidth - margin, 16, { align: 'right' });
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Invoice: ${invoice}`, pageWidth - margin, 23, { align: 'right' });
  doc.text(`Date: ${issuedOn}`, pageWidth - margin, 28, { align: 'right' });

  let y = 44;
  doc.setTextColor(22, 63, 51);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('BILLED TO', margin, y);
  doc.setFontSize(13);
  doc.text(payment.client || 'Patient name not saved', margin, y + 7);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(85, 112, 103);
  doc.text(`Payment Mode: ${payment.paymentMode || '-'}`, margin, y + 14);
  doc.text(`Status: ${status}`, pageWidth - margin, y + 7, { align: 'right' });
  y += 24;

  const columns = [78, 37, 37, 26];
  const headers = ['Description', 'Total Amount', 'Paid Amount', 'Pending'];
  let x = margin;
  doc.setFillColor(14, 91, 82);
  doc.setDrawColor(185, 211, 202);
  headers.forEach((header, index) => {
    doc.rect(x, y, columns[index], 11, 'FD');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(header, index ? x + columns[index] - 3 : x + 3, y + 7, index ? { align: 'right' } : undefined);
    x += columns[index];
  });
  y += 11;
  const values = ['Consultation / Treatment Payment', formatInvoiceAmount(payment.amount), formatInvoiceAmount(payment.paidAmount), formatInvoiceAmount(payment.pendingAmount)];
  x = margin;
  values.forEach((value, index) => {
    doc.setFillColor(249, 252, 251);
    doc.setDrawColor(205, 222, 216);
    doc.rect(x, y, columns[index], 15, 'FD');
    doc.setTextColor(22, 63, 51);
    doc.setFont('helvetica', index ? 'bold' : 'normal');
    doc.setFontSize(9);
    doc.text(value, index ? x + columns[index] - 3 : x + 3, y + 9, index ? { align: 'right' } : undefined);
    x += columns[index];
  });
  y += 23;

  const summaryX = pageWidth - margin - 76;
  const summaryRows = [
    ['Invoice Total', formatInvoiceAmount(payment.amount)],
    ['Amount Paid', formatInvoiceAmount(payment.paidAmount)],
    ['Balance Due', formatInvoiceAmount(payment.pendingAmount)],
  ];
  summaryRows.forEach(([label, value], index) => {
    const rowY = y + index * 11;
    doc.setFillColor(index === 2 ? 234 : 248, index === 2 ? 245 : 251, index === 2 ? 241 : 250);
    doc.setDrawColor(205, 222, 216);
    doc.rect(summaryX, rowY, 76, 11, 'FD');
    doc.setTextColor(70, 96, 88);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(label, summaryX + 3, rowY + 7);
    doc.setTextColor(22, 63, 51);
    doc.setFont('helvetica', 'bold');
    doc.text(value, summaryX + 73, rowY + 7, { align: 'right' });
  });

  y += 48;
  doc.setTextColor(22, 63, 51);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Payment Details', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(85, 112, 103);
  doc.text(`Status: ${status}   |   Mode: ${payment.paymentMode || '-'}   |   Recorded on: ${issuedOn}`, margin, y + 7);
  doc.text('This invoice was generated from the payment record in Mom\'s Pathshala.', margin, y + 14);

  doc.setDrawColor(205, 222, 216);
  doc.line(margin, pageHeight - 28, pageWidth - margin, pageHeight - 28);
  doc.setTextColor(95, 120, 111);
  doc.setFontSize(8.5);
  doc.text('Thank you for your payment.', margin, pageHeight - 19);
  doc.text('Authorized Signature: ____________________', pageWidth - margin, pageHeight - 19, { align: 'right' });
  doc.text(`Invoice ${invoice}`, margin, pageHeight - 11);
  doc.text("Generated by Mom's Pathshala", pageWidth - margin, pageHeight - 11, { align: 'right' });

  downloadBlob(`${sanitizeFilename(invoice)}-${sanitizeFilename(payment.client, 'patient')}.pdf`, doc.output('blob'));
}

function csvEscape(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function rowsToCsv(headers, rows) {
  return [headers, ...rows].map((row) => row.map(csvEscape).join(',')).join('\n');
}

function parseCsv(text) {
  return text
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, '').replaceAll('""', '"')));
}

function loadSavedState(key, fallback) {
  try {
    const saved = window.localStorage.getItem(key);
    return saved ? JSON.parse(saved) : fallback;
  } catch {
    return fallback;
  }
}

function loadSavedArray(key, fallback = []) {
  const saved = loadSavedState(key, fallback);
  return Array.isArray(saved) ? saved : fallback;
}

function loadSavedObject(key, fallback = {}) {
  const saved = loadSavedState(key, fallback);
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : fallback;
}

const TREATMENT_PLANS_KEY = 'ayurflow:Treatment Plans:rows:v2';

function parseMoney(value) {
  const numeric = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(numeric) ? numeric : 0;
}

function formatMoneyValue(value) {
  const amount = parseMoney(value);
  if (!amount) return '';
  return String(amount);
}

function calculatePendingAmount(totalAmount, paidAmount, status) {
  const total = parseMoney(totalAmount);
  const paid = parseMoney(paidAmount);
  const normalizedStatus = String(status ?? '').toLowerCase();
  if (normalizedStatus === 'paid') return 0;
  if (normalizedStatus === 'pending' && !paid) return total;
  return Math.max(total - paid, 0);
}

function normalizePaymentRecord(entry) {
  const source = Array.isArray(entry)
    ? (entry.length >= 7 ? {
      client: entry[0],
      invoice: entry[1],
      amount: entry[2],
      paidAmount: entry[3],
      pendingAmount: entry[4],
      status: entry[5],
      paymentMode: entry[6],
      paidOn: entry[7] ?? '',
    } : {
      client: entry[0],
      invoice: entry[1],
      amount: entry[2],
      status: entry[3],
      paidOn: entry[4],
      paidAmount: entry[5],
      pendingAmount: entry[6],
      paymentMode: entry[7],
    })
    : (entry ?? {});
  const status = source.Status ?? source.status ?? 'Paid';
  const totalAmount = source['Total Amount'] ?? source.totalAmount ?? source.Amount ?? source.amount ?? '';
  const paidAmount = source['Paid Amount'] ?? source.paidAmount ?? (String(status).toLowerCase() === 'paid' ? totalAmount : '');
  const sourcePendingAmount = source['Pending Amount'] ?? source.pendingAmount;
  const pendingAmount = totalAmount !== undefined && totalAmount !== ''
    ? calculatePendingAmount(totalAmount, paidAmount, status)
    : sourcePendingAmount;
  return {
    id: source.id,
    installments: source.installments ?? [],
    careProgramId: source.careProgramId,
    careEnrollmentId: source.careEnrollmentId,
    note: source.note,
    feeType: source['Fee Type'] || source.feeType || 'Unclassified',
    clientId: source.clientId ?? source['Client ID'] ?? '',
    service: source.service ?? source.Service ?? '',
    client: source.Client ?? source.client ?? '',
    invoice: source.Invoice ?? source.invoice ?? '',
    amount: formatMoneyValue(totalAmount),
    paidAmount: formatMoneyValue(paidAmount),
    pendingAmount: formatMoneyValue(pendingAmount),
    status,
    paidOn: source['Paid On'] ?? source.paidOn ?? '',
    paymentMode: source['Payment Mode'] ?? source.paymentMode ?? source.PaymentMode ?? source.payment_mode ?? '',
  };
}

function patientDisplayLabel(label) {
  if (label === 'Client') return 'Patient Name';
  if (label === 'Clients') return 'Patients';
  if (label === 'Client ID') return 'Patient ID';
  return label;
}

function patientDisplayText(text) {
  return String(text)
    .replaceAll('Clients', 'Patients')
    .replaceAll('Client ID', 'Patient ID')
    .replaceAll('client ID', 'patient ID')
    .replaceAll('client profile', 'patient profile')
    .replaceAll('client details', 'patient details')
    .replaceAll('client fields', 'patient fields')
    .replaceAll('client treatment', 'patient treatment')
    .replaceAll('client-side', 'patient-side')
    .replaceAll('client plan', 'patient plan')
    .replaceAll('client', 'patient')
    .replaceAll('Client', 'Patient');
}

function treatmentPlanToOperationRow(row) {
  if (!Array.isArray(row)) return [];
  return [row[0] ?? '', row[1] ?? '', row[4] ?? '', row[5] ?? '', row[6] ?? '', row[2] ?? '', row[3] ?? '', row[7] ?? '', ...row.slice(8)];
}

function operationRowToTreatmentPlan(row) {
  if (!Array.isArray(row)) return [];
  return [row[0] ?? '', row[1] ?? '', row[5] ?? '', row[6] ?? '', row[2] ?? '', row[3] ?? '', row[4] ?? '', row[7] ?? '', ...row.slice(8)];
}

function mergeUniqueRows(...rowGroups) {
  const seen = new Set();
  return rowGroups.flat().filter((row) => {
    if (!Array.isArray(row) || !row.some((cell) => String(cell ?? '').trim())) return false;
    const key = JSON.stringify(row.map((cell) => String(cell ?? '').trim().toLowerCase()));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function asImportRows(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return [value];
  return [];
}

function getSavedOperationRows(tabId) {
  const rowsByTab = loadSavedObject('ayurflow:Operations:tabs:v3', {});
  return Array.isArray(rowsByTab[tabId]) ? rowsByTab[tabId] : [];
}

function getSavedServiceRows(branchKey, currentBranch, fallbackRows = []) {
  const isMainBranch = currentBranch === 'Main Branch';
  const operationTabs = loadSavedObject(
    branchKey('Operations:tabs:v3'),
    isMainBranch ? loadSavedObject('ayurflow:Operations:tabs:v3', {}) : {},
  );
  return loadServiceCatalog({
    key: branchKey('Services:rows:v3'),
    isMainBranch,
    defaults: services,
    fallbackRows: fallbackRows.length ? fallbackRows : operationTabs.services ?? [],
  });
}

function getSavedServiceNames(branchKey, currentBranch, fallbackRows = []) {
  return serviceNames(getSavedServiceRows(branchKey, currentBranch, fallbackRows));
}

function formatSubmittedDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().slice(0, 10);
}

function displayFormAnswer(value) {
  if (Array.isArray(value)) return value.filter(Boolean).join(', ');
  if (value && typeof value === 'object') return value.name ?? value.url ?? JSON.stringify(value);
  return String(value ?? '').trim();
}

function findAnswerByLabel(response, form, candidates) {
  const answers = response?.answers && typeof response.answers === 'object' ? response.answers : {};
  const fields = Array.isArray(form?.fields) ? form.fields : [];
  const byFieldLabel = fields.find((field) => {
    const label = String(field.label ?? field.id ?? '').toLowerCase();
    return candidates.some((candidate) => label.includes(candidate));
  });
  if (byFieldLabel && answers[byFieldLabel.id] !== undefined) return displayFormAnswer(answers[byFieldLabel.id]);
  const byAnswerKey = Object.entries(answers).find(([key]) => {
    const normalized = String(key).toLowerCase();
    return candidates.some((candidate) => normalized.includes(candidate));
  });
  return byAnswerKey ? displayFormAnswer(byAnswerKey[1]) : '';
}

function appFormResponseRows() {
  const savedForms = loadSavedForms();
  const formById = new Map(savedForms.flatMap((form) => [[form.id, form], [form.slug, form]].filter(([key]) => key)));
  return loadAllLocalResponses().map((response) => {
    const form = formById.get(response.formId) ?? formById.get(response.formSlug);
    const name = findAnswerByLabel(response, form, ['name', 'client', 'full']) || response.respondentEmail || 'App form user';
    const phone = findAnswerByLabel(response, form, ['phone', 'mobile', 'contact', 'whatsapp']);
    return {
      name,
      form: response.formTitle || form?.title || response.formSlug || response.formId || 'App Form',
      formId: response.formId || form?.id || response.formSlug || form?.slug || '',
      submitted: formatSubmittedDate(response.submittedAt),
      phone,
      status: 'Received',
    };
  });
}

function normalizeOperationRow(tabId, columns, row) {
  const source = Array.isArray(row)
    ? row
    : columns.map((column) => row?.[column] ?? row?.[column.toLowerCase()] ?? '');
  if (tabId === 'forms' && source.length === 5) {
    return [source[0] ?? '', source[1] ?? '', source[2] ?? '', source[3] ?? '', 'Google Form', source[4] ?? ''];
  }
  return columns.map((_, index) => source[index] ?? '');
}

function mergeFormInboxRows(rows, appRows) {
  return mergeUniqueRows(rows, appRows);
}

function currentAppointmentSlot() {
  const now = new Date();
  return {
    date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
    time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
  };
}

function todayIsoDate() {
  return currentAppointmentSlot().date;
}

function normalizeDateInput(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const localMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (localMatch) {
    return `${localMatch[3]}-${String(localMatch[2]).padStart(2, '0')}-${String(localMatch[1]).padStart(2, '0')}`;
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function normalizeAppointmentRows(rows = []) {
  return rows.map((row) => {
    if (!Array.isArray(row)) return row;
    if (row.length >= 7) {
      const savedMode = /^(online|offline)$/i.test(String(row[5] ?? '')) ? row[5] : 'Offline';
      return [row[0] ?? '', row[1] ?? '', row[2] ?? '', row[3] ?? '', row[4] ?? '', savedMode, row[6] ?? row[5] ?? 'Pending', row[7] ?? ''];
    }
    return [row[0] ?? '', row[1] ?? '', row[2] ?? '', row[3] ?? '', row[4] ?? '', 'Offline', row[5] ?? 'Pending', ''];
  });
}

function compareAppointmentsNewestFirst(left, right) {
  const timestamp = (row) => {
    const date = normalizeDateInput(row?.[2]);
    if (!date) return 0;
    const time = /^\d{1,2}:\d{2}/.test(String(row?.[3] ?? '')) ? String(row[3]).slice(0, 5) : '00:00';
    const value = new Date(`${date}T${time}`).getTime();
    return Number.isFinite(value) ? value : 0;
  };
  return timestamp(right) - timestamp(left);
}

function savedClientName(row) {
  if (Array.isArray(row)) return row.length >= 7 ? row[1] ?? '' : row[0] ?? '';
  return row?.name ?? row?.Client ?? row?.client ?? '';
}

function savedClientId(row) {
  if (Array.isArray(row)) return row.length >= 7 ? row[0] ?? '' : '';
  return row?.clientId ?? row?.['Client ID'] ?? row?.ClientId ?? row?.ID ?? row?.id ?? '';
}

function savedClientMobile(row) {
  if (Array.isArray(row)) return row.length >= 7 ? row[2] ?? '' : row[1] ?? '';
  return row?.mobile ?? row?.Mobile ?? row?.phone ?? row?.Phone ?? '';
}

function PatientSearchPicker({ value, patients, onChange, onSelect }) {
  const [open, setOpen] = useState(false);
  const query = String(value ?? '').trim().toLowerCase();
  const matches = patients
    .filter((patient) => !query || patient.searchText.includes(query))
    .slice(0, 8);

  return (
    <div className="searchable-field-picker">
      <input
        className="lead-input"
        value={value}
        onChange={(event) => { onChange(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
          if (event.key === 'Enter' && matches[0]) {
            event.preventDefault();
            onSelect(matches[0]);
            setOpen(false);
          }
        }}
        placeholder="Search Patient ID, name, or mobile..."
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
      />
      {open && (
        <div className="searchable-field-results" role="listbox">
          {matches.length ? matches.map((patient) => (
            <button type="button" role="option" key={patient.key} onMouseDown={(event) => event.preventDefault()} onClick={() => { onSelect(patient); setOpen(false); }}>
              <strong>{patient.label}</strong>
              <small>{patient.mobile || 'Mobile not saved'}</small>
            </button>
          )) : <div className="searchable-field-empty">No patient found. Search by Patient ID, name, or mobile.</div>}
        </div>
      )}
    </div>
  );
}

function normalizeClientId(value) {
  return String(value ?? '').trim().toUpperCase();
}

const PATIENT_ID_PREFIX = 'M';

function clientIdFromRow(row, rowToValues) {
  const values = rowToValues(row);
  return normalizeClientId(values['Client ID'] ?? values.ClientId ?? values.clientId ?? values.ID);
}

function patientIdNumber(value) {
  const match = normalizeClientId(value).match(new RegExp(`^${PATIENT_ID_PREFIX}-?(\\d+)$`));
  return match ? Number(match[1]) : 0;
}

function formatPatientId(number) {
  return `${PATIENT_ID_PREFIX}-${String(number).padStart(4, '0')}`;
}

function nextClientId(rows = [], rowToValues = (row) => row) {
  const highest = rows.reduce((maximum, row) => {
    return Math.max(maximum, patientIdNumber(clientIdFromRow(row, rowToValues)));
  }, 0);
  return formatPatientId(highest + 1);
}

function assignMissingClientIds(rows, rowToValues) {
  let nextNumber = rows.reduce((maximum, row) => {
    return Math.max(maximum, patientIdNumber(clientIdFromRow(row, rowToValues)));
  }, 0) + 1;
  return rows.map((row) => {
    if (clientIdFromRow(row, rowToValues)) return row;
    const clientId = formatPatientId(nextNumber);
    nextNumber += 1;
    return { ...row, clientId };
  });
}

function nextInvoiceNumber(rows = []) {
  const highest = rows.reduce((maximum, row) => {
    const invoice = Array.isArray(row) ? row[1] : row?.invoice ?? row?.Invoice ?? '';
    const match = String(invoice).match(/(\d+)$/);
    return match ? Math.max(maximum, Number(match[1])) : maximum;
  }, 0);
  return `INV-${String(highest + 1).padStart(3, '0')}`;
}

function BirthdayPicker({ value, onChange, onIncompleteChange }) {
  const parse = (date) => {
    const text = String(date || '');
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const local = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    return iso ? { year: iso[1], month: String(Number(iso[2])), day: String(Number(iso[3])) }
      : local ? { year: local[3], month: String(Number(local[2])), day: String(Number(local[1])) }
        : { year: '', month: '', day: '' };
  };
  const [parts, setParts] = useState(() => parse(value));
  const incomplete = Boolean((parts.day || parts.month || parts.year) && !(parts.day && parts.month && parts.year));
  useEffect(() => {
    onIncompleteChange(incomplete);
    return () => onIncompleteChange(false);
  }, [incomplete, onIncompleteChange]);
  const today = new Date();
  const currentYear = today.getFullYear();
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const maxMonth = Number(parts.year) === currentYear ? today.getMonth() + 1 : 12;
  const dayLimit = (next) => {
    const monthDays = next.month ? new Date(Number(next.year) || 2000, Number(next.month), 0).getDate() : 31;
    return Number(next.year) === currentYear && Number(next.month) === today.getMonth() + 1
      ? Math.min(monthDays, today.getDate()) : monthDays;
  };
  const update = (field, selection) => {
    const next = { ...parts, [field]: selection };
    if (Number(next.year) === currentYear && Number(next.month) > today.getMonth() + 1) next.month = '';
    if (Number(next.day) > dayLimit(next)) next.day = '';
    setParts(next);
    onChange(next.year && next.month && next.day
      ? `${next.year}-${next.month.padStart(2, '0')}-${next.day.padStart(2, '0')}` : '');
  };
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: '0.8fr 1.4fr 1fr', gap: '8px' }}>
        <select className="lead-input" aria-label="Birthday day" value={parts.day} onChange={(event) => update('day', event.target.value)}>
          <option value="">Day</option>
          {Array.from({ length: dayLimit(parts) }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
        </select>
        <select className="lead-input" aria-label="Birthday month" value={parts.month} onChange={(event) => update('month', event.target.value)}>
          <option value="">Month</option>
          {months.slice(0, maxMonth).map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
        </select>
        <select className="lead-input" aria-label="Birthday year" value={parts.year} onChange={(event) => update('year', event.target.value)}>
          <option value="">Year</option>
          {Array.from({ length: currentYear - 1899 }, (_, index) => <option key={currentYear - index} value={currentYear - index}>{currentYear - index}</option>)}
        </select>
      </div>
      <small>{incomplete ? 'Please select all three: day, month and year.' : 'Select day, month and birth year directly.'}</small>
      {(parts.day || parts.month || parts.year) && (
        <button className="pill" type="button" onClick={() => { setParts(parse('')); onChange(''); }}>Clear Birthday</button>
      )}
    </div>
  );
}

function ageFromBirthday(birthday) {
  if (!birthday) return '';
  const rawBirthday = String(birthday).trim();
  const isoMatch = rawBirthday.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const localMatch = rawBirthday.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  const birthDate = isoMatch
    ? new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
    : localMatch
      ? new Date(Number(localMatch[3]), Number(localMatch[2]) - 1, Number(localMatch[1]))
      : new Date(rawBirthday);
  const today = new Date();
  if (
    Number.isNaN(birthDate.getTime())
    || birthDate > today
    || birthDate.getFullYear() < 1900
  ) return '';
  let age = today.getFullYear() - birthDate.getFullYear();
  const birthdayPending = today.getMonth() < birthDate.getMonth() || (today.getMonth() === birthDate.getMonth() && today.getDate() < birthDate.getDate());
  if (birthdayPending) age -= 1;
  return String(Math.max(age, 0));
}

function ImportExportModule({
  title,
  description,
  stats,
  headers,
  seedRows,
  filenameBase,
  rowToValues,
  parseRow,
  filterPresets = [],
  extraTopCard = null,
  customRows = null,
  rowActions = null,
  fieldOptions = {},
  fieldTypes = {},
  createDefaultRecord = null,
  renderSummary = null,
  actionsPosition = undefined,
}) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const isClientModule = title === 'Clients';
  const isPaymentsModule = title === 'Payments';
  const resolvedActionsPosition = actionsPosition ?? (isClientModule ? 'front' : 'end');
  const displayTitle = patientDisplayLabel(title);
  const displayHeader = (header) => (isClientModule || header === 'Client' ? patientDisplayLabel(header) : header);
  const tableGridTemplate = isClientModule
    ? '104px 140px 125px 115px 115px 65px 95px 150px 130px 125px 125px 105px 115px'
    : undefined;
  const tableStyle = tableGridTemplate
    ? { '--table-columns': headers.length, '--table-template': tableGridTemplate }
    : { '--table-columns': headers.length };
  const legacyStorageKey = `ayurflow:${filenameBase}:rows:v3`;
  const storageKey = branchKey(`${filenameBase}:rows:v3`);
  const paymentsStorageKey = branchKey('ayurflow-payments:rows:v3');
  const registrationAppointmentsKey = branchKey('Appointments:rows:v3');
  const [rows, setRows] = useState(() => {
    const fallback = isMainBranch ? loadSavedArray(legacyStorageKey, seedRows) : [];
    const parsedRows = loadSavedArray(storageKey, fallback).map((row) => parseRow(row));
    return isClientModule ? assignMissingClientIds(parsedRows, rowToValues) : parsedRows;
  });
  const [preview, setPreview] = useState([]);
  const [uploadName, setUploadName] = useState('No file selected');
  const [message, setMessage] = useState('Ready to import or export data.');
  const [modalOpen, setModalOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [draftRecord, setDraftRecord] = useState(() => Object.fromEntries(headers.map((header) => [header, ''])));
  const [editOpen, setEditOpen] = useState(false);
  const [editIndex, setEditIndex] = useState(-1);
  const [editRecord, setEditRecord] = useState(() => Object.fromEntries(headers.map((header) => [header, ''])));
  const [draftMatchedIndex, setDraftMatchedIndex] = useState(-1);
  const [draftSaveError, setDraftSaveError] = useState('');
  const [bookRegistrationAppointment, setBookRegistrationAppointment] = useState(false);
  const [registrationAppointment, setRegistrationAppointment] = useState({ date: '', time: '', service: '', status: 'Confirmed' });
  const [draftBirthdayIncomplete, setDraftBirthdayIncomplete] = useState(false);
  const [editBirthdayIncomplete, setEditBirthdayIncomplete] = useState(false);
  const [editSaveError, setEditSaveError] = useState('');
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [selectedRowIndexes, setSelectedRowIndexes] = useState(() => new Set());
  const [rowActionRequest, setRowActionRequest] = useState({ index: -1, token: 0 });
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [paymentFilters, setPaymentFilters] = useState({ search: '', feeType: '', mode: '', status: '', from: '', to: '' });
  const [activeFilter, setActiveFilter] = useState(filterPresets[0]?.column ?? '');
  const bannerFileInputRef = useRef(null);
  const handledAddRecordAction = useRef('');
  const hasMountedRows = useRef(false);

  useEffect(() => {
    if (!hasMountedRows.current) {
      hasMountedRows.current = true;
      return;
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(rows));
    } catch {
      setMessage('Local browser storage is full or blocked.');
    }
  }, [rows, storageKey]);

  const dismissAddRecord = () => {
    if (isClientModule && searchParams.get('action') === 'add' && state?.openedFromPatientJourney) {
      navigate(-1);
      return;
    }
    setAddOpen(false);
  };

  const openAddRecord = () => {
    const defaults = typeof createDefaultRecord === 'function' ? createDefaultRecord(rows) : {};
    setDraftRecord(Object.fromEntries(headers.map((header) => [header, defaults[header] ?? (header === 'Client' ? (searchParams.get('client') ?? '') : header === 'Mobile' ? (searchParams.get('mobile') ?? '') : '')])));
    setDraftMatchedIndex(-1);
    setDraftSaveError('');
    setBookRegistrationAppointment(false);
    const now = new Date();
    setRegistrationAppointment({
      date: defaults['Visit Date'] || todayIsoDate(),
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      service: null,
      status: 'Confirmed',
    });
    setAddOpen(true);
    setMessage(`Add ${displayTitle.toLowerCase()} record opened.`);
  };

  useEffect(() => {
    if (searchParams.get('action') !== 'add') return;
    const actionToken = searchParams.toString();
    if (handledAddRecordAction.current === actionToken) return;
    handledAddRecordAction.current = actionToken;
    openAddRecord();
  }, [searchParams, setSearchParams]);

  const rowToCsvValues = (row) => {
    const values = rowToValues(row);
    return headers.map((header) => values[header] ?? '');
  };

  const exportCsv = () => {
    downloadText(`${filenameBase}.csv`, rowsToCsv(headers, (isPaymentsModule ? filteredRows : rows).map(rowToCsvValues)), 'text/csv;charset=utf-8');
    setMessage('CSV export started.');
  };

  const downloadTemplate = () => {
    downloadText(`${filenameBase}-template.csv`, rowsToCsv(headers, [headers.map(() => '')]), 'text/csv;charset=utf-8');
    setMessage('CSV template downloaded.');
  };

  const normalize = (entry) => parseRow(entry);
  const clientIdExists = (clientId, list = rows) => {
    if (!isClientModule || !clientId) return false;
    return list.some((row) => clientIdFromRow(row, rowToValues) === clientId);
  };

  const handleFile = async (file) => {
    if (!file) return;
    setUploadName(file.name);
    const text = await file.text();
    let parsed = [];
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        parsed = JSON.parse(text);
      } else {
        parsed = parseCsv(text);
      }
    } catch {
      setPreview([]);
      setMessage('Import failed. Please upload a valid CSV or JSON file.');
      return;
    }
    const normalizedRows = asImportRows(parsed)
      .map((row) => (Array.isArray(row) ? normalize(Object.fromEntries(headers.map((header, index) => [header, row[index] ?? '']))) : normalize(row)))
      .filter((row) => Object.values(row).some(Boolean));
    const normalized = isClientModule ? assignMissingClientIds([...rows, ...normalizedRows], rowToValues).slice(rows.length) : normalizedRows;
    const seenClientIds = new Set(rows.map((row) => clientIdFromRow(row, rowToValues)).filter(Boolean));
    let skippedDuplicates = 0;
    const uniqueRows = isClientModule ? normalized.filter((row) => {
      const clientId = clientIdFromRow(row, rowToValues);
      if (clientId && seenClientIds.has(clientId)) {
        skippedDuplicates += 1;
        return false;
      }
      if (clientId) seenClientIds.add(clientId);
      return true;
    }) : normalized;
    setPreview(uniqueRows);
    setMessage(isClientModule && skippedDuplicates
      ? `${uniqueRows.length} records ready. ${skippedDuplicates} duplicate Patient ID(s) skipped.`
      : `${uniqueRows.length} records ready to import.`);
    setModalOpen(true);
  };

  const commitImport = () => {
    if (!preview.length) {
      setMessage('No records found to import.');
      return;
    }
    if (isClientModule) {
      const seenClientIds = new Set(rows.map((row) => clientIdFromRow(row, rowToValues)).filter(Boolean));
      const duplicate = preview.find((row) => {
        const clientId = clientIdFromRow(row, rowToValues);
        if (!clientId) return false;
        if (seenClientIds.has(clientId)) return true;
        seenClientIds.add(clientId);
        return false;
      });
      if (duplicate) {
        setMessage('This Patient ID already exists. Duplicate patient was not imported.');
        return;
      }
    }
    setRows((current) => [...preview, ...current]);
    setPreview([]);
    setUploadName('No file selected');
    setModalOpen(false);
    setMessage(`Imported ${preview.length} records successfully.`);
  };

  const visibleRows = customRows ?? rows.map((row) => row);
  const selectedCount = selectedRowIndexes.size;
  const filteredRows = visibleRows.filter((row) => {
    const mapped = rowToValues(row);
    if (isPaymentsModule) {
      const f = paymentFilters;
      const date = String(mapped['Paid On'] || '').slice(0, 10);
      return (!f.search || [mapped.Client, mapped.Invoice].join(' ').toLowerCase().includes(f.search.trim().toLowerCase()))
        && (!f.feeType || mapped['Fee Type'] === f.feeType)
        && (!f.mode || mapped['Payment Mode'] === f.mode)
        && (!f.status || mapped.Status === f.status)
        && (!f.from || (date && date >= f.from))
        && (!f.to || (date && date <= f.to));
    }
    if (!filterText) return true;
    if (!activeFilter) {
      return Object.values(mapped).join(' ').toLowerCase().includes(filterText.toLowerCase());
    }
    return String(mapped[activeFilter] ?? '').toLowerCase().includes(filterText.toLowerCase());
  });
  const visibleRowIndexes = filteredRows.map((row) => rows.indexOf(row)).filter((index) => index !== -1);
  const allVisibleSelected = visibleRowIndexes.length > 0 && visibleRowIndexes.every((index) => selectedRowIndexes.has(index));

  const updateRecordField = (setter, header, value) => {
    if (setter === setDraftRecord) setDraftSaveError('');
    if (isClientModule && header === 'Client ID' && setter === setDraftRecord) {
      const clientId = normalizeClientId(value);
      const matchIndex = rows.findIndex((row) => clientIdFromRow(row, rowToValues) === clientId);
      if (clientId && matchIndex !== -1) {
        setDraftMatchedIndex(matchIndex);
        setDraftRecord({ ...rowToValues(rows[matchIndex]), 'Client ID': clientId });
        setDraftSaveError('');
        setMessage(`Existing patient ${clientId} loaded. Edit details and save changes.`);
        return;
      }
      setDraftMatchedIndex(-1);
      setDraftRecord((current) => ({ ...current, [header]: clientId }));
      return;
    }
    setter((current) => {
      const next = {
        ...current,
        [header]: isClientModule && header === 'Client ID' ? normalizeClientId(value) : value,
        ...(title === 'Clients' && header === 'Birthday' ? { Age: ageFromBirthday(value) } : {}),
      };
      if (isPaymentsModule && ['Total Amount', 'Paid Amount', 'Status'].includes(header)) {
        if (next.Status === 'Paid') next['Paid Amount'] = next['Total Amount'];
        if (next.Status === 'Pending') next['Paid Amount'] = '';
        next['Pending Amount'] = calculatePendingAmount(next['Total Amount'], next['Paid Amount'], next.Status);
      }
      return next;
    });
  };

  const saveDraftRecord = () => {
    if (isClientModule && bookRegistrationAppointment && (
      !String(draftRecord.Client || '').trim()
      || !registrationAppointment.date || !registrationAppointment.time
      || !String(registrationAppointment.service ?? draftRecord.Service ?? '').trim()
    )) {
      setDraftSaveError('To book an appointment, enter the patient name, appointment date, time and service.');
      return;
    }
    const normalized = normalize(draftRecord);
    if (!Object.values(normalized).some(Boolean)) {
      const error = 'Please fill at least one field before saving.';
      setDraftSaveError(error);
      setMessage(error);
      return;
    }
    const recordToSave = isClientModule && !clientIdFromRow(normalized, rowToValues)
      ? { ...normalized, clientId: nextClientId(rows, rowToValues) }
      : normalized;
    const clientId = clientIdFromRow(recordToSave, rowToValues);
    const updatingMatchedPatient = isClientModule && clientId && draftMatchedIndex !== -1;
    if (isClientModule && !updatingMatchedPatient && clientIdExists(clientId)) {
      const error = 'This Patient ID already exists. Enter the ID to load and edit that patient.';
      setDraftSaveError(error);
      setMessage(error);
      return;
    }
    try {
      const nextRows = updatingMatchedPatient
        ? rows.map((row, index) => index === draftMatchedIndex ? recordToSave : row)
        : [recordToSave, ...rows];
      // Prepare payment data before writing either record so one failed write cannot leave a partial save.
      let nextPayments = null;
      let invoice = '';
      if (isClientModule) {
        const values = rowToValues(recordToSave);
        const fileCharge = parseMoney(values['File Charge']);
        if (fileCharge && !updatingMatchedPatient) {
          const currentPayments = loadSavedArray(paymentsStorageKey, isMainBranch ? loadSavedArray('ayurflow:ayurflow-payments:rows:v3', []) : []);
          invoice = nextInvoiceNumber(currentPayments);
          const paidOn = normalizeDateInput(values['Visit Date']) || todayIsoDate();
          const payment = normalizePaymentRecord({
            client: values.Client,
            clientId: values['Client ID'],
            feeType: 'File Charge',
            invoice,
            amount: String(fileCharge),
            paidAmount: String(fileCharge),
            pendingAmount: '0',
            status: 'Paid',
            paidOn,
            paymentMode: values['Payment Mode'] || 'Cash',
          });
          nextPayments = [payment, ...currentPayments];
        }
      }
      const writes = [[storageKey, JSON.stringify(nextRows)]];
      if (nextPayments) writes.push([paymentsStorageKey, JSON.stringify(nextPayments)]);
      if (isClientModule && bookRegistrationAppointment) {
        const values = rowToValues(recordToSave);
        const row = [
          values.Client, values.Mobile || '', registrationAppointment.date,
          registrationAppointment.time,
          String(registrationAppointment.service ?? values.Service ?? '').trim(),
          'Offline', registrationAppointment.status, '',
        ];
        const currentAppointments = normalizeAppointmentRows(loadSavedArray(registrationAppointmentsKey, []));
        const withoutDuplicate = currentAppointments.filter((saved) => {
          const identity = Array.isArray(saved) ? saved : [
            saved.client ?? saved.Client ?? saved.name ?? '',
            saved.mobile ?? saved.Mobile ?? '', saved.date ?? saved.Date ?? '',
            saved.time ?? saved.Time ?? '', saved.type ?? saved.Type ?? '',
          ];
          return appointmentVisitId(identity) !== appointmentVisitId(row);
        });
        writes.push([registrationAppointmentsKey, JSON.stringify([row, ...withoutDuplicate])]);
      }
      const originals = writes.map(([key]) => [key, window.localStorage.getItem(key)]);
      try {
        writes.forEach(([key, value]) => window.localStorage.setItem(key, value));
      } catch (error) {
        originals.forEach(([key, value]) => {
          if (value === null) window.localStorage.removeItem(key);
          else window.localStorage.setItem(key, value);
        });
        throw error;
      }
      setRows(nextRows);
      setDraftMatchedIndex(-1);
      setSelectedRowIndexes(new Set());
      setAddOpen(false);
      setDraftSaveError('');
      setDraftRecord(Object.fromEntries(headers.map((header) => [header, ''])));
      setMessage(bookRegistrationAppointment && isClientModule
        ? `${rowToValues(recordToSave).Client} saved with appointment.${invoice ? ` File charge invoice ${invoice} created.` : ''}`
        : invoice
        ? `${rowToCsvValues(recordToSave)[0] || title} added. File charge invoice ${invoice} created.`
        : `${rowToCsvValues(recordToSave)[0] || title} added.`);
    } catch (error) {
      const message = error?.name === 'QuotaExceededError'
        ? 'Patient and payment could not be saved because browser storage is full. Export or remove old records, then try again.'
        : `Patient could not be saved: ${error?.message || 'browser storage is unavailable'}. Your entries are still here.`;
      setDraftSaveError(message);
      setMessage(message);
    }
  };

  const openEditRecord = (row) => {
    const index = rows.findIndex((candidate) => candidate === row);
    if (index < 0) {
      setMessage('This record cannot be edited from the current filtered view.');
      return;
    }
    setSelectedRecord(null);
    setEditIndex(index);
    setEditRecord({ ...rowToValues(row) });
    setEditSaveError('');
    setEditOpen(true);
    setMessage(`${rowToCsvValues(row)[0] || title} edit opened.`);
  };

  const saveEditRecord = () => {
    const normalized = normalize(editRecord);
    if (!Object.values(normalized).some(Boolean)) {
      const error = 'Please fill at least one field before saving.';
      setEditSaveError(error);
      setMessage(error);
      return;
    }
    if (isPaymentsModule && normalized.careEnrollmentId) {
      const issue = validateCareReceiptEdit(normalized, readCareState(window.localStorage, currentBranch), rows.filter((_, index) => index !== editIndex));
      if (issue) { setEditSaveError(issue); return; }
    }
    const clientId = clientIdFromRow(normalized, rowToValues);
    if (isClientModule && clientId && rows.some((row, index) => index !== editIndex && clientIdFromRow(row, rowToValues) === clientId)) {
      const error = 'This Patient ID already exists. Patient was not updated.';
      setEditSaveError(error);
      setMessage(error);
      return;
    }
    try {
      const nextRows = rows.map((row, index) => (index === editIndex ? normalized : row));
      window.localStorage.setItem(storageKey, JSON.stringify(nextRows));
      setRows(nextRows);
    } catch (error) {
      const message = error?.name === 'QuotaExceededError'
        ? 'Patient could not be updated because browser storage is full.'
        : `Patient could not be updated: ${error?.message || 'browser storage is unavailable'}. Your changes are still here.`;
      setEditSaveError(message);
      setMessage(message);
      return;
    }
    setSelectedRowIndexes(new Set());
    setEditOpen(false);
    setEditSaveError('');
    setEditIndex(-1);
    setMessage(`${rowToCsvValues(normalized)[0] || title} updated.`);
  };

  const toggleRowSelection = (rowIndex) => {
    if (rowIndex === -1) return;
    setSelectedRowIndexes((current) => {
      const next = new Set(current);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const toggleAllVisibleRows = () => {
    setSelectedRowIndexes((current) => {
      const next = new Set(current);
      if (allVisibleSelected) visibleRowIndexes.forEach((index) => next.delete(index));
      else visibleRowIndexes.forEach((index) => next.add(index));
      return next;
    });
  };

  const openRowActionMenu = (event, rowIndex) => {
    if (!isClientModule || rowIndex === -1) return;
    if (event.target.closest('button, a, input, select, textarea, [role="menu"], [role="menuitem"]')) return;
    setRowActionRequest((current) => ({ index: rowIndex, token: current.token + 1 }));
    setMessage(`${rowToCsvValues(rows[rowIndex])?.[0] || 'Patient'} actions opened.`);
  };

  const deleteRowsByIndexes = (indexes, label = 'record') => {
    const uniqueIndexes = Array.from(new Set(indexes)).filter((index) => index >= 0);
    if (!uniqueIndexes.length) {
      setMessage('Select at least one record to delete.');
      return;
    }
    const count = uniqueIndexes.length;
    const confirmed = window.confirm(`Delete ${count} ${count === 1 ? label : `${label}s`}? This cannot be undone.`);
    if (!confirmed) return;
    const deleteSet = new Set(uniqueIndexes);
    setRows((current) => current.filter((_, index) => !deleteSet.has(index)));
    setSelectedRowIndexes(new Set());
    setSelectedRecord(null);
    setEditOpen(false);
    setEditIndex(-1);
    setMessage(`${count} ${count === 1 ? label : `${label}s`} deleted.`);
  };

  const deleteRecord = (row) => {
    const index = rows.indexOf(row);
    deleteRowsByIndexes([index], isClientModule ? 'patient' : 'record');
  };

  const deleteSelectedRecords = () => {
    deleteRowsByIndexes(Array.from(selectedRowIndexes), isClientModule ? 'patient' : 'record');
  };

  const openRecord = (row) => {
    setSelectedRecord(row);
    setMessage(`${rowToCsvValues(row)[0]} selected.`);
  };

  const openClientAction = (path, label) => {
    setSelectedRecord(null);
    setMessage(`${label} opened.`);
    navigate(path);
  };

  const displayStats = isPaymentsModule ? [
    {
      label: 'Total',
      value: `₹${filteredRows.reduce((sum, row) => sum + parseMoney(rowToValues(row)['Total Amount']), 0).toLocaleString('en-IN')}`,
    },
    {
      label: 'Paid',
      value: `₹${filteredRows.reduce((sum, row) => sum + parseMoney(rowToValues(row)['Paid Amount']), 0).toLocaleString('en-IN')}`,
    },
    {
      label: 'Pending',
      value: `₹${filteredRows.reduce((sum, row) => {
        const values = rowToValues(row);
        return sum + calculatePendingAmount(values['Total Amount'], values['Paid Amount'], values.Status);
      }, 0).toLocaleString('en-IN')}`,
    },
    { label: 'Invoices', value: filteredRows.length },
  ] : stats;

  const defaultRowAction = (row, openSignal = 0) => (
    <ActionMenu
      compact
      align={resolvedActionsPosition === 'front' ? 'left' : 'right'}
      label={`Actions for ${rowToCsvValues(row)[0] || 'record'}`}
      openSignal={openSignal}
      items={[
        { label: 'View', description: 'Open record details', onClick: () => openRecord(row) },
        { label: 'Delete', description: 'Remove this record', danger: true, onClick: () => deleteRecord(row) },
      ]}
    />
  );
  const moduleActions = [
    { label: `Add ${displayTitle}`, description: 'Create a new record', onClick: openAddRecord },
    { label: 'Delete selected', description: selectedCount ? `${selectedCount} selected` : 'Select rows first', disabled: !selectedCount, danger: true, onClick: deleteSelectedRecords },
    { label: 'Download template', description: 'Blank CSV format', onClick: downloadTemplate },
    { label: 'Import CSV/JSON', description: 'Upload records', onClick: () => bannerFileInputRef.current?.click() },
    { label: 'Export CSV', description: 'Download current records', onClick: exportCsv },
    ...(filterPresets.length > 0 ? [
      { label: filterOpen ? 'Hide filters' : 'Show filters', description: 'Search this module', onClick: () => setFilterOpen((current) => !current) },
      { label: 'Reset filters', description: 'Clear active search', onClick: () => { setActiveFilter(filterPresets[0]?.column ?? ''); setFilterText(''); setMessage('Filters reset.'); } },
    ] : []),
  ];

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>{displayTitle}</h1>
          <p>{isClientModule ? patientDisplayText(description) : description}</p>
        </div>
        <div className="module-stats">
          {displayStats.map((stat) => (
            <div className="mini-stat" key={stat.label}>
              <span>{stat.label}</span>
              <strong>{stat.value}</strong>
            </div>
          ))}
        </div>
      </div>

      <input ref={bannerFileInputRef} className="hidden-file-input" type="file" accept=".csv,.json" onChange={async (event) => handleFile(event.target.files?.[0])} />

      {extraTopCard}

      {typeof renderSummary === 'function' && renderSummary(rows, rowToValues)}

      {isPaymentsModule && (
        <Card title="Payment Filters" subtitle={`${filteredRows.length} of ${visibleRows.length} payments · Totals and export follow these filters.`} className="compact-action-card">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
            <label className="field-block"><span>Patient name / Invoice</span><input className="lead-input" value={paymentFilters.search} onChange={e => setPaymentFilters(f => ({ ...f, search: e.target.value }))} placeholder="Search payments..." /></label>
            {[['feeType', 'Fee Type', fieldOptions['Fee Type'] || []], ['mode', 'Payment Mode', fieldOptions['Payment Mode'] || []], ['status', 'Status', fieldOptions.Status || []]].map(([key, label, options]) => (
              <label className="field-block" key={key}><span>{label}</span><select className="lead-input" value={paymentFilters[key]} onChange={e => setPaymentFilters(f => ({ ...f, [key]: e.target.value }))}><option value="">All</option>{options.map(option => <option key={option} value={option}>{option}</option>)}</select></label>
            ))}
            {[['from', 'Paid From'], ['to', 'Paid To']].map(([key, label]) => <label className="field-block" key={key}><span>{label}</span><input className="lead-input" type="date" value={paymentFilters[key]} onChange={e => setPaymentFilters(f => ({ ...f, [key]: e.target.value }))} /></label>)}
            <button className="pill" type="button" onClick={() => setPaymentFilters({ search: '', feeType: '', mode: '', status: '', from: '', to: '' })}>Reset Filters</button>
          </div>
        </Card>
      )}

      {filterPresets.length > 0 && filterOpen && (
        <Card title="Filters" className="compact-action-card">
          <div className="filter-panel">
            <div className="filter-pills">
              {filterPresets.map((preset) => (
                <button
                  className={`sheet-tab filter-pill ${activeFilter === preset.column ? 'active' : ''}`}
                  type="button"
                  key={preset.column}
                  onClick={() => {
                    setActiveFilter(preset.column);
                    setFilterText('');
                    setMessage(`${preset.label} selected.`);
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <input
              className="lead-input compact-filter"
              value={filterText}
              onChange={(event) => setFilterText(event.target.value)}
              placeholder={activeFilter ? `Search by ${displayHeader(activeFilter).toLowerCase()}...` : `Filter ${displayTitle.toLowerCase()}...`}
            />
          </div>
        </Card>
      )}

      <div className="grid single-module-grid">
        <Card title={`Current ${displayTitle}`} subtitle={message} action={<div className="card-action-group"><button className="pill primary-action" type="button" onClick={openAddRecord}>+ Add {displayTitle}</button>{selectedCount > 0 && <button className="pill danger-action" type="button" onClick={deleteSelectedRecords}>Delete selected ({selectedCount})</button>}<button className="pill" type="button" onClick={() => bannerFileInputRef.current?.click()}>Import</button><button className="pill" type="button" onClick={exportCsv}>Export</button><ActionMenu label="Actions" items={moduleActions} /></div>}>
          <div className={`table adaptive-table selectable-table ${resolvedActionsPosition === 'front' ? 'actions-front' : ''}`} style={tableStyle}>
            <div className="table-head">
              <div className="select-cell">
                <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisibleRows} aria-label={`Select all visible ${displayTitle.toLowerCase()}`} />
              </div>
              {resolvedActionsPosition === 'front' && <div className="action-head-cell">Actions</div>}
              {headers.map((header) => <div key={header}>{displayHeader(header)}</div>)}
              {resolvedActionsPosition !== 'front' && <div />}
            </div>
            {filteredRows.length ? (
              filteredRows.map((row, index) => {
                const rowIndex = rows.indexOf(row);
                const openSignal = rowActionRequest.index === rowIndex ? rowActionRequest.token : 0;
                return (
                <div
                  className="data-row"
                  key={index}
                  onClick={(event) => openRowActionMenu(event, rowIndex)}
                  role={isClientModule ? 'button' : undefined}
                  tabIndex={isClientModule ? 0 : undefined}
                  onKeyDown={(event) => {
                    if (!isClientModule || !['Enter', ' '].includes(event.key)) return;
                    event.preventDefault();
                    setRowActionRequest((current) => ({ index: rowIndex, token: current.token + 1 }));
                  }}
                >
                  <div className="select-cell" data-label="">
                    <input type="checkbox" checked={selectedRowIndexes.has(rowIndex)} onChange={() => toggleRowSelection(rowIndex)} aria-label={`Select ${rowToCsvValues(row)[0] || 'record'}`} />
                  </div>
                  {resolvedActionsPosition === 'front' && (
                    <div className="action-cell" data-label="Actions">
                      {rowActions ? rowActions(row, openEditRecord, deleteRecord, { openSignal }) : defaultRowAction(row, openSignal)}
                    </div>
                  )}
                  {headers.map((header) => <div data-label={displayHeader(header)} key={header}>{rowToValues(row)[header]}</div>)}
                  {resolvedActionsPosition !== 'front' && (
                    <div>{rowActions ? rowActions(row, openEditRecord, deleteRecord, { openSignal }) : defaultRowAction(row, openSignal)}</div>
                  )}
                </div>
                );
              })
            ) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No records yet.</strong>
                <p>Add a record or import a file to start using this module.</p>
                <button className="pill primary-action" type="button" onClick={openAddRecord}>+ Add {displayTitle}</button>
              </div>
            )}
          </div>
        </Card>
      </div>

      {addOpen && (
        <div className="modal-backdrop" role="presentation" onClick={dismissAddRecord}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`Add ${displayTitle}`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Add {displayTitle}</h2>
                <p>Fill the fields and save this record.</p>
              </div>
              <button className="icon-btn" type="button" onClick={dismissAddRecord} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              {headers.map((header) => (
                <label className="field-block" key={header}>
                  <span>{displayHeader(header)}</span>
                  {isClientModule && header === 'Service' ? (
                    <>
                      <input
                        className="lead-input"
                        type="text"
                        list="patient-service-add"
                        value={draftRecord[header] ?? ''}
                        onChange={(event) => updateRecordField(setDraftRecord, header, event.target.value)}
                        placeholder="Select service or type specific disease"
                      />
                      <datalist id="patient-service-add">
                        {(fieldOptions.Service ?? []).map((option) => <option key={option} value={option} />)}
                      </datalist>
                    </>
                  ) : isClientModule && header === 'Birthday' ? (
                    <BirthdayPicker value={draftRecord[header]} onIncompleteChange={setDraftBirthdayIncomplete} onChange={(value) => updateRecordField(setDraftRecord, header, value)} />
                  ) : Object.prototype.hasOwnProperty.call(fieldOptions, header) ? (
                    <select
                      className="lead-input"
                      value={draftRecord[header] ?? ''}
                      onChange={(event) => updateRecordField(setDraftRecord, header, event.target.value)}
                    >
                      <option value="">{fieldOptions[header].length ? `Select ${displayHeader(header).toLowerCase()}` : `Add ${displayHeader(header).toLowerCase()} first`}</option>
                      {fieldOptions[header].map((option, optionIndex) => <option value={option} key={`${option}-${optionIndex}`}>{option}</option>)}
                    </select>
                  ) : (
                    <input
                      className="lead-input"
                      type={fieldTypes[header] ?? 'text'}
                      value={draftRecord[header] ?? ''}
                      readOnly={header === 'Invoice' || (isPaymentsModule && header === 'Pending Amount')}
                      max={title === 'Clients' && header === 'Birthday' ? new Date().toISOString().slice(0, 10) : undefined}
                      onChange={(event) => updateRecordField(setDraftRecord, header, event.target.value)}
                      placeholder={
                        header === 'Reference'
                          ? 'Referred by (e.g. Dr. Name / Friend)'
                          : header === 'Reference Number'
                            ? 'Reference mobile number'
                            : `Enter ${displayHeader(header).toLowerCase()}`
                      }
                    />
                  )}
                </label>
              ))}
            {isPaymentsModule && <Installments form={draftRecord} setForm={setDraftRecord}/>}
            {isClientModule && (
              <div className="full-field">
                <label style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <input type="checkbox" checked={bookRegistrationAppointment} onChange={(event) => { setBookRegistrationAppointment(event.target.checked); setDraftSaveError(''); }} />
                  <strong>Book an appointment with registration (Optional)</strong>
                </label>
                {bookRegistrationAppointment && (
                  <div className="detail-grid" style={{ marginTop: '16px' }}>
                    <p className="full-field subtle">Patient name and mobile are filled automatically. The appointment will also appear in Patient Journey.</p>
                    <label className="field-block"><span>Appointment Date</span><input className="lead-input" type="date" value={registrationAppointment.date} onChange={(event) => setRegistrationAppointment((current) => ({ ...current, date: event.target.value }))} /></label>
                    <label className="field-block"><span>Appointment Time</span><input className="lead-input" type="time" value={registrationAppointment.time} onChange={(event) => setRegistrationAppointment((current) => ({ ...current, time: event.target.value }))} /></label>
                    <label className="field-block"><span>Appointment Service</span><input className="lead-input" list="registration-appointment-services" value={registrationAppointment.service ?? draftRecord.Service ?? ''} onChange={(event) => setRegistrationAppointment((current) => ({ ...current, service: event.target.value }))} placeholder="Select or type service" /><datalist id="registration-appointment-services">{(fieldOptions.Service || []).map((service) => <option key={service} value={service} />)}</datalist></label>
                    <label className="field-block"><span>Appointment Status</span><select className="lead-input" value={registrationAppointment.status} onChange={(event) => setRegistrationAppointment((current) => ({ ...current, status: event.target.value }))}><option>Confirmed</option><option>Pending</option><option>Checked-in</option></select></label>
                  </div>
                )}
              </div>
            )}
            </div>
            {draftSaveError && <p className="field-error form-submit-error patient-save-error" role="alert" aria-live="assertive">{draftSaveError}</p>}
            <div className="modal-actions">
              <button className="pill" type="button" onClick={dismissAddRecord}>Cancel</button>
              <button className="pill" type="button" disabled={draftBirthdayIncomplete || missingInstallmentDate(draftRecord)} onClick={saveDraftRecord}>{isClientModule && bookRegistrationAppointment ? 'Save Patient & Appointment' : 'Save'} <ChevronRight /></button>
            </div>
          </div>
        </div>
      )}

      {editOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setEditOpen(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`Edit ${displayTitle}`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Edit {title === 'Clients' ? 'Patient' : displayTitle}</h2>
                <p>Update the fields and save this record.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setEditOpen(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              {headers.map((header) => (
                <label className="field-block" key={header}>
                  <span>{displayHeader(header)}</span>
                  {isClientModule && header === 'Service' ? (
                    <>
                      <input
                        className="lead-input"
                        type="text"
                        list="patient-service-edit"
                        value={editRecord[header] ?? ''}
                        onChange={(event) => updateRecordField(setEditRecord, header, event.target.value)}
                        placeholder="Select service or type specific disease"
                      />
                      <datalist id="patient-service-edit">
                        {(fieldOptions.Service ?? []).map((option) => <option key={option} value={option} />)}
                      </datalist>
                    </>
                  ) : isClientModule && header === 'Birthday' ? (
                    <BirthdayPicker value={editRecord[header]} onIncompleteChange={setEditBirthdayIncomplete} onChange={(value) => { setEditSaveError(''); updateRecordField(setEditRecord, header, value); }} />
                  ) : Object.prototype.hasOwnProperty.call(fieldOptions, header) ? (
                    <select
                      className="lead-input"
                      value={editRecord[header] ?? ''}
                      onChange={(event) => { setEditSaveError(''); updateRecordField(setEditRecord, header, event.target.value); }}
                    >
                      <option value="">{fieldOptions[header].length ? `Select ${displayHeader(header).toLowerCase()}` : `Add ${displayHeader(header).toLowerCase()} first`}</option>
                      {fieldOptions[header].map((option, optionIndex) => <option value={option} key={`${option}-${optionIndex}`}>{option}</option>)}
                    </select>
                  ) : (
                    <input
                      className="lead-input"
                      type={fieldTypes[header] ?? 'text'}
                      value={editRecord[header] ?? ''}
                      readOnly={header === 'Invoice' || (isPaymentsModule && header === 'Pending Amount')}
                      max={title === 'Clients' && header === 'Birthday' ? new Date().toISOString().slice(0, 10) : undefined}
                      onChange={(event) => { setEditSaveError(''); updateRecordField(setEditRecord, header, event.target.value); }}
                      placeholder={
                        header === 'Reference'
                          ? 'Referred by (e.g. Dr. Name / Friend)'
                          : header === 'Reference Number'
                            ? 'Reference mobile number'
                            : `Enter ${displayHeader(header).toLowerCase()}`
                      }
                    />
                  )}
                </label>
              ))}
            {isPaymentsModule && <Installments form={editRecord} setForm={setEditRecord}/>}
            </div>
            {editSaveError && <p className="field-error form-submit-error patient-save-error" role="alert" aria-live="assertive">{editSaveError}</p>}
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setEditOpen(false)}>Cancel</button>
              <button className="pill" type="button" disabled={editBirthdayIncomplete || missingInstallmentDate(editRecord)} onClick={saveEditRecord}>Save Changes <ChevronRight /></button>
            </div>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setModalOpen(false)}>
          <div className="modal-shell" role="dialog" aria-modal="true" aria-label={`${displayTitle} import preview`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Import Preview</h2>
                <p>{preview.length} record(s) detected from {uploadName}.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setModalOpen(false)} aria-label="Close modal">✕</button>
            </div>
            <div className="modal-body">
              <div className="mini-stat">
                <span>Source file</span>
                <strong>{uploadName}</strong>
              </div>
              <div className="mini-stat">
                <span>Ready to import</span>
                <strong>{preview.length}</strong>
              </div>
            </div>
            <div className="modal-table adaptive-table" style={{ '--table-columns': headers.length }}>
              <div className="table-head">
                {headers.map((header) => <div key={header}>{displayHeader(header)}</div>)}
                <div />
              </div>
              {preview.map((row, index) => (
                <div className="data-row" key={index}>
                  {headers.map((header) => <div data-label={displayHeader(header)} key={header}>{rowToValues(row)[header]}</div>)}
                  <div>{rowActions ? rowActions(row) : defaultRowAction(row)}</div>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setModalOpen(false)}>Cancel <ChevronRight /></button>
              <button className="pill" type="button" onClick={commitImport}>Import Now <ChevronRight /></button>
            </div>
          </div>
        </div>
      )}

      {selectedRecord && (
        <div className="modal-backdrop" role="presentation" onClick={() => setSelectedRecord(null)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`${displayTitle} options`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>{title === 'Clients' ? 'Patient Options' : `${displayTitle} Options`}</h2>
                <p>{rowToCsvValues(selectedRecord)[0]} selected.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setSelectedRecord(null)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              {headers.map((header) => (
                <div className="mini-stat" key={header}>
                  <span>{displayHeader(header)}</span>
                  <strong>{rowToValues(selectedRecord)[header]}</strong>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => openClientAction('/appointments', 'Book Appointment')}>Book Appointment <ChevronRight /></button>
              <button className="pill" type="button" onClick={() => openClientAction('/payments', 'Add Payment')}>Add Payment <ChevronRight /></button>
              <button className="pill" type="button" onClick={() => openClientAction('/treatments', 'Treatment Plan')}>Treatment Plan <ChevronRight /></button>
              <button className="pill danger-action" type="button" onClick={() => deleteRecord(selectedRecord)}>Delete <ChevronRight /></button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function CRMPage() {
  const navigate = useNavigate();
  const { branchKey } = useBranch();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState('leads');
  const [manualLeads, setManualLeads] = useState(() => loadSavedArray(branchKey('crm:leads:v4')));
  const [editingIndex, setEditingIndex] = useState(null);
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [showLeads, setShowLeads] = useState(true);
  const [preview, setPreview] = useState([]);
  const [uploadName, setUploadName] = useState('No file selected');
  const [message, setMessage] = useState('Ready to manage leads.');
  const [dropActive, setDropActive] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);
  const hasMountedLeads = useRef(false);
  const [leadForm, setLeadForm] = useState({
    name: '',
    source: 'Website',
    status: 'New',
    score: '',
    addedOn: 'Today',
  });

  const title = 'CRM';

  const rowToValues = (lead) => ({
    Lead: lead.name,
    Source: lead.source,
    Status: lead.status,
    Score: lead.score,
    'Added On': lead.addedOn,
  });

  const rowToCsvValues = (lead) => [lead.name, lead.source, lead.status, lead.score, lead.addedOn];

  const openClientAction = (path, label) => {
    setSelectedRecord(null);
    setMessage(`${label} opened.`);
    navigate(path);
  };

  const leadRows = [
    ...manualLeads.map((lead, index) => ({ ...lead, __manual: true, __manualIndex: index })),
    ...leads.slice(0, 5).map((lead) => ({ ...lead, __manual: false })),
  ];
  const headers = ['Lead', 'Source', 'Status', 'Score', 'Added On'];

  const resetLeadForm = () => {
    setLeadForm({ name: '', source: 'Website', status: 'New', score: '', addedOn: 'Today' });
    setEditingIndex(null);
  };

  const openCreateLead = () => {
    resetLeadForm();
    setLeadModalOpen(true);
  };

  useEffect(() => {
    if (!hasMountedLeads.current) {
      hasMountedLeads.current = true;
      return;
    }
    try {
      window.localStorage.setItem(branchKey('crm:leads:v4'), JSON.stringify(manualLeads));
    } catch {
      setMessage('Local browser storage is full or blocked.');
    }
  }, [branchKey, manualLeads]);

  useEffect(() => {
    if (searchParams.get('action') !== 'add') return;
    openCreateLead();
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('action');
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const addManualLead = () => {
    if (!leadForm.name.trim()) {
      setMessage('Please enter a lead name before saving.');
      return;
    }
    const nextLead = {
      name: leadForm.name.trim(),
      source: leadForm.source.trim() || 'Website',
      status: leadForm.status.trim() || 'New',
      score: leadForm.score.trim() || '?',
      addedOn: leadForm.addedOn.trim() || 'Today',
    };
    setManualLeads((current) => (editingIndex === null ? [nextLead, ...current] : current.map((lead, index) => (index === editingIndex ? nextLead : lead))));
    setMessage(editingIndex === null ? 'Lead added successfully.' : 'Lead updated successfully.');
    resetLeadForm();
    setLeadModalOpen(false);
    setShowLeads(true);
  };

  const startEditLead = (lead, index) => {
    setLeadForm({
      name: lead.name ?? '',
      source: lead.source ?? 'Website',
      status: lead.status ?? 'New',
      score: String(lead.score ?? ''),
      addedOn: lead.addedOn ?? 'Today',
    });
    setEditingIndex(index);
    setLeadModalOpen(true);
  };

  const deleteManualLead = (index) => {
    if (!window.confirm('Delete this lead? This action cannot be undone.')) return;
    setManualLeads((current) => current.filter((_, idx) => idx !== index));
    setMessage('Lead deleted successfully.');
    if (editingIndex === index) {
      resetLeadForm();
      setLeadModalOpen(false);
    }
  };

  const leadPriorityTone = (status) => {
    if (status === 'Hot') return 'tag-hot';
    if (status === 'Follow-up due') return 'tag-follow';
    if (status === 'Contacted') return 'tag-contacted';
    return 'tag-new';
  };

  const leadValues = (lead) => [lead.name, lead.source, lead.status, lead.score, lead.addedOn];

  const exportCsv = () => {
    downloadText('ayurflow-leads.csv', rowsToCsv(headers, leadRows.map(leadValues)), 'text/csv;charset=utf-8');
    setMessage('Lead CSV export started.');
  };

  const exportJson = () => {
    const rows = leadRows.map(({ __manual, __manualIndex, ...lead }) => lead);
    downloadText('ayurflow-leads.json', JSON.stringify(rows, null, 2), 'application/json;charset=utf-8');
    setMessage('Lead JSON export started.');
  };

  const normalizeLead = (entry) => ({
    name: entry.Lead ?? entry.lead ?? entry.name ?? '',
    source: entry.Source ?? entry.source ?? 'Website',
    status: entry.Status ?? entry.status ?? 'New',
    score: entry.Score ?? entry.score ?? '',
    addedOn: entry['Added On'] ?? entry.addedOn ?? 'Today',
  });

  const handleFile = async (file) => {
    if (!file) return;
    setUploadName(file.name);
    const text = await file.text();
    let parsed = [];
    try {
      parsed = file.name.toLowerCase().endsWith('.json')
        ? JSON.parse(text)
        : parseCsv(text).map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ''])));
    } catch {
      setPreview([]);
      setMessage('Import failed. Please upload a valid leads CSV or JSON file.');
      return;
    }
    const normalized = asImportRows(parsed).map(normalizeLead).filter((lead) => lead.name);
    setPreview(normalized);
    setMessage(`${normalized.length} leads ready to import.`);
    setModalOpen(true);
  };

  const commitImport = () => {
    if (!preview.length) {
      setMessage('No leads found to import.');
      return;
    }
    setManualLeads((current) => [...preview, ...current]);
    setPreview([]);
    setUploadName('No file selected');
    setModalOpen(false);
    setMessage(`Imported ${preview.length} leads successfully.`);
    setActiveTab('leads');
    setShowLeads(true);
  };
  const leadActions = [
    { label: 'Add lead', description: 'Create a CRM lead', onClick: openCreateLead },
    { label: showLeads ? 'Hide lead list' : 'Show lead list', description: 'Change list visibility', onClick: () => setShowLeads((current) => !current) },
  ];

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>CRM</h1>
          <p>Track leads, follow-ups, and conversion activity without showing upload tools until you need them.</p>
          <p className="subtle">Shared cloud workspace</p>
        </div>
        <div className="module-stats">
          <div className="mini-stat"><span>Total leads</span><strong>{leadRows.length}</strong></div>
          <div className="mini-stat"><span>Hot leads</span><strong>{leadRows.filter((lead) => lead.status === 'Hot').length}</strong></div>
          <div className="mini-stat"><span>Activity</span><strong>{message}</strong></div>
        </div>
      </div>

      <div className="sheet-tabs">
        <button className={`sheet-tab ${activeTab === 'leads' ? 'active' : ''}`} type="button" onClick={() => setActiveTab('leads')}>Leads</button>
        <button className={`sheet-tab ${activeTab === 'import' ? 'active' : ''}`} type="button" onClick={() => setActiveTab('import')}>Import / Export</button>
      </div>

      {activeTab === 'leads' ? (
        <Card title="Current Leads" subtitle={`${manualLeads.length} manual lead(s). ${message}`} action={<div className="card-action-group"><button className="pill primary-action" type="button" onClick={openCreateLead}>+ Add Lead</button><ActionMenu label="Actions" items={leadActions} /></div>}>
            {showLeads ? (
              <div className="table adaptive-table" style={{ '--table-columns': headers.length }}>
                <div className="table-head">
                  {headers.map((header) => <div key={header}>{header}</div>)}
                  <div />
                </div>
                {leadRows.length ? (
                  leadRows.map((lead, index) => (
                    <div className="data-row" key={`${lead.name}-${lead.addedOn}-${index}`}>
                      <div>{lead.name}</div>
                      <div>{lead.source}</div>
                      <div><Tag tone={leadPriorityTone(lead.status)}>{lead.status}</Tag></div>
                      <div>{lead.score}</div>
                      <div>{lead.addedOn}</div>
                      <div>
                        {lead.__manual ? (
                          <ActionMenu
                            compact
                            label={`Actions for ${lead.name}`}
                            items={[
                              { label: 'Edit lead', onClick: () => startEditLead(manualLeads[lead.__manualIndex], lead.__manualIndex) },
                              { label: 'Delete lead', description: 'Permanently remove this lead', danger: true, onClick: () => deleteManualLead(lead.__manualIndex) },
                            ]}
                          />
                        ) : (
                          <ActionMenu compact label={`Actions for ${lead.name}`} items={[{ label: 'View lead', onClick: () => setSelectedRecord(lead) }]} />
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="empty-state compact-empty table-empty">
                    <strong>No leads yet.</strong>
                    <p>Add the first lead or import a file to start the CRM list.</p>
                  </div>
                )}
              </div>
            ) : (
              <div className="empty-state">
                <strong>Leads are hidden.</strong>
                <p>Use Actions, then Show lead list, when you want the full CRM list back on screen.</p>
              </div>
            )}
          </Card>
      ) : (
        <div className="grid two-column-module-grid">
          <Card title="Import / Export Leads" subtitle="Hidden from the main CRM view to keep daily work clean.">
            <div className="import-banner">
              <div>
                <strong>Spreadsheet tools are ready.</strong>
                <p>Export the current leads or import a CSV/JSON file when the team needs bulk updates.</p>
              </div>
              <ActionMenu label="Export" items={[
                { label: 'Export CSV', description: 'Spreadsheet-compatible file', onClick: exportCsv },
                { label: 'Export JSON', description: 'Structured backup file', onClick: exportJson },
              ]} />
            </div>
          </Card>

          <Card title="Bulk Upload Leads" subtitle="Use Lead, Source, Status, Score, Added On columns.">
            <div className="upload-box">
              <label
                className={`upload-dropzone ${dropActive ? 'active' : ''}`}
                onDragOver={(event) => { event.preventDefault(); setDropActive(true); }}
                onDragLeave={() => setDropActive(false)}
                onDrop={async (event) => {
                  event.preventDefault();
                  setDropActive(false);
                  await handleFile(event.dataTransfer.files?.[0]);
                }}
              >
                <input type="file" accept=".csv,.json" onChange={async (event) => handleFile(event.target.files?.[0])} />
                <strong>Drop leads file here or click to browse</strong>
                <span>{uploadName}</span>
              </label>
              <div className="sheet-actions">
                <button className="pill" type="button" onClick={() => {
                  if (!preview.length) {
                    setMessage('Upload a leads file first to open preview.');
                    return;
                  }
                  setModalOpen(true);
                }}>Open Preview <ChevronRight /></button>
                <button className="pill" type="button" onClick={() => { setPreview([]); setMessage('Lead import preview cleared.'); }}>Clear Preview <ChevronRight /></button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setModalOpen(false)}>
          <div className="modal-shell" role="dialog" aria-modal="true" aria-label="Lead import preview" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Import Preview</h2>
                <p>{preview.length} lead(s) detected from {uploadName}.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setModalOpen(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-table adaptive-table" style={{ '--table-columns': headers.length }}>
              <div className="table-head">
                {headers.map((header) => <div key={header}>{header}</div>)}
                <div />
              </div>
              {preview.map((lead, index) => (
                <div className="data-row" key={`${lead.name}-${index}`}>
                  <div>{lead.name}</div>
                  <div>{lead.source}</div>
                  <div>{lead.status}</div>
                  <div>{lead.score}</div>
                  <div>{lead.addedOn}</div>
                  <div><Tag tone="tag-follow">Preview</Tag></div>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setModalOpen(false)}>Cancel <ChevronRight /></button>
              <button className="pill" type="button" onClick={commitImport}>Import Now <ChevronRight /></button>
            </div>
          </div>
        </div>
      )}

      {leadModalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setLeadModalOpen(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label="Manual lead form" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>{editingIndex === null ? 'Add Manual Lead' : 'Edit Manual Lead'}</h2>
                <p>Capture a new lead directly in CRM and keep the pipeline moving.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setLeadModalOpen(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body">
              <div className="lead-form">
                <label>
                  <span className="subtle">Lead name</span>
                  <input className="lead-input" value={leadForm.name} onChange={(event) => setLeadForm((current) => ({ ...current, name: event.target.value }))} placeholder="Enter lead name" />
                </label>
                <div className="lead-grid">
                  <label>
                    <span className="subtle">Source</span>
                    <input className="lead-input" value={leadForm.source} onChange={(event) => setLeadForm((current) => ({ ...current, source: event.target.value }))} placeholder="Website" />
                  </label>
                  <label>
                    <span className="subtle">Status</span>
                    <select className="lead-input" value={leadForm.status} onChange={(event) => setLeadForm((current) => ({ ...current, status: event.target.value }))}>
                      <option>New</option>
                      <option>Hot</option>
                      <option>Contacted</option>
                      <option>Follow-up due</option>
                      <option>Won</option>
                    </select>
                  </label>
                  <label>
                    <span className="subtle">Score</span>
                    <input className="lead-input" value={leadForm.score} onChange={(event) => setLeadForm((current) => ({ ...current, score: event.target.value }))} placeholder="82" />
                  </label>
                  <label>
                    <span className="subtle">Added on</span>
                    <input className="lead-input" value={leadForm.addedOn} onChange={(event) => setLeadForm((current) => ({ ...current, addedOn: event.target.value }))} placeholder="Today" />
                  </label>
                </div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setLeadModalOpen(false)}>Cancel <ChevronRight /></button>
              <button className="pill" type="button" onClick={addManualLead}>
                {editingIndex === null ? 'Add Lead' : 'Save Lead'} <ChevronRight />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function ClientProfile({ client, onBack }) {
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const clientName = client.name ?? '';
  const clientId = normalizeClientId(client.clientId);
  const appointmentsStorageKey = branchKey('Appointments:rows:v3');
  const paymentsStorageKey = branchKey('ayurflow-payments:rows:v3');
  const treatmentPlansStorageKey = branchKey('Treatment Plans:rows:v2');
  const [activeTab, setActiveTab] = useState('overview');
  const [refreshKey, setRefreshKey] = useState(0);
  const [treatModal, setTreatModal] = useState(false);
  const [apptModal, setApptModal] = useState(false);
  const [payModal, setPayModal] = useState(false);
  const treatmentTemplatesKey = branchKey('treatment-templates:v2');
  const [treatTemplates, setTreatTemplates] = useState(() => loadSavedArray(treatmentTemplatesKey, isMainBranch ? loadSavedArray('ayurflow:treatment-templates:v1', []) : []));
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [treatError, setTreatError] = useState('');
  const medicineCatalog = useMemo(() => {
    const operations = loadSavedObject(branchKey('Operations:tabs:v3'), isMainBranch ? loadSavedObject('ayurflow:Operations:tabs:v3', {}) : {});
    return (Array.isArray(operations.medicines) ? operations.medicines : []).map((row) => (
      Array.isArray(row)
        ? { Medicine: row[0] ?? '', 'Default Dose': row[2] ?? '', Timing: row[3] ?? '' }
        : row
    )).filter((row) => row.Medicine);
  }, [branchKey]);
  const treatServiceOptions = getSavedServiceNames(branchKey, currentBranch);
  const [treatForm, setTreatForm] = useState({ service: treatServiceOptions[0] ?? '', goal: '', duration: '30 days', medicine: '', dose: '', timing: '', status: 'Active' });
  const [treatMedicineRows, setTreatMedicineRows] = useState([{ medicine: '', dose: '', timing: '' }]);
  const [nextAppointment, setNextAppointment] = useState(() => ({ enabled: false, mobile: client.mobile ?? '', ...currentAppointmentSlot(), status: 'Confirmed' }));
  const [apptForm, setApptForm] = useState(() => ({ mobile: '', ...currentAppointmentSlot(), type: treatServiceOptions[0] ?? '', status: 'Confirmed' }));
  const [payForm, setPayForm] = useState(() => {
    const savedPayments = loadSavedArray(paymentsStorageKey, isMainBranch ? loadSavedArray('ayurflow:ayurflow-payments:rows:v3', []) : []);
    return { invoice: nextInvoiceNumber(savedPayments), amount: '', paidAmount: '', pendingAmount: '', status: 'Paid', paymentMode: 'Cash', paidOn: new Date().toISOString().slice(0, 10) };
  });
  const applyTreatmentTemplate = (indexValue) => {
    setSelectedTemplate(indexValue);
    if (indexValue === '') return;
    const template = treatTemplates[Number(indexValue)];
    if (!template) return;
    setTemplateName(template.name ?? '');
    setTreatForm((current) => ({
      ...current,
      service: template.service ?? current.service,
      goal: template.goal ?? '',
      duration: template.duration ?? '',
      medicine: template.medicine ?? '',
      dose: template.dose ?? '',
      timing: template.timing ?? '',
      status: template.status ?? current.status,
    }));
    const medicines = String(template.medicine ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const doses = String(template.dose ?? '').split(',').map((item) => item.trim());
    const timings = String(template.timing ?? '').split(',').map((item) => item.trim());
    setTreatMedicineRows(medicines.length ? medicines.map((medicine, index) => ({ medicine, dose: doses[index] ?? '', timing: timings[index] ?? '' })) : [{ medicine: '', dose: '', timing: '' }]);
  };

  const syncTreatmentMedicines = (rows) => {
    setTreatMedicineRows(rows);
    setTreatForm((current) => ({
      ...current,
      medicine: rows.map((row) => row.medicine).filter(Boolean).join(', '),
      dose: rows.map((row) => row.dose).filter(Boolean).join(', '),
      timing: rows.map((row) => row.timing).filter(Boolean).join(', '),
    }));
  };

  const selectTreatmentMedicine = (index, medicineName) => {
    setTreatError('');
    const catalogEntry = medicineCatalog.find((item) => item.Medicine.toLowerCase() === medicineName.toLowerCase());
    const nextRows = treatMedicineRows.map((row, rowIndex) => rowIndex === index ? {
      medicine: catalogEntry?.Medicine ?? medicineName,
      dose: catalogEntry?.['Default Dose'] ?? row.dose,
      timing: catalogEntry?.Timing ?? row.timing,
    } : row);
    syncTreatmentMedicines(nextRows);
  };

  const updateTreatmentMedicineRow = (index, field, value) => {
    syncTreatmentMedicines(treatMedicineRows.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
  };

  const removeTreatmentMedicineRow = (index) => {
    const nextRows = treatMedicineRows.filter((_, rowIndex) => rowIndex !== index);
    syncTreatmentMedicines(nextRows.length ? nextRows : [{ medicine: '', dose: '', timing: '' }]);
  };

  const saveTreatmentTemplate = async () => {
    const name = templateName.trim();
    if (!name) return;
    const template = { name, ...treatForm, updatedAt: new Date().toISOString() };
    const existingIndex = treatTemplates.findIndex((item) => item.name?.toLowerCase() === name.toLowerCase());
    const nextTemplates = existingIndex < 0 ? [template, ...treatTemplates] : treatTemplates.map((item, index) => index === existingIndex ? template : item);
    try {
      await commitTreatment(treatmentTemplatesKey, treatTemplates, nextTemplates);
      setTreatTemplates(nextTemplates);
    } catch (error) {
      setTreatError(error.message);
      return;
    }
    setSelectedTemplate('');
  };

  const deleteTreatmentTemplate = async () => {
    if (selectedTemplate === '') return;
    if (!window.confirm('Move this template to Treatment Plans → Recovery?')) return;
    const nextTemplates = treatTemplates.filter((_, index) => index !== Number(selectedTemplate));
    try {
      await commitTreatment(treatmentTemplatesKey, treatTemplates, nextTemplates);
      setTreatTemplates(nextTemplates);
    } catch (error) {
      setTreatError(error.message);
      return;
    }
    setSelectedTemplate('');
    setTemplateName('');
  };

  const allTreatments = useMemo(() => {
    const saved = loadSavedState(treatmentPlansStorageKey, isMainBranch ? loadSavedState('ayurflow:Treatment Plans:rows:v2', []) : []);
    return saved.filter((row) => String(row[0] ?? '').toLowerCase().includes(clientName.toLowerCase()));
  }, [clientName, isMainBranch, refreshKey, treatmentPlansStorageKey]);

  const allAppointments = useMemo(() => {
    const saved = loadSavedState(appointmentsStorageKey, isMainBranch ? loadSavedState('ayurflow:Appointments:rows:v2', []) : []);
    return normalizeAppointmentRows(saved).filter((row) => String(row[0] ?? '').toLowerCase().includes(clientName.toLowerCase()));
  }, [appointmentsStorageKey, clientName, isMainBranch, refreshKey]);

  const allPayments = useMemo(() => {
    const saved = loadSavedState(paymentsStorageKey, isMainBranch ? loadSavedState('ayurflow:ayurflow-payments:rows:v3', []) : []);
    return saved.map(normalizePaymentRecord).filter((row) => String(row.client ?? '').toLowerCase().includes(clientName.toLowerCase()));
  }, [clientName, isMainBranch, paymentsStorageKey, refreshKey]);

  const saveTreatment = async () => {
    const selectedRows = treatMedicineRows.filter((row) => row.medicine.trim());
    const invalidMedicine = selectedRows.find((row) => !medicineCatalog.some((item) => item.Medicine.toLowerCase() === row.medicine.toLowerCase()));
    if (!selectedRows.length) {
      setTreatError('Select at least one medicine from the Medicines page.');
      return;
    }
    if (invalidMedicine) {
      setTreatError(`${invalidMedicine.medicine} is not in the Medicines master. Select a medicine from search results.`);
      return;
    }
    const current = loadSavedArray(treatmentPlansStorageKey, isMainBranch ? loadSavedArray('ayurflow:Treatment Plans:rows:v2', []) : []);
    try {
      await commitTreatment(treatmentPlansStorageKey, current, [[clientName, treatForm.service, treatForm.goal, treatForm.duration, treatForm.medicine, treatForm.dose, treatForm.timing, treatForm.status], ...current]);
    } catch (error) {
      setTreatError(error.message);
      return;
    }
    if (nextAppointment.enabled && nextAppointment.date && nextAppointment.time) {
      const appointments = loadSavedArray(appointmentsStorageKey, []);
      const appointment = [clientName, nextAppointment.mobile, nextAppointment.date, nextAppointment.time, treatForm.service, nextAppointment.status];
      window.localStorage.setItem(appointmentsStorageKey, JSON.stringify([appointment, ...appointments]));
    }
    setRefreshKey((k) => k + 1);
    setTreatModal(false);
    setTreatForm({ service: treatServiceOptions[0] ?? '', goal: '', duration: '30 days', medicine: '', dose: '', timing: '', status: 'Active' });
    setTreatMedicineRows([{ medicine: '', dose: '', timing: '' }]);
    setNextAppointment({ enabled: false, mobile: client.mobile ?? '', ...currentAppointmentSlot(), status: 'Confirmed' });
    setTreatError('');
  };

  const saveAppointment = () => {
    const current = loadSavedArray(appointmentsStorageKey, []);
    window.localStorage.setItem(appointmentsStorageKey, JSON.stringify([[clientName, apptForm.mobile, apptForm.date, apptForm.time, apptForm.type, apptForm.status], ...normalizeAppointmentRows(current)]));
    setRefreshKey((k) => k + 1);
    setApptModal(false);
    setApptForm({ mobile: '', ...currentAppointmentSlot(), type: treatServiceOptions[0] ?? '', status: 'Confirmed' });
  };

  const savePayment = () => {
    const current = loadSavedArray(paymentsStorageKey, []);
    const updatedPayments = [normalizePaymentRecord({ client: clientName, ...payForm }), ...current];
    window.localStorage.setItem(paymentsStorageKey, JSON.stringify(updatedPayments));
    setRefreshKey((k) => k + 1);
    setPayModal(false);
    setPayForm({ invoice: nextInvoiceNumber(updatedPayments), amount: '', paidAmount: '', pendingAmount: '', status: 'Paid', paymentMode: 'Cash', paidOn: new Date().toISOString().slice(0, 10) });
  };

  return (
    <section className="module-page">
      <div className="module-hero">
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <button className="pill" type="button" onClick={onBack}>← Back</button>
          <div className="client-avatar">{clientName.charAt(0).toUpperCase()}</div>
          <div>
            <h1>{clientName}</h1>
            <p>{clientId || 'No ID'} · {client.service || client.program || 'No service'} · Mobile: {client.mobile || '—'} · Age: {client.age || '—'}</p>
          </div>
          <ActionMenu label="Actions" items={[
            { label: 'Add treatment plan', description: `Create a plan for ${clientName}`, onClick: () => setTreatModal(true) },
            { label: 'Book appointment', description: `Schedule a visit for ${clientName}`, onClick: () => setApptModal(true) },
            { label: 'Add payment', description: `Record a payment for ${clientName}`, onClick: () => setPayModal(true) },
          ]} />
        </div>
        <div className="module-stats">
          <div className="mini-stat"><span>Treatments</span><strong>{allTreatments.length}</strong></div>
          <div className="mini-stat"><span>Appointments</span><strong>{allAppointments.length}</strong></div>
          <div className="mini-stat"><span>Payments</span><strong>{allPayments.length}</strong></div>
        </div>
      </div>

      <div className="sheet-tabs">
        {[['overview', 'Overview'], ['treatments', 'Treatments'], ['appointments', 'Appointments'], ['payments', 'Payments']].map(([id, label]) => (
          <button key={id} className={`sheet-tab ${activeTab === id ? 'active' : ''}`} type="button" onClick={() => setActiveTab(id)}>{label}</button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <Card title="Patient Details">
          <div className="detail-grid">
            {[
              ['Patient ID', clientId],
              ['Patient Name', client.name],
              ['Mobile', client.mobile],
              ['Visit Date', client.visitDate],
              ['Birthday', client.birthday],
              ['Age', client.age],
              ['Gender', client.gender],
              ['Address', client.address],
              ['Service', client.service || client.program],
              ['Reference', client.reference],
              ['Reference Number', client.referenceNumber],
              ['File Charge', client.fileCharge ? `₹${Number(client.fileCharge).toLocaleString('en-IN')}` : '—'],
              ['Payment Mode', client.paymentMode],
            ].map(([label, value]) => (
              <div className="mini-stat" key={label}>
                <span>{label}</span>
                <strong>{value || '—'}</strong>
              </div>
            ))}
            <div className="mini-stat"><span>Treatment Plans</span><strong>{allTreatments.length}</strong></div>
            <div className="mini-stat"><span>Appointments</span><strong>{allAppointments.length}</strong></div>
            <div className="mini-stat"><span>Payments</span><strong>{allPayments.length}</strong></div>
          </div>
        </Card>
      )}

      {activeTab === 'treatments' && (
        <Card title="Treatment Plans" subtitle={`Plans linked to ${clientName}`}>
          <div className="table adaptive-table" style={{ '--table-columns': 7 }}>
            <div className="table-head">
              {['Service', 'Goal', 'Duration', 'Medicine', 'Dose', 'Timing', 'Status'].map((h) => <div key={h}>{h}</div>)}
              <div />
            </div>
            {allTreatments.length ? allTreatments.map((row, i) => (
              <div className="data-row" key={i}>
                <div>{row[1]}</div>
                <div>{row[2]}</div>
                <div>{row[3]}</div>
                <div>{row[4]}</div>
                <div>{row[6] ?? row[5]}</div>
                <div>{row[6]}</div>
                <div>{row[7] ?? row[4]}</div>
                <div />
              </div>
            )) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No treatment plans yet.</strong>
                <p>Use Actions, then Add treatment plan, to create one.</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {activeTab === 'appointments' && (
        <Card title="Appointments" subtitle={`Appointments linked to ${clientName}`}>
          <div className="table adaptive-table" style={{ '--table-columns': 6 }}>
            <div className="table-head">
              {['Date', 'Time', 'Type', 'Mode', 'Mobile', 'Status'].map((h) => <div key={h}>{h}</div>)}
              <div />
            </div>
            {allAppointments.length ? allAppointments.map((row, i) => (
              <div className="data-row" key={i}>
                <div>{row[2]}</div>
                <div>{row[3]}</div>
                <div>{row[4]}</div>
                <div>{row[5]}</div>
                <div>{row[1]}</div>
                <div>{row[6]}</div>
                <div />
              </div>
            )) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No appointments yet.</strong>
                <p>Use Actions, then Book appointment, to schedule one.</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {activeTab === 'payments' && (
        <Card title="Payments" subtitle={`Payments linked to ${clientName}`}>
          <div className="table adaptive-table" style={{ '--table-columns': 7 }}>
            <div className="table-head">
              {['Invoice', 'Total', 'Paid', 'Pending', 'Status', 'Mode', 'Paid On'].map((h) => <div key={h}>{h}</div>)}
              <div />
            </div>
            {allPayments.length ? allPayments.map((row, i) => (
              <div className="data-row" key={i}>
                <div>{row.invoice}</div>
                <div>{row.amount}</div>
                <div>{row.paidAmount}</div>
                <div>{row.pendingAmount}</div>
                <div>{row.status}</div>
                <div>{row.paymentMode || '-'}</div>
                <div>{row.paidOn}</div>
                <div />
              </div>
            )) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No payments yet.</strong>
                <p>Use Actions, then Add payment, to record one.</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {treatModal && (
        <div className="modal-backdrop" role="presentation" onClick={() => setTreatModal(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label="Add Treatment Plan" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><h2>Add Treatment Plan</h2><p>For patient: {clientName}</p></div>
              <button className="icon-btn" type="button" onClick={() => setTreatModal(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              <div className="treatment-template-tools">
                <label className="field-block">
                  <span>Use Template</span>
                  <select className="lead-input" value={selectedTemplate} onChange={(event) => applyTreatmentTemplate(event.target.value)}>
                    <option value="">{treatTemplates.length ? 'Select template to auto-fill...' : 'No templates saved yet'}</option>
                    {treatTemplates.map((template, index) => <option key={`${template.name}-${index}`} value={index}>{template.name}</option>)}
                  </select>
                </label>
                <label className="field-block">
                  <span>Template Name</span>
                  <input className="lead-input" value={templateName} onChange={(event) => setTemplateName(event.target.value)} placeholder="e.g. Weight Loss - 120 Days" />
                </label>
                <div className="template-actions">
                  <button className="pill" type="button" onClick={saveTreatmentTemplate} disabled={!templateName.trim()}>Save Template</button>
                  {selectedTemplate !== '' && <button className="pill danger-action" type="button" onClick={deleteTreatmentTemplate}>Delete</button>}
                </div>
              </div>
              <label className="field-block">
                <span>Service</span>
                <select className="lead-input" value={treatForm.service} onChange={(e) => setTreatForm((f) => ({ ...f, service: e.target.value }))}>
                  {treatServiceOptions.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="field-block">
                <span>Goal</span>
                <input className="lead-input" value={treatForm.goal} onChange={(e) => setTreatForm((f) => ({ ...f, goal: e.target.value }))} placeholder="Treatment goal" />
              </label>
              <label className="field-block">
                <span>Duration</span>
                <input className="lead-input" value={treatForm.duration} onChange={(e) => setTreatForm((f) => ({ ...f, duration: e.target.value }))} placeholder="30 days" />
              </label>
              <div className="treatment-medicine-builder">
                <div className="medicine-builder-head">
                  <div><strong>Medicines</strong><span>Select from the Medicines master; dose and timing fill automatically.</span></div>
                  <button className="pill" type="button" onClick={() => syncTreatmentMedicines([...treatMedicineRows, { medicine: '', dose: '', timing: '' }])}>Add Medicine</button>
                </div>
                <datalist id="treatment-medicine-options">
                  {medicineCatalog.map((medicine) => <option key={medicine.Medicine} value={medicine.Medicine}>{medicine['Default Dose']}</option>)}
                </datalist>
                {treatMedicineRows.map((row, index) => {
                  const selectedMedicine = medicineCatalog.find((medicine) => medicine.Medicine === row.medicine);
                  const doseOptions = Array.from(new Set([selectedMedicine?.['Default Dose'], row.dose].filter(Boolean)));
                  return (
                    <div className="treatment-medicine-row" key={index}>
                      <label className="field-block"><span>Medicine {index + 1}</span><input className="lead-input" list="treatment-medicine-options" value={row.medicine} onChange={(event) => selectTreatmentMedicine(index, event.target.value)} placeholder={medicineCatalog.length ? 'Search medicine...' : 'Add medicines on Medicines page first'} /></label>
                      <label className="field-block"><span>Dose</span><select className="lead-input" value={row.dose} onChange={(event) => updateTreatmentMedicineRow(index, 'dose', event.target.value)}><option value="">Select dose</option>{doseOptions.map((dose) => <option key={dose} value={dose}>{dose}</option>)}</select></label>
                      <label className="field-block"><span>Timing</span><input className="lead-input" value={row.timing} onChange={(event) => updateTreatmentMedicineRow(index, 'timing', event.target.value)} placeholder="After meals" /></label>
                      <button className="icon-btn" type="button" onClick={() => removeTreatmentMedicineRow(index)} aria-label={`Remove medicine ${index + 1}`}>x</button>
                    </div>
                  );
                })}
                {!medicineCatalog.length && <button className="row-link" type="button" onClick={() => window.open('/medicines', '_self')}>Open Medicines page to add catalog items</button>}
                {treatError && <div className="action-note danger-note">{treatError}</div>}
              </div>
              <label className="field-block">
                <span>Status</span>
                <select className="lead-input" value={treatForm.status} onChange={(e) => setTreatForm((f) => ({ ...f, status: e.target.value }))}>
                  <option>Active</option><option>Pending</option><option>Paused</option><option>Completed</option>
                </select>
              </label>
              <div className="next-appointment-builder">
                <label className="toggle-row"><input type="checkbox" checked={nextAppointment.enabled} onChange={(event) => setNextAppointment((current) => ({ ...current, enabled: event.target.checked }))} /><span>Schedule next appointment</span></label>
                {nextAppointment.enabled && <div className="next-appointment-fields">
                  <label className="field-block"><span>Next Appointment Date</span><input className="lead-input" type="date" min={new Date().toISOString().slice(0, 10)} value={nextAppointment.date} onChange={(event) => setNextAppointment((current) => ({ ...current, date: event.target.value }))} /></label>
                  <label className="field-block"><span>Time</span><input className="lead-input" type="time" value={nextAppointment.time} onChange={(event) => setNextAppointment((current) => ({ ...current, time: event.target.value }))} /></label>
                  <label className="field-block"><span>Reminder Mobile</span><input className="lead-input" type="tel" value={nextAppointment.mobile} onChange={(event) => setNextAppointment((current) => ({ ...current, mobile: event.target.value }))} placeholder="WhatsApp mobile number" /></label>
                  <label className="field-block"><span>Status</span><select className="lead-input" value={nextAppointment.status} onChange={(event) => setNextAppointment((current) => ({ ...current, status: event.target.value }))}><option>Confirmed</option><option>Pending</option></select></label>
                </div>}
              </div>
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setTreatModal(false)}>Cancel</button>
              <button className="pill" type="button" onClick={saveTreatment}>Save <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}

      {apptModal && (
        <div className="modal-backdrop" role="presentation" onClick={() => setApptModal(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label="Book Appointment" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><h2>Book Appointment</h2><p>For patient: {clientName}</p></div>
              <button className="icon-btn" type="button" onClick={() => setApptModal(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              <label className="field-block">
                <span>Mobile</span>
                <input className="lead-input" type="text" value={apptForm.mobile} onChange={(e) => setApptForm((f) => ({ ...f, mobile: e.target.value }))} placeholder="Mobile number" />
              </label>
              <label className="field-block">
                <span>Date</span>
                <input className="lead-input" type="date" value={apptForm.date} onChange={(e) => setApptForm((f) => ({ ...f, date: e.target.value }))} />
              </label>
              <label className="field-block">
                <span>Time</span>
                <input className="lead-input" type="time" value={apptForm.time} onChange={(e) => setApptForm((f) => ({ ...f, time: e.target.value }))} />
              </label>
              <label className="field-block">
                <span>Type</span>
                <select className="lead-input" value={apptForm.type} onChange={(e) => setApptForm((f) => ({ ...f, type: e.target.value }))}>
                  {treatServiceOptions.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="field-block">
                <span>Status</span>
                <select className="lead-input" value={apptForm.status} onChange={(e) => setApptForm((f) => ({ ...f, status: e.target.value }))}>
                  <option>Confirmed</option><option>Pending</option><option>Cancelled</option>
                </select>
              </label>
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setApptModal(false)}>Cancel</button>
              <button className="pill" type="button" onClick={saveAppointment}>Save <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}

      {payModal && (
        <div className="modal-backdrop" role="presentation" onClick={() => setPayModal(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label="Add Payment" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><h2>Add Payment</h2><p>For patient: {clientName}</p></div>
              <button className="icon-btn" type="button" onClick={() => setPayModal(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              <label className="field-block">
                <span>Invoice</span>
                <input className="lead-input" value={payForm.invoice} readOnly aria-readonly="true" />
              </label>
              <label className="field-block">
                <span>Total Amount</span>
                <input className="lead-input" value={payForm.amount} onChange={(e) => setPayForm((f) => { const paidAmount = f.status === 'Paid' ? e.target.value : f.paidAmount; return { ...f, amount: e.target.value, paidAmount, pendingAmount: calculatePendingAmount(e.target.value, paidAmount, f.status) }; })} placeholder="₹1500" />
              </label>
              <label className="field-block">
                <span>Paid Amount</span>
                <input className="lead-input" value={payForm.paidAmount} onChange={(e) => setPayForm((f) => ({ ...f, paidAmount: e.target.value, pendingAmount: calculatePendingAmount(f.amount, e.target.value, f.status) }))} placeholder="₹500" />
              </label>
              <label className="field-block">
                <span>Pending Amount</span>
                <input className="lead-input" value={payForm.pendingAmount} readOnly aria-readonly="true" placeholder="Auto calculated" />
              </label>
              <label className="field-block">
                <span>Status</span>
                <select className="lead-input" value={payForm.status} onChange={(e) => setPayForm((f) => { const paidAmount = e.target.value === 'Paid' ? f.amount : e.target.value === 'Pending' ? '' : f.paidAmount; return { ...f, status: e.target.value, paidAmount, pendingAmount: calculatePendingAmount(f.amount, paidAmount, e.target.value) }; })}>
                  <option>Paid</option><option>Pending</option><option>Partial</option>
                </select>
              </label>
              <label className="field-block">
                <span>Fee Type</span>
                <select className="lead-input" value={payForm.feeType || 'Unclassified'} onChange={e => setPayForm(f => ({ ...f, feeType: e.target.value }))}>
                  {['Unclassified', 'Consultation', 'File Charge', 'Medicine', 'Treatment', 'Other'].map(type => <option key={type}>{type}</option>)}
                </select>
              </label>
              <label className="field-block">
                <span>Payment Mode</span>
                <select className="lead-input" value={payForm.paymentMode} onChange={(e) => setPayForm((f) => ({ ...f, paymentMode: e.target.value }))}>
                  <option>Cash</option><option>GPay</option>
                </select>
              </label>
              <label className="field-block">
                <span>Paid On</span>
                <input className="lead-input" type="date" value={payForm.paidOn} onChange={(e) => setPayForm((f) => ({ ...f, paidOn: e.target.value }))} />
              </label>
            <Installments form={payForm} setForm={setPayForm}/>
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setPayModal(false)}>Cancel</button>
              <button className="pill" type="button" disabled={missingInstallmentDate(payForm)} onClick={savePayment}>Save <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function ClientMonthlySummary({ rows, rowToValues }) {
  const values = rows.map((row) => rowToValues(row));
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const today = todayIsoDate();
  const monthRows = values.filter((row) => normalizeDateInput(row['Visit Date'])?.startsWith(monthKey));
  const todayRows = values.filter((row) => normalizeDateInput(row['Visit Date']) === today);
  const serviceCounts = monthRows.reduce((counts, row) => {
    const service = String(row.Service ?? '').trim() || 'Not specified';
    counts[service] = (counts[service] ?? 0) + 1;
    return counts;
  }, {});
  const serviceEntries = Object.entries(serviceCounts).sort((a, b) => b[1] - a[1]);
  const latestRows = [...values]
    .filter((row) => normalizeDateInput(row['Visit Date']))
    .sort((a, b) => normalizeDateInput(b['Visit Date']).localeCompare(normalizeDateInput(a['Visit Date'])))
    .slice(0, 5);

  return (
    <Card title="Monthly Patient Summary" subtitle="Visit date, new patients, and disease/service wise count in one view.">
      <div className="client-summary-grid">
        <div className="mini-stat"><span>This Month Patients</span><strong>{monthRows.length}</strong></div>
        <div className="mini-stat"><span>New Today</span><strong>{todayRows.filter(row => row['Patient Type'] !== 'Old').length}</strong></div>
        <div className="mini-stat"><span>Disease / Service Types</span><strong>{serviceEntries.length}</strong></div>
      </div>
      <div className="client-summary-split">
        <div className="summary-panel">
          <strong>Disease / Service Wise</strong>
          {serviceEntries.length ? serviceEntries.map(([service, count]) => (
            <div className="summary-line" key={service}><span>{service}</span><strong>{count}</strong></div>
          )) : <p className="subtle">No visits recorded for this month yet.</p>}
        </div>
        <div className="summary-panel">
          <strong>Latest Visits</strong>
          {latestRows.length ? latestRows.map((row) => (
            <div className="summary-line" key={`${row['Client ID']}-${row.Client}-${row['Visit Date']}`}>
              <span>{row['Visit Date']} · {row.Client || 'Patient'}</span>
              <strong>{row.Service || '-'}</strong>
            </div>
          )) : <p className="subtle">Add Visit Date in patient entry to show this list.</p>}
        </div>
      </div>
    </Card>
  );
}

export function ClientsPage() {
  const [selectedClient, setSelectedClient] = useState(null);
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const savedClientRows = loadSavedArray(branchKey('ayurflow-clients:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:ayurflow-clients:rows:v3', clients) : []);
  const savedTreatmentRows = loadSavedArray(branchKey('Treatment Plans:rows:v2'), isMainBranch ? loadSavedArray(TREATMENT_PLANS_KEY, []) : []);

  if (selectedClient) {
    return <ClientProfile client={selectedClient} onBack={() => setSelectedClient(null)} />;
  }

  return (
    <ImportExportModule
      title="Clients"
      description="View active patient profiles, treatment progress, and upcoming visit timelines."
      stats={[
        { label: 'Active Patients', value: String(savedClientRows.length) },
        { label: 'Treatment Plans', value: String(savedTreatmentRows.length) },
        { label: 'Services', value: getSavedServiceNames(branchKey, currentBranch).length },
      ]}
      headers={['Client ID', 'Client', 'Mobile', 'Visit Date', 'Birthday', 'Age', 'Gender', 'Address', 'Service', 'Reference', 'Reference Number', 'File Charge', 'Payment Mode', 'Patient Type']}
      seedRows={clients}
      filenameBase="ayurflow-clients"
      fieldOptions={{ 'Patient Type': ['New', 'Old'], Gender: ['Female', 'Male', 'Other'], Service: getSavedServiceNames(branchKey, currentBranch), 'Payment Mode': ['Cash', 'GPay'] }}
      fieldTypes={{ Mobile: 'tel', 'Reference Number': 'tel', Age: 'number', Birthday: 'date', 'Visit Date': 'date', 'File Charge': 'number' }}
      filterPresets={[
        { label: 'Name wise', column: 'Client' },
        { label: 'New / Old wise', column: 'Patient Type' },
        { label: 'ID wise', column: 'Client ID' },
        { label: 'Mobile wise', column: 'Mobile' },
        { label: 'Reference wise', column: 'Reference' },
        { label: 'Visit date wise', column: 'Visit Date' },
        { label: 'Age wise', column: 'Age' },
        { label: 'Service wise', column: 'Service' },
        { label: 'Address wise', column: 'Address' },
        { label: 'Birthday wise', column: 'Birthday' },
      ]}
      rowToValues={(row) => ({
        'Client ID': row.clientId,
        Client: row.name,
        Mobile: row.mobile,
        'Visit Date': row.visitDate,
        Birthday: row.birthday,
        Age: row.age,
        Gender: row.gender,
        Address: row.address,
        Service: row.service || row.program,
        Reference: row.reference ?? '',
        'Reference Number': row.referenceNumber ?? '',
        'File Charge': row.fileCharge,
        'Payment Mode': row.paymentMode,
        'Patient Type': row.patientType ?? '',
      })}
      parseRow={(entry) => {
        const source = Array.isArray(entry)
          ? {
              'Patient Type': entry[13] ?? '',
              'Client ID': entry.length >= 7 ? entry[0] : '',
              Client: entry.length >= 7 ? entry[1] : entry[0],
              Mobile: entry.length >= 7 ? entry[2] : entry[1],
              'Visit Date': entry.length >= 8 ? entry[3] : '',
              Birthday: entry.length >= 8 ? entry[4] : entry.length >= 7 ? entry[3] : entry[2],
              Age: entry.length >= 8 ? entry[5] : entry.length >= 7 ? entry[4] : entry[3],
              Gender: entry.length >= 13 ? entry[6] : '',
              Address: entry.length >= 13 ? entry[7] : entry.length >= 8 ? entry[6] : entry.length >= 7 ? entry[5] : entry[4],
              Service: entry.length >= 13 ? entry[8] : entry.length >= 8 ? entry[7] : entry.length >= 7 ? entry[6] : entry[5],
              Reference: entry.length >= 13 ? entry[9] : '',
              'Reference Number': entry.length >= 13 ? entry[10] : '',
              'File Charge': entry.length >= 13 ? entry[11] : entry.length >= 9 ? entry[8] : '',
              'Payment Mode': entry.length >= 13 ? entry[12] : entry.length >= 10 ? entry[9] : '',
            }
          : entry;
        const birthday = source.Birthday ?? source.birthday ?? '';
        const visitDate = normalizeDateInput(source['Visit Date'] ?? source.visitDate ?? source.VisitDate ?? source.createdAt ?? source.date) || todayIsoDate();
        const clientId = normalizeClientId(source['Client ID'] ?? source.clientId ?? source.ClientId ?? source.ID ?? source.id);
        return {
          clientId,
          name: source.Client ?? source.client ?? source.name ?? '',
          mobile: source.Mobile ?? source.mobile ?? source.Phone ?? source.phone ?? '',
          visitDate,
          age: ageFromBirthday(birthday) || source.Age || source.age || '',
          gender: source.Gender ?? source.gender ?? source.Sex ?? source.sex ?? '',
          address: source.Address ?? source.address ?? '',
          service: source.Service ?? source.service ?? source.Program ?? source.program ?? '',
          program: source.Program ?? source.program ?? source.Service ?? source.service ?? '',
          reference: source.Reference ?? source.reference ?? source.referredBy ?? source['Referred By'] ?? source.refName ?? '',
          referenceNumber: source['Reference Number'] ?? source.referenceNumber ?? source['Reference Mobile'] ?? source.referenceMobile ?? source.refMobile ?? source.refNumber ?? '',
          fileCharge: formatMoneyValue(source['File Charge'] ?? source.fileCharge ?? source.FileCharge ?? source.file_charge ?? ''),
          paymentMode: source['Payment Mode'] ?? source.paymentMode ?? source.PaymentMode ?? source.payment_mode ?? '',
          patientType: ['New', 'Old'].find(type => type.toLowerCase() === String(source['Patient Type'] ?? source.patientType ?? '').trim().toLowerCase()) || '',
          birthday,
        };
      }}
      createDefaultRecord={(currentRows) => ({
        'Client ID': nextClientId(currentRows, (row) => ({
          'Client ID': row.clientId,
          Client: row.name,
          Mobile: row.mobile,
        })),
        'Visit Date': todayIsoDate(),
        'Patient Type': 'New',
        Reference: '',
        'Reference Number': '',
      })}
      renderSummary={(rows, rowToValues) => <ClientMonthlySummary rows={rows} rowToValues={rowToValues} />}
      actionsPosition="front"
      rowActions={(row, openEditRecord, deleteRecord, actionContext = {}) => (
        <ActionMenu
          label="Actions"
          align="left"
          openSignal={actionContext.openSignal}
          items={[
            { label: 'View Profile', description: 'Open patient details', onClick: () => setSelectedClient(row) },
            { label: 'Edit Patient', description: 'Update patient fields', onClick: () => openEditRecord(row) },
            { label: 'Delete Patient', description: 'Remove this patient record', danger: true, onClick: () => deleteRecord(row) },
          ]}
        />
      )}
    />
  );
}

export function PaymentsPage() {
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const [clientNames] = useState(() =>
    loadSavedArray(branchKey('ayurflow-clients:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:ayurflow-clients:rows:v3', clients) : []).map(savedClientName).filter(Boolean)
  );
  return (
    <ImportExportModule
      title="Payments"
      description="Monitor invoices, partial collections, pending dues, and total cash flow in one place."
      stats={[
        { label: 'Collected Today', value: '0' },
        { label: 'Pending', value: '0' },
        { label: 'Invoices', value: '0' },
      ]}
      headers={['Client', 'Invoice', 'Total Amount', 'Paid Amount', 'Pending Amount', 'Status', 'Payment Mode', 'Paid On', 'Fee Type']}
      seedRows={payments}
      filenameBase="ayurflow-payments"
      fieldOptions={{ 'Fee Type': ['Consultation', 'File Charge', 'Medicine', 'Treatment', 'Therapy / Activity', 'Package', 'Other', 'Unclassified'], Client: clientNames, Status: ['Paid', 'Partial', 'Pending'], 'Payment Mode': ['Cash', 'GPay'] }}
      fieldTypes={{ 'Total Amount': 'number', 'Paid Amount': 'number', 'Pending Amount': 'number', 'Paid On': 'date' }}
      createDefaultRecord={(rows) => ({ Invoice: nextInvoiceNumber(rows), Status: 'Paid', 'Paid On': new Date().toISOString().slice(0, 10) })}
      rowToValues={(row) => ({
        id: row.id,
        installments: row.installments ?? [],
        careProgramId: row.careProgramId,
        careEnrollmentId: row.careEnrollmentId,
        clientId: row.clientId,
        service: row.service,
        note: row.note,
        Client: normalizePaymentRecord(row).client,
        Invoice: normalizePaymentRecord(row).invoice,
        'Total Amount': normalizePaymentRecord(row).amount,
        'Paid Amount': normalizePaymentRecord(row).paidAmount,
        'Pending Amount': normalizePaymentRecord(row).pendingAmount,
        Status: normalizePaymentRecord(row).status,
        'Payment Mode': normalizePaymentRecord(row).paymentMode,
        'Paid On': normalizePaymentRecord(row).paidOn,
        'Fee Type': normalizePaymentRecord(row).feeType,
      })}
      parseRow={normalizePaymentRecord}
      rowActions={(row, openEditRecord, deleteRecord) => {
        const payment = normalizePaymentRecord(row);
        return (
          <ActionMenu
            label="Actions"
            items={[
              { label: 'View Payment', description: 'Open payment details', onClick: () => openEditRecord(row) },
              { label: 'Download Invoice PDF', description: `${payment.invoice || 'Invoice'} receipt`, onClick: () => downloadPaymentInvoicePdf(row) },
              { label: 'Delete Payment', description: 'Remove this payment record', danger: true, onClick: () => deleteRecord(row) },
            ]}
          />
        );
      }}
    />
  );
}

export function UsersPage() {
  const { branches, currentBranch } = useBranch();
  const [people, setPeople] = useState(() => getAllUsers());
  const [uploadName, setUploadName] = useState('No file selected');
  const [importPreview, setImportPreview] = useState([]);
  const [statusMessage, setStatusMessage] = useState('Ready to manage users or import team data.');
  const [dropActive, setDropActive] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaffEmail, setEditingStaffEmail] = useState('');
  const [staffForm, setStaffForm] = useState({
    name: '',
    role: 'Receptionist',
    email: '',
    password: '',
    branch: currentBranch || 'Main Branch',
    permissions: ['/clients', '/journey', '/appointments'],
  });
  const [activeTab, setActiveTab] = useState('team');

  const refreshUsers = () => {
    setPeople(getAllUsers());
  };

  const exportCsv = () => {
    downloadText('ayurflow-users.csv', rowsToCsv(['Name', 'Branch', 'Role', 'Email', 'Status'], people.map((user) => [user.name, user.branch || 'Main Branch', user.role, user.email, user.status])), 'text/csv;charset=utf-8');
    setStatusMessage('Export started for CSV download.');
  };

  const exportJson = () => {
    const safePeople = people.map(({ passwordHash: _passwordHash, ...user }) => user);
    downloadText('ayurflow-users.json', JSON.stringify(safePeople, null, 2), 'application/json;charset=utf-8');
    setStatusMessage('Export started for JSON download.');
  };

  const handleFile = async (file) => {
    if (!file) return;
    setUploadName(file.name);
    const text = await file.text();
    let parsed = [];
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        parsed = JSON.parse(text);
      } else {
        parsed = parseCsv(text);
      }
    } catch {
      setImportPreview([]);
      setStatusMessage('Import failed. Please upload a valid CSV or JSON file.');
      return;
    }
    const normalized = asImportRows(parsed).map((entry) => ({
      name: entry.name ?? entry.Name ?? '',
      branch: entry.branch ?? entry.Branch ?? currentBranch ?? 'Main Branch',
      role: entry.role ?? entry.Role ?? '',
      email: entry.email ?? entry.Email ?? '',
      status: entry.status ?? entry.Status ?? 'Pending',
    })).filter((entry) => entry.name);
    setImportPreview(normalized);
    setStatusMessage(`${normalized.length} users ready to import.`);
    setModalOpen(true);
  };

  const importUsers = () => {
    if (!importPreview.length) {
      setStatusMessage('No imported records found.');
      return;
    }
    importPreview.forEach((entry) => {
      saveAuthUser({
        name: entry.name,
        email: entry.email,
        role: entry.role || 'Staff',
        branch: entry.branch || currentBranch || 'Main Branch',
        status: entry.status || 'Active',
        permissions: ['/clients', '/journey', '/appointments'],
      });
    });
    refreshUsers();
    setImportPreview([]);
    setUploadName('No file selected');
    setStatusMessage(`${importPreview.length} users imported successfully.`);
    setModalOpen(false);
  };

  const toggleUserStatus = (email) => {
    const user = people.find((u) => String(u.email).trim().toLowerCase() === String(email).trim().toLowerCase());
    if (user) {
      saveAuthUser({ ...user, status: user.status === 'Active' ? 'Pending' : 'Active' });
      refreshUsers();
      setStatusMessage('User status updated.');
    }
  };

  const toggleStaffPermission = (path) => {
    setStaffForm((current) => ({
      ...current,
      permissions: current.permissions.includes(path)
        ? current.permissions.filter((permission) => permission !== path)
        : [...current.permissions, path],
    }));
  };

  const saveStaffLogin = async () => {
    const email = staffForm.email.trim().toLowerCase();
    const existingStaff = people.find((person) => String(person.email).trim().toLowerCase() === editingStaffEmail);
    if (!staffForm.name.trim() || !email || (!existingStaff && staffForm.password.length < 6) || (staffForm.password && staffForm.password.length < 6) || !staffForm.permissions.length) {
      setStatusMessage('Enter name, email, password of at least 6 characters, and one permission.');
      return;
    }
    if (people.some((person) => String(person.email).trim().toLowerCase() === email && String(person.email).trim().toLowerCase() !== editingStaffEmail)) {
      setStatusMessage('A staff account with this email already exists.');
      return;
    }
    const passwordHash = staffForm.password ? await hashPassword(staffForm.password) : existingStaff?.passwordHash;
    const savedStaff = {
      name: staffForm.name.trim(),
      role: staffForm.role,
      email,
      branch: staffForm.branch || currentBranch || 'Main Branch',
      status: 'Active',
      permissions: staffForm.permissions,
      passwordHash,
    };
    saveAuthUser(savedStaff);
    refreshUsers();
    setStaffForm({ name: '', role: 'Receptionist', email: '', password: '', branch: currentBranch || 'Main Branch', permissions: ['/clients', '/journey', '/appointments'] });
    setEditingStaffEmail('');
    setStaffModalOpen(false);
    setStatusMessage(existingStaff ? 'Staff permissions updated successfully.' : 'Staff login created successfully.');
  };

  const openNewStaff = () => {
    setEditingStaffEmail('');
    setStaffForm({ name: '', role: 'Receptionist', email: '', password: '', branch: currentBranch || 'Main Branch', permissions: ['/clients', '/journey', '/appointments'] });
    setStaffModalOpen(true);
  };

  const openEditStaff = (user) => {
    setEditingStaffEmail(String(user.email).trim().toLowerCase());
    setStaffForm({
      name: user.name ?? '',
      role: user.role ?? 'Staff',
      email: user.email ?? '',
      password: '',
      branch: user.branch || currentBranch || 'Main Branch',
      permissions: Array.isArray(user.permissions) ? user.permissions : [],
    });
    setStaffModalOpen(true);
  };

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>Users & Team Access</h1>
          <p>Create staff accounts, assign branches, configure module permissions, and import users.</p>
        </div>
        <div className="module-stats">
          <div className="mini-stat">
            <span>Total accounts</span>
            <strong>{people.length}</strong>
          </div>
          <div className="mini-stat">
            <span>Current Branch</span>
            <strong>{currentBranch}</strong>
          </div>
          <div className="mini-stat">
            <span>Status</span>
            <strong>{statusMessage}</strong>
          </div>
        </div>
      </div>

      <div className="sheet-tabs">
        <button className={`sheet-tab ${activeTab === 'team' ? 'active' : ''}`} type="button" onClick={() => setActiveTab('team')}>Current Team</button>
        <button className={`sheet-tab ${activeTab === 'import' ? 'active' : ''}`} type="button" onClick={() => setActiveTab('import')}>Import Users</button>
      </div>

      {activeTab === 'import' ? (
        <Card title="Bulk Upload Users" subtitle="Choose a .csv or .json file with Name, Role, Email, Status columns.">
          <div className="upload-box">
            <label
              className={`upload-dropzone ${dropActive ? 'active' : ''}`}
              onDragOver={(event) => { event.preventDefault(); setDropActive(true); }}
              onDragLeave={() => setDropActive(false)}
              onDrop={async (event) => {
                event.preventDefault();
                setDropActive(false);
                await handleFile(event.dataTransfer.files?.[0]);
              }}
            >
              <input type="file" accept=".csv,.json" onChange={async (event) => handleFile(event.target.files?.[0])} />
              <strong>Drop file here or click to browse</strong>
              <span>Supports CSV and JSON imports from spreadsheets or other tools.</span>
            </label>

            <div className="sheet-actions">
              <button className="pill" type="button" onClick={() => {
                if (!importPreview.length) {
                  setStatusMessage('Upload a users file first to open preview.');
                  return;
                }
                setModalOpen(true);
              }}>Open Preview <ChevronRight /></button>
              <button className="pill" type="button" onClick={() => { setImportPreview([]); setStatusMessage('Preview cleared.'); }}>Clear Preview <ChevronRight /></button>
            </div>

            <div className="mini-stat">
              <span>Status</span>
              <strong>{statusMessage}</strong>
            </div>
            <div className="mini-stat">
              <span>Upload</span>
              <strong>{uploadName}</strong>
            </div>
          </div>
        </Card>
      ) : (
        <Card
          title="Team & Branch Accounts"
          subtitle={statusMessage}
          action={<div className="card-action-group">
            <button className="pill primary-action" type="button" onClick={openNewStaff}>+ Add Staff Login</button>
            <ActionMenu label="Export" items={[
              { label: 'Export CSV', description: 'Spreadsheet-compatible team list', onClick: exportCsv },
              { label: 'Export JSON', description: 'Structured team backup', onClick: exportJson },
            ]} />
          </div>}
        >
          <div className="table adaptive-table" style={{ '--table-columns': 6 }}>
            <div className="table-head">
              <div>Name</div>
              <div>Branch</div>
              <div>Role</div>
              <div>Email</div>
              <div>Permissions</div>
              <div>Status</div>
              <div />
            </div>
            {people.length ? (
              people.map((user) => (
                <div className="data-row" key={user.email}>
                  <div><strong>{user.name}</strong></div>
                  <div><Tag tone={user.branch === 'Main Branch' ? 'tag-contacted' : 'tag-follow'}>{user.branch || 'Main Branch'}</Tag></div>
                  <div>{user.role}</div>
                  <div>{user.email}</div>
                  <div>{Array.isArray(user.permissions) && user.permissions.length ? `${user.permissions.length} module(s)` : 'No login access'}</div>
                  <div><Tag tone={user.status === 'Active' ? 'tag-contacted' : 'tag-follow'}>{user.status}</Tag></div>
                  <div>
                    <button className="row-link" type="button" onClick={() => openEditStaff(user)}>Edit</button>
                    <button className="row-link" type="button" onClick={() => toggleUserStatus(user.email)}>Toggle</button>
                  </div>
                </div>
              ))
            ) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No team members yet.</strong>
                <p>Add a staff login or import a team file.</p>
              </div>
            )}
          </div>
        </Card>
      )}

      {staffModalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setStaffModalOpen(false)}>
          <div className="modal-shell" role="dialog" aria-modal="true" aria-label="Add staff login" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div><h2>{editingStaffEmail ? 'Edit Staff Access' : 'Add Staff Login'}</h2><p>Create a separate login, assign branch, and choose exactly what this staff member can access.</p></div>
              <button className="icon-btn" type="button" onClick={() => setStaffModalOpen(false)} aria-label="Close modal">✕</button>
            </div>
            <div className="modal-body detail-grid">
              <label className="field-block"><span>Name</span><input className="lead-input" value={staffForm.name} onChange={(event) => setStaffForm((current) => ({ ...current, name: event.target.value }))} /></label>
              <label className="field-block">
                <span>Branch</span>
                <select
                  className="lead-input"
                  value={staffForm.branch}
                  onChange={(event) => setStaffForm((current) => ({ ...current, branch: event.target.value }))}
                >
                  {branches.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </label>
              <label className="field-block"><span>Role</span><select className="lead-input" value={staffForm.role} onChange={(event) => setStaffForm((current) => ({ ...current, role: event.target.value }))}><option>Receptionist</option><option>Doctor</option><option>Therapist</option><option>Accountant</option><option>Manager</option><option>Staff</option></select></label>
              <label className="field-block"><span>Email</span><input className="lead-input" type="email" autoComplete="off" value={staffForm.email} onChange={(event) => setStaffForm((current) => ({ ...current, email: event.target.value }))} /></label>
              <label className="field-block"><span>{editingStaffEmail ? 'New Password (optional)' : 'Temporary Password'}</span><input className="lead-input" type="password" autoComplete="new-password" value={staffForm.password} onChange={(event) => setStaffForm((current) => ({ ...current, password: event.target.value }))} placeholder={editingStaffEmail ? 'Leave blank to keep current password' : 'Minimum 6 characters'} /></label>
              <fieldset className="full-field permission-fieldset">
                <legend>Module Permissions</legend>
                <div className="permission-grid">
                  {STAFF_PERMISSION_OPTIONS.map((permission) => (
                    <label className="toggle-row" key={permission.path}>
                      <input type="checkbox" checked={staffForm.permissions.includes(permission.path)} onChange={() => toggleStaffPermission(permission.path)} />
                      <span>{permission.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
            <div className="modal-actions"><button className="pill" type="button" onClick={() => setStaffModalOpen(false)}>Cancel</button><button className="pill primary-action" type="button" onClick={saveStaffLogin}>{editingStaffEmail ? 'Save Permissions' : 'Create Staff Login'}</button></div>
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setModalOpen(false)}>
          <div className="modal-shell" role="dialog" aria-modal="true" aria-label="Import preview modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Import Preview</h2>
                <p>{importPreview.length} record(s) detected from {uploadName}.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setModalOpen(false)} aria-label="Close modal">✕</button>
            </div>
            <div className="modal-body">
              <div className="mini-stat">
                <span>Source file</span>
                <strong>{uploadName}</strong>
              </div>
              <div className="mini-stat">
                <span>Ready to import</span>
                <strong>{importPreview.length}</strong>
              </div>
            </div>
            <div className="modal-table adaptive-table" style={{ '--table-columns': 4 }}>
              <div className="table-head">
                <div>Name</div>
                <div>Role</div>
                <div>Email</div>
                <div>Status</div>
                <div />
              </div>
              {importPreview.length ? (
                importPreview.map((item) => (
                  <div className="data-row" key={`${item.email}-${item.name}`}>
                    <div>{item.name}</div>
                    <div>{item.role}</div>
                    <div>{item.email}</div>
                    <div><Tag tone={item.status === 'Active' ? 'tag-contacted' : 'tag-follow'}>{item.status}</Tag></div>
                    <div><Tag tone="tag-follow">Preview</Tag></div>
                  </div>
                ))
              ) : (
                <div className="empty-state compact-empty table-empty">
                  <strong>No preview loaded.</strong>
                  <p>Drop a CSV or JSON file to see rows here.</p>
                </div>
              )}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setModalOpen(false)}>Cancel <ChevronRight /></button>
              <button className="pill" type="button" onClick={importUsers}>Import Now <ChevronRight /></button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function ModuleHubPage({ title, description, tabs, defaultTab }) {
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const treatmentPlansKey = branchKey('Treatment Plans:rows:v2');
  const [searchParams, setSearchParams] = useSearchParams();
  const queryTab = searchParams.get('tab');
  const queryAction = searchParams.get('action');
  const firstTab = tabs.some((tab) => tab.id === queryTab) ? queryTab : defaultTab;
  const [activeTab, setActiveTab] = useState(firstTab);
  const [message, setMessage] = useState('Ready.');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [activeFilter, setActiveFilter] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editIndex, setEditIndex] = useState(null);
  const treatmentTemplatesKey = branchKey('treatment-templates:v2');
  const legacyTreatmentTemplatesKey = 'ayurflow:treatment-templates:v1';
  const [treatmentTemplates, setTreatmentTemplates] = useState(() => loadSavedArray(treatmentTemplatesKey, isMainBranch ? loadSavedArray(legacyTreatmentTemplatesKey, []) : []));
  const [selectedTemplateIndex, setSelectedTemplateIndex] = useState('');
  const [treatmentMedicineRows, setTreatmentMedicineRows] = useState(() => [{ medicine: '', dose: '', timing: '' }]);
  const [treatmentErrors, setTreatmentErrors] = useState({});
  const [selectedTreatmentPlan, setSelectedTreatmentPlan] = useState(null);
  const [selectedDietPlan, setSelectedDietPlan] = useState(null);
  const [templateName, setTemplateName] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState([]);
  const [uploadName, setUploadName] = useState('No file selected');
  const [draftRow, setDraftRow] = useState(tabs[0]?.columns?.map(() => '') ?? []);
  const [editRow, setEditRow] = useState([]);
  const fixedMedicineStorageKey = branchKey(`${title}:treatment-medicines:v2`);
  const legacyMedicineStorageKey = `ayurflow:${title}:treatment-medicines:v2`;
  const [fixedMedicineByService, setFixedMedicineByService] = useState(() => loadSavedObject(fixedMedicineStorageKey, isMainBranch ? loadSavedObject(legacyMedicineStorageKey, {}) : {}));
  const [rxDraft, setRxDraft] = useState([{ medicine: '', dose: '', timing: 'Morning', schedule: 'Daily' }]);
  const storageKey = branchKey(`${title}:tabs:v3`);
  const serviceCatalogStorageKey = branchKey('Services:rows:v3');
  const legacyStorageKey = `ayurflow:${title}:tabs:v3`;
  const [rowsByTab, setRowsByTab] = useState(() => {
    const fallbackTabs = isMainBranch
      ? loadSavedObject(legacyStorageKey, Object.fromEntries(tabs.map((tab) => [tab.id, tab.rows])))
      : Object.fromEntries(tabs.map((tab) => [tab.id, []]));
    const savedTabs = loadSavedObject(storageKey, fallbackTabs);
    if (title !== 'Operations') return savedTabs;
    const sharedTreatments = loadSavedArray(treatmentPlansKey, isMainBranch ? loadSavedArray(TREATMENT_PLANS_KEY, []) : [])
      .map(treatmentPlanToOperationRow);
    return {
      ...savedTabs,
      services: loadServiceCatalog({
        key: serviceCatalogStorageKey,
        isMainBranch,
        defaults: services,
        fallbackRows: savedTabs.services ?? [],
      }),
      treatments: mergeUniqueRows(sharedTreatments, savedTabs.treatments ?? []),
    };
  });
  const importInputRef = useRef(null);
  const handledHubAddAction = useRef('');

  const active = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];
  const rawActiveRows = Array.isArray(rowsByTab[active.id]) ? rowsByTab[active.id] : active.rows;
  const normalizedActiveRows = rawActiveRows.map((row) => normalizeOperationRow(active.id, active.columns, row));
  const activeRows = active.id === 'forms' ? mergeFormInboxRows(normalizedActiveRows, appFormResponseRows()) : normalizedActiveRows;
  const medicineOptions = (Array.isArray(rowsByTab.medicines) ? rowsByTab.medicines : [])
    .map((row) => (Array.isArray(row) ? row[0] : row?.Medicine ?? row?.medicine ?? ''))
    .filter(Boolean);
  const medicineCatalog = (Array.isArray(rowsByTab.medicines) ? rowsByTab.medicines : []).map((row) => (
    Array.isArray(row)
      ? { Medicine: row[0] ?? '', Category: row[1] ?? '', 'Default Dose': row[2] ?? '', Timing: row[3] ?? '' }
      : row
  ));
  const serviceOptions = serviceNames(rowsByTab.services);
  const savedPatientRows = loadSavedArray(
    branchKey('ayurflow-clients:rows:v3'),
    isMainBranch ? loadSavedArray('ayurflow:ayurflow-clients:rows:v3', clients) : [],
  );
  const clientOptions = Array.from(new Set(savedPatientRows.map(savedClientName).filter(Boolean)));
  const patientSearchOptions = Array.from(new Map(savedPatientRows.map((row) => {
    const name = String(savedClientName(row)).trim();
    const id = String(savedClientId(row)).trim();
    const mobile = String(savedClientMobile(row)).trim();
    const key = (id || `${name}-${mobile}`).toLowerCase();
    if (!name) return null;
    return [key, {
      key,
      name,
      id,
      mobile,
      label: id ? `${id} · ${name}` : name,
      searchText: `${id} ${name} ${mobile}`.toLowerCase(),
    }];
  }).filter(Boolean)).values());
  const treatmentServiceIndex = active.columns.indexOf('Service');
  const treatmentMedicineIndex = active.columns.indexOf('Medicine');
  const displayColumn = (column) => (column === 'Client' ? 'Patient Name' : column);

  const optionsForColumn = (column) => {
    if (active.id === 'treatments' && column === 'Medicine') return medicineOptions;
    if (active.id === 'treatments' && column === 'Service') return serviceOptions;
    if (active.fieldOptions?.[column]) return active.fieldOptions[column];
    return [];
  };

  const shouldUseSelect = (column) => active.id === 'treatments' && ['Service', 'Medicine'].includes(column);
  const isTreatmentClient = (column) => active.id === 'treatments' && column === 'Client';
  const isPaymentClient = (column) => active.id === 'payments' && column === 'Client';
  const isMedicineColumn = active.id === 'treatments' && active.columns[treatmentMedicineIndex] === 'Medicine';
  const selectedMedicines = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  const scheduleOptions = ['Morning', 'Afternoon', 'Evening', 'Night'];
  const frequencyOptions = ['Daily', 'Alternate Day', 'Weekly', 'SOS'];

  useEffect(() => {
    if (title !== 'Operations') return;
    const syncSharedTreatments = event => {
      if (event.key !== treatmentPlansKey || !event.newValue) return;
      const shared = loadSavedArray(treatmentPlansKey, []).map(treatmentPlanToOperationRow);
      const previous = JSON.parse(event.oldValue || '[]').map(treatmentPlanToOperationRow);
      setRowsByTab(current => ({
        ...current,
        treatments: mergeUniqueRows(shared, (current.treatments || []).filter(row =>
          !previous.some(item => JSON.stringify(row) === JSON.stringify(item)))),
      }));
    };
    window.addEventListener('storage', syncSharedTreatments);
    return () => window.removeEventListener('storage', syncSharedTreatments);
  }, [title, treatmentPlansKey]);

  const saveOperationTreatments = async (rows, original) => {
    const plans = loadSavedArray(treatmentPlansKey, isMainBranch ? loadSavedArray(TREATMENT_PLANS_KEY, []) : []);
    const next = [...plans];
    if (original) {
      const index = next.findIndex(item => JSON.stringify(item) === JSON.stringify(operationRowToTreatmentPlan(original)));
      if (index >= 0) next.splice(index, 1);
    }
    try {
      await commitTreatment(treatmentPlansKey, plans, [...rows.map(operationRowToTreatmentPlan), ...next]);
      return true;
    } catch (error) {
      setMessage(error.message);
      return false;
    }
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(rowsByTab));
      if (title === 'Operations') {
        window.localStorage.setItem(serviceCatalogStorageKey, JSON.stringify(rowsByTab.services ?? []));
      }
    } catch {
      setMessage('Local browser storage is full or blocked.');
    }
  }, [rowsByTab, serviceCatalogStorageKey, storageKey, title, treatmentPlansKey]);

  useEffect(() => {
    if (title !== 'Operations') return undefined;
    const refreshServices = () => setRowsByTab((current) => ({
      ...current,
      services: loadServiceCatalog({
        key: serviceCatalogStorageKey,
        isMainBranch,
        defaults: services,
        fallbackRows: current.services ?? [],
      }),
    }));
    const handleStorage = (event) => {
      if (event.key === serviceCatalogStorageKey) refreshServices();
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('moms-pathshala:cloud-hydrated', refreshServices);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('moms-pathshala:cloud-hydrated', refreshServices);
    };
  }, [isMainBranch, serviceCatalogStorageKey, title]);

  useEffect(() => {
    try {
      window.localStorage.setItem(fixedMedicineStorageKey, JSON.stringify(fixedMedicineByService));
    } catch {
      setMessage('Local browser storage is full or blocked.');
    }
  }, [fixedMedicineByService, fixedMedicineStorageKey]);


  const filteredRows = activeRows.filter((row) => {
    if (!filterText) return true;
    if (!activeFilter) return row.join(' ').toLowerCase().includes(filterText.toLowerCase());
    const index = active.columns.indexOf(activeFilter);
    if (index === -1) return row.join(' ').toLowerCase().includes(filterText.toLowerCase());
    return String(row[index] ?? '').toLowerCase().includes(filterText.toLowerCase());
  });

  const createDraftRow = () => active.columns.map(() => '');

  const getSuggestedMedicine = (service) => {
    const fromService = fixedMedicineByService[service];
    if (fromService && Array.isArray(fromService.medicines) && fromService.medicines.length) return fromService.medicines.join(', ');
    return '';
  };

  const getSuggestedTreatmentDefaults = (service) => {
    const fromService = fixedMedicineByService[service];
    return {
      medicine: Array.isArray(fromService?.medicines) ? fromService.medicines.join(', ') : '',
      dose: fromService?.dose ?? '',
      timing: fromService?.timing ?? '',
      schedule: fromService?.schedule ?? 'Daily',
    };
  };

  const getMedicineDefaults = (medicineName) => {
    const entry = medicineCatalog.find((item) => String(item?.Medicine ?? '').toLowerCase() === String(medicineName ?? '').toLowerCase());
    return {
      dose: entry?.['Default Dose'] ?? '',
      timing: entry?.Timing ?? '',
    };
  };

  const rxSummary = (items) => items
    .filter((item) => item.medicine.trim())
    .map((item) => `${item.medicine.trim()} | ${item.dose.trim() || '-'} | ${item.timing.trim() || '-'} | ${item.schedule.trim() || '-'}`)
    .join('; ');

  const parseRxSummary = (value) => String(value ?? '')
    .split(';')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [medicine = '', dose = '', timing = '', schedule = ''] = chunk.split('|').map((part) => part.trim());
      return { medicine, dose, timing, schedule };
    });

  const templateMedicineRows = (template) => {
    const medicines = String(template?.medicine ?? '').split(',').map((item) => item.trim()).filter(Boolean);
    const doses = String(template?.dose ?? '').split(',').map((item) => item.trim());
    const timings = String(template?.timing ?? '').split(',').map((item) => item.trim());
    return medicines.length
      ? medicines.map((medicine, index) => ({
          medicine,
          dose: doses[index] ?? doses[0] ?? '',
          timing: timings[index] ?? timings[0] ?? '',
          schedule: template?.schedule ?? 'Daily',
        }))
      : [{ medicine: '', dose: '', timing: '', schedule: template?.schedule ?? 'Daily' }];
  };

  const applyTreatmentTemplate = (indexValue, targetSetter = setDraftRow) => {
    setSelectedTreatmentTemplate(indexValue);
    if (indexValue === '') return;
    const template = treatmentTemplates[Number(indexValue)];
    if (!template) return;
    setTreatmentTemplateName(template.name ?? '');
    const rows = templateMedicineRows(template);
    setRxDraft(rows);
    targetSetter((current) => active.columns.map((column, index) => {
      if (column === 'Service') return serviceOptions.includes(template.service) ? template.service : serviceOptions[0] ?? '';
      if (column === 'Medicine') return template.medicine ?? current[index] ?? '';
      if (column === 'Dose') return rows.map((row) => row.dose).filter(Boolean).join(', ') || template.dose || current[index] || '';
      if (column === 'Timing') return rows.map((row) => row.timing).filter(Boolean).join(', ') || template.timing || current[index] || '';
      if (column === 'Goal') return template.goal ?? current[index] ?? '';
      if (column === 'Duration') return template.duration ?? current[index] ?? '';
      if (column === 'Status') return template.status ?? current[index] ?? 'Active';
      return current[index] ?? '';
    }));
    setMessage(`${template.name} template applied.`);
  };

  const saveTreatmentTemplateFromRow = async (sourceRow) => {
    const name = treatmentTemplateName.trim();
    if (!name) {
      setMessage('Enter a template name before saving.');
      return;
    }
    const medicines = rxDraft.filter((item) => item.medicine.trim());
    const template = {
      name,
      service: sourceRow[active.columns.indexOf('Service')] ?? '',
      goal: sourceRow[active.columns.indexOf('Goal')] ?? '',
      duration: sourceRow[active.columns.indexOf('Duration')] ?? '',
      medicine: medicines.length ? medicines.map((item) => item.medicine).join(', ') : sourceRow[active.columns.indexOf('Medicine')] ?? '',
      dose: medicines.length ? medicines.map((item) => item.dose).join(', ') : sourceRow[active.columns.indexOf('Dose')] ?? '',
      timing: medicines.length ? medicines.map((item) => item.timing).join(', ') : sourceRow[active.columns.indexOf('Timing')] ?? '',
      schedule: medicines[0]?.schedule ?? 'Daily',
      status: sourceRow[active.columns.indexOf('Status')] ?? 'Active',
      updatedAt: new Date().toISOString(),
    };
    const existingIndex = treatmentTemplates.findIndex((item) => String(item.name ?? '').toLowerCase() === name.toLowerCase());
    const nextTemplates = existingIndex < 0 ? [template, ...treatmentTemplates] : treatmentTemplates.map((item, index) => index === existingIndex ? template : item);
    try {
      await commitTreatment(treatmentTemplatesKey, treatmentTemplates, nextTemplates);
      setTreatmentTemplates(nextTemplates);
    } catch (error) {
      setMessage(error.message);
      return;
    }
    setMessage(`${name} template saved.`);
  };

  const deleteSelectedTreatmentTemplate = async () => {
    if (selectedTreatmentTemplate === '') return;
    const template = treatmentTemplates[Number(selectedTreatmentTemplate)];
    if (!window.confirm('Move this template to Treatment Plans → Recovery?')) return;
    const nextTemplates = treatmentTemplates.filter((_, index) => index !== Number(selectedTreatmentTemplate));
    try {
      await commitTreatment(treatmentTemplatesKey, treatmentTemplates, nextTemplates);
      setTreatmentTemplates(nextTemplates);
    } catch (error) {
      setMessage(error.message);
      return;
    }
    setSelectedTreatmentTemplate('');
    setTreatmentTemplateName('');
    setMessage(`${template?.name ?? 'Template'} deleted.`);
  };

  const updateRxDraft = (index, field, value) => {
    setRxDraft((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item)));
  };

  const updateRxTiming = (index, value) => {
    updateRxDraft(index, 'timing', value);
  };

  const updateRxMedicine = (index, value) => {
    setRxDraft((current) => current.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const defaults = getMedicineDefaults(value);
      return {
        ...item,
        medicine: value,
        dose: item.dose || defaults.dose,
        timing: item.timing || defaults.timing,
      };
    }));
  };

  const addRxRow = () => {
    setRxDraft((current) => [...current, { medicine: '', dose: '', timing: 'Morning', schedule: 'Daily' }]);
  };

  const removeRxRow = (index) => {
    setRxDraft((current) => (current.length > 1 ? current.filter((_, itemIndex) => itemIndex !== index) : current));
  };

  const applyPreset = (service) => {
    const preset = getSuggestedTreatmentDefaults(service);
    setRxDraft([{ medicine: preset.medicine, dose: preset.dose, timing: preset.timing, schedule: preset.schedule }]);
    if (treatmentServiceIndex !== -1) {
      setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === treatmentServiceIndex ? service : cell)));
    }
    setAddOpen(true);
  };

  const handleServiceChange = (index, value, setter) => {
    setter((current) => {
      const next = current.map((cell, cellIndex) => (cellIndex === index ? value : cell));
      if (active.id === 'treatments' && active.columns[index] === 'Service' && treatmentMedicineIndex !== -1) {
        const suggestion = getSuggestedTreatmentDefaults(value);
        if (suggestion.medicine) next[treatmentMedicineIndex] = suggestion.medicine;
        if (active.columns.includes('Dose')) next[active.columns.indexOf('Dose')] = suggestion.dose;
        if (active.columns.includes('Timing')) next[active.columns.indexOf('Timing')] = suggestion.timing;
        setRxDraft([{ medicine: suggestion.medicine, dose: suggestion.dose, timing: suggestion.timing, schedule: suggestion.schedule }]);
      }
      return next;
    });
  };

  const openAddForActive = () => {
    const nextDraft = createDraftRow();
    const clientIndex = active.columns.indexOf('Client');
    if (clientIndex !== -1) nextDraft[clientIndex] = searchParams.get('client') ?? '';
    if (active.id === 'treatments' && treatmentServiceIndex !== -1 && treatmentMedicineIndex !== -1) {
      const service = String(nextDraft[treatmentServiceIndex] ?? '');
      const defaults = getSuggestedTreatmentDefaults(service);
      nextDraft[treatmentMedicineIndex] = defaults.medicine;
      const doseIndex = active.columns.indexOf('Dose');
      const timingIndex = active.columns.indexOf('Timing');
      if (doseIndex !== -1) nextDraft[doseIndex] = defaults.dose;
      if (timingIndex !== -1) nextDraft[timingIndex] = defaults.timing;
      setRxDraft([{ medicine: defaults.medicine, dose: defaults.dose, timing: defaults.timing, schedule: defaults.schedule }]);
    }
    setDraftRow(nextDraft);
    setSelectedTreatmentTemplate('');
    setTreatmentTemplateName('');
    setAddOpen(true);
    setMessage(`New ${active.singular ?? active.label} form opened.`);
  };

  const selectTab = (tabId) => {
    setActiveTab(tabId);
    setSearchParams({ tab: tabId });
    setFilterText('');
    setMessage(`${tabs.find((tab) => tab.id === tabId)?.label ?? title} opened.`);
  };

  const runAction = (action) => {
    if (action === 'Add') {
      openAddForActive();
      return;
    }
    if (action === 'Import') {
      importInputRef.current?.click();
      setMessage(`${active.label} import tools opened.`);
      return;
    }
    if (action === 'Export') {
      downloadText(`${active.label.toLowerCase()}-export.csv`, rowsToCsv(active.columns, activeRows), 'text/csv;charset=utf-8');
      setMessage(`${active.label} export started.`);
      return;
    }
    if (action === 'Filter') {
      setFilterOpen((current) => !current);
      setMessage('Filter toggled.');
      return;
    }
    if (action === 'Share') {
      navigator.clipboard?.writeText(`${title} / ${active.label} / ${activeRows.length} records`).catch(() => {});
      setMessage(`${active.label} share link copied.`);
    }
  };
  const hubActions = [
    { label: `Add ${active.singular ?? active.label}`, description: `Create a new ${active.label.toLowerCase()} record`, onClick: () => runAction('Add') },
    { label: 'Import CSV/JSON', description: 'Upload records in bulk', onClick: () => runAction('Import') },
    { label: 'Export CSV', description: 'Download current records', onClick: () => runAction('Export') },
    { label: filterOpen ? 'Hide filters' : 'Show filters', description: 'Search and narrow this section', onClick: () => runAction('Filter') },
    { label: 'Share summary', description: 'Copy the current record count', onClick: () => runAction('Share') },
  ];

  useEffect(() => {
    const nextTab = tabs.some((tab) => tab.id === queryTab) ? queryTab : defaultTab;
    if (nextTab !== activeTab) {
      setActiveTab(nextTab);
      setFilterText('');
      setActiveFilter('');
      setMessage(`${tabs.find((tab) => tab.id === nextTab)?.label ?? title} opened.`);
      return;
    }
    if (queryAction !== 'add') return;
    const actionToken = searchParams.toString();
    if (handledHubAddAction.current === actionToken) return;
    handledHubAddAction.current = actionToken;
    openAddForActive();
  }, [queryTab, queryAction, activeTab, active.id, activeRows.length, searchParams, setSearchParams]);

  const saveDraft = async () => {
    if (!draftRow.some((cell) => String(cell ?? '').trim())) {
      setMessage('Please fill at least one field before saving.');
      return;
    }
    if (active.id === 'treatments' && treatmentServiceIndex !== -1 && treatmentMedicineIndex !== -1) {
      const service = String(draftRow[treatmentServiceIndex] ?? '').trim();
      const medicines = rxDraft.filter((item) => item.medicine.trim());
      const first = medicines[0];
      const nextRow = service && medicines.length
        ? [draftRow[0], draftRow[1], rxSummary(medicines), first.dose, first.timing, draftRow[5], draftRow[6], draftRow[7]]
        : draftRow;
      if (!await saveOperationTreatments([nextRow])) return;
      setRowsByTab((current) => ({
        ...current,
        [active.id]: [nextRow, ...(current[active.id] ?? activeRows)],
      }));
      if (service && medicines.length) {
        setFixedMedicineByService((current) => ({ ...current, [service]: { medicines: medicines.map((item) => item.medicine), dose: first.dose, timing: first.timing, schedule: first.schedule } }));
      }
      setRxDraft([{ medicine: '', dose: '', timing: 'Morning', schedule: 'Daily' }]);
    } else {
      setRowsByTab((current) => ({
        ...current,
        [active.id]: [draftRow, ...(current[active.id] ?? activeRows)],
      }));
    }
    setMessage(`${draftRow[0] || active.label} added.`);
    setAddOpen(false);
  };

  const saveEdit = async () => {
    if (editIndex === null) return;
    if (active.id === 'treatments' && treatmentServiceIndex !== -1 && treatmentMedicineIndex !== -1) {
      const service = String(editRow[treatmentServiceIndex] ?? '').trim();
      const medicines = rxDraft.filter((item) => item.medicine.trim());
      if (service && medicines.length) {
        const first = medicines[0];
        const nextRow = [
          editRow[0],
          editRow[1],
          rxSummary(medicines),
          first.dose,
          first.timing,
          editRow[5],
          editRow[6],
          editRow[7],
        ];
        if (!await saveOperationTreatments([nextRow], activeRows[editIndex])) return;
        setRowsByTab((current) => {
          const next = [...(current[active.id] ?? activeRows)];
          next[editIndex] = nextRow;
          return { ...current, [active.id]: next };
        });
        setFixedMedicineByService((current) => ({ ...current, [service]: { medicines: medicines.map((item) => item.medicine), dose: first.dose, timing: first.timing, schedule: first.schedule } }));
      } else {
        if (!await saveOperationTreatments([editRow], activeRows[editIndex])) return;
        setRowsByTab((current) => {
          const next = [...(current[active.id] ?? activeRows)];
          next[editIndex] = editRow;
          return { ...current, [active.id]: next };
        });
      }
      setRxDraft([{ medicine: '', dose: '', timing: 'Morning', schedule: 'Daily' }]);
    } else {
      setRowsByTab((current) => {
        const next = [...(current[active.id] ?? activeRows)];
        next[editIndex] = editRow;
        return { ...current, [active.id]: next };
      });
    }
    setMessage(`${editRow[0] || active.label} updated.`);
    setEditOpen(false);
    setEditIndex(null);
  };

  const deleteService = (row) => {
    const serviceName = String(row[0] ?? '').trim();
    if (!serviceName || !window.confirm(`Delete ${serviceName} from the service catalog? Existing appointments and treatment records will remain unchanged.`)) return;
    setRowsByTab((current) => ({
      ...current,
      services: (current.services ?? []).filter((candidate) => (
        String(normalizeOperationRow('services', active.columns, candidate)[0] ?? '').trim().toLowerCase() !== serviceName.toLowerCase()
      )),
    }));
    setMessage(`${serviceName} deleted from the service catalog.`);
  };

  const openEdit = (row) => {
    const sourceIndex = activeRows.findIndex((candidate) => candidate === row);
    if (sourceIndex === -1) {
      setMessage('Could not find this row after filtering. Clear filter and try again.');
      return;
    }
    setEditIndex(sourceIndex);
    const nextRow = [...row];
    if (active.id === 'treatments' && treatmentServiceIndex !== -1 && treatmentMedicineIndex !== -1) {
      const service = String(nextRow[treatmentServiceIndex] ?? '').trim();
      const parsed = parseRxSummary(nextRow[treatmentMedicineIndex]);
      if (!nextRow[treatmentMedicineIndex]) {
        const defaults = getSuggestedTreatmentDefaults(service);
        nextRow[treatmentMedicineIndex] = defaults.medicine;
        const doseIndex = active.columns.indexOf('Dose');
        const timingIndex = active.columns.indexOf('Timing');
        if (doseIndex !== -1 && !nextRow[doseIndex]) nextRow[doseIndex] = defaults.dose;
        if (timingIndex !== -1 && !nextRow[timingIndex]) nextRow[timingIndex] = defaults.timing;
      }
      setRxDraft(parsed.length ? parsed : [{
        medicine: nextRow[treatmentMedicineIndex] || '',
        dose: nextRow[active.columns.indexOf('Dose')] || '',
        timing: nextRow[active.columns.indexOf('Timing')] || '',
        schedule: getSuggestedTreatmentDefaults(service).schedule,
      }]);
    }
    setEditRow(nextRow);
    setEditOpen(true);
    setMessage(`${row[0]} edit opened.`);
  };

  const handleFile = async (file) => {
    if (!file) return;
    setUploadName(file.name);
    const text = await file.text();
    let parsed = [];
    try {
      parsed = file.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCsv(text);
    } catch {
      setMessage('Import failed.');
      return;
    }
    const normalized = asImportRows(parsed)
      .map((row) => (Array.isArray(row) ? row : active.columns.map((column) => row[column] ?? row[column.toLowerCase()] ?? '')))
      .map((row) => active.columns.map((_, index) => row[index] ?? ''))
      .filter((row) => row.some(Boolean));
    setPreviewRows(normalized);
    setImportOpen(true);
    setMessage(`${normalized.length} record(s) ready to import.`);
  };

  const commitImport = async () => {
    if (!previewRows.length) return;
    if (active.id === 'treatments' && !await saveOperationTreatments(previewRows)) return;
    setRowsByTab((current) => ({
      ...current,
      [active.id]: [...previewRows, ...(current[active.id] ?? activeRows)],
    }));
    setPreviewRows([]);
    setImportOpen(false);
    setMessage(`${previewRows.length} record(s) imported.`);
  };

  return (
    <section className="module-page compact-page">
      <div className="module-hero compact-hero">
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <div className="module-stats">
          <div className="mini-stat"><span>Section</span><strong>{active.label}</strong></div>
          <div className="mini-stat"><span>Records</span><strong>{filteredRows.length}</strong></div>
          <div className="mini-stat"><span>Status</span><strong>{message}</strong></div>
        </div>
      </div>

      <Card title={`${title} Menu`} subtitle={message} action={<div className="card-action-group"><button className="pill primary-action" type="button" onClick={openAddForActive}>+ Add {active.singular ?? active.label}</button><ActionMenu label="Actions" items={hubActions} /></div>}>
        <input ref={importInputRef} className="hidden-file-input" type="file" accept=".csv,.json" onChange={async (event) => handleFile(event.target.files?.[0])} />
        <div className="sheet-tabs compact-tabs">
          {tabs.map((tab) => (
            <button className={`sheet-tab ${active.id === tab.id ? 'active' : ''}`} type="button" key={tab.id} onClick={() => selectTab(tab.id)}>
              {tab.label}
            </button>
          ))}
        </div>
        {filterOpen && (
          <div className="filter-panel">
            <div className="filter-pills">
              {active.columns.map((column) => (
                <button
                  className={`sheet-tab filter-pill ${activeFilter === column ? 'active' : ''}`}
                  type="button"
                  key={column}
                  onClick={() => {
                    setActiveFilter(column);
                    setFilterText('');
                  }}
                >
                  {displayColumn(column)}
                </button>
              ))}
            </div>
            <input className="lead-input compact-filter" value={filterText} onChange={(event) => setFilterText(event.target.value)} placeholder={`Search ${active.label.toLowerCase()}...`} />
          </div>
        )}
      </Card>

      {active.id === 'treatments' && (
        <Card title="Saved Treatment Presets" subtitle="Tap a service to reuse its saved medicine, dose, and timing defaults.">
          {treatmentTemplates.length > 0 && (
            <>
              <div className="quick-preset-row">
                {treatmentTemplates.map((template, index) => (
                  <button
                    key={`${template.name}-${index}`}
                    type="button"
                    className="pill"
                    onClick={() => {
                      openAddForActive();
                      applyTreatmentTemplate(String(index));
                    }}
                  >
                    {template.name}
                  </button>
                ))}
              </div>
              <div className="section-divider" />
            </>
          )}
          <div className="filter-pills">
            {Object.keys(fixedMedicineByService).filter((service) => serviceOptions.includes(service)).length ? Object.keys(fixedMedicineByService).filter((service) => serviceOptions.includes(service)).map((service) => (
              <button key={service} type="button" className="sheet-tab filter-pill" onClick={() => applyPreset(service)}>
                {service}
              </button>
            )) : (
              <div className="empty-state compact-empty">
                <strong>No presets yet.</strong>
                <p>Save one treatment and its service preset will show up here automatically.</p>
              </div>
            )}
          </div>
        </Card>
      )}

      <Card title={active.title ?? active.label} subtitle={active.description}>
        <div className="data-table adaptive-table" style={{ '--table-columns': active.columns.length }}>
          <div className="table-head">
            {active.columns.map((column) => <div key={column}>{displayColumn(column)}</div>)}
            <div />
          </div>
          {filteredRows.length ? (
            filteredRows.map((row, index) => (
              <div className="data-row" key={`${active.id}-${index}`}>
                {row.map((cell, cellIndex) => <div data-label={displayColumn(active.columns[cellIndex])} key={`${active.columns[cellIndex]}-${index}`}>{cell}</div>)}
                <div className="module-row-actions">
                  <button className="row-link" type="button" onClick={() => openEdit(row)}>{active.id === 'services' ? 'Edit' : 'Open'}</button>
                  {active.id === 'services' && <button className="row-link danger" type="button" onClick={() => deleteService(row)}>Delete</button>}
                </div>
              </div>
            ))
          ) : (
            <div className="empty-state compact-empty table-empty">
              <strong>No records yet.</strong>
              <p>Add or import the first row to unlock this section.</p>
              <button className="pill primary-action" type="button" onClick={openAddForActive}>+ Add {active.singular ?? active.label}</button>
            </div>
          )}
        </div>
      </Card>

      {active.id === 'treatments' && (
        <Card title="Printable Summary" subtitle="Copy or print the current treatment prescription in a clean format." action={<ActionMenu label="Actions" items={[
          { label: 'Print summary', onClick: () => window.print() },
          {
            label: 'Copy prescription text',
            disabled: !rxSummary(rxDraft),
            onClick: () => {
              const copyRequest = navigator.clipboard?.writeText(rxSummary(rxDraft));
              if (!copyRequest) {
                setMessage('Clipboard access is unavailable.');
                return;
              }
              copyRequest
                .then(() => setMessage('Prescription text copied.'))
                .catch(() => setMessage('Clipboard permission was blocked.'));
            },
          },
        ]} />}>
          <div className="empty-state compact-empty" style={{ marginTop: '1rem' }}>
            <strong>{rxSummary(rxDraft) || 'No prescription rows yet.'}</strong>
            <p>Use the builder above to create a printable treatment summary.</p>
          </div>
        </Card>
      )}

      {addOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setAddOpen(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`Add ${active.label}`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Add {active.label}</h2>
                <p>Select a saved template or create a new one from this treatment.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setAddOpen(false)} aria-label="Close modal">x</button>
            </div>
            {active.id === 'treatments' && (
              <div className="modal-body">
                <div className="treatment-template-tools">
                  <label className="field-block">
                    <span>Use Template</span>
                    <select className="lead-input" value={selectedTreatmentTemplate} onChange={(event) => applyTreatmentTemplate(event.target.value, setDraftRow)}>
                      <option value="">{treatmentTemplates.length ? 'Select template to auto-fill...' : 'No templates saved yet'}</option>
                      {treatmentTemplates.map((template, index) => <option value={index} key={`${template.name}-${index}`}>{template.name}</option>)}
                    </select>
                  </label>
                  <label className="field-block">
                    <span>Template Name</span>
                    <input className="lead-input" value={treatmentTemplateName} onChange={(event) => setTreatmentTemplateName(event.target.value)} placeholder="e.g. Weight Loss - 30 Days" />
                  </label>
                  <div className="template-actions">
                    <button className="pill" type="button" onClick={() => saveTreatmentTemplateFromRow(draftRow)} disabled={!treatmentTemplateName.trim()}>Save Template</button>
                    {selectedTreatmentTemplate !== '' && <button className="pill danger-action" type="button" onClick={deleteSelectedTreatmentTemplate}>Delete</button>}
                  </div>
                </div>
              </div>
            )}
            <div className="modal-body detail-grid">
              {active.columns.map((column, index) => (
                <label className="field-block" key={column}>
                  <span>{displayColumn(column)}</span>
                  {isPaymentClient(column) ? (
                    <PatientSearchPicker
                      value={draftRow[index] ?? ''}
                      patients={patientSearchOptions}
                      onChange={(nextValue) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? nextValue : cell)))}
                      onSelect={(patient) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? patient.name : cell)))}
                    />
                  ) : isTreatmentClient(column) ? (
                    <>
                      <input
                        className="lead-input"
                        value={draftRow[index] ?? ''}
                        onChange={(event) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? event.target.value : cell)))}
                        placeholder={clientOptions.length ? 'Search or select patient' : 'Add a patient first'}
                        list="treatment-client-options-add"
                        autoComplete="off"
                      />
                      <datalist id="treatment-client-options-add">
                        {clientOptions.map((client) => <option value={client} key={client} />)}
                      </datalist>
                    </>
                  ) : shouldUseSelect(column) || optionsForColumn(column).length ? (
                    <select
                      className="lead-input"
                      multiple={isMedicineColumn}
                      value={isMedicineColumn ? selectedMedicines(draftRow[index]) : (draftRow[index] ?? '')}
                      onChange={(event) => {
                        const value = isMedicineColumn
                          ? Array.from(event.target.selectedOptions).map((option) => option.value).join(', ')
                          : event.target.value;
                        if (column === 'Service') handleServiceChange(index, value, setDraftRow);
                        else setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? value : cell)));
                      }}
                    >
                      {!isMedicineColumn && <option value="">{optionsForColumn(column).length ? `Select ${displayColumn(column).toLowerCase()}` : `Add ${displayColumn(column).toLowerCase()} first`}</option>}
                      {optionsForColumn(column).map((option, optionIndex) => <option value={option} key={`${option}-${optionIndex}`}>{option}</option>)}
                    </select>
                  ) : (
                    <input
                      className="lead-input"
                      value={draftRow[index] ?? ''}
                      onChange={(event) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? event.target.value : cell)))}
                      placeholder={`Enter ${displayColumn(column).toLowerCase()}`}
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setAddOpen(false)}>Cancel</button>
              <button className="pill" type="button" onClick={saveDraft}>Save <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}

      {editOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setEditOpen(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`Edit ${active.label}`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Edit {active.label}</h2>
                <p>Update the selected record, or save these values as a reusable template.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setEditOpen(false)} aria-label="Close modal">x</button>
            </div>
            {active.id === 'treatments' && (
              <div className="modal-body">
                <div className="treatment-template-tools">
                  <label className="field-block">
                    <span>Use Template</span>
                    <select className="lead-input" value={selectedTreatmentTemplate} onChange={(event) => applyTreatmentTemplate(event.target.value, setEditRow)}>
                      <option value="">{treatmentTemplates.length ? 'Select template to auto-fill...' : 'No templates saved yet'}</option>
                      {treatmentTemplates.map((template, index) => <option value={index} key={`${template.name}-${index}`}>{template.name}</option>)}
                    </select>
                  </label>
                  <label className="field-block">
                    <span>Template Name</span>
                    <input className="lead-input" value={treatmentTemplateName} onChange={(event) => setTreatmentTemplateName(event.target.value)} placeholder="e.g. Follow-up Virechan" />
                  </label>
                  <div className="template-actions">
                    <button className="pill" type="button" onClick={() => saveTreatmentTemplateFromRow(editRow)} disabled={!treatmentTemplateName.trim()}>Save Template</button>
                    {selectedTreatmentTemplate !== '' && <button className="pill danger-action" type="button" onClick={deleteSelectedTreatmentTemplate}>Delete</button>}
                  </div>
                </div>
              </div>
            )}
            {active.id === 'treatments' && (
              <div className="modal-body">
                <div className="card" style={{ marginBottom: '1rem' }}>
                  <div className="card-header">
                    <div>
                      <h2>Prescription Builder</h2>
                      <p className="subtle">Add one or more medicines for this treatment.</p>
                    </div>
                    <button className="pill" type="button" onClick={addRxRow}>Add Medicine Row <ChevronRight /></button>
                  </div>
                  <div className="stack">
                    {rxDraft.map((item, index) => (
                      <div className="card" key={`rx-${index}`} style={{ padding: '0.9rem', background: 'rgba(255,255,255,0.55)' }}>
                        <div className="card-header" style={{ marginBottom: '0.75rem' }}>
                          <div>
                            <h2>Medicine {index + 1}</h2>
                            <p className="subtle">Prescription row {index + 1}</p>
                          </div>
                          <button className="row-link danger" type="button" onClick={() => removeRxRow(index)}>Remove</button>
                        </div>
                        <div className="rx-grid">
                          <select className="lead-input" value={item.medicine} onChange={(event) => updateRxMedicine(index, event.target.value)}>
                            <option value="">Select medicine</option>
                            {medicineOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                          <input className="lead-input" value={item.dose} onChange={(event) => updateRxDraft(index, 'dose', event.target.value)} placeholder="Dose" />
                          <div className="stack" style={{ gap: '0.5rem' }}>
                            <input className="lead-input" value={item.timing} onChange={(event) => updateRxTiming(index, event.target.value)} placeholder="Timing" list={`timing-${index}`} />
                            <datalist id={`timing-${index}`}>
                              {scheduleOptions.map((option) => <option value={option} key={option} />)}
                            </datalist>
                            <div className="filter-pills">
                              {scheduleOptions.map((option) => (
                                <button type="button" key={option} className={`sheet-tab filter-pill ${item.timing === option ? 'active' : ''}`} onClick={() => updateRxTiming(index, option)}>
                                  {option}
                                </button>
                              ))}
                            </div>
                          </div>
                          <select className="lead-input" value={item.schedule} onChange={(event) => updateRxDraft(index, 'schedule', event.target.value)}>
                            {frequencyOptions.map((option) => <option value={option} key={option}>{option}</option>)}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <div className="modal-body detail-grid">
              {active.columns.map((column, index) => (
                <label className="field-block" key={column}>
                  <span>{displayColumn(column)}</span>
                  {isPaymentClient(column) ? (
                    <PatientSearchPicker
                      value={editRow[index] ?? ''}
                      patients={patientSearchOptions}
                      onChange={(nextValue) => setEditRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? nextValue : cell)))}
                      onSelect={(patient) => setEditRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? patient.name : cell)))}
                    />
                  ) : isTreatmentClient(column) ? (
                    <>
                      <input
                        className="lead-input"
                        value={editRow[index] ?? ''}
                        onChange={(event) => setEditRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? event.target.value : cell)))}
                        placeholder={clientOptions.length ? 'Search or select patient' : 'Add a patient first'}
                        list="treatment-client-options-edit"
                        autoComplete="off"
                      />
                      <datalist id="treatment-client-options-edit">
                        {clientOptions.map((client) => <option value={client} key={client} />)}
                      </datalist>
                    </>
                  ) : shouldUseSelect(column) || optionsForColumn(column).length ? (
                    <select
                      className="lead-input"
                      multiple={isMedicineColumn}
                      value={isMedicineColumn ? selectedMedicines(editRow[index]) : (editRow[index] ?? '')}
                      onChange={(event) => {
                        const value = isMedicineColumn
                          ? Array.from(event.target.selectedOptions).map((option) => option.value).join(', ')
                          : event.target.value;
                        if (column === 'Service') handleServiceChange(index, value, setEditRow);
                        else setEditRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? value : cell)));
                      }}
                    >
                      {!isMedicineColumn && <option value="">{optionsForColumn(column).length ? `Select ${displayColumn(column).toLowerCase()}` : `Add ${displayColumn(column).toLowerCase()} first`}</option>}
                      {optionsForColumn(column).map((option, optionIndex) => <option value={option} key={`${option}-${optionIndex}`}>{option}</option>)}
                    </select>
                  ) : (
                    <input
                      className="lead-input"
                      value={editRow[index] ?? ''}
                      onChange={(event) => setEditRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? event.target.value : cell)))}
                      placeholder={`Enter ${displayColumn(column).toLowerCase()}`}
                    />
                  )}
                </label>
              ))}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setEditOpen(false)}>Cancel</button>
              <button className="pill" type="button" onClick={saveEdit}>Save Changes <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}

      {importOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setImportOpen(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`Import ${active.label}`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Import {active.label}</h2>
                <p>{uploadName} - {previewRows.length} record(s) detected.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setImportOpen(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-table adaptive-table" style={{ '--table-columns': active.columns.length }}>
              <div className="table-head">
                {active.columns.map((column) => <div key={column}>{column}</div>)}
                <div />
              </div>
              {previewRows.length ? (
                previewRows.map((row, index) => (
                  <div className="data-row" key={index}>
                    {row.map((cell, cellIndex) => <div data-label={active.columns[cellIndex]} key={`${active.columns[cellIndex]}-${index}`}>{cell}</div>)}
                    <div />
                  </div>
                ))
              ) : (
                <div className="empty-state compact-empty table-empty">
                  <strong>No preview loaded.</strong>
                  <p>Select a CSV or JSON file to inspect it before importing.</p>
                </div>
              )}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setImportOpen(false)}>Cancel</button>
              <button className="pill" type="button" onClick={commitImport}>Import Now <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}

    </section>
  );
}

const operationsTabs = [
  {
    id: 'forms',
    label: 'Forms',
    singular: 'response',
    title: 'Form Responses',
    description: 'App form submissions and imported Google Form responses are shown together in one live inbox.',
    columns: ['Name', 'Form', 'Submitted', 'Phone', 'Source', 'Status'],
    rows: formResponses.map((response) => [response.name, response.form, response.submitted, response.phone, 'Google Form', response.status]),
  },
  {
    id: 'treatments',
    label: 'Treatment',
    singular: 'plan',
    description: 'Patient journeys, goals, services, medicine, dosage, timing, and therapy progress.',
    columns: ['Client', 'Service', 'Medicine', 'Dose', 'Timing', 'Goal', 'Duration', 'Status'],
    rows: treatmentPlans.map((plan) => [plan.client, plan.service, '', '', '', plan.goal, plan.duration, plan.status]),
  },
  {
    id: 'packages',
    label: 'Packages',
    singular: 'package',
    description: 'Clinic and coaching packages with session and price details.',
    columns: ['Package', 'Category', 'Duration', 'Sessions', 'Price'],
    rows: packages.map((item) => [item.name, item.category, item.duration, item.sessions, item.price]),
  },
  {
    id: 'coaching',
    label: 'Coaching',
    singular: 'student',
    description: 'Students, batches, assignments, tests, material, and certificates.',
    columns: ['Batch', 'Course', 'Trainer', 'Students', 'Status'],
    rows: coachingBatches.map((batch) => [batch.batch, batch.course, batch.trainer, batch.students, batch.status]),
  },
  {
    id: 'staff',
    label: 'Staff',
    singular: 'staff member',
    description: 'Team roles and operational permissions.',
    columns: ['Name', 'Role', 'Permissions', 'Status'],
    rows: staffRoles.map((member) => [member.name, member.role, member.permissions, member.status]),
  },
  {
    id: 'medicines',
    label: 'Medicines',
    singular: 'medicine',
    description: 'Manual medicine catalog used by treatment plans. Add medicine names here, then select them inside Treatment.',
    columns: ['Medicine', 'Category', 'Default Dose', 'Timing'],
    rows: [],
  },
  {
    id: 'inventory',
    label: 'Inventory',
    singular: 'item',
    description: 'Medicine, oils, products, course material, expiry, and stock alerts.',
    columns: ['Item', 'Category', 'Quantity', 'Expiry', 'Status'],
    rows: inventoryItems.map((item) => [item.item, item.category, item.quantity, item.expiry, item.status]),
  },
  {
    id: 'communication',
    label: 'Comms',
    singular: 'template',
    description: 'WhatsApp, SMS, and email templates with automation triggers.',
    columns: ['Template', 'Channel', 'Trigger', 'Status'],
    rows: communicationTemplates.map((template) => [template.template, template.channel, template.trigger, template.status]),
  },
  {
    id: 'portal',
    label: 'Portal',
    singular: 'portal feature',
    description: 'Patient-side booking, forms, invoices, and progress uploads.',
    columns: ['Feature', 'Owner', 'Mode', 'Status'],
    rows: portalFeatures.map((item) => [item.feature, item.owner, item.mode, item.status]),
  },
  {
    id: 'integrations',
    label: 'Apps',
    singular: 'app',
    description: 'Google Sheets, WhatsApp Business, and webhook connections.',
    columns: ['App', 'Type', 'Status', 'Last Sync'],
    rows: integrations.map((item) => [item.name, item.type, item.status, item.lastSync]),
  },
  {
    id: 'services',
    label: 'Services',
    singular: 'service',
    description: 'Service catalog used by appointments and treatment workflows.',
    columns: ['Service', 'Category', 'Duration', 'Status'],
    rows: services.map((service) => [
      service,
      service === 'Consultation' || service === 'Follow-up' ? 'General' : 'Clinic',
      service === 'Panchakarma' ? '14 days' : '30 min',
      'Active',
    ]),
  },
];

const financeTabs = [
  {
    id: 'payments',
    label: 'Payments',
    singular: 'payment',
    description: 'Invoices, collections, pending dues, partial payments, and receipts.',
    columns: ['Client', 'Invoice', 'Total Amount', 'Paid Amount', 'Pending Amount', 'Status', 'Payment Mode', 'Paid On'],
    rows: payments.map((payment) => {
      const row = normalizePaymentRecord(payment);
      return [row.client, row.invoice, row.amount, row.paidAmount, row.pendingAmount, row.status, row.paymentMode, row.paidOn];
    }),
  },
  {
    id: 'accounts',
    label: 'Accounts',
    singular: 'account entry',
    description: 'Income, expenses, payment modes, GST notes, refunds, and profit/loss review.',
    columns: ['Item', 'Type', 'Amount', 'Mode', 'Status'],
    rows: accounts.map((row) => [row.item, row.type, row.amount, row.mode, row.status]),
  },
];

const settingsTabs = [
  {
    id: 'clinic',
    label: 'Clinic',
    singular: 'setting',
    description: 'Clinic profile, shared workspace, services, invoice, tax, notifications, and payment modes.',
    columns: ['Setting', 'Area', 'Value', 'Status'],
    rows: settingsItems.map((item) => [item.setting, item.area, item.value, item.status]),
  },
  {
    id: 'users',
    label: 'Users',
    singular: 'user',
    description: 'User roles, access levels, and staff account status.',
    columns: ['Name', 'Role', 'Email', 'Status'],
    rows: users.map((user) => [user.name, user.role, user.email, user.status]),
  },
  {
    id: 'integrations',
    label: 'Integrations',
    singular: 'integration',
    description: 'External app connections and automation setup.',
    columns: ['App', 'Type', 'Status', 'Last Sync'],
    rows: integrations.map((item) => [item.name, item.type, item.status, item.lastSync]),
  },
];

export function OperationsPage() {
  return (
    <ModuleHubPage
      title="Operations"
      description="Forms, treatment plans, packages, coaching, staff, inventory, communication, portal, and apps in one compact page."
      tabs={operationsTabs}
      defaultTab="forms"
    />
  );
}

export function FinancePage() {
  return (
    <ModuleHubPage
      title="Finance"
      description="Payments and account entries grouped into one compact finance workspace."
      tabs={financeTabs}
      defaultTab="payments"
    />
  );
}

const FIELD_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'select', label: 'Dropdown' },
  { value: 'textarea', label: 'Long Text' },
  { value: 'checkbox', label: 'Yes / No' },
];

function makeUid() { return `id_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`; }
function makeBlankField() { return { id: makeUid(), type: 'text', label: '', placeholder: '', required: false, options: [] }; }

function LegacyFormsPage() {
  const [view, setView] = useState('list');
  const [forms, setForms] = useState(() => loadSavedState('ayurflow:forms:v1', []));
  const [editingId, setEditingId] = useState(null);
  const [previewId, setPreviewId] = useState(null);
  const [previewAnswers, setPreviewAnswers] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [fTitle, setFTitle] = useState('');
  const [fDesc, setFDesc] = useState('');
  const [fStatus, setFStatus] = useState('Draft');
  const [fFields, setFFields] = useState([makeBlankField()]);

  useEffect(() => {
    try { window.localStorage.setItem('ayurflow:forms:v1', JSON.stringify(forms)); } catch {}
  }, [forms]);

  const startCreate = () => {
    setEditingId(null); setFTitle(''); setFDesc(''); setFStatus('Draft');
    setFFields([makeBlankField()]); setView('builder');
  };

  const startEdit = (form) => {
    setEditingId(form.id); setFTitle(form.title); setFDesc(form.description ?? '');
    setFStatus(form.status); setFFields(form.fields.length ? form.fields : [makeBlankField()]);
    setView('builder');
  };

  const saveForm = (status) => {
    if (!fTitle.trim()) return;
    const validFields = fFields.filter((f) => f.label.trim());
    const now = new Date().toISOString().slice(0, 10);
    const entry = { title: fTitle.trim(), description: fDesc.trim(), status: status ?? fStatus, fields: validFields, updatedAt: now };
    setForms((prev) => editingId
      ? prev.map((f) => (f.id === editingId ? { ...f, ...entry } : f))
      : [{ id: makeUid(), createdAt: now, ...entry }, ...prev]);
    setView('list');
  };

  const deleteForm = (id) => {
    if (!window.confirm('Delete this form? This action cannot be undone.')) return;
    setForms((prev) => prev.filter((f) => f.id !== id));
  };

  const toggleStatus = (id) => setForms((prev) =>
    prev.map((f) => (f.id === id ? { ...f, status: f.status === 'Published' ? 'Draft' : 'Published' } : f)));

  const openPreview = (form) => { setPreviewId(form.id); setPreviewAnswers({}); setSubmitted(false); setView('preview'); };

  const updateField = (id, key, val) => setFFields((prev) => prev.map((f) => (f.id === id ? { ...f, [key]: val } : f)));
  const removeField = (id) => setFFields((prev) => prev.filter((f) => f.id !== id));
  const moveField = (id, dir) => setFFields((prev) => {
    const idx = prev.findIndex((f) => f.id === id);
    const next = [...prev];
    const to = idx + dir;
    if (to < 0 || to >= next.length) return prev;
    [next[idx], next[to]] = [next[to], next[idx]];
    return next;
  });
  const addOption = (fid) => setFFields((prev) => prev.map((f) => (f.id === fid ? { ...f, options: [...f.options, ''] } : f)));
  const updateOption = (fid, oi, val) => setFFields((prev) => prev.map((f) => (f.id === fid ? { ...f, options: f.options.map((o, i) => (i === oi ? val : o)) } : f)));
  const removeOption = (fid, oi) => setFFields((prev) => prev.map((f) => (f.id === fid ? { ...f, options: f.options.filter((_, i) => i !== oi) } : f)));

  const currentPreview = forms.find((f) => f.id === previewId);

  // ── PREVIEW ──
  if (view === 'preview' && currentPreview) {
    return (
      <section className="module-page">
        <div className="module-hero compact-hero">
          <div><h1>{currentPreview.title}</h1><p>{currentPreview.description || 'Fill in the form and submit.'}</p></div>
          <div className="module-stats">
            <div className="mini-stat"><span>Status</span><strong>{currentPreview.status}</strong></div>
            <div className="mini-stat"><span>Fields</span><strong>{currentPreview.fields.length}</strong></div>
          </div>
        </div>
        <button className="pill" type="button" style={{ marginBottom: 16 }} onClick={() => setView('list')}>← Back to Forms</button>
        <Card title="Form Preview" subtitle="This is how the form appears to a patient.">
          {submitted ? (
            <div className="empty-state">
              <strong>Form submitted!</strong>
              <p>Thank you. Your response has been recorded.</p>
              <button className="pill" type="button" style={{ marginTop: 12 }} onClick={() => { setPreviewAnswers({}); setSubmitted(false); }}>Fill Again <ChevronRight /></button>
            </div>
          ) : (
            <div style={{ maxWidth: 560 }}>
              {currentPreview.fields.map((field) => (
                <label key={field.id} style={{ display: 'block', marginBottom: 16 }}>
                  <span style={{ display: 'block', marginBottom: 4, fontWeight: 600, fontSize: '0.93rem' }}>
                    {field.label || 'Untitled field'}
                    {field.required && <span style={{ color: '#e35c3e' }}> *</span>}
                  </span>
                  {field.type === 'textarea' ? (
                    <textarea className="lead-input" rows={3} style={{ resize: 'vertical', width: '100%' }}
                      value={previewAnswers[field.id] ?? ''}
                      onChange={(e) => setPreviewAnswers((p) => ({ ...p, [field.id]: e.target.value }))}
                      placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}`} />
                  ) : field.type === 'select' ? (
                    <select className="lead-input" value={previewAnswers[field.id] ?? ''}
                      onChange={(e) => setPreviewAnswers((p) => ({ ...p, [field.id]: e.target.value }))}>
                      <option value="">Select an option</option>
                      {field.options.filter(Boolean).map((opt, i) => <option key={i} value={opt}>{opt}</option>)}
                    </select>
                  ) : field.type === 'checkbox' ? (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 400 }}>
                      <input type="checkbox" checked={!!previewAnswers[field.id]}
                        onChange={(e) => setPreviewAnswers((p) => ({ ...p, [field.id]: e.target.checked }))}
                        style={{ width: 18, height: 18 }} />
                      {field.placeholder || 'Yes'}
                    </label>
                  ) : (
                    <input className="lead-input" type={field.type === 'phone' ? 'tel' : field.type}
                      value={previewAnswers[field.id] ?? ''}
                      onChange={(e) => setPreviewAnswers((p) => ({ ...p, [field.id]: e.target.value }))}
                      placeholder={field.placeholder || `Enter ${field.label.toLowerCase()}`} />
                  )}
                </label>
              ))}
              <div className="sheet-actions" style={{ marginTop: 20 }}>
                <button className="pill" type="button" onClick={() => setView('list')}>Cancel</button>
                <button className="pill" type="button" onClick={() => setSubmitted(true)}>Submit Form <ChevronRight /></button>
              </div>
            </div>
          )}
        </Card>
      </section>
    );
  }

  // ── BUILDER ──
  if (view === 'builder') {
    return (
      <section className="module-page">
        <div className="module-hero compact-hero">
          <div><h1>{editingId ? 'Edit Form' : 'Create New Form'}</h1><p>Add fields, configure them, then save as draft or publish.</p></div>
          <div className="module-stats">
            <div className="mini-stat"><span>Fields added</span><strong>{fFields.filter((f) => f.label.trim()).length}</strong></div>
            <div className="mini-stat"><span>Status</span><strong>{fStatus}</strong></div>
          </div>
        </div>

        <Card title="Form Details">
          <div className="lead-form">
            <label className="field-block">
              <span className="subtle">Form Title *</span>
              <input className="lead-input" value={fTitle} onChange={(e) => setFTitle(e.target.value)} placeholder="e.g. Patient Intake Form, Assessment Form" />
            </label>
            <label className="field-block">
              <span className="subtle">Description (shown to patient)</span>
              <input className="lead-input" value={fDesc} onChange={(e) => setFDesc(e.target.value)} placeholder="Brief note shown above the form" />
            </label>
            <label className="field-block" style={{ maxWidth: 200 }}>
              <span className="subtle">Status</span>
              <select className="lead-input" value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
                <option>Draft</option>
                <option>Published</option>
              </select>
            </label>
          </div>
        </Card>

        <Card title="Form Fields" subtitle="Add fields in the order you want them to appear.">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {fFields.map((field, idx) => (
              <div key={field.id} style={{ background: 'rgba(31,107,74,0.04)', border: '1px solid var(--border)', borderRadius: 14, padding: '12px 14px' }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: field.type === 'select' ? 10 : 0 }}>
                  <select className="lead-input" style={{ width: 'auto', flex: '0 0 auto' }}
                    value={field.type} onChange={(e) => updateField(field.id, 'type', e.target.value)}>
                    {FIELD_TYPES.map((ft) => <option key={ft.value} value={ft.value}>{ft.label}</option>)}
                  </select>
                  <input className="lead-input" style={{ flex: 1, minWidth: 140 }}
                    value={field.label} onChange={(e) => updateField(field.id, 'label', e.target.value)}
                    placeholder="Field label (e.g. Full Name, Age, Chief Complaint)" />
                  <input className="lead-input" style={{ flex: 1, minWidth: 120 }}
                    value={field.placeholder} onChange={(e) => updateField(field.id, 'placeholder', e.target.value)}
                    placeholder="Placeholder text (optional)" />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer', fontSize: '0.86rem', whiteSpace: 'nowrap' }}>
                    <input type="checkbox" checked={field.required} onChange={(e) => updateField(field.id, 'required', e.target.checked)} />
                    Required
                  </label>
                  <button className="pill" type="button" onClick={() => moveField(field.id, -1)} disabled={idx === 0} style={{ padding: '4px 9px', minWidth: 0 }}>↑</button>
                  <button className="pill" type="button" onClick={() => moveField(field.id, 1)} disabled={idx === fFields.length - 1} style={{ padding: '4px 9px', minWidth: 0 }}>↓</button>
                  <button className="row-link danger" type="button" onClick={() => removeField(field.id)}>Remove</button>
                </div>
                {field.type === 'select' && (
                  <div style={{ paddingLeft: 10, borderLeft: '3px solid var(--gold)', marginTop: 8 }}>
                    <div className="subtle" style={{ fontSize: '0.81rem', marginBottom: 6 }}>Dropdown Options</div>
                    {field.options.map((opt, oi) => (
                      <div key={oi} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                        <input className="lead-input" style={{ flex: 1 }} value={opt}
                          onChange={(e) => updateOption(field.id, oi, e.target.value)} placeholder={`Option ${oi + 1}`} />
                        <button className="row-link danger" type="button" onClick={() => removeOption(field.id, oi)}>✕</button>
                      </div>
                    ))}
                    <button className="pill" type="button" onClick={() => addOption(field.id)}>+ Add Option</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="sheet-actions" style={{ marginTop: 14 }}>
            <button className="pill" type="button" onClick={() => setFFields((prev) => [...prev, makeBlankField()])}>Add Field <ChevronRight /></button>
          </div>
        </Card>

        <Card title="Save">
          <div className="sheet-actions">
            <button className="pill" type="button" onClick={() => setView('list')}>Cancel</button>
            <button className="pill" type="button" onClick={() => saveForm('Draft')} disabled={!fTitle.trim()}>Save as Draft <ChevronRight /></button>
            <button className="pill" type="button" onClick={() => saveForm('Published')} disabled={!fTitle.trim()}>Publish Form <ChevronRight /></button>
          </div>
          {!fTitle.trim() && <p className="subtle" style={{ marginTop: 8, fontSize: '0.85rem' }}>Please enter a form title before saving.</p>}
        </Card>
      </section>
    );
  }

  // ── LIST ──
  return (
    <section className="module-page">
      <div className="module-hero">
        <div><h1>Forms</h1><p>Create and manage clinic intake forms, assessments, and registration templates.</p></div>
        <div className="module-stats">
          <div className="mini-stat"><span>Total Forms</span><strong>{forms.length}</strong></div>
          <div className="mini-stat"><span>Published</span><strong>{forms.filter((f) => f.status === 'Published').length}</strong></div>
          <div className="mini-stat"><span>Drafts</span><strong>{forms.filter((f) => f.status === 'Draft').length}</strong></div>
        </div>
      </div>

      <Card title="All Forms" subtitle="Preview forms, edit fields, or change publishing status." action={<ActionMenu label="Actions" items={[{ label: 'Create new form', description: 'Open the form builder', onClick: startCreate }]} />}>
        {forms.length ? (
          <div className="data-table adaptive-table" style={{ '--table-columns': 4 }}>
            <div className="table-head">
              <div>Form Name</div><div>Fields</div><div>Status</div><div>Updated</div><div />
            </div>
            {forms.map((form) => (
              <div className="data-row" key={form.id}>
                <div>
                  <strong>{form.title}</strong>
                  {form.description && <div className="subtle" style={{ fontSize: '0.81rem', marginTop: 2 }}>{form.description}</div>}
                </div>
                <div>{form.fields.length} field{form.fields.length !== 1 ? 's' : ''}</div>
                <div><Tag tone={form.status === 'Published' ? 'tag-contacted' : 'tag-follow'}>{form.status}</Tag></div>
                <div>{form.updatedAt ?? form.createdAt ?? '—'}</div>
                <div>
                  <ActionMenu
                    compact
                    label={`Actions for ${form.title}`}
                    items={[
                      { label: 'Preview form', onClick: () => openPreview(form) },
                      { label: 'Edit form', onClick: () => startEdit(form) },
                      { label: form.status === 'Published' ? 'Unpublish form' : 'Publish form', onClick: () => toggleStatus(form.id) },
                      { label: 'Delete form', description: 'Permanently remove this form', danger: true, onClick: () => deleteForm(form.id) },
                    ]}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-state compact-empty table-empty">
            <strong>No forms created yet.</strong>
            <p>Use Actions, then Create new form, to build your first intake form or assessment.</p>
          </div>
        )}
      </Card>
    </section>
  );
}

export function AppointmentsPage() {
  const { branchKey, currentBranch } = useBranch();
  const appointmentServiceOptions = getSavedServiceNames(branchKey, currentBranch);
  const isMainBranch = currentBranch === 'Main Branch';
  const navigate = useNavigate();
  const [patientOptions] = useState(() => {
    const savedPatients = loadSavedArray(branchKey('ayurflow-clients:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:ayurflow-clients:rows:v3', clients) : []);
    const seen = new Set();
    return savedPatients.map((row) => {
      const name = String(savedClientName(row)).trim();
      const id = String(savedClientId(row)).trim();
      const mobile = String(savedClientMobile(row)).trim();
      const key = (id || `${name}-${mobile}`).toLowerCase();
      if (!name || seen.has(key)) return null;
      seen.add(key);
      return {
        key,
        value: name,
        label: id ? `${id} · ${name}` : name,
        description: mobile || 'Mobile not saved',
        searchText: `${id} ${name} ${mobile}`,
        autoFill: { Mobile: mobile },
      };
    }).filter(Boolean);
  });
  return (
    <GenericModulePage
      title="Appointments"
      description="Track booking slots, confirmations, and visit flow across the day."
      stats={[
        { label: 'Today', value: '0' },
        { label: 'Confirmed', value: '0' },
        { label: 'Pending', value: '0' },
      ]}
      columns={['Patient', 'Mobile', 'Date', 'Time', 'Type', 'Mode', 'Status', 'Patient type']}
      rows={[]}
      fieldOptions={{ Type: appointmentServiceOptions, Mode: ['Offline', 'Online'], 'Patient type': ['New', 'Old'] }}
      searchableFieldOptions={{ Patient: patientOptions }}
      fieldTypes={{ Mobile: 'tel', Date: 'date', Time: 'time' }}
      normalizeRows={normalizeAppointmentRows}
      sortRows={compareAppointmentsNewestFirst}
      filterPresets={[
        { label: 'Date wise', column: 'Date' },
        { label: 'Type wise', column: 'Type' },
        { label: 'Mobile wise', column: 'Mobile' },
        { label: 'Patient wise', column: 'Patient' },
        { label: 'New / Old wise', column: 'Patient type' },
      ]}
      viewPresets={[
        {
          id: 'all',
          label: 'All Appointments',
          match: () => true,
        },
        {
          id: 'today',
          label: 'Today Appointments',
          match: (row) => row[2] === new Date().toISOString().slice(0, 10),
        },
      ]}
      rowActions={(row, setSelectedRow, setActionMessage, setTableRows) => (
        <ActionMenu compact label={`Actions for ${row[0] || 'appointment'}`} items={[
          { label: 'View appointment', onClick: () => setSelectedRow(row[0]) },
          {
            label: 'Confirm appointment',
            onClick: () => {
              setTableRows((current) => current.map((item) => item === row ? item.map((cell, index) => index === 6 ? 'Confirmed' : cell) : item));
              setActionMessage(`${row[0]} appointment confirmed.`);
            },
          },
          {
            label: 'Check in patient',
            onClick: () => {
              setTableRows((current) => current.map((item) => item === row ? item.map((cell, index) => index === 6 ? 'Checked-in' : cell) : item));
              setActionMessage(`${row[0]} checked in and ready for consultation.`);
            },
          },
          { label: 'Open patient journey', onClick: () => navigate(`/journey?client=${encodeURIComponent(row[0])}`) },
          {
            label: 'Send WhatsApp reminder',
            onClick: () => {
              const phone = String(row[1] ?? '').replace(/\D/g, '');
              const text = encodeURIComponent(`Hello ${row[0]}, your appointment for ${row[4]} on ${row[2]} at ${row[3]} is scheduled.`);
              if (!phone) {
                setActionMessage('Mobile number is missing.');
                return;
              }
              setActionMessage(`Opening WhatsApp for ${row[0]}.`);
              window.open(`https://wa.me/${phone}?text=${text}`, '_blank', 'noopener,noreferrer');
            },
          },
          {
            label: 'Delete appointment',
            description: 'Permanently remove this appointment',
            danger: true,
            onClick: () => {
              const patient = row[0] || 'this patient';
              const schedule = [row[2], row[3]].filter(Boolean).join(' at ');
              if (!window.confirm(`Delete ${patient}'s appointment${schedule ? ` on ${schedule}` : ''} and its patient journey entry? This cannot be undone.`)) return;
              const journeysKey = branchKey('client-journeys:v1');
              const journeys = loadSavedObject(journeysKey, {});
              window.localStorage.setItem(journeysKey, JSON.stringify(removeAppointmentFromJourneys(journeys, row)));
              window.dispatchEvent(new Event('moms-pathshala:journey-updated'));
              setTableRows((current) => {
                const appointmentIndex = current.findIndex((candidate) => candidate === row);
                return appointmentIndex < 0 ? current : current.filter((_, index) => index !== appointmentIndex);
              });
              setSelectedRow(null);
              setActionMessage(`${patient}'s appointment deleted.`);
            },
          },
        ]} />
      )}
    />
  );
}

export function ServicesPage() {
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const fallbackTabs = loadSavedObject(
    branchKey('Operations:tabs:v3'),
    isMainBranch ? loadSavedObject('ayurflow:Operations:tabs:v3', {}) : {},
  );
  const serviceRows = getSavedServiceRows(branchKey, currentBranch, fallbackTabs.services ?? []);
  return (
    <GenericModulePage
      title="Services"
      description="Maintain the service catalog used by appointment booking, treatment plans, and future scheduling."
      stats={[
        { label: 'Saved Services', value: serviceRows.length },
        { label: 'Service Options', value: serviceRows.length },
        { label: 'Status', value: 'Editable' },
      ]}
      columns={['Service', 'Category', 'Duration', 'Status']}
      rows={serviceRows}
      rowActions={(row, setSelectedRow, setActionMessage, setTableRows) => (
        <ActionMenu compact label={`Actions for ${row[0] || 'service'}`} items={[
          { label: 'View service', onClick: () => { setSelectedRow(row[0]); setActionMessage(`${row[0]} selected in Services.`); } },
          {
            label: 'Delete service',
            description: 'Remove this service from the catalog',
            danger: true,
            onClick: () => {
              if (!window.confirm(`Delete ${row[0]} from services?`)) return;
              setTableRows((current) => current.filter((candidate) => JSON.stringify(candidate) !== JSON.stringify(row)));
              setSelectedRow(null);
              setActionMessage(`${row[0]} deleted from Services.`);
            },
          },
        ]} />
      )}
    />
  );
}

export function TreatmentPlansPage() {
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const PLANS_KEY = branchKey('Treatment Plans:rows:v2');
  const TEMPLATES_KEY = branchKey('treatment-templates:v2');
  const DIET_PLANS_KEY = branchKey('diet-plans:v1');
  const DIET_TEMPLATES_KEY = branchKey('diet-templates:v1');

  const [clientNames] = useState(() =>
    loadSavedArray(branchKey('ayurflow-clients:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:ayurflow-clients:rows:v3', clients) : []).map(savedClientName).filter(Boolean)
  );
  const serviceOptions = getSavedServiceNames(branchKey, currentBranch);
  const [plans, setPlans] = useState(() => loadSavedArray(PLANS_KEY, isMainBranch ? loadSavedArray(TREATMENT_PLANS_KEY, []) : []));
  const [templates, setTemplates] = useState(() => loadSavedArray(TEMPLATES_KEY, isMainBranch ? loadSavedArray('ayurflow:treatment-templates:v1', []) : []));
  const [dietPlans, setDietPlans] = useState(() => loadSavedArray(DIET_PLANS_KEY, []));
  const [dietTemplates, setDietTemplates] = useState(() => loadSavedArray(DIET_TEMPLATES_KEY, []));
  const medicineCatalog = useMemo(() => {
    const operations = loadSavedObject(branchKey('Operations:tabs:v3'), isMainBranch ? loadSavedObject('ayurflow:Operations:tabs:v3', {}) : {});
    return (Array.isArray(operations.medicines) ? operations.medicines : []).map((row) => Array.isArray(row)
      ? { Medicine: row[0] ?? '', 'Default Dose': row[2] ?? '', Timing: row[3] ?? '' }
      : row).filter((row) => row.Medicine);
  }, [branchKey]);
  const [activeTab, setActiveTab] = useState('plans');

  const blankPlan = { client: '', service: serviceOptions[0] ?? '', goal: '', duration: '30 days', medicine: '', dose: '', timing: '', status: 'Active' };
  const blankTemplate = { name: '', service: serviceOptions[0] ?? '', goal: '', duration: '30 days', medicine: '', dose: '', timing: '' };
  const blankDietMeals = [
    { time: '07:00', meal: 'Warm water', food: 'Lemon water / methi water', notes: 'Start hydration' },
    { time: '08:30', meal: 'Breakfast', food: 'Protein breakfast + fruit', notes: 'Avoid sugar' },
    { time: '11:00', meal: 'Mid meal', food: 'Fruit / nuts / buttermilk', notes: 'Light portion' },
    { time: '13:30', meal: 'Lunch', food: 'Roti/rice + dal + sabzi + salad', notes: 'Balanced plate' },
    { time: '17:00', meal: 'Evening', food: 'Tea without sugar + roasted snack', notes: 'No fried snacks' },
    { time: '20:00', meal: 'Dinner', food: 'Soup / khichdi / protein + vegetables', notes: 'Finish early' },
  ];
  const blankDietPlan = { client: '', service: serviceOptions.find((item) => /nutrition|diet|fat|weight|muscle/i.test(item)) ?? serviceOptions[0] ?? '', goal: 'Fat loss', duration: '30 days', planDate: todayIsoDate(), weekLabel: '', calories: '', water: '2.5-3 L', instructions: 'Sleep 7 hours, walk daily, avoid sugar and fried food.', meals: blankDietMeals };

  const [planModal, setPlanModal] = useState(false);
  const [planForm, setPlanForm] = useState(blankPlan);
  const [editingPlanIndex, setEditingPlanIndex] = useState(null);

  const [templateModal, setTemplateModal] = useState(false);
  const [templateForm, setTemplateForm] = useState(blankTemplate);
  const [templateMedicineRows, setTemplateMedicineRows] = useState([{ medicine: '', dose: '', timing: '' }]);
  const [templateMedicineError, setTemplateMedicineError] = useState('');
  const [editingTemplateIndex, setEditingTemplateIndex] = useState(null);
  const [dietModal, setDietModal] = useState(false);
  const { editor: dietEditor, open: openDietDraft, update: setDietForm } = useDietDraft();
  const dietForm = dietEditor?.form;
  const [dietTemplateName, setDietTemplateName] = useState('');
  const [editingDietIndex, setEditingDietIndex] = useState(null);
  const [selectedDietPreset, setSelectedDietPreset] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const [dietPdfMessage, setDietPdfMessage] = useState('');
  const [dietWhatsAppUrl, setDietWhatsAppUrl] = useState('');
  const hasMountedDietTemplates = useRef(false);
  const [history, setHistory] = useState([]);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);

  useEffect(() => {
    if (planModal || templateModal || saving) return;
    const refresh = () => {
      setPlans(loadSavedArray(PLANS_KEY, isMainBranch ? loadSavedArray(TREATMENT_PLANS_KEY, []) : []));
      setTemplates(loadSavedArray(TEMPLATES_KEY, isMainBranch ? loadSavedArray('ayurflow:treatment-templates:v1', []) : []));
    };
    refresh();
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [PLANS_KEY, TEMPLATES_KEY, planModal, templateModal, saving, isMainBranch]);

  useEffect(() => {
    if (activeTab !== 'history') return;
    let cancelled = false;
    setLoadingHistory(true);
    setHistory([]);
    Promise.all([PLANS_KEY, TEMPLATES_KEY].map(async key =>
      (await treatmentHistory(key)).map(item => ({ ...item, key }))
    )).then(groups => {
      if (!cancelled) setHistory(groups.flat().sort((a, b) => b.id - a.id));
    }).catch(() => {
      if (!cancelled) setSaveError('History unavailable. Check your connection and reopen this tab.');
    }).finally(() => { if (!cancelled) setLoadingHistory(false); });
    return () => { cancelled = true; };
  }, [activeTab, PLANS_KEY, TEMPLATES_KEY]);

  const persist = async (key, next, notice) => {
    if (saving) return false;
    setSaving(true);
    setSaveError('');
    setSaveNotice('');
    try {
      await commitTreatment(key, key === PLANS_KEY ? plans : templates, next);
      setSaveNotice(notice);
      return true;
    } catch (error) {
      setSaveError(error.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const restore = async ({ key, entry }) => {
    const isPlan = key === PLANS_KEY;
    const current = isPlan ? plans : templates;
    const duplicate = current.some(item => isPlan
      ? JSON.stringify(item.slice(0, 8)) === JSON.stringify(entry.slice(0, 8))
      : item.name.trim().toLowerCase() === entry.name.trim().toLowerCase());
    if (duplicate) {
      setSaveNotice('');
      setSaveError(isPlan ? 'This plan is already present.' : 'Rename the existing template first to keep both versions.');
      return;
    }
    if (!window.confirm('Restore as a separate record? Current records will be kept.')) return;
    const recovered = isPlan && entry[8]?.treatmentVisit ? entry.slice(0, 8) : entry;
    if (await persist(key, [recovered, ...current], 'Restored successfully.')) setActiveTab(isPlan ? 'plans' : 'templates');
  };

  useEffect(() => {
    if (!hasMountedDietTemplates.current) {
      hasMountedDietTemplates.current = true;
      return;
    }
    try { window.localStorage.setItem(DIET_TEMPLATES_KEY, JSON.stringify(dietTemplates)); } catch {}
  }, [dietTemplates, DIET_TEMPLATES_KEY]);

  const applyTemplate = (template) => {
    setPlanForm((f) => ({ ...f, service: template.service, goal: template.goal, duration: template.duration, medicine: template.medicine, dose: template.dose, timing: template.timing }));
  };

  const savePlan = async () => {
    if (!planForm.client.trim()) return setSaveError('Enter a patient name.');
    const row = [planForm.client, planForm.service, planForm.goal, planForm.duration, planForm.medicine, planForm.dose, planForm.timing, planForm.status];
    if (editingPlanIndex === null && plans.some(item => JSON.stringify(item) === JSON.stringify(row))
      && !window.confirm('An identical plan already exists. Save another copy?')) return;
    const next = editingPlanIndex === null ? [row, ...plans] : plans.map((r, i) => i === editingPlanIndex ? [...row, ...r.slice(8)] : r);
    if (!await persist(PLANS_KEY, next, 'Treatment plan saved.')) return;
    setPlanModal(false);
    setEditingPlanIndex(null);
    setPlanForm(blankPlan);
  };

  const openEditPlan = (row, index) => {
    setPlanForm({ client: row[0] ?? '', service: row[1] ?? '', goal: row[2] ?? '', duration: row[3] ?? '', medicine: row[4] ?? '', dose: row[5] ?? '', timing: row[6] ?? '', status: row[7] ?? row[4] ?? 'Active' });
    setEditingPlanIndex(index);
    setSaveNotice(''); setSaveError(''); setPlanModal(true);
  };

  const saveTemplate = async () => {
    if (!templateForm.name.trim()) return;
    const selectedRows = templateMedicineRows.filter((row) => row.medicine.trim());
    const invalid = selectedRows.find((row) => !medicineCatalog.some((item) => item.Medicine.toLowerCase() === row.medicine.toLowerCase()));
    if (!selectedRows.length) {
      setTemplateMedicineError('Select at least one medicine from the Medicines page.');
      return;
    }
    if (invalid) {
      setTemplateMedicineError(`${invalid.medicine} is not in the Medicines master.`);
      return;
    }
    const template = { ...templateForm, medicines: selectedRows };
    const next = editingTemplateIndex === null ? [template, ...templates] : templates.map((t, i) => i === editingTemplateIndex ? template : t);
    if (!await persist(TEMPLATES_KEY, next, 'Template saved.')) return;
    setTemplateModal(false);
    setEditingTemplateIndex(null);
    setTemplateForm(blankTemplate);
    setTemplateMedicineRows([{ medicine: '', dose: '', timing: '' }]);
    setTemplateMedicineError('');
  };

  const syncTemplateMedicines = (rows) => {
    setTemplateMedicineRows(rows);
    setTemplateForm((current) => ({ ...current, medicine: rows.map((row) => row.medicine).filter(Boolean).join(', '), dose: rows.map((row) => row.dose).filter(Boolean).join(', '), timing: rows.map((row) => row.timing).filter(Boolean).join(', ') }));
  };

  const selectTemplateMedicine = (index, medicineName) => {
    setTemplateMedicineError('');
    const entry = medicineCatalog.find((item) => item.Medicine.toLowerCase() === medicineName.toLowerCase());
    syncTemplateMedicines(templateMedicineRows.map((row, rowIndex) => rowIndex === index ? { medicine: entry?.Medicine ?? medicineName, dose: entry?.['Default Dose'] ?? row.dose, timing: entry?.Timing ?? row.timing } : row));
  };

  const updateTemplateMedicine = (index, field, value) => syncTemplateMedicines(templateMedicineRows.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
  const removeTemplateMedicine = (index) => {
    const rows = templateMedicineRows.filter((_, rowIndex) => rowIndex !== index);
    syncTemplateMedicines(rows.length ? rows : [{ medicine: '', dose: '', timing: '' }]);
  };

  const openNewPlan = () => {
    setPlanForm(blankPlan);
    setEditingPlanIndex(null);
    setSaveNotice(''); setSaveError(''); setPlanModal(true);
  };

  const openNewTemplate = () => {
    setTemplateForm(blankTemplate);
    setTemplateMedicineRows([{ medicine: '', dose: '', timing: '' }]);
    setTemplateMedicineError('');
    setEditingTemplateIndex(null);
    setSaveNotice(''); setSaveError(''); setTemplateModal(true);
  };

  const deleteTemplate = (index) => {
    if (!window.confirm('Delete this treatment template?')) return;
    persist(TEMPLATES_KEY, templates.filter((_, i) => i !== index), 'Template moved to Recovery.');
  };

  const setDietMeal = (index, field, value) => {
    setDietForm((current) => ({
      ...current,
      meals: current.meals.map((meal, mealIndex) => (mealIndex === index ? { ...meal, [field]: value } : meal)),
    }));
  };

  const addDietMeal = (slot) => {
    setDietForm((current) => ({
      ...current,
      meals: sortMeals([...current.meals, { time: slot?.time || '', meal: slot?.meal || '', food: slot?.food || '', notes: slot?.notes || '' }]),
    }));
  };

  const duplicateDietMeal = (index) => {
    setDietForm((current) => {
      const target = current.meals[index];
      if (!target) return current;
      const nextMeals = [...current.meals];
      nextMeals.splice(index + 1, 0, { ...target });
      return { ...current, meals: nextMeals };
    });
  };

  const moveDietMeal = (index, direction) => {
    setDietForm((current) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.meals.length) return current;
      const nextMeals = [...current.meals];
      const temp = nextMeals[index];
      nextMeals[index] = nextMeals[nextIndex];
      nextMeals[nextIndex] = temp;
      return { ...current, meals: nextMeals };
    });
  };

  const removeDietMeal = (index) => {
    setDietForm((current) => ({ ...current, meals: current.meals.length > 1 ? current.meals.filter((_, mealIndex) => mealIndex !== index) : current.meals }));
  };

  const appendDietGuideline = (rule) => {
    setDietForm((current) => {
      const trimmed = String(current.instructions ?? '').trim();
      const nextInstructions = trimmed ? `${trimmed}\n• ${rule}` : `• ${rule}`;
      return { ...current, instructions: nextInstructions };
    });
  };

  const applyClinicalDietPreset = (preset) => {
    setSelectedDietPreset(preset.id);
    setDietForm((current) => ({
      ...current,
      goal: preset.goal,
      service: preset.service || current.service,
      calories: preset.calories,
      water: preset.water,
      duration: preset.duration || current.duration,
      weekLabel: preset.weekLabel || current.weekLabel,
      instructions: preset.instructions || current.instructions,
      meals: preset.meals.map((meal) => ({ ...meal })),
    }));
    setToastMessage(`Applied preset: ${preset.label}`);
    setTimeout(() => setToastMessage(''), 3500);
  };

  const copyDietForWhatsApp = () => {
    const mealText = sortMeals(dietForm.meals)
      .filter((m) => m.meal || m.food)
      .map((m) => `⏰ *${m.time || '--:--'} - ${m.meal}*\n🍽️ ${m.food}${m.notes ? `\n💡 _Note:_ ${m.notes}` : ''}`)
      .join('\n\n');

    const message = `🌿 *SHREE AYURVED HOSPITAL - DIET & NUTRITION PLAN*\n` +
      `👤 *Patient:* ${dietForm.client || 'Patient'}\n` +
      `🎯 *Goal:* ${dietForm.goal || 'General Health'}\n` +
      `⏱️ *Duration:* ${dietForm.duration || '30 days'}\n` +
      (dietForm.weekLabel ? `📅 *Phase:* ${dietForm.weekLabel}\n` : '') +
      (dietForm.calories ? `🔥 *Target Calories:* ${dietForm.calories}\n` : '') +
      (dietForm.water ? `💧 *Daily Hydration:* ${dietForm.water}\n` : '') +
      `\n--------------------------------\n` +
      `📋 *DAILY MEAL SCHEDULE*\n` +
      `--------------------------------\n\n` +
      (mealText || 'No meals scheduled yet.') +
      (dietForm.instructions ? `\n\n--------------------------------\n🌿 *INSTRUCTIONS & AYURVEDIC GUIDELINES*\n--------------------------------\n${dietForm.instructions}` : '') +
      `\n\n_Wish you healthy healing!_\n*Shree Ayurved Hospital*`;

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(message);
      setToastMessage('Copied WhatsApp summary to clipboard!');
      setTimeout(() => setToastMessage(''), 3000);
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank');
    }
  };

  const openNewDietPlan = () => {
    openDietDraft(dietDraftKey(currentBranch, 'plans', 'new'), blankDietPlan);
    setDietTemplateName('');
    setSelectedDietPreset('');
    setToastMessage('');
    setEditingDietIndex(null);
    setDietModal(true);
  };

  const openEditDietPlan = (plan, index) => {
    const serialized = JSON.stringify(plan);
    // Older plans have no ID. Use their contents and duplicate order so unrelated rows can move.
    let fingerprint = 0;
    for (let offset = 0; offset < serialized.length; offset += 1) {
      fingerprint = Math.imul(31, fingerprint) + serialized.charCodeAt(offset) | 0;
    }
    const duplicateIndex = dietPlans.slice(0, index).filter((item) => JSON.stringify(item) === serialized).length;
    const key = dietDraftKey(currentBranch, 'plans', 'edit', fingerprint, duplicateIndex);
    openDietDraft(key, { ...blankDietPlan, ...plan, planDate: plan.planDate ?? '', weekLabel: plan.weekLabel ?? '', meals: Array.isArray(plan.meals) && plan.meals.length ? sortMeals(plan.meals) : blankDietMeals });
    setDietTemplateName('');
    setSelectedDietPreset('');
    setToastMessage('');
    setEditingDietIndex(index);
    setDietModal(true);
  };

  const applyDietTemplate = (templateIndex) => {
    const template = dietTemplates[Number(templateIndex)];
    if (!template) return;
    setDietForm((current) => ({
      ...current,
      service: template.service ?? current.service,
      goal: template.goal ?? current.goal,
      duration: template.duration ?? current.duration,
      planDate: template.planDate ?? current.planDate,
      weekLabel: template.weekLabel ?? current.weekLabel,
      calories: template.calories ?? current.calories,
      water: template.water ?? current.water,
      instructions: template.instructions ?? current.instructions,
      meals: Array.isArray(template.meals) && template.meals.length ? template.meals : current.meals,
    }));
    setDietTemplateName(template.name ?? '');
  };

  const saveDietTemplate = () => {
    if (!dietTemplateName.trim()) return;
    const template = {
      name: dietTemplateName.trim(),
      service: dietForm.service,
      goal: dietForm.goal,
      duration: dietForm.duration,
      planDate: dietForm.planDate,
      weekLabel: dietForm.weekLabel,
      calories: dietForm.calories,
      water: dietForm.water,
      instructions: dietForm.instructions,
      meals: sortMeals(dietForm.meals).filter((meal) => [meal.time, meal.meal, meal.food, meal.notes].some((value) => String(value ?? '').trim())),
    };
    setDietTemplates((current) => {
      const existingIndex = current.findIndex((item) => String(item.name ?? '').toLowerCase() === template.name.toLowerCase());
      if (existingIndex === -1) return [template, ...current];
      return current.map((item, index) => (index === existingIndex ? template : item));
    });
  };

  const saveDietPlan = () => {
    const plan = { ...dietForm, meals: sortMeals(dietForm.meals).filter((meal) => [meal.time, meal.meal, meal.food, meal.notes].some((value) => String(value ?? '').trim())) };
    try {
      const current = loadSavedArray(DIET_PLANS_KEY, []);
      let next = [plan, ...current];
      if (editingDietIndex !== null) {
        const original = JSON.stringify(dietPlans[editingDietIndex]);
        const occurrence = dietPlans.slice(0, editingDietIndex).filter((item) => JSON.stringify(item) === original).length;
        const index = current.map((item, index) => JSON.stringify(item) === original ? index : -1).filter((index) => index >= 0)[occurrence];
        if (index === undefined) {
          setToastMessage('This plan changed in another view. Your draft is still open.');
          return;
        }
        next = current.map((item, rowIndex) => rowIndex === index ? plan : item);
      }
      window.localStorage.setItem(DIET_PLANS_KEY, JSON.stringify(next));
      setDietPlans(next);
    } catch {
      setToastMessage('The plan could not be saved. Please try again.');
      return;
    }
    clearDietDraft(dietEditor.key, dietForm);
    setDietModal(false);
    setEditingDietIndex(null);
  };

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const fileSafeName = (value) => String(value || 'diet-plan').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'diet-plan';

  const buildDietPlanPrintHtml = (plan) => {
    const mealRows = sortMeals(plan.meals).map((meal) => `<tr><td>${escapeHtml(meal.time)}</td><td>${escapeHtml(meal.meal)}</td><td>${escapeHtml(meal.food)}</td><td>${escapeHtml(meal.notes)}</td></tr>`).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(plan.client || 'Diet Plan')}</title><style>body{font-family:Arial,sans-serif;margin:32px;color:#163f33}h1{margin:0 0 8px}h2{margin:16px 0 8px}p{margin:4px 0 12px;color:#4f6f65;white-space:pre-wrap}.toolbar{display:flex;gap:10px;margin-bottom:20px}.toolbar button{border:1px solid #bcd4cc;background:#087c68;color:#fff;border-radius:8px;padding:10px 14px;font-weight:700}.summary{margin:12px 0 6px;padding:7px 0;border-top:1px solid #d6e4df;border-bottom:1px solid #d6e4df;color:#365e52;font-size:11px;line-height:1.6}.summary strong{color:#163f33}.summary span{white-space:nowrap}.summary span:not(:last-child)::after{content:'  •  ';color:#8aa59d}table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #d6e4df;padding:8px;text-align:left;vertical-align:top;white-space:pre-wrap}th{background:#eaf5f1}@page{margin:16mm}@media print{.toolbar{display:none}body{margin:0;color:#163f33}thead th{background:#eaf5f1!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body><div class="toolbar"><button onclick="window.print()">Print / Save as PDF</button></div><h1>Diet Plan</h1><p>Mom's Pathshala</p><div class="summary"><span><strong>Patient:</strong> ${escapeHtml(plan.client)}</span><span><strong>Service:</strong> ${escapeHtml(plan.service)}</span><span><strong>Goal:</strong> ${escapeHtml(plan.goal)}</span><span><strong>Duration:</strong> ${escapeHtml(plan.duration)}</span><br><span><strong>Date:</strong> ${escapeHtml(plan.planDate)}</span><span><strong>Week / Phase:</strong> ${escapeHtml(plan.weekLabel)}</span><span><strong>Calories:</strong> ${escapeHtml(plan.calories)}</span><span><strong>Water:</strong> ${escapeHtml(plan.water)}</span></div><h2>Meal Schedule</h2><table><thead><tr><th>Time</th><th>Meal</th><th>Food</th><th>Notes</th></tr></thead><tbody>${mealRows || '<tr><td colspan="4">No meals added.</td></tr>'}</tbody></table><h2>Instructions</h2><p>${escapeHtml(plan.instructions)}</p><script>window.addEventListener('load',function(){setTimeout(function(){window.print()},500)});<\/script></body></html>`;
  };

  const openDietPdf = (plan) => {
    const html = buildDietPlanPrintHtml(plan);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const win = window.open(url, '_blank');
    if (!win) {
      downloadText(`${fileSafeName(plan.client)}-diet-plan.html`, html, 'text/html;charset=utf-8');
      return;
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const createDietPlanPdfBlob = (plan) => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 14;
    const contentWidth = pageWidth - margin * 2;
    let y = 15;

    const clean = (value, fallback = '—') => String(value ?? '').trim() || fallback;
    const addPageIfNeeded = (height) => {
      if (y + height <= pageHeight - 16) return;
      doc.addPage();
      y = 15;
    };
    const drawSectionTitle = (title) => {
      addPageIfNeeded(12);
      doc.setTextColor(8, 124, 104);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(title, margin, y);
      y += 3;
      doc.setDrawColor(201, 221, 214);
      doc.line(margin, y, pageWidth - margin, y);
      y += 7;
    };
    const drawMealHeader = () => {
      const widths = [22, 35, 75, 50];
      const headers = ['Time', 'Meal', 'Food', 'Notes'];
      let x = margin;
      doc.setFillColor(234, 245, 241);
      doc.setDrawColor(198, 219, 211);
      headers.forEach((header, index) => {
        doc.rect(x, y, widths[index], 9, 'FD');
        doc.setTextColor(22, 63, 51);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.text(header, x + 2, y + 5.7);
        x += widths[index];
      });
      y += 9;
    };

    doc.setTextColor(8, 124, 104);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(22);
    doc.text('Diet Plan', margin, y);
    doc.setTextColor(87, 118, 109);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text("Mom's Pathshala | Personalized Nutrition Plan", margin, y + 6);
    doc.setDrawColor(8, 124, 104);
    doc.setLineWidth(0.8);
    doc.line(margin, y + 10, pageWidth - margin, y + 10);
    y += 17;

    const summaryLines = [
      `Patient: ${clean(plan.client)}  |  Service: ${clean(plan.service)}  |  Goal: ${clean(plan.goal)}  |  Duration: ${clean(plan.duration)}`,
      `Date: ${clean(plan.planDate)}  |  Week / Phase: ${clean(plan.weekLabel)}  |  Calories: ${clean(plan.calories)}  |  Water: ${clean(plan.water)}`,
    ];
    doc.setDrawColor(214, 228, 223);
    doc.line(margin, y, pageWidth - margin, y);
    doc.setTextColor(54, 94, 82);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(summaryLines, margin, y + 5, { lineHeightFactor: 1.45 });
    y += 14;
    doc.line(margin, y, pageWidth - margin, y);
    y += 7;

    drawSectionTitle('Meal Schedule');
    drawMealHeader();
    const meals = (plan.meals ?? []).length ? plan.meals : [{ time: '', meal: 'No meals added', food: '', notes: '' }];
    const widths = [22, 35, 75, 50];
    meals.forEach((meal) => {
      const values = [meal.time, meal.meal, meal.food, meal.notes].map((value) => clean(value, ''));
      const lines = values.map((value, index) => doc.splitTextToSize(value || '—', widths[index] - 4));
      const rowHeight = Math.max(9, Math.max(...lines.map((line) => line.length)) * 4 + 4);
      if (y + rowHeight > pageHeight - 18) {
        doc.addPage();
        y = 15;
        drawMealHeader();
      }
      let x = margin;
      doc.setDrawColor(214, 228, 223);
      values.forEach((_, index) => {
        doc.rect(x, y, widths[index], rowHeight);
        doc.setTextColor(22, 63, 51);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.text(lines[index], x + 2, y + 5);
        x += widths[index];
      });
      y += rowHeight;
    });

    y += 8;
    drawSectionTitle('Instructions');
    doc.setTextColor(54, 94, 82);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    const instructionLines = doc.splitTextToSize(clean(plan.instructions, 'No additional instructions.'), contentWidth);
    addPageIfNeeded(instructionLines.length * 5 + 8);
    doc.text(instructionLines, margin, y);

    const totalPages = doc.getNumberOfPages();
    for (let page = 1; page <= totalPages; page += 1) {
      doc.setPage(page);
      doc.setDrawColor(214, 228, 223);
      doc.line(margin, pageHeight - 11, pageWidth - margin, pageHeight - 11);
      doc.setTextColor(117, 138, 130);
      doc.setFontSize(8);
      doc.text("Generated by Mom's Pathshala", margin, pageHeight - 6);
      doc.text(`Page ${page} of ${totalPages}`, pageWidth - margin, pageHeight - 6, { align: 'right' });
    }
    const blob = doc.output('blob');
    if (blob.size < 2500) throw new Error('Generated PDF is empty.');
    return blob;
  };

  const downloadDietPlanPdf = async (plan) => {
    setDietPdfMessage(`Creating PDF for ${plan.client || 'patient'}...`);
    try {
      const blob = await createDietPlanPdfBlob(plan);
      downloadBlob(`${fileSafeName(plan.client)}-diet-plan.pdf`, blob);
      setDietPdfMessage(`PDF downloaded for ${plan.client || 'patient'}.`);
    } catch {
      setDietPdfMessage('PDF could not be created. Please try Print / save PDF.');
    }
  };

  const shareDietPlan = async (plan) => {
    setDietWhatsAppUrl('');
    setDietPdfMessage(`Preparing PDF to share for ${plan.client || 'patient'}...`);
    let blob;
    const filename = `${fileSafeName(plan.client)}-diet-plan.pdf`;
    try {
      // Generate synchronously so sharing retains the user's click activation.
      blob = createDietPlanPdfBlob(plan);
    } catch {
      setDietPdfMessage('PDF could not be created. Please try Print / save PDF.');
      return;
    }
    try {
      const file = new File([blob], filename, { type: 'application/pdf' });
      const shareData = { files: [file], title: `Diet Plan - ${plan.client}`, text: `Diet plan for ${plan.client}` };
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share(shareData);
        setDietPdfMessage(`PDF share opened for ${plan.client || 'patient'}. Select WhatsApp to send it.`);
        return;
      }
    } catch (error) {
      if (error?.name === 'AbortError') {
        setDietPdfMessage('PDF sharing cancelled.');
        return;
      }
    }
    // Also download automatically when native file sharing fails.
    downloadBlob(filename, blob);
    const text = encodeURIComponent(`Diet plan for ${plan.client || 'patient'}`);
    const url = `https://wa.me/?text=${text}`;
    setDietWhatsAppUrl(url);
    window.open(url, '_blank', 'noopener,noreferrer');
    setDietPdfMessage(`PDF downloaded: ${filename}. Attach it in WhatsApp to send. If WhatsApp did not open, use Open WhatsApp below.`);
  };

  const PLAN_COLS = ['Patient Name', 'Service', 'Goal', 'Duration', 'Medicine', 'Dose', 'Timing', 'Status'];
  const TMPL_COLS = ['Template Name', 'Service', 'Goal', 'Duration', 'Medicine', 'Dose', 'Timing'];
  const DIET_COLS = ['Patient Name', 'Service', 'Goal', 'Duration', 'Meals', 'Calories', 'Water'];

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>Treatment Plans</h1>
          <p>Track patient treatment journeys, goals, therapy schedules, and consultant notes.</p>
        </div>
        <div className="module-stats">
          <div className="mini-stat"><span>Active</span><strong>{plans.filter((r) => (r[7] ?? r[4]) === 'Active').length}</strong></div>
          <div className="mini-stat"><span>Templates</span><strong>{templates.length}</strong></div>
          <div className="mini-stat"><span>Diet</span><strong>{dietPlans.length}/{dietTemplates.length}</strong></div>
        </div>
      </div>

      <div className="sheet-tabs">
        <button className={`sheet-tab ${activeTab === 'plans' ? 'active' : ''}`} type="button" onClick={() => setActiveTab('plans')}>Treatment Plans</button>
        <button className={`sheet-tab ${activeTab === 'templates' ? 'active' : ''}`} type="button" onClick={() => setActiveTab('templates')}>Templates</button>
        <button className={`sheet-tab ${activeTab === 'diet' ? 'active' : ''}`} type="button" onClick={() => setActiveTab('diet')}>Diet Plans</button>
        <button className={`sheet-tab ${activeTab === 'history' ? 'active' : ''}`} type="button" onClick={() => { setSaveError(''); setSaveNotice(''); setActiveTab('history'); }}>Recovery</button>
      </div>

      {!planModal && !templateModal && (saveError || saveNotice || saving) &&
        <div className="action-note" role="status">{saving ? 'Saving…' : saveError || saveNotice}</div>}
      {activeTab === 'history' && (
        <Card title="Recovery" subtitle="Deleted plans, templates and previous versions. Restore adds a copy without replacing current records.">
          {loadingHistory ? <p>Loading history…</p> : !history.length && !saveError && <p>No records to recover yet.</p>}
          {history.map(item => {
            const plan = item.key === PLANS_KEY;
            const row = item.entry;
            const fields = plan ? row.slice(0, 8) : [row.name, row.service, row.goal, row.duration, row.medicine, row.dose, row.timing];
            return <div key={item.id} style={{ padding: '14px 0', borderBottom: '1px solid #ddd' }}>
              <strong>{fields[0]} · {plan ? 'Treatment plan' : 'Template'}</strong>
              <p>{fields.slice(1).filter(Boolean).join(' · ')}</p>
              <small>{new Date(item.archived_at).toLocaleString('en-IN')} </small>
              <button type="button" className="pill" disabled={saving} onClick={() => restore(item)}>Restore</button>
            </div>;
          })}
        </Card>
      )}

      {activeTab === 'plans' && (
        <Card title="Treatment Plans" subtitle="All patient treatment records." action={<div className="card-action-group"><button className="pill primary-action" type="button" onClick={openNewPlan}>+ Add Treatment Plan</button><ActionMenu label="Actions" items={[{ label: 'Add treatment plan', description: 'Create a new patient plan', onClick: openNewPlan }]} /></div>}>
            <div className="table adaptive-table" style={{ '--table-columns': PLAN_COLS.length }}>
              <div className="table-head">
                {PLAN_COLS.map((h) => <div key={h}>{h}</div>)}
                <div />
              </div>
              {plans.length ? plans.map((row, i) => (
                <div className="data-row" key={i}>
                  {[row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7] ?? row[4]].map((cell, ci) => <div key={ci}>{cell}</div>)}
                  <div>
                    <ActionMenu compact label={`Actions for ${row[0] || 'treatment plan'}`} items={[{ label: 'Edit treatment plan', onClick: () => openEditPlan(row, i) },
                      { label: 'Move to Recovery', danger: true, onClick: () => {
                        if (window.confirm(`Remove the plan for ${row[0]}? You can restore it from Recovery.`))
                          persist(PLANS_KEY, plans.filter((_, index) => index !== i), 'Plan moved to Recovery.');
                      } }]} />
                  </div>
                </div>
              )) : (
                <div className="empty-state compact-empty table-empty">
                  <strong>No treatment plans yet.</strong>
                  <p>Click Add Treatment Plan, or create a template first for quick entry.</p>
                  <button className="pill primary-action" type="button" onClick={openNewPlan}>+ Add Treatment Plan</button>
                </div>
              )}
            </div>
          </Card>
      )}

      {activeTab === 'diet' && (
        <Card title="Diet Plans" subtitle="Create time-wise meal plans for nutrition, fat loss, and muscle gain patients." action={<div className="card-action-group"><button className="pill primary-action" type="button" onClick={openNewDietPlan}>+ Add Diet Plan</button><ActionMenu label="Actions" items={[{ label: 'Add diet plan', description: 'Build a meal schedule', onClick: openNewDietPlan }]} /></div>}>
          {dietPdfMessage && <div className="action-note diet-pdf-message" role="status">{dietPdfMessage}</div>}
          {dietWhatsAppUrl && <a className="pill" href={dietWhatsAppUrl} target="_blank" rel="noopener noreferrer">Open WhatsApp</a>}
          <div className="table adaptive-table" style={{ '--table-columns': DIET_COLS.length }}>
            <div className="table-head">
              {DIET_COLS.map((h) => <div key={h}>{h}</div>)}
              <div />
            </div>
            {dietPlans.length ? dietPlans.map((plan, index) => (
              <div className="data-row" key={`${plan.client}-${index}`}>
                <div>{plan.client}</div>
                <div>{plan.service}</div>
                <div>{plan.goal}</div>
                <div>{plan.duration}</div>
                <div>{plan.meals?.length ?? 0}</div>
                <div>{plan.calories}</div>
                <div>{plan.water}</div>
                <div>
                  <ActionMenu compact label={`Actions for ${plan.client || 'diet plan'}`} items={[
                    { label: 'Edit diet plan', onClick: () => openEditDietPlan(plan, index) },
                    { label: 'Download PDF', description: 'Create and download the diet plan PDF', onClick: () => downloadDietPlanPdf(plan) },
                    { label: 'Print / save PDF', onClick: () => openDietPdf(plan) },
                    { label: 'Share PDF on WhatsApp', description: 'Share the PDF or download it and open WhatsApp', onClick: () => shareDietPlan(plan) },
                  ]} />
                </div>
              </div>
            )) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No diet plans yet.</strong>
                <p>Create a meal plan for nutrition, fat loss, or muscle gain services.</p>
                <button className="pill primary-action" type="button" onClick={openNewDietPlan}>+ Add Diet Plan</button>
              </div>
            )}
          </div>
        </Card>
      )}

      {activeTab === 'templates' && (
        <Card title="Treatment Templates" subtitle="Reusable presets that auto-fill treatment details." action={<div className="card-action-group"><button className="pill primary-action" type="button" onClick={openNewTemplate}>+ Add Template</button><ActionMenu label="Actions" items={[{ label: 'Add template', description: 'Create a reusable preset', onClick: openNewTemplate }]} /></div>}>
            <div className="table adaptive-table" style={{ '--table-columns': TMPL_COLS.length }}>
              <div className="table-head">
                {TMPL_COLS.map((h) => <div key={h}>{h}</div>)}
                <div />
              </div>
              {templates.length ? templates.map((t, i) => (
                <div className="data-row" key={i}>
                  {[t.name, t.service, t.goal, t.duration, t.medicine, t.dose, t.timing].map((cell, ci) => <div key={ci}>{cell}</div>)}
                  <div>
                    <ActionMenu compact label={`Actions for ${t.name || 'template'}`} items={[
                      { label: 'Edit template', onClick: () => { const medicines = String(t.medicine ?? '').split(',').map((item) => item.trim()).filter(Boolean); const doses = String(t.dose ?? '').split(',').map((item) => item.trim()); const timings = String(t.timing ?? '').split(',').map((item) => item.trim()); setTemplateMedicineRows(medicines.length ? medicines.map((medicine, index) => ({ medicine, dose: doses[index] ?? '', timing: timings[index] ?? '' })) : [{ medicine: '', dose: '', timing: '' }]); setTemplateForm({ ...t }); setEditingTemplateIndex(i); setSaveNotice(''); setSaveError(''); setTemplateModal(true); } },
                      { label: 'Delete template', description: 'Move to Recovery', danger: true, onClick: () => deleteTemplate(i) },
                    ]} />
                  </div>
                </div>
              )) : (
                <div className="empty-state compact-empty table-empty">
                  <strong>No templates yet.</strong>
                  <p>Create a template to quickly fill in treatment details — service, medicine, dose, timing — in one tap.</p>
                  <button className="pill primary-action" type="button" onClick={openNewTemplate}>+ Add Template</button>
                </div>
              )}
            </div>
          </Card>
      )}

      {planModal && (
        <div className="modal-backdrop" role="presentation" >
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label="Treatment Plan" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><h2>{editingPlanIndex === null ? 'Add Treatment Plan' : 'Edit Treatment Plan'}</h2><p>Select a template to auto-fill, then adjust as needed.</p></div>
              <button className="icon-btn" type="button" disabled={saving} onClick={() => setPlanModal(false)} aria-label="Close">x</button>
            </div>
            <div className="modal-body detail-grid">
              {templates.length > 0 && (
                <label className="field-block" style={{ gridColumn: '1 / -1' }}>
                  <span>Use Template</span>
                  <select className="lead-input" defaultValue="" onChange={(e) => { const t = templates[Number(e.target.value)]; if (t) applyTemplate(t); }}>
                    <option value="">Select template to auto-fill...</option>
                    {templates.map((t, i) => <option key={i} value={i}>{t.name}</option>)}
                  </select>
                </label>
              )}
              <label className="field-block">
                <span>Patient Name</span>
                <input className="lead-input" list="treatment-client-options" value={planForm.client} onChange={(e) => setPlanForm((f) => ({ ...f, client: e.target.value }))} placeholder={clientNames.length ? 'Search or select patient...' : 'Patient name'} />
                <datalist id="treatment-client-options">{clientNames.map((name) => <option key={name} value={name} />)}</datalist>
              </label>
              <label className="field-block">
                <span>Service</span>
                <select className="lead-input" value={planForm.service} onChange={(e) => setPlanForm((f) => ({ ...f, service: e.target.value }))}>
                  {serviceOptions.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="field-block">
                <span>Goal</span>
                <input className="lead-input" value={planForm.goal} onChange={(e) => setPlanForm((f) => ({ ...f, goal: e.target.value }))} placeholder="Treatment goal" />
              </label>
              <label className="field-block">
                <span>Duration</span>
                <input className="lead-input" value={planForm.duration} onChange={(e) => setPlanForm((f) => ({ ...f, duration: e.target.value }))} placeholder="30 days" />
              </label>
              <label className="field-block">
                <span>Medicine</span>
                <input className="lead-input" value={planForm.medicine} onChange={(e) => setPlanForm((f) => ({ ...f, medicine: e.target.value }))} placeholder="Medicine name" />
              </label>
              <label className="field-block">
                <span>Dose</span>
                <input className="lead-input" value={planForm.dose} onChange={(e) => setPlanForm((f) => ({ ...f, dose: e.target.value }))} placeholder="e.g. 10ml twice daily" />
              </label>
              <label className="field-block">
                <span>Timing</span>
                <input className="lead-input" value={planForm.timing} onChange={(e) => setPlanForm((f) => ({ ...f, timing: e.target.value }))} placeholder="e.g. After meals" />
              </label>
              <label className="field-block">
                <span>Status</span>
                <select className="lead-input" value={planForm.status} onChange={(e) => setPlanForm((f) => ({ ...f, status: e.target.value }))}>
                  <option>Active</option><option>Pending</option><option>Paused</option><option>Completed</option>
                </select>
              </label>
            </div>
            {saveError && <div className="action-note danger-note" role="alert">{saveError}</div>}
            <div className="modal-actions">
              <button className="pill" type="button" disabled={saving} onClick={() => setPlanModal(false)}>Cancel</button>
              <button className="pill" type="button" onClick={savePlan} disabled={saving}>{saving ? "Saving…" : "Save"} <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}

      {templateModal && (
        <div className="modal-backdrop" role="presentation" >
          <div className="modal-shell consultation-modal" role="dialog" aria-modal="true" aria-label="Treatment Template" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div><h2>{editingTemplateIndex === null ? 'Add Template' : 'Edit Template'}</h2><p>Save a reusable treatment preset.</p></div>
              <button className="icon-btn" type="button" disabled={saving} onClick={() => setTemplateModal(false)} aria-label="Close">x</button>
            </div>
            <div className="modal-body detail-grid">
              <label className="field-block" style={{ gridColumn: '1 / -1' }}>
                <span>Template Name</span>
                <input className="lead-input" value={templateForm.name} onChange={(e) => setTemplateForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Panchakarma Standard" />
              </label>
              <label className="field-block">
                <span>Service</span>
                <select className="lead-input" value={templateForm.service} onChange={(e) => setTemplateForm((f) => ({ ...f, service: e.target.value }))}>
                  {serviceOptions.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="field-block">
                <span>Goal</span>
                <input className="lead-input" value={templateForm.goal} onChange={(e) => setTemplateForm((f) => ({ ...f, goal: e.target.value }))} placeholder="Treatment goal" />
              </label>
              <label className="field-block">
                <span>Duration</span>
                <input className="lead-input" value={templateForm.duration} onChange={(e) => setTemplateForm((f) => ({ ...f, duration: e.target.value }))} placeholder="30 days" />
              </label>
              <div className="treatment-medicine-builder">
                <div className="medicine-builder-head"><div><strong>Template Medicines</strong><span>Select multiple medicines from the Medicines master.</span></div><button className="pill" type="button" onClick={() => syncTemplateMedicines([...templateMedicineRows, { medicine: '', dose: '', timing: '' }])}>Add Medicine</button></div>
                <datalist id="template-medicine-options">{medicineCatalog.map((medicine) => <option key={medicine.Medicine} value={medicine.Medicine}>{medicine['Default Dose']}</option>)}</datalist>
                {templateMedicineRows.map((row, index) => { const entry = medicineCatalog.find((medicine) => medicine.Medicine === row.medicine); const doses = Array.from(new Set([entry?.['Default Dose'], row.dose].filter(Boolean))); return <div className="treatment-medicine-row" key={index}><label className="field-block"><span>Medicine {index + 1}</span><input className="lead-input" list="template-medicine-options" value={row.medicine} onChange={(event) => selectTemplateMedicine(index, event.target.value)} placeholder={medicineCatalog.length ? 'Search medicine...' : 'Add medicines first'} /></label><label className="field-block"><span>Dose</span><select className="lead-input" value={row.dose} onChange={(event) => updateTemplateMedicine(index, 'dose', event.target.value)}><option value="">Select dose</option>{doses.map((dose) => <option key={dose}>{dose}</option>)}</select></label><label className="field-block"><span>Timing</span><input className="lead-input" value={row.timing} onChange={(event) => updateTemplateMedicine(index, 'timing', event.target.value)} placeholder="After meals" /></label><button className="icon-btn" type="button" onClick={() => removeTemplateMedicine(index)} aria-label={`Remove medicine ${index + 1}`}>x</button></div>; })}
                {!medicineCatalog.length && <button className="row-link" type="button" onClick={() => window.open('/medicines', '_self')}>Open Medicines page</button>}
                {templateMedicineError && <div className="action-note danger-note">{templateMedicineError}</div>}
              </div>
            </div>
            {saveError && <div className="action-note danger-note" role="alert">{saveError}</div>}
            <div className="modal-actions">
              <button className="pill" type="button" disabled={saving} onClick={() => setTemplateModal(false)}>Cancel</button>
              <button className="pill" type="button" onClick={saveTemplate} disabled={saving || !templateForm.name.trim()}>{saving ? "Saving…" : "Save"} <span aria-hidden="true">→</span></button>
            </div>
          </div>
        </div>
      )}

      {dietModal && (
        <div className="modal-backdrop" role="presentation">
          <div
            className="modal-shell diet-builder-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Diet Plan Builder"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="diet-builder-head">
              <div className="diet-builder-head-left">
                <div className="diet-builder-avatar">
                  {String(dietForm.client || 'D').trim().split(/\s+/).map((n) => n[0]).slice(0, 2).join('').toUpperCase() || 'DP'}
                </div>
                <div className="diet-builder-title">
                  <h2>{editingDietIndex === null ? 'Create Personalized Diet Plan' : 'Edit Diet Plan'}</h2>
                  <div className="diet-builder-patient-meta">
                    <span className="patient-name-tag">{dietForm.client || 'New Patient'}</span>
                    <span>• Date: {dietForm.planDate || new Date().toISOString().slice(0, 10)}</span>
                  </div>
                  <div className="diet-draft-status" role="status">{dietEditor.status}</div>
                </div>
              </div>
              <button className="icon-btn" type="button" onClick={() => setDietModal(false)} aria-label="Close modal">✕</button>
            </div>

            {/* Scrollable Body */}
            <div className="diet-builder-body">
              {/* Section 1: Presets & Templates */}
              <div className="diet-section-card">
                <div className="diet-section-header">
                  <div>
                    <h3>⚡ Clinical Protocols & Quick Presets</h3>
                    <p>One-tap load scientifically curated Ayurvedic nutrition frameworks for instant meal scheduling.</p>
                  </div>
                  {toastMessage && <div className="diet-toast-msg">✨ {toastMessage}</div>}
                </div>

                <div className="diet-presets-bar">
                  {CLINICAL_DIET_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`diet-preset-chip ${selectedDietPreset === preset.id ? 'active' : ''}`}
                      onClick={() => applyClinicalDietPreset(preset)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="diet-template-tools">
                  <label className="field-block">
                    <span>Use Saved Diet Template</span>
                    <select className="lead-input" defaultValue="" onChange={(e) => applyDietTemplate(e.target.value)}>
                      <option value="">{dietTemplates.length ? 'Select from saved diet templates...' : 'No saved templates yet'}</option>
                      {dietTemplates.map((t, idx) => (
                        <option key={`${t.name}-${idx}`} value={idx}>{t.name} ({t.goal || 'General'})</option>
                      ))}
                    </select>
                  </label>
                  <label className="field-block">
                    <span>Save Current Plan As Template</span>
                    <input
                      className="lead-input"
                      value={dietTemplateName}
                      onChange={(e) => setDietTemplateName(e.target.value)}
                      placeholder="e.g. 30-Day Garbh Sanskar Nutrition"
                    />
                  </label>
                  <button
                    className="pill"
                    type="button"
                    onClick={saveDietTemplate}
                    disabled={!dietTemplateName.trim()}
                  >
                    + Save Template
                  </button>
                </div>
              </div>

              {/* Section 2: Patient & Plan Overview */}
              <div className="diet-section-card">
                <div className="diet-section-header">
                  <div>
                    <h3>📋 Patient & Plan Overview</h3>
                    <p>Assign patient, clinical service, primary goal, duration, and target parameters.</p>
                  </div>
                </div>

                <div className="diet-overview-grid">
                  <label className="field-block">
                    <span>Patient Name *</span>
                    <input
                      className="lead-input"
                      list="diet-client-options"
                      value={dietForm.client}
                      onChange={(e) => setDietForm((f) => ({ ...f, client: e.target.value }))}
                      placeholder={clientNames.length ? 'Search or select patient...' : 'Patient name'}
                    />
                    <datalist id="diet-client-options">
                      {clientNames.map((name) => <option key={name} value={name} />)}
                    </datalist>
                  </label>

                  <label className="field-block">
                    <span>Service Type</span>
                    <select
                      className="lead-input"
                      value={dietForm.service}
                      onChange={(e) => setDietForm((f) => ({ ...f, service: e.target.value }))}
                    >
                      {serviceOptions.map((service) => <option key={service} value={service}>{service}</option>)}
                    </select>
                  </label>

                  <label className="field-block">
                    <span>Clinical Goal</span>
                    <input
                      className="lead-input"
                      list="diet-goal-presets-list-module"
                      value={dietForm.goal}
                      onChange={(e) => setDietForm((f) => ({ ...f, goal: e.target.value }))}
                      placeholder="e.g. Fat loss"
                    />
                    <datalist id="diet-goal-presets-list-module">
                      {DIET_GOAL_PRESETS.map((g) => <option key={g} value={g} />)}
                    </datalist>
                  </label>

                  <label className="field-block">
                    <span>Plan Duration</span>
                    <input
                      className="lead-input"
                      value={dietForm.duration}
                      onChange={(e) => setDietForm((f) => ({ ...f, duration: e.target.value }))}
                      placeholder="e.g. 30 days"
                    />
                  </label>
                </div>

                <div className="diet-targets-grid">
                  <label className="field-block">
                    <span>Start Date</span>
                    <input
                      className="lead-input"
                      type="date"
                      value={dietForm.planDate}
                      onChange={(e) => setDietForm((f) => ({ ...f, planDate: e.target.value }))}
                    />
                  </label>

                  <label className="field-block">
                    <span>Week / Phase</span>
                    <input
                      className="lead-input"
                      value={dietForm.weekLabel}
                      onChange={(e) => setDietForm((f) => ({ ...f, weekLabel: e.target.value }))}
                      placeholder="e.g. Phase 1 - Detox"
                    />
                  </label>

                  <label className="field-block">
                    <span>Daily Calories Target</span>
                    <input
                      className="lead-input"
                      value={dietForm.calories}
                      onChange={(e) => setDietForm((f) => ({ ...f, calories: e.target.value }))}
                      placeholder="e.g. 1200-1400 kcal"
                    />
                  </label>

                  <label className="field-block">
                    <span>Daily Water Intake</span>
                    <input
                      className="lead-input"
                      value={dietForm.water}
                      onChange={(e) => setDietForm((f) => ({ ...f, water: e.target.value }))}
                      placeholder="e.g. 2.5 - 3.0 Liters"
                    />
                  </label>
                </div>
              </div>

              {/* Section 3: Time-wise Meal Schedule */}
              <div className="diet-section-card">
                <div className="diet-section-header">
                  <div>
                    <h3>🍽️ Daily Meal Schedule ({dietForm.meals?.length || 0} Meals)</h3>
                    <p>Customize time-wise nutrition slots. Use quick slot buttons below or add custom meals.</p>
                  </div>
                </div>

                <div className="diet-quick-meals-bar">
                  <span>Quick Add Slot:</span>
                  {QUICK_MEAL_SLOTS.map((slot) => (
                    <button
                      key={slot.meal}
                      type="button"
                      className="diet-quick-slot-btn"
                      onClick={() => addDietMeal(slot)}
                      title={`Add ${slot.meal} at ${slot.time}`}
                    >
                      + {slot.meal} ({slot.time})
                    </button>
                  ))}
                  <button
                    type="button"
                    className="diet-quick-slot-btn custom-btn"
                    onClick={() => addDietMeal({ time: '', meal: '', food: '', notes: '' })}
                  >
                    + Custom Meal Row
                  </button>
                </div>

                <div className="diet-meal-cards-list">
                  {dietForm.meals.map((meal, index) => (
                    <div className="diet-meal-card" key={index}>
                      <div className="diet-meal-card-head">
                        <div className="diet-meal-card-head-left">
                          <span className="diet-meal-slot-badge">#{index + 1}</span>

                          <div className="diet-time-field">
                            <input
                              className="lead-input"
                              type="time"
                              value={meal.time}
                              onChange={(e) => setDietMeal(index, 'time', e.target.value)}
                              title="Meal timing"
                            />
                          </div>

                          <div className="diet-meal-name-field">
                            <input
                              className="lead-input"
                              list="common-meal-names-list-module"
                              value={meal.meal}
                              onChange={(e) => setDietMeal(index, 'meal', e.target.value)}
                              placeholder="Meal Name (e.g. Breakfast)"
                            />
                          </div>
                        </div>

                        <div className="diet-meal-card-actions">
                          <button
                            className="diet-meal-action-btn"
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveDietMeal(index, -1)}
                            title="Move meal up"
                            aria-label="Move meal up"
                          >
                            ↑
                          </button>
                          <button
                            className="diet-meal-action-btn"
                            type="button"
                            disabled={index === dietForm.meals.length - 1}
                            onClick={() => moveDietMeal(index, 1)}
                            title="Move meal down"
                            aria-label="Move meal down"
                          >
                            ↓
                          </button>
                          <button
                            className="diet-meal-action-btn"
                            type="button"
                            onClick={() => duplicateDietMeal(index)}
                            title="Duplicate meal"
                            aria-label="Duplicate meal"
                          >
                            ⎘
                          </button>
                          <button
                            className="diet-meal-action-btn danger"
                            type="button"
                            disabled={dietForm.meals.length === 1}
                            onClick={() => removeDietMeal(index)}
                            title="Remove this meal"
                            aria-label="Remove meal"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      <div className="diet-meal-card-body">
                        <div>
                          <span className="diet-meal-col-label">Food Items & Recipe / Quantity *</span>
                          <textarea
                            className="diet-textarea"
                            rows={2}
                            value={meal.food}
                            onChange={(e) => setDietMeal(index, 'food', e.target.value)}
                            placeholder="e.g. 1 bowl Moong dal chilla + green mint chutney + 1 cup warm water..."
                          />
                        </div>

                        <div>
                          <span className="diet-meal-col-label">Instructions / Notes / Precautions</span>
                          <textarea
                            className="diet-textarea"
                            rows={2}
                            value={meal.notes}
                            onChange={(e) => setDietMeal(index, 'notes', e.target.value)}
                            placeholder="e.g. Drink warm water 30 mins later; avoid cold drinks..."
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <datalist id="common-meal-names-list-module">
                  {COMMON_MEAL_NAMES.map((name) => <option key={name} value={name} />)}
                </datalist>
              </div>

              {/* Section 4: Ayurvedic Guidelines */}
              <div className="diet-section-card">
                <div className="diet-section-header">
                  <div>
                    <h3>🌿 Patient Guidelines & Ayurvedic Pathya / Apathya (Do's & Don'ts)</h3>
                    <p>Click any guideline chip below to quickly append it to patient instructions:</p>
                  </div>
                </div>

                <div className="diet-guidelines-bar">
                  {AYURVEDIC_GUIDELINES.map((rule) => (
                    <button
                      key={rule}
                      type="button"
                      className="diet-guideline-chip"
                      onClick={() => appendDietGuideline(rule)}
                      title="Click to add to instructions"
                    >
                      + {rule}
                    </button>
                  ))}
                </div>

                <label className="field-block full-field">
                  <span className="diet-meal-col-label">Complete Dietary Instructions for Patient</span>
                  <textarea
                    className="diet-instructions-area"
                    rows={4}
                    value={dietForm.instructions}
                    onChange={(e) => setDietForm((f) => ({ ...f, instructions: e.target.value }))}
                    placeholder="Additional instructions, clinical dos and don'ts, or follow-up notes..."
                  />
                </label>
              </div>
            </div>

            {/* Sticky Action Footer */}
            <div className="diet-builder-foot">
              <div className="diet-builder-foot-left">
                <button className="pill" type="button" onClick={() => openDietPdf(dietForm)}>
                  🖨️ Preview & Print PDF
                </button>
                <button className="pill" type="button" onClick={copyDietForWhatsApp}>
                  📲 Copy for WhatsApp
                </button>
              </div>

              <div className="diet-builder-foot-right">
                <button className="pill" type="button" onClick={() => setDietModal(false)}>
                  Close
                </button>
                <button
                  className="pill primary-action"
                  type="button"
                  onClick={saveDietPlan}
                  disabled={!dietForm.client.trim()}
                >
                  ✓ {editingDietIndex === null ? 'Save Diet Plan' : 'Update Diet Plan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export function MedicinesPage() {
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const catalogStorageKey = branchKey('Operations:tabs:v3');
  const medicineHeaders = ['Medicine', 'Category', 'Default Dose', 'Timing'];
  const [catalog, setCatalog] = useState(() => {
    const saved = loadSavedObject(catalogStorageKey, isMainBranch ? loadSavedObject('ayurflow:Operations:tabs:v3', {}) : {});
    return Array.isArray(saved.medicines) ? saved.medicines : [];
  });
  const [draft, setDraft] = useState({ Medicine: '', Category: '', 'Default Dose': '', Timing: '' });
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [message, setMessage] = useState('Shared medicine catalog ready.');
  const [importOpen, setImportOpen] = useState(false);
  const [importPreview, setImportPreview] = useState([]);
  const [uploadName, setUploadName] = useState('No file selected');
  const [bulkText, setBulkText] = useState('');
  const medicineImportRef = useRef(null);

  useEffect(() => {
    try {
      const saved = loadSavedObject(catalogStorageKey, isMainBranch ? loadSavedObject('ayurflow:Operations:tabs:v3', {}) : {});
      window.localStorage.setItem(catalogStorageKey, JSON.stringify({ ...saved, medicines: catalog }));
    } catch {
      setMessage('Local browser storage is full or blocked.');
    }
  }, [catalog, catalogStorageKey, isMainBranch]);

  const save = () => {
    if (!draft.Medicine.trim()) {
      setMessage('Please enter a medicine name.');
      return;
    }
    setCatalog((current) => (
      selectedIndex === null
        ? [{ ...draft }, ...current]
        : current.map((item, index) => (index === selectedIndex ? { ...draft } : item))
    ));
    setMessage(selectedIndex === null ? 'Medicine added.' : 'Medicine updated.');
    setDraft({ Medicine: '', Category: '', 'Default Dose': '', Timing: '' });
    setSelectedIndex(null);
  };

  const openEdit = (row, index) => {
    setSelectedIndex(index);
    setDraft({ Medicine: row.Medicine ?? '', Category: row.Category ?? '', 'Default Dose': row['Default Dose'] ?? '', Timing: row.Timing ?? '' });
  };

  const resetDraft = () => {
    setSelectedIndex(null);
    setDraft({ Medicine: '', Category: '', 'Default Dose': '', Timing: '' });
    setMessage('Medicine form reset.');
  };

  const remove = (index) => {
    if (!window.confirm('Delete this medicine from the shared catalog?')) return;
    setCatalog((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setMessage('Medicine removed.');
    if (selectedIndex === index) {
      setSelectedIndex(null);
      setDraft({ Medicine: '', Category: '', 'Default Dose': '', Timing: '' });
    }
  };

  const normalizeMedicine = (entry) => ({
    Medicine: entry.Medicine ?? entry.medicine ?? entry.Name ?? entry.name ?? '',
    Category: entry.Category ?? entry.category ?? '',
    'Default Dose': entry['Default Dose'] ?? entry.defaultDose ?? entry.Dose ?? entry.dose ?? '',
    Timing: entry.Timing ?? entry.timing ?? '',
  });

  const exportMedicines = () => {
    downloadText('medicines-export.csv', rowsToCsv(medicineHeaders, catalog.map((row) => medicineHeaders.map((header) => row[header] ?? ''))), 'text/csv;charset=utf-8');
    setMessage('Medicine CSV export started.');
  };

  const sampleMedicineRows = [
    ['Vitamin D3', 'Supplement', '60000 IU', 'Weekly once after meals'],
    ['Triphala Churna', 'Ayurvedic', '1 tsp', 'Night after meals'],
  ];

  const openBulkImport = () => {
    setImportOpen(true);
    setMessage('Bulk medicine add opened.');
  };

  const downloadMedicineTemplate = () => {
    downloadText('medicines-template.csv', rowsToCsv(medicineHeaders, sampleMedicineRows), 'text/csv;charset=utf-8');
    setMessage('Medicine CSV template downloaded.');
  };

  const previewMedicineRows = (parsed, sourceName) => {
    const normalized = asImportRows(parsed)
      .map((row) => (Array.isArray(row) ? normalizeMedicine(Object.fromEntries(medicineHeaders.map((header, index) => [header, row[index] ?? '']))) : normalizeMedicine(row)))
      .filter((row) => row.Medicine);
    setImportPreview(normalized);
    setImportOpen(true);
    setUploadName(sourceName);
    setMessage(`${normalized.length} medicine record(s) ready to import.`);
  };

  const handleMedicineImport = async (file) => {
    if (!file) return;
    setUploadName(file.name);
    const text = await file.text();
    let parsed = [];
    try {
      parsed = file.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCsv(text);
    } catch {
      setImportPreview([]);
      setMessage('Import failed. Please upload a valid medicine CSV or JSON file.');
      return;
    }
    previewMedicineRows(parsed, file.name);
  };

  const previewBulkText = () => {
    if (!bulkText.trim()) {
      setMessage('Paste medicine rows or upload a CSV/JSON file.');
      return;
    }
    try {
      const lines = bulkText.trim().split(/\r?\n/);
      const firstLine = String(lines[0] ?? '').toLowerCase();
      const body = firstLine.includes('medicine') && firstLine.includes('category') ? lines.slice(1).join('\n') : lines.join('\n');
      previewMedicineRows(parseCsv(`${medicineHeaders.join(',')}\n${body}`), 'pasted rows');
    } catch {
      setImportPreview([]);
      setMessage('Could not read pasted medicines. Use comma separated columns.');
    }
  };

  const commitMedicineImport = () => {
    if (!importPreview.length) {
      setMessage('No medicines found to import.');
      return;
    }
    setCatalog((current) => {
      const byName = new Map();
      [...importPreview, ...current].forEach((row) => {
        const key = String(row.Medicine ?? '').trim().toLowerCase();
        if (key && !byName.has(key)) byName.set(key, row);
      });
      return Array.from(byName.values());
    });
    setImportPreview([]);
    setBulkText('');
    setUploadName('No file selected');
    setImportOpen(false);
    setMessage(`Imported ${importPreview.length} medicine record(s).`);
  };

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>Medicines</h1>
          <p>Manage the shared medicine catalog used by Treatment. Default dose and timing are reused automatically.</p>
        </div>
        <div className="module-stats">
          <div className="mini-stat"><span>Medicines</span><strong>{catalog.length}</strong></div>
          <div className="mini-stat"><span>Scope</span><strong>Shared</strong></div>
        </div>
      </div>
      <Card
        title={selectedIndex === null ? 'Add Medicine' : 'Edit Medicine'}
        subtitle="This catalog feeds the treatment preset builder."
        action={<div className="card-action-group"><button className="pill primary-action" type="button" onClick={openBulkImport}>Bulk Add Medicines</button><button className="pill" type="button" onClick={exportMedicines}>Export</button><ActionMenu label="More" items={[{ label: 'Upload CSV/JSON', description: 'Import many medicines at once', onClick: () => medicineImportRef.current?.click() }, { label: 'Download template', description: 'Sample CSV format', onClick: downloadMedicineTemplate }, { label: 'Reset form', description: 'Clear the current medicine draft', onClick: resetDraft }]} /></div>}
      >
        <input ref={medicineImportRef} className="hidden-file-input" type="file" accept=".csv,.json" onChange={async (event) => handleMedicineImport(event.target.files?.[0])} />
        <div className="modal-body detail-grid">
          {medicineHeaders.map((field) => (
            <label className="field-block" key={field}>
              <span>{field}</span>
              <input
                className="lead-input"
                value={draft[field] ?? ''}
                onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))}
                placeholder={`Enter ${field.toLowerCase()}`}
              />
            </label>
          ))}
        </div>
        <div className="sheet-actions">
          <button className="pill" type="button" onClick={save}>Save Medicine <ChevronRight /></button>
        </div>
      </Card>
      {importOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setImportOpen(false)}>
          <div className="modal-shell" role="dialog" aria-modal="true" aria-label="Import Medicines" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Bulk Add Medicines</h2>
                <p>{importPreview.length} record(s) detected from {uploadName}. Existing medicine names will be updated instead of duplicated.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setImportOpen(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              <label className="field-block full-field">
                <span>Paste rows</span>
                <textarea
                  className="lead-input"
                  rows={5}
                  value={bulkText}
                  onChange={(event) => setBulkText(event.target.value)}
                  placeholder="Vitamin D3, Supplement, 60000 IU, Weekly once&#10;Triphala Churna, Ayurvedic, 1 tsp, Night after meals"
                />
              </label>
              <div className="sheet-actions">
                <button className="pill" type="button" onClick={previewBulkText}>Preview Pasted Rows</button>
                <button className="pill" type="button" onClick={() => medicineImportRef.current?.click()}>Upload CSV/JSON</button>
                <button className="pill" type="button" onClick={downloadMedicineTemplate}>Download Template</button>
              </div>
            </div>
            <div className="modal-table adaptive-table" style={{ '--table-columns': medicineHeaders.length }}>
              <div className="table-head">
                {medicineHeaders.map((header) => <div key={header}>{header}</div>)}
              </div>
              {importPreview.length ? importPreview.map((row, index) => (
                <div className="data-row" key={`${row.Medicine}-${index}`}>
                  {medicineHeaders.map((header) => <div key={header}>{row[header]}</div>)}
                </div>
              )) : (
                <div className="empty-state compact-empty">
                  <strong>No valid medicines found.</strong>
                  <p>Use columns: Medicine, Category, Default Dose, Timing.</p>
                </div>
              )}
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setImportOpen(false)}>Cancel</button>
              <button className="pill" type="button" onClick={commitMedicineImport}>Import Now <ChevronRight /></button>
            </div>
          </div>
        </div>
      )}
      <Card title="Medicine Catalog" subtitle="Edit or remove shared medicines used in treatment presets.">
        <div className="table adaptive-table" style={{ '--table-columns': 4 }}>
          <div className="table-head">
            <div>Medicine</div>
            <div>Category</div>
            <div>Dose</div>
            <div>Timing</div>
            <div />
          </div>
          {catalog.length ? catalog.map((row, index) => (
            <div className="data-row" key={`${row.Medicine}-${index}`}>
              <div>{row.Medicine}</div>
              <div>{row.Category}</div>
              <div>{row['Default Dose']}</div>
              <div>{row.Timing}</div>
              <div>
                <ActionMenu compact label={`Actions for ${row.Medicine || 'medicine'}`} items={[
                  { label: 'Edit medicine', onClick: () => openEdit(row, index) },
                  { label: 'Delete medicine', description: 'Remove it from treatment presets', danger: true, onClick: () => remove(index) },
                ]} />
              </div>
            </div>
          )) : (
            <div className="empty-state compact-empty">
              <strong>No medicines saved yet.</strong>
              <p>Add one here and it will be available in Treatment presets.</p>
            </div>
          )}
        </div>
      </Card>
    </section>
  );
}

export function PackagesPage() {
  return (
    <GenericModulePage
      title="Packages"
      description="Manage clinic and coaching packages with duration, sessions, price, renewal, and payment plan context."
      stats={[
        { label: 'Packages', value: packages.length },
        { label: 'Clinic', value: packages.filter((item) => item.category === 'Clinic').length },
        { label: 'Coaching', value: packages.filter((item) => item.category === 'Coaching').length },
      ]}
      columns={['Package', 'Category', 'Duration', 'Sessions', 'Price']}
      rows={packages.map((item) => [item.name, item.category, item.duration, item.sessions, item.price])}
    />
  );
}

export function CoachingPage() {
  return (
    <GenericModulePage
      title="Coaching"
      description="Handle student admissions, batches, attendance, course progress, assignments, tests, and certificates."
      stats={[
        { label: 'Active Batches', value: coachingBatches.filter((batch) => batch.status === 'Active').length },
        { label: 'Students', value: coachingBatches.reduce((total, batch) => total + batch.students, 0) },
        { label: 'Scheduled', value: coachingBatches.filter((batch) => batch.status === 'Scheduled').length },
      ]}
      columns={['Batch', 'Course', 'Trainer', 'Students', 'Status']}
      rows={coachingBatches.map((batch) => [batch.batch, batch.course, batch.trainer, batch.students, batch.status])}
    />
  );
}

export function StaffPage() {
  return (
    <GenericModulePage
      title="Staff"
      description="Manage staff roles, permissions, and who can access CRM, health records, invoices, reports, and operations."
      stats={[
        { label: 'Team Members', value: staffRoles.length },
        { label: 'Active', value: staffRoles.filter((member) => member.status === 'Active').length },
        { label: 'Pending', value: staffRoles.filter((member) => member.status === 'Pending').length },
      ]}
      columns={['Name', 'Role', 'Permissions', 'Status']}
      rows={staffRoles.map((member) => [member.name, member.role, member.permissions, member.status])}
    />
  );
}

export function AccountsPage() {
  return (
    <GenericModulePage
      title="Accounts"
      description="Track income, expenses, invoices, pending payments, refunds, and profit/loss level finance operations."
      stats={[
        { label: 'Income Rows', value: accounts.filter((row) => row.type === 'Income').length },
        { label: 'Expense Rows', value: accounts.filter((row) => row.type === 'Expense').length },
        { label: 'Pending', value: accounts.filter((row) => row.status === 'Pending').length },
      ]}
      columns={['Item', 'Type', 'Amount', 'Mode', 'Status']}
      rows={accounts.map((row) => [row.item, row.type, row.amount, row.mode, row.status])}
    />
  );
}

export function InventoryPage() {
  return (
    <GenericModulePage
      title="Inventory"
      description="Monitor medicines, oils, products, course material, supplier stock, expiry dates, and low stock alerts."
      stats={[
        { label: 'Items', value: inventoryItems.length },
        { label: 'Low Stock', value: inventoryItems.filter((item) => item.status === 'Low Stock').length },
        { label: 'Categories', value: new Set(inventoryItems.map((item) => item.category)).size },
      ]}
      columns={['Item', 'Category', 'Quantity', 'Expiry', 'Status']}
      rows={inventoryItems.map((item) => [item.item, item.category, item.quantity, item.expiry, item.status])}
    />
  );
}

export function CommunicationPage() {
  return (
    <GenericModulePage
      title="Communication"
      description="Manage WhatsApp, SMS, and email templates for leads, appointments, payments, forms, coaching, and certificates."
      stats={[
        { label: 'Templates', value: communicationTemplates.length },
        { label: 'Active', value: communicationTemplates.filter((template) => template.status === 'Active').length },
        { label: 'Drafts', value: communicationTemplates.filter((template) => template.status === 'Draft').length },
      ]}
      columns={['Template', 'Channel', 'Trigger', 'Status']}
      rows={communicationTemplates.map((template) => [template.template, template.channel, template.trigger, template.status])}
    />
  );
}

export function ClientPortalPage() {
  return (
    <GenericModulePage
      title="Patient Portal"
      description="Preview patient-side access for appointment booking, forms, payment history, invoices, diet plan, and progress uploads."
      stats={[
        { label: 'Enabled', value: portalFeatures.filter((item) => item.status === 'Enabled').length },
        { label: 'Planned', value: portalFeatures.filter((item) => item.status === 'Planned').length },
        { label: 'Modes', value: new Set(portalFeatures.map((item) => item.mode)).size },
      ]}
      columns={['Feature', 'Owner', 'Mode', 'Status']}
      rows={portalFeatures.map((item) => [item.feature, item.owner, item.mode, item.status])}
    />
  );
}

export function SettingsPage() {
  return (
    <ModuleHubPage
      title="Settings"
      description="Clinic setup, users, permissions, notifications, tax, payment modes, and integrations in one compact page."
      tabs={settingsTabs}
      defaultTab="clinic"
    />
  );
}

export function ReportsPage() {
  const { branchKey, currentBranch } = useBranch();
  const isMainBranch = currentBranch === 'Main Branch';
  const [activeReport, setActiveReport] = useState('appointments');
  const [financeSubTab, setFinanceSubTab] = useState('payments');
  const [formFilter, setFormFilter] = useState('all');
  const [, setReportRevision] = useState(0);

  useEffect(() => {
    const refresh = () => setReportRevision((current) => current + 1);
    window.addEventListener('storage', refresh);
    window.addEventListener('moms-pathshala:cloud-hydrated', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('moms-pathshala:cloud-hydrated', refresh);
    };
  }, []);

  const today = new Date().toISOString().slice(0, 10);
  const dateStr = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });

  // Read shared workspace data first and keep legacy fallbacks for existing installs.
  const opsTabs = loadSavedState(branchKey('Operations:tabs:v3'), isMainBranch ? loadSavedState('ayurflow:Operations:tabs:v3', {}) : {});
  const finTabs = loadSavedState(branchKey('Finance:tabs:v3'), isMainBranch ? loadSavedState('ayurflow:Finance:tabs:v3', {}) : {});

  const appointmentRows = normalizeAppointmentRows(loadSavedArray(branchKey('Appointments:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:Appointments:rows:v2', []) : [])).map((row) => Array.isArray(row)
    ? [row[0] ?? '', row[1] ?? '', row[2] ?? '', row[3] ?? '', row[4] ?? '', row[5] ?? 'Offline', row[6] ?? 'Pending']
    : [row.client ?? row.Client ?? row.name ?? '', row.mobile ?? row.Mobile ?? '', row.date ?? row.Date ?? '', row.time ?? row.Time ?? '', row.type ?? row.Type ?? '', row.mode ?? row.Mode ?? 'Offline', row.status ?? row.Status ?? 'Pending']);

  const savedTreatmentReportRow = (row) => Array.isArray(row)
    ? [row[0] ?? '', row[1] ?? '', row[2] ?? '', row[3] ?? '', row[7] ?? row[4] ?? '']
    : [row.client ?? row.Client ?? row.name ?? '', row.service ?? row.Service ?? '', row.goal ?? row.Goal ?? '', row.duration ?? row.Duration ?? '', row.status ?? row.Status ?? ''];
  const operationTreatmentReportRow = (row) => Array.isArray(row)
    ? [row[0] ?? '', row[1] ?? '', row[5] ?? '', row[6] ?? '', row[7] ?? '']
    : savedTreatmentReportRow(row);
  const treatmentRows = mergeUniqueRows(
    loadSavedArray(branchKey('Treatment Plans:rows:v2'), isMainBranch ? loadSavedArray('ayurflow:Treatment Plans:rows:v2', []) : []).map(savedTreatmentReportRow),
    (Array.isArray(opsTabs.treatments) ? opsTabs.treatments : []).map(operationTreatmentReportRow),
  );

  const reportForms = loadSavedForms();
  const formIdByName = new Map(reportForms.flatMap((form) => {
    const id = String(form.id ?? form.slug ?? '').trim();
    return [form.title, form.name, form.slug, form.id]
      .filter(Boolean)
      .map((value) => [String(value).trim().toLowerCase(), id]);
  }));
  const resolveFormId = (title, explicitId = '') => (
    String(explicitId ?? '').trim()
    || formIdByName.get(String(title ?? '').trim().toLowerCase())
    || '—'
  );
  const formRows = mergeUniqueRows(
    appFormResponseRows(),
    mergeUniqueRows(
      loadSavedArray(branchKey('Forms:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:Forms:rows:v2', []) : []),
      Array.isArray(opsTabs.forms) ? opsTabs.forms : [],
    ),
  ).map((row) => Array.isArray(row)
    ? [row[0] ?? '', row[1] ?? '', resolveFormId(row[1]), row[2] ?? '', row[3] ?? '', row[5] ?? row[4] ?? 'Received']
    : [
      row.name ?? row.Name ?? '',
      row.form ?? row.Form ?? row.formTitle ?? '',
      resolveFormId(row.form ?? row.Form ?? row.formTitle, row.formId ?? row['Form ID']),
      row.submitted ?? row.Submitted ?? '',
      row.phone ?? row.Phone ?? '',
      row.status ?? row.Status ?? 'Received',
    ]);
  const formFilterOptions = Array.from(new Map(formRows.map((row) => {
    const key = row[2] !== '—' ? `id:${row[2]}` : `name:${row[1]}`;
    return [key, { key, id: row[2], name: row[1] || 'Untitled form' }];
  })).values()).sort((a, b) => a.name.localeCompare(b.name));
  const filteredFormRows = formFilter === 'all'
    ? formRows
    : formRows.filter((row) => (row[2] !== '—' ? `id:${row[2]}` : `name:${row[1]}`) === formFilter);

  const patientMetricUpdates = loadSavedArray(branchKey('patient-form-updates:v1'), []);
  const weightUpdates = patientMetricUpdates.filter((item) => item?.type === 'weight' && Number(item.value) > 0);
  const metricGroups = new Map();
  patientMetricUpdates.forEach((item) => {
    if (!['weight', 'waist'].includes(item?.type) || !(Number(item.value) > 0)) return;
    const key = String(item.patientId || item.mobile || item.patientName || '').trim().toLocaleLowerCase();
    if (!key) return;
    const group = metricGroups.get(key) ?? { name: item.patientName || 'Unknown patient', weight: [], waist: [] };
    group[item.type].push(item);
    metricGroups.set(key, group);
  });
  const formatMetricDate = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Date not saved' : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const formatMetricHistory = (items, unit) => items
    .slice()
    .sort((a, b) => String(a.recordedAt ?? '').localeCompare(String(b.recordedAt ?? '')))
    .map((item) => `${formatMetricDate(item.recordedAt)}: ${Number(item.value).toLocaleString('en-IN')} ${unit}`)
    .join(' → ');
  const weightRows = Array.from(metricGroups.values()).flatMap((group) => {
    const weights = group.weight.slice().sort((a, b) => String(a.recordedAt ?? '').localeCompare(String(b.recordedAt ?? '')));
    if (!weights.length) return [];
    const first = Number(weights[0].value);
    const latest = weights[weights.length - 1];
    const current = Number(latest.value);
    const loss = first - current;
    const lossLabel = loss > 0 ? `${loss.toLocaleString('en-IN')} kg` : loss < 0 ? `${Math.abs(loss).toLocaleString('en-IN')} kg gained` : '0 kg';
    return [[
      group.name,
      `${first.toLocaleString('en-IN')} kg`,
      `${current.toLocaleString('en-IN')} kg`,
      formatMetricHistory(weights, 'kg'),
      group.waist.length ? formatMetricHistory(group.waist, 'inch') : '—',
      lossLabel,
      formatMetricDate(latest.recordedAt),
    ]];
  }).sort((a, b) => a[0].localeCompare(b[0]));
  const totalWeightLost = Array.from(metricGroups.values()).reduce((sum, group) => {
    const values = group.weight.slice().sort((a, b) => String(a.recordedAt ?? '').localeCompare(String(b.recordedAt ?? ''))).map((item) => Number(item.value));
    return values.length > 1 ? sum + Math.max(0, values[0] - values[values.length - 1]) : sum;
  }, 0);

  const inventoryReportRow = (row) => Array.isArray(row)
    ? [row[0] ?? '', row[1] ?? '', row[2] ?? '', row[3] ?? '', row[4] ?? '']
    : [row.item ?? row.Item ?? row.name ?? '', row.category ?? row.Category ?? '', row.quantity ?? row.Quantity ?? '', row.expiry ?? row.Expiry ?? '', row.status ?? row.Status ?? ''];
  const inventoryRows = mergeUniqueRows(
    loadSavedArray(branchKey('Inventory:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:Inventory:rows:v2', []) : []).map(inventoryReportRow),
    (Array.isArray(opsTabs.inventory) ? opsTabs.inventory : []).map(inventoryReportRow),
  );

  const toPaymentReportRow = (entry) => {
    const row = normalizePaymentRecord(entry);
    return [row.client, row.invoice, row.amount, row.paidAmount, row.pendingAmount, row.status, row.paymentMode, row.paidOn];
  };
  const paymentObjRows = loadSavedState(branchKey('ayurflow-payments:rows:v3'), isMainBranch ? loadSavedState('ayurflow:ayurflow-payments:rows:v2', []) : [])
    .map(toPaymentReportRow);
  const paymentRows = [...(finTabs.payments ?? []).map(toPaymentReportRow), ...paymentObjRows];

  const accountReportRow = (row) => Array.isArray(row)
    ? [row[0] ?? '', row[1] ?? '', row[2] ?? '', row[3] ?? '', row[4] ?? '']
    : [row.item ?? row.Item ?? '', row.type ?? row.Type ?? '', row.amount ?? row.Amount ?? '', row.mode ?? row.Mode ?? '', row.status ?? row.Status ?? ''];
  const accountRows = mergeUniqueRows(
    (Array.isArray(finTabs.accounts) ? finTabs.accounts : []).map(accountReportRow),
    loadSavedArray(branchKey('Accounts:rows:v3'), isMainBranch ? loadSavedArray('ayurflow:Accounts:rows:v2', []) : []).map(accountReportRow),
  );

  // Revenue helpers
  const sumAmount = (rows, colIndex) =>
    rows.reduce((s, r) => s + (parseFloat(String(r[colIndex] ?? '').replace(/[^\d.]/g, '')) || 0), 0);
  const fmtRs = (n) => `₹${n.toLocaleString('en-IN')}`;

  // Summary rows for Finance → Revenue Summary tab
  const incomeTotal = sumAmount(accountRows.filter((r) => r[1] === 'Income'), 2);
  const expenseTotal = sumAmount(accountRows.filter((r) => r[1] === 'Expense'), 2);
  const paidTotal = sumAmount(paymentRows, 3);
  const pendingTotal = sumAmount(paymentRows, 4);

  const summaryRows = [
    ['Income', `${accountRows.filter((r) => r[1] === 'Income').length} entries`, incomeTotal > 0 ? fmtRs(incomeTotal) : '—'],
    ['Expenses', `${accountRows.filter((r) => r[1] === 'Expense').length} entries`, expenseTotal > 0 ? fmtRs(expenseTotal) : '—'],
    ['Net Profit / Loss', '—', incomeTotal - expenseTotal !== 0 ? fmtRs(incomeTotal - expenseTotal) : '—'],
    ['Payments Collected', `${paymentRows.filter((r) => r[5] === 'Paid').length} invoices`, paidTotal > 0 ? fmtRs(paidTotal) : '—'],
    ['Payments Pending', `${paymentRows.filter((r) => parseMoney(r[4]) > 0).length} invoices`, pendingTotal > 0 ? fmtRs(pendingTotal) : '—'],
    ['Partial Payments', `${paymentRows.filter((r) => r[5] === 'Partial').length} invoices`, '—'],
    ['Total Appointments', `${appointmentRows.length}`, '—'],
    ['Confirmed Appointments', `${appointmentRows.filter((r) => r[6] === 'Confirmed').length}`, '—'],
    ['Active Treatment Plans', `${treatmentRows.filter((r) => r[4] === 'Active').length}`, '—'],
    ['Inventory Items', `${inventoryRows.length}`, '—'],
    ['Low Stock Alerts', `${inventoryRows.filter((r) => r[4] === 'Low Stock').length}`, '—'],
    ['Form Responses', `${formRows.length}`, '—'],
  ];

  // Report map
  const reportMap = {
    treatments: { id: 'treatments', title: 'Treatment Report', columns: ['Patient Name', 'Service', 'Goal', 'Duration', 'Status'], rows: treatmentRows },
    appointments: { id: 'appointments', title: 'Appointment Report', columns: ['Patient Name', 'Mobile', 'Date', 'Time', 'Type', 'Mode', 'Status'], rows: appointmentRows },
    finance_payments: { id: 'payments', title: 'Payments Report', columns: ['Patient Name', 'Invoice', 'Total Amount', 'Paid Amount', 'Pending Amount', 'Status', 'Payment Mode', 'Paid On'], rows: paymentRows },
    finance_accounts: { id: 'accounts', title: 'Accounts Report', columns: ['Item', 'Type', 'Amount', 'Mode', 'Status'], rows: accountRows },
    finance_summary: { id: 'revenue-summary', title: 'Revenue & Business Summary', columns: ['Category', 'Details', 'Amount'], rows: summaryRows },
    forms: { id: 'forms', title: 'Form Responses Report', columns: ['Name', 'Form', 'Form ID', 'Submitted', 'Phone', 'Status'], rows: filteredFormRows },
    weight: { id: 'weight-progress', title: 'Weight Progress Report', columns: ['Patient Name', 'Starting Weight', 'Current Weight', 'Weight History', 'Waist / Tummy History', 'Total Weight Loss', 'Latest Update'], rows: weightRows },
    inventory: { id: 'inventory', title: 'Inventory Report', columns: ['Item', 'Category', 'Quantity', 'Expiry', 'Status'], rows: inventoryRows },
  };

  const currentReportKey = activeReport === 'finance' ? `finance_${financeSubTab}` : activeReport;
  const currentReport = reportMap[currentReportKey];

  // Stats per active tab
  const stats = (() => {
    if (activeReport === 'appointments') return [
      { label: 'Total', value: appointmentRows.length },
      { label: 'Confirmed', value: appointmentRows.filter((r) => r[6] === 'Confirmed').length },
      { label: 'Pending', value: appointmentRows.filter((r) => r[6] === 'Pending').length },
      { label: 'Cancelled', value: appointmentRows.filter((r) => r[6] === 'Cancelled').length },
    ];
    if (activeReport === 'treatments') return [
      { label: 'Total Plans', value: treatmentRows.length },
      { label: 'Active', value: treatmentRows.filter((r) => r[4] === 'Active').length },
      { label: 'Completed', value: treatmentRows.filter((r) => r[4] === 'Completed').length },
      { label: 'Pending', value: treatmentRows.filter((r) => r[4] === 'Pending').length },
    ];
    if (activeReport === 'finance' && financeSubTab === 'payments') return [
      { label: 'Total', value: paymentRows.length },
      { label: 'Paid', value: paymentRows.filter((r) => r[5] === 'Paid').length },
      { label: 'Pending', value: paymentRows.filter((r) => r[5] === 'Pending').length },
      { label: 'Total Amount', value: paidTotal > 0 ? fmtRs(paidTotal) : '—' },
    ];
    if (activeReport === 'finance' && financeSubTab === 'accounts') return [
      { label: 'Total Entries', value: accountRows.length },
      { label: 'Income', value: accountRows.filter((r) => r[1] === 'Income').length },
      { label: 'Expense', value: accountRows.filter((r) => r[1] === 'Expense').length },
      { label: 'Net P/L', value: incomeTotal - expenseTotal !== 0 ? fmtRs(incomeTotal - expenseTotal) : '—' },
    ];
    if (activeReport === 'finance' && financeSubTab === 'summary') return [
      { label: 'Total Income', value: incomeTotal > 0 ? fmtRs(incomeTotal) : '—' },
      { label: 'Total Expense', value: expenseTotal > 0 ? fmtRs(expenseTotal) : '—' },
      { label: 'Net P/L', value: fmtRs(incomeTotal - expenseTotal) },
      { label: 'Invoices Paid', value: paymentRows.filter((r) => r[5] === 'Paid').length },
    ];
    if (activeReport === 'forms') return [
      { label: 'Total Responses', value: filteredFormRows.length },
      { label: 'Pending', value: filteredFormRows.filter((r) => r[5] === 'Pending').length },
      { label: 'Contacted', value: filteredFormRows.filter((r) => r[5] === 'Contacted').length },
    ];
    if (activeReport === 'weight') return [
      { label: 'Patients Tracked', value: weightRows.length },
      { label: 'Weight Entries', value: weightUpdates.length },
      { label: 'Total Weight Lost', value: `${totalWeightLost.toLocaleString('en-IN')} kg` },
      { label: 'Waist Entries', value: patientMetricUpdates.filter((item) => item?.type === 'waist').length },
    ];
    if (activeReport === 'inventory') return [
      { label: 'Total Items', value: inventoryRows.length },
      { label: 'Low Stock', value: inventoryRows.filter((r) => r[4] === 'Low Stock').length },
      { label: 'Out of Stock', value: inventoryRows.filter((r) => r[4] === 'Out of Stock').length },
      { label: 'Categories', value: new Set(inventoryRows.map((r) => r[1])).size },
    ];
    return [];
  })();

  // Export helpers
  const escH = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

  const exportExcel = () => {
    const { columns, rows, title, id } = currentReport;
    const statsHtml = stats.map((s) => `<td style="background:#f0f7f3;border:1px solid #c5ddd1;padding:6px 12px;border-radius:4px;"><strong style="color:#1f6b4a;font-size:13pt;">${escH(String(s.value))}</strong><br><span style="color:#617167;font-size:9pt;">${escH(s.label)}</span></td>`).join('');
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><style>
body{font-family:Calibri,Arial;}
h2{color:#1f6b4a;margin:0 0 4px;}
p{color:#617167;font-size:10pt;margin:0 0 12px;}
th{background:#1f6b4a;color:white;font-weight:bold;padding:8px 12px;border:1px solid #ccc;}
td{border:1px solid #ddd;padding:6px 12px;}
tr:nth-child(even) td{background:#f8f4eb;}
table{border-collapse:collapse;width:100%;}
</style></head>
<body>
<h2>${escH(title)}</h2>
<p>Generated: ${dateStr} &nbsp;|&nbsp; AyurFlow CRM – Vaidhya Wellness Clinic</p>
<table style="margin-bottom:16px;width:auto;"><tr>${statsHtml}</tr></table>
<table>
<thead><tr>${columns.map((h) => `<th>${escH(h)}</th>`).join('')}</tr></thead>
<tbody>${rows.length ? rows.map((row) => `<tr>${row.map((cell) => `<td>${escH(cell)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${columns.length}" style="text-align:center;color:#9aa89e;padding:20px;">No records found</td></tr>`}</tbody>
</table>
</body></html>`;
    const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${id}-report-${today}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPdf = () => {
    const { columns, rows, title } = currentReport;
    const statsHtml = stats.map((s) => `<div class="stat"><span>${escH(s.label)}</span><strong>${escH(String(s.value))}</strong></div>`).join('');
    const tableRows = rows.length
      ? rows.map((row) => `<tr>${row.map((cell) => `<td>${escH(cell)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${columns.length}" class="empty-cell">No records found. Add data to generate this report.</td></tr>`;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escH(title)}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:Arial,sans-serif;font-size:11pt;color:#173528;padding:30px 36px;}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1f6b4a;padding-bottom:14px;margin-bottom:16px;}
.hdr h1{font-size:20pt;color:#1f6b4a;margin-bottom:4px;}
.hdr .sub{color:#617167;font-size:10pt;}
.hdr .right{text-align:right;color:#617167;font-size:9pt;line-height:1.7;}
.stats{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;}
.stat{background:#f0f7f3;border:1px solid #c5ddd1;border-radius:8px;padding:8px 16px;min-width:90px;}
.stat span{display:block;font-size:8pt;color:#617167;margin-bottom:2px;}
.stat strong{font-size:14pt;color:#1f6b4a;font-weight:700;}
table{width:100%;border-collapse:collapse;font-size:10pt;}
thead th{background:#1f6b4a;color:white;padding:8px 10px;text-align:left;font-weight:600;}
tbody td{padding:7px 10px;border-bottom:1px solid #e8e0d0;vertical-align:top;}
tbody tr:nth-child(even) td{background:#f8f4eb;}
.empty-cell{text-align:center;color:#9aa89e;padding:28px;}
.footer{margin-top:20px;font-size:8pt;color:#9aa89e;border-top:1px solid #e8e0d0;padding-top:8px;display:flex;justify-content:space-between;}
@media print{
body{padding:16px 20px;}
thead th,tbody tr:nth-child(even) td,.stat{-webkit-print-color-adjust:exact;print-color-adjust:exact;}
}
</style></head>
<body>
<div class="hdr">
  <div><h1>${escH(title)}</h1><div class="sub">Vaidhya Wellness Clinic, Thrissur, Kerala</div></div>
  <div class="right"><strong>AyurFlow CRM</strong><br>Generated: ${dateStr}<br>Total Records: ${rows.length}</div>
</div>
<div class="stats">${statsHtml}</div>
<table>
<thead><tr>${columns.map((h) => `<th>${escH(h)}</th>`).join('')}</tr></thead>
<tbody>${tableRows}</tbody>
</table>
<div class="footer"><span>AyurFlow CRM | Vaidhya Wellness Clinic</span><span>${dateStr}</span></div>
<script>window.onload=function(){window.print()};<\/script>
</body></html>`;
    const win = window.open('', '_blank');
    if (win) { win.document.write(html); win.document.close(); }
  };

  const exportCsv = () => {
    const { columns, rows, id } = currentReport;
    const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const csv = [columns, ...rows].map((row) => row.map(esc).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${id}-report-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>Reports</h1>
          <p>Generate and export detailed reports — Treatment, Appointments, Finance, Forms, Weight Progress, and Inventory.</p>
          <p className="subtle">Shared cloud workspace</p>
        </div>
        <div className="module-stats">
          {stats.map((s) => (
            <div className="mini-stat" key={s.label}>
              <span>{s.label}</span>
              <strong>{s.value}</strong>
            </div>
          ))}
        </div>
      </div>

      <div className="sheet-tabs">
        {[
          { id: 'treatments', label: 'Treatment' },
          { id: 'appointments', label: 'Appointments' },
          { id: 'finance', label: 'Finance' },
          { id: 'forms', label: 'Forms' },
          { id: 'weight', label: 'Weight Progress' },
          { id: 'inventory', label: 'Inventory' },
        ].map((tab) => (
          <button
            key={tab.id}
            className={`sheet-tab ${activeReport === tab.id ? 'active' : ''}`}
            type="button"
            onClick={() => setActiveReport(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeReport === 'finance' && (
        <Card title="Finance Report Type" className="compact-action-card">
          <div className="sheet-tabs compact-tabs">
            {[
              { id: 'payments', label: 'Payments' },
              { id: 'accounts', label: 'Accounts' },
              { id: 'summary', label: 'Revenue Summary' },
            ].map((tab) => (
              <button
                key={tab.id}
                className={`sheet-tab ${financeSubTab === tab.id ? 'active' : ''}`}
                type="button"
                onClick={() => setFinanceSubTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </Card>
      )}

      {currentReport && (
        <Card
          title={currentReport.title}
          subtitle={`${currentReport.rows.length} record${currentReport.rows.length !== 1 ? 's' : ''} found`}
          action={<ActionMenu label="Export" items={[
            { label: 'Export Excel', description: 'Download an XLS report', onClick: exportExcel },
            { label: 'Print / save PDF', description: 'Open the print-ready report', onClick: exportPdf },
            { label: 'Export CSV', description: 'Download raw report rows', onClick: exportCsv },
          ]} />}
        >
          {activeReport === 'forms' && (
            <div className="report-form-filter" aria-label="Form response filters">
              <label className="field-block">
                <span>Filter by Form</span>
                <select className="lead-input" value={formFilter} onChange={(event) => setFormFilter(event.target.value)}>
                  <option value="all">All forms ({formRows.length} responses)</option>
                  {formFilterOptions.map((form) => {
                    const count = formRows.filter((row) => (row[2] !== '—' ? `id:${row[2]}` : `name:${row[1]}`) === form.key).length;
                    return <option value={form.key} key={form.key}>{form.name} · {form.id} ({count})</option>;
                  })}
                </select>
              </label>
              {formFilter !== 'all' && <button className="pill" type="button" onClick={() => setFormFilter('all')}>Clear filter</button>}
            </div>
          )}
          <div className="data-table adaptive-table" style={{ '--table-columns': currentReport.columns.length }}>
            <div className="table-head">
              {currentReport.columns.map((col) => <div key={col}>{col}</div>)}
              <div />
            </div>
            {currentReport.rows.length ? currentReport.rows.map((row, i) => (
              <div className="data-row" key={i}>
                {currentReport.columns.map((column, j) => <div data-label={column} key={column}>{row[j] ?? ''}</div>)}
                <div />
              </div>
            )) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No {currentReport.title.replace(' Report', '').replace(' Summary', '')} data yet.</strong>
                <p>Add records in the relevant section — they will appear here automatically for reporting and export.</p>
              </div>
            )}
          </div>
        </Card>
      )}
    </section>
  );
}

export function IntegrationsPage() {
  const [activeTab, setActiveTab] = useState(sheetTabs[0]);
  const [connectedApps, setConnectedApps] = useState(() => integrations.filter((integration) => integration.status === 'Connected').map((integration) => integration.name));
  const [syncMessage, setSyncMessage] = useState('Connect provider credentials before enabling live sync.');
  const preview = useMemo(() => syncPreviewRows, []);

  const handleIntegrationAction = async (integration) => {
    if (integration.name === 'Google Sheets') {
      setSyncMessage('Google Sheets opened. Add API credentials before enabling automatic sync.');
      window.open('https://docs.google.com/spreadsheets/', '_blank', 'noopener,noreferrer');
      return;
    }

    if (integration.name === 'Zapier / Webhooks') {
      let copied = true;
      try {
        await navigator.clipboard?.writeText('https://ayurflow.local/webhooks/crm-events');
      } catch {
        copied = false;
      }
      setConnectedApps((current) => Array.from(new Set([...current, integration.name])));
      setSyncMessage(copied ? 'Webhook URL copied and Zapier marked connected.' : 'Webhook ready. Copy permission was blocked by the browser.');
      return;
    }

    setConnectedApps((current) => Array.from(new Set([...current, integration.name])));
    setSyncMessage(`${integration.name} connected successfully.`);
  };

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>Integrations</h1>
          <p>Connect Mom's Pathshala CRM to Google Sheets or other tools so your team can keep using the apps they already rely on.</p>
        </div>
        <div className="module-stats">
          <div className="mini-stat">
            <span>Connected apps</span>
            <strong>{connectedApps.length} live</strong>
          </div>
          <div className="mini-stat">
            <span>Sync status</span>
            <strong>{syncMessage}</strong>
          </div>
          <div className="mini-stat">
            <span>Rows synced today</span>
            <strong>0</strong>
          </div>
        </div>
      </div>

      <div className="grid two-column-module-grid">
        <div className="stack">
          <Card title="Connected & Available Apps" subtitle="Pick one to connect or extend the CRM outward.">
            <div className="integration-list">
              {integrations.map((integration) => {
                const isConnected = connectedApps.includes(integration.name);
                return (
                <div className="integration-card" key={integration.name}>
                  <div>
                    <div className="integration-top">
                      <h3>{integration.name}</h3>
                      <StatusPill tone={isConnected ? 'st-ok' : 'st-warning'}>{isConnected ? 'Connected' : 'Available'}</StatusPill>
                    </div>
                    <p>{integration.description}</p>
                    <div className="integration-meta">
                      <span>{integration.type}</span>
                      <span>{integration.lastSync}</span>
                    </div>
                  </div>
                  <button className="pill" type="button" onClick={() => handleIntegrationAction(integration)} disabled={isConnected && integration.name !== 'Google Sheets'}>{isConnected && integration.name !== 'Google Sheets' ? 'Connected' : integration.primaryAction} <ChevronRight /></button>
                </div>
                );
              })}
            </div>
          </Card>

          <Card title="Google Sheets Sync">
            <div className="sheet-tabs">
              {sheetTabs.map((tab) => (
                <button
                  key={tab}
                  className={`sheet-tab ${activeTab === tab ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab)}
                  type="button"
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="sheet-panel">
              <div className="sheet-copy">
                <strong>Google Sheets setup for {activeTab.toLowerCase()}.</strong>
                <p>Every change in the CRM can be pushed into a Google Sheet after provider credentials and webhook delivery are configured.</p>
                <ActionMenu label="Sheet Actions" items={[
                  { label: 'Check setup', description: 'Review credential readiness', onClick: () => setSyncMessage(`Google credentials are required before ${activeTab} can sync automatically.`) },
                  { label: 'Open Google Sheets', description: `Open a sheet for ${activeTab}`, onClick: () => { setSyncMessage(`Google Sheets opened for ${activeTab}.`); window.open('https://docs.google.com/spreadsheets/', '_blank', 'noopener,noreferrer'); } },
                ]} />
              </div>
              <div className="sheet-form">
                <div className="mini-stat">
                  <span>Sync direction</span>
                  <strong>CRM → Google Sheets</strong>
                </div>
                <div className="mini-stat">
                  <span>Columns mapped</span>
                  <strong>12 fields</strong>
                </div>
                <div className="mini-stat">
                  <span>Update frequency</span>
                  <strong>After setup</strong>
                </div>
              </div>
            </div>
          </Card>
        </div>

        <Card title="Recent Sync Activity" subtitle="What moved between systems in the last few minutes.">
          <div className="table adaptive-table" style={{ '--table-columns': 4 }}>
            <div className="table-head">
              <div>Time</div>
              <div>Record</div>
              <div>Action</div>
              <div>Target</div>
              <div />
            </div>
            {preview.length ? (
              preview.map((row) => (
                <div className="data-row" key={row[0] + row[1]}>
                  <div>{row[0]}</div>
                  <div>{row[1]}</div>
                  <div>{row[2]}</div>
                  <div><Tag tone="tag-contacted">{row[3]}</Tag></div>
                  <div><button className="row-link" type="button" onClick={() => setSyncMessage(`Reviewed sync activity for ${row[1]}.`)}>Review</button></div>
                </div>
              ))
            ) : (
              <div className="empty-state compact-empty table-empty">
                <strong>No sync activity yet.</strong>
                <p>Connect Google Sheets or another app to start streaming live events here.</p>
              </div>
            )}
          </div>
        </Card>
      </div>
    </section>
  );
}

export function BranchesPage() {
  const navigate = useNavigate();
  const { branches, currentBranch, setCurrentBranch, addBranch, deleteBranch } = useBranch();
  const [branchName, setBranchName] = useState('');
  const [message, setMessage] = useState('Add a branch to keep its records separate.');
  const [usersList, setUsersList] = useState(getAllUsers);
  const [branchLoginModalOpen, setBranchLoginModalOpen] = useState(false);
  const [selectedBranchForLogin, setSelectedBranchForLogin] = useState('');
  const [branchLoginForm, setBranchLoginForm] = useState({
    email: '',
    password: '',
    role: 'Branch Manager',
    permissions: STAFF_PERMISSION_OPTIONS.map((p) => p.path),
    status: 'Active',
  });
  const [modalMessage, setModalMessage] = useState('');
  useEffect(() => {
    if (!getAuthSession()?.isAdmin || !branches.includes('Branch 1')) return;
    const accounts = getAllUsers();
    if (accounts.some((user) => user.branch === 'Branch 1' || String(user.email).toLowerCase() === 'janidisha357@gmail.com')) return;
    saveAuthUser({
      name: 'Branch 1 Account', email: 'janidisha357@gmail.com', branch: 'Branch 1',
      role: 'Branch Manager', isBranchAccount: true, status: 'Pending', passwordHash: '',
      permissions: STAFF_PERMISSION_OPTIONS.map((item) => item.path),
    });
    setUsersList(getAllUsers());
  }, [branches]);
  const [dataRevision, setDataRevision] = useState(0);
  useEffect(() => {
    const refresh = () => {
      setDataRevision((value) => value + 1);
      setUsersList(getAllUsers());
    };
    window.addEventListener('moms-pathshala:cloud-hydrated', refresh);
    return () => window.removeEventListener('moms-pathshala:cloud-hydrated', refresh);
  }, []);
  const branchSummary = useMemo(() => branches.map((branch) => {
    const data = loadLiveDashboardData(branch);
    return { branch, patients: data.clients.length, appointments: data.appointments.length, payments: data.payments.length, leads: data.leads.length };
  }), [branches, dataRevision]);

  const refreshUsers = () => {
    setUsersList(getAllUsers());
  };

  const createBranch = () => {
    if (!addBranch(branchName)) return setMessage('Enter a unique branch name.');
    setMessage(`${branchName.trim()} added and selected.`);
    setBranchName('');
  };

  const confirmBranchDeletion = (branch) => {
    if (!window.confirm(`Remove "${branch}" from the workspace? Its records will be retained.`)) return;
    try {
      setMessage(deleteBranch(branch)
        ? `"${branch}" was removed from the workspace.`
        : `Could not remove "${branch}". Check its assigned logins and try again.`);
    } catch {
      setMessage(`Could not save the removal of "${branch}". Please try again.`);
    }
  };

  const openBranchLoginModal = (branch) => {
    setSelectedBranchForLogin(branch);
    setModalMessage('');
    const existing = usersList.find((u) => u.branch === branch && (u.isBranchAccount || u.role === 'Branch Manager'))
      || usersList.find((u) => u.branch === branch);
    if (existing) {
      setBranchLoginForm({
        email: existing.email || '',
        password: '',
        role: existing.role || 'Branch Manager',
        permissions: Array.isArray(existing.permissions) && existing.permissions.length ? existing.permissions : STAFF_PERMISSION_OPTIONS.map((p) => p.path),
        status: existing.passwordHash ? (existing.status || 'Active') : 'Active',
      });
    } else {
      const defaultEmail = branch === 'Branch 1'
        ? 'janidisha357@gmail.com'
        : '';
      setBranchLoginForm({
        email: defaultEmail,
        password: '',
        role: 'Branch Manager',
        permissions: STAFF_PERMISSION_OPTIONS.map((p) => p.path),
        status: 'Active',
      });
    }
    setBranchLoginModalOpen(true);
  };

  const toggleBranchPermission = (path) => {
    setBranchLoginForm((current) => ({
      ...current,
      permissions: current.permissions.includes(path)
        ? current.permissions.filter((p) => p !== path)
        : [...current.permissions, path],
    }));
  };

  const selectAllPermissions = () => {
    setBranchLoginForm((current) => ({
      ...current,
      permissions: STAFF_PERMISSION_OPTIONS.map((p) => p.path),
    }));
  };

  const clearAllPermissions = () => {
    setBranchLoginForm((current) => ({
      ...current,
      permissions: [],
    }));
  };

  const saveBranchLogin = async () => {
    const email = branchLoginForm.email.trim().toLowerCase();
    const existing = usersList.find((u) => u.branch === selectedBranchForLogin && (u.isBranchAccount || u.role === 'Branch Manager'))
      || usersList.find((u) => u.branch === selectedBranchForLogin);

    if (!email) {
      setModalMessage('Enter a valid login email.');
      return;
    }
    if ((!existing || !existing.passwordHash) && branchLoginForm.password.length < 12) {
      setModalMessage('Enter a password of at least 12 characters.');
      return;
    }
    if (branchLoginForm.password && branchLoginForm.password.length < 12) {
      setModalMessage('Password must be at least 12 characters.');
      return;
    }
    if (!branchLoginForm.permissions.length) {
      setModalMessage('Select at least one permission for this branch.');
      return;
    }

    const emailConflict = usersList.find((u) => String(u.email).trim().toLowerCase() === email && u.branch !== selectedBranchForLogin);
    if (emailConflict) {
      setModalMessage(`Email is already used by staff/branch "${emailConflict.branch}".`);
      return;
    }

    const passwordHash = branchLoginForm.password ? await hashPassword(branchLoginForm.password) : existing?.passwordHash;
    const account = {
      name: `${selectedBranchForLogin} Account`,
      email,
      role: branchLoginForm.role,
      branch: selectedBranchForLogin,
      isBranchAccount: true,
      status: branchLoginForm.status,
      permissions: branchLoginForm.permissions,
      passwordHash,
    };

    saveAuthUser(account);
    refreshUsers();
    setMessage(`Login credentials and ${branchLoginForm.permissions.length} permissions saved for ${selectedBranchForLogin}.`);
    setBranchLoginModalOpen(false);
  };

  const removeBranchLogin = () => {
    const existing = usersList.find((u) => u.branch === selectedBranchForLogin && (u.isBranchAccount || u.role === 'Branch Manager'))
      || usersList.find((u) => u.branch === selectedBranchForLogin);
    if (existing) {
      if (window.confirm(`Remove dedicated login for ${selectedBranchForLogin}?`)) {
        deleteAuthUser(existing.email);
        refreshUsers();
        setMessage(`Login removed for ${selectedBranchForLogin}.`);
        setBranchLoginModalOpen(false);
      }
    }
  };

  return (
    <section className="module-page">
      <div className="module-hero">
        <div>
          <h1>Branches & Data Isolation</h1>
          <p>Configure clinic branches, assign separate login credentials, and manage module permissions per branch.</p>
        </div>
        <div className="module-stats">
          <div className="mini-stat"><span>Branches</span><strong>{branches.length}</strong></div>
          <div className="mini-stat"><span>Active Workspace</span><strong>{currentBranch}</strong></div>
          <div className="mini-stat"><span>View</span><strong>All Branches</strong></div>
        </div>
      </div>

      <Card title="Add Branch" subtitle={message}>
        <div className="sheet-actions">
          <input
            className="lead-input"
            value={branchName}
            onChange={(event) => setBranchName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') createBranch(); }}
            placeholder="Enter branch name (e.g. Surat Branch, Varachha)"
          />
          <button className="pill primary-action" type="button" onClick={createBranch}>+ Add Branch</button>
        </div>
      </Card>

      <Card title="All Branches Overview" subtitle="Main branch can review each branch's records. Open a branch to use the same pages with its data.">
        <div className="table adaptive-table branch-overview-table" style={{ '--table-columns': 5 }}>
          <div className="table-head"><div>Branch</div><div>Patients</div><div>Appointments</div><div>Payments</div><div>Leads</div><div>Open</div></div>
          {branchSummary.map((summary) => <div className="data-row" key={summary.branch}>
            <div data-label="Branch"><strong>{summary.branch}</strong></div><div data-label="Patients">{summary.patients}</div><div data-label="Appointments">{summary.appointments}</div><div data-label="Payments">{summary.payments}</div><div data-label="Leads">{summary.leads}</div>
            <div data-label="Open"><button className="row-link" type="button" onClick={() => { setCurrentBranch(summary.branch); navigate('/'); }}>View data</button></div>
          </div>)}
        </div>
      </Card>

      <Card title="Your Branches & Access Control" subtitle="Each branch has its own isolated records, login credentials, and permission settings.">
        <div className="table adaptive-table branch-management-table" style={{ '--table-columns': 3 }}>
          <div className="table-head">
            <div>Branch</div>
            <div>Status</div>
            <div>Login & Permissions</div>
            <div>Actions</div>
          </div>
          {branches.map((branch) => {
            const account = usersList.find((u) => u.branch === branch && (u.isBranchAccount || u.role === 'Branch Manager'))
              || usersList.find((u) => u.branch === branch);
            return (
              <div className="data-row" key={branch}>
                <div data-label="Branch">
                  <strong>{branch}</strong>
                  {branch === currentBranch && <span className="branch-current-tag">Current</span>}
                </div>
                <div data-label="Status">{branch === currentBranch ? <Tag tone="tag-contacted">Current</Tag> : <Tag tone="tag-follow">Available</Tag>}</div>
                <div data-label="Login & Permissions">
                  {account ? (
                    <div className="branch-account-summary">
                      <span className="branch-account-email">📧 {account.email}</span>
                      <small className="branch-account-count">
                        {!account.passwordHash ? 'Set a password to activate this login' : Array.isArray(account.permissions) ? `${account.permissions.length} module(s) permitted` : 'Full access'}
                      </small>
                    </div>
                  ) : (
                    <span className="branch-no-login">No branch login (Admin only)</span>
                  )}
                </div>
                <div className="card-action-group" data-label="Actions">
                  <button className="pill" type="button" onClick={() => setCurrentBranch(branch)}>Open</button>
                  <button className="pill primary-action" type="button" onClick={() => openBranchLoginModal(branch)}>
                    🔑 Login & Permissions
                  </button>
                  <button className="pill" type="button" disabled title="Branch names are linked to stored records and accounts. Contact an administrator to migrate them safely.">Rename</button>
                  <button
                    className="pill danger-action"
                    type="button"
                    disabled={!getAuthSession()?.isAdmin || branch === 'Main Branch' || Boolean(account)}
                    title={branch === 'Main Branch' ? 'Main Branch is required.' : account ? 'Remove or reassign all branch logins first.' : 'Remove this branch from the workspace.'}
                    onClick={() => confirmBranchDeletion(branch)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="sheet-actions">
          <button className="pill primary-action" type="button" onClick={() => navigate('/clients')}>Open Patients <ChevronRight /></button>
          <button className="pill" type="button" onClick={() => navigate('/appointments')}>Open Appointments <ChevronRight /></button>
          <button className="pill" type="button" onClick={() => navigate('/reports')}>Open Reports <ChevronRight /></button>
        </div>
      </Card>

      {branchLoginModalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setBranchLoginModalOpen(false)}>
          <div className="modal-shell branch-access-modal" role="dialog" aria-modal="true" aria-label="Branch Login and Permissions" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Branch Login & Permissions: {selectedBranchForLogin}</h2>
                <p>Set separate login credentials and choose exactly which modules this branch can access. Data will remain completely isolated from Admin and other branches.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setBranchLoginModalOpen(false)} aria-label="Close modal">✕</button>
            </div>
            <div className="modal-body detail-grid">
              {modalMessage && (
                <div className="action-note danger-note full-field" role="alert">
                  <strong>Notice:</strong> {modalMessage}
                </div>
              )}
              <label className="field-block">
                <span>Branch Name</span>
                <input className="lead-input" value={selectedBranchForLogin} readOnly disabled />
              </label>
              <label className="field-block">
                <span>Role / Designation</span>
                <select
                  className="lead-input"
                  value={branchLoginForm.role}
                  onChange={(event) => setBranchLoginForm((current) => ({ ...current, role: event.target.value }))}
                >
                  <option>Branch Manager</option>
                  <option>Branch Operator</option>
                  <option>Doctor</option>
                  <option>Receptionist</option>
                  <option>Staff</option>
                </select>
              </label>
              <label className="field-block">
                <span>Branch Login Email *</span>
                <input
                  className="lead-input"
                  type="email"
                  autoComplete="off"
                  value={branchLoginForm.email}
                  onChange={(event) => setBranchLoginForm((current) => ({ ...current, email: event.target.value }))}
                  placeholder="e.g. surat@clinic.com"
                />
              </label>
              <label className="field-block">
                <span>Password</span>
                <input
                  className="lead-input"
                  type="password"
                  autoComplete="new-password"
                  value={branchLoginForm.password}
                  onChange={(event) => setBranchLoginForm((current) => ({ ...current, password: event.target.value }))}
                  placeholder="Leave empty to keep current password, or min 6 chars"
                />
              </label>

              <fieldset className="full-field permission-fieldset">
                <div className="permission-header-row">
                  <legend>Module Permissions ({branchLoginForm.permissions.length} selected)</legend>
                  <div className="permission-quick-btns">
                    <button className="pill" type="button" onClick={selectAllPermissions}>Select All</button>
                    <button className="pill" type="button" onClick={clearAllPermissions}>Clear All</button>
                  </div>
                </div>
                <div className="permission-grid">
                  {STAFF_PERMISSION_OPTIONS.map((permission) => (
                    <label className="toggle-row" key={permission.path}>
                      <input
                        type="checkbox"
                        checked={branchLoginForm.permissions.includes(permission.path)}
                        onChange={() => toggleBranchPermission(permission.path)}
                      />
                      <span>{permission.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
            <div className="modal-actions">
              <button className="pill" type="button" onClick={() => setBranchLoginModalOpen(false)}>Cancel</button>
              {usersList.some((u) => u.branch === selectedBranchForLogin && (u.isBranchAccount || u.role === 'Branch Manager')) && (
                <button className="pill danger" type="button" onClick={removeBranchLogin}>Remove Login</button>
              )}
              <button className="pill primary-action" type="button" onClick={saveBranchLogin}>Save Branch Access</button>
            </div>
          </div>
        </div>
      )}

      <Card title="Live Sync Checklist" subtitle="Use this screen to confirm the app is running in live-only shared workspace mode.">
        <div className="table adaptive-table" style={{ '--table-columns': 2 }}>
          <div className="table-head">
            <div>Area</div>
            <div>Status</div>
            <div>Branch Isolation</div>
          </div>
          {[
            ['Authentication', 'Admin & Branch accounts supported', 'Branch-scoped'],
            ['Database', 'PostgreSQL live sync', 'Scoped per branch'],
            ['Workspace', 'Shared across devices', 'Isolated per branch'],
          ].map(([area, status, isolation]) => (
            <div className="data-row" key={area}>
              <div>{area}</div>
              <div><StatusPill tone="st-ok">{status}</StatusPill></div>
              <div><Tag tone="tag-contacted">{isolation}</Tag></div>
            </div>
          ))}
        </div>
      </Card>
    </section>
  );
}
