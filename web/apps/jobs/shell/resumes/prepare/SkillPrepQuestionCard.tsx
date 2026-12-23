import { useId, useState } from 'react';
import { CircleCheckIcon, Loader2Icon } from 'lucide-react';
import {
  evaluateSkillAnswer,
  type SkillAnswerEvaluation,
  type SkillInterviewQuestion,
  type SkillQuestionKind,
} from './skillPrepApi';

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

export function SkillPrepQuestionCard({
  question,
  practised,
  onTogglePractised,
  onPractised,
}: {
  question: SkillInterviewQuestion;
  practised: boolean;
  onTogglePractised: (skillId: string, questionId: string) => void;
  onPractised: (skillId: string, questionId: string) => void;
}) {
  const answerId = useId();
  const [open, setOpen] = useState<'answer' | 'practice' | null>(null);
  const [answerDepth, setAnswerDepth] = useState<'concise' | 'deep'>('concise');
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
    onPractised(question.skillId, question.id);
  };

  const hasTieredAnswers = Boolean(question.conciseAnswer || question.deepAnswer);
  const displayedAnswer = hasTieredAnswers
    ? answerDepth === 'concise'
      ? question.conciseAnswer || question.modelAnswer
      : question.deepAnswer || question.modelAnswer
    : question.modelAnswer;

  return (
    <li className="skill-prep__question" data-kind={question.kind}>
      <p className="skill-prep__question-meta">
        <span>{KIND_LABEL[question.kind] ?? question.kind}</span>
        <span aria-hidden>·</span>
        <span>{DIFFICULTY_LABEL[question.difficulty] ?? question.difficulty}</span>
        {question.source === 'curated' ? (
          <span className="skill-prep__badge" data-tone="ai">
            Curated
          </span>
        ) : null}
        {practised ? (
          <span className="skill-prep__done">
            <CircleCheckIcon className="h-3 w-3" aria-hidden />
            Practised
          </span>
        ) : null}
      </p>
      <p className="skill-prep__question-text">{question.question}</p>
      {question.whyAsked ? <p className="skill-prep__why">{question.whyAsked}</p> : null}
      <div className="skill-prep__question-actions">
        <button
          tabIndex={0}
          type="button"
          className="skill-prep__toggle"
          aria-expanded={open === 'answer'}
          onClick={() => setOpen((v) => (v === 'answer' ? null : 'answer'))}
        >
          {open === 'answer' ? 'Hide answer' : 'Show answer'}
        </button>
        <button
          tabIndex={0}
          type="button"
          className="skill-prep__toggle"
          aria-expanded={open === 'practice'}
          onClick={() => setOpen((v) => (v === 'practice' ? null : 'practice'))}
        >
          Practise
        </button>
        <button
          tabIndex={0}
          type="button"
          className="skill-prep__toggle"
          aria-pressed={practised}
          onClick={() => onTogglePractised(question.skillId, question.id)}
        >
          {practised ? 'Unmark practised' : 'Mark practised'}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="skill-prep__label m-0">A strong answer</p>
            {hasTieredAnswers ? (
              <div className="flex items-center gap-1" role="group" aria-label="Answer depth">
                <button
                  tabIndex={0}
                  type="button"
                  className="skill-prep__toggle"
                  aria-pressed={answerDepth === 'concise'}
                  onClick={() => setAnswerDepth('concise')}
                >
                  30s TL;DR
                </button>
                <button
                  tabIndex={0}
                  type="button"
                  className="skill-prep__toggle"
                  aria-pressed={answerDepth === 'deep'}
                  onClick={() => setAnswerDepth('deep')}
                >
                  Deep dive
                </button>
              </div>
            ) : null}
          </div>
          <p className="skill-prep__model">{displayedAnswer}</p>
          {question.redFlags && question.redFlags.length > 0 ? (
            <div className="border-l-2 border-[color-mix(in_oklab,var(--warn)_60%,transparent)] pl-2">
              <p className="skill-prep__label">Red flags to avoid</p>
              <ul className="skill-prep__points" data-tone="miss">
                {question.redFlags.map((flag) => (
                  <li key={flag}>{flag}</li>
                ))}
              </ul>
            </div>
          ) : null}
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
              tabIndex={0}
              type="button"
              className="skill-prep__check"
              onClick={() => void check()}
              disabled={!draft.trim() || checking}
            >
              {checking ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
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
