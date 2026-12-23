import { useRef, useState } from 'react';
import { Loader2Icon, ShieldCheckIcon } from 'lucide-react';
import { useAuthOptional } from '@/platform/session/authContext';
import { allowAiApplyOnThisChrome, CONFIRM_IN_COMPANION } from './quickPairCompanion';
import { useCompanionBridge, type CompanionBridgeState } from './useCompanionBridge';

/** This Chrome's Companion key was made before AI Apply needed its own permission. */
export function aiApplyNeedsScope(
  state: Pick<CompanionBridgeState, 'connected' | 'aiApplyPauseReason'>,
): boolean {
  return state.connected && state.aiApplyPauseReason === 'scope';
}

interface AllowAiApplyButtonProps {
  bridge: Pick<ReturnType<typeof useCompanionBridge>, 'pairBrowser' | 'setAiApplyRunner'>;
  className?: string;
  onResult: (text: string, ok: boolean) => void;
}

/** For callers that hold only the bridge state, not the bridge. */
export function AllowAiApplyButtonOwnBridge(props: Omit<AllowAiApplyButtonProps, 'bridge'>) {
  return <AllowAiApplyButton {...props} bridge={useCompanionBridge()} />;
}

/**
 * One click re-pairs this Chrome with an AI Apply key and turns the runner on.
 * `onResult` shows the outcome; a refusal ("Click the button again to
 * confirm") leaves the new key in place, so the next click only retries the runner.
 */
export function AllowAiApplyButton({
  bridge: { pairBrowser, setAiApplyRunner },
  className,
  onResult,
}: AllowAiApplyButtonProps) {
  // The key is the member's credential: an impersonating admin never mints one.
  const impersonating = Boolean(useAuthOptional()?.impersonating);
  const [busy, setBusy] = useState(false);
  const paired = useRef(false);

  const allow = async () => {
    if (busy || impersonating) return;
    setBusy(true);
    const out = await allowAiApplyOnThisChrome({
      pairBrowser,
      setAiApplyRunner,
      paired: paired.current,
    });
    paired.current = !out.ok && out.paired;
    setBusy(false);
    onResult(
      out.ok
        ? out.pending
          ? CONFIRM_IN_COMPANION
          : 'AI Apply is allowed and on in this Chrome.'
        : out.error,
      out.ok,
    );
  };

  return (
    <button
      tabIndex={busy || impersonating ? -1 : 0}
      type="button"
      disabled={busy || impersonating}
      onClick={() => void allow()}
      className={className}
    >
      {busy ? (
        <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
      ) : (
        <ShieldCheckIcon className="size-3.5" aria-hidden />
      )}
      Allow AI Apply on this Chrome
    </button>
  );
}
