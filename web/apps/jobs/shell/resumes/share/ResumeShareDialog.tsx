import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  Link2Icon,
  Loader2Icon,
} from 'lucide-react';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { getResumeShare, setResumeShare, shareUrl, type ResumeShare } from './resumeShareApi';

/**
 * A private link to a read-only copy of the résumé. Off by default; switching
 * it off stops the link, and switching it on again brings the same link back.
 */
export function ResumeShareDialog({
  resumeId,
  onClose,
}: {
  resumeId: string;
  onClose: () => void;
}) {
  const runtime = useAppRuntime();
  const switchId = useId();
  const credentialsSwitchId = useId();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [notice, setNotice] = useState('');
  const copiedTimerRef = useRef<number | undefined>(undefined);
  const linkRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => window.clearTimeout(copiedTimerRef.current), []);

  const shareQuery = useQuery(
    {
      queryKey: ['resumes', 'share', resumeId],
      queryFn: () => getResumeShare(resumeId),
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );
  const share: ResumeShare | null = shareQuery.data ?? null;
  const setShare = (next: ResumeShare) => {
    runtime.queryClient.setQueryData(['resumes', 'share', resumeId], next);
  };
  const error =
    actionError ??
    (shareQuery.isError
      ? shareQuery.error instanceof Error
        ? shareQuery.error.message
        : 'Could not load the link'
      : null);
  const setError = setActionError;

  const toggle = async (enabled: boolean, rotate = false) => {
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      setShare(await setResumeShare(resumeId, enabled, rotate));
      setNotice(
        rotate
          ? 'New link ready. The old one no longer works.'
          : enabled
            ? 'Link is on.'
            : 'Link is off.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the link');
    } finally {
      setBusy(false);
      setConfirmRotate(false);
    }
  };

  const toggleCredentials = async (includeVerifiedCredentials: boolean) => {
    if (!share) return;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      setShare(await setResumeShare(resumeId, share.enabled, false, includeVerifiedCredentials));
      setNotice(
        includeVerifiedCredentials
          ? 'Verified LinearBits credentials & study stats will appear on the public link.'
          : 'Verified LinearBits credentials hidden from the public link.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update verified credentials');
    } finally {
      setBusy(false);
    }
  };

  const url = share?.slug ? shareUrl(share.slug) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setNotice('Link copied.');
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copy was blocked — the link is selected, press ⌘C or Ctrl+C.');
      linkRef.current?.focus();
      linkRef.current?.select();
    }
  };

  return (
    <PipelineDialog
      title="Share link"
      description="A read-only page for anyone with the link, kept out of search engines."
      icon={Link2Icon}
      hue="indigo"
      loading={busy || shareQuery.isFetching}
      onClose={onClose}
    >
      <div className="jobs-dialog__body grid gap-3">
        {share === null && !error ? (
          <p className="flex items-center gap-2 text-[length:var(--fs-xs)] text-ink3">
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            Loading…
          </p>
        ) : null}
        {share ? (
          <>
            <label
              htmlFor={switchId}
              className="flex cursor-pointer items-center justify-between gap-3"
            >
              <span className="text-[length:var(--fs-xs)] font-medium text-ink">
                Anyone with the link can view
              </span>
              <input
                id={switchId}
                type="checkbox"
                role="switch"
                aria-checked={share.enabled}
                checked={share.enabled}
                disabled={busy}
                onChange={(e) => void toggle(e.target.checked)}
                className="size-4 accent-[var(--accent)]"
              />
            </label>
            {/* Credentials ride on the shared page, so the choice appears once there is one. */}
            {share.enabled ? (
              <label
                htmlFor={credentialsSwitchId}
                className="flex cursor-pointer items-center justify-between gap-3"
                title="Attaches signed certificates (with public verification links) and verified practice metrics."
              >
                <span className="min-w-0 text-[length:var(--fs-xs)] text-ink2">
                  Show verified LinearBits credentials and solved stats
                </span>
                <input
                  id={credentialsSwitchId}
                  type="checkbox"
                  role="switch"
                  aria-checked={Boolean(share.includeVerifiedCredentials)}
                  checked={Boolean(share.includeVerifiedCredentials)}
                  disabled={busy}
                  onChange={(e) => void toggleCredentials(e.target.checked)}
                  className="size-4 shrink-0 accent-[var(--accent)]"
                />
              </label>
            ) : null}
            {share.enabled && url ? (
              <div className="grid gap-2">
                <div className="flex min-w-0 gap-1.5">
                  <input
                    ref={linkRef}
                    readOnly
                    aria-label="Link to your résumé"
                    value={url}
                    onFocus={(e) => e.target.select()}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--jobs-hairline)] bg-panel px-2.5 font-mono text-[12px] text-ink"
                  />
                  <button
                    tabIndex={0}
                    type="button"
                    className="jobs-btn-soft shrink-0"
                    onClick={() => void copy()}
                  >
                    {copied ? (
                      <CheckIcon className="size-3.5" aria-hidden />
                    ) : (
                      <CopyIcon className="size-3.5" aria-hidden />
                    )}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <a
                    href={`${url}?preview=1`}
                    target="_blank"
                    rel="noreferrer"
                    className="jobs-btn-soft shrink-0"
                  >
                    <ExternalLinkIcon className="size-3.5" aria-hidden />
                    Open
                  </a>
                </div>
                <p className="flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink3">
                  <EyeIcon className="size-3.5" aria-hidden />
                  {share.views === 0
                    ? 'Not opened yet'
                    : share.views === 1
                      ? 'Opened once'
                      : `Opened ${share.views.toLocaleString()} times`}
                  <span className="sr-only">. Your own visits through Open are not counted.</span>
                </p>
                {confirmRotate ? (
                  <div className="flex flex-wrap items-center gap-2 text-[length:var(--fs-xs)]">
                    <span className="text-ink2">
                      Anyone using the current link will see “not active”.
                    </span>
                    <button
                      tabIndex={busy ? -1 : 0}
                      type="button"
                      className="jobs-btn-soft"
                      disabled={busy}
                      autoFocus
                      onClick={() => void toggle(true, true)}
                    >
                      {busy ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : null}
                      Make the new link
                    </button>
                    <button
                      tabIndex={busy ? -1 : 0}
                      type="button"
                      className="jobs-btn-soft"
                      disabled={busy}
                      onClick={() => setConfirmRotate(false)}
                    >
                      Keep this link
                    </button>
                  </div>
                ) : (
                  <button
                    tabIndex={busy ? -1 : 0}
                    type="button"
                    className="justify-self-start text-[length:var(--fs-xs)] font-medium text-[var(--jh-ink)] hover:underline disabled:opacity-50"
                    disabled={busy}
                    onClick={() => setConfirmRotate(true)}
                  >
                    Make a new link (the current one stops working)
                  </button>
                )}
              </div>
            ) : (
              <p className="text-[length:var(--fs-xs)] text-ink3">
                {share.slug
                  ? 'The link is off. Turn it back on and the same link works again.'
                  : 'Turn it on to make a link you can paste into applications and emails.'}
              </p>
            )}
          </>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-[length:var(--fs-xs)] text-bad"
          >
            <p>{error}</p>
            {share === null ? (
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                onClick={() => {
                  setError(null);
                  void shareQuery.refetch();
                }}
              >
                Try again
              </button>
            ) : null}
          </div>
        ) : null}
        <p role="status" className="sr-only">
          {notice}
        </p>
      </div>
    </PipelineDialog>
  );
}
