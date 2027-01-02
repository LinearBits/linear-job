import { useEffect, useState, type MutableRefObject } from 'react';
import { track } from '@/lib/analytics/track';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import { jobEligibility } from '../../../jobs/data/jobEligibility';
import type { Application, JobDetail } from '@jobs/shell/jobs/data/jobsApi';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import {
  getUndoSeconds,
  outboxSnapshot,
  queueMailSend,
  subscribeOutbox,
  undoMailSend,
} from '@jobs/shell/pipeline/inbox/mailOutbox';
import { isMailNotConfigured } from '../jobApplyScreening';
import { applyByEmail, type EmailApplyOutcome } from './emailApply';
import type { JobDrawerNotice } from './jobDetailHelpers';

export const MAIL_NOT_CONFIGURED_NOTICE =
  'Outbound mail is not configured. Ask an admin to set SMTP or Resend (SMTP_HOST / RESEND_API_KEY + SMTP_FROM). You can still use assisted apply to open the employer URL.';

interface EmailApplyContext {
  jobId: string;
  job: JobDetail | null;
  application: Application | null;
  canWrite: boolean;
  guestSave: boolean;
  applying: boolean;
  applyInFlight: MutableRefObject<boolean>;
  setApplying: (applying: boolean) => void;
  setNotice: (notice: JobDrawerNotice | null) => void;
  leftRole: (forJob: string) => boolean;
  creditsLeft: (balance: number) => string;
  onApplicationUpdated: ((app: Application) => void) | undefined;
}

function heldUntil(until: string | null): string {
  const at = until ? new Date(until) : null;
  if (!at || Number.isNaN(at.getTime())) return 'later';
  return `after ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * "Apply by email": the button asks first (`confirming` shows the email), the
 * confirmed send waits in the mail outbox's undo window, and the answer is
 * explained whatever it is. Only a sent answer carries the updated application.
 */
export function useEmailApply(ctx: EmailApplyContext) {
  const runtime = useAppRuntime();
  const { jobId, job, application } = ctx;
  const [confirming, setConfirming] = useState(false);

  useEffect(() => setConfirming(false), [jobId]);

  const allowed = () =>
    Boolean(
      job &&
      jobEligibility(job).canApply &&
      application?.status === 'saved' &&
      ctx.canWrite &&
      !ctx.guestSave &&
      !ctx.applying &&
      !ctx.applyInFlight.current,
    );

  const request = () => {
    if (allowed()) setConfirming(true);
  };

  const settle = (forJob: string, outcome: EmailApplyOutcome) => {
    const credits = 'creditsBalance' in outcome ? outcome.creditsBalance : null;
    const left = credits == null ? '' : ctx.creditsLeft(credits);
    if (outcome.status === 'sent') {
      ctx.onApplicationUpdated?.(outcome.application);
      track('jobs_apply', { signed_in: 'yes' });
    } else if (outcome.status !== 'held') {
      notifyApplicationsChanged();
    }
    if (outcome.status !== 'held') notifyCreditsChanged();
    if (ctx.leftRole(forJob)) return;
    switch (outcome.status) {
      case 'sent':
        return ctx.setNotice({
          kind: 'ok',
          text: `Application emailed${left}. Replies show up in Pipeline → Inbox.`,
        });
      case 'pending':
        return ctx.setNotice({
          kind: 'ok',
          text: `Your application email is on its way${left}. Delivery is still being confirmed and retries safely; the role moves to Applied once it is sent.`,
        });
      case 'needs_review':
        return ctx.setNotice({
          kind: 'err',
          text: 'We could not confirm whether your application email went out, so it was not sent again. Check Pipeline → Inbox → Sent before you try again.',
        });
      case 'held':
        return ctx.setNotice({
          kind: 'err',
          text: `Not sent yet: applications are spaced out so employers do not see a burst. Try again ${heldUntil(outcome.until)}.`,
        });
    }
  };

  const confirm = () => {
    setConfirming(false);
    if (!allowed() || !application) return;
    const forJob = jobId;
    const company = application.jobCompany || job?.companyName || 'the employer';
    ctx.applyInFlight.current = true;
    ctx.setApplying(true);
    ctx.setNotice(null);
    const release = () => {
      ctx.applyInFlight.current = false;
      ctx.setApplying(false);
    };
    let failure = '';
    const undoable = getUndoSeconds() > 0;
    const id = queueMailSend(
      {
        label: `Application to ${company}`,
        run: () =>
          applyByEmail(application.id).catch((err: unknown) => {
            failure = err instanceof Error ? err.message : '';
            throw err;
          }),
        onSent: (outcome) => {
          release();
          settle(forJob, outcome);
        },
        onUndo: () => {
          release();
          if (!ctx.leftRole(forJob)) {
            ctx.setNotice({ kind: 'ok', text: 'Application email not sent.' });
          }
        },
        onError: (error) => {
          release();
          if (ctx.leftRole(forJob)) return;
          ctx.setNotice(
            isMailNotConfigured(failure)
              ? { kind: 'mail-setup', text: MAIL_NOT_CONFIGURED_NOTICE }
              : { kind: 'err', text: error.message },
          );
        },
      },
      runtime,
    );
    if (undoable) {
      const sending = `Sending your application to ${company}…`;
      ctx.setNotice({
        kind: 'ok',
        text: sending,
        actionButtonLabel: 'Undo',
        onAction: () => void undoMailSend(id, runtime),
      });
      // Once it starts sending it can no longer be taken back: the Undo goes.
      const stop = subscribeOutbox(() => {
        const item = outboxSnapshot(runtime).find((entry) => entry.id === id);
        if (item?.status === 'pending') return;
        stop();
        if (!item) {
          release();
          return;
        }
        if (item.status === 'sending' && !ctx.leftRole(forJob)) {
          ctx.setNotice({ kind: 'ok', text: sending });
        }
      }, runtime);
    }
  };

  return { confirming, request, confirm, cancel: () => setConfirming(false) };
}
