import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CornerDownLeftIcon, SearchIcon, XIcon } from 'lucide-react';
import { chromeText, cn, focusRing, INPUT_CLS } from '@linearbits/sdk/ui';
import { useJobsSettingsEnvironment, useJobsSettingsNavigation } from './settingsContext';
import {
  buildJobsSettingsIndex,
  visibleJobsSettings,
  type JobsSettingsEntry,
} from './settingsIndex';
import { matchRanges, searchSettings, settingHref } from './settingsSearch';

const CATALOG = buildJobsSettingsIndex();

/** Every setting visible for the active deployment flags plus feature configuration pages. */
export function useVisibleJobsSettings(): JobsSettingsEntry[] {
  const { flags, configuration } = useJobsSettingsEnvironment();
  return useMemo(() => {
    const base = visibleJobsSettings(CATALOG, flags);
    const indexedPaths = new Set(base.map((entry) => entry.to));
    for (const feature of configuration.features) {
      const page = `${feature.title} configuration`;
      base.push({
        id: `feature.${feature.id}`,
        label: page,
        section: page,
        page,
        to: feature.href,
        keywords: `${feature.title} ${feature.category} configuration setup`,
        focusable: false,
      });
      for (const link of [...feature.settings, ...feature.records]) {
        if (indexedPaths.has(link.href)) continue;
        base.push({
          id: `feature.${feature.id}.${link.href}`,
          label: link.title,
          section: 'Setup',
          page,
          to: link.href,
          ...(link.description ? { hint: link.description } : {}),
          keywords: `${feature.title} ${feature.category}`,
          focusable: false,
        });
      }
    }
    return base;
  }, [flags, configuration.features]);
}

export interface JobsSettingsFinder {
  readonly results: readonly JobsSettingsEntry[];
  readonly active: number;
  readonly setActive: (index: number) => void;
  readonly listId: string;
  readonly optionId: (index: number) => string;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly inputProps: {
    readonly role: 'combobox';
    readonly 'aria-expanded': boolean;
    readonly 'aria-controls': string | undefined;
    readonly 'aria-activedescendant': string | undefined;
    readonly 'aria-autocomplete': 'list';
  };
}

function useJobsSettingsFinder(
  entries: readonly JobsSettingsEntry[],
  query: string,
  onClear: () => void,
  limit?: number,
): JobsSettingsFinder {
  const navigate = useNavigate();
  const nav = useJobsSettingsNavigation();
  const listId = useId();
  const results = useMemo(() => searchSettings(entries, query), [entries, query]);
  const [cursor, setCursor] = useState({ query, index: 0 });
  const setActive = (index: number) => setCursor({ query, index });
  const optionId = (index: number) => `${listId}-opt-${index}`;
  const has = query.trim() !== '' && results.length > 0;
  const count = limit ? Math.min(limit, results.length) : results.length;
  const active = cursor.query === query && cursor.index < count ? cursor.index : 0;

  const openHref = (href: string) => {
    if (nav) nav.navigate(() => void navigate(href));
    else void navigate(href);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (query) {
        event.preventDefault();
        onClear();
      }
      return;
    }
    if (!has) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = (active + step + count) % count;
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = results[Math.min(active, count - 1)];
      if (target) openHref(settingHref(target));
    }
  };

  return {
    results,
    active,
    setActive,
    listId,
    optionId,
    onKeyDown,
    inputProps: {
      role: 'combobox',
      'aria-expanded': has,
      'aria-controls': has ? listId : undefined,
      'aria-activedescendant': has ? optionId(active) : undefined,
      'aria-autocomplete': 'list',
    },
  };
}

export interface JobsSettingsSearch {
  readonly query: string;
  readonly setQuery: (next: string) => void;
  readonly clear: () => void;
  readonly finder: JobsSettingsFinder;
}

/** URL-backed (`?q=`) keyboard-driven settings search. */
export function useJobsSettingsSearch(
  entries: readonly JobsSettingsEntry[],
  limit?: number,
): JobsSettingsSearch {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';
  const [query, setLocalQuery] = useState(urlQuery);

  useEffect(() => {
    setLocalQuery(urlQuery);
  }, [urlQuery]);

  const setQuery = (next: string) => {
    setLocalQuery(next);
    setSearchParams(
      (prev) => {
        const updated = new URLSearchParams(prev);
        if (next.trim()) updated.set('q', next);
        else updated.delete('q');
        return updated;
      },
      { replace: true },
    );
  };

  const clear = () => setQuery('');
  const finder = useJobsSettingsFinder(entries, query, clear, limit);
  return { query, setQuery, clear, finder };
}

/** Combobox search field for Settings Hub and All Settings; press `/` to focus. */
export function SettingsSearchField({
  search,
  label,
  placeholder,
  large = false,
  autoFocus = false,
  className,
}: {
  readonly search: JobsSettingsSearch;
  readonly label: string;
  readonly placeholder: string;
  readonly large?: boolean;
  readonly autoFocus?: boolean;
  readonly className?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { query, setQuery, clear, finder } = search;

  useEffect(() => {
    const onSlash = (event: globalThis.KeyboardEvent) => {
      if (
        event.key !== '/' ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onSlash);
    return () => window.removeEventListener('keydown', onSlash);
  }, []);

  return (
    <div className={cn('relative min-w-0 w-full', className)}>
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink3"
      />
      <input
        ref={inputRef}
        id={inputId}
        name="settingsFinderSearch"
        type="search"
        aria-label={label}
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={finder.onKeyDown}
        {...finder.inputProps}
        className={cn(
          INPUT_CLS,
          'w-full min-w-0 ps-8 pe-12 [&::-webkit-search-cancel-button]:hidden',
          large && 'h-10 text-sm',
        )}
      />
      {query ? (
        <button
          tabIndex={0}
          type="button"
          aria-label="Clear search"
          onClick={() => {
            clear();
            inputRef.current?.focus();
          }}
          className={cn(
            focusRing,
            'absolute inset-y-0 end-0 grid w-8 place-items-center text-ink3 hover:text-ink',
          )}
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      ) : (
        <kbd
          aria-hidden="true"
          className="pointer-events-none absolute end-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-edge bg-panel2 px-1.5 py-0.5 font-mono text-[12px] text-ink3 sm:inline-block"
        >
          /
        </kbd>
      )}
    </div>
  );
}

function Highlight({ text, query }: { readonly text: string; readonly query: string }) {
  const ranges = matchRanges(text, query);
  if (ranges.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end], index) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark
        key={index}
        className="rounded-sm bg-[var(--jh-soft-2,var(--jh-soft))] text-[var(--jh-ink)]"
      >
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/** Keyboard-navigable list of matching settings with highlighted text and breadcrumbs. */
export function SettingsResults({
  finder,
  query,
  limit,
  footer,
}: {
  readonly finder: JobsSettingsFinder;
  readonly query: string;
  readonly limit?: number;
  readonly footer?: ReactNode;
}) {
  const shown = limit ? finder.results.slice(0, limit) : finder.results;
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <ul
        id={finder.listId}
        role="listbox"
        aria-label="Matching settings"
        className="flex flex-col divide-y divide-edge overflow-hidden rounded-[var(--radius)] border border-edge bg-panel"
      >
        {shown.map((entry, index) => {
          const active = index === finder.active;
          const where =
            entry.section === entry.label ? entry.page : `${entry.page} › ${entry.section}`;
          return (
            <li
              key={entry.id}
              id={finder.optionId(index)}
              role="option"
              aria-selected={active}
              onMouseEnter={() => finder.setActive(index)}
            >
              <Link
                to={settingHref(entry)}
                tabIndex={-1}
                className={cn(
                  focusRing,
                  'flex min-h-9 min-w-0 items-center gap-3 px-3 py-1.5',
                  active ? 'bg-[var(--jh-soft)]' : 'hover:bg-panel2',
                )}
              >
                <SearchIcon aria-hidden="true" className="size-3.5 shrink-0 text-ink3" />
                <span className="min-w-0 flex-1">
                  <span className={cn(chromeText.sm, 'block truncate font-medium text-ink')}>
                    <Highlight text={entry.label} query={query} />
                  </span>
                  <span className={cn(chromeText.xs, 'block truncate text-ink3')}>
                    {where}
                    {entry.hint ? ` · ${entry.hint}` : ''}
                  </span>
                </span>
                {active ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      chromeText.xs,
                      'flex shrink-0 items-center gap-1 text-[var(--jh-ink)]',
                    )}
                  >
                    Open <CornerDownLeftIcon className="size-3" />
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
      {footer}
    </div>
  );
}
