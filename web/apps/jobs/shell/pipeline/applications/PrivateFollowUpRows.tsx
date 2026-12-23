import { useEffect, useId, useRef, useState } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { CalendarClockIcon, CheckIcon, Clock3Icon, LockKeyholeIcon } from 'lucide-react';
import { Button, Field, TextArea, TextInput } from '@linearbits/shared/ui/formControls';
import type { PrivateAction, PrivateItem } from '@jobs/shell/privateWorkspace/privateFollowUps';
import type { usePrivateFollowUps } from '@jobs/shell/privateWorkspace/usePrivateFollowUps';

type Workspace = ReturnType<typeof usePrivateFollowUps>;
const isDue = (item: PrivateItem) => item.timing === 'overdue' || item.timing === 'today';

// The shared views are for actionable work. Keep future and finished reminders
// accessible in Private so they can be rescheduled without re-opening a file.
export function privateQueueGroups(items: PrivateItem[]) {
  const due = items.filter(isDue);
  return {
    all: due,
    urgent: due,
    in_progress: [],
    interviews: due.filter((item) => ['Interview', 'Offer'].includes(item.stage)),
    applied: due.filter((item) => ['Applied', 'Waiting'].includes(item.stage)),
    saved: due.filter((item) => ['New', 'Verify'].includes(item.stage)),
    contacts: [],
    private: items,
  };
}

const timing = { overdue: 'Overdue', today: 'Due today', upcoming: 'Upcoming', done: 'Done' };
const eventLabel = {
  outreach: 'Outreach logged',
  snooze: 'Snoozed',
  schedule: 'Scheduled',
  done: 'Completed',
  close: 'Closed',
  reopen: 'Reopened',
};

export function PrivateFollowUpRows({
  items,
  showAll,
  canCollapse,
  workspace,
}: {
  items: PrivateItem[];
  showAll: boolean;
  canCollapse: boolean;
  workspace: Workspace;
}) {
  const [timingFilter, setTimingFilter] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const hidden = canCollapse && collapsed;
  const visible =
    showAll && timingFilter ? items.filter((item) => item.timing === timingFilter) : items;
  const [lastRow, setLastRow] = useState<number>();
  const [notice, setNotice] = useState('');
  async function save(row: number, action: PrivateAction) {
    if (workspace.busy) return false;
    setLastRow(row);
    setNotice('');
    const saved = await workspace.act(row, action);
    const notices: Record<string, string> = {
      done: 'Reminder completed.',
      snooze: 'Reminder snoozed for three days.',
      outreach: 'Outreach logged. Your next review is in five days.',
      schedule: 'Reminder saved.',
      close: 'Application closed.',
      reopen: 'Application reopened.',
    };
    if (saved) setNotice(notices[action.kind] ?? 'Reminder updated.');
    return saved;
  }
  const failure = workspace.error && (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-bad">
      {workspace.error}
      <Button size="xs" disabled={workspace.busy} onClick={workspace.retry}>
        Reload private reminders
      </Button>
    </div>
  );
  return (
    <>
      {notice && (
        <p role="status" className="text-ink2">
          {notice}
        </p>
      )}
      {(hidden || !visible.some((item) => item.row === lastRow)) && failure}
      {items.length > 0 ? (
        <section
          aria-label="Private reminders"
          className="grid min-w-0 gap-2"
          aria-busy={workspace.busy}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ink2">
            <h3 className="inline-flex items-center gap-1 font-medium text-ink">
              <LockKeyholeIcon className="size-3.5" aria-hidden /> Private
            </h3>
            <span>Only you can see these in Jobs.</span>
            {canCollapse && (
              <Button
                size="xs"
                className="sm:ml-auto"
                aria-expanded={!hidden}
                onClick={() => setCollapsed(!collapsed)}
              >
                {hidden ? 'Show' : 'Hide'} private reminders · {items.length}
              </Button>
            )}
            {showAll && (
              <select
                className="max-w-full rounded-md border border-edge bg-panel px-2 py-1 text-ink focus-visible:ring-2 focus-visible:ring-accent/70 sm:ml-auto"
                aria-label="Filter private reminders"
                value={timingFilter}
                onChange={(event) => setTimingFilter(event.target.value)}
              >
                <option value="">All reminders · {items.length}</option>
                {Object.entries(timing).map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label} · {items.filter((item) => item.timing === kind).length}
                  </option>
                ))}
              </select>
            )}
          </div>
          {showAll && (
            <p className="text-ink2">
              Log outreach schedules a review in five days without sending a message. Done pauses
              reminders until you set a date or change the stage or next step.
            </p>
          )}
          {!visible.length && (
            <div className="flex flex-wrap items-center gap-2 text-ink2">
              <p role="status">No matching reminders.</p>
              <Button size="xs" onClick={() => setTimingFilter('')}>
                Clear filter
              </Button>
            </div>
          )}
          <ul
            hidden={hidden || !visible.length}
            className="min-w-0 divide-y divide-[var(--jobs-hairline)] rounded-lg border border-edge"
          >
            {visible.map((item) => (
              <li key={item.row} className="grid min-w-0 gap-2 px-3 py-3 [overflow-wrap:anywhere]">
                <PrivateRow
                  item={item}
                  busy={workspace.busy}
                  save={(action) => save(item.row, action)}
                />
                {lastRow === item.row && workspace.busy && <p role="status">Saving reminder…</p>}
                {lastRow === item.row && !hidden && failure}
              </li>
            ))}
          </ul>
        </section>
      ) : showAll ? (
        <p role="status" className="py-6 text-center text-ink3">
          No open applications in your private tracker.
        </p>
      ) : null}
    </>
  );
}

function PrivateRow({
  item,
  busy,
  save,
}: {
  item: PrivateItem;
  busy: boolean;
  save: (action: PrivateAction) => Promise<boolean>;
}) {
  const title = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const date = useRef<HTMLInputElement>(null);
  const [draft, edit] = useState<{ base: PrivateItem; due: string; nextStep: string } | null>(null);
  // A refresh can replace the hook's revision while an editor remains open.
  // Never use that newer revision to overwrite a changed reminder.
  const stale =
    draft &&
    (draft.base.due !== item.due ||
      draft.base.nextStep !== item.nextStep ||
      draft.base.stage !== item.stage ||
      draft.base.history.length !== item.history.length);
  const latest = item.history.at(-1);
  const editing = !!draft;
  useEffect(() => {
    if (editing) date.current?.focus();
  }, [editing]);

  function cancel() {
    edit(null);
    trigger.current?.focus();
  }

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 id={title} className="min-w-0 text-[13px] font-semibold text-ink">
          {[item.title, item.company].filter(Boolean).join(' · ')}
        </h4>
        <span
          className={item.timing === 'overdue' ? 'font-medium text-bad' : 'font-medium text-ink2'}
        >
          {timing[item.timing]}
          {item.timing === 'overdue' && item.overdueDays && item.overdueDays > 0
            ? ` (${item.overdueDays}d)`
            : ''}
          {item.due && (
            <>
              {' '}
              ·{' '}
              <time dateTime={item.due} className="tabular-nums">
                {item.due}
              </time>
            </>
          )}
        </span>
      </div>
      <div className="grid gap-1">
        <p className="text-ink2">
          {[item.stage, item.priority, item.contact].filter(Boolean).join(' · ')}
        </p>
        {!editing && item.nextStep && (
          <p className="whitespace-pre-wrap text-[13px] text-ink">{item.nextStep}</p>
        )}
        {latest && (
          <p className="text-ink3">
            {eventLabel[latest.kind]} · {latest.on}
          </p>
        )}
      </div>
      <div role="group" aria-labelledby={title} className="flex flex-wrap items-center gap-1.5">
        <Button
          ref={trigger}
          size="xs"
          disabled={busy}
          aria-expanded={editing}
          onClick={() =>
            editing ? cancel() : edit({ base: item, due: item.due, nextStep: item.nextStep })
          }
        >
          <CalendarClockIcon className="size-3.5" aria-hidden />
          {item.timing === 'done' ? 'Schedule' : 'Edit reminder'}
        </Button>
        {!editing && (
          <>
            <Button
              size="xs"
              variant="quiet"
              disabled={busy}
              title="Schedule a review in five days without sending a message"
              onClick={() => void save({ kind: 'outreach' })}
            >
              Log outreach
            </Button>
            {isDue(item) && (
              <Button
                size="xs"
                variant="quiet"
                disabled={busy}
                onClick={() => void save({ kind: 'snooze' })}
              >
                <Clock3Icon className="size-3.5" aria-hidden /> Snooze 3d
              </Button>
            )}
            {item.timing !== 'done' && (
              <Button
                size="xs"
                variant="primary"
                disabled={busy}
                onClick={() => void save({ kind: 'done' })}
              >
                <CheckIcon className="size-3.5" aria-hidden /> Done
              </Button>
            )}
          </>
        )}
      </div>
      {draft && (
        <form
          aria-labelledby={title}
          autoComplete="off"
          className="grid min-w-0 gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            if (stale || !draft.due) return;
            if (await save({ kind: 'schedule', due: draft.due, nextStep: draft.nextStep }))
              cancel();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            event.stopPropagation();
            if (!busy) cancel();
          }}
        >
          <div className="grid min-w-0 items-start gap-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <Field label="Review date">
              <TextInput
                type="date"
                ref={date}
                required
                disabled={busy}
                max="9999-12-31"
                value={draft.due}
                onChange={(e) => edit({ ...draft, due: e.target.value })}
              />
            </Field>
            <Field label="Next step">
              <TextArea
                rows={2}
                maxLength={32767}
                spellCheck={false}
                disabled={busy}
                value={draft.nextStep}
                onChange={(e) => edit({ ...draft, nextStep: e.target.value })}
              />
            </Field>
          </div>
          {stale && (
            <p role="alert" className="text-bad">
              This reminder changed elsewhere. Copy any edits, then cancel and reopen the reminder.
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="xs"
              type="submit"
              variant="primary"
              disabled={busy || !!stale || !draft.due}
            >
              Save reminder
            </Button>
            <Button size="xs" variant="quiet" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
            <Button
              size="xs"
              variant="danger"
              className="sm:ml-auto"
              disabled={busy || !!stale}
              onClick={() => {
                void requestConfirm({
                  title: 'Close application?',
                  body: 'Close this application and stop its reminders?',
                  confirmLabel: 'Close application',
                }).then((accepted) => {
                  if (accepted) void save({ kind: 'close' });
                });
              }}
            >
              Close application
            </Button>
          </div>
        </form>
      )}
    </>
  );
}
