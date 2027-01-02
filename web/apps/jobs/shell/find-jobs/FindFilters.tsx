import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MapPinIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';
import { ButtonGroup, FilterPopover } from '@linearbits/sdk/ui';
import { cn } from '@/lib/utils/cn';
import { useExcludedCompanies } from '@jobs/hooks/useExcludedCompanies';
import {
  RADAR_INDUSTRIES,
  RADAR_TYPES,
  RADAR_WATCHLIST_LIMIT,
  radarIndustry,
  radarProviderLabel,
  type RadarDataset,
} from '@jobs/lib/radar/radarIndex';
import type { CompanySort, FindState, SetFindParams } from './findParams';

/** A search box that keeps up with fast typing while the URL follows. */
function SearchField({
  name,
  label,
  placeholder,
  value,
  icon: Icon,
  onChange,
  className,
}: {
  name: string;
  label: string;
  placeholder: string;
  value: string;
  icon: typeof SearchIcon;
  onChange: (value: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const written = useRef<string | null>(null);
  useEffect(() => {
    if (written.current === value) {
      written.current = null;
      return;
    }
    setDraft(value);
  }, [value]);
  const change = (next: string) => {
    written.current = next;
    setDraft(next);
    onChange(next);
  };
  return (
    <label className={cn('relative min-w-0', className)}>
      <span className="sr-only">{label}</span>
      <Icon
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink3"
        aria-hidden
      />
      <input
        name={name}
        type="search"
        maxLength={120}
        autoComplete="off"
        value={draft}
        onChange={(event) => change(event.target.value)}
        placeholder={placeholder}
        className="h-10 w-full rounded-lg border border-edge bg-bg ps-9 pe-9 text-sm text-ink placeholder:text-ink3 focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] [&::-webkit-search-cancel-button]:hidden"
      />
      {draft ? (
        <button
          tabIndex={0}
          type="button"
          aria-label={`Clear ${label.toLowerCase()}`}
          onClick={() => change('')}
          className="absolute end-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center text-ink3 hover:text-ink"
        >
          <XIcon className="size-4" aria-hidden />
        </button>
      ) : null}
    </label>
  );
}

function Toggle({
  on,
  onChange,
  children,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      tabIndex={0}
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={cn(
        'inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md border px-3 text-[12px] font-medium transition-colors max-sm:min-h-11',
        on
          ? 'border-accent bg-accent/10 text-[var(--accent-text)]'
          : 'border-edge text-ink2 hover:border-ink3 hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

const SORTS: readonly { id: CompanySort; label: string }[] = [
  { id: 'open', label: 'Most open roles' },
  { id: 'new', label: 'Most new roles' },
  { id: 'name', label: 'Name' },
];

export function FindFilters({
  state,
  set,
  dataset,
  watching,
  hasCounts,
}: {
  state: FindState;
  set: SetFindParams;
  dataset: RadarDataset | null;
  watching: number;
  hasCounts: boolean;
}) {
  const sortId = useId();
  const filtersId = useId();
  const [showFilters, setShowFilters] = useState(false);
  const roles = state.view === 'roles';
  const excluded = useExcludedCompanies();
  const { types, fields, platforms } = useMemo(() => {
    const kinds = new Map<string, number>();
    const industries = new Map<string, number>();
    const providers = new Map<string, number>();
    for (const company of dataset?.companies ?? []) {
      if (excluded.has(company.s)) continue;
      for (const kind of company.k?.length ? company.k : ['direct']) {
        kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      }
      const id = radarIndustry(company);
      industries.set(id, (industries.get(id) ?? 0) + 1);
      providers.set(company.p, (providers.get(company.p) ?? 0) + 1);
    }
    return {
      types: RADAR_TYPES.map((type) => ({
        ...type,
        count: dataset ? (kinds.get(type.id) ?? 0) : undefined,
      })),
      fields: RADAR_INDUSTRIES.map((item) => ({
        ...item,
        count: industries.get(item.id) ?? 0,
      })).filter((item) => item.count > 0),
      platforms: [...providers]
        .map(([id, count]) => ({ id, label: radarProviderLabel(id), count }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [dataset, excluded]);
  const flag = (on: boolean) => (on ? '1' : '');
  const filterCount = [
    state.type,
    state.watching,
    state.remote,
    !roles && state.hiring,
    !roles && state.fields.length,
    !roles && state.providers.length,
  ].filter(Boolean).length;
  return (
    <section
      aria-label="Search and filter"
      className="grid gap-3 rounded-lg border border-edge bg-panel p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <ButtonGroup aria-label="Search for">
          {(['companies', 'roles'] as const).map((view) => (
            <button
              tabIndex={0}
              key={view}
              type="button"
              aria-pressed={state.view === view}
              onClick={() => set({ view })}
              className={cn('!h-10', state.view === view ? 'jobs-btn-hue' : 'jobs-btn-soft')}
            >
              {view === 'roles' ? 'Open roles' : 'Companies'}
            </button>
          ))}
        </ButtonGroup>
        <div className="ms-auto sm:hidden">
          <button
            type="button"
            tabIndex={0}
            aria-controls={filtersId}
            aria-expanded={showFilters}
            onClick={() => setShowFilters((open) => !open)}
            className="jobs-btn-soft !h-10"
          >
            <SlidersHorizontalIcon className="size-4" aria-hidden />
            Filters{filterCount ? ` (${filterCount})` : ''}
          </button>
        </div>
        <SearchField
          key={state.view}
          name="q"
          label={roles ? 'Search open roles' : 'Search companies'}
          placeholder={roles ? 'Title, skill or company' : 'Company name or website'}
          value={state.q}
          icon={SearchIcon}
          onChange={(q) => set({ q })}
          className="flex-[2_1_16rem]"
        />
        {roles ? (
          <SearchField
            name="place"
            label="City or remote"
            placeholder="City or Remote"
            value={state.place}
            icon={MapPinIcon}
            onChange={(place) => set({ place })}
            className="flex-[1_1_10rem]"
          />
        ) : null}
      </div>
      <div
        id={filtersId}
        className={cn('flex-wrap items-center gap-1.5 sm:flex', showFilters ? 'flex' : 'hidden')}
      >
        <div role="group" aria-label="Company type" className="contents">
          {types.map((type) => (
            <Toggle
              key={type.id}
              on={state.type === type.id}
              onChange={(on) => set({ type: on ? type.id : '' })}
            >
              {type.label}
              {type.count === undefined ? null : (
                <span className="font-normal tabular-nums opacity-85">
                  {type.count.toLocaleString()}
                </span>
              )}
            </Toggle>
          ))}
        </div>
        <span className="mx-1 hidden h-5 w-px bg-edge sm:block" aria-hidden />
        <Toggle on={state.watching} onChange={(on) => set({ watching: flag(on) })}>
          Watching
          <span className="font-normal tabular-nums opacity-85">
            {watching}/{RADAR_WATCHLIST_LIMIT}
          </span>
        </Toggle>
        {roles || hasCounts ? (
          <Toggle on={state.remote} onChange={(on) => set({ remote: flag(on) })}>
            {roles ? 'Remote' : 'Has remote roles'}
          </Toggle>
        ) : null}
        {!roles && hasCounts ? (
          <Toggle on={state.hiring} onChange={(on) => set({ hiring: flag(on) })}>
            New this week
          </Toggle>
        ) : null}
        {!roles && dataset ? (
          <>
            <FilterPopover
              name="Field"
              title="Filter by business field"
              options={fields}
              activeOptions={state.fields}
              valueKey="id"
              labelKey="label"
              searchable
              searchPlaceholder="Search fields…"
              renderLabel={(option) => (
                <>
                  {option.label} <span className="tabular-nums text-ink3">{option.count}</span>
                </>
              )}
              onSaveFilters={(next) => set({ field: next.join(',') })}
            />
            <FilterPopover
              name="Platform"
              title="Filter by hiring platform"
              options={platforms}
              activeOptions={state.providers}
              valueKey="id"
              labelKey="label"
              searchable
              searchPlaceholder="Search platforms…"
              renderLabel={(option) => (
                <>
                  {option.label} <span className="tabular-nums text-ink3">{option.count}</span>
                </>
              )}
              onSaveFilters={(next) => set({ provider: next.join(',') })}
            />
          </>
        ) : null}
        {!roles && hasCounts ? (
          <label
            htmlFor={sortId}
            className="flex shrink-0 items-center gap-1.5 text-[12px] text-ink3 sm:ms-auto"
          >
            Sort
            <select
              id={sortId}
              value={state.sort}
              onChange={(event) =>
                set({ sort: event.target.value === 'open' ? '' : event.target.value })
              }
              className="h-8 rounded-lg border border-edge bg-bg px-2 text-[12px] text-ink max-sm:h-11"
            >
              {SORTS.map((sort) => (
                <option key={sort.id} value={sort.id}>
                  {sort.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </section>
  );
}
