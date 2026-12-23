import { MessageSquareQuoteIcon, UserRoundIcon } from 'lucide-react';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { ApplyCard, useScrollToHashCard } from './ApplyCard';
import { AnswerLibraryPanel } from './answers/AnswerLibraryPanel';
import { ApplicantProfilePanel } from './profile/ApplicantProfilePanel';

/**
 * Auto-apply › Profile & answers: the applicant details autofill uses beside
 * the reusable screening answers, side by side on wide screens. The profile is
 * the long form, so the answers column stays in view while it scrolls.
 */
export function ProfileAnswersPage() {
  useScrollToHashCard();
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <ApplyCard
        title="Applicant profile"
        icon={UserRoundIcon}
        hint="What autofill puts into application forms."
      >
        <ApplicantProfilePanel />
      </ApplyCard>
      <ApplyCard
        id={APPLY_CARDS.answers.id}
        title="Screening answers"
        icon={MessageSquareQuoteIcon}
        hint="Favorites (♥) stay on top; a default (★) goes into every kit."
        className="xl:sticky xl:top-3 xl:max-h-[calc(100dvh-8rem)] xl:overflow-y-auto"
      >
        <AnswerLibraryPanel />
      </ApplyCard>
    </div>
  );
}
