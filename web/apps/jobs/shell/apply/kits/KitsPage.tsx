import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BriefcaseIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  MailIcon,
  PackagePlusIcon,
  SearchIcon,
  SendIcon,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { useToast } from '@linearbits/shared/ui/toast';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { formatShortDate } from '@jobs/lib/format';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { APPLY_BTN_SOFT, APPLY_INPUT, ApplyErrorNotice } from '../applyUi';
import { PanelLoading } from '../PanelLoading';
import { WritingKitToolbar } from '../writing-kit/WritingKitToolbar';
import { getKit, listKits, type Kit } from './kitsApi';
import { applicationPath, KitDocuments, kitHeading } from './KitDocuments';
import { NewKitDialog } from './NewKitDialog';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';

function downloadKitPacketMd(kit: Kit) {
  const lines: string[] = [
    `# Application Kit — ${kitHeading(kit)}`,
    '',
    ...(kit.location ? [`- **Location:** ${kit.location}`] : []),
    ...(kit.jobUrl ? [`- **Posting URL:** ${kit.jobUrl}`] : []),
    '',
  ];
  if (kit.coverLetter?.body) {
    lines.push('## Cover Letter', '', kit.coverLetter.body.trim(), '');
  }
  if (kit.followUp) {
    lines.push(
      '## Follow-Up Email',
      '',
      `**Subject:** ${kit.followUp.subject}`,
      '',
      kit.followUp.body.trim(),
      '',
    );
  }
  if (kit.jobDescription) {
    lines.push('## Job Description Snapshot', '', kit.jobDescription.trim(), '');
  }
  const md = lines.join('\n');
  const slug = kitHeading(kit)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  triggerDownload(
    new Blob([md], { type: 'text/markdown;charset=utf-8' }),
    `${slug || 'application-kit'}.md`,
  );
}

const WIDE = '(min-width: 1024px)';

function isWide(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.(WIDE).matches);
}

/** "Austin, TX · Saved · Nov 15", without empty parts. */
function kitMeta(kit: Kit): string {
  return [
    kit.location,
    kit.status ? statusLabel(kit.status as ApplicationStatus) : '',
    formatShortDate(kit.createdAt, { empty: '', invalid: '' }),
  ]
    .filter(Boolean)
    .join(' · ');
}

const KIT_PARTS: readonly { icon: LucideIcon; title: string; hint: string }[] = [
  { icon: FileTextIcon, title: 'Tailored résumé', hint: 'Your résumé, tuned to the posting' },
  { icon: MailIcon, title: 'Cover letter', hint: 'Written for the job, in your tone' },
  { icon: SendIcon, title: 'Follow-up email', hint: 'Ready to send a week after you apply' },
];

/** The open-kit pane before a kit is picked: what each kit holds. */
function KitAnatomy({ hasKits }: { hasKits: boolean }) {
  return (
    // On a phone the list already says "pick one"; the outline only fills an empty page.
    <div className={cn('jobs-card flex flex-col gap-3 p-4', hasKits && 'max-lg:hidden')}>
      <p className="text-[length:var(--fs-xs)] text-ink3">
        {hasKits ? 'Pick a kit to see its documents.' : 'Each kit you build holds:'}
      </p>
      <ul className="grid gap-2 md:grid-cols-3">
        {KIT_PARTS.map(({ icon: Icon, title, hint }) => (
          <li
            key={title}
            className="flex min-w-0 items-start gap-2.5 rounded-lg border border-dashed border-[var(--jobs-hairline)] px-3 py-2.5"
          >
            <Icon className="mt-0.5 size-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="min-w-0">
              <span className="block text-[length:var(--fs-xs)] font-medium text-ink">{title}</span>
              <span className="block text-[12px] text-ink3">{hint}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Writing Kit › Application kits: every kit built from a pasted job
 * description, newest first, beside the open kit's letter and follow-up.
 * The open kit lives in `?kit=`, so a reload, Back or a shared link reopens it.
 */
export function KitsPage() {
  const signedIn = useSignedIn();
  const { queryClient } = useAppRuntime();
  const { push: toast } = useToast();
  const [params, setParams] = useSearchParams();
  const openId = params.get('kit');
  const setOpenId = useCallback(
    (id: string, replace = false) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('kit', id);
          return next;
        },
        { replace },
      ),
    [setParams],
  );
  const [creating, setCreating] = useState(false);
  const [kitSearch, setKitSearch] = useState('');
  const detailRef = useRef<HTMLElement>(null);

  const kitsQuery = useQuery(
    {
      queryKey: ['jobs', 'apply', 'kits'],
      enabled: signedIn,
      staleTime: 0,
      queryFn: ({ signal }) => listKits(signal),
    },
    queryClient,
  );
  const kits = !signedIn ? [] : (kitsQuery.data ?? null);
  const error = !signedIn
    ? null
    : kitsQuery.error
      ? kitsQuery.error instanceof Error
        ? kitsQuery.error.message
        : 'Could not load your kits'
      : null;

  // Side by side, an empty pane says nothing: open the newest kit (replacing
  // the entry, so Back leaves the page instead of un-picking it).
  const firstId = kits?.[0]?.applicationId;
  useEffect(() => {
    if (!openId && firstId && isWide()) setOpenId(firstId, true);
  }, [openId, firstId, setOpenId]);

  const detailQuery = useQuery(
    {
      queryKey: ['jobs', 'apply', 'kit', openId],
      enabled: signedIn && Boolean(openId),
      staleTime: 0,
      queryFn: ({ signal }) => getKit(openId!, signal),
    },
    queryClient,
  );
  const detail = signedIn && openId ? (detailQuery.data ?? null) : null;
  const detailError =
    !signedIn || !openId
      ? null
      : detailQuery.error
        ? detailQuery.error instanceof Error
          ? detailQuery.error.message
          : 'Could not open the kit'
        : null;

  /** On a phone the kit opens below the list: bring it into view. */
  const openKit = (id: string) => {
    setOpenId(id);
    if (!isWide()) {
      window.requestAnimationFrame(() =>
        detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
    }
  };

  const downloadKit = (kit: Kit) => {
    try {
      downloadKitPacketMd(kit);
    } catch {
      toast('Could not download the kit. Try again.', 'bad');
    }
  };

  const { refetch: refetchKits } = kitsQuery;
  const onCreated = useCallback(() => {
    void refetchKits();
  }, [refetchKits]);

  const filteredKits = useMemo(() => {
    const q = kitSearch.trim().toLowerCase();
    if (!kits || !q) return kits ?? [];
    return kits.filter((kit) =>
      [kit.jobTitle, kit.company, kit.location].some((part) =>
        (part ?? '').toLowerCase().includes(q),
      ),
    );
  }, [kits, kitSearch]);

  const newButton = (
    <button
      tabIndex={!signedIn ? -1 : 0}
      type="button"
      className="jobs-btn-hue"
      onClick={() => setCreating(true)}
      disabled={!signedIn}
    >
      <PackagePlusIcon className="size-3.5" aria-hidden />
      New kit
    </button>
  );
  const empty = kits?.length === 0 && !error;

  return (
    <div className="grid gap-3">
      {/* An empty list carries the one "New kit" itself; the row does not repeat it. */}
      {empty ? null : <WritingKitToolbar>{newButton}</WritingKitToolbar>}
      {error ? (
        <ApplyErrorNotice
          title={kits ? 'Could not refresh your kits' : 'Could not load your kits'}
          description={error}
          onRetry={() => void kitsQuery.refetch()}
        />
      ) : null}
      {kits === null ? (
        error ? null : (
          <PanelLoading label="Loading your kits" />
        )
      ) : kits.length === 0 && error ? null : (
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(17rem,20rem)_minmax(0,1fr)]">
          <section
            aria-label="Your kits"
            className="jobs-card flex min-w-0 flex-col overflow-hidden p-0 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-12rem)]"
          >
            <header className="flex min-h-11 items-center gap-2 border-b border-[var(--jobs-hairline)] px-3 py-2">
              <h3 className="text-[length:var(--fs-xs)] font-semibold text-ink">Kits</h3>
              <span className="text-[12px] tabular-nums text-ink3">{kits.length}</span>
              {kits.length > 1 ? (
                <label className="relative ml-auto block w-full max-w-[12rem]">
                  <SearchIcon
                    className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                    aria-hidden
                  />
                  <input
                    type="search"
                    data-testid="kits-search-input"
                    aria-label="Filter application kits"
                    value={kitSearch}
                    onChange={(e) => setKitSearch(e.target.value)}
                    placeholder="Role or company"
                    className={cn(APPLY_INPUT, 'h-7 pl-8')}
                  />
                </label>
              ) : null}
            </header>
            {kits.length === 0 ? (
              <div className="flex flex-col items-start gap-2.5 px-3 py-4">
                <p className="text-[length:var(--fs-xs)] font-medium text-ink">No kits yet</p>
                <p className="text-[12px] leading-relaxed text-ink3">
                  Paste a job description to get a résumé, a letter and a follow-up in one step.
                </p>
                {newButton}
              </div>
            ) : filteredKits.length === 0 ? (
              <p
                data-testid="kits-empty-filter-recovery"
                className="px-3 py-4 text-center text-[length:var(--fs-xs)] text-ink3"
              >
                No kits match “{kitSearch.trim()}”.{' '}
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => setKitSearch('')}
                  className="font-medium text-ink2 underline hover:text-ink"
                >
                  Reset filter
                </button>
              </p>
            ) : (
              <ul
                aria-label="Application kits"
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
              >
                {filteredKits.map((kit) => {
                  const active = openId === kit.applicationId;
                  return (
                    <li key={kit.applicationId}>
                      <button
                        tabIndex={0}
                        type="button"
                        aria-current={active ? 'true' : undefined}
                        onClick={() => openKit(kit.applicationId)}
                        className={cn(
                          'flex w-full min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                          active
                            ? 'bg-[var(--jobs-muted-fill)]'
                            : 'hover:bg-[var(--jobs-muted-fill)]',
                        )}
                      >
                        <BriefcaseIcon
                          className={cn(
                            'mt-0.5 size-3.5 shrink-0',
                            active ? 'text-ink' : 'text-ink3',
                          )}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            title={kit.jobTitle}
                            className="block truncate text-[length:var(--fs-xs)] font-medium text-ink"
                          >
                            {kit.jobTitle?.trim() || 'Untitled kit'}
                          </span>
                          <span className="block truncate text-[12px] text-ink3">
                            {[
                              kit.company,
                              formatShortDate(kit.createdAt, { empty: '', invalid: '' }),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section
            ref={detailRef}
            aria-live="polite"
            aria-label="Open kit"
            className="min-w-0 scroll-mt-16 space-y-3"
          >
            {detailError && detail ? (
              <ApplyErrorNotice
                title="Could not refresh this kit"
                description={detailError}
                onRetry={() => void detailQuery.refetch()}
              />
            ) : null}
            {!openId ? (
              <KitAnatomy hasKits={kits.length > 0} />
            ) : detailError && !detail ? (
              <ApplyErrorNotice
                title="Could not open the kit"
                description={detailError}
                onRetry={() => void detailQuery.refetch()}
              />
            ) : !detail ? (
              <PanelLoading label="Opening the kit" />
            ) : (
              <article className="jobs-card flex min-w-0 flex-col overflow-hidden p-0">
                <header className="flex flex-wrap items-start gap-x-3 gap-y-2 border-b border-[var(--jobs-hairline)] px-4 py-3">
                  <div className="grid min-w-[min(100%,14rem)] flex-1 gap-0.5">
                    <h3 className="text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink [overflow-wrap:anywhere]">
                      {kitHeading(detail)}
                    </h3>
                    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[12px] text-ink3">
                      {kitMeta(detail) ? <span>{kitMeta(detail)}</span> : null}
                      {detail.jobUrl && isSafeHttpUrl(detail.jobUrl) ? (
                        <a
                          href={detail.jobUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-w-0 max-w-full items-center gap-1 text-[var(--jh-ink)] hover:underline"
                        >
                          <span className="truncate">Posting</span>
                          <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
                          <span className="sr-only">(opens in a new tab)</span>
                        </a>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      tabIndex={0}
                      type="button"
                      data-testid="download-complete-kit-md"
                      onClick={() => downloadKit(detail)}
                      className={APPLY_BTN_SOFT}
                      title="Letter, follow-up and the posting in one Markdown file"
                    >
                      <DownloadIcon className="size-3.5" aria-hidden />
                      Download .md
                    </button>
                    <Link to={applicationPath(detail.applicationId)} className="jobs-btn-soft">
                      Open in tracker
                    </Link>
                  </div>
                </header>
                <div className="grid gap-3 p-4">
                  <KitDocuments kit={detail} columns />
                  {detail.jobDescription ? (
                    <details className="group rounded-xl border border-[var(--jobs-hairline)] bg-panel px-3 py-2">
                      <summary className="cursor-pointer text-[length:var(--fs-xs)] font-medium text-ink">
                        The job description you pasted
                      </summary>
                      <p className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap text-[length:var(--fs-xs)] leading-relaxed text-ink2 [overflow-wrap:anywhere]">
                        {detail.jobDescription}
                      </p>
                    </details>
                  ) : null}
                </div>
              </article>
            )}
          </section>
        </div>
      )}
      {creating ? (
        <NewKitDialog
          onClose={() => setCreating(false)}
          onCreated={(result) => {
            onCreated();
            openKit(result.kit.applicationId);
          }}
        />
      ) : null}
    </div>
  );
}
