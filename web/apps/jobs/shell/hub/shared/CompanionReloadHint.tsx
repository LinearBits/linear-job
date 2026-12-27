/** Chrome adds an extension to the pages opened after it, so this one may miss a fresh install. */
export function CompanionReloadHint({ className }: { className?: string }) {
  return (
    <button
      tabIndex={0}
      type="button"
      onClick={() => window.location.reload()}
      className={
        className ??
        'text-[length:var(--fs-2xs)] font-medium text-ink3 underline-offset-2 hover:text-ink hover:underline'
      }
    >
      Already installed? Reload this page
    </button>
  );
}
