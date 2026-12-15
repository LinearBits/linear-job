import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Circle,
  ClipboardCheck,
  ExternalLink,
  MailCheck,
  Sparkles,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { Skeleton } from '@linearbits/design/components';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  listInterviewLoops,
  updateInterviewPrepNote,
  type InterviewLoopApp,
  type InterviewPrepNoteRecord,
  type PrepChecklistItem,
} from '@jobs/shell/jobs/data/featuresApi';
import { formatShortDate } from '@jobs/lib/format';
import '../playCards.css';

const DEFAULT_CHECKLIST = (roundType: string): PrepChecklistItem[] =>
  roundType === 'system_design'
    ? [
        { id: 'sd-scope', label: 'Clarify traffic/QPS, SLAs & data model', done: false },
        { id: 'sd-capacity', label: 'Estimate QPS, storage & bandwidth math', done: false },
        { id: 'sd-bottlenecks', label: 'Review failure modes & caching trade-offs', done: false },
      ]
    : roundType === 'behavioral' || roundType === 'hiring_manager'
      ? [
          { id: 'bh-star', label: 'Prepare 4 quantified STAR stories', done: false },
          { id: 'bh-questions', label: 'Draft 3 team & roadmap questions', done: false },
        ]
      : [
          { id: 'tech-patterns', label: 'Review core patterns & Big-O bounds', done: false },
          { id: 'tech-edges', label: 'Practice edge-case narration aloud', done: false },
        ];

function checklistOf(note: InterviewPrepNoteRecord): PrepChecklistItem[] {
  return note.prepChecklist && note.prepChecklist.length > 0
    ? note.prepChecklist
    : DEFAULT_CHECKLIST(note.roundType);
}

export function InterviewLoopsPanel() {
  const { push } = useToast();
  const [loops, setLoops] = useState<InterviewLoopApp[] | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const loadSeq = useRef(0);
  const [loadFailed, setLoadFailed] = useState(false);
  // Checklist saves still out. A reload landing meanwhile may have been read
  // before them and would untick what is on screen; each save reloads after.
  const savesOut = useRef(0);

  const load = () => {
    const seq = ++loadSeq.current;
    setLoadFailed(false);
    void listInterviewLoops().then((rows) => {
      if (seq !== loadSeq.current || savesOut.current > 0) return;
      // A failed reload keeps the loops on screen; a failed first read says so.
      if (rows) setLoops(rows);
      else setLoadFailed(true);
    });
  };

  const markBusy = (key: string, on: boolean) =>
    setBusy((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const putNote = (next: InterviewPrepNoteRecord) =>
    setLoops(
      (current) =>
        current?.map((loop) =>
          loop.notes?.some((note) => note.id === next.id)
            ? { ...loop, notes: loop.notes.map((note) => (note.id === next.id ? next : note)) }
            : loop,
        ) ?? current,
    );

  useEffect(() => {
    load();
  }, []);

  if (loops === null) {
    if (loadFailed) {
      return <JobsInlineError message="Could not load your interview loops." onRetry={load} />;
    }
    return (
      <div className="jobs-card p-3" role="status" aria-label="Loading interview loops">
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  // A role with no logged rounds is already listed under "In interview stage";
  // this panel holds only the loops that have round checklists to work through.
  const withRounds = loops.filter((loop) => (loop.notes?.length ?? 0) > 0);
  if (withRounds.length === 0) return null;

  // The round's whole list is saved, so one save at a time per round, built
  // from what is on screen: a second tick never resends the first as undone.
  const toggleItem = async (note: InterviewPrepNoteRecord, itemId: string) => {
    if (busy.has(note.id)) return;
    const nextList = checklistOf(note).map((it) =>
      it.id === itemId ? { ...it, done: !it.done } : it,
    );
    markBusy(note.id, true);
    putNote({ ...note, prepChecklist: nextList });
    savesOut.current += 1;
    const res = await updateInterviewPrepNote(note.id, { prepChecklist: nextList });
    savesOut.current -= 1;
    markBusy(note.id, false);
    if (!res.ok) {
      putNote(note);
      push(res.error || 'Could not update checklist item.', 'bad');
    }
    load();
  };

  const markThankYouSent = async (note: InterviewPrepNoteRecord) => {
    const key = `${note.id}:ty`;
    markBusy(key, true);
    const res = await updateInterviewPrepNote(note.id, {
      thankYouSentAt: new Date().toISOString(),
    });
    markBusy(key, false);
    if (!res.ok) {
      push(res.error || 'Could not update thank-you status.', 'bad');
      return;
    }
    push('Thank-you note marked as sent.', 'good');
    load();
  };

  return (
    <section aria-labelledby="interview-loops-title" data-hue="violet" className="jobs-play">
      <div className="jobs-play__band">
        <span aria-hidden className="jobs-play-tile">
          <ClipboardCheck className="h-4 w-4" strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="interview-loops-title" className="truncate text-[13px] font-semibold text-ink">
            Round prep
          </h3>
        </div>
        <span className="inline-grid h-6 min-w-6 place-items-center rounded-full border border-[var(--jh-line)] bg-[var(--jh-soft)] px-2 text-[length:var(--fs-2xs)] font-bold tabular-nums text-[var(--jh-ink)]">
          {withRounds.length}
        </span>
      </div>

      <div className="jobs-play__body grid divide-y divide-[var(--jobs-hairline)] text-[length:var(--fs-xs)]">
        {withRounds.map((loop) => (
          <div key={loop.applicationId} className="grid gap-2 px-3 py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`${JOBS_PATHS.pipeline}?app=${encodeURIComponent(loop.applicationId)}`}
                    className="text-[13px] font-semibold text-ink hover:underline"
                  >
                    {loop.roleTitle} · {loop.company}
                  </Link>
                  {loop.nextRoundAt ? (
                    <span className="rounded-full bg-[var(--jh-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--jh-ink)]">
                      Next: {formatShortDate(loop.nextRoundAt)}
                    </span>
                  ) : null}
                  {loop.thankYouPendingCount > 0 ? (
                    <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-medium text-warn">
                      {loop.thankYouPendingCount} thank-you pending
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 text-ink3">{loop.readinessSummary}</p>
              </div>
              <Link
                to={`${JOBS_PATHS.mockInterviews}?applicationId=${encodeURIComponent(loop.applicationId)}`}
                className="jobs-btn-soft h-7 px-2.5 text-[11px]"
              >
                Practice
              </Link>
            </div>

            {loop.notes && loop.notes.length > 0 ? (
              <div className="grid gap-2">
                {loop.notes.map((note) => {
                  const list = checklistOf(note);
                  const needsThankYou =
                    !note.thankYouSentAt &&
                    (note.outcome !== 'upcoming' ||
                      (note.scheduledAt && Date.parse(note.scheduledAt) < Date.now()));
                  return (
                    <div
                      key={note.id}
                      className="grid gap-1 rounded-lg bg-[var(--jobs-muted-fill)] px-2.5 py-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-ink">
                          {note.roundName} ({note.roundType.replace('_', ' ')})
                        </span>
                        {note.thankYouSentAt ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-good">
                            <MailCheck className="h-3 w-3" aria-hidden />
                            Thank-you sent {formatShortDate(note.thankYouSentAt)}
                          </span>
                        ) : needsThankYou ? (
                          <Button
                            size="xs"
                            variant="quiet"
                            disabled={busy.has(`${note.id}:ty`)}
                            onClick={() => void markThankYouSent(note)}
                          >
                            <MailCheck className="h-3 w-3" aria-hidden />
                            Mark thank-you sent
                          </Button>
                        ) : null}
                      </div>
                      <ul className="grid gap-0.5 sm:grid-cols-2">
                        {list.map((item) => (
                          <li key={item.id}>
                            <button
                              type="button"
                              disabled={busy.has(note.id)}
                              aria-pressed={item.done}
                              onClick={() => void toggleItem(note, item.id)}
                              className={cn(
                                'flex w-full items-center gap-2 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-panel',
                                item.done ? 'text-ink3 line-through' : 'text-ink2',
                              )}
                            >
                              {item.done ? (
                                <CheckCircle2
                                  className="h-3.5 w-3.5 shrink-0 text-good"
                                  aria-hidden
                                />
                              ) : (
                                <Circle className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                              )}
                              <span>{item.label}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {loop.recommendedProblems.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--jobs-hairline)] pt-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink3">
                  <Sparkles className="h-3 w-3" aria-hidden />
                  Drills
                </span>
                {loop.recommendedProblems.map((prob) => (
                  <a
                    key={prob.problemId}
                    href={prob.path}
                    className="inline-flex items-center gap-1 rounded-full border border-edge bg-panel px-2 py-0.5 text-[11px] font-medium text-ink2 hover:border-edge2 hover:text-ink"
                  >
                    {prob.title}
                    <ExternalLink className="h-2.5 w-2.5 opacity-60" aria-hidden />
                  </a>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
