import { useEffect, useRef, useState } from 'react';
import { CheckCircle2Icon, CopyIcon, EyeIcon, EyeOffIcon, Loader2Icon } from 'lucide-react';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { APPLY_ICON_BTN } from '../applyUi';
import { copyToClipboard } from './aiApplyHelpers';

/**
 * Displays a masked credential and fetches the plaintext secret only on explicit
 * reveal or copy. Copied secrets are never cached in component state.
 */
export function AIApplySecretValue({
  load,
  label,
}: {
  load: () => Promise<string>;
  label: string;
}) {
  const [value, setValue] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [state, setState] = useState<'idle' | 'loading' | 'copied' | 'error'>('idle');
  const [failure, setFailure] = useState('Unavailable');
  const pending = useRef<Promise<string | null> | null>(null);
  const copyTimer = useRef<number | null>(null);

  const clearCopyTimer = () => {
    if (copyTimer.current !== null) {
      window.clearTimeout(copyTimer.current);
      copyTimer.current = null;
    }
  };

  useEffect(() => clearCopyTimer, []);

  const fetchValue = () => {
    if (pending.current) return pending.current;
    clearCopyTimer();
    setState('loading');
    const request = Promise.resolve()
      .then(load)
      .then((next) => {
        setState('idle');
        return next;
      })
      .catch((err: unknown) => {
        clearCopyTimer();
        setFailure(
          err instanceof ApiRequestError && err.status === 429
            ? 'Too many reveals. Try again later.'
            : 'Unavailable',
        );
        setState('error');
        return null;
      })
      .finally(() => {
        pending.current = null;
      });
    pending.current = request;
    return request;
  };

  return (
    <div className="flex min-w-0 items-center gap-1">
      <code className="min-w-0 flex-1 truncate rounded-md bg-[var(--jobs-muted-fill)] px-2 py-1 font-mono text-[length:var(--fs-2xs)] text-ink">
        {shown && value ? value : '••••••••••••••••••••'}
      </code>
      <button
        tabIndex={0}
        type="button"
        className={APPLY_ICON_BTN}
        aria-label={shown ? `Hide ${label}` : `Show ${label}`}
        disabled={state === 'loading'}
        onClick={() => {
          if (shown) {
            setShown(false);
            setValue(null);
            return;
          }
          void fetchValue().then((next) => {
            if (next) {
              setValue(next);
              setShown(true);
            }
          });
        }}
      >
        {state === 'loading' ? (
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : shown ? (
          <EyeOffIcon className="h-3.5 w-3.5" aria-hidden />
        ) : (
          <EyeIcon className="h-3.5 w-3.5" aria-hidden />
        )}
      </button>
      <button
        tabIndex={0}
        type="button"
        className={APPLY_ICON_BTN}
        aria-label={`Copy ${label}`}
        disabled={state === 'loading'}
        onClick={() => {
          void (shown && value ? Promise.resolve(value) : fetchValue()).then(async (next) => {
            if (!next) return;
            clearCopyTimer();
            if (!(await copyToClipboard(next))) {
              setFailure('Copy blocked. Show it and copy it by hand.');
              setState('error');
              return;
            }
            setState('copied');
            copyTimer.current = window.setTimeout(() => {
              copyTimer.current = null;
              setState('idle');
            }, 1500);
          });
        }}
      >
        {state === 'copied' ? (
          <CheckCircle2Icon className="h-3.5 w-3.5 text-good" aria-hidden />
        ) : (
          <CopyIcon className="h-3.5 w-3.5" aria-hidden />
        )}
      </button>
      {state === 'error' ? (
        <span role="alert" className="text-[length:var(--fs-2xs)] text-bad">
          {failure}
        </span>
      ) : null}
    </div>
  );
}
