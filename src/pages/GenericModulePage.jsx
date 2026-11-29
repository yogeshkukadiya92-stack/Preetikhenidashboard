import { ActionMenu, Card } from '../components/ui.jsx';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useBranch } from '../context/BranchContext.jsx';

function downloadText(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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

function loadSavedRows(key, fallbackRows) {
  try {
    const saved = window.localStorage.getItem(key);
    const parsed = saved ? JSON.parse(saved) : fallbackRows;
    return Array.isArray(parsed) ? parsed : fallbackRows;
  } catch {
    return fallbackRows;
  }
}

function asImportRows(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return [value];
  return [];
}

function appointmentDayKey(offset = 0, now = new Date()) {
  const date = new Date(now);
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function appointmentRowDate(row) {
  const value = String(row[2] ?? '').trim();
  const local = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return local ? `${local[3]}-${local[2].padStart(2, '0')}-${local[1].padStart(2, '0')}` : value.slice(0, 10);
}

export function SearchableFieldPicker({ value, options, placeholder, onChange, onSelect, searchOnly = false, emptyMessage }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const query = String(searchOnly ? search : value ?? '').trim().toLowerCase();
  const showResults = open && (!searchOnly || Boolean(query));
  const selectOption = (option) => {
    onSelect(option);
    setSearch('');
    setOpen(false);
  };
  const terms = searchOnly ? query.split(/\s+/) : [query];
  const matches = options
    .filter((option) => {
      const text = `${option.label} ${option.searchText ?? ''}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    })
    .slice(0, 8);

  return (
    <div className="searchable-field-picker">
      <input
        className="lead-input"
        value={searchOnly && open ? search : value}
        onChange={(event) => {
          if (searchOnly) setSearch(event.target.value);
          else onChange(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (searchOnly) {
            setSearch('');
            setOpen(false);
          } else {
            window.setTimeout(() => setOpen(false), 120);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
          if (event.key === 'Enter' && showResults && matches[0]) {
            event.preventDefault();
            selectOption(matches[0]);
          }
        }}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={showResults}
        aria-autocomplete="list"
      />
      {showResults && (
        <div className="searchable-field-results" role="listbox">
          {matches.length ? matches.map((option) => (
            <button type="button" role="option" key={option.key ?? option.value} onMouseDown={(event) => event.preventDefault()} onClick={() => selectOption(option)}>
              <strong>{option.label}</strong>
              {option.description && <small>{option.description}</small>}
            </button>
          )) : <div className="searchable-field-empty">{emptyMessage ?? 'No patient found. Search by Patient ID, name, or mobile.'}</div>}
        </div>
      )}
    </div>
  );
}

export function GenericModulePage({ title, description, stats, columns, rows, fieldOptions = {}, searchableFieldOptions = {}, fieldTypes = {}, rowActions = null, filterPresets = [], viewPresets = [], normalizeRows = (value) => value, sortRows = null }) {
  const { branchKey, currentBranch } = useBranch();
  const isAppointmentsPage = title === 'Appointments';
  const [today, setToday] = useState(() => appointmentDayKey());
  const tomorrow = appointmentDayKey(1, new Date(`${today}T12:00:00`));
  const appointmentViews = isAppointmentsPage ? [
    ...viewPresets.map((preset) => preset.id === 'today' ? {
      ...preset, match: (row) => appointmentRowDate(row) === today,
    } : preset),
    { id: 'tomorrow', label: 'Tomorrow Appointments', match: (row) => appointmentRowDate(row) === tomorrow },
  ] : viewPresets;
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedRow, setSelectedRow] = useState(null);
  const [recentlyAddedRow, setRecentlyAddedRow] = useState(null);
  const isMainBranch = currentBranch === 'Main Branch';
  const storageKey = branchKey(`${title}:rows:v3`);
  const [tableRows, setTableRows] = useState(() => normalizeRows(loadSavedRows(storageKey, isMainBranch ? rows : [])));
  const [actionMessage, setActionMessage] = useState('Ready.');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [activeFilter, setActiveFilter] = useState(filterPresets[0]?.column ?? '');
  const [appointmentNameFilter, setAppointmentNameFilter] = useState('');
  const [appointmentDateFrom, setAppointmentDateFrom] = useState('');
  const [appointmentDateTo, setAppointmentDateTo] = useState('');
  const [appointmentSelectedDate, setAppointmentSelectedDate] = useState('');
  const [activeView, setActiveView] = useState(viewPresets[0]?.id ?? 'all');
  const [addOpen, setAddOpen] = useState(false);
  const [draftRow, setDraftRow] = useState(columns.map(() => ''));
  const [importOpen, setImportOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState([]);
  const [uploadName, setUploadName] = useState('No file selected');
  const importInputRef = useRef(null);
  const handledAddAction = useRef('');
  const hasMountedRows = useRef(false);
  const skipCloudWrite = useRef(false);
  const activeViewPredicate = appointmentViews.find((preset) => preset.id === activeView)?.match ?? null;
  const activeViewLabel = activeView === 'day' ? `Daily · ${appointmentSelectedDate}` : appointmentViews.find((preset) => preset.id === activeView)?.label ?? 'All';
  const selectedAppointmentDay = activeView === 'today' ? today : activeView === 'tomorrow' ? tomorrow : activeView === 'day' ? appointmentSelectedDate : '';
  const todayCount = tableRows.filter((row) => appointmentRowDate(row) === today).length;
  const tomorrowCount = tableRows.filter((row) => appointmentRowDate(row) === tomorrow).length;
  const displayStats = isAppointmentsPage ? [
    { label: 'Today', value: todayCount },
    { label: 'Tomorrow', value: tomorrowCount },
    { label: 'Tomorrow Follow-ups', value: tableRows.filter((row) => appointmentRowDate(row) === tomorrow && String(row[4]).trim().toLowerCase() === 'follow-up').length },
  ] : stats;

  useEffect(() => {
    if (!isAppointmentsPage) return;
    const refreshDay = () => setToday(appointmentDayKey());
    const timer = window.setInterval(refreshDay, 60000);
    window.addEventListener('focus', refreshDay);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshDay);
    };
  }, [isAppointmentsPage]);

  useEffect(() => {
    const closeTransientUi = (event) => {
      if (event.key !== 'Escape') return;
      setAddOpen(false);
      setImportOpen(false);
      setFilterOpen(false);
    };
    document.addEventListener('keydown', closeTransientUi);
    return () => document.removeEventListener('keydown', closeTransientUi);
  }, []);

  useEffect(() => {
    if (!hasMountedRows.current) {
      hasMountedRows.current = true;
      return;
    }
    if (skipCloudWrite.current) {
      skipCloudWrite.current = false;
      return;
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(tableRows));
    } catch {
      setActionMessage('Local browser storage is full or blocked.');
    }
  }, [storageKey, tableRows]);

  useEffect(() => {
    const refresh = (event) => {
      if (event.type === 'storage' && event.key !== storageKey) return;
      if (event.type === 'moms-pathshala:cloud-hydrated' && !event.detail?.keys?.includes(storageKey)) return;
      const next = normalizeRows(loadSavedRows(storageKey, isMainBranch ? rows : []));
      setTableRows((current) => {
        if (JSON.stringify(current) === JSON.stringify(next)) return current;
        skipCloudWrite.current = true;
        return next;
      });
    };
    window.addEventListener('storage', refresh);
    window.addEventListener('moms-pathshala:cloud-hydrated', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('moms-pathshala:journey-updated', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('moms-pathshala:cloud-hydrated', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('moms-pathshala:journey-updated', refresh);
    };
  }, [storageKey]);

  const filteredRows = tableRows.filter((row) => {
    if (activeViewPredicate && !activeViewPredicate(row, columns)) return false;
    if (isAppointmentsPage) {
      const patientName = String(row[0] ?? '').toLowerCase();
      const appointmentDate = appointmentRowDate(row);
      if (selectedAppointmentDay && appointmentDate !== selectedAppointmentDay) return false;
      if (appointmentNameFilter.trim() && !patientName.includes(appointmentNameFilter.trim().toLowerCase())) return false;
      if (appointmentDateFrom && appointmentDate < appointmentDateFrom) return false;
      if (appointmentDateTo && appointmentDate > appointmentDateTo) return false;
    }
    if (!filterText) return true;
    if (!activeFilter) return row.join(' ').toLowerCase().includes(filterText.toLowerCase());
    const columnIndex = columns.indexOf(activeFilter);
    if (columnIndex === -1) return row.join(' ').toLowerCase().includes(filterText.toLowerCase());
    return String(row[columnIndex] ?? '').toLowerCase().includes(filterText.toLowerCase());
  }).sort((left, right) => {
    if (isAppointmentsPage && selectedAppointmentDay) return String(left[3] ?? '').localeCompare(String(right[3] ?? ''));
    if (left === recentlyAddedRow) return -1;
    if (right === recentlyAddedRow) return 1;
    return typeof sortRows === 'function' ? sortRows(left, right) : 0;
  });

  const rowToMap = (row) => Object.fromEntries(columns.map((column, index) => [column, row[index] ?? '']));

  const openAddModal = () => {
    const now = new Date();
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const localTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setDraftRow(columns.map((column) => {
      if (column === 'Client' || column === 'Patient') return searchParams.get('client') ?? '';
      if (column === 'Mobile') return searchParams.get('mobile') ?? '';
      if (title === 'Appointments' && column === 'Date') return localDate;
      if (title === 'Appointments' && column === 'Time') return localTime;
      if (title === 'Appointments' && column === 'Mode') return 'Offline';
      return '';
    }));
    setAddOpen(true);
    setActionMessage(`Create new ${title.toLowerCase()} record.`);
  };

  useEffect(() => {
    if (searchParams.get('action') !== 'add') return;
    const actionToken = searchParams.toString();
    if (handledAddAction.current === actionToken) return;
    handledAddAction.current = actionToken;
    openAddModal();
  }, [searchParams, setSearchParams]);

  const runAction = (action) => {
    if (action === 'Add') {
      openAddModal();
      return;
    }
    if (action === 'Import') {
      importInputRef.current?.click();
      setActionMessage(`Import a ${title.toLowerCase()} file.`);
      return;
    }
    if (action === 'Export') {
      downloadText(`${title.toLowerCase()}-export.csv`, rowsToCsv(columns, tableRows), 'text/csv;charset=utf-8');
      setActionMessage(`${title} export started.`);
      return;
    }
    if (action === 'Filter') {
      setFilterOpen((current) => !current);
      setActionMessage('Filter toggled.');
      return;
    }
    if (action === 'Share') {
      const shareText = `${title} | ${tableRows.length} records`;
      navigator.clipboard?.writeText(shareText).catch(() => {});
      setActionMessage(`${title} summary copied.`);
      return;
    }
    setActionMessage(`${action} action ready for ${title}.`);
  };

  const actionItems = [
    { label: `Add ${title}`, description: 'Create a new record', onClick: () => runAction('Add') },
    { label: 'Import CSV/JSON', description: 'Upload records', onClick: () => runAction('Import') },
    { label: 'Export CSV', description: 'Download records', onClick: () => runAction('Export') },
    { label: filterOpen ? 'Hide filters' : 'Show filters', description: 'Search and narrow results', onClick: () => runAction('Filter') },
    { label: 'Share summary', description: 'Copy record count', onClick: () => runAction('Share') },
  ];

  const selectAppointmentDay = (view, date = '') => {
    setActiveView(view);
    setAppointmentSelectedDate(date);
    setAppointmentNameFilter('');
    setAppointmentDateFrom('');
    setAppointmentDateTo('');
    setFilterText('');
    setActionMessage(view === 'all' ? 'All appointments shown.' : 'Daily appointments and Patient Journey follow-ups shown in time order.');
  };

  const viewItems = appointmentViews.map((preset) => ({
    label: preset.label,
    description: preset.id === activeView ? 'Current view' : 'Switch view',
    onClick: () => {
      if (isAppointmentsPage) {
        selectAppointmentDay(preset.id);
        return;
      }
      setActiveView(preset.id);
      setActionMessage(`${preset.label} view opened.`);
    },
  }));

  const saveDraft = () => {
    if (!draftRow.some((cell) => String(cell ?? '').trim())) {
      setActionMessage('Please fill at least one field before saving.');
      return;
    }
    const savedRow = [...draftRow];
    setTableRows((current) => [savedRow, ...current]);
    setRecentlyAddedRow(savedRow);
    setActionMessage(`${savedRow[0] || title} added and shown at the top.`);
    setSelectedRow(savedRow[0] || title);
    setAddOpen(false);
  };

  const handleFile = async (file) => {
    if (!file) return;
    setUploadName(file.name);
    const text = await file.text();
    let parsed = [];
    try {
      parsed = file.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCsv(text);
    } catch {
      setActionMessage('Import failed.');
      return;
    }
    const normalized = asImportRows(parsed)
      .map((row) => (Array.isArray(row) ? Object.fromEntries(columns.map((column, index) => [column, row[index] ?? ''])) : row))
      .map((row) => columns.map((column) => row[column] ?? row[column.toLowerCase()] ?? ''))
      .filter((row) => row.some(Boolean));
    setPreviewRows(normalized);
    setImportOpen(true);
    setActionMessage(`${normalized.length} record(s) ready to import.`);
  };

  const commitImport = () => {
    if (!previewRows.length) return;
    setTableRows((current) => [...previewRows, ...current]);
    setPreviewRows([]);
    setImportOpen(false);
    setActionMessage(`${previewRows.length} record(s) imported.`);
  };

  return (
    <section className="module-page compact-page">
      <div className="module-hero compact-hero">
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
          <div className="module-hero-meta">
            <span className="module-branch-pill">📍 {currentBranch || 'Main Clinic'}</span>
            <span className="module-record-badge">📋 {tableRows.length} Total Records</span>
          </div>
        </div>
        <div className="module-stats">
          {displayStats.map((stat, index) => (
            <div className={`mini-stat mini-stat-${index % 3}`} key={stat.label}>
              <span>{stat.label}</span>
              <strong>{stat.value}</strong>
            </div>
          ))}
        </div>
      </div>

      <Card
        title={`${title} Directory`}
        subtitle={`${filteredRows.length} record(s) listed · ${actionMessage}${viewPresets.length ? ` · View: ${activeViewLabel}` : ''}`}
        action={(
          <div className="card-action-group">
            <button className="pill primary-action" type="button" onClick={openAddModal}>
              <span aria-hidden="true">+</span> Add {title}
            </button>
            <button
              className={`pill ${filterOpen ? 'filter-pill active' : ''}`}
              type="button"
              onClick={() => {
                setFilterOpen((current) => !current);
                setActionMessage(filterOpen ? 'Filters closed.' : 'Filter bar opened.');
              }}
            >
              🔍 {filterOpen ? 'Hide Filters' : 'Filter & Search'}
            </button>
            {viewPresets.length > 0 && <ActionMenu label="Views" items={viewItems} />}
            <ActionMenu label="Actions" items={actionItems} />
          </div>
        )}
      >
        <input ref={importInputRef} className="hidden-file-input" type="file" accept=".csv,.json" onChange={async (event) => handleFile(event.target.files?.[0])} />
        {isAppointmentsPage && (
          <div className="filter-panel" aria-label="Daily appointments">
            <div className="filter-pills" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
              {[
                ['today', 'Today', todayCount],
                ['tomorrow', 'Tomorrow', tomorrowCount],
                ['all', 'All Appointments', tableRows.length],
              ].map(([id, label, count]) => (
                <button key={id} className={`sheet-tab filter-pill ${activeView === id ? 'active' : ''}`} type="button" aria-pressed={activeView === id} onClick={() => selectAppointmentDay(id)}>
                  {label} ({count})
                </button>
              ))}
              <label className="field-block">
                <span>Choose day</span>
                <input className="lead-input" type="date" aria-label="Choose appointment day" value={selectedAppointmentDay} onChange={(event) => selectAppointmentDay(event.target.value ? 'day' : 'all', event.target.value)} />
              </label>
            </div>
            <p className="subtle" aria-live="polite" style={{ margin: 0 }}>
              {selectedAppointmentDay
                ? `${selectedAppointmentDay}: ${filteredRows.length} appointment(s), including ${filteredRows.filter((row) => String(row[4]).trim().toLowerCase() === 'follow-up').length} follow-up(s).`
                : 'Choose Today or Tomorrow to see daily appointments and follow-ups saved from Patient Journey.'}
            </p>
          </div>
        )}
        {isAppointmentsPage && (
          <div className="appointment-filter-bar" aria-label="Appointment filters">
            <label className="field-block">
              <span>Patient name</span>
              <input className="lead-input" value={appointmentNameFilter} onChange={(event) => setAppointmentNameFilter(event.target.value)} placeholder="Search patient name..." />
            </label>
            <label className="field-block">
              <span>Date from</span>
              <input className="lead-input" type="date" value={appointmentDateFrom} onChange={(event) => setAppointmentDateFrom(event.target.value)} />
            </label>
            <label className="field-block">
              <span>Date to</span>
              <input className="lead-input" type="date" min={appointmentDateFrom || undefined} value={appointmentDateTo} onChange={(event) => setAppointmentDateTo(event.target.value)} />
            </label>
            <button className="pill" type="button" disabled={!appointmentNameFilter && !appointmentDateFrom && !appointmentDateTo} onClick={() => {
              setAppointmentNameFilter('');
              setAppointmentDateFrom('');
              setAppointmentDateTo('');
              setActionMessage('Appointment filters cleared.');
            }}>Clear filters</button>
            <span className="appointment-filter-count" aria-live="polite">{filteredRows.length} result{filteredRows.length === 1 ? '' : 's'}</span>
          </div>
        )}
        {filterOpen && (
          <div className="filter-panel">
            {filterPresets.length > 0 && (
              <div className="filter-pills">
                {filterPresets.map((preset) => (
                  <button
                    className={`sheet-tab filter-pill ${activeFilter === preset.column ? 'active' : ''}`}
                    type="button"
                    key={preset.column}
                    onClick={() => {
                      setActiveFilter(preset.column);
                      setFilterText('');
                      setActionMessage(`${preset.label} filter selected.`);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                className="lead-input compact-filter"
                value={filterText}
                onChange={(event) => setFilterText(event.target.value)}
                placeholder={activeFilter ? `Search by ${activeFilter.toLowerCase()}...` : `Filter ${title.toLowerCase()}...`}
                autoFocus
              />
              {filterText && (
                <button
                  className="pill"
                  type="button"
                  onClick={() => setFilterText('')}
                  title="Clear search text"
                >
                  ✕ Clear
                </button>
              )}
            </div>
          </div>
        )}
        {(selectedRow || actionMessage !== 'Ready.') && (
          <div className="action-note">
            <strong>{selectedRow ?? title}</strong> {selectedRow ? `selected in ${title}.` : actionMessage}
          </div>
        )}
        <div className="data-table adaptive-table" style={{ '--table-columns': columns.length }}>
          <div className="table-head">
            {columns.map((column) => <div key={column}>{column}</div>)}
            <div />
          </div>
          {filteredRows.length ? (
            filteredRows.map((row, index) => (
              <div className={`data-row${row === recentlyAddedRow ? ' recently-added-row' : ''}`} key={index}>
                {row.map((cell, cellIndex) => <div data-label={columns[cellIndex]} key={`${columns[cellIndex]}-${index}`}>{cell}</div>)}
                <div>
                  {rowActions ? rowActions(row, setSelectedRow, setActionMessage, setTableRows) : (
                    <button className="row-link" type="button" onClick={() => setSelectedRow(row[0])}>View</button>
                  )}
                </div>
              </div>
            ))
          ) : (
            <div className="empty-state compact-empty table-empty">
              <strong>{isAppointmentsPage && selectedAppointmentDay ? 'No appointments for this day.' : 'No records yet.'}</strong>
              <p>{isAppointmentsPage && selectedAppointmentDay ? 'Try another day or clear the search filters.' : 'Add a record or import a file to start using this module.'}</p>
              <button className="pill primary-action" type="button" onClick={openAddModal}>+ Add {title}</button>
            </div>
          )}
        </div>
      </Card>

      {addOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setAddOpen(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`Add ${title}`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Add {title}</h2>
                <p>Fill in the row and save it to the list.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setAddOpen(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-body detail-grid">
              {columns.map((column, index) => (
                <label className="field-block" key={column}>
                  <span>{column}</span>
                  {isAppointmentsPage && column === 'Type' && fieldOptions.Type?.length ? (
                    <SearchableFieldPicker
                      searchOnly
                      value={draftRow[index] ?? ''}
                      options={fieldOptions.Type.map((type) => ({ label: type, value: type }))}
                      placeholder="Search appointment type..."
                      emptyMessage="No matching types found."
                      onSelect={(option) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? option.value : cell)))}
                    />
                  ) : searchableFieldOptions[column]?.length ? (
                    <SearchableFieldPicker
                      value={draftRow[index] ?? ''}
                      options={searchableFieldOptions[column]}
                      placeholder={`Search ${column.toLowerCase()} by ID, name, or mobile...`}
                      onChange={(nextValue) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? nextValue : cell)))}
                      onSelect={(option) => setDraftRow((current) => columns.map((draftColumn, columnIndex) => {
                        if (columnIndex === index) return option.value;
                        if (option.autoFill?.[draftColumn] !== undefined) return option.autoFill[draftColumn];
                        return current[columnIndex];
                      }))}
                    />
                  ) : fieldOptions[column]?.length ? (
                    <select
                      className="lead-input"
                      value={draftRow[index] ?? ''}
                      onChange={(event) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? event.target.value : cell)))}
                    >
                      <option value="">{`Select ${column.toLowerCase()}`}</option>
                      {fieldOptions[column].map((option, optionIndex) => <option value={option} key={`${option}-${optionIndex}`}>{option}</option>)}
                    </select>
                  ) : column === 'Status' ? (
                    <select
                      className="lead-input"
                      value={draftRow[index] ?? ''}
                      onChange={(event) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? event.target.value : cell)))}
                    >
                      <option value="">Select status</option>
                      <option>Pending</option>
                      <option>Confirmed</option>
                      <option>Active</option>
                      <option>Completed</option>
                      <option>Cancelled</option>
                    </select>
                  ) : (
                    <input
                      className="lead-input"
                      type={fieldTypes[column] ?? (column === 'Date' ? 'date' : column === 'Time' ? 'time' : 'text')}
                      value={draftRow[index] ?? ''}
                      onChange={(event) => setDraftRow((current) => current.map((cell, cellIndex) => (cellIndex === index ? event.target.value : cell)))}
                      placeholder={`Enter ${column.toLowerCase()}`}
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

      {importOpen && (
        <div className="modal-backdrop" role="presentation" onClick={() => setImportOpen(false)}>
          <div className="modal-shell modal-small" role="dialog" aria-modal="true" aria-label={`Import ${title}`} onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h2>Import {title}</h2>
                <p>{uploadName} - {previewRows.length} record(s) detected.</p>
              </div>
              <button className="icon-btn" type="button" onClick={() => setImportOpen(false)} aria-label="Close modal">x</button>
            </div>
            <div className="modal-table adaptive-table" style={{ '--table-columns': columns.length }}>
              <div className="table-head">
                {columns.map((column) => <div key={column}>{column}</div>)}
                <div />
              </div>
              {previewRows.map((row, index) => (
                <div className="data-row" key={index}>
                  {row.map((cell, cellIndex) => <div data-label={columns[cellIndex]} key={`${columns[cellIndex]}-${index}`}>{cell}</div>)}
                  <div>
                    {rowActions ? rowActions(row, setSelectedRow, setActionMessage) : null}
                  </div>
                </div>
              ))}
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
