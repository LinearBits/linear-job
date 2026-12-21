import { lazy, Suspense, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ExternalLink,
  FileText,
  Kanban,
  Link2,
  Radar,
  Search,
} from 'lucide-react';
import { WorkspacePageHeader } from '@linearbits/sdk/ui';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { AlreadyTracked } from '@jobs/shell/pipeline/applications/AlreadyTracked';
import {
  createManualApplication,
  type TrackedJob,
} from '@jobs/shell/pipeline/applications/manualApplicationsApi';
import { useCompanyRadar } from '@jobs/hooks/useCompanyRadar';
import {
  createGuestApplicationFromUrl,
  listGuestApplications,
} from '@jobs/store/guestPersistence/applicationsStore';
import {
  filterRadarCompanies,
  radarBoardUrl,
  radarProviderLabel,
} from '@jobs/lib/radar/radarIndex';
import { JobBoardLauncher } from './JobBoardLauncher';

const LinkedJobDrawer = lazy(() =>
  import('./LinkedJobDrawer').then((m) => ({ default: m.LinkedJobDrawer })),
);

/**
 * Find jobs (`/jobs/search`): opens a search on any job board, saves a posting by
 * hand, and shows one posting when a link names it (`?job=`).
 */
export function JobsSearchRoute() {
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedJobId = searchParams.get('job');
  const openJob = (id: string | null) =>
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id) next.set('job', id);
      else next.delete('job');
      return next;
    });
  const signedIn = useSignedIn();

  const [company, setCompany] = useState(() => searchParams.get('company') ?? '');
  const [title, setTitle] = useState(() => searchParams.get('q') ?? '');
  const [url, setUrl] = useState(() => searchParams.get('url') ?? '');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tracked, setTracked] = useState<TrackedJob | null>(null);
  const [savedApp, setSavedApp] = useState<{ id: string; title: string; company: string } | null>(
    null,
  );

  const [radarQuery, setRadarQuery] = useState('');
  const { dataset: radar, error: radarError, retry } = useCompanyRadar();
  const quickCompanies = useMemo(() => {
    if (!radar) return [];
    return filterRadarCompanies(radar.companies, { query: radarQuery }).slice(0, 6);
  }, [radar, radarQuery]);

  const save = async (separate = false) => {
    if (saving) return;
    setSavedApp(null);
    setTracked(null);
    const cleanTitle = title.trim();
    const cleanCompany = company.trim();
    const cleanUrl = url.trim();
    if (!cleanTitle || !cleanCompany) {
      setError('Enter both a role title and company name to capture this role.');
      return;
    }
    if (cleanUrl) {
      const parsed = URL.canParse(cleanUrl) ? new URL(cleanUrl) : null;
      if (
        !parsed ||
        !['http:', 'https:'].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      ) {
        setError('Use an http or https posting link without sign-in details.');
        return;
      }
    }
    setSaving(true);
    setError('');
    try {
      const input = {
        title: cleanTitle,
        company: cleanCompany,
        status: 'saved' as const,
        ...(cleanUrl ? { url: cleanUrl } : {}),
        ...(location.trim() ? { location: location.trim() } : {}),
      };
      let id: string;
      if (signedIn) {
        const res = await createManualApplication({
          ...input,
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(separate ? { separate } : {}),
        });
        if (!res.ok && res.tracked) {
          setTracked(res.tracked);
          return;
        }
        if (!res.ok) {
          setError(
            res.status === 409
              ? 'This posting is already in Pipeline. Your saved notes are unchanged.'
              : res.error || 'Could not save this role. Try again.',
          );
          return;
        }
        id = res.data.id;
      } else {
        if (cleanUrl && listGuestApplications().some((item) => item.sourceUrl === cleanUrl)) {
          setError('This posting is already in Pipeline. Your saved notes are unchanged.');
          return;
        }
        id = createGuestApplicationFromUrl({
          ...input,
          ...(description.trim() ? { notes: description.trim() } : {}),
        }).id;
      }
      setSavedApp({ id, title: cleanTitle, company: cleanCompany });
      setTitle('');
      setUrl('');
      setLocation('');
      setDescription('');
    } catch {
      setError('Couldn’t confirm the save. Check Pipeline before trying again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <JobsScrollFrame width="wide">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 py-4">
        <WorkspacePageHeader
          variant="inline"
          title="Find jobs"
          subtitle="Search any board, see how each posting matches your résumé, and save the good ones."
          actions={
            <>
              <Link
                to={JOBS_PATHS.pipeline}
                className="jobs-btn-soft inline-flex items-center gap-1.5 text-xs"
              >
                <Kanban className="size-3.5" aria-hidden />
                Pipeline
              </Link>
              <Link
                to={JOBS_PATHS.applyAI}
                className="jobs-btn-soft inline-flex items-center gap-1.5 text-xs"
              >
                <Bot className="size-3.5" aria-hidden />
                AI Apply
              </Link>
            </>
          }
        />

        <JobBoardLauncher initialRole={searchParams.get('q') ?? ''} />

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <section
            aria-label="Capture role by URL or JD"
            className="rounded-xl border border-edge bg-panel p-4 sm:p-5"
          >
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              <Link2 className="size-4 text-accent" aria-hidden />
              Add a job by hand
            </h2>
            <p className="mt-1 text-xs text-ink3">
              {signedIn
                ? 'For a posting the side panel can’t read. Saving is private and sends nothing.'
                : 'Guest roles are stored in this browser until you sign in.'}
            </p>

            <form
              onChange={() => {
                setSavedApp(null);
                setTracked(null);
                setError('');
              }}
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void save();
              }}
              className="mt-4"
            >
              <fieldset disabled={saving} className="grid min-w-0 gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs font-medium text-ink2">
                    Company *
                    <input
                      name="company"
                      type="text"
                      required
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="e.g. Anthropic, Stripe, Linear"
                      className="rounded-lg border border-edge bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-medium text-ink2">
                    Role title *
                    <input
                      name="title"
                      type="text"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Senior Backend Engineer"
                      className="rounded-lg border border-edge bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-xs font-medium text-ink2">
                    Job link
                    <input
                      name="url"
                      type="url"
                      value={url}
                      onChange={(e) => {
                        const nextUrl = e.target.value;
                        setUrl(nextUrl);
                        if (!company.trim() && /^https?:\/\//i.test(nextUrl.trim())) {
                          try {
                            const parsed = new URL(nextUrl.trim());
                            const parts = parsed.pathname.split('/').filter(Boolean);
                            const host = parsed.hostname.toLowerCase();
                            let inferred = '';
                            if (
                              (host.includes('greenhouse.io') ||
                                host.includes('lever.co') ||
                                host.includes('ashbyhq.com') ||
                                host.includes('workable.com') ||
                                host.includes('smartrecruiters.com')) &&
                              parts[0]
                            ) {
                              inferred = parts[0];
                            } else if (host.includes('myworkdayjobs.com')) {
                              inferred = host.split('.')[0] ?? '';
                            }
                            if (inferred) {
                              const formatted = inferred
                                .replace(/[-_]+/g, ' ')
                                .replace(/\b\w/g, (c) => c.toUpperCase());
                              setCompany(formatted);
                            }
                          } catch {
                            // Ignore partial URLs while typing.
                          }
                        }
                      }}
                      placeholder="https://jobs.ashbyhq.com/..."
                      className="rounded-lg border border-edge bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-medium text-ink2">
                    Location / work mode
                    <input
                      name="location"
                      type="text"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Remote (US) or San Francisco, CA"
                      className="rounded-lg border border-edge bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                <label className="grid gap-1 text-xs font-medium text-ink2">
                  Job description (scores your match)
                  <textarea
                    name="description"
                    rows={4}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Paste the posting to see matched and missing skills"
                    className="rounded-lg border border-edge bg-bg px-3 py-2 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
                  />
                </label>

                {error ? (
                  <p role="alert" className="text-xs text-bad">
                    {error}
                  </p>
                ) : null}

                {tracked ? (
                  <AlreadyTracked
                    tracked={tracked}
                    busy={saving}
                    onAddSeparately={() => void save(true)}
                  />
                ) : null}

                {savedApp ? (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-good/40 bg-good/10 p-3 text-xs text-ink"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="size-4 text-good" aria-hidden />
                      Saved {savedApp.title} at {savedApp.company}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`${JOBS_PATHS.pipeline}?app=${encodeURIComponent(savedApp.id)}`}
                        className="font-semibold text-accent hover:underline"
                      >
                        Open Pipeline
                      </Link>
                      {signedIn ? (
                        <Link
                          to={`${JOBS_PATHS.applyAI}?view=saved`}
                          className="font-semibold text-accent hover:underline"
                        >
                          Review in AI Apply
                        </Link>
                      ) : (
                        <Link
                          to={`${JOBS_PATHS.applyAI}?view=saved`}
                          className="font-medium text-ink2 hover:text-accent hover:underline"
                        >
                          AI Apply (account required)
                        </Link>
                      )}
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button type="submit" disabled={saving} className="jobs-btn-hue">
                    {saving ? 'Saving…' : 'Save to Pipeline'}
                  </button>
                  <Link
                    to={JOBS_PATHS.resumes}
                    className="jobs-btn-soft inline-flex items-center gap-1.5 text-xs"
                  >
                    <FileText className="size-3.5" aria-hidden />
                    Tailor Résumé
                  </Link>
                </div>
              </fieldset>
            </form>
          </section>

          <section
            aria-label="Quick Company Radar"
            className="flex flex-col gap-3 rounded-xl border border-edge bg-panel p-4 sm:p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                <Radar className="size-4 text-accent" aria-hidden />
                Company Radar
              </h2>
              <Link
                to={JOBS_PATHS.companies}
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
              >
                {radar ? `All ${radar.count.toLocaleString()}` : 'View all'}
                <ArrowRight className="size-3" aria-hidden />
              </Link>
            </div>
            <label className="relative">
              <span className="sr-only">Quick search Company Radar</span>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
                aria-hidden
              />
              <input
                name="radarQuery"
                type="search"
                value={radarQuery}
                onChange={(e) => setRadarQuery(e.target.value)}
                placeholder="Find a company’s careers page"
                className="w-full rounded-xl border border-edge bg-bg py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-ink3 focus:border-accent focus:outline-none"
              />
            </label>

            <div role="status" className="text-xs text-ink2 empty:hidden">
              {radarError ? (
                <>
                  {radarError}{' '}
                  <button type="button" className="underline" onClick={retry}>
                    Try again
                  </button>
                </>
              ) : !radar ? (
                'Loading companies…'
              ) : !quickCompanies.length ? (
                'No matching companies. You can still save this role by hand.'
              ) : null}
            </div>
            <ul className="grid gap-2">
              {quickCompanies.map((item) => {
                const boardUrl = radarBoardUrl(item);
                return (
                  <li
                    key={item.s}
                    className="flex items-center justify-between gap-2 rounded-lg border border-edge bg-bg px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-ink">{item.n}</p>
                      <p className="text-[11px] text-ink3">{radarProviderLabel(item.p)}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Use ${item.n}`}
                        disabled={saving}
                        onClick={() => {
                          setCompany(item.n);
                          setSavedApp(null);
                          setError('');
                        }}
                        className="rounded-lg border border-edge px-2 py-1 text-[11px] text-ink2 hover:text-ink"
                      >
                        Use
                      </button>
                      {boardUrl ? (
                        <a
                          href={boardUrl}
                          aria-label={`Open ${item.n} careers page`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-edge px-2 py-1 text-[11px] font-medium text-accent hover:bg-panel2"
                        >
                          Careers
                          <ExternalLink className="size-3" aria-hidden />
                        </a>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
      {linkedJobId ? (
        <Suspense fallback={null}>
          <LinkedJobDrawer
            jobId={linkedJobId}
            onClose={() => openJob(null)}
            onSelectJob={openJob}
          />
        </Suspense>
      ) : null}
    </JobsScrollFrame>
  );
}
