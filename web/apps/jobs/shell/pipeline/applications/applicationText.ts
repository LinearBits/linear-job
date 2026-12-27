import { JOBS_PATHS } from '@jobs/jobsPaths';
import { salaryLabel } from '@jobs/lib/format/formatSalary';
import { safeExternalUrl } from '@jobs/lib/utils/url';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { countryNamed } from '@jobs/shell/jobs/data/jobGeo';
import { WORK_MODE_LABELS, formatJobLocation } from '@jobs/shell/jobs/data/jobLocation';

const UNTITLED_ROLE = 'Untitled role';
const UNKNOWN_COMPANY = 'Unknown company';

export function applicationTitle(app: Application): string {
  return app.job?.title?.trim() || app.jobTitle?.trim() || UNTITLED_ROLE;
}

const HOSTNAME = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/;

export function applicationCompany(app: Application): string {
  const listed = app.job?.companyName?.trim() ?? '';
  const saved = app.jobCompany?.trim() ?? '';
  // Older captures stored the job board's host ("indeed.com") as the employer.
  if (saved && HOSTNAME.test(listed)) return saved;
  return listed || saved || UNKNOWN_COMPANY;
}

/** What a template can fill by itself. A name nobody knows stays a blank to fill. */
export function applicationTemplateContext(app: Application): Record<string, string> {
  const company = applicationCompany(app);
  const role = applicationTitle(app);
  return {
    ...(company === UNKNOWN_COMPANY ? {} : { company }),
    ...(role === UNTITLED_ROLE ? {} : { role }),
  };
}

/** The catalog posting can no longer be applied to: closed, or its source can't confirm it. */
export function postingNotice(app: Application): { label: string; title: string } | null {
  const status = app.job?.status;
  if (status === 'gone') {
    return {
      label: 'Posting closed',
      title: "The employer's posting is no longer listed. Your application stage is unchanged.",
    };
  }
  if (status === 'unverified') {
    return {
      label: 'Unverified posting',
      title:
        'Its source can no longer confirm this posting is open, so it can’t be applied to. Your application stage is unchanged.',
    };
  }
  return null;
}

const STAGE_EVENT_VERB: Record<Application['status'], string> = {
  tentative: 'Tentative · review',
  no_response: 'Closed · no response',
  saved: 'Saved',
  in_progress: 'In progress',
  applied: 'Applied',
  interviewing: 'Interviewing ·',
  offer: 'Offer ·',
  accepted: 'Hired ·',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

/**
 * The event that put the card in its stage and when: saved at creation,
 * applied at `appliedAt`, later stages at their last pipeline move
 * (`pipelineActivityAt`). Not `updatedAt`: notes, drafts and catalog matches
 * bump it, so a silent loop read "Interviewing · 20h ago". An auto-close keeps
 * the activity time, so "No response" reads from the update that closed it.
 */
export function stageEvent(app: Application): { verb: string; at: string } {
  const at =
    app.status === 'saved'
      ? app.createdAt || app.updatedAt
      : app.status === 'applied'
        ? app.appliedAt || app.updatedAt
        : app.status === 'no_response'
          ? app.updatedAt || app.pipelineActivityAt || app.appliedAt
          : app.pipelineActivityAt || app.updatedAt || app.appliedAt || app.createdAt;
  return { verb: STAGE_EVENT_VERB[app.status] ?? 'Updated', at: at ?? '' };
}

/** Tracker card for one application, opened on the board. */
export function trackerCardPath(applicationId: string): string {
  return `${JOBS_PATHS.pipeline}?app=${encodeURIComponent(applicationId)}`;
}

const PLACEHOLDER_LOCATIONS = new Set(['', 'null', 'undefined', 'n/a', 'na', '-', '—', 'other']);

/**
 * A short place for a card: the one location formatter Find jobs uses, so a
 * posting reads the same on the board, the tracker and Home. A remote role
 * with no city reads "Remote (United States)".
 */
export function shortLocation(raw: string | null | undefined, remote = false): string {
  const text = (raw ?? '').trim();
  if (PLACEHOLDER_LOCATIONS.has(text.toLowerCase())) return remote ? 'Remote' : '';
  const view = formatJobLocation(text);
  if (view.mode === 'remote' && view.places.every((place) => countryNamed(place))) {
    return view.primary ? `Remote (${view.label})` : 'Remote';
  }
  // The card has no other work-mode cue, so a hybrid/remote role says so.
  if (view.label) return view.mode ? `${view.label} · ${WORK_MODE_LABELS[view.mode]}` : view.label;
  if (view.mode) return WORK_MODE_LABELS[view.mode];
  return remote ? 'Remote' : '';
}

/** Where the role sits, short: the captured place, else the posting's. */
export function applicationPlace(app: Application): string {
  return (
    shortLocation(app.capturedLocation) ||
    shortLocation(app.job?.location, Boolean(app.job?.remote))
  );
}

/** Pay for the role: what was saved with the application, else the posting's. */
export function applicationPay(app: Application): string | null {
  const saved = salaryLabel({
    compMin: app.compMin ?? null,
    compMax: app.compMax ?? null,
    compUnit: app.compUnit || 'year',
    salaryCurrency: app.compCurrency || app.job?.salaryCurrency || null,
  });
  return saved ?? (app.job ? salaryLabel(app.job) : null);
}

/** Where to apply by hand: the employer's form when known, else the listing. */
export function manualApplyUrl(app: Application): string | null {
  return safeExternalUrl(app.applyUrl) || safeExternalUrl(app.sourceUrl) || null;
}

/** "acme.com" for a saved link. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Case-insensitive match on role, company, and location. */
export function matchesApplication(app: Application, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [
    applicationTitle(app),
    applicationCompany(app),
    app.capturedLocation ?? '',
    app.job?.location ?? '',
  ]
    .join(' ')
    .toLowerCase()
    .includes(q);
}
