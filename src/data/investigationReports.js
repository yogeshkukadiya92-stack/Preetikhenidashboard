export const INVESTIGATION_REPORTS = ['TRI/HDL', 'HB', 'Uric acid', 'SGPT', 'HbA1c', 'TSH', 'Vitamin B12', 'Vitamin D3'];

const isExtraParameter = name => /^Extra · [^:\r\n]{1,60}$/.test(name);

export function splitInvestigation(value = '') {
  const reports = new Map();
  const notes = [];

  for (const block of value.trim().split(/\n\s*\n/).filter(Boolean)) {
    const [header, ...lines] = block.split(/\r?\n/);
    const date = /^Date: (\d{2})\/(\d{2})\/(\d{4})$/.exec(header);
    const entries = lines.map((line) => {
      const separator = line.indexOf(':');
      return [line.slice(0, separator), line.slice(separator + 1).trim()];
    });
    if (!date || !entries.every(([name]) => INVESTIGATION_REPORTS.includes(name) || isExtraParameter(name))) {
      notes.push(block);
      continue;
    }
    const [, day, month, year] = date;
    const key = `${year}-${month}-${day}`;
    reports.set(key, { ...reports.get(key), ...Object.fromEntries(entries) });
  }

  return { reports, notes: notes.join('\n\n') };
}

export function combineInvestigation(sections, savedSections, datedReport) {
  const reports = collectReports(sections);
  for (const [date, results] of collectReports(savedSections)) reports.set(date, results);
  if (datedReport) reports.set(datedReport.date, datedReport.results);

  const blocks = [...reports].sort(([first], [second]) => first.localeCompare(second)).map(([date, results]) => {
    const [year, month, day] = date.split('-');
    return [`Date: ${day}/${month}/${year}`, ...reportParameters(results)
      .filter((name) => results[name]?.trim())
      .map((name) => `${name}: ${results[name].trim()}`)].join('\n');
  });

  return sections.map((section, index) => {
    const { notes } = splitInvestigation(section.investigation);
    return { ...section, investigation: [notes, ...(index === 0 ? blocks : [])].filter(Boolean).join('\n\n') };
  });
}

export function collectReports(sections) {
  const reports = new Map();
  for (const section of sections) {
    for (const [date, results] of splitInvestigation(section.investigation).reports) {
      reports.set(date, { ...reports.get(date), ...results });
    }
  }
  return reports;
}

// Bounds are user supplied; no clinical reference ranges are assumed.
export function investigationRangeStatus(value, range = {}) {
  const numeric = (input) => typeof input === 'string' || typeof input === 'number'
    ? (String(input).trim() !== '' && Number.isFinite(Number(input)) ? Number(input) : null) : null;
  const min = numeric(range.min);
  const max = numeric(range.max);
  if (min !== null && max !== null && min > max) return 'invalid';
  const result = numeric(value);
  if (result === null || (min === null && max === null)) return '';
  if (max !== null && result > max) return 'high';
  if (min !== null && result < min) return 'low';
  return 'normal';
}

export function reportParameters(...records) {
  return [...new Set([...INVESTIGATION_REPORTS, ...records.flatMap(Object.keys)
    .filter(isExtraParameter)])];
}

export function previousResult(reports, date, name, current) {
  const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
  if (!decimal.test(String(current).trim())) return null;
  const previous = [...reports.keys()].filter(key => key < date && reports.get(key)[name]?.trim()).sort().at(-1);
  if (!previous) return null;
  const value = reports.get(previous)[name].trim();
  if (!decimal.test(value)) return null;
  return { date: previous, value, increased: Number(current) > Number(value) };
}
