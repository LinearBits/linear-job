import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, MapPin, Plug, Search } from 'lucide-react';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { jobsAccountScope } from '@jobs/store/jobsAccountScope';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { JOB_BOARDS } from './jobBoards';

const storageKey = () => `linear-jobs:board-search:v1:${jobsAccountScope()}`;

function lastSearch(): { role: string; place: string } {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey()) ?? '{}') as {
      role?: unknown;
      place?: unknown;
    };
    return {
      role: typeof saved.role === 'string' ? saved.role.slice(0, 120) : '',
      place: typeof saved.place === 'string' ? saved.place.slice(0, 120) : '',
    };
  } catch {
    return { role: '', place: '' };
  }
}

function rememberSearch(role: string, place: string): void {
  try {
    window.localStorage.setItem(storageKey(), JSON.stringify({ role, place }));
  } catch {
    // Storage is off: the search still opens.
  }
}

/** One search opened on any job board, where the Job Companion scores and saves the postings. */
export function JobBoardLauncher({ initialRole = '' }: { initialRole?: string }) {
  const { state: companion } = useCompanionBridge();
  const [remembered] = useState(lastSearch);
  const [role, setRole] = useState(initialRole || remembered.role);
  const [place, setPlace] = useState(remembered.place);
  const linked = companion.installed && companion.connected;
  return (
    <section
      aria-label="Search job boards"
      className="grid gap-3 rounded-xl border border-edge bg-panel p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold text-ink">Search job boards</h2>
        {linked ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-ink2">
            <CheckCircle2 className="size-3.5 text-good" aria-hidden />
            Job Companion is on
          </span>
        ) : (
          <Link
            to={APPLY_CARDS.extension.to}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
          >
            <Plug className="size-3.5" aria-hidden />
            {companion.installed ? 'Connect Job Companion' : 'Add Job Companion to Chrome'}
          </Link>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <label className="relative">
          <span className="sr-only">Role or skill</span>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink3"
            aria-hidden
          />
          <input
            name="boardRole"
            type="search"
            maxLength={120}
            value={role}
            onChange={(event) => setRole(event.target.value)}
            placeholder="Role or skill, e.g. Full-stack engineer"
            className="w-full rounded-lg border border-edge bg-bg py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
          />
        </label>
        <label className="relative">
          <span className="sr-only">City or remote</span>
          <MapPin
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink3"
            aria-hidden
          />
          <input
            name="boardPlace"
            type="text"
            maxLength={120}
            value={place}
            onChange={(event) => setPlace(event.target.value)}
            placeholder="City or Remote"
            className="w-full rounded-lg border border-edge bg-bg py-2 pl-9 pr-3 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
          />
        </label>
      </div>
      <ul className="flex flex-wrap gap-1.5" aria-label="Job boards">
        {JOB_BOARDS.map((board) => (
          <li key={board.id}>
            <a
              href={board.url(role.trim(), place.trim())}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => rememberSearch(role.trim(), place.trim())}
              className="jobs-btn-soft inline-flex items-center gap-1.5 text-xs"
            >
              {board.name}
              <ExternalLink className="size-3 text-ink3" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      <p className="text-xs text-ink3">
        Open a posting and the Job Companion side panel shows your match, the skills you’re missing,
        and Save to pipeline.
      </p>
    </section>
  );
}
