import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, LockKeyhole, Pencil, Plus, Search } from 'lucide-react';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { leaveJustConfirmed, useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { guideDestination, matchText } from './GuidesData';
import { GuideLink } from './GuidesMarkup';
import {
  columns,
  entries,
  payInputInvalid,
  readTracker,
  trackerSnapshot,
  value,
  type Cell,
  type Row,
  type Sheet,
} from './TrackerBook';
import { downloadTracker, trackerExport } from './TrackerExport';
import {
  clearTracker,
  DraftConflict,
  editedCell,
  restoreTracker,
  saveTracker,
  type TrackerCopy,
} from './TrackerDraft';
import { inputs, Overview, Pay } from './TrackerSummary';
import { readFile } from './workspaceApi';
import type { WorkspaceFile, WorkspaceProps } from './workspaceTypes';
import './Tracker.css';

type Props = WorkspaceProps & { file: WorkspaceFile };
type SheetProps = { sheet: Sheet; change: (n: number, row: Row) => void };
type ShowCell = (cell: Cell | undefined) => ReactNode;

export function Tracker(props: Props) {
  return <LoadTracker key={props.file.id} {...props} />;
}

function LoadTracker(props: Props) {
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<{ original: Sheet[]; initial: TrackerCopy } | null>();
  const { file } = props;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    readFile(file, signal)
      .then((blob) => blob.arrayBuffer())
      .then(async (data) => {
        if (signal.aborted) return;
        const original = await readTracker(data);
        if (signal.aborted) return;
        const initial = await restoreTracker(file, original, signal);
        if (!signal.aborted) setData({ original, initial });
      })
      .catch(() => {
        if (!signal.aborted) setData(null);
      });
    return () => controller.abort();
  }, [file, attempt]);
  function reload() {
    setData(undefined);
    retry(attempt + 1);
  }
  if (data === undefined) return <p role="status">Opening tracker…</p>;
  if (!data)
    return (
      <JobsEmptyState
        art="lock"
        role="alert"
        title="Couldn’t open the tracker"
        hint="The workbook may be unavailable or in another format."
        actions={
          <button type="button" className="jobs-btn-soft" onClick={reload}>
            Retry
          </button>
        }
      />
    );
  return <Workbook {...props} {...data} reload={reload} />;
}

function Workbook({
  original,
  initial,
  reload,
  files,
  file,
  openFile,
}: Props & { original: Sheet[]; initial: TrackerCopy; reload: () => void }) {
  const [copy, setCopy] = useState(initial);
  const [book, setBook] = useState(initial.book);
  const [active, setActive] = useState('Applications');
  const [status, setStatus] = useState<'idle' | 'saving' | 'downloading' | 'downloaded'>('idle');
  const [error, setError] = useState('');
  const changed = book !== copy.book;
  const dirty = changed && status !== 'downloaded';
  useReportUnsavedEdits(dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!leaveJustConfirmed()) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => operation.current?.abort();
  }, []);
  const all = useMemo(() => trackerSnapshot(book), [book]);
  const sheet = all.find((s) => s.name === active);
  if (!sheet) return null;
  const pay = all.find((s) => s.name === 'Pay comparison');
  const invalid = pay && inputs.some((i) => payInputInvalid(i, value(pay.rows[i], 'C')));
  const busy = status === 'saving' || status === 'downloading';

  function change(n: number, row: Row) {
    setStatus('idle');
    setError('');
    setBook((prev) =>
      prev.map((s) => (s.name === active ? { ...s, rows: { ...s.rows, [n]: row } } : s)),
    );
  }
  function failed(reason: unknown, message: string) {
    setStatus('idle');
    setError(
      reason instanceof DraftConflict
        ? 'Another tab changed the saved copy. Download your edits before reopening the tracker.'
        : message,
    );
  }
  function reset() {
    if (
      copy.sealed === null ||
      busy ||
      !window.confirm(
        'Remove this browser’s saved copy and discard current edits? The original workbook stays unchanged.',
      )
    )
      return;
    try {
      clearTracker(file, copy.sealed);
      setCopy({ book: original, sealed: null });
      setBook(original);
      setStatus('idle');
      setError('');
    } catch (reason) {
      failed(reason, 'Couldn’t remove the saved copy. Your edits are still here.');
    }
  }
  async function save(action: 'saving' | 'downloading') {
    if (operation.current || invalid) return;
    const request = new AbortController();
    operation.current = request;
    setStatus(action);
    setError('');
    try {
      if (action === 'saving') {
        const saved = await saveTracker(file, copy.sealed, original, book, request.signal);
        if (request.signal.aborted) return;
        setCopy(saved);
        setStatus('idle');
      } else {
        const snapshot = await trackerExport(all, files, file);
        if (request.signal.aborted) return;
        downloadTracker(snapshot);
        setStatus('downloaded');
      }
    } catch (reason) {
      if (!request.signal.aborted)
        failed(
          reason,
          action === 'saving'
            ? 'Couldn’t save in this browser. Try again or download an XLSX copy.'
            : 'Download failed. Your changes are still here. Try again.',
        );
    } finally {
      operation.current = null;
    }
  }
  const show: ShowCell = (cell) => {
    if (!cell?.text) return '—';
    const destination = cell.href ? guideDestination(files, file, cell.href) : undefined;
    if (!destination || 'folder' in destination) return cell.text;
    return (
      <GuideLink
        destination={destination}
        className="jt-link"
        follow={(target) => {
          if ('file' in target) openFile(target.file, target.anchor);
        }}
      >
        {cell.text}
      </GuideLink>
    );
  };
  return (
    <div className="jobs-private-tracker ph-no-capture">
      <div className="jt-tools" role="group" aria-label="Tracker sheets">
        {all.map((s) => (
          <button
            type="button"
            key={s.name}
            className="jobs-btn-soft"
            aria-pressed={active === s.name}
            onClick={() => setActive(s.name)}
          >
            {s.name}
          </button>
        ))}
      </div>
      <div className="jt-tools">
        <span className="jt-hint" role="status">
          {status === 'downloaded' && 'XLSX snapshot downloaded. '}
          {changed
            ? 'Unsaved changes in this browser.'
            : copy.sealed !== null && !copy.error
              ? 'Saved in this browser with encryption.'
              : 'Original workbook. Browser saves are encrypted.'}
        </span>
        {copy.sealed !== null && (
          <button className="jobs-btn-soft" type="button" disabled={busy} onClick={reset}>
            Reset to original
          </button>
        )}
        <button
          className="jobs-btn-soft"
          type="button"
          disabled={busy || invalid}
          onClick={() => save('downloading')}
        >
          <Download size={14} aria-hidden />
          {status === 'downloading' ? 'Preparing…' : 'Download XLSX'}
        </button>
        <button
          className="jobs-btn-hue"
          type="button"
          disabled={busy || invalid || !changed || !!copy.error}
          onClick={() => save('saving')}
        >
          <LockKeyhole size={14} aria-hidden />
          {status === 'saving' ? 'Saving…' : 'Save in browser'}
        </button>
      </div>
      {copy.error && (
        <div role="alert" className="jt-tools">
          {copy.error === 'storage'
            ? 'Browser storage is unavailable. Download a copy to keep edits.'
            : 'Couldn’t open your saved copy. The original is shown. Your saved copy is unchanged.'}
          <button
            type="button"
            className="jobs-btn-soft"
            onClick={reload}
            disabled={changed || busy}
          >
            Retry
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {invalid && (
        <p role="alert">
          Check the highlighted fields in Pay comparison before saving or downloading.
        </p>
      )}
      {sheet.name !== 'Applications' && value(sheet.rows[3], 'A') && (
        <p className="jt-intro">{value(sheet.rows[3], 'A')}</p>
      )}
      <fieldset disabled={busy} className="jt-page">
        {sheet.name === 'Overview' ? (
          <Overview sheet={sheet} />
        ) : sheet.name === 'Pay comparison' ? (
          <Pay sheet={sheet} change={change} />
        ) : (
          <Records key={sheet.name} sheet={sheet} change={change} show={show} />
        )}
      </fieldset>
    </div>
  );
}

function Records({ sheet, change, show }: SheetProps & { show: ShowCell }) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [editing, edit] = useState<number | null>(null);
  const { rows, choices } = sheet;
  const header = rows[5];
  const apps = sheet.name === 'Applications';
  const cols = columns(sheet);
  const all = entries(sheet);
  const match = matchText(query);
  const visible = all.filter(
    (n) =>
      cols.every((c) => !filters[c] || value(rows[n], c) === filters[c]) &&
      match(cols.map((c) => value(rows[n], c)).join(' ')),
  );
  const filtered = !!(query || Object.values(filters).some(Boolean));
  function clear() {
    setFilters({});
    setQuery('');
  }
  return (
    <>
      <div className="jt-tools">
        <label className="jt-search">
          <Search aria-hidden size={16} />
          <input
            type="search"
            aria-label={'Search ' + sheet.name}
            placeholder={'Search ' + sheet.name.toLowerCase()}
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {Object.entries(choices).map(([col, options]) => (
          <select
            key={col}
            aria-label={'Filter by ' + value(header, col)}
            value={filters[col] ?? ''}
            onChange={(e) => setFilters({ ...filters, [col]: e.target.value })}
          >
            <option value="">{value(header, col)}</option>
            {options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        ))}
        {filtered && (
          <button type="button" className="jobs-btn-soft" onClick={clear}>
            Clear filters
          </button>
        )}
        <span role="status">
          {visible.length} of {all.length}
        </span>
        <button
          type="button"
          className="jobs-btn-hue"
          onClick={() => edit(Math.max(5, ...all) + 1)}
        >
          <Plus size={14} aria-hidden />
          Add {apps ? 'application' : 'record'}
        </button>
      </div>
      {apps && choices.D && (
        <div className="jt-tools" role="group" aria-label="Stage totals">
          {choices.D.map((stage) => (
            <button
              type="button"
              className="jobs-btn-soft"
              key={stage}
              aria-pressed={filters.D === stage}
              onClick={() => setFilters({ ...filters, D: filters.D === stage ? '' : stage })}
            >
              {stage} · {all.filter((n) => value(rows[n], 'D') === stage).length}
            </button>
          ))}
        </div>
      )}
      {!visible.length ? (
        <JobsEmptyState
          art={filtered ? 'search' : 'record'}
          compact
          role="status"
          title={filtered ? 'No matching records' : 'No records yet'}
          hint={filtered ? 'Clear filters or try another search.' : 'Add a record to get started.'}
        />
      ) : apps ? (
        <div className="jt-list">
          {visible.map((n) => (
            <article key={n}>
              <section>
                <button type="button" className="jt-link" onClick={() => edit(n)}>
                  {value(rows[n], 'B') || value(rows[n], 'A') || 'Open record'}
                </button>
                <small>
                  {[value(rows[n], 'A'), value(rows[n], 'C'), value(rows[n], 'I')]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </section>
              <section>
                <strong>{value(rows[n], 'D') || 'No stage'}</strong>
                <small>
                  {value(rows[n], 'E') ? 'Review ' + value(rows[n], 'E') : 'No review date'}
                </small>
              </section>
              <section>
                {value(rows[n], 'G') || 'No next step'}
                <small>
                  {['F', 'H', 'N', 'O'].map(
                    (c) => rows[n]?.[c] && <span key={c}>{show(rows[n]?.[c])}</span>,
                  )}
                </small>
              </section>
            </article>
          ))}
        </div>
      ) : (
        <div className="jt-scroll" tabIndex={0} role="region" aria-label={sheet.name}>
          <table>
            <thead>
              <tr>
                <th scope="col">Edit</th>
                {cols.map((col) => (
                  <th scope="col" key={col}>
                    {value(header, col)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((n) => (
                <tr key={n}>
                  <td>
                    <button
                      type="button"
                      className="jobs-btn-soft"
                      aria-label={'Edit ' + value(rows[n], 'A')}
                      onClick={() => edit(n)}
                    >
                      <Pencil size={14} aria-hidden />
                    </button>
                  </td>
                  {cols.map((c) => (
                    <td key={c}>{show(rows[n]?.[c])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing !== null && (
        <Edit
          sheet={sheet}
          row={rows[editing]}
          show={show}
          close={() => edit(null)}
          save={(row) => {
            change(editing, row);
            edit(null);
            clear();
          }}
        />
      )}
    </>
  );
}

function Edit({
  sheet,
  row,
  show,
  save,
  close,
}: {
  sheet: Sheet;
  row: Row | undefined;
  show: ShowCell;
  save: (row: Row) => void;
  close: () => void;
}) {
  const [draft, setDraft] = useState<Row>(row ?? {});
  const id = useId();
  return (
    <SideSheet
      title={(row ? 'Edit ' : 'Add ') + (sheet.name === 'Applications' ? 'application' : 'record')}
      subtitle="Apply your changes, then save in this browser or download a snapshot."
      onClose={close}
      footer={
        <div className="jt-tools">
          <button type="submit" form={id} className="jobs-btn-hue">
            Apply changes
          </button>
          <button type="button" className="jobs-btn-soft" onClick={close}>
            Cancel
          </button>
        </div>
      }
    >
      <form
        className="jt-form"
        id={id}
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          save(draft);
        }}
      >
        {columns(sheet).map((c) => {
          const label = value(sheet.rows[5], c);
          const cell = draft[c];
          const options = sheet.choices[c];
          const set = (text: string) => {
            setDraft({ ...draft, [c]: editedCell(row?.[c], text) });
          };
          const props = {
            value: cell?.text ?? '',
            required: c === 'A',
            'aria-label': label,
            maxLength: 32767,
          };
          return (
            <div className="jt-field" key={c}>
              <label className="jt-field">
                {label}
                {options ? (
                  <select
                    value={props.value}
                    aria-label={label}
                    onChange={(e) => set(e.target.value)}
                  >
                    <option value="">Choose…</option>
                    {props.value && !options.includes(props.value) && (
                      <option>{props.value}</option>
                    )}
                    {options.map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                ) : sheet.dates.has(c) ? (
                  <input type="date" {...props} onChange={(e) => set(e.target.value)} />
                ) : (
                  <textarea
                    {...props}
                    rows={props.value.length > 60 ? 4 : 1}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
              </label>
              {cell?.href && <small>{show(cell)}</small>}
            </div>
          );
        })}
      </form>
    </SideSheet>
  );
}
