import type { ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';
import { useOptionalWorkspaceAppearance } from '@/shell/jobsHostSeam';

/**
 * Accent as text, deepened toward the ink so it reads at 4.5:1 on light
 * surfaces (the bright accent alone is a fill colour). Mixed in oklab: a
 * polar mix swings Learn's hue-less neutrals off-hue (olive, pink).
 */
const ACCENT_INK = 'text-[color-mix(in_oklab,var(--accent)_62%,var(--text))]';

export const extensionTextLinkClass = `font-semibold ${ACCENT_INK} underline underline-offset-4 decoration-1 hover:decoration-2 focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45`;

export const extensionButtonClass =
  'inline-flex min-h-10 items-center gap-1.5 rounded-theme border border-edge bg-panel px-3.5 text-[length:var(--fs-sm)] font-semibold text-ink2 transition hover:border-accent/40 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45';

export function ExtensionIcon({
  children,
  size = 'md',
}: {
  children: ReactNode;
  size?: 'sm' | 'md';
}) {
  return (
    <span
      aria-hidden
      className={cn(
        `grid shrink-0 place-items-center bg-accent/12 ${ACCENT_INK} ring-1 ring-inset ring-accent/25`,
        size === 'md' ? 'size-11 rounded-xl' : 'size-8 rounded-lg',
      )}
    >
      {children}
    </span>
  );
}

/** Architectural typographic section with subtle hairline or card framing. */
export function ExtensionSection({
  id,
  icon,
  title,
  variant = 'card',
  className,
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  variant?: 'card' | 'flow';
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn(
        'scroll-mt-6',
        variant === 'flow'
          ? 'border-t border-edge py-6 first:border-t-0 first:pt-0'
          : 'rounded-xl border border-edge bg-panel p-5',
        className,
      )}
    >
      <header className="flex items-center gap-3">
        <ExtensionIcon size="sm">{icon}</ExtensionIcon>
        <h2
          id={`${id}-title`}
          className="min-w-0 text-pretty break-words font-[Outfit,var(--sans,system-ui),sans-serif] text-base font-semibold leading-6 text-ink"
        >
          {title}
        </h2>
      </header>
      <div className="mt-3 max-w-[68ch] space-y-2.5 text-[length:var(--fs-sm)] leading-relaxed text-ink2">
        {children}
      </div>
    </section>
  );
}

/**
 * The frame of the Job Companion's public pages: Learn tokens only, no Jobs
 * chrome, since they also render outside the Jobs module.
 */
export function ExtensionPublicPage({
  titleId,
  icon,
  title,
  detail,
  contents,
  children,
}: {
  titleId: string;
  icon: ReactNode;
  title: string;
  detail: ReactNode;
  contents?: ReadonlyArray<{ id: string; title: string }>;
  children: ReactNode;
}) {
  const density = useOptionalWorkspaceAppearance()?.density ?? 'compact';
  return (
    <div
      data-density={density}
      className="min-h-0 flex-1 overflow-y-auto bg-bg font-[DM_Sans,var(--sans,system-ui),sans-serif] text-ink"
    >
      <article
        aria-labelledby={titleId}
        className="mx-auto w-full max-w-5xl px-4 pb-16 pt-6 sm:px-6 sm:pt-10"
      >
        <header className="flex flex-wrap items-start gap-3 border-b border-edge pb-6 sm:flex-nowrap sm:gap-4">
          <ExtensionIcon>{icon}</ExtensionIcon>
          <div className="min-w-0">
            <p className={`text-[length:var(--fs-xs)] font-semibold ${ACCENT_INK}`}>
              Job Companion
            </p>
            <h1
              id={titleId}
              className="mt-0.5 text-balance font-[Outfit,var(--sans,system-ui),sans-serif] text-2xl font-bold tracking-tight sm:text-3xl"
            >
              {title}
            </h1>
            <div className="mt-1.5 text-[length:var(--fs-sm)] leading-6 text-ink3">{detail}</div>
          </div>
        </header>
        <div
          className={cn(
            'mt-7 grid items-start gap-8',
            contents && 'lg:grid-cols-[13rem_minmax(0,1fr)]',
          )}
        >
          {contents ? (
            <nav
              aria-label="On this page"
              className="min-w-0 rounded-xl border border-edge bg-panel/60 p-2 lg:sticky lg:top-6"
            >
              <p className="px-2.5 py-1.5 text-[length:var(--fs-xs)] font-semibold text-ink3">
                On this page
              </p>
              <ol className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-0.5 lg:grid-cols-1">
                {contents.map((entry) => (
                  <li key={entry.id}>
                    <a
                      href={`#${entry.id}`}
                      className="flex min-h-11 items-center rounded-lg px-2.5 py-1.5 text-[length:var(--fs-sm)] text-ink2 transition hover:bg-accent/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45 lg:min-h-9"
                    >
                      {entry.title}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          ) : null}
          <div className="min-w-0">{children}</div>
        </div>
      </article>
    </div>
  );
}
