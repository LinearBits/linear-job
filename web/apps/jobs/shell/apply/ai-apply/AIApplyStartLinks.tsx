import { Link } from 'react-router-dom';
import { APPLY_CARDS, JOBS_PATHS } from '@jobs/jobsPaths';

const START_LINKS = [
  { to: APPLY_CARDS.extension.to, label: 'Set up extension' },
  { to: JOBS_PATHS.search, label: 'Find jobs' },
  { to: APPLY_CARDS.answers.to, label: 'Sample answers' },
  { to: JOBS_PATHS.applyCoverLetters, label: 'Sample letters' },
] as const;

/** Shared quick-start links for AI Apply empty and onboarding states. */
export function AIApplyStartLinks({ className }: { className?: string }) {
  return (
    <ul
      className={
        className ?? 'flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-medium text-ink2'
      }
    >
      {START_LINKS.map((item) => (
        <li key={item.to}>
          <Link to={item.to} className="jobs-touch-link hover:text-ink hover:underline">
            {item.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
