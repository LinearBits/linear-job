import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

export type SettingsNavigationGroup = {
  readonly title: string;
  readonly sections: readonly (readonly [id: string, label: string, keywords?: string])[];
};

export function SettingsLayout({
  groups,
  wide,
  children,
}: {
  groups: readonly SettingsNavigationGroup[];
  wide?: boolean;
  children: ReactNode;
}) {
  const { hash, search } = useLocation();
  const [query, setQuery] = useState('');
  const layoutRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const layout = layoutRef.current;
    const rail = railRef.current;
    if (!layout || !rail) return;
    const measure = () => {
      layout.style.setProperty('--jobs-settings-rail-height', `${rail.offsetHeight}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(rail, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);

  const terms = query.trim().toLowerCase().split(/\s+/);
  const visible = groups.flatMap(({ title, sections }) => {
    const matches = sections.filter((section) => {
      const text = [title, ...section].join(' ').toLowerCase();
      return terms.every((term) => text.includes(term));
    });
    return matches.length > 0 ? [{ title, sections: matches }] : [];
  });

  return (
    <div
      ref={layoutRef}
      className={'@container/settings mx-auto w-full ' + (wide ? 'max-w-[96rem]' : 'max-w-5xl')}
    >
      <div className="grid min-w-0 items-start gap-3 @4xl/settings:grid-cols-[var(--studio-rail-w,14.5rem)_minmax(0,1fr)] @4xl/settings:gap-4">
        <aside
          ref={railRef}
          className="sticky top-0 z-10 min-w-0 space-y-1 border-b border-[var(--jobs-hairline)] bg-[var(--studio-rail,var(--surface))] p-1.5 @4xl/settings:rounded-md @4xl/settings:border"
        >
          <input
            type="search"
            aria-label="Find a settings section"
            placeholder="Find a section"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-h-[var(--studio-control-h,2rem)] w-full rounded-md border border-[var(--jobs-hairline)] bg-panel px-2 text-[length:var(--studio-nav-font,0.8125rem)] text-ink outline-offset-2 placeholder:text-ink3 focus-visible:outline-accent pointer-coarse:min-h-[var(--studio-target-h,2.75rem)] pointer-coarse:text-base"
          />
          <nav
            aria-label="Settings sections"
            className="flex min-w-0 gap-1 overflow-x-auto @4xl/settings:max-h-[65dvh] @4xl/settings:flex-col @4xl/settings:overflow-y-auto"
          >
            {visible.map(({ title, sections }) => (
              <div
                key={title}
                role="group"
                aria-label={title}
                className="flex gap-1 @4xl/settings:flex-col"
              >
                <p className="sr-only text-[length:var(--fs-xs)] font-semibold text-ink3 @4xl/settings:not-sr-only @4xl/settings:px-2.5 @4xl/settings:pt-2">
                  {title}
                </p>
                {sections.map(([id, name]) => {
                  const target = '#' + id;
                  return (
                    <Link
                      key={id}
                      to={{ hash: target, search }}
                      preventScrollReset
                      aria-current={hash === target ? 'location' : undefined}
                      onClick={(event) => {
                        if (
                          event.button !== 0 ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.altKey ||
                          event.shiftKey
                        ) {
                          return;
                        }
                        document.getElementById(id)?.focus({ preventScroll: true });
                      }}
                      className="flex min-h-[var(--studio-row-h,1.875rem)] shrink-0 items-center rounded-md px-2 text-[length:var(--studio-nav-font,0.8125rem)] whitespace-nowrap text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-[current=location]:bg-[var(--accent-bg)] aria-[current=location]:font-semibold aria-[current=location]:text-ink aria-[current=location]:shadow-[inset_2px_0_var(--accent)] pointer-coarse:min-h-[var(--studio-target-h,2.75rem)]"
                    >
                      {name}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
          {visible.length === 0 && (
            <p role="status" className="px-2.5 py-1.5 text-xs text-ink3">
              No matching sections.
            </p>
          )}
        </aside>
        <div className="flex min-w-0 flex-col gap-4 @max-4xl/settings:[&_[id][tabindex='-1']]:scroll-mt-[calc(var(--jobs-settings-rail-height,0px)_+_0.75rem)]">
          {children}
        </div>
      </div>
    </div>
  );
}
