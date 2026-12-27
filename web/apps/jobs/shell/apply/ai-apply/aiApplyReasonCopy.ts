/** Why AI Apply stopped or skipped something, in the candidate's words. */

/** Queue skip: only a job-board apply link (LinkedIn, Indeed, …) is known. */
export const SKIP_JOB_BOARD = 'job-board';
/** Queue skip: an earlier run may have submitted this application already. */
export const SKIP_POSSIBLE_PREVIOUS_SUBMIT = 'possible-previous-submit';

const REASON_COPY: Record<string, string> = {
  'email-pending': 'The email is being delivered and retries on its own.',
  'email-review': 'The email needs a check in Email reviews before it is resent.',
  'review-before-submit': 'AI Apply wrote answers that need your approval before it submits.',
  'rate-limited': 'The employer site kept limiting requests; apply yourself or retry later.',
  blocked: 'The employer site blocked automated applications; apply yourself.',
  captcha: 'The site asked for a CAPTCHA.',
  consent: 'A privacy or terms box needs your OK.',
  signature: 'The employer form needs your signature.',
  attestation: 'The employer form needs your personal confirmation.',
  verification: 'The verification email did not arrive in time.',
  account: 'The site’s sign-in needs you.',
  'account-site': 'The site sent AI Apply to a sign-in page it does not recognise.',
  'changed-page': 'The application page changed. Check the open tab before continuing.',
  stuck: 'The page stopped moving forward.',
  'no-submit-button': 'AI Apply could not find the Submit button.',
  stopped: 'The runner was turned off mid-application.',
  'uncertain-submit':
    'AI Apply lost contact near Submit, so it may already be sent. Check the employer site or confirmation email before retrying.',
  'job-board':
    'This is a job-board page (LinkedIn, Indeed, …). Finish it there, or open the employer’s own site.',
  timeout: 'The application took too long.',
  closed: 'The tab was closed before it finished.',
  'max-pages': 'The application had more pages than AI Apply follows.',
  'posting-closed': 'The employer page says this job is closed.',
  'no-form': 'No application form was found (it may already be submitted).',
  'invalid-url': 'The apply link is not a web page.',
  'invalid-packet': 'The application details were incomplete.',
  interrupted: 'Chrome restarted the extension mid-application.',
  error: 'The page hit an error.',
};

/** A server-written reason ("canceled by you") as a sentence. */
function sentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const capped = trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(capped) ? capped : `${capped}.`;
}

/** Why a run is waiting on the candidate (or failed), in plain words. */
export function needsUserReason(reason = ''): string {
  if (reason.startsWith('unknown-field:')) {
    return `It needs your answer to “${reason.slice('unknown-field:'.length).trim()}”.`;
  }
  if (reason === 'failed') return 'The application did not finish.';
  return REASON_COPY[reason] ?? (reason ? sentence(reason) : 'The page needs you.');
}

/** Why a canceled run stopped: the server's words when it gave some. */
export function canceledReason(reason = ''): string {
  if (reason === SKIP_JOB_BOARD) {
    return 'Only a job-board link (LinkedIn, Indeed, …) was known, so AI Apply skipped it. Apply on the employer’s own site.';
  }
  return reason ? sentence(reason) : 'Canceled before it was sent.';
}

const SKIP_COPY: Record<string, string> = {
  [SKIP_JOB_BOARD]:
    'only a job-board link (LinkedIn, Indeed, …) is known for this role; open the employer’s own site to apply',
  [SKIP_POSSIBLE_PREVIOUS_SUBMIT]:
    'an earlier AI Apply run may already have submitted this application; check the employer site and your email first',
  reapply_cooldown:
    'you applied to a matching role here recently; apply manually, or shorten the re-apply cooldown in AI Apply setup',
};

/** Why the queue skipped a job, as a clause ("AI Apply skipped: …."). */
export function queueSkipReason(reason = ''): string {
  return SKIP_COPY[reason] ?? reason;
}
