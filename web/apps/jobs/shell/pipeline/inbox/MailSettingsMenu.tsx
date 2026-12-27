import { useId, useState, type Dispatch, type SetStateAction } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { JobsSegmented } from '@jobs/design/components/JobsCommandRow';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { Link, useInRouterContext } from 'react-router-dom';
import { ArrowUpRightIcon, Loader2Icon, Settings2Icon } from 'lucide-react';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { cn } from '@/lib/utils/cn';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '@jobs/shell/settings/settingsPaths';
import { MAX_SIGNATURE_LENGTH, getMailSignature, saveMailSignature } from './mailActionsApi';
import { MailPopover } from './MailPopover';
import { UNDO_SECONDS_CHOICES, getUndoSeconds, setUndoSeconds } from './mailOutbox';
import { MailForwardingFields } from './MailForwardingMenu';
import { MAIL_SIGNATURE_QUERY_KEY } from './mailSignature';
import { SignatureFromProfile } from './SignatureFromProfile';

const SECTION =
  'grid gap-1.5 border-t border-[var(--jobs-hairline)] px-1.5 pt-2.5 first:border-t-0 first:pt-1';
const TITLE = 'text-[12px] font-semibold text-ink';
const HINT = 'text-[12px] leading-snug text-ink3';

/**
 * Inbox settings in one popover: which mail is copied to the personal inbox,
 * the signature added to new mail and replies, and the undo-send window.
 */
export function MailSettingsMenu({
  onSignatureSaved,
}: {
  onSignatureSaved?: (signature: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // Kept here, so closing the menu keeps what was typed.
  const [draftSignature, setDraftSignature] = useState<string | null>(null);
  useUnsavedGuard(draftSignature !== null);
  return (
    <MailPopover
      open={open}
      onClose={() => setOpen(false)}
      label="Inbox settings"
      align="right"
      className="w-[20rem]"
      trigger={(props) => (
        <button
          type="button"
          tabIndex={0}
          {...props}
          className="jobs-btn-soft shrink-0"
          aria-label="Inbox settings"
          title="Inbox settings"
          onClick={() => setOpen((value) => !value)}
        >
          <Settings2Icon className="h-3.5 w-3.5" aria-hidden />
          <span className="max-xl:sr-only">Settings</span>
        </button>
      )}
    >
      {open ? (
        <SettingsBody
          draftSignature={draftSignature}
          setDraftSignature={setDraftSignature}
          {...(onSignatureSaved ? { onSignatureSaved } : {})}
        />
      ) : null}
    </MailPopover>
  );
}

function SettingsBody({
  draftSignature,
  setDraftSignature,
  onSignatureSaved,
}: {
  /** The typed signature, or null while it is the saved one. */
  draftSignature: string | null;
  setDraftSignature: Dispatch<SetStateAction<string | null>>;
  onSignatureSaved?: (signature: string) => void;
}) {
  const runtime = useAppRuntime();
  const inRouter = useInRouterContext();
  const ids = useId();
  const [signatureState, setSignatureState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  );
  const [undoSeconds, setUndo] = useState(getUndoSeconds);

  const signatureQuery = useQuery(
    {
      queryKey: MAIL_SIGNATURE_QUERY_KEY,
      queryFn: ({ signal }) => getMailSignature(signal),
      ...LIVE_READ,
    },
    runtime.queryClient,
  );
  const savedSignature = signatureQuery.data ?? '';
  const loadFailed =
    signatureQuery.isError && signatureQuery.data === undefined && !signatureQuery.isFetching;
  const signature = draftSignature ?? signatureQuery.data ?? null;

  const changeSignature = (next: string) => {
    setDraftSignature(next === savedSignature ? null : next);
    setSignatureState('idle');
  };

  const saveSignature = async () => {
    if (signature === null) return;
    setSignatureState('saving');
    try {
      const saved = await saveMailSignature(signature);
      runtime.queryClient.setQueryData(MAIL_SIGNATURE_QUERY_KEY, saved);
      // The menu can be closed, reopened and edited again before this save returns.
      setDraftSignature((current) => (current === signature ? null : current));
      setSignatureState('saved');
      onSignatureSaved?.(saved);
    } catch {
      setSignatureState('error');
    }
  };

  return (
    <div className="grid max-h-[70vh] gap-2.5 overflow-y-auto">
      <section className={SECTION} aria-labelledby={`${ids}-sig`}>
        <h3 id={`${ids}-sig`} className={TITLE}>
          Signature
        </h3>
        <p className={HINT}>Added to new mail and replies. You can edit it in each draft.</p>
        {loadFailed ? (
          <JobsInlineError
            message="Could not load your signature."
            onRetry={() => {
              void signatureQuery.refetch();
            }}
          />
        ) : signature === null ? (
          <p className="flex items-center gap-1.5 text-[12px] text-ink3">
            <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden /> Loading…
          </p>
        ) : (
          <>
            <label htmlFor={`${ids}-sig-input`} className="sr-only">
              Signature
            </label>
            <textarea
              disabled={signatureState === 'saving'}
              id={`${ids}-sig-input`}
              value={signature}
              maxLength={MAX_SIGNATURE_LENGTH}
              rows={3}
              placeholder={'Priya Shah\nSenior Engineer · linkedin.com/in/priya'}
              onChange={(e) => changeSignature(e.target.value)}
              className="w-full resize-y rounded-lg border border-[var(--jobs-hairline)] bg-panel px-2.5 py-1.5 text-[12.5px] leading-snug text-ink outline-none focus:border-edge2"
            />
            <SignatureFromProfile
              value={signature}
              maxLength={MAX_SIGNATURE_LENGTH}
              disabled={signatureState === 'saving'}
              onChange={changeSignature}
            />
            <div className="flex items-center justify-between gap-2">
              <span
                className={cn('text-[12px]', signatureState === 'error' ? 'text-bad' : 'text-ink3')}
                role={signatureState === 'error' ? 'alert' : undefined}
              >
                {signatureState === 'saved'
                  ? 'Saved'
                  : signatureState === 'error'
                    ? 'Could not save. Try again.'
                    : `${signature.length}/${MAX_SIGNATURE_LENGTH}`}
              </span>
              <span className="sr-only" role="status">
                {signatureState === 'saved' ? 'Signature saved' : ''}
              </span>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                disabled={signatureState === 'saving' || signature === savedSignature}
                onClick={() => void saveSignature()}
              >
                {signatureState === 'saving' ? (
                  <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : null}
                Save signature
              </button>
            </div>
          </>
        )}
      </section>

      <section className={SECTION} aria-labelledby={`${ids}-undo`}>
        <h3 id={`${ids}-undo`} className={TITLE}>
          Undo send
        </h3>
        <p className={HINT}>How long a sent mail waits so you can take it back.</p>
        <JobsSegmented
          label="Undo send"
          size="sm"
          value={String(undoSeconds)}
          options={UNDO_SECONDS_CHOICES.map((seconds) => ({
            id: String(seconds),
            label: seconds === 0 ? 'Off' : `${seconds}s`,
          }))}
          onChange={(id) => {
            const seconds = Number(id);
            setUndoSeconds(seconds);
            setUndo(seconds);
          }}
        />
      </section>

      <section className={SECTION} aria-labelledby={`${ids}-fwd`}>
        <h3 id={`${ids}-fwd`} className={TITLE}>
          Forward to your personal inbox
        </h3>
        <p className={HINT}>Choose which mail also reaches the email on your account.</p>
        <MailForwardingFields />
      </section>

      <div className="border-t border-[var(--jobs-hairline)] px-1.5 pt-2">
        {inRouter ? (
          <Link
            to={`${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#inbox-signature`}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
          >
            Open full pipeline &amp; inbox settings
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </Link>
        ) : (
          <a
            href={`${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#inbox-signature`}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-ink2 hover:text-ink hover:underline"
          >
            Open full pipeline &amp; inbox settings
            <ArrowUpRightIcon className="size-3" aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}
