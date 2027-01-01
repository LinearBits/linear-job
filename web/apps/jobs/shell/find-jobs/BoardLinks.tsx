import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2Icon, ExternalLinkIcon, PanelRightOpenIcon, PlugIcon } from 'lucide-react';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { companionCan } from '@jobs/shell/hub/shared/companionCapabilities';
import { companionReady } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { JOB_BOARDS } from './jobBoards';

/** The same search opened on the big job boards, where Job Companion scores and saves postings. */
export function BoardLinks({ role, place }: { role: string; place: string }) {
  const rowRef = useRef<HTMLElement>(null);
  useScrollRow(rowRef);
  const { state: companion, openSidePanel } = useCompanionBridge();
  const [problem, setProblem] = useState('');
  const linked = companion.installed && companionReady(companion);
  const openMySites = async () => {
    setProblem('');
    try {
      // Nothing typed here leaves the search in Job Companion as it is.
      await openSidePanel({ tab: 'home', ...(role || place ? { search: { role, place } } : {}) });
    } catch {
      setProblem('Press Alt+Shift+K to open Job Companion.');
    }
  };
  return (
    <section
      ref={rowRef}
      aria-label="Search job boards"
      className="flex min-w-0 items-center gap-2 overflow-x-auto whitespace-nowrap text-[12px] text-ink3 sm:flex-wrap"
    >
      <span className="shrink-0">Search on</span>
      <ul className="contents" aria-label="Job boards">
        {JOB_BOARDS.map((board) => (
          <li key={board.id} className="contents">
            <a
              href={board.url(role, place)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-7 items-center gap-1 rounded-md border border-edge px-2 font-medium text-ink2 hover:border-accent hover:text-[var(--accent-text)] max-sm:min-h-11"
            >
              {board.name}
              <ExternalLinkIcon className="size-3 text-ink3" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      {linked && companionCan(companion, 'jobSites') ? (
        <>
          <button
            type="button"
            tabIndex={0}
            onClick={() => void openMySites()}
            className="inline-flex items-center gap-1 font-medium text-[var(--accent-text)] hover:underline max-sm:min-h-11"
          >
            <PanelRightOpenIcon className="size-3.5" aria-hidden />
            All my job sites
          </button>
          <span role="status">{problem}</span>
        </>
      ) : linked ? (
        <span className="inline-flex items-center gap-1">
          <CheckCircle2Icon className="size-3.5 text-good" aria-hidden />
          Job Companion is on
        </span>
      ) : (
        <Link
          to={APPLY_CARDS.extension.to}
          className="inline-flex items-center gap-1 font-medium text-[var(--accent-text)] hover:underline max-sm:min-h-11"
        >
          <PlugIcon className="size-3.5" aria-hidden />
          {companion.installed ? 'Connect Job Companion' : 'Add Job Companion to Chrome'}
        </Link>
      )}
    </section>
  );
}
