import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MailIcon } from 'lucide-react';
import { Admonition } from '@linearbits/sdk/ui';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import {
  getApplyInboxHealth,
  type ApplyInboxHealth,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { MailForwardingMenu } from '@jobs/shell/pipeline/inbox/MailForwardingMenu';
import { CopyField, LoadingLine, SettingsCard } from './SettingsCard';

/**
 * The member's Apply inbox address and health. While impersonating
 * (`readOnly`) the forwarding menu and the inbox link stay out of reach: the
 * member's mail is private.
 */
export function ApplyInboxSection({ readOnly }: { readOnly: boolean }) {
  const [address, setAddress] = useState<string | null>(null);
  const [health, setHealth] = useState<ApplyInboxHealth | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    setAddress(null);
    setHealth(null);
    getApplyInboxHealth()
      .then((result) => {
        if (!alive) return;
        setHealth(result);
        setAddress(result.address ?? '');
      })
      .catch(() => {
        if (!alive) return;
        setFailed(true);
        setAddress('');
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  return (
    <SettingsCard
      id="mailbox"
      icon={<MailIcon />}
      title="Apply inbox"
      lede="Choose which employer replies to forward to your email."
      action={
        readOnly ? undefined : (
          <>
            <MailForwardingMenu />
            <Link to={JOBS_PATHS.inbox} className="jobs-btn-soft">
              Open inbox
            </Link>
          </>
        )
      }
    >
      {address === null ? (
        <LoadingLine>Loading your apply address…</LoadingLine>
      ) : address ? (
        <CopyField label="Your apply address" value={address} />
      ) : failed ? (
        <JobsInlineError
          message="Could not check your apply inbox."
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : (
        <p className="text-[length:var(--fs-xs)] text-ink3">
          Your apply address appears once the inbox is set up.
        </p>
      )}
      {health && address ? (
        health.active ? (
          <p
            role="status"
            className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3"
          >
            <span className="jobs-dot jobs-dot--good" aria-hidden />
            Ready to send applications and receive employer replies.
          </p>
        ) : (
          // A warning, not small print: mail sent from here may not arrive.
          <Admonition
            type="warning"
            layout="vertical"
            role="status"
            description={
              <>
                Your apply inbox is not ready, so sending applications or receiving replies may
                fail.{' '}
                <a
                  href="mailto:support@linearbits.com?subject=Apply%20inbox%20not%20ready"
                  className="font-semibold text-[var(--jh-ink)] underline underline-offset-2"
                >
                  Contact support
                </a>{' '}
                before using this address.
              </>
            }
          />
        )
      ) : null}
    </SettingsCard>
  );
}
