import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  KeyRoundIcon,
  Loader2Icon,
  MessageCircleQuestionIcon,
  SparklesIcon,
} from 'lucide-react';
import { navigateToAppUrl, pagePath } from '@/lib/navigation/appRoute';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import { useJobsConnectAIOptional } from '@jobs/shell/settings/JobsConnectAIProvider';
import type { ResumeMapping } from '../data/resumesApi';
import {
  fetchSkillPrep,
  fetchSyncedTechPrepState,
  toggleSyncedTechPrepQuestion,
  type ResumeSkillEvidence,
  type ResumeSkillPrepItem,
  type SkillPrepPlan,
} from './skillPrepApi';
import { SkillPrepQuestionCard } from './SkillPrepQuestionCard';
import './skillPrep.css';

const PRACTISED_KEY = 'jobs.resume.skillprep.practised.v1.';

function readPractised(resumeId: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(PRACTISED_KEY + resumeId);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [],
    );
  } catch {
    return new Set();
  }
}

function writePractised(resumeId: string, ids: Set<string>) {
  try {
    window.localStorage.setItem(PRACTISED_KEY + resumeId, JSON.stringify([...ids]));
  } catch {
    // Storage is a convenience; progress still shows for this visit.
  }
}

function evidenceLabel(ev: ResumeSkillEvidence): string {
  switch (ev.source) {
    case 'experience':
      return [ev.role, ev.company].filter(Boolean).join(' · ') || 'Experience';
    case 'project':
      return ev.projectName ? `Project · ${ev.projectName}` : 'Project';
    case 'summary':
      return 'Summary';
    default:
      return 'Skills section';
  }
}

type PlanState =
  | { status: 'loading'; plan: SkillPrepPlan | null }
  | { status: 'ready'; plan: SkillPrepPlan }
  | { status: 'error'; plan: SkillPrepPlan | null; error: string };

/**
 * Loads the skill prep plan for the résumé and target. The résumé is compared
 * by content, so autosave re-renders don't refetch; edits do after a pause.
 */
function useSkillPrepPlan(
  resumeId: string,
  mapping: ResumeMapping,
  role: string,
  jobDescription: string,
) {
  const runtime = useAppRuntime();
  const mappingKey = useMemo(() => JSON.stringify(mapping), [mapping]);
  const settledMapping = useDebouncedValue(mappingKey, 1200);
  const settledRole = useDebouncedValue(role.trim(), 700);
  const settledJd = useDebouncedValue(jobDescription.trim(), 700);
  // Once sharpened, the plan stays AI-written: an edit marks it stale for a
  // Refresh rather than quietly swapping it for the plain questions.
  const [aiOn, setAiOn] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const inputs = [resumeId, settledMapping, settledRole, settledJd].join('\n');
  const [activeRequest, setActiveRequest] = useState(() => ({
    inputs,
    settledMapping,
    settledRole,
    settledJd,
    aiOn: false,
    nonce: 0,
  }));

  useEffect(() => {
    if (aiOn && activeRequest.inputs.startsWith(`${resumeId}\n`)) return;
    setActiveRequest((prev) =>
      prev.inputs === inputs && prev.aiOn === aiOn && prev.nonce === refreshNonce
        ? prev
        : { inputs, settledMapping, settledRole, settledJd, aiOn, nonce: refreshNonce },
    );
  }, [
    aiOn,
    activeRequest.inputs,
    inputs,
    refreshNonce,
    resumeId,
    settledJd,
    settledMapping,
    settledRole,
  ]);

  const query = useQuery(
    {
      queryKey: [
        'resumes',
        'skill-prep',
        resumeId,
        activeRequest.settledMapping,
        activeRequest.settledRole,
        activeRequest.settledJd,
        activeRequest.aiOn,
        activeRequest.nonce,
      ],
      queryFn: async ({ signal }) => {
        const plan = await fetchSkillPrep(
          {
            resumeId,
            mapping: JSON.parse(activeRequest.settledMapping) as ResumeMapping,
            targetRole: activeRequest.settledRole,
            jobDescription: activeRequest.settledJd,
            useAi: activeRequest.aiOn,
          },
          signal,
        );
        if (!plan.ok) throw new Error(plan.error);
        return plan.data;
      },
      // Each read may be a paid AI request: a session refresh must not repeat it.
      staleTime: 'static',
      retry: false,
      networkMode: 'always',
    },
    runtime.queryClient,
  );

  const lastPlanRef = useRef<SkillPrepPlan | null>(null);
  if (query.data) lastPlanRef.current = query.data;
  const stale =
    aiOn && activeRequest.inputs.startsWith(`${resumeId}\n`) && activeRequest.inputs !== inputs;

  const state: PlanState = query.isFetching
    ? { status: 'loading', plan: lastPlanRef.current }
    : query.isError
      ? {
          status: 'error',
          plan: lastPlanRef.current,
          error: query.error.message || 'Failed to load skill prep',
        }
      : query.data
        ? { status: 'ready', plan: query.data }
        : { status: 'loading', plan: lastPlanRef.current };

  const refresh = useCallback(() => {
    const nextNonce = refreshNonce + 1;
    setRefreshNonce(nextNonce);
    setActiveRequest({ inputs, settledMapping, settledRole, settledJd, aiOn, nonce: nextNonce });
  }, [aiOn, inputs, refreshNonce, settledJd, settledMapping, settledRole]);

  const sharpenWithAi = useCallback(() => {
    const nextNonce = refreshNonce + 1;
    setAiOn(true);
    setRefreshNonce(nextNonce);
    setActiveRequest({
      inputs,
      settledMapping,
      settledRole,
      settledJd,
      aiOn: true,
      nonce: nextNonce,
    });
  }, [inputs, refreshNonce, settledJd, settledMapping, settledRole]);

  return { state, stale, refresh, sharpenWithAi };
}

function openEncyclopediaRoute(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  event.preventDefault();
  navigateToAppUrl(href);
}

function SkillCard({
  item,
  expanded,
  onToggle,
  practised,
  onTogglePractised,
  onPractised,
}: {
  item: ResumeSkillPrepItem;
  expanded: boolean;
  onToggle: () => void;
  practised: Set<string>;
  onTogglePractised: (skillId: string, questionId: string) => void;
  onPractised: (skillId: string, questionId: string) => void;
}) {
  const bodyId = useId();
  const { skill } = item;
  const done = item.questions.filter((q) => practised.has(q.id)).length;
  const points = skill.reviewPoints?.slice(0, 3) ?? [];
  const techHref = `${pagePath('tech')}/${encodeURIComponent(skill.id)}`;
  const drillBankHref = `${pagePath('tech')}?mode=questions&skills=${encodeURIComponent(skill.id)}`;
  return (
    <li className="skill-prep__skill" data-expanded={expanded ? '' : undefined}>
      <button
        tabIndex={0}
        type="button"
        className="skill-prep__skill-head"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={onToggle}
      >
        <span className="skill-prep__skill-name">{skill.name}</span>
        {item.inJobDescription ? (
          <span className="skill-prep__badge" data-tone="posting">
            In posting
          </span>
        ) : null}
        {!item.declaredInSkills ? (
          <span className="skill-prep__badge" title="Found in your bullets, not your skills list">
            Mentioned
          </span>
        ) : null}
        <span className="skill-prep__count tabular-nums">
          {done}/{item.questions.length}
        </span>
        <ChevronDownIcon className="skill-prep__chevron h-3.5 w-3.5" aria-hidden />
      </button>
      {expanded ? (
        <div id={bodyId} className="skill-prep__skill-body">
          {skill.summary ? <p className="skill-prep__summary">{skill.summary}</p> : null}
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <a
              href={techHref}
              onClick={(e) => openEncyclopediaRoute(e, techHref)}
              className="inline-flex items-center gap-0.5 font-medium text-ink2 hover:text-ink hover:underline"
            >
              Open in Encyclopedia
              <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
            </a>
            <a
              href={drillBankHref}
              onClick={(e) => openEncyclopediaRoute(e, drillBankHref)}
              className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
            >
              Drill in Interview Bank
              <ArrowUpRightIcon className="h-3 w-3" aria-hidden />
            </a>
          </div>
          {item.evidence.length > 0 ? (
            <div>
              <p className="skill-prep__label">Where your résumé shows it</p>
              <ul className="skill-prep__evidence">
                {item.evidence.slice(0, 3).map((ev, index) => (
                  <li key={`${ev.source}-${index}`}>
                    <span className="skill-prep__evidence-where">{evidenceLabel(ev)}</span>
                    {ev.source !== 'skills' && ev.snippet ? <span>“{ev.snippet}”</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {points.length > 0 ? (
            <div>
              <p className="skill-prep__label">Points to remember</p>
              <ul className="skill-prep__points">
                {points.map((rp) => (
                  <li key={rp.point}>
                    <span className="font-medium text-ink2">{rp.point}</span>
                    {rp.detail ? ` — ${rp.detail}` : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <ol className="skill-prep__questions" aria-label={`Interview questions on ${skill.name}`}>
            {item.questions.map((question) => (
              <SkillPrepQuestionCard
                key={question.id}
                question={question}
                practised={practised.has(question.id)}
                onTogglePractised={onTogglePractised}
                onPractised={onPractised}
              />
            ))}
          </ol>
        </div>
      ) : null}
    </li>
  );
}

/**
 * Interview questions about each skill on the résumé: what the encyclopedia
 * says to know, where the résumé claims it, four questions per skill (how it
 * works, a production pitfall, a trade-off, and one about the candidate's own
 * bullet), model answers, and a practice box that grades a written answer.
 */
export function SkillInterviewPrep({
  resumeId,
  mapping,
  role,
  jobDescription,
  canUseAi = false,
}: {
  resumeId: string;
  mapping: ResumeMapping;
  role: string;
  jobDescription: string;
  canUseAi?: boolean;
}) {
  const headingId = useId();
  const { state, stale, refresh, sharpenWithAi } = useSkillPrepPlan(
    resumeId,
    mapping,
    role,
    jobDescription,
  );
  const runtime = useAppRuntime();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [practised, setPractised] = useState<Set<string>>(() => readPractised(resumeId));
  const practisedRef = useRef(practised);
  practisedRef.current = practised;
  const [postingOnly, setPostingOnly] = useState(false);
  const connectAi = useJobsConnectAIOptional();

  const syncedQuery = useQuery(
    {
      queryKey: ['resumes', 'skill-prep-synced', resumeId],
      queryFn: ({ signal }) => fetchSyncedTechPrepState(signal),
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );

  useEffect(() => {
    setPractised(readPractised(resumeId));
  }, [resumeId]);

  useEffect(() => {
    const cloudIds = syncedQuery.data;
    if (!cloudIds || cloudIds.length === 0) return;
    setPractised((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const id of cloudIds) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      if (changed) writePractised(resumeId, next);
      return changed ? next : prev;
    });
  }, [resumeId, syncedQuery.data]);

  const markPractised = useCallback(
    (skillId: string, questionId: string) => {
      setPractised((prev) => {
        if (prev.has(questionId)) return prev;
        const next = new Set(prev);
        next.add(questionId);
        writePractised(resumeId, next);
        return next;
      });
      void toggleSyncedTechPrepQuestion(skillId, questionId, true);
    },
    [resumeId],
  );

  const togglePractised = useCallback(
    (skillId: string, questionId: string) => {
      const nextPractised = !practisedRef.current.has(questionId);
      const next = new Set(practisedRef.current);
      if (nextPractised) next.add(questionId);
      else next.delete(questionId);
      practisedRef.current = next;
      writePractised(resumeId, next);
      setPractised(next);
      void toggleSyncedTechPrepQuestion(skillId, questionId, nextPractised);
    },
    [resumeId],
  );

  const plan = state.plan;
  const items = useMemo(() => plan?.items ?? [], [plan]);
  const postingCount = items.filter((item) => item.inJobDescription).length;
  const shown =
    postingOnly && postingCount > 0 ? items.filter((item) => item.inJobDescription) : items;
  const questionTotal = items.reduce((sum, item) => sum + item.questions.length, 0);
  const practisedTotal = items.reduce(
    (sum, item) => sum + item.questions.filter((q) => practised.has(q.id)).length,
    0,
  );

  return (
    <section className="skill-prep" aria-labelledby={headingId}>
      <div className="skill-prep__head">
        <h3 id={headingId} className="resume-prepare__subtitle">
          <MessageCircleQuestionIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
          Questions on your skills
        </h3>
        {state.status === 'loading' ? (
          <Loader2Icon
            className="h-3.5 w-3.5 animate-spin text-ink3"
            aria-label="Loading questions"
          />
        ) : null}
      </div>

      {plan && items.length > 0 ? (
        <p className="skill-prep__meta">
          {items.length} {items.length === 1 ? 'skill' : 'skills'} · {questionTotal} questions ·{' '}
          {practisedTotal} practised
          {plan.source === 'encyclopedia+ai' ? (
            <span className="skill-prep__badge" data-tone="ai">
              <SparklesIcon className="h-3 w-3" aria-hidden />
              AI-sharpened
            </span>
          ) : null}
        </p>
      ) : null}

      {postingCount > 0 || (plan && items.length > 0 && plan.source !== 'encyclopedia+ai') ? (
        <div className="skill-prep__toolbar">
          {postingCount > 0 ? (
            <button
              tabIndex={0}
              type="button"
              className="skill-prep__toggle"
              aria-pressed={postingOnly}
              onClick={() => setPostingOnly((v) => !v)}
            >
              Only skills the posting asks for ({postingCount})
            </button>
          ) : null}
          {canUseAi && plan && items.length > 0 && plan.source !== 'encyclopedia+ai' ? (
            <button
              tabIndex={0}
              type="button"
              className="skill-prep__toggle"
              onClick={sharpenWithAi}
              disabled={state.status === 'loading'}
              title="Rewrite the résumé questions for your first skills with your AI key"
            >
              <SparklesIcon className="h-3 w-3" aria-hidden />
              Sharpen with AI
            </button>
          ) : !canUseAi &&
            connectAi &&
            plan &&
            items.length > 0 &&
            plan.source !== 'encyclopedia+ai' ? (
            <button
              tabIndex={0}
              type="button"
              className="skill-prep__toggle"
              onClick={() =>
                connectAi.openConnectAi({
                  reason:
                    'Connect your LLM provider to sharpen interview questions with your résumé.',
                  onConnected: () => sharpenWithAi(),
                })
              }
            >
              <KeyRoundIcon className="h-3 w-3" aria-hidden />
              Connect LLM to sharpen
            </button>
          ) : null}
        </div>
      ) : null}

      {state.status === 'error' ? (
        <p className="resume-prepare__empty" role="alert">
          {plan
            ? 'Couldn’t refresh these questions. '
            : 'Couldn’t load questions for this résumé right now. '}
          <button tabIndex={0} type="button" className="skill-prep__toggle" onClick={refresh}>
            Try again
          </button>
        </p>
      ) : stale ? (
        <p className="resume-prepare__empty">
          Your résumé changed since these questions were sharpened.{' '}
          <button tabIndex={0} type="button" className="skill-prep__toggle" onClick={refresh}>
            <SparklesIcon className="h-3 w-3" aria-hidden />
            Refresh
          </button>
        </p>
      ) : null}

      {plan && items.length === 0 ? (
        <p className="resume-prepare__empty">
          Add skills, or name tools in your bullets, to get interview questions on them.
        </p>
      ) : null}

      {shown.length > 0 ? (
        <ul className="skill-prep__skills" aria-label="Skills on this résumé">
          {shown.map((item) => (
            <SkillCard
              key={item.skill.id}
              item={item}
              expanded={expanded === item.skill.id}
              onToggle={() => setExpanded((cur) => (cur === item.skill.id ? null : item.skill.id))}
              practised={practised}
              onTogglePractised={togglePractised}
              onPractised={markPractised}
            />
          ))}
        </ul>
      ) : null}

      {plan && plan.missingJobSkills.length > 0 ? (
        <p className="skill-prep__note">
          The posting also asks for <strong>{plan.missingJobSkills.slice(0, 6).join(', ')}</strong>{' '}
          — not on your résumé, so expect to be asked how you would learn or approach them.
        </p>
      ) : null}
      {plan && plan.unmatchedSkills.length > 0 ? (
        <p className="skill-prep__note">
          No encyclopedia entry yet for {plan.unmatchedSkills.slice(0, 8).join(', ')}.
        </p>
      ) : null}
    </section>
  );
}
