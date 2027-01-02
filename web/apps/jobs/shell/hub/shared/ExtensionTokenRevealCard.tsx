import { CheckIcon, ClipboardIcon, EyeOffIcon } from 'lucide-react';

export function ExtensionTokenRevealCard({
  token,
  copied,
  copyError,
  onCopy,
  onHide,
}: {
  token: string;
  copied: boolean;
  copyError: string | null;
  onCopy: () => void;
  onHide: () => void;
}) {
  return (
    <div className="mt-3 rounded-theme border border-accent/30 bg-accent/5 p-3" role="status">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[length:var(--fs-xs)] font-semibold text-ink">Copy this key now</p>
          <p className="text-[length:var(--fs-2xs)] text-ink3">
            It is shown once and cannot be recovered later.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            tabIndex={0}
            type="button"
            onClick={onCopy}
            className="flex h-8 items-center gap-1.5 rounded-theme border border-accent/30 bg-panel px-2.5 text-[length:var(--fs-2xs)] font-semibold text-accent"
          >
            {copied ? (
              <CheckIcon className="h-3.5 w-3.5" aria-hidden />
            ) : (
              <ClipboardIcon className="h-3.5 w-3.5" aria-hidden />
            )}
            {copied ? 'Copied' : 'Copy key'}
          </button>
          <button
            tabIndex={0}
            type="button"
            onClick={onHide}
            className="flex h-8 items-center gap-1.5 rounded-theme px-2.5 text-[length:var(--fs-2xs)] font-semibold text-ink3 transition hover:bg-muted hover:text-ink"
          >
            <EyeOffIcon className="h-3.5 w-3.5" aria-hidden />
            Hide key
          </button>
        </div>
      </div>
      <input
        aria-label="Connection key"
        autoComplete="off"
        readOnly
        spellCheck={false}
        value={token}
        onFocus={(event) => event.currentTarget.select()}
        className="mt-3 block w-full rounded-theme border-0 bg-background px-3 py-2 font-mono text-[length:var(--fs-2xs)] text-ink outline-none focus:ring-1 focus:ring-ring/40"
      />
      {copyError && (
        <p className="mt-2 text-[length:var(--fs-2xs)] text-bad" role="alert">
          {copyError}
        </p>
      )}
    </div>
  );
}
