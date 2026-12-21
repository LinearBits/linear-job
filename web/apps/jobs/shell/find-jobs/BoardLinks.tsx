import { Link } from 'react-router-dom';
import { CheckCircle2Icon, ExternalLinkIcon, PlugIcon } from 'lucide-react';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { JOB_BOARDS } from './jobBoards';

/** The same search opened on the big job boards, where Job Companion scores and saves postings. */
export function BoardLinks({ role, place }: { role: string; place: string }) {
  const { state: companion } = useCompanionBridge();
  const linked = companion.installed && companion.connected;
  return (
    <section
      aria-label="Search job boards"
      className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 whitespace-nowrap text-xs text-ink3"
    >
      <span>{role ? `Search “${role}” on` : 'Search on'}</span>
      <ul className="contents" aria-label="Job boards">
        {JOB_BOARDS.map((board) => (
          <li key={board.id} className="contents">
            <a
              href={board.url(role, place)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-edge px-2 py-0.5 font-medium text-ink2 hover:border-accent hover:text-accent"
            >
              {board.name}
              <ExternalLinkIcon className="size-3 text-ink3" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      {linked ? (
        <span className="inline-flex items-center gap-1">
          <CheckCircle2Icon className="size-3.5 text-good" aria-hidden />
          Job Companion is on
        </span>
      ) : (
        <Link
          to={APPLY_CARDS.extension.to}
          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
        >
          <PlugIcon className="size-3.5" aria-hidden />
          {companion.installed ? 'Connect Job Companion' : 'Add Job Companion to Chrome'}
        </Link>
      )}
    </section>
  );
}
