import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ActivityIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BotIcon,
  ChevronRightIcon,
  EyeIcon,
  InboxIcon,
  KanbanIcon,
  PanelRightCloseIcon,
  PinIcon,
  PinOffIcon,
  SparklesIcon,
  StickyNoteIcon,
  XIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { useActiveApplicationsCount, useInboxUnread } from '@jobs/shell/pipeline';
import { useJobsStudio } from './JobsStudioContext';
import { MAX_RIGHT_WIDTH, MIN_RIGHT_WIDTH, type StudioRightTab } from './studioStore';
import { useDockResize } from './useDockResize';

const RIGHT_TABS: ReadonlyArray<{
  id: StudioRightTab;
  label: string;
  ariaLabel?: string;
  icon: typeof EyeIcon;
}> = [
  { id: 'inspector', label: 'Inspector', icon: EyeIcon },
  { id: 'pulse', label: 'Pulse', icon: ActivityIcon },
  { id: 'pins', label: 'Pinned', ariaLabel: 'Pinned & notes', icon: PinIcon },
];

function PulseCard({
  id,
  title,
  summary,
  collapsed,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  summary?: string | undefined;
  collapsed: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-edge bg-panel2/40">
      <button
        tabIndex={0}
        type="button"
        aria-expanded={!collapsed}
        onClick={() => onToggle(id)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <ChevronRightIcon
            className={cn('h-3.5 w-3.5 text-ink3 transition-transform', !collapsed && 'rotate-90')}
            aria-hidden
          />
          {title}
        </span>
        {summary ? <span className="text-[11px] font-medium text-ink3">{summary}</span> : null}
      </button>
      {!collapsed ? <div className="border-t border-edge/70 px-3 py-2.5">{children}</div> : null}
    </section>
  );
}

function RightRailBody({
  isDrawer,
  onCloseDrawer,
}: {
  isDrawer: boolean;
  onCloseDrawer?: () => void;
}) {
  const {
    prefs,
    setRightTab,
    toggleRightOpen,
    inspector,
    clearInspector,
    movePin,
    unpinItem,
    togglePulseWidget,
    setScratchpad,
  } = useJobsStudio();
  const baseId = useId();
  // Draft locally and persist on a debounce: every keystroke used to rewrite
  // localStorage and re-render the whole Jobs shell through the studio context.
  const [scratchDraft, setScratchDraft] = useState(prefs.scratchpad);
  const pendingScratch = useRef<string | null>(null);
  const scratchTimer = useRef<number | null>(null);
  useEffect(() => {
    if (pendingScratch.current === null) setScratchDraft(prefs.scratchpad);
  }, [prefs.scratchpad]);
  const flushScratch = useCallback(() => {
    if (scratchTimer.current !== null) {
      window.clearTimeout(scratchTimer.current);
      scratchTimer.current = null;
    }
    if (pendingScratch.current !== null) {
      const text = pendingScratch.current;
      pendingScratch.current = null;
      setScratchpad(text);
    }
  }, [setScratchpad]);
  useEffect(() => flushScratch, [flushScratch]);
  const activeApps = useActiveApplicationsCount();
  const unreadInbox = useInboxUnread();
  const companion = useCompanionBridge();

  const rightPins = prefs.pins;

  const companionStatus = !companion.state.installed
    ? 'Not installed'
    : !companion.state.connected
      ? 'Needs pairing'
      : companion.state.aiApplyBusy
        ? 'Applying now'
        : 'Connected';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header + Tabs */}
      <div className="shrink-0 border-b border-edge px-2.5 pt-2">
        <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-[12px] font-semibold text-ink2">Right dock</h2>
          <button
            tabIndex={0}
            type="button"
            onClick={() => (isDrawer ? onCloseDrawer?.() : toggleRightOpen())}
            aria-label="Close the right dock"
            title="Close the right dock"
            className={cn(
              'grid place-items-center rounded-md text-ink3 hover:bg-panel2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
              isDrawer ? 'size-10' : 'size-7',
            )}
          >
            {isDrawer ? (
              <XIcon className="h-3.5 w-3.5" />
            ) : (
              <PanelRightCloseIcon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Right dock panels"
          className="grid grid-cols-3 gap-1 pb-2"
          onKeyDown={(e) => {
            const idx = RIGHT_TABS.findIndex((t) => t.id === prefs.rightTab);
            const target =
              e.key === 'ArrowRight'
                ? RIGHT_TABS[(idx + 1) % RIGHT_TABS.length]
                : e.key === 'ArrowLeft'
                  ? RIGHT_TABS[(idx - 1 + RIGHT_TABS.length) % RIGHT_TABS.length]
                  : e.key === 'Home'
                    ? RIGHT_TABS[0]
                    : e.key === 'End'
                      ? RIGHT_TABS[RIGHT_TABS.length - 1]
                      : undefined;
            if (!target) return;
            e.preventDefault();
            setRightTab(target.id);
            // The roving tab stop moves with the selection; so must focus.
            document.getElementById(`${baseId}-tab-${target.id}`)?.focus();
          }}
        >
          {RIGHT_TABS.map(({ id, label, ariaLabel, icon: Icon }) => {
            const selected = prefs.rightTab === id;
            return (
              <button
                key={id}
                id={`${baseId}-tab-${id}`}
                type="button"
                role="tab"
                aria-label={ariaLabel}
                aria-selected={selected}
                aria-controls={`${baseId}-panel-${id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setRightTab(id)}
                className={cn(
                  'jobs-studio-tab inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors',
                  selected
                    ? 'border-[color-mix(in_srgb,var(--text)_28%,var(--border))] bg-[var(--jobs-muted-fill)] font-medium text-ink'
                    : 'border-transparent text-ink3 hover:bg-panel2/60 hover:text-ink',
                )}
              >
                <Icon className="h-3 w-3 shrink-0" aria-hidden />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {prefs.rightTab === 'inspector' ? (
          <div
            role="tabpanel"
            id={`${baseId}-panel-inspector`}
            aria-labelledby={`${baseId}-tab-inspector`}
            className="space-y-3"
          >
            {inspector && !inspector.title ? (
              inspector.render()
            ) : inspector ? (
              <>
                <div className="flex items-start justify-between gap-2 rounded-xl border border-edge bg-panel2/50 px-3 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12px] font-semibold text-ink">
                        {inspector.title}
                      </span>
                      {inspector.badge ? (
                        <span className="shrink-0 rounded-full border border-edge bg-panel px-1.5 py-0.5 text-[11px] font-medium text-ink2">
                          {inspector.badge}
                        </span>
                      ) : null}
                    </div>
                    {inspector.subtitle ? (
                      <div className="mt-0.5 truncate text-[11px] text-ink3">
                        {inspector.subtitle}
                      </div>
                    ) : null}
                  </div>
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={clearInspector}
                    aria-label="Clear inspector selection"
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink3 hover:bg-panel hover:text-ink"
                  >
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="min-w-0">{inspector.render()}</div>
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-edge bg-panel2/30 p-4 text-center">
                <EyeIcon className="mx-auto h-6 w-6 text-ink3" aria-hidden />
                <p className="mt-2 text-[12px] font-semibold text-ink">Nothing selected</p>
                <p className="mt-1 text-[11px] leading-relaxed text-ink3">
                  Select an AI Apply run, an application or a job to see its details, history and
                  next steps here.
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  <Link
                    to={JOBS_PATHS.applyAI}
                    onClick={onCloseDrawer}
                    className="inline-flex items-center gap-1 rounded-lg border border-edge bg-panel px-2.5 py-1 text-[11px] font-medium text-ink2 hover:text-ink"
                  >
                    <BotIcon className="h-3 w-3" aria-hidden />
                    AI Apply
                  </Link>
                  <Link
                    to={JOBS_PATHS.pipeline}
                    onClick={onCloseDrawer}
                    className="inline-flex items-center gap-1 rounded-lg border border-edge bg-panel px-2.5 py-1 text-[11px] font-medium text-ink2 hover:text-ink"
                  >
                    <KanbanIcon className="h-3 w-3" aria-hidden />
                    Pipeline
                  </Link>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {prefs.rightTab === 'pulse' ? (
          <div
            role="tabpanel"
            id={`${baseId}-panel-pulse`}
            aria-labelledby={`${baseId}-tab-pulse`}
            className="space-y-2.5"
          >
            <PulseCard
              id="pipeline"
              title="Pipeline & inbox"
              summary={activeApps == null ? undefined : `${activeApps} active`}
              collapsed={Boolean(prefs.collapsedPulseWidgets['pipeline'])}
              onToggle={togglePulseWidget}
            >
              <div className="jobs-pulse-stats" role="group" aria-label="Pipeline and inbox">
                <Link
                  to={JOBS_PATHS.pipeline}
                  onClick={onCloseDrawer}
                  className="jobs-pulse-stats__item"
                >
                  <div className="flex items-center gap-1 text-[11px] text-ink3">
                    <KanbanIcon className="size-3 shrink-0" aria-hidden />
                    Active applications
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-ink">
                    {activeApps ?? '—'}
                  </div>
                </Link>
                <Link
                  to={JOBS_PATHS.inbox}
                  onClick={onCloseDrawer}
                  className="jobs-pulse-stats__item"
                >
                  <div className="flex items-center gap-1 text-[11px] text-ink3">
                    <InboxIcon className="size-3 shrink-0" aria-hidden />
                    Unread mail
                  </div>
                  <div className="jobs-pulse-stats__unread" data-empty={unreadInbox === 0}>
                    {unreadInbox || 'You’re caught up'}
                  </div>
                </Link>
              </div>
            </PulseCard>

            <PulseCard
              id="companion"
              title="Chrome Companion"
              summary={companionStatus}
              collapsed={Boolean(prefs.collapsedPulseWidgets['companion'])}
              onToggle={togglePulseWidget}
            >
              <p className="text-[11px] leading-relaxed text-ink2">
                {companion.state.installed
                  ? companion.state.connected
                    ? 'Connected. Save jobs from any job site in one click, and AI Apply can fill applications in this browser.'
                    : 'Installed in Chrome, not connected yet. Connect it to save jobs and let AI Apply fill applications.'
                  : 'Install the Chrome Companion to save jobs from any job site in one click and let AI Apply fill applications.'}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <Link
                  to={APPLY_CARDS.extension.to}
                  onClick={onCloseDrawer}
                  className="jobs-btn-hue !h-7 !px-2.5 !text-[11px]"
                >
                  <SparklesIcon className="h-3 w-3" aria-hidden />
                  {companion.state.connected ? 'Companion settings' : 'Set up the Companion'}
                </Link>
                <Link
                  to={JOBS_PATHS.applyAI}
                  onClick={onCloseDrawer}
                  className="jobs-btn-soft !h-7 !px-2.5 !text-[11px]"
                >
                  Open AI Apply
                </Link>
              </div>
            </PulseCard>

            <PulseCard
              id="shortcuts"
              title="Go to"
              collapsed={Boolean(prefs.collapsedPulseWidgets['shortcuts'])}
              onToggle={togglePulseWidget}
            >
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <Link
                  to={JOBS_PATHS.search}
                  onClick={onCloseDrawer}
                  className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-medium text-ink2 hover:text-ink"
                >
                  Find jobs
                </Link>
                <Link
                  to={JOBS_PATHS.interviews}
                  onClick={onCloseDrawer}
                  className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-medium text-ink2 hover:text-ink"
                >
                  Interviews
                </Link>
                <Link
                  to={JOBS_PATHS.resumes}
                  onClick={onCloseDrawer}
                  className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-medium text-ink2 hover:text-ink"
                >
                  Résumés
                </Link>
                <Link
                  to={JOBS_PATHS.applyProfile}
                  onClick={onCloseDrawer}
                  className="rounded-lg border border-edge bg-panel px-2.5 py-1.5 font-medium text-ink2 hover:text-ink"
                >
                  Writing Kit
                </Link>
              </div>
            </PulseCard>
          </div>
        ) : null}

        {prefs.rightTab === 'pins' ? (
          <div
            role="tabpanel"
            id={`${baseId}-panel-pins`}
            aria-labelledby={`${baseId}-tab-pins`}
            className="space-y-4"
          >
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12px] font-medium text-ink3">
                  Pinned <span className="tabular-nums">({rightPins.length})</span>
                </span>
              </div>

              {rightPins.length === 0 ? (
                <div className="rounded-xl border border-dashed border-edge bg-panel2/30 p-3 text-[11px] text-ink3">
                  Use any <span className="font-semibold text-ink2">Pin</span> button on a job,
                  application, résumé, company, or AI Apply card and pick{' '}
                  <span className="font-semibold text-ink2">Right dock</span> to pin it here.
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {rightPins.map((pin, idx) => (
                    <li
                      key={pin.id}
                      className="group flex items-center gap-1.5 rounded-xl border border-edge bg-panel2/40 px-2.5 py-2"
                    >
                      <Link
                        to={pin.to}
                        onClick={onCloseDrawer}
                        className="min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 rounded"
                      >
                        <div className="flex items-center gap-1.5">
                          <PinIcon className="h-3 w-3 shrink-0 text-ink3" aria-hidden />
                          <span className="truncate text-[12px] font-semibold text-ink">
                            {pin.label}
                          </span>
                          {pin.badge ? (
                            <span className="shrink-0 rounded border border-edge bg-panel px-1 py-0.5 text-[11px] text-ink3">
                              {pin.badge}
                            </span>
                          ) : null}
                        </div>
                        {pin.subtitle ? (
                          <div className="mt-0.5 truncate pl-4.5 text-[11px] text-ink3">
                            {pin.subtitle}
                          </div>
                        ) : null}
                      </Link>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {idx > 0 ? (
                          <button
                            tabIndex={0}
                            type="button"
                            onClick={() => movePin(pin.id, -1)}
                            aria-label={`Move ${pin.label} up`}
                            className="grid h-6 w-6 place-items-center rounded text-ink3 hover:bg-panel hover:text-ink"
                          >
                            <ArrowUpIcon className="h-3 w-3" aria-hidden />
                          </button>
                        ) : null}
                        {idx < rightPins.length - 1 ? (
                          <button
                            tabIndex={0}
                            type="button"
                            onClick={() => movePin(pin.id, 1)}
                            aria-label={`Move ${pin.label} down`}
                            className="grid h-6 w-6 place-items-center rounded text-ink3 hover:bg-panel hover:text-ink"
                          >
                            <ArrowDownIcon className="h-3 w-3" aria-hidden />
                          </button>
                        ) : null}
                        <button
                          tabIndex={0}
                          type="button"
                          onClick={() => unpinItem(pin.id)}
                          aria-label={`Unpin ${pin.label}`}
                          className="grid h-6 w-6 place-items-center rounded text-ink3 hover:bg-bad/10 hover:text-bad"
                        >
                          <PinOffIcon className="h-3 w-3" aria-hidden />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-edge pt-3">
              <label
                htmlFor={`${baseId}-scratchpad`}
                className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-ink3"
              >
                <StickyNoteIcon className="h-3.5 w-3.5" aria-hidden />
                Notes
              </label>
              <textarea
                id={`${baseId}-scratchpad`}
                value={scratchDraft}
                onChange={(e) => {
                  setScratchDraft(e.target.value);
                  pendingScratch.current = e.target.value;
                  if (scratchTimer.current !== null) window.clearTimeout(scratchTimer.current);
                  scratchTimer.current = window.setTimeout(flushScratch, 400);
                }}
                onBlur={flushScratch}
                rows={5}
                placeholder="Target pay, recruiter callbacks, interview questions…"
                className="w-full resize-y rounded-xl border border-edge bg-panel2/50 p-2.5 text-[12px] text-ink placeholder:text-ink3 focus:border-[color-mix(in_srgb,var(--text)_40%,var(--border))] focus:outline-none"
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function JobsRightRail() {
  const { prefs, setRightWidth, mobileRightOpen, setMobileRightOpen } = useJobsStudio();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (mobileRightOpen && !el.open && typeof el.showModal === 'function') {
      el.showModal();
    } else if (!mobileRightOpen && el.open && typeof el.close === 'function') {
      el.close();
    }
  }, [mobileRightOpen]);

  const { resizing, railWidth, startResize, resizeByKey } = useDockResize(
    prefs.rightWidth,
    setRightWidth,
  );

  return (
    <>
      {prefs.rightOpen ? (
        <aside
          aria-label="Right dock"
          style={{ width: `${railWidth}px` }}
          className="jobs-studio-sidebar jobs-studio-sidebar--right hidden 2xl:flex"
        >
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize the right dock"
            aria-valuemin={MIN_RIGHT_WIDTH}
            aria-valuemax={MAX_RIGHT_WIDTH}
            aria-valuenow={railWidth}
            aria-valuetext={`${railWidth} pixels wide`}
            data-resizing={resizing ? 'true' : 'false'}
            onPointerDown={startResize}
            onKeyDown={resizeByKey}
            className="jobs-studio-resizer"
          />
          <RightRailBody isDrawer={false} />
        </aside>
      ) : null}

      <dialog
        ref={dialogRef}
        aria-label="Right dock"
        onClose={() => setMobileRightOpen(false)}
        onClick={(e) => {
          if (e.target === dialogRef.current) setMobileRightOpen(false);
        }}
        className="jobs-studio-drawer jobs-studio-drawer--right 2xl:hidden"
      >
        {mobileRightOpen ? (
          <div className="flex h-full flex-col bg-panel">
            <RightRailBody isDrawer onCloseDrawer={() => setMobileRightOpen(false)} />
          </div>
        ) : null}
      </dialog>
    </>
  );
}
