import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  InnerSideBarEmptyPanel,
  InnerSideBarFilterSearchInput,
  InnerSideBarTitle,
  PageContainer,
} from '@linearbits/sdk/ui';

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
    <PageContainer
      ref={layoutRef}
      size={wide ? 'large' : 'default'}
      className="@container/settings px-0 sm:px-0"
    >
      <div className="grid min-w-0 items-start gap-3 @4xl/settings:grid-cols-[var(--studio-rail-w,14.5rem)_minmax(0,1fr)] @4xl/settings:gap-4">
        <aside
          ref={railRef}
          className="sticky top-0 z-10 min-w-0 space-y-1.5 border-b border-edge bg-surface-75 p-2 @4xl/settings:rounded-[var(--radius)] @4xl/settings:border"
        >
          <InnerSideBarFilterSearchInput
            label="Find a settings section"
            placeholder="Find a section"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onClear={() => setQuery('')}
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
                className="flex gap-1 @4xl/settings:flex-col @4xl/settings:gap-0.5"
              >
                <InnerSideBarTitle className="sr-only @4xl/settings:not-sr-only @4xl/settings:px-2 @4xl/settings:pt-2 @4xl/settings:pb-0.5">
                  {title}
                </InnerSideBarTitle>
                {sections.map(([id, name]) => {
                  const target = '#' + id;
                  const isActive = hash === target;
                  return (
                    <Link
                      key={id}
                      to={{ hash: target, search }}
                      preventScrollReset
                      aria-current={isActive ? 'location' : undefined}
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
                      className="relative flex min-h-7 shrink-0 items-center rounded-[var(--radius)] px-2 text-[length:var(--studio-nav-font,0.8125rem)] whitespace-nowrap text-ink2 transition-colors hover:bg-panel2 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-[current=location]:bg-[var(--accent-bg)] aria-[current=location]:font-medium aria-[current=location]:text-ink pointer-coarse:min-h-[var(--studio-target-h,2.75rem)]"
                    >
                      {isActive ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-1 start-0 w-0.5 rounded-full bg-accent"
                        />
                      ) : null}
                      {name}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
          {visible.length === 0 && (
            <InnerSideBarEmptyPanel
              role="status"
              title="No matching sections."
              className="mx-0 py-3"
            />
          )}
        </aside>
        <div className="flex min-w-0 flex-col gap-4 @max-4xl/settings:[&_[id][tabindex='-1']]:scroll-mt-[calc(var(--jobs-settings-rail-height,0px)_+_0.75rem)]">
          {children}
        </div>
      </div>
    </PageContainer>
  );
}
