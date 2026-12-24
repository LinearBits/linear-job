import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import {
  ArrowUpIcon,
  BookOpenIcon,
  CalculatorIcon,
  ChevronRightIcon,
  FolderIcon,
  SearchIcon,
} from 'lucide-react';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { formatFileSize } from '@jobs/shell/resumes/data/resumeFormats';
import { RecordsCalculator } from './RecordsCalculator';
import { RecordsDetails, RecordsGuide, SourceLink } from './RecordsDetails';
import {
  clear,
  groupRows,
  matchRows,
  parseCatalog,
  rawFiles,
  type Catalog,
  type Entry,
} from './RecordsIndex';
import type { WorkspaceProps } from './workspaceTypes';
import './Records.css';

type Panel = Entry | 'guide' | 'calculator' | undefined;
const perPage = 50;

function FileRows({
  rows,
  open,
  details,
}: {
  rows: Entry[];
  open: (item: Entry) => void;
  details: (item: Entry) => void;
}) {
  const [limit, setLimit] = useState(perPage);
  return (
    <>
      {rows.slice(0, limit).map((item) => (
        <div key={item.meta?.id ?? item.file.id} className="records-row">
          <span className="records-format">{item.fmt}</span>
          <div>
            <button tabIndex={0} type="button" className="records-title" onClick={() => open(item)}>
              {item.label}
            </button>
            <p>
              {(item.meta?.review ||
                ['Password required', 'Incomplete PDF'].includes(item.meta?.check ?? '')) && (
                <strong>Needs review · </strong>
              )}
              {[
                item.date,
                item.sub || item.section,
                item.meta?.topic,
                item.meta?.combined
                  ? item.meta.members?.length + ' files combined'
                  : item.meta?.packet
                    ? 'Includes excerpts'
                    : item.meta?.equivalent
                      ? 'Matching copies'
                      : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <span className="records-size">
            {formatFileSize(item.file.size)}
            {item.meta?.pages ? (
              <small>
                {item.meta.pages}
                {item.meta.pages === 1 ? ' page' : ' pages'}
              </small>
            ) : null}
          </span>
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft"
            aria-label={'Details for ' + item.label}
            onClick={() => details(item)}
          >
            {item.meta?.combined || item.meta?.packet ? 'Pages' : 'Details'}
          </button>
        </div>
      ))}
      {rows.length > limit && (
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft m-2"
          onClick={() => setLimit((n) => n + perPage)}
        >
          Show {Math.min(perPage, rows.length - limit)} more · {rows.length - limit} remaining
        </button>
      )}
    </>
  );
}

function Results({
  rows,
  mode,
  auto,
  open,
  details,
}: React.ComponentProps<typeof FileRows> & {
  mode: string;
  auto: boolean;
}) {
  const groups = useMemo(() => groupRows(rows, mode), [rows, mode]);
  const [expanded, setExpanded] = useState(
    () => new Set(auto || groups.length === 1 ? groups.map(([label]) => label) : []),
  );
  const all = groups.length === expanded.size;
  const largest = Math.max(1, ...groups.map(([, items]) => items.length));
  if (mode === 'Newest first')
    return (
      <div className="records-list">
        <FileRows rows={rows} open={open} details={details} />
      </div>
    );
  return (
    <>
      <button
        tabIndex={0}
        type="button"
        className="records-link"
        onClick={() => setExpanded(all ? new Set() : new Set(groups.map(([name]) => name)))}
      >
        {all ? 'Collapse all' : 'Expand all'} · {groups.length}{' '}
        {groups.length === 1 ? 'group' : 'groups'}
      </button>
      <div className="records-list">
        {groups.map(([label, items]) => (
          <div key={label}>
            <button
              tabIndex={0}
              type="button"
              aria-expanded={expanded.has(label)}
              className="records-group"
              onClick={() => {
                const next = new Set(expanded);
                if (next.has(label)) next.delete(label);
                else next.add(label);
                setExpanded(next);
              }}
            >
              <ChevronRightIcon size={14} aria-hidden />
              <FolderIcon size={16} aria-hidden />
              <span>{label}</span>
              <meter
                aria-hidden="true"
                min={0}
                max={largest}
                value={items.length}
                title={
                  items.length.toLocaleString() + ' of ' + rows.length.toLocaleString() + ' files'
                }
              />
              <span>{items.length.toLocaleString()}</span>
            </button>
            {expanded.has(label) && <FileRows rows={items} open={open} details={details} />}
          </div>
        ))}
      </div>
    </>
  );
}

function Choice({
  label,
  values,
  value,
  change,
  empty,
}: {
  label: string;
  values: string[];
  value: string;
  change: (value: string) => void;
  empty?: string;
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => change(e.currentTarget.value)}>
      {empty && <option value="">{empty}</option>}
      {values.map((option) => (
        <option key={option}>{option}</option>
      ))}
    </select>
  );
}

function RecordsBrowser({
  catalog,
  files,
  file,
  openFile,
  readText,
  anchor,
}: WorkspaceProps & { catalog: Catalog | undefined }) {
  const [scope, setScope] = useState(catalog ? 'records' : 'files');
  const [key, setKey] = useState(anchor || 'all');
  const [filters, setFilters] = useState(clear);
  const defaultGroup = (name: string) =>
    catalog?.collections.get(name)?.category || name === 'work-letters'
      ? 'Folder'
      : name === 'emails'
        ? 'Year'
        : 'Category';
  const [mode, setMode] = useState(() => defaultGroup(key));
  const [compact, setCompact] = useState(false);
  const [panel, setPanel] = useState<Panel>(
    file?.role === 'hours-calculator' ? 'calculator' : undefined,
  );
  const calculator = files.find((item) => item.role === 'hours-calculator');
  const search = useRef<HTMLInputElement>(null);
  const archive = useMemo(() => rawFiles(files), [files]);
  const personal = scope === 'records' ? catalog : undefined;
  const collection = personal?.collections.get(key) ?? personal?.collections.get('all');
  const rows = collection?.rows ?? archive;
  const options = useMemo(() => {
    const available = personal ? Array.from(personal.byId.values()) : rows;
    return {
      years: [...new Set(available.map((item) => item.year).filter(Boolean))].sort().reverse(),
      formats: [...new Set(available.map((item) => item.fmt))].sort(),
      sources: [
        ...new Set(available.flatMap((item) => item.meta?.sources.map((s) => s.source) ?? [])),
      ].sort(),
    };
  }, [personal, rows]);
  const deferred = useDeferredValue(filters);
  const matches = useMemo(
    () => rows.filter(matchRows(deferred, personal)),
    [rows, deferred, personal],
  );
  const groups = Array.from(personal?.collections ?? []);
  const filtered = Object.values(filters).some(Boolean);

  function select(name: string) {
    setKey(name);
    setMode(defaultGroup(name));
    setFilters(clear);
  }
  function open(item: Entry) {
    if (item.file.role === 'hours-calculator') setPanel('calculator');
    else if (item.meta?.body) setPanel(item);
    else openFile(item.file);
  }
  const close = () => setPanel(undefined);
  const preview: WorkspaceProps['openFile'] = (target, fragment) => {
    close();
    if (target.role === 'hours-calculator') setPanel('calculator');
    else openFile(target, fragment);
  };

  useLayoutEffect(() => {
    const slash = (event: KeyboardEvent) => {
      if (
        event.key !== '/' ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        document.querySelector('[role="dialog"], [aria-modal="true"], dialog[open]') ||
        (event.target instanceof Element &&
          event.target.closest('input,textarea,select,[contenteditable]'))
      )
        return;
      event.preventDefault();
      search.current?.focus();
    };
    document.addEventListener('keydown', slash);
    return () => document.removeEventListener('keydown', slash);
  }, []);

  return (
    <section
      className="records ph-no-capture"
      aria-label="Record browser"
      data-analytics-sensitive="true"
      data-compact={compact}
    >
      {personal?.stats && (
        <p className="records-totals">
          {personal.stats.records.toLocaleString()} active files ·{' '}
          {personal.stats.combined.toLocaleString()} combined PDFs ·{' '}
          {personal.stats.originals.toLocaleString()} originals
        </p>
      )}
      <div className="records-actions">
        {catalog && (
          <JobsSegmented
            label="File collection"
            value={scope}
            onChange={(value) => {
              setScope(value);
              select('all');
            }}
            options={[
              { id: 'records', label: 'Personal records' },
              { id: 'files', label: 'All files', badge: files.length.toLocaleString() },
            ]}
          />
        )}
        {personal && (
          <>
            <select
              aria-label="Collection"
              value={personal.collections.has(key) ? key : 'all'}
              onChange={(e) => select(e.currentTarget.value)}
            >
              {[false, true].map((category) => (
                <optgroup key={String(category)} label={category ? 'Categories' : 'Library'}>
                  {groups
                    .filter(([, g]) => Boolean(g.category) === category)
                    .map(([id, g]) => (
                      <option key={id} value={id}>
                        {g.name} ({g.rows.length.toLocaleString()})
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => setPanel('guide')}
            >
              <BookOpenIcon size={15} aria-hidden /> Archive guide
            </button>
          </>
        )}
        {calculator && (
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft"
            onClick={() => setPanel('calculator')}
          >
            <CalculatorIcon size={15} aria-hidden /> Hours calculator
          </button>
        )}
      </div>
      <div className="records-actions">
        <label className="records-search">
          <SearchIcon size={15} aria-hidden />
          <input
            ref={search}
            aria-label="Search files"
            type="search"
            placeholder="Search files and notes  /"
            autoComplete="off"
            spellCheck={false}
            value={filters.search}
            onChange={(e) => setFilters({ ...filters, search: e.currentTarget.value })}
          />
        </label>
        <Choice
          label="Year"
          empty="All years"
          values={options.years}
          value={filters.year}
          change={(year) => setFilters({ ...filters, year })}
        />
        <Choice
          label="Format"
          empty="All formats"
          values={options.formats}
          value={filters.format}
          change={(format) => setFilters({ ...filters, format })}
        />
        {personal && (
          <Choice
            label="Source"
            empty="All sources"
            values={options.sources}
            value={filters.source}
            change={(source) => setFilters({ ...filters, source })}
          />
        )}
        {filtered && (
          <button
            tabIndex={0}
            type="button"
            className="records-link"
            onClick={() => setFilters(clear)}
          >
            Clear filters
          </button>
        )}
      </div>
      {!!personal?.shortcuts.length && (
        <div className="records-actions">
          {personal.shortcuts.map((term) => (
            <button
              tabIndex={0}
              type="button"
              className="records-shortcut"
              key={term}
              aria-pressed={filters.search === term}
              onClick={() => {
                select('all');
                setFilters({ ...clear, search: term });
              }}
            >
              {term}
            </button>
          ))}
        </div>
      )}
      <div className="records-actions">
        <span className="mr-auto" role="status">
          {matches.length.toLocaleString()} {filtered && 'of ' + rows.length.toLocaleString()}{' '}
          {matches.length === 1 && !filtered ? 'file' : 'files'}
        </span>
        Group by
        <Choice
          label="Group by"
          values={['Category', 'Folder', 'Subfolder', 'Year', 'Format', 'Newest first']}
          value={mode}
          change={setMode}
        />
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft"
          aria-pressed={compact}
          onClick={() => setCompact(!compact)}
        >
          Compact
        </button>
      </div>
      {personal && key === 'review' && (personal.blocked || personal.report) && (
        <div className="records-actions">
          {personal.blocked && <SourceLink url={personal.blocked} label="Original message" />}
          {personal.report && (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => openFile(personal.report!)}
            >
              Separate report
            </button>
          )}
        </div>
      )}
      {!matches.length ? (
        <div className="records-actions">
          <p>{filtered ? 'No files match your filters.' : 'No files here yet.'}</p>
          {filtered && (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => setFilters(clear)}
            >
              Show all
            </button>
          )}
        </div>
      ) : (
        <Results
          key={JSON.stringify([scope, key, mode, deferred])}
          rows={matches}
          mode={mode}
          auto={matches.length <= 45 || Boolean(deferred.search.trim())}
          open={open}
          details={setPanel}
        />
      )}
      <button
        tabIndex={0}
        type="button"
        className="records-link"
        onClick={() => search.current?.focus()}
      >
        <ArrowUpIcon size={14} aria-hidden /> Back to search
      </button>
      {panel === 'guide' && catalog && (
        <RecordsGuide catalog={catalog} openFile={preview} close={close} />
      )}
      {panel === 'calculator' && calculator && (
        <RecordsCalculator
          file={calculator}
          files={files}
          readText={readText}
          openFile={openFile}
          close={close}
        />
      )}
      {typeof panel === 'object' && (
        <RecordsDetails
          key={panel.meta?.id ?? panel.file.id}
          entry={panel}
          catalog={personal}
          filters={filters}
          show={setPanel}
          openFile={preview}
          close={close}
        />
      )}
    </section>
  );
}

export function Records(props: WorkspaceProps) {
  const { files, readText } = props;
  const index = files.find((file) => file.role === 'records-index');
  const [attempt, setAttempt] = useState(0);
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: Infinity, gcTime: 0 },
        },
      }),
  );
  const indexQuery = useQuery(
    {
      queryKey: ['private', 'recordsIndex', index?.id, index?.sha256, attempt],
      enabled: Boolean(index),
      queryFn: async ({ signal }) => parseCatalog(await readText(index!, signal), index!, files),
    },
    queryClient,
  );
  if (index && indexQuery.isPending) return <p role="status">Loading records…</p>;
  const catalog = index && !indexQuery.isError ? indexQuery.data : undefined;
  return (
    <>
      {index && indexQuery.isError && (
        <JobsInlineError
          message="The records index could not be read. All files are still available."
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}
      <RecordsBrowser {...props} catalog={catalog} />
    </>
  );
}
