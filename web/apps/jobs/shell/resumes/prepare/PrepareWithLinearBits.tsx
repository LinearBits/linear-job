import { useDeferredValue, useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Code2,
  Gauge,
  MessagesSquare,
  NotebookPen,
  Pin,
  Target,
} from 'lucide-react';
import { useLiveCatalog } from '@/content/catalogStore';
import { DifficultyChip } from '@linearbits/design/components';
import { PRO_LOCK_SR_SUFFIX, ProLockGlyph } from '@linearbits/design/components/ProLockBadge';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import { track } from '@/lib/analytics/track';
import { cn } from '@/lib/utils/cn';
import { pagePath } from '@/lib/navigation/appRoute';
import { useAuth } from '@/platform/session/authContext';
import { promptSignIn } from '@/shell/auth/authEvents';
import { useFeatureGate } from '@/platform/config/useSiteConfigFeatures';
import { useFeaturePlanPrompt } from '@/surfaces/learning/learn/premium/featurePlanAccess';
import { CatalogProvider } from '@/surfaces/learning/content/CatalogProvider';
import { ROUTE_FLAG_GATES } from '@/lib/navigation/routeDefs';
import { useWorkspaceNavigation } from '@/store/workspace';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { skillEntryFor } from '@jobs/shell/jobs/data/skillSpans';
import { encyclopediaHref, useSkillVocabulary } from '@jobs/shell/jobs/detail/TechSkillHover';
import { scoreResumeAgainstJob, type AtsScoreResult, type ResumeMapping } from '../data/resumesApi';
import { tidyResumeText } from '@/platform/api/resumesApi';
import { toLearnResumeMapping } from '@/surfaces/career/resume/lib/learnResumeAdapter';
import {
  pinPracticeToBoard,
  planPractice,
  saveQuestionsToScratch,
  seedMockInterview,
  type PrepareTarget,
} from './prepareBridge';
import { SkillInterviewPrep } from './SkillInterviewPrep';

type BridgeNotice = { text: string; link?: { label: string; href: string } };

const FIELD =
  'h-8 w-full rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink transition placeholder:text-ink3 focus:border-[color-mix(in_oklab,var(--text)_30%,var(--border))] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const PROBLEM_ROW =
  'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[length:var(--fs-xs)] text-ink transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const ICON_BUTTON =
  'grid size-8 shrink-0 place-items-center rounded-lg border border-edge bg-panel text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';
const ACTION_BUTTON =
  'inline-flex min-h-8 items-center gap-2 rounded-lg border border-edge bg-panel px-3 text-left text-[length:var(--fs-xs)] font-medium text-ink2 transition-colors hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)] disabled:pointer-events-none disabled:opacity-50';

/** A pasted posting this long is enough for a keyword match to mean something. */
const ATS_MIN_JD_CHARS = 80;

/**
 * The server's deterministic match of this résumé against the pasted posting
 * (`/api/jobs/ats-score`): keyword and role coverage, never an AI credit.
 */
function useJobMatch(mapping: ResumeMapping, jobDescription: string, role: string) {
  // Compared by content after a pause: every edit on the page makes a new mapping.
  const mappingKey = useMemo(() => JSON.stringify(mapping), [mapping]);
  const settledMapping = useDebouncedValue(mappingKey, 1200);
  const jd = useDebouncedValue(jobDescription.trim(), 600);
  const title = useDebouncedValue(role.trim(), 600);
  const [state, setState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; result: AtsScoreResult }
    | { status: 'error' }
  >({ status: 'idle' });

  useEffect(() => {
    if (jd.length < ATS_MIN_JD_CHARS) {
      setState({ status: 'idle' });
      return;
    }
    let alive = true;
    setState({ status: 'loading' });
    void scoreResumeAgainstJob({
      mapping: JSON.parse(settledMapping) as ResumeMapping,
      jobDescription: jd,
      ...(title ? { jobTitle: title } : {}),
    }).then((res) => {
      if (!alive) return;
      setState(res.ok ? { status: 'ready', result: res.result } : { status: 'error' });
    });
    return () => {
      alive = false;
    };
  }, [settledMapping, jd, title]);
  return state;
}

/** One skill to strengthen: the encyclopedia's review points and a way to read more. */
function GapSkill({ skill, encyclopediaOn }: { skill: string; encyclopediaOn: boolean }) {
  const entry = encyclopediaOn ? skillEntryFor(skill) : null;
  const points = entry?.reviewPoints?.slice(0, 2) ?? [];
  return (
    <li className="resume-prepare__chip">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span>{skill}</span>
        {entry ? (
          <LearnLink href={encyclopediaHref(entry.id)} className="resume-prepare__skill-link">
            Open in encyclopedia
            <ArrowUpRight className="h-3 w-3" aria-hidden />
          </LearnLink>
        ) : null}
      </span>
      {points.length > 0 ? (
        <ul className="resume-prepare__review" aria-label={`Review points for ${skill}`}>
          {points.map((rp) => (
            <li key={rp.point}>
              <span className="font-medium text-ink2">{rp.point}</span>
              {rp.detail ? ` — ${rp.detail}` : null}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Turns the résumé being edited — plus an optional target role and job
 * description — into Learn practice: problems for its skill gaps, interview
 * questions saved to Scratch, and a mock interview seeded from it.
 */
export function PrepareWithLinearBits({
  mapping,
  resumeId = '',
  canUseAi = false,
  initialTarget,
}: {
  mapping: ResumeMapping;
  /** The studio's saved target job for this résumé, so Prepare starts from it. */
  initialTarget?: { role: string; description: string } | undefined;
  /** The saved résumé; empty or a guest `local-…` id uses the public encyclopedia route. */
  resumeId?: string;
  /** The signed-in owner has an AI route, so résumé questions can be rewritten with it. */
  canUseAi?: boolean;
}) {
  const headingId = useId();
  const roleId = useId();
  const jdId = useId();
  const { userId, isAnonymous } = useAuth();
  const { openProblem, navigateToAppUrl } = useWorkspaceNavigation();
  const catalog = useLiveCatalog();
  const featureGate = useFeatureGate();
  const mockPlan = useFeaturePlanPrompt('canvas', 'resume-studio-prepare');

  const [target, setTarget] = useState<PrepareTarget>(() => ({
    role: initialTarget?.role.trim() || tidyResumeText(mapping.experience?.[0]?.role),
    jobDescription: initialTarget?.description ?? '',
  }));
  const [notice, setNotice] = useState<BridgeNotice | null>(null);
  const deferredTarget = useDeferredValue(target);

  const learnResume = useMemo(() => toLearnResumeMapping(mapping), [mapping]);
  const { encyclopediaOn } = useSkillVocabulary();
  const jobMatch = useJobMatch(mapping, target.jobDescription, target.role);
  const plan = useMemo(
    () => planPractice(learnResume, deferredTarget, catalog.items),
    [learnResume, deferredTarget, catalog.items],
  );

  const practiceOn = featureGate(ROUTE_FLAG_GATES.workspace.keys);
  const boardOn = featureGate(ROUTE_FLAG_GATES.interview.keys);
  const scratchOn = featureGate(ROUTE_FLAG_GATES.scratch.keys);
  const mockOn = featureGate(['resume_studio', ...ROUTE_FLAG_GATES.interview.keys]);
  const scope = !isAnonymous && userId ? userId : null;

  // Board, Scratch and the interview room keep account data; guests sign in first.
  const withAccount = (run: (accountScope: string) => void) => {
    if (!scope) {
      promptSignIn();
      return;
    }
    run(scope);
    track('jobs_resume_prepare', { signed_in: 'yes' });
  };

  const pinToBoard = () =>
    withAccount(() => {
      const result = pinPracticeToBoard(plan.recommendedItems);
      setNotice(
        result === 'failed'
          ? { text: 'Couldn’t reach your board — please try again.' }
          : {
              text: `Pinned ${plan.recommendedItems.length} practice ${
                plan.recommendedItems.length === 1 ? 'problem' : 'problems'
              } to your board.`,
              link: { label: 'Open board', href: `${pagePath('interview')}?view=ideas` },
            },
      );
    });

  const saveToScratch = () =>
    withAccount(() => {
      saveQuestionsToScratch(learnResume, target);
      setNotice({
        text: 'Saved tailored interview questions to Scratch.',
        link: { label: 'Open Scratch', href: pagePath('scratch') },
      });
    });

  const startMock = () => {
    if (mockPlan.locked) {
      mockPlan.prompt();
      return;
    }
    withAccount((accountScope) => {
      seedMockInterview(accountScope, learnResume, target);
      navigateToAppUrl(`${pagePath('interview')}?view=prep`);
    });
  };

  if (!practiceOn && !boardOn && !scratchOn && !mockOn) {
    return (
      <p className="resume-prepare__empty">
        Practice tools aren’t available on this account right now.
      </p>
    );
  }

  return (
    <section aria-labelledby={headingId} className="resume-prepare">
      {/* The dock's own header names the panel; this one stays for assistive tech. */}
      <header className="sr-only">
        <h2 id={headingId}>Prepare with LinearBits</h2>
        <p>
          Practice what this role asks for: problems for your gaps, questions to rehearse, and a
          mock interview built from this résumé.
        </p>
      </header>

      <div className="resume-prepare__target">
        <label htmlFor={roleId} className="resume-prepare__label">
          Target role
        </label>
        <input
          id={roleId}
          value={target.role}
          onChange={(event) => setTarget((prev) => ({ ...prev, role: event.target.value }))}
          placeholder="e.g. Staff Backend Engineer"
          className={FIELD}
        />
        <label htmlFor={jdId} className="resume-prepare__label">
          Job description <span className="font-normal text-ink3">(optional)</span>
        </label>
        <textarea
          id={jdId}
          value={target.jobDescription}
          onChange={(event) =>
            setTarget((prev) => ({ ...prev, jobDescription: event.target.value }))
          }
          rows={target.jobDescription.trim() ? 5 : 2}
          placeholder="Paste the posting to aim the practice at what it asks for."
          className={cn(FIELD, 'h-auto resize-y py-1.5 leading-relaxed')}
        />
      </div>

      {encyclopediaOn ? (
        <SkillInterviewPrep
          resumeId={resumeId}
          mapping={mapping}
          role={target.role}
          jobDescription={target.jobDescription}
          canUseAi={canUseAi}
        />
      ) : null}

      <div className="resume-prepare__skills">
        <h3 className="resume-prepare__subtitle">
          <Target className="h-3.5 w-3.5 text-ink3" aria-hidden />
          Skills to strengthen
        </h3>
        <ul className="resume-prepare__chips" aria-label="Skills to strengthen">
          {plan.gapSkills.map((skill) => (
            <GapSkill key={skill} skill={skill} encyclopediaOn={encyclopediaOn} />
          ))}
        </ul>
      </div>

      {jobMatch.status !== 'idle' ? (
        <div className="resume-prepare__ats" aria-live="polite">
          <h3 className="resume-prepare__subtitle">
            <Gauge className="h-3.5 w-3.5 text-ink3" aria-hidden />
            Match with this posting
          </h3>
          {jobMatch.status === 'loading' ? (
            <p className="text-sm text-ink3">Checking the posting’s keywords…</p>
          ) : jobMatch.status === 'error' ? (
            <p className="text-sm text-ink3">Couldn’t score this posting right now.</p>
          ) : (
            <>
              <p className="text-sm text-ink2">
                <strong className="text-ink tabular-nums">{jobMatch.result.score}/100</strong>{' '}
                keyword and role match
                {jobMatch.result.verdict ? ` · ${jobMatch.result.verdict}` : ''}
              </p>
              <p className="text-xs text-ink3">
                {jobMatch.result.matchedSkills.length} of the posting’s skills are on this résumé
                {jobMatch.result.missingSkills.length > 0
                  ? `; missing ${jobMatch.result.missingSkills.slice(0, 6).join(', ')}.`
                  : '.'}
              </p>
            </>
          )}
        </div>
      ) : null}

      {practiceOn ? (
        <div>
          <h3 className="resume-prepare__subtitle">
            <Code2 className="h-3.5 w-3.5 text-ink3" aria-hidden />
            Recommended practice
          </h3>
          {plan.recommendedItems.length > 0 ? (
            <ol className="resume-prepare__problems">
              {plan.recommendedItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => openProblem(item.id)}
                    className={PROBLEM_ROW}
                  >
                    {item.kind === 'reading' ? (
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                    ) : (
                      <Code2 className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate">{item.title}</span>
                    {item.difficulty ? <DifficultyChip difficulty={item.difficulty} /> : null}
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink3" aria-hidden />
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="resume-prepare__empty">
              Add a target role or job description to see matching problems.
            </p>
          )}
        </div>
      ) : null}

      {/* One row: the mock interview leads; the two saves are icon buttons beside it. */}
      <div className="flex flex-wrap items-center gap-1.5">
        {mockOn ? (
          <button
            type="button"
            onClick={startMock}
            className={ACTION_BUTTON}
            title={mockPlan.locked ? `Mock interviews come with ${mockPlan.planName}` : undefined}
          >
            <ProLockGlyph locked={mockPlan.locked}>
              <MessagesSquare className="h-3.5 w-3.5 text-ink3" aria-hidden />
            </ProLockGlyph>
            Mock interview from this résumé
            {mockPlan.locked ? <span className="sr-only">{PRO_LOCK_SR_SUFFIX}</span> : null}
          </button>
        ) : null}
        {boardOn && plan.recommendedItems.length > 0 ? (
          <button
            type="button"
            onClick={pinToBoard}
            className={ICON_BUTTON}
            aria-label="Pin to my board"
            title="Pin these problems to your board"
          >
            <Pin className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : null}
        {scratchOn ? (
          <button
            type="button"
            onClick={saveToScratch}
            className={ICON_BUTTON}
            aria-label="Save interview questions to Scratch"
            title="Save interview questions to Scratch"
          >
            <NotebookPen className="h-3.5 w-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      <div aria-live="polite" className="resume-prepare__status">
        {notice ? (
          <p>
            {notice.text}{' '}
            {notice.link ? (
              <LearnLink
                href={notice.link.href}
                className="font-medium text-ink underline underline-offset-2"
              >
                {notice.link.label}
              </LearnLink>
            ) : null}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The panel as the editor mounts it. Jobs routes don't load Learn's catalog
 * (only catalog routes mount its provider), so the panel brings its own and
 * the recommendations fill in once the live catalog arrives.
 */
export function PrepareWithLinearBitsPanel(props: Parameters<typeof PrepareWithLinearBits>[0]) {
  return (
    <CatalogProvider>
      <PrepareWithLinearBits {...props} />
    </CatalogProvider>
  );
}
