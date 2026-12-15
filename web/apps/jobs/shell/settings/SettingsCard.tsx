import type { ReactNode } from 'react';
import { Copy, Loader2 } from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';

/**
 * One compact settings section: a small icon and title, an optional one-line
 * note, and the section's own quiet actions on the right.
 */
export function SettingsCard({
  id,
  icon,
  title,
  lede,
  action,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  lede?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="jobs-card flex min-w-0 scroll-mt-20 flex-col gap-2 p-3"
    >
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1.5">
        <span aria-hidden className="mt-0.5 text-ink3 [&_svg]:size-3.5">
          {icon}
        </span>
        <div className="min-w-[12rem] flex-1">
          <h2
            id={`${id}-title`}
            className="text-[length:var(--fs-sm)] font-semibold leading-5 text-ink"
          >
            {title}
          </h2>
          {lede ? (
            <p className="text-[length:var(--fs-xs)] leading-snug text-ink3">{lede}</p>
          ) : null}
        </div>
        {action ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 max-sm:basis-full max-sm:pl-[1.375rem] sm:ml-auto">
            {action}
          </div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A card's own loading line: a small spinner and what is loading, announced politely. */
export function LoadingLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="inline-flex items-center gap-2 text-[length:var(--fs-xs)] text-ink3"
    >
      <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      {children}
    </p>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const { push: toast } = useToast();
  return (
    <div className="flex min-w-0 items-center gap-2">
      <input
        readOnly
        aria-label={label}
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        className="min-w-0 flex-1 rounded-lg border border-edge bg-panel2 px-2.5 py-1.5 font-mono text-[length:var(--fs-xs)] text-ink"
      />
      <button
        type="button"
        className="jobs-btn-soft"
        onClick={() => {
          const failed = () => toast('Could not copy. Select the text and copy it.', 'bad');
          if (!navigator.clipboard?.writeText) {
            failed();
            return;
          }
          void navigator.clipboard
            .writeText(value)
            .then(() => toast(`${label} copied.`, 'info'), failed);
        }}
      >
        <Copy className="size-3.5" aria-hidden />
        Copy
      </button>
    </div>
  );
}
