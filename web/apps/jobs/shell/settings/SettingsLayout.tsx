import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { useCompanionSettingsVisible } from './CompanionSettingsCard';

const sections = [
  ['ai-keys', 'AI providers'],
  [APPLY_CARDS.extension.id, 'Job Companion'],
  ['connected-apps', 'AI assistants'],
  ['telegram', 'Telegram'],
  ['mailbox', 'Apply inbox'],
  ['notifications', 'Notifications'],
  ['workspace-prefs', 'Search preferences'],
  ['device-data', 'This device'],
  ['export', 'Plan and data'],
] as const;

export function SettingsLayout({ children }: { children: ReactNode }) {
  const { hash, search } = useLocation();
  const companion = useCompanionSettingsVisible();

  return (
    <div className="@container/settings mx-auto w-full max-w-5xl">
      <div className="grid min-w-0 items-start gap-3 @4xl/settings:grid-cols-[12rem_minmax(0,1fr)] @4xl/settings:gap-6">
        <nav
          aria-label="Settings sections"
          className="sticky top-0 z-10 flex min-w-0 gap-1 overflow-x-auto border-b border-[var(--jobs-hairline)] bg-panel py-1.5 @4xl/settings:max-h-[70dvh] @4xl/settings:flex-col @4xl/settings:overflow-y-auto @4xl/settings:rounded-lg @4xl/settings:border @4xl/settings:p-1.5"
        >
          {sections.map(([id, name]) => {
            if (id === APPLY_CARDS.extension.id && !companion) return null;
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
                  )
                    return;
                  document.getElementById(id)?.focus({ preventScroll: true });
                }}
                className="shrink-0 rounded-md px-2.5 py-2 text-[length:var(--fs-xs)] text-ink2 hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-[current=location]:bg-[var(--jobs-muted-fill)] aria-[current=location]:font-semibold aria-[current=location]:text-ink aria-[current=location]:shadow-[inset_3px_0_var(--accent)]"
              >
                {name}
              </Link>
            );
          })}
        </nav>
        <div className="flex min-w-0 flex-col gap-4">{children}</div>
      </div>
    </div>
  );
}
