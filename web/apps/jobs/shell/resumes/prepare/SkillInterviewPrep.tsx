import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  Loader2,
  MessageCircleQuestion,
  Sparkles,
} from 'lucide-react';
import { useDebouncedValue } from '@jobs/hooks/useDebouncedValue';
import { LearnLink } from '@jobs/shell/components/LearnLink';
import { encyclopediaHref } from '@jobs/shell/jobs/detail/TechSkillHover';
import type { ResumeMapping } from '../data/resumesApi';
import {
  evaluateSkillAnswer,
  fetchSkillPrep,
  type ResumeSkillEvidence,
  type ResumeSkillPrepItem,
  type SkillAnswerEvaluation,
  type SkillInterviewQuestion,
  type SkillPrepPlan,
  type SkillQuestionKind,
} from './skillPrepApi';
import './skillPrep.css';

const KIND_LABEL: Record<SkillQuestionKind, string> = {
  concept: 'How it works',
  pitfall: 'Production pitfall',
  tradeoff: 'Trade-off',
  resume_experience: 'From your résumé',
};

const DIFFICULTY_LABEL: Record<SkillInterviewQuestion['difficulty'], string> = {
  core: 'Core',
  production: 'Production',
  staff: 'Staff',
};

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
  const mappingKey = useMemo(() => JSON.stringify(mapping), [mapping]);
  const settledMapping = useDebouncedValue(mappingKey, 1200);
  const settledRole = useDebouncedValue(role.trim(), 700);
  const settledJd = useDebouncedValue(jobDescription.trim(), 700);
  // Once sharpened, the plan stays AI-written: an edit marks it stale for a
  // Refresh rather than quietly swapping it for the plain questions.
  const [aiOn, setAiOn] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [stale, setStale] = useState(false);
  const [state, setState] = useState<PlanState>({ status: 'loading', plan: null });
  const lastRefresh = useRef(0);
  const shownFor = useRef<string | null>(null);
  const inputs = [resumeId, settledMapping, settledRole, settledJd].join('\n');

  useEffect(() => {
    const requested = refreshNonce !== lastRefresh.current;
    lastRefresh.current = refreshNonce;
    if (aiOn && !requested && shownFor.current?.startsWith(`${resumeId}\n`)) {
      setStale(shownFor.current !== inputs);
      return;
    }
    const controller = new AbortController();
    setState((prev) => ({ status: 'loading', plan: prev.plan }));
    void fetchSkillPrep(
      {
        resumeId,
        mapping: JSON.parse(settledMapping) as ResumeMapping,
        targetRole: settledRole,
        jobDescription: settledJd,
        useAi: aiOn,
      },
      controller.signal,
    ).then((res) => {
      if (controller.signal.aborted) return;
      if (res.ok) {
        shownFor.current = inputs;
        setStale(false);
      }
      setState((prev) =>
        res.ok
          ? { status: 'ready', plan: res.data }
          : { status: 'error', plan: prev.plan, error: res.error },
      );
    });
    return () => controller.abort();
  }, [resumeId, settledMapping, settledRole, settledJd, inputs, aiOn, refreshNonce]);

  const refresh = useCallback(() => setRefreshNonce((n) => n + 1), []);
  const sharpenWithAi = useCallback(() => {
    setAiOn(true);
    setRefreshNonce((n) => n + 1);
  }, []);
  return { state, stale, refresh, sharpenWithAi };
}

function EvaluationResult({ evaluation }: { evaluation: SkillAnswerEvaluation }) {
  const star = evaluation.starPresent;
  const beats: [string, boolean][] = [
    ['Situation', star.situation],
    ['Task', star.task],
    ['Action', star.action],
    ['Result', star.result],
  ];
  return (
    <div className="skill-prep__eval" aria-live="polite">
      <p className="skill-prep__eval-score">
        <strong className="tabular-nums">{evaluation.score}/100</strong>
        <span data-verdict={evaluation.verdict}>{evaluation.verdict}</span>
      </p>
      <ul className="skill-prep__star" aria-label="STAR structure">
        {beats.map(([label, present]) => (
          <li key={label} data-present={present ? '' : undefined}>
            {label}
            <span className="sr-only">{present ? ' present' : ' missing'}</span>
          </li>
        ))}
      </ul>
      {evaluation.coveredPoints.length > 0 ? (
        <div>
          <p className="skill-prep__label">You covered</p>
          <ul className="skill-prep__points" data-tone="good">
            {evaluation.coveredPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {evaluation.missedPoints.length > 0 ? (
        <div>
          <p className="skill-prep__label">Add next time</p>
          <ul className="skill-prep__points" data-tone="miss">
            {evaluation.missedPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {evaluation.matchedTerms.length > 0 ? (
        <p className="skill-prep__feedback">
          <span className="skill-prep__label">Terms you used: </span>
          {evaluation.matchedTerms.join(', ')}
        </p>
      ) : null}
      {evaluation.feedback ? <p className="skill-prep__feedback">{evaluation.feedback}</p> : null}
      {evaluation.improvedAnswer ? (
        <div>
          <p className="skill-prep__label">A stronger answer</p>
          <p className="skill-prep__feedback">{evaluation.improvedAnswer}</p>
        </div>
      ) : null}
    </div>
  );
}

function QuestionCard({
  question,
  practised,
  onPractised,
}: {
  question: SkillInterviewQuestion;
  practised: boolean;
  onPractised: (id: string) => void;
}) {
  const answerId = useId();
  const [open, setOpen] = useState<'answer' | 'practice' | null>(null);
  const [draft, setDraft] = useState('');
  const [checking, setChecking] = useState(false);
  const [evaluation, setEvaluation] = useState<SkillAnswerEvaluation | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = async () => {
    if (!draft.trim() || checking) return;
    setChecking(true);
    setError(null);
    const res = await evaluateSkillAnswer(question, draft);
    setChecking(false);
    if (!res.ok) {
      setError('Couldn’t check this answer right now — try again.');
      return;
    }
    setEvaluation(res.data);
    onPractised(question.id);
  };

  return (
    <li className="skill-prep__question" data-kind={question.kind}>
      <p className="skill-prep__question-meta">
        <span>{KIND_LABEL[question.kind] ?? question.kind}</span>
        <span aria-hidden>·</span>
        <span>{DIFFICULTY_LABEL[question.difficulty] ?? question.difficulty}</span>
        {practised ? (
          <span className="skill-prep__done">
            <CircleCheck className="h-3 w-3" aria-hidden />
            Practised
          </span>
        ) : null}
      </p>
      <p className="skill-prep__question-text">{question.question}</p>
      {question.whyAsked ? <p className="skill-prep__why">{question.whyAsked}</p> : null}
      <div className="skill-prep__question-actions">
        <button
          type="button"
          className="skill-prep__toggle"
          aria-expanded={open === 'answer'}
          onClick={() => setOpen((v) => (v === 'answer' ? null : 'answer'))}
        >
          {open === 'answer' ? 'Hide answer' : 'Show answer'}
        </button>
        <button
          type="button"
          className="skill-prep__toggle"
          aria-expanded={open === 'practice'}
          onClick={() => setOpen((v) => (v === 'practice' ? null : 'practice'))}
        >
          Practise
        </button>
      </div>
      {open === 'answer' ? (
        <div className="skill-prep__reveal">
          <p className="skill-prep__label">Points to hit</p>
          <ul className="skill-prep__points">
            {question.keyPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
          <p className="skill-prep__label">A strong answer</p>
          <p className="skill-prep__model">{question.modelAnswer}</p>
          {question.followUps.length > 0 ? (
            <>
              <p className="skill-prep__label">Likely follow-ups</p>
              <ul className="skill-prep__points">
                {question.followUps.map((follow) => (
                  <li key={follow}>{follow}</li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
      {open === 'practice' ? (
        <div className="skill-prep__reveal">
          <label htmlFor={answerId} className="skill-prep__label">
            Your answer
          </label>
          <textarea
            id={answerId}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={5}
            maxLength={12000}
            placeholder="Answer as you would out loud. For résumé questions: situation, task, what you did, and the result."
            className="resume-prepare__input resize-y"
          />
          <div className="skill-prep__question-actions">
            <button
              type="button"
              className="skill-prep__check"
              onClick={() => void check()}
              disabled={!draft.trim() || checking}
            >
              {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
              Check my answer
            </button>
          </div>
          {error ? (
            <p className="skill-prep__note" role="alert">
              {error}
            </p>
          ) : null}
          {evaluation ? <EvaluationResult evaluation={evaluation} /> : null}
        </div>
      ) : null}
    </li>
  );
}

function SkillCard({
  item,
  expanded,
  onToggle,
  practised,
  onPractised,
  encyclopediaOn,
}: {
  item: ResumeSkillPrepItem;
  expanded: boolean;
  onToggle: () => void;
  practised: Set<string>;
  onPractised: (id: string) => void;
  encyclopediaOn: boolean;
}) {
  const bodyId = useId();
  const { skill } = item;
  const done = item.questions.filter((q) => practised.has(q.id)).length;
  const points = skill.reviewPoints?.slice(0, 3) ?? [];
  return (
    <li className="skill-prep__skill" data-expanded={expanded ? '' : undefined}>
      <button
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
        <ChevronDown className="skill-prep__chevron h-3.5 w-3.5" aria-hidden />
      </button>
      {expanded ? (
        <div id={bodyId} className="skill-prep__skill-body">
          {skill.summary ? <p className="skill-prep__summary">{skill.summary}</p> : null}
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
          {encyclopediaOn ? (
            <LearnLink href={encyclopediaHref(skill.id)} className="resume-prepare__skill-link">
              Read {skill.name} in the encyclopedia
              <ArrowUpRight className="h-3 w-3" aria-hidden />
            </LearnLink>
          ) : null}
          <ol className="skill-prep__questions" aria-label={`Interview questions on ${skill.name}`}>
            {item.questions.map((question) => (
              <QuestionCard
                key={question.id}
                question={question}
                practised={practised.has(question.id)}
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
  encyclopediaOn = true,
}: {
  resumeId: string;
  mapping: ResumeMapping;
  role: string;
  jobDescription: string;
  canUseAi?: boolean;
  encyclopediaOn?: boolean;
}) {
  const headingId = useId();
  const { state, stale, refresh, sharpenWithAi } = useSkillPrepPlan(
    resumeId,
    mapping,
    role,
    jobDescription,
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  const [practised, setPractised] = useState<Set<string>>(() => readPractised(resumeId));
  const [postingOnly, setPostingOnly] = useState(false);

  useEffect(() => setPractised(readPractised(resumeId)), [resumeId]);

  const markPractised = useCallback(
    (id: string) =>
      setPractised((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        writePractised(resumeId, next);
        return next;
      }),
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
          <MessageCircleQuestion className="h-3.5 w-3.5 text-ink3" aria-hidden />
          Questions on your skills
        </h3>
        {state.status === 'loading' ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-ink3" aria-label="Loading questions" />
        ) : null}
      </div>

      {plan && items.length > 0 ? (
        <p className="skill-prep__meta">
          {items.length} {items.length === 1 ? 'skill' : 'skills'} · {questionTotal} questions ·{' '}
          {practisedTotal} practised
          {plan.source === 'encyclopedia+ai' ? (
            <span className="skill-prep__badge" data-tone="ai">
              <Sparkles className="h-3 w-3" aria-hidden />
              AI-sharpened
            </span>
          ) : null}
        </p>
      ) : null}

      {postingCount > 0 ||
      (canUseAi && plan && items.length > 0 && plan.source !== 'encyclopedia+ai') ? (
        <div className="skill-prep__toolbar">
          {postingCount > 0 ? (
            <button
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
              type="button"
              className="skill-prep__toggle"
              onClick={sharpenWithAi}
              disabled={state.status === 'loading'}
              title="Rewrite the résumé questions for your first skills with your AI key"
            >
              <Sparkles className="h-3 w-3" aria-hidden />
              Sharpen with AI
            </button>
          ) : null}
        </div>
      ) : null}

      {state.status === 'error' ? (
        <p className="resume-prepare__empty" role="alert">
          {plan
            ? 'Couldn’t refresh these questions. '
            : 'Couldn’t load questions for this résumé right now. '}
          <button type="button" className="skill-prep__toggle" onClick={refresh}>
            Try again
          </button>
        </p>
      ) : stale ? (
        <p className="resume-prepare__empty">
          Your résumé changed since these questions were sharpened.{' '}
          <button type="button" className="skill-prep__toggle" onClick={refresh}>
            <Sparkles className="h-3 w-3" aria-hidden />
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
              onPractised={markPractised}
              encyclopediaOn={encyclopediaOn}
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
