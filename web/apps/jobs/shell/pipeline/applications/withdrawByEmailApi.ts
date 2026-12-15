import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';

/** The longest withdrawal message the server sends (it refuses more). */
export const WITHDRAWAL_MESSAGE_MAX = 5000;

/** Stages an application can be withdrawn from by email (the employer has it). */
const WITHDRAWABLE = new Set(['applied', 'interviewing', 'offer', 'no_response']);

export function canWithdrawByEmail(app: Pick<Application, 'status'>): boolean {
  return WITHDRAWABLE.has(app.status);
}

export const NO_EMPLOYER_ADDRESS =
  'There is no employer email address on record for this application, so nothing can be sent. Add the recruiter or hiring manager under Contacts, or reply on an email thread from them, then try again.';

export type WithdrawByEmailResult =
  | { ok: true; application: Application | null; to: string }
  | { ok: false; error: string; code?: string; status: number };

/** The withdrawal email as the server would send it now; nothing is sent. */
export interface WithdrawalPreview {
  from: string;
  to: string;
  subject: string;
  body: string;
  threadId: string;
}

export type WithdrawalPreviewResult =
  | { ok: true; preview: WithdrawalPreview }
  | { ok: false; error: string; code?: string; status: number };

const withdrawPath = (id: string) =>
  `/api/jobs/applications/${encodeURIComponent(id)}/withdraw-email`;

function failure(status: number, error: string, code: string) {
  if (status === 409 && code === 'no_employer_address') {
    return { ok: false as const, code, status, error: NO_EMPLOYER_ADDRESS };
  }
  if (status === 403) {
    return {
      ok: false as const,
      status,
      error: error || 'Withdrawing by email is not available while impersonating a member.',
    };
  }
  return {
    ok: false as const,
    status,
    ...(code ? { code } : {}),
    error: error || 'Could not send the withdrawal email. Try again.',
  };
}

async function postWithdrawal<T>(id: string, message: string, dryRun: boolean) {
  const refused = { code: '' };
  const text = message.trim();
  const res = await platformFetchResult<T>(`${withdrawPath(id)}${dryRun ? '?dryRun=1' : ''}`, {
    method: 'POST',
    body: JSON.stringify(text ? { message: text } : {}),
    onErrorBody: (raw) => {
      const code = (raw as { code?: unknown } | null)?.code;
      refused.code = typeof code === 'string' ? code : '';
    },
  });
  return { res, code: refused.code };
}

/**
 * Shows who the withdrawal goes to and what it says, with `message` in place of
 * the standard letter when given. It sends nothing and changes nothing; it is
 * refused for the same reasons the send would be.
 */
export async function previewWithdrawalEmail(
  id: string,
  message = '',
): Promise<WithdrawalPreviewResult> {
  const { res, code } = await postWithdrawal<Partial<WithdrawalPreview>>(id, message, true);
  if (!res.ok) return failure(res.status, res.error, code);
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const preview = res.data ?? {};
  if (!text(preview.to)) return failure(409, '', 'no_employer_address');
  return {
    ok: true,
    preview: {
      from: text(preview.from),
      to: text(preview.to),
      subject: text(preview.subject),
      body: text(preview.body),
      threadId: text(preview.threadId),
    },
  };
}

/**
 * Emails the employer from the apply inbox that the candidate withdraws, and
 * moves the application to Withdrawn. An empty message sends the standard
 * withdrawal letter the server writes.
 */
export async function withdrawApplicationByEmail(
  id: string,
  message = '',
): Promise<WithdrawByEmailResult> {
  const { res, code } = await postWithdrawal<{ application?: Application; to?: string }>(
    id,
    message,
    false,
  );
  if (res.ok) {
    notifyApplicationsChanged([id]);
    return { ok: true, application: res.data?.application ?? null, to: res.data?.to ?? '' };
  }
  return failure(res.status, res.error, code);
}
