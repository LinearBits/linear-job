import { ApiRequestError, platformFetchResult } from '@jobs/platform/api/platformClient';
import { isLocalId } from '@jobs/lib/persistence/localId';
import type { Application, JobDetail } from '@jobs/shell/jobs/data/jobsApi';
import type { ApplicantProfile, CoverLetter } from '../../auto-apply/autoApplyApi';

/**
 * What `POST /applications/{id}/apply-by-email` settled on. Only `sent` carries
 * the updated application: a pending or held send has not changed it yet.
 */
export type EmailApplyOutcome =
  | { status: 'sent'; application: Application; creditsBalance: number | null }
  | { status: 'pending'; message: string; creditsBalance: number | null }
  | { status: 'needs_review'; message: string; creditsBalance: number | null }
  | { status: 'held'; message: string; until: string | null };

type Body = Record<string, unknown>;

const isBody = (value: unknown): value is Body =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const balance = (body: Body) =>
  typeof body.creditsBalance === 'number' ? body.creditsBalance : null;

/**
 * Sends the application email. Resolves for every answer the drawer explains
 * (sent, 202 pending, 409 needs review, 429 held by pacing) and throws an
 * `ApiRequestError` for any other refusal.
 */
export async function applyByEmail(applicationId: string): Promise<EmailApplyOutcome> {
  if (isLocalId(applicationId)) throw new ApiRequestError('application not found', 404);
  let refused: Body | null = null;
  const res = await platformFetchResult<Body>(
    `/api/jobs/applications/${encodeURIComponent(applicationId)}/apply-by-email`,
    {
      method: 'POST',
      onErrorBody: (body) => {
        refused = isBody(body) ? body : null;
      },
    },
  );
  const body: Body = res.ok ? (res.data ?? {}) : (refused ?? {});
  const problemFields = isBody(body.fields) ? body.fields : {};
  const status = text(body.status) || text(problemFields.status);
  const holdRaw = isBody(body.hold)
    ? body.hold
    : isBody(problemFields.hold)
      ? problemFields.hold
      : null;
  if (status === 'held' || (!res.ok && res.status === 429 && holdRaw)) {
    const hold = holdRaw ?? {};
    return {
      status: 'held',
      message: text(body.detail) || text(body.error) || text(body.message),
      until: text(hold.until) || null,
    };
  }
  if (status === 'needs_review') {
    return { status: 'needs_review', message: text(body.message), creditsBalance: balance(body) };
  }
  if (!res.ok) throw new ApiRequestError(res.error, res.status);
  if (status === 'pending' || res.status === 202) {
    return { status: 'pending', message: text(body.message), creditsBalance: balance(body) };
  }
  const application = body.application;
  if (!isBody(application) || typeof application.id !== 'string' || !application.id) {
    // A 200 without the row still sent the mail; the pipeline reloads to show it.
    return { status: 'pending', message: '', creditsBalance: balance(body) };
  }
  return {
    status: 'sent',
    application: application as unknown as Application,
    creditsBalance: balance(body),
  };
}

/** The employer address the server sends to: the job's apply email, else its mailto link. */
export function employerApplyAddress(job: Pick<JobDetail, 'applyEmail' | 'applyUrl'>): string {
  const stored = (job.applyEmail ?? '').trim();
  if (stored)
    return stored
      .replace(/^mailto:/i, '')
      .split('?')[0]!
      .trim();
  const url = (job.applyUrl ?? '').trim();
  if (!/^mailto:/i.test(url)) return '';
  try {
    return decodeURIComponent(url.slice('mailto:'.length).split('?')[0]!).trim();
  } catch {
    return url.slice('mailto:'.length).split('?')[0]!.trim();
  }
}

export interface EmailApplyPreview {
  to: string;
  replyTo: string;
  subject: string;
  body: string;
  attachment: string;
  coverLetterTitle: string | null;
}

/**
 * The email exactly as the server writes it (`buildApplyEmailContent` in
 * backend/jobs/apply_mail_delivery.go), so the confirm step shows what goes out.
 */
export function emailApplyPreview(input: {
  job: Pick<JobDetail, 'applyEmail' | 'applyUrl' | 'title' | 'companyName'>;
  application: Pick<
    Application,
    'jobTitle' | 'jobCompany' | 'coverLetterId' | 'resumeId' | 'resumeVariantId'
  >;
  profile: Pick<
    ApplicantProfile,
    'fullName' | 'phone' | 'linkedinUrl' | 'githubUrl' | 'portfolioUrl' | 'applyInboxAddress'
  > | null;
  coverLetters: Pick<CoverLetter, 'id' | 'title' | 'body'>[];
}): EmailApplyPreview {
  const { job, application, profile, coverLetters } = input;
  const title = application.jobTitle || job.title;
  const company = application.jobCompany || job.companyName;
  const name = profile?.fullName.trim() || 'Applicant';
  const letter = application.coverLetterId
    ? (coverLetters.find((c) => c.id === application.coverLetterId) ?? null)
    : null;
  const lines = [`Hello,`, ``, `Please find my application for ${title} at ${company}.`, ``];
  lines.push(`Name: ${name}`);
  if (profile?.applyInboxAddress) lines.push(`Email: ${profile.applyInboxAddress}`);
  if (profile?.phone) lines.push(`Phone: ${profile.phone}`);
  if (profile?.linkedinUrl) lines.push(`LinkedIn: ${profile.linkedinUrl}`);
  if (profile?.githubUrl) lines.push(`GitHub: ${profile.githubUrl}`);
  if (profile?.portfolioUrl) lines.push(`Portfolio: ${profile.portfolioUrl}`);
  const cover = letter?.body.trim() ?? '';
  if (cover) lines.push(``, `--- Cover letter ---`, cover);
  lines.push(``, `Thank you,`, name);
  return {
    to: employerApplyAddress(job),
    replyTo: profile?.applyInboxAddress ?? '',
    subject: `Application: ${title} — ${name}`,
    body: lines.join('\n'),
    attachment: application.resumeVariantId
      ? 'Your tailored résumé for this role (Word document)'
      : 'Your résumé (Word document)',
    coverLetterTitle: letter ? letter.title || 'Cover letter' : null,
  };
}
