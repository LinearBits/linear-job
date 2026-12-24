import { useMemo } from 'react';
import { useAccountQuery } from '@/platform/api/query/accountQuery';
import type { RadarCompany } from '@jobs/lib/radar/radarIndex';
import { openingSearch, type Opening, type OpeningSearch } from './openings';
import { RoleRow } from './RoleRow';

const PAGE = 60;

/** One page of titles; the last page on screen offers the next. */
function RolesPage({
  search,
  offset,
  last,
  names,
  excluded,
  empty,
  onMore,
  onOpenCompany,
  onSave,
}: {
  search: OpeningSearch;
  offset: number;
  last: boolean;
  names: ReadonlyMap<string, RadarCompany>;
  excluded: ReadonlySet<string>;
  empty: string;
  onMore: () => void;
  onOpenCompany: (company: RadarCompany) => void;
  onSave: (role: Opening, company: string) => void;
}) {
  const query = useAccountQuery(openingSearch(search, offset));
  if (query.isError) {
    return (
      <p role="alert" className="p-4 text-sm text-bad">
        Couldn’t load roles.{' '}
        <button
          tabIndex={0}
          type="button"
          className="underline"
          onClick={() => void query.refetch()}
        >
          Try again
        </button>
      </p>
    );
  }
  if (!query.data) {
    return (
      <p role="status" className="p-4 text-sm text-ink3">
        Searching…
      </p>
    );
  }
  // The server leaves these out; a page read before the list changed has them.
  const roles = query.data.roles.filter((role) => !excluded.has(role.companySlug));
  if (!roles.length && !query.data.more) {
    return offset ? null : (
      <p role="status" className="p-6 text-center text-sm text-ink2">
        {empty}
      </p>
    );
  }
  return (
    <>
      <ul aria-label="Open roles" className="divide-y divide-edge">
        {roles.map((role) => {
          const company = names.get(role.companySlug);
          return (
            <RoleRow
              key={`${role.companySlug} ${role.url}`}
              role={role}
              company={company?.n ?? role.companySlug}
              onOpenCompany={company ? () => onOpenCompany(company) : undefined}
              onSave={() => onSave(role, company?.n ?? '')}
            />
          );
        })}
      </ul>
      {last && query.data.more ? (
        <div className="border-t border-edge p-3 text-center">
          <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={onMore}>
            Show more roles
          </button>
        </div>
      ) : null}
    </>
  );
}

export function RolesList({
  search,
  pages,
  companies,
  ...rest
}: {
  search: OpeningSearch;
  pages: number;
  companies: readonly RadarCompany[];
  excluded: ReadonlySet<string>;
  empty: string;
  onMore: () => void;
  onOpenCompany: (company: RadarCompany) => void;
  onSave: (role: Opening, company: string) => void;
}) {
  const names = useMemo(() => new Map(companies.map((c) => [c.s, c])), [companies]);
  return Array.from({ length: pages }, (_, page) => (
    <RolesPage
      key={page}
      search={search}
      offset={page * PAGE}
      last={page === pages - 1}
      names={names}
      {...rest}
    />
  ));
}
