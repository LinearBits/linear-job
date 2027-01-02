import { useId, useMemo, useState, type ReactNode } from 'react';
import { PencilIcon, PlusIcon, SearchIcon } from 'lucide-react';
import {
  DialogStepFooter,
  DialogStepTabs,
  dialogTabPanelProps,
  useDialogTabs,
  type DialogStepTabItem,
} from '@linearbits/design/ui/DialogStudio';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import { SideSheet, SideSheetCancel } from '@jobs/shell/pipeline/SideSheet';
import { matchText } from './GuidesData';
import { columns, entries, value, type Cell, type Row, type Sheet } from './TrackerBook';
import { editedCell } from './TrackerDraft';
import type { PrivateApplication } from './privateFollowUps';

export type ShowCell = (cell: Cell | undefined) => ReactNode;
type Activity = NonNullable<PrivateApplication['history']>;

type EditorProps = {
  sheet: Sheet;
  busy: boolean;
  show: ShowCell;
  warning: ReactNode;
};

export function TrackerRecords({
  sheet,
  show,
  applications,
  editing,
  edit,
  save,
  busy,
  warning,
  today,
}: EditorProps & {
  applications: PrivateApplication[];
  editing: number | null;
  edit: (n: number | null) => void;
  save: (n: number, row: Row) => Promise<boolean>;
  today: string;
}) {
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const { rows, choices } = sheet;
  const header = rows[5];
  const apps = sheet.name === 'Applications';
  const history = useMemo(
    () => new Map(applications.map((item) => [item.row, item.history])),
    [applications],
  );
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
          <SearchIcon aria-hidden size={16} />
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
          <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={clear}>
            Clear filters
          </button>
        )}
        <span role="status">
          {visible.length} of {all.length}
        </span>
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-hue"
          onClick={() => edit(Math.max(5, ...all) + 1)}
        >
          <PlusIcon size={14} aria-hidden />
          Add {apps ? 'application' : 'record'}
        </button>
      </div>
      {apps && choices.D && (
        <div className="jt-tools" role="group" aria-label="Stage totals">
          {choices.D.map((stage) => (
            <button
              tabIndex={0}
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
          actions={
            filtered ? (
              <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={clear}>
                Show all records
              </button>
            ) : undefined
          }
        />
      ) : apps ? (
        <div className="jt-list">
          {visible.map((n) => (
            <article key={n}>
              <section>
                <button tabIndex={0} type="button" className="jt-link" onClick={() => edit(n)}>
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
                <Review
                  row={rows[n]}
                  today={today}
                  completed={history.get(n)?.at(-1)?.kind === 'done'}
                />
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
                      tabIndex={0}
                      type="button"
                      className="jobs-btn-soft"
                      aria-label={'Edit ' + value(rows[n], 'A')}
                      onClick={() => edit(n)}
                    >
                      <PencilIcon size={14} aria-hidden />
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
          history={apps ? history.get(editing) : undefined}
          busy={busy}
          warning={warning}
          show={show}
          close={() => edit(null)}
          save={async (row) => {
            if (!(await save(editing, row))) return;
            edit(null);
            if (!rows[editing]) clear();
          }}
        />
      )}
    </>
  );
}

function Review({
  row,
  today,
  completed,
}: {
  row: Row | undefined;
  today: string;
  completed: boolean;
}) {
  const due = value(row, 'E');
  if (value(row, 'D') === 'Closed') return <small>Reminders off</small>;
  if (!due) return <small>{completed ? 'Follow-up done' : 'No review date'}</small>;
  return (
    <small className={due <= today ? 'jt-due' : undefined}>
      <time dateTime={due}>
        {due < today ? 'Overdue · ' + due : due === today ? 'Due today' : 'Review ' + due}
      </time>
    </small>
  );
}

const historyLabels = {
  done: 'Completed',
  snooze: 'Snoozed',
  schedule: 'Scheduled',
  outreach: 'Outreach logged',
  close: 'Closed',
  reopen: 'Reopened',
};

function Edit({
  sheet,
  row,
  show,
  save,
  close,
  history,
  busy,
  warning,
}: EditorProps & {
  row: Row | undefined;
  history: Activity | undefined;
  save: (row: Row) => Promise<void>;
  close: () => void;
}) {
  const apps = sheet.name === 'Applications';
  const [draft, setDraft] = useState<Row>(
    () => row ?? (apps && sheet.choices.D?.includes('New') ? { D: { text: 'New' } } : {}),
  );
  const id = useId();
  const cols = columns(sheet);
  const first = ['A', 'B', 'D', 'E', 'G'];
  const fields = apps
    ? [...first.filter((c) => cols.includes(c)), ...cols.filter((c) => !first.includes(c))]
    : cols;
  const [dirty, setDirty] = useState(false);
  const [missingName, setMissingName] = useState(false);
  const useTabs = fields.length >= 6;
  const splitAt = apps ? Math.min(5, fields.length) : Math.ceil(fields.length / 2);
  const coreFields = useTabs ? fields.slice(0, splitAt) : fields;
  const extraFields = useTabs ? fields.slice(splitAt) : [];
  const tabIds = useMemo(() => ['core', 'details'] as const, []);
  const tabs = useDialogTabs(tabIds, { resetKey: `${sheet.name}:${row ? 'edit' : 'new'}` });
  const visibleFields = !useTabs ? fields : tabs.activeTab === 'core' ? coreFields : extraFields;
  const coreFilled = coreFields.filter((c) => Boolean(value(draft, c).trim())).length;
  const extraFilled = extraFields.filter((c) => Boolean(value(draft, c).trim())).length;
  const stepTabItems: readonly DialogStepTabItem<'core' | 'details'>[] = [
    {
      id: 'core',
      label: apps ? 'Overview' : 'Core',
      description: missingName ? '1 error' : `${coreFilled} of ${coreFields.length} filled`,
      status: missingName ? 'error' : value(draft, 'A').trim() ? 'complete' : 'pending',
    },
    {
      id: 'details',
      label: 'More Details',
      description: extraFilled > 0 ? `${extraFilled} of ${extraFields.length} filled` : 'Optional',
      status: extraFilled > 0 ? 'complete' : 'optional',
    },
  ];
  return (
    <SideSheet
      title={(row ? 'Edit ' : 'Add ') + (apps ? 'application' : 'record')}
      subtitle={
        apps
          ? 'Applying changes updates your private follow-up queue and reminders.'
          : 'Applying changes saves this record in your private tracker.'
      }
      onClose={close}
      dirty={dirty}
      busy={busy}
      scrollResetKey={useTabs ? tabs.activeTab : undefined}
      tabs={
        useTabs ? (
          <DialogStepTabs
            idPrefix={id}
            surface="studio"
            aria-label="Record sections"
            items={stepTabItems}
            value={tabs.activeTab}
            onChange={tabs.setActiveTab}
          />
        ) : undefined
      }
      shortcutHint={useTabs ? null : undefined}
      footer={
        useTabs ? (
          <DialogStepFooter
            stepIndex={tabs.stepIndex}
            stepCount={tabs.stepCount}
            nextStepLabel={tabs.nextTabId === 'details' ? 'More Details' : undefined}
            onBack={tabs.goBack}
            onNext={tabs.goNext}
            cancel={<SideSheetCancel />}
            leading={warning}
            formId={id}
            submitLabel="Apply changes"
            submittingLabel="Saving…"
            submitting={busy}
            allowEarlySubmit
          />
        ) : (
          <div className="jt-tools">
            {warning}
            <button
              tabIndex={busy ? -1 : 0}
              type="submit"
              form={id}
              className="jobs-btn-hue"
              disabled={busy}
            >
              {busy ? 'Saving…' : 'Apply changes'}
            </button>
            <SideSheetCancel />
          </div>
        )
      }
    >
      <form
        className="jt-form"
        id={id}
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          if (!value(draft, 'A').trim()) {
            setMissingName(true);
            if (useTabs) tabs.setActiveTab('core');
            const form = e.currentTarget;
            window.requestAnimationFrame(() =>
              form.querySelector<HTMLElement>('textarea, input, select')?.focus(),
            );
            return;
          }
          void save(draft);
        }}
      >
        {history?.length ? (
          <details className="jt-history">
            <summary>Follow-up history · {history.length}</summary>
            <ol>
              {history.toReversed().map((entry, index) => (
                <li key={index}>
                  <time dateTime={entry.on}>{entry.on}</time>
                  <span>
                    {historyLabels[entry.kind]}
                    {entry.due && ' · Review ' + entry.due}
                  </span>
                </li>
              ))}
            </ol>
          </details>
        ) : null}
        <div className="contents" {...(useTabs ? dialogTabPanelProps(id, tabs.activeTab) : {})}>
          {visibleFields.map((c) => {
            const label = value(sheet.rows[5], c);
            const cell = draft[c];
            const options = sheet.choices[c];
            const set = (text: string) => {
              if (c === 'A') setMissingName(false);
              setDirty(true);
              setDraft({ ...draft, [c]: editedCell(row?.[c], text) });
            };
            const props = {
              value: cell?.text ?? '',
              required: c === 'A' || (apps && c === 'D'),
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
                      required={props.required}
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
                    <input
                      type="date"
                      {...props}
                      disabled={apps && c === 'E' && value(draft, 'D') === 'Closed'}
                      onChange={(e) => set(e.target.value)}
                    />
                  ) : (
                    <textarea
                      {...props}
                      rows={props.value.length > 60 ? 4 : 1}
                      onChange={(e) => set(e.target.value)}
                    />
                  )}
                </label>
                {c === 'A' && missingName && <small role="alert">Enter a value for {label}.</small>}
                {apps && c === 'E' && (
                  <small>
                    {value(draft, 'D') === 'Closed'
                      ? 'Closed applications have no reminders.'
                      : history?.at(-1)?.kind === 'done' &&
                          value(row, 'D') === value(draft, 'D') &&
                          value(row, 'G') === value(draft, 'G')
                        ? 'This follow-up is done. Set a date, change the stage or add a new next step to restart reminders.'
                        : 'Leave blank to schedule the next review automatically.'}
                  </small>
                )}
                {cell?.href && <small>{show(cell)}</small>}
              </div>
            );
          })}
        </div>
      </form>
    </SideSheet>
  );
}
