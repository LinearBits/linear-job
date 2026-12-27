import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRightIcon, ListTreeIcon } from 'lucide-react';
import { chromeText, cn, focusRing, INPUT_CLS } from '@linearbits/sdk/ui';
import {
  SettingsResults,
  SettingsSearchField,
  useJobsSettingsSearch,
  useVisibleJobsSettings,
} from '../SettingsFinder';
import {
  JobsSettingsPageShell,
  NoMatches,
  SettingsPanel,
  SettingsToolbar,
  ToolbarSwitch,
} from '../SettingsPrimitives';
import { jobsSettingsPath } from '../settingsPaths';
import { groupSettings, settingHref, type SettingsPageGroup } from '../settingsSearch';

const HINTS_KEY = 'linearbits:jobs:settings:index-hints';

type IndexSection = SettingsPageGroup['sections'][number];

function needsHeading(section: IndexSection, page: string): boolean {
  const only = section.entries.length === 1 ? section.entries[0] : undefined;
  return section.title !== page && only?.label !== section.title;
}

function readShowHints(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(HINTS_KEY) === 'true';
  } catch {
    return false;
  }
}

function PagePanel({
  group,
  showHints,
}: {
  readonly group: SettingsPageGroup;
  readonly showHints: boolean;
}) {
  const count = group.sections.reduce((sum, section) => sum + section.entries.length, 0);
  return (
    <SettingsPanel
      title={group.page}
      count={count}
      padded
      className="mb-3 break-inside-avoid"
      actions={
        <Link
          to={group.to}
          aria-label={`Open ${group.page}`}
          title={`Open ${group.page}`}
          className={cn(
            focusRing,
            'inline-flex size-7 items-center justify-center rounded-[var(--radius)] text-ink3 hover:bg-panel2 hover:text-ink',
          )}
        >
          <ArrowRightIcon aria-hidden="true" className="size-3.5 rtl:-scale-x-100" />
        </Link>
      }
    >
      <div className="flex flex-col gap-2.5">
        {group.sections.map((section) => (
          <section key={section.title} className="flex flex-col gap-0.5">
            {needsHeading(section, group.page) ? (
              <h3
                className={cn(
                  chromeText.xs,
                  'm-0 font-semibold tracking-wide text-[var(--jh-ink)] uppercase',
                )}
              >
                {section.title}
              </h3>
            ) : null}
            <ul className="m-0 flex list-none flex-col p-0">
              {section.entries.map((entry) => (
                <li key={entry.id}>
                  <Link
                    to={settingHref(entry)}
                    title={entry.hint}
                    className={cn(
                      focusRing,
                      'flex min-h-8 flex-col justify-center rounded px-1.5 py-0.5 text-ink2 transition-colors hover:bg-[var(--jh-soft)] hover:text-ink',
                    )}
                  >
                    <span className={cn(chromeText.sm, 'block truncate')}>{entry.label}</span>
                    {showHints && entry.hint ? (
                      <span className={cn(chromeText.xs, 'block text-ink3')}>{entry.hint}</span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </SettingsPanel>
  );
}

/**
 * `/jobs/settings/all`: every setting across Linear Jobs organized by page and
 * section, with URL-backed `?q=` and `?area=` filtering and `?find=` jump-and-focus.
 */
export function SettingsIndexPage() {
  const entries = useVisibleJobsSettings();
  const groups = useMemo(() => groupSettings(entries), [entries]);
  const [searchParams, setSearchParams] = useSearchParams();
  const area = searchParams.get('area') ?? '';
  const selected = groups.find((group) => group.page === area);
  const scoped = useMemo(
    () => (selected ? entries.filter((entry) => entry.page === selected.page) : entries),
    [entries, selected],
  );
  const search = useJobsSettingsSearch(scoped);
  const { query, finder } = search;
  const [showHints, setShowHintsState] = useState<boolean>(readShowHints);

  const setShowHints = (next: boolean) => {
    setShowHintsState(next);
    try {
      window.localStorage.setItem(HINTS_KEY, String(next));
    } catch {
      // Ignore storage errors.
    }
  };

  const setArea = (nextArea: string) => {
    finder.setActive(0);
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        if (nextArea) updated.set('area', nextArea);
        else updated.delete('area');
        return updated;
      },
      { replace: true },
    );
  };

  const shown = selected ? [selected] : groups;
  const settingNoun = (count: number) => `${count} ${count === 1 ? 'setting' : 'settings'}`;
  const pageNoun = (count: number) => `${count} ${count === 1 ? 'page' : 'pages'}`;

  return (
    <JobsSettingsPageShell
      icon={ListTreeIcon}
      title="All settings"
      description={
        selected
          ? `${settingNoun(scoped.length)} in ${selected.page}. Choose All pages to search every area.`
          : `${settingNoun(entries.length)} across ${pageNoun(groups.length)}. Type to search, use ↑ ↓ to pick, then Enter to jump straight to that control.`
      }
      wide
    >
      <SettingsToolbar
        label="Find and filter settings"
        sticky="top"
        start={
          <SettingsSearchField
            search={search}
            label="Find a setting"
            placeholder="Find a setting: salary, quiet hours, signature, cooldown, density…"
            large
            autoFocus
          />
        }
        end={
          <>
            {groups.length > 1 ? (
              <select
                className={cn(INPUT_CLS, 'min-w-0 max-w-[min(100%,15rem)]')}
                aria-label="Settings page"
                value={selected?.page ?? ''}
                onChange={(event) => setArea(event.target.value)}
              >
                <option value="">All pages ({entries.length})</option>
                {groups.map((group) => (
                  <option key={group.page} value={group.page}>
                    {group.page} (
                    {group.sections.reduce((sum, section) => sum + section.entries.length, 0)})
                  </option>
                ))}
              </select>
            ) : null}
            {!query.trim() ? (
              <ToolbarSwitch label="Descriptions" checked={showHints} onChange={setShowHints} />
            ) : null}
          </>
        }
      />

      {query.trim() ? (
        finder.results.length > 0 ? (
          <SettingsResults
            finder={finder}
            query={query}
            footer={
              <p className={cn(chromeText.xs, 'text-ink3')} aria-live="polite">
                {`${finder.results.length} ${finder.results.length === 1 ? 'setting matches' : 'settings match'}.`}
              </p>
            }
          />
        ) : (
          <NoMatches
            title={`No setting matches “${query.trim()}”`}
            hint={
              selected
                ? `Searching ${selected.page}. Select All pages to include other settings.`
                : 'Try a shorter word, like pay, inbox, notifications, or dock.'
            }
            onClear={search.clear}
          />
        )
      ) : (
        <div
          className={cn(
            'columns-1 gap-3',
            selected
              ? 'max-w-3xl'
              : '@min-[44rem]/settings:columns-2 @min-[80rem]/settings:columns-3',
          )}
        >
          {shown.map((group) => (
            <PagePanel key={group.page} group={group} showHints={showHints} />
          ))}
        </div>
      )}

      <p className={cn(chromeText.xs, 'text-ink3')}>
        To see each area with its live current values, visit{' '}
        <Link className="font-medium text-[var(--jh-ink)] underline" to={jobsSettingsPath('')}>
          General settings
        </Link>
        .
      </p>
    </JobsSettingsPageShell>
  );
}
