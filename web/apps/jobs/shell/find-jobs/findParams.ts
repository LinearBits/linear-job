import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  RADAR_INDUSTRIES,
  RADAR_TYPES,
  type RadarIndustry,
  type RadarTypeFilter,
} from '@jobs/lib/radar/radarIndex';

export type FindView = 'companies' | 'roles';
export type CompanySort = 'open' | 'new' | 'name';

const KEYS = {
  view: 'view',
  q: 'q',
  place: 'place',
  type: 'type',
  field: 'field',
  provider: 'provider',
  watching: 'watchlist',
  hiring: 'hiring',
  remote: 'remote',
  sort: 'sort',
  company: 'company',
  job: 'job',
  add: 'add',
} as const;

export type FindParam = keyof typeof KEYS;

/** The filters a "Clear filters" button resets; the view and the open company stay. */
const FILTERS: readonly FindParam[] = [
  'q',
  'place',
  'type',
  'field',
  'provider',
  'watching',
  'hiring',
  'remote',
];

function parse(params: URLSearchParams) {
  const q = params.get(KEYS.q) ?? '';
  const type = RADAR_TYPES.find((option) => option.id === params.get(KEYS.type))?.id;
  const view = params.get(KEYS.view);
  const sort = params.get(KEYS.sort);
  const watching = params.get(KEYS.watching) === '1';
  const validFields = new Set<string>(RADAR_INDUSTRIES.map((item) => item.id));
  const fields = (params.get(KEYS.field) ?? '')
    .split(',')
    .filter((id): id is RadarIndustry => validFields.has(id));
  return {
    // Links written before the pages were joined ask for a role with a bare `?q=`.
    view: (view === 'roles' || (!view && q && !watching) ? 'roles' : 'companies') as FindView,
    q,
    place: params.get(KEYS.place) ?? '',
    type: type as RadarTypeFilter | undefined,
    fields,
    providers: (params.get(KEYS.provider) ?? '').split(',').filter(Boolean),
    watching,
    hiring: params.get(KEYS.hiring) === '1',
    remote: params.get(KEYS.remote) === '1',
    sort: (sort === 'new' || sort === 'name' ? sort : 'open') as CompanySort,
    company: params.get(KEYS.company) ?? '',
    job: params.get(KEYS.job) ?? '',
    /** The add-a-job form is open; a link that carries a posting URL opens it too. */
    adding: params.get(KEYS.add) === '1' || params.has('url'),
    postingUrl: params.get('url') ?? '',
  };
}

export type FindState = ReturnType<typeof parse>;

export type SetFindParams = (
  changes: Partial<Record<FindParam, string>>,
  options?: { push?: boolean },
) => void;

export function useFindParams() {
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parse(params), [params]);
  const set = useCallback<SetFindParams>(
    (changes, options) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set(KEYS.view, changes.view ?? parse(prev).view);
          for (const [name, value] of Object.entries(changes) as [FindParam, string][]) {
            if (value) next.set(KEYS[name], value);
            else next.delete(KEYS[name]);
          }
          if (changes.add === '') next.delete('url');
          return next;
        },
        { replace: !options?.push },
      );
    },
    [setParams],
  );
  const clear = useCallback(
    () => set(Object.fromEntries(FILTERS.map((name) => [name, '']))),
    [set],
  );
  return { state, set, clear };
}
