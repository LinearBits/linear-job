import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Loader2Icon, MessageCircleIcon } from 'lucide-react';
import { ConfirmDialog, FormItemLayout } from '@linearbits/sdk/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { isSafeHttpUrl } from '@jobs/lib/utils/url';
import { LoadingLine, SettingsCard } from './SettingsCard';
import {
  createTelegramLinkCode,
  getTelegram,
  unlinkTelegram,
  updateTelegram,
  type TelegramStatus,
} from './settingsApi';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** "08:00 UTC (9:00 AM your time)": the summary runs on UTC, people think in local time. */
function utcHourLabel(hour: number): string {
  const utc = `${String(hour).padStart(2, '0')}:00 UTC`;
  const at = new Date();
  at.setUTCHours(hour, 0, 0, 0);
  if (at.getTimezoneOffset() === 0) return utc;
  const local = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${utc} (${local} your time)`;
}

export function TelegramSection({
  readOnly,
  onAvailability,
}: {
  readonly readOnly: boolean;
  readonly onAvailability?: (available: boolean) => void;
}) {
  const { push: toast } = useToast();
  const sectionRef = useRef<HTMLElement>(null);
  const hourId = useId();
  const summaryId = useId();
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<{
    code: string;
    deepLink?: string | undefined;
    expires: number;
  } | null>(null);
  const [codeExpired, setCodeExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestVersion = useRef(0);
  const currentCode = code && code.expires > Date.now() ? code : null;
  const previousCodeExpired = codeExpired || (code !== null && currentCode === null);

  const load = useCallback(() => {
    const request = ++requestVersion.current;
    return getTelegram()
      .then((next) => {
        if (request !== requestVersion.current) return undefined;
        setStatus(next);
        onAvailability?.(next.configured);
        setError(null);
        if (next.link.linked) setCode(null);
        return next.link.linked;
      })
      .catch(() => {
        if (request === requestVersion.current) setError('Could not load Telegram settings.');
        return undefined;
      });
  }, [onAvailability]);

  useEffect(() => {
    void load();
    return () => {
      requestVersion.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (!code) return;
    const expiresIn = code.expires - Date.now();
    const expiry = window.setTimeout(
      () => {
        setCode(null);
        setCodeExpired(true);
      },
      Math.max(0, expiresIn),
    );
    return () => window.clearTimeout(expiry);
  }, [code]);

  const run = (task: () => Promise<unknown>, failure: string) => {
    requestVersion.current += 1;
    setBusy(true);
    task()
      .catch(() => toast(failure, 'bad'))
      .finally(() => setBusy(false));
  };

  const patch = (change: { dailySummary?: boolean; summaryHour?: number }) =>
    run(async () => {
      const link = await updateTelegram(change);
      setStatus((prev) => (prev ? { ...prev, link } : prev));
      toast(
        change.summaryHour !== undefined
          ? `Daily summary moves to ${utcHourLabel(link.summaryHour)}.`
          : link.dailySummary
            ? 'Daily summary on.'
            : 'Daily summary off.',
        'good',
      );
    }, 'Could not save. Try again.');

  if (status && !status.configured) return null;

  return (
    <SettingsCard
      id="telegram"
      sectionRef={sectionRef}
      icon={<MessageCircleIcon />}
      title="Telegram"
      lede="Get a daily summary and review job matches in Telegram."
    >
      {error ? (
        <JobsInlineError
          message={error}
          onRetry={() => {
            setError(null);
            setStatus(null);
            void load();
          }}
        />
      ) : status === null ? (
        <LoadingLine>Loading Telegram…</LoadingLine>
      ) : status.link.linked ? (
        <div className="flex flex-col gap-2 text-[length:var(--fs-xs)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="inline-flex items-center gap-2 font-medium text-ink">
              <span className="jobs-dot jobs-dot--good" aria-hidden />
              Linked{status.botUsername ? ` to @${status.botUsername}` : ''}.
            </p>
            <button
              tabIndex={readOnly || busy ? -1 : 0}
              type="button"
              className="jobs-btn-soft"
              disabled={readOnly || busy}
              onClick={() => setConfirming(true)}
            >
              Unlink Telegram
            </button>
          </div>
          <FormItemLayout
            layout="flex-row-reverse"
            label="Send a daily summary"
            htmlFor={summaryId}
          >
            <input
              id={summaryId}
              type="checkbox"
              checked={status.link.dailySummary}
              disabled={readOnly || busy}
              onChange={(event) => patch({ dailySummary: event.target.checked })}
              className="size-4 accent-[var(--accent)]"
            />
          </FormItemLayout>
          <FormItemLayout layout="horizontal" label="Send it at" htmlFor={hourId}>
            <select
              id={hourId}
              value={status.link.summaryHour}
              disabled={readOnly || busy || !status.link.dailySummary}
              onChange={(event) => patch({ summaryHour: Number(event.target.value) })}
              className="min-h-8 w-full rounded-[var(--radius)] border border-edge bg-panel px-2 py-1 text-ink pointer-coarse:min-h-11"
            >
              {HOURS.map((hour) => (
                <option key={hour} value={hour}>
                  {utcHourLabel(hour)}
                </option>
              ))}
            </select>
          </FormItemLayout>
          <ConfirmDialog
            restoreFocusTo={sectionRef}
            open={confirming && !readOnly}
            title="Unlink Telegram?"
            body="You’ll stop receiving daily summaries and approving matches from Telegram."
            tone="primary"
            confirmLabel="Unlink Telegram"
            onClose={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              run(async () => {
                await unlinkTelegram();
                await load();
                toast('Telegram is unlinked.', 'info');
              }, 'Could not unlink. Try again.');
            }}
          />
        </div>
      ) : currentCode ? (
        <div className="flex flex-col gap-2 text-[length:var(--fs-xs)]">
          <p className="text-ink2">
            Open the bot and press Start, or send it{' '}
            <code className="font-mono text-ink">/start {currentCode.code}</code>. The code works
            for 15 minutes.
          </p>
          <div className="flex flex-wrap gap-2">
            {currentCode.deepLink && isSafeHttpUrl(currentCode.deepLink) ? (
              <a
                href={currentCode.deepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="jobs-btn-hue"
              >
                Open Telegram
              </a>
            ) : null}
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() =>
                void load().then((linked) => {
                  if (linked === false)
                    toast('Not linked yet. Press Start in Telegram, then check again.', 'info');
                })
              }
            >
              I’ve linked it
            </button>
          </div>
        </div>
      ) : (
        <div>
          {previousCodeExpired ? (
            <p role="status" className="mb-2 text-[length:var(--fs-xs)] text-ink3">
              Your previous code expired.
            </p>
          ) : null}
          <button
            tabIndex={readOnly || busy ? -1 : 0}
            type="button"
            className="jobs-btn-hue"
            disabled={readOnly || busy}
            onClick={() => {
              const win = window.open('', 'linearbits_telegram');
              if (win) win.opener = null;
              run(async () => {
                try {
                  const next = await createTelegramLinkCode();
                  const safeDeepLink =
                    next.deepLink && isSafeHttpUrl(next.deepLink) ? next.deepLink : undefined;
                  setCodeExpired(false);
                  setCode({
                    code: next.code,
                    deepLink: safeDeepLink,
                    expires:
                      next.expiresInSeconds === undefined
                        ? Date.parse(next.expiresAt)
                        : Date.now() + next.expiresInSeconds * 1000,
                  });
                  if (win && safeDeepLink) win.location.href = safeDeepLink;
                  else win?.close();
                } catch (err) {
                  win?.close();
                  throw err;
                }
              }, 'Could not make a link code. Try again.');
            }}
          >
            {busy ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
            {previousCodeExpired ? 'Get a new code' : 'Link Telegram'}
          </button>
        </div>
      )}
    </SettingsCard>
  );
}
