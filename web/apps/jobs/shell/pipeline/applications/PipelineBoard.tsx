import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import { Archive, MoveDown } from 'lucide-react';
import { StageDot } from './StageDot';
import { cn } from '@/lib/utils/cn';
import { useMediaQuery } from '@/lib/utils/useMediaQuery';
import { rovingKeyDown } from '@/lib/utils/rovingFocus';
import type { Application, ApplicationCounts } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import {
  PIPELINE_STAGES,
  stageOf,
  type PipelineStage,
  type PipelineStageId,
} from '@jobs/shell/hub/applications/pipelineMeta';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { ApplicationCard, MOVE_HINT_ID } from './ApplicationCard';
import type { ApplicationMailIndex } from './useApplicationMail';

export interface StageCount {
  shown: number;
  total: number;
}

/** Column totals: the server aggregate when it applies, else the loaded rows. */
export function stageCounts(
  rows: readonly Application[],
  counts: ApplicationCounts | undefined,
): Record<PipelineStageId, StageCount> {
  const result = Object.fromEntries(
    PIPELINE_STAGES.map((stage) => [stage.id, { shown: 0, total: 0 }]),
  ) as Record<PipelineStageId, StageCount>;
  for (const app of rows) result[stageOf(app.status).id].shown += 1;
  for (const stage of PIPELINE_STAGES) {
    const server = counts
      ? stage.statuses.reduce((sum, status) => sum + (counts[status] ?? 0), 0)
      : null;
    result[stage.id].total = Math.max(server ?? 0, result[stage.id].shown);
  }
  return result;
}

function StageColumn({
  stage,
  stageIndex,
  stageCount,
  apps,
  interviews,
  mail,
  count,
  selectedId,
  draggingId,
  canMove,
  canDrag,
  dropActive,
  onOpen,
  onStep,
  onAIApply,
  aiApplyProLocked = false,
  onSnooze,
  aiQueuedAppIds,
  aiApplyingAppId,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  stage: PipelineStage;
  stageIndex: number;
  stageCount: number;
  apps: Application[];
  interviews: ReadonlyMap<string, InterviewEvent> | undefined;
  mail: ApplicationMailIndex | undefined;
  count: StageCount;
  selectedId: string | null;
  draggingId: string | null;
  canMove: boolean;
  /** Cards drag between columns on wide screens; on phones the ⋯ menu moves them. */
  canDrag: boolean;
  dropActive: boolean;
  onOpen: (id: string) => void;
  onStep: (app: Application, direction: -1 | 1) => void;
  onAIApply?: ((app: Application) => void) | undefined;
  aiApplyProLocked?: boolean;
  onSnooze?: ((app: Application, days: number) => void) | undefined;
  aiQueuedAppIds?: ReadonlySet<string> | undefined;
  aiApplyingAppId?: string | null | undefined;
  onDragStart: (event: DragEvent<HTMLElement>, id: string) => void;
  onDragEnd: () => void;
  onDragOver: (stage: PipelineStageId | null) => void;
  onDrop: (stage: PipelineStage) => void;
}) {
  const headingId = `pipeline-stage-${stage.id}`;
  const [shown, setShown] = useState(20);
  return (
    <section
      aria-labelledby={headingId}
      data-stage={stage.id}
      data-hue={stage.hue}
      onDragOver={(event) => {
        if (!draggingId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        onDragOver(stage.id);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onDragOver(null);
      }}
      onDrop={(event) => {
        event.preventDefault();
        onDrop(stage);
      }}
      data-drop={dropActive || undefined}
      className="jobs-stage-col flex min-w-0 flex-col md:min-h-[max(16rem,calc(100dvh-14rem))]"
    >
      <StageHeader stage={stage} headingId={headingId} count={count} />
      <div
        className="flex max-h-[65dvh] min-h-0 flex-col gap-2 overflow-x-hidden overflow-y-auto overscroll-contain p-2"
        tabIndex={0}
        role="group"
        aria-label={`Scroll ${stage.label} applications`}
      >
        {apps.length === 0 ? (
          <EmptyColumn label={stage.label} hint={stage.hint} dropping={Boolean(draggingId)} />
        ) : (
          <ul className="flex flex-col gap-2" aria-label={`${stage.label} applications`}>
            {apps.slice(0, shown).map((app) => (
              <ApplicationCard
                key={app.id}
                app={app}
                stageIndex={stageIndex}
                stageCount={stageCount}
                interview={interviews?.get(app.id)}
                mail={mail?.get(app.id)}
                selected={selectedId === app.id}
                dragging={draggingId === app.id}
                canMove={canMove}
                canDrag={canDrag}
                onOpen={onOpen}
                onStep={onStep}
                onAIApply={onAIApply}
                aiApplyProLocked={aiApplyProLocked}
                onSnooze={onSnooze}
                aiQueued={Boolean(aiQueuedAppIds?.has(app.id))}
                aiApplying={aiApplyingAppId === app.id}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
              />
            ))}
          </ul>
        )}
        {apps.length > shown && (
          <button
            type="button"
            className="jobs-btn-soft shrink-0 justify-center"
            onClick={() => setShown((value) => value + 20)}
          >
            Show {Math.min(20, apps.length - shown)} more in {stage.label} ({apps.length - shown}{' '}
            remaining)
          </button>
        )}
      </div>
    </section>
  );
}

function StageHeader({
  stage,
  headingId,
  count,
}: {
  stage: PipelineStage;
  headingId?: string;
  count?: StageCount;
}) {
  return (
    <header className="jobs-stage-col__head" title={stage.hint}>
      <StageDot stage={stage.id} />
      <h3 id={headingId} className="truncate text-[13px] font-semibold tracking-[-0.01em] text-ink">
        {stage.label}
      </h3>
      {count ? (
        <span
          className="ml-auto shrink-0 rounded border border-[var(--jobs-hairline)] bg-panel px-1.5 text-[length:var(--fs-xs)] tabular-nums text-ink2"
          title={
            count.total > count.shown
              ? `${count.shown} loaded of ${count.total} in this stage`
              : `${count.total} in this stage`
          }
        >
          {count.total > count.shown ? `${count.shown} of ${count.total}` : count.total}
        </span>
      ) : null}
    </header>
  );
}

function EmptyColumn({
  label,
  hint,
  dropping,
}: {
  label: string;
  hint: string;
  dropping: boolean;
}) {
  return (
    <p
      className={cn(
        'flex min-h-24 flex-1 flex-col items-center justify-center gap-1.5 rounded-md border border-dashed px-2 py-6 text-center text-[length:var(--fs-xs)] transition-colors',
        dropping ? 'border-edge2 text-ink2' : 'border-[var(--jobs-hairline)] text-ink3',
      )}
    >
      {dropping ? <MoveDown className="h-4 w-4" aria-hidden /> : null}
      {dropping ? `Drop to move to ${label}` : hint}
    </p>
  );
}

/** The three active columns shown on a new board. */
export function BoardPreview() {
  return (
    <div aria-hidden className="hidden grid-cols-3 gap-3 md:grid">
      {PIPELINE_STAGES.filter((stage) => stage.id !== 'saved' && stage.id !== 'closed').map(
        (stage) => (
          <div
            key={stage.id}
            data-hue={stage.hue}
            className="jobs-stage-col flex min-h-56 flex-col md:min-h-[max(14rem,calc(100dvh-30rem))]"
          >
            <StageHeader stage={stage} />
            <div className="flex flex-1 flex-col gap-2 p-2">
              <div className="h-14 rounded-md border border-[var(--jobs-hairline)] bg-panel" />
              <div className="h-14 rounded-md border border-[var(--jobs-hairline)] bg-panel opacity-60" />
            </div>
          </div>
        ),
      )}
    </div>
  );
}

/**
 * The applications board: active stage columns on wide screens, a stage switcher
 * over one list on phones. Cards move by drag, by Shift+←/→, or from the detail.
 */
export function PipelineBoard({
  showPeripheral = false,
  preferredStage,
  onTogglePeripheral,
  applications,
  interviews,
  mail,
  counts,
  selectedId,
  canMove,
  onOpen,
  onMoveToStage,
  onAIApply,
  aiApplyProLocked = false,
  onSnooze,
  aiQueuedAppIds,
  aiApplyingAppId,
}: {
  showPeripheral?: boolean;
  preferredStage?: PipelineStageId | undefined;
  onTogglePeripheral?: () => void;
  applications: Application[];
  interviews?: ReadonlyMap<string, InterviewEvent>;
  /** Mail activity per application id; a card with mail shows a badge. */
  mail?: ApplicationMailIndex | undefined;
  counts: ApplicationCounts | undefined;
  selectedId: string | null;
  canMove: boolean;
  onOpen: (id: string) => void;
  onMoveToStage: (app: Application, stage: PipelineStage) => void;
  onAIApply?: ((app: Application) => void) | undefined;
  aiApplyProLocked?: boolean;
  /** Hides a card until later (this device only); absent for read-only viewers. */
  onSnooze?: ((app: Application, days: number) => void) | undefined;
  aiQueuedAppIds?: ReadonlySet<string>;
  aiApplyingAppId?: string | null;
}) {
  const [localPeripheral, setLocalPeripheral] = useState(showPeripheral);
  const expanded = onTogglePeripheral ? showPeripheral : localPeripheral;
  const stages = PIPELINE_STAGES.filter(
    (stage) => expanded || (stage.id !== 'saved' && stage.id !== 'closed'),
  );
  const wide = useMediaQuery('(min-width: 768px)');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropStage, setDropStage] = useState<PipelineStageId | null>(null);
  // The stage a phone reader picked, and the stage filter it was picked under: a
  // new filter from the command row wins, but a tab tapped under a filter sticks.
  const [mobilePick, setMobilePick] = useState<{
    id: PipelineStageId;
    under: PipelineStageId | undefined;
  } | null>(null);
  const mobileStage = mobilePick && mobilePick.under === preferredStage ? mobilePick.id : null;
  const rootRef = useRef<HTMLDivElement>(null);

  const byStage = useMemo(() => {
    const map = new Map<PipelineStageId, Application[]>(
      PIPELINE_STAGES.map((stage) => [stage.id, []]),
    );
    for (const app of applications) map.get(stageOf(app.status).id)?.push(app);
    return map;
  }, [applications]);
  const totals = useMemo(() => stageCounts(applications, counts), [applications, counts]);

  const onDragStart = useCallback((event: DragEvent<HTMLElement>, id: string) => {
    // Firefox cancels a drag whose dataTransfer is empty.
    event.dataTransfer.setData('text/plain', id);
    event.dataTransfer.effectAllowed = 'move';
    setDraggingId(id);
  }, []);
  const onDragEnd = useCallback(() => {
    setDraggingId(null);
    setDropStage(null);
  }, []);

  const onStep = useCallback(
    (app: Application, direction: -1 | 1) => {
      const index = PIPELINE_STAGES.findIndex((stage) => stage.id === stageOf(app.status).id);
      const next = PIPELINE_STAGES[index + direction];
      if (!next) return;
      if (!onTogglePeripheral && (next.id === 'saved' || next.id === 'closed'))
        setLocalPeripheral(true);
      onMoveToStage(app, next);
      requestAnimationFrame(() => {
        const board = rootRef.current;
        if (
          !board ||
          (document.activeElement !== document.body && !board.contains(document.activeElement))
        )
          return;
        const moved = board.querySelector<HTMLElement>(
          `[data-application-id="${CSS.escape(app.id)}"]`,
        );
        const fallback = board.querySelector<HTMLElement>(
          '[role="tab"][aria-selected="true"], [data-stage-scroller]',
        );
        (moved ?? fallback)?.focus();
      });
    },
    [onMoveToStage, onTogglePeripheral],
  );

  const onDrop = (stage: PipelineStage) => {
    const app = applications.find((row) => row.id === draggingId);
    setDraggingId(null);
    setDropStage(null);
    if (app && stageOf(app.status).id !== stage.id) onMoveToStage(app, stage);
  };

  const columnProps = (stage: PipelineStage, stageIndex: number) => ({
    stage,
    stageIndex,
    stageCount: PIPELINE_STAGES.length,
    apps: byStage.get(stage.id) ?? [],
    interviews,
    mail,
    count: totals[stage.id],
    selectedId,
    draggingId,
    canMove,
    canDrag: canMove && wide,
    dropActive: dropStage === stage.id,
    onOpen,
    onStep,
    onAIApply,
    aiApplyProLocked,
    onSnooze,
    aiQueuedAppIds,
    aiApplyingAppId,
    onDragStart,
    onDragEnd,
    onDragOver: setDropStage,
    onDrop,
  });

  const hint = (
    <p id={MOVE_HINT_ID} className="sr-only">
      Press Shift and the right or left arrow to move this application to the next or previous
      stage.
    </p>
  );

  const visibilityControl = (
    <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
      <p className="text-[length:var(--fs-xs)] text-ink3">
        {expanded ? 'All stages' : 'Applied, Interviewing and Offer'}
      </p>
      <button
        type="button"
        className="jobs-btn-soft"
        aria-pressed={expanded}
        onClick={onTogglePeripheral ?? (() => setLocalPeripheral((value) => !value))}
      >
        <Archive className="h-3.5 w-3.5" aria-hidden />
        {expanded ? 'Hide Saved & Closed' : 'Show Saved & Closed'}
        <span className="tabular-nums text-ink3">{totals.saved.total + totals.closed.total}</span>
      </button>
    </div>
  );

  // Until the reader picks a stage, show the first one that holds cards.
  const active =
    stages.find((stage) => stage.id === mobileStage) ??
    stages.find((stage) => stage.id === preferredStage) ??
    stages.find((stage) => (byStage.get(stage.id)?.length ?? 0) > 0) ??
    stages[0]!;
  const stageRow = useRef<HTMLDivElement>(null);
  useScrollRow(
    stageRow,
    wide
      ? preferredStage && { selector: '[data-stage="' + preferredStage + '"]', key: preferredStage }
      : { selector: '[aria-selected="true"]', key: active.id },
  );

  if (wide) {
    return (
      <div ref={rootRef} className="min-w-0 pb-1">
        {hint}
        {visibilityControl}
        <div
          ref={stageRow}
          role="group"
          aria-label="Scrollable tracker stages"
          data-stage-scroller
          tabIndex={0}
          className="grid items-stretch gap-3 overflow-x-auto overscroll-x-contain pb-2 focus-visible:outline-accent"
          style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(min(14rem, 100%), 1fr))` }}
        >
          {stages.map((stage) => (
            <StageColumn key={stage.id} {...columnProps(stage, PIPELINE_STAGES.indexOf(stage))} />
          ))}
        </div>
      </div>
    );
  }

  const activeIndex = Math.max(
    0,
    PIPELINE_STAGES.findIndex((stage) => stage.id === active.id),
  );
  return (
    <div ref={rootRef} className="flex min-w-0 flex-col gap-3">
      {hint}
      {visibilityControl}
      <div
        ref={stageRow}
        role="tablist"
        aria-label="Tracker stage"
        onKeyDown={(event) => rovingKeyDown(event, '[role="tab"]', { orientation: 'horizontal' })}
        style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(max-content, 1fr))` }}
        className="grid min-w-0 gap-0.5 overflow-x-auto border-b border-[var(--jobs-hairline)]"
      >
        {stages.map((stage) => {
          const selected = stage.id === active.id;
          return (
            <button
              key={stage.id}
              type="button"
              role="tab"
              id={`pipeline-mobile-tab-${stage.id}`}
              aria-selected={selected}
              aria-controls="pipeline-mobile-panel"
              tabIndex={selected ? 0 : -1}
              data-hue={stage.hue}
              onClick={() => setMobilePick({ id: stage.id, under: preferredStage })}
              className={cn(
                'flex flex-col items-center gap-0.5 border-b-2 border-transparent px-2 py-1.5 text-[length:var(--fs-2xs)] font-medium transition-colors',
                selected ? 'border-accent text-ink' : 'text-ink3 hover:text-ink',
              )}
            >
              <span className="flex max-w-full items-center gap-1">
                <StageDot stage={stage.id} />
                <span className="whitespace-nowrap">{stage.label}</span>
              </span>
              <span className="tabular-nums">{totals[stage.id].total}</span>
            </button>
          );
        })}
      </div>
      <div
        id="pipeline-mobile-panel"
        role="tabpanel"
        aria-labelledby={`pipeline-mobile-tab-${active.id}`}
      >
        <StageColumn {...columnProps(active, activeIndex)} />
      </div>
    </div>
  );
}
