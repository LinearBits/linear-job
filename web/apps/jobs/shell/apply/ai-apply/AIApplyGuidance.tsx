import { ArrowRight, BookOpen, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { useAnswerRequests } from '../answers/useAnswerRequests';
import { AUTO_THRESHOLD_DEFAULT, type AIApplySettings } from './aiApplyApi';

/**
 * What the engine does on its own in the chosen mode, in one sentence, with
 * the one place to go next: the sent applications, or Setup to change it.
 */
export function AIApplyModeBanner({
  settings,
  submitted,
  onOpenActivity,
  onOpenSetup,
}: {
  settings: AIApplySettings;
  submitted: number;
  onOpenActivity: () => void;
  onOpenSetup: () => void;
}) {
  if (!settings.enabled) return null;
  const threshold = settings.autoThreshold ?? AUTO_THRESHOLD_DEFAULT;
  const lead =
    settings.mode === 'hybrid'
      ? 'Auto-applying to your best matches.'
      : settings.mode === 'auto'
        ? 'Auto-applying to every new match.'
        : 'Nothing is sent until you approve it.';
  const rest =
    settings.mode === 'hybrid'
      ? `Matches at ${threshold}%+ fit go out for you; review the rest in Quick review.`
      : settings.mode === 'auto'
        ? 'Swipe in Quick review to send a role sooner or keep it out.'
        : 'Approve a match in Quick review and AI Apply handles the application.';
  return (
    <div role="note" aria-label="How AI Apply is working" className="jobs-ai-banner">
      <Sparkles className="size-4 shrink-0 text-[var(--accent)]" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-semibold text-ink">{lead}</span> {rest}
      </p>
      {submitted > 0 ? (
        <button type="button" className="jobs-ai-banner__action" onClick={onOpenActivity}>
          View {submitted === 1 ? '1 application' : `${submitted.toLocaleString()} applications`}
          <ArrowRight className="size-3.5" aria-hidden />
        </button>
      ) : (
        <button type="button" className="jobs-ai-banner__action" onClick={onOpenSetup}>
          Change mode
          <ArrowRight className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/**
 * Questions AI Apply met on real forms and could not answer. One answer in the
 * Answer Library keeps every later application with the same question moving.
 */
export function AIApplyAnswerNudge() {
  const { total } = useAnswerRequests();
  if (total <= 0) return null;
  return (
    <div
      role="note"
      aria-label="Unanswered application questions"
      data-tone="ask"
      className="jobs-ai-banner"
    >
      <BookOpen className="size-4 shrink-0 text-ink2" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-semibold text-ink">
          {total === 1
            ? '1 application question is still unanswered.'
            : `${total} application questions are still unanswered.`}
        </span>{' '}
        Answer {total === 1 ? 'it' : 'them'} once in your Answer Library and future applications
        move faster.
      </p>
      <Link to={APPLY_CARDS.answers.to} className="jobs-ai-banner__action">
        Open Answer Library
        <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </div>
  );
}
