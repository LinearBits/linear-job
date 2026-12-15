import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuthOptional } from '@/platform/session/authContext';
import {
  Bell,
  BellOff,
  Bookmark,
  CheckCircle2,
  EyeOff,
  Layers,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import {
  createJobPrepPlan,
  deleteCompanyWatch,
  deleteJobBookmark,
  runJobSkillGap,
  upsertCompanyWatch,
  upsertJobBookmark,
  upsertJobMute,
  deleteJobMute,
  type SkillGapReport,
} from '@jobs/shell/jobs/data/featuresApi';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { LEARN_LINKS } from '@jobs/jobsPaths';
import { MenuItem, MenuLabel, MoreMenu } from '../shared/JobsCondense';
import { DISMISS_REASONS, type DismissReasonCode } from './dismissReasons';
import {
  buildStudyRoadmapForSkillGap,
  loadRoleReadinessSnapshot,
  saveRoleReadinessSnapshot,
  type RoleReadinessSnapshot,
} from './jobStudyRoadmap';
import {
  findBookmark,
  findMute,
  forgetBookmark,
  forgetMute,
  rememberBookmark,
  rememberMute,
  setCompanyWatched,
  useSavedJobState,
} from './savedJobState';
import type { JobDetail } from '@jobs/lib/types/jobTypes';
import {
  distinctSimilarRoles,
  useJobIntelligence,
  type JobIntelligence,
} from './useJobIntelligence';
import { cn } from '@/lib/utils/cn';

const TOOL_BTN =
  'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[length:var(--fs-xs)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const TOOL_OFF = 'border-edge bg-panel text-ink2 hover:border-edge2 hover:text-ink';
const TOOL_ON =
  'border-[color-mix(in_srgb,var(--text)_30%,var(--border))] bg-[var(--jobs-muted-fill)] text-ink';
const GHOST_BTN =
  'inline-flex h-8 items-center gap-1 rounded-md px-2 text-[length:var(--fs-xs)] text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink';
const SHORTLIST_COLLECTIONS = ['Shortlist', 'Top Priority', 'Stretch', 'Remote'];

/** One intelligence panel: a flat card with an icon + title row and an optional aside. */
function IntelCard({
  icon: Icon,
  title,
  aside,
  children,
}: {
  icon: LucideIcon;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="jobs-card p-4">
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold tracking-[-0.01em] text-ink">
          <Icon className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
          {title}
        </span>
        {aside ? (
          <span className="shrink-0 pt-0.5 text-[length:var(--fs-xs)] text-ink3">{aside}</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/**
 * The posting column's closing block in JobDetailDrawer: the role's quick
 * actions (shortlist, watch the company, skill gaps, mute), the skill-gap
 * audit once run, and similar roles. The evidence (signals, pay, boards,
 * sponsorship) renders in the dialog's rail from the same `intel`.
 */
export function JobIntelligenceSections({
  job,
  activeResumeId,
  signedIn,
  intel,
  onSelectJob,
  onMuteCompany,
}: {
  job: JobDetail;
  activeResumeId: string | null;
  signedIn: boolean;
  /** Evidence the dialog already loaded; without it the block loads its own. */
  intel?: JobIntelligence;
  onSelectJob?: (id: string) => void;
  onMuteCompany?: (companyName: string) => void;
}) {
  const profileId = useAuthOptional()?.profile?.id;
  const ownIntel = useJobIntelligence(intel ? null : job);
  const similar = distinctSimilarRoles(job, (intel ?? ownIntel).similar).slice(0, 6);
  const [skillGap, setSkillGap] = useState<SkillGapReport | null>(null);
  const [skillGapLoading, setSkillGapLoading] = useState(false);
  const [skillGapError, setSkillGapError] = useState<string | null>(null);
  const [savedReadiness, setSavedReadiness] = useState<RoleReadinessSnapshot | null>(() =>
    loadRoleReadinessSnapshot(job.id, profileId),
  );
  const [savingPlan, setSavingPlan] = useState(false);
  const [studyPlanSaved, setStudyPlanSaved] = useState(false);
  const [studyPlanError, setStudyPlanError] = useState<string | null>(null);

  // Similar roles swap the job in place: an audit answering for the job the
  // user just left must not paint its readiness onto this one.
  const shownJobId = useRef(job.id);
  useEffect(() => {
    shownJobId.current = job.id;
    setSkillGap(null);
    setSkillGapError(null);
    setSkillGapLoading(false);
    setStudyPlanSaved(false);
    setStudyPlanError(null);
    setSavedReadiness(loadRoleReadinessSnapshot(job.id, profileId));
  }, [job.id, profileId]);

  const saved = useSavedJobState(signedIn);
  const activeBookmark = signedIn ? findBookmark(saved, job) : null;
  const bookmarked = activeBookmark !== null;
  const [pendingCollection, setPendingCollection] = useState('Shortlist');
  const activeCollection = activeBookmark?.collection || pendingCollection || 'Shortlist';
  const watchingCompany =
    signedIn && !!job.companyId && !!saved.watchedCompanyIds?.has(job.companyId);
  const mute = signedIn ? findMute(saved, job) : null;
  const muted = mute !== null;
  const muteId = mute?.id ?? null;

  const handleToggleBookmark = useCallback(async () => {
    if (!signedIn) return;
    if (bookmarked) {
      const res = await deleteJobBookmark(job.id);
      // Already gone (another tab or the shortlist menu) still means unshortlisted.
      if (res.ok || res.status === 404) forgetBookmark(job);
      return;
    }
    const res = await upsertJobBookmark({
      jobId: job.id,
      collection: activeCollection || 'Shortlist',
      priority: 3,
    });
    if (res.ok && res.data?.bookmark) rememberBookmark(res.data.bookmark, job);
  }, [activeCollection, bookmarked, job, signedIn]);

  const handleShortlistInto = useCallback(
    async (collection: string) => {
      if (!signedIn) return;
      setPendingCollection(collection);
      const res = await upsertJobBookmark({ jobId: job.id, collection, priority: 3 });
      if (res.ok && res.data?.bookmark) rememberBookmark(res.data.bookmark, job);
    },
    [job, signedIn],
  );

  const handleChangeCollection = useCallback(
    async (nextCollection: string) => {
      setPendingCollection(nextCollection);
      if (!signedIn || !bookmarked) return;
      const res = await upsertJobBookmark({
        jobId: job.id,
        collection: nextCollection,
        priority: activeBookmark?.priority || 3,
      });
      if (res.ok && res.data?.bookmark) rememberBookmark(res.data.bookmark, job);
    },
    [activeBookmark?.priority, bookmarked, job, signedIn],
  );

  const handleToggleWatch = useCallback(async () => {
    if (!signedIn || !job.companyId) return;
    if (watchingCompany) {
      const res = await deleteCompanyWatch(job.companyId);
      if (res.ok || res.status === 404) setCompanyWatched(job.companyId, false);
      return;
    }
    const res = await upsertCompanyWatch({ companyId: job.companyId });
    if (res.ok) setCompanyWatched(job.companyId, true);
  }, [job.companyId, signedIn, watchingCompany]);

  const handleMuteJob = useCallback(
    async (reasonCode: DismissReasonCode) => {
      if (!signedIn) return;
      const res = await upsertJobMute({
        kind: 'job',
        targetId: job.id,
        targetValue: `${job.title} · ${job.companyName}`,
        reason: 'Hidden from role detail',
        reasonCode,
      });
      if (res.ok && res.data?.mute) rememberMute(res.data.mute);
    },
    [job.companyName, job.id, job.title, signedIn],
  );

  const handleMuteCompany = useCallback(async () => {
    if (!signedIn || !job.companyId) return;
    const res = await upsertJobMute({
      kind: 'company',
      targetId: job.companyId,
      targetValue: job.companyName,
      reason: 'Company muted',
    });
    if (res.ok) {
      if (res.data?.mute) rememberMute(res.data.mute);
      onMuteCompany?.(job.companyName);
    }
  }, [job.companyId, job.companyName, onMuteCompany, signedIn]);

  const handleRunSkillGap = useCallback(async () => {
    const forJob = job.id;
    setSkillGapLoading(true);
    setSkillGapError(null);
    const res = await runJobSkillGap(forJob, activeResumeId || undefined);
    const sg = res.ok ? res.data?.skillGap : undefined;
    const snap: RoleReadinessSnapshot | null = sg
      ? {
          readinessPct: sg.readinessPct,
          verdict: sg.verdict,
          missingSkills: sg.missingSkills ?? [],
          updatedAt: new Date().toISOString(),
        }
      : null;
    // The audit belongs to the job it ran for, shown or not.
    if (snap) saveRoleReadinessSnapshot(forJob, snap, profileId);
    if (shownJobId.current !== forJob) return;
    setSkillGapLoading(false);
    if (!sg || !snap) {
      setSkillGapError(
        res.ok ? 'Could not run skill-gap audit' : res.error || 'Could not run skill-gap audit',
      );
      return;
    }
    setSkillGap(sg);
    setSavedReadiness(snap);
  }, [activeResumeId, job.id, profileId]);

  const handleSaveStudyPlan = useCallback(async () => {
    if (!signedIn || savingPlan) return;
    const roadmap = buildStudyRoadmapForSkillGap(
      skillGap?.missingSkills ?? savedReadiness?.missingSkills ?? [],
    );
    setSavingPlan(true);
    setStudyPlanError(null);
    const res = await createJobPrepPlan({
      title: `${job.title} · ${job.companyName} Prep`,
      itemIds: roadmap.map((item) => item.problemId),
    });
    setSavingPlan(false);
    if (!res.ok) {
      setStudyPlanError(res.error || 'Could not save study plan');
      return;
    }
    setStudyPlanSaved(true);
  }, [
    job.companyName,
    job.title,
    savedReadiness?.missingSkills,
    savingPlan,
    signedIn,
    skillGap?.missingSkills,
  ]);

  const hasContent = signedIn || similar.length > 0;

  if (!hasContent) return null;

  return (
    <div className="mt-4 flex flex-col gap-3">
      {signedIn && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={bookmarked}
            onClick={() => {
              void handleToggleBookmark();
            }}
            title={bookmarked ? `In “${activeCollection}”` : 'Add to your shortlist'}
            className={cn(TOOL_BTN, bookmarked ? TOOL_ON : TOOL_OFF)}
          >
            <Bookmark className={cn('h-3.5 w-3.5', bookmarked && 'fill-current')} aria-hidden />
            {bookmarked ? 'Shortlisted' : 'Shortlist'}
          </button>

          {job.companyId && (
            <button
              type="button"
              aria-pressed={watchingCompany}
              onClick={() => {
                void handleToggleWatch();
              }}
              className={cn(TOOL_BTN, watchingCompany ? TOOL_ON : TOOL_OFF)}
            >
              {watchingCompany ? (
                <BellOff className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <Bell className="h-3.5 w-3.5" aria-hidden />
              )}
              {watchingCompany ? `Watching ${job.companyName}` : `Watch ${job.companyName}`}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              void handleRunSkillGap();
            }}
            disabled={skillGapLoading}
            className={cn(TOOL_BTN, TOOL_OFF, 'disabled:opacity-60')}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            {skillGapLoading ? 'Checking gaps…' : 'Skill gaps'}
          </button>

          {muted ? (
            <span className="inline-flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3">
              <EyeOff className="h-3 w-3" aria-hidden />
              Muted in future searches
              {muteId ? (
                <button
                  type="button"
                  onClick={() => {
                    void deleteJobMute(muteId).then((res) => {
                      if (res.ok || res.status === 404) forgetMute(muteId);
                    });
                  }}
                  className={GHOST_BTN}
                >
                  Undo
                </button>
              ) : null}
            </span>
          ) : null}

          <span className="ml-auto">
            <MoreMenu iconOnly label="More for this role" hue="sky" width={260}>
              {(close) => (
                <>
                  <MenuLabel>{bookmarked ? 'Move to list' : 'Shortlist into'}</MenuLabel>
                  {SHORTLIST_COLLECTIONS.concat(
                    SHORTLIST_COLLECTIONS.includes(activeCollection) ? [] : [activeCollection],
                  ).map((col) => (
                    <MenuItem
                      key={col}
                      icon={Bookmark}
                      label={col}
                      current={bookmarked && col === activeCollection}
                      close={close}
                      onClick={() => {
                        if (bookmarked) void handleChangeCollection(col);
                        else void handleShortlistInto(col);
                      }}
                    />
                  ))}
                  {!muted ? (
                    <>
                      <MenuLabel>Not interested</MenuLabel>
                      {DISMISS_REASONS.map((reason) => (
                        <MenuItem
                          key={reason.code}
                          icon={EyeOff}
                          label={reason.label}
                          hint={reason.hint}
                          close={close}
                          onClick={() => void handleMuteJob(reason.code)}
                        />
                      ))}
                      {job.companyId ? (
                        <MenuItem
                          icon={EyeOff}
                          hue="rose"
                          label={`Mute ${job.companyName}`}
                          hint="Skip all its roles"
                          close={close}
                          onClick={() => void handleMuteCompany()}
                        />
                      ) : null}
                    </>
                  ) : null}
                </>
              )}
            </MoreMenu>
          </span>
        </div>
      )}

      {skillGapError && (
        <p className="flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
          <span className="jobs-dot jobs-dot--bad" aria-hidden />
          {skillGapError}
        </p>
      )}

      {!skillGap && savedReadiness && (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-3 py-2 text-[length:var(--fs-xs)] text-ink2">
          <span>
            Saved role readiness:{' '}
            <strong className="text-ink">{savedReadiness.readinessPct}%</strong> (
            {savedReadiness.verdict})
          </span>
          <LearnLink
            href={LEARN_LINKS.practice()}
            className="font-medium text-accent hover:underline"
          >
            Practice gap skills →
          </LearnLink>
        </p>
      )}

      {skillGap && (
        <IntelCard
          icon={CheckCircle2}
          title={`Skill-gap audit · ${skillGap.readinessPct}% readiness (${skillGap.verdict})`}
          aside={`${skillGap.confidence} confidence`}
        >
          {skillGap.missingSkills.length > 0 && (
            <p className="mt-2 text-[length:var(--fs-sm)] text-ink2">
              <span className="font-medium text-ink">Missing keywords:</span>{' '}
              {skillGap.missingSkills.join(', ')}
            </p>
          )}
          {skillGap.recommendations.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[length:var(--fs-xs)] text-ink3">
              {skillGap.recommendations.map((rec) => (
                <li key={rec}>{rec}</li>
              ))}
            </ul>
          )}
          {(() => {
            const roadmap = buildStudyRoadmapForSkillGap(skillGap.missingSkills);
            return (
              <div className="mt-3 border-t border-[var(--jobs-hairline)] pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[length:var(--fs-xs)] font-semibold text-ink">
                    Targeted Learn study roadmap
                  </span>
                  {signedIn ? (
                    studyPlanSaved ? (
                      <LearnLink
                        href={LEARN_LINKS.plans()}
                        className="text-[12px] font-medium text-good hover:underline"
                      >
                        Saved to Learn Plans →
                      </LearnLink>
                    ) : (
                      <button
                        type="button"
                        disabled={savingPlan}
                        onClick={() => void handleSaveStudyPlan()}
                        className={cn(TOOL_BTN, TOOL_OFF, 'h-7 px-2 text-[11px]')}
                      >
                        {savingPlan ? 'Saving plan…' : 'Save study plan to Learn'}
                      </button>
                    )
                  ) : null}
                </div>
                {studyPlanError ? (
                  <p role="alert" className="mt-1 text-[11px] text-bad">
                    {studyPlanError}
                  </p>
                ) : null}
                <ul className="mt-2 grid gap-1.5">
                  {roadmap.map((step) => (
                    <li
                      key={step.problemId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] px-2.5 py-1.5 text-[12px]"
                    >
                      <span className="min-w-0">
                        <LearnLink
                          href={step.href}
                          className="font-medium text-ink hover:text-accent hover:underline"
                        >
                          {step.title}
                        </LearnLink>
                        <span className="block text-[11px] text-ink3">{step.reason}</span>
                      </span>
                      <LearnLink
                        href={step.href}
                        className="shrink-0 text-[11px] font-medium text-accent hover:underline"
                      >
                        Practice →
                      </LearnLink>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
        </IntelCard>
      )}

      {similar.length > 0 && (
        <IntelCard icon={Layers} title="Similar roles">
          <ul className="mt-2 grid gap-x-4 sm:grid-cols-2">
            {similar.map((sim) => (
              <li key={sim.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectJob?.(sim.id)}
                  title={`${sim.title} · ${sim.companyName}`}
                  className="-mx-2 flex w-[calc(100%+1rem)] flex-col items-start rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                >
                  <span className="line-clamp-1 text-[length:var(--fs-sm)] font-medium text-ink">
                    {sim.title}
                  </span>
                  <span className="line-clamp-1 text-[length:var(--fs-xs)] text-ink3">
                    {sim.companyName} · {sim.remote ? 'Remote' : sim.location || 'Global'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </IntelCard>
      )}
    </div>
  );
}
