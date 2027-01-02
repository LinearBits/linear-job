import { useMemo } from 'react';
import {
  isRadarType,
  RADAR_TYPES,
  type RadarCompany,
  type RadarTypeFilter,
} from '@jobs/lib/radar/radarIndex';
import type { OpeningCounts } from './openings';

/** What the counted boards add up to, before a company is picked. */
export function MarketOverview({
  companies,
  counts,
  onPickType,
  onOpen,
}: {
  companies: readonly RadarCompany[];
  counts: OpeningCounts;
  onPickType: (type: RadarTypeFilter) => void;
  onOpen: (company: RadarCompany) => void;
}) {
  const { bySlug, baseTypeCounts } = useMemo(() => {
    const map = new Map<string, RadarCompany>();
    const countsByType = RADAR_TYPES.map((type) => ({ ...type, companies: 0 }));
    for (const company of companies) {
      map.set(company.s, company);
      for (const total of countsByType) {
        if (isRadarType(company, total.id)) total.companies++;
      }
    }
    return { bySlug: map, baseTypeCounts: countsByType };
  }, [companies]);

  const { byType, growing, counted, open } = useMemo(() => {
    const totals = baseTypeCounts.map((type) => ({ ...type, open: 0, fresh: 0 }));
    const added: { company: RadarCompany; fresh: number }[] = [];
    let all = 0;
    let boards = 0;
    for (const [slug, stats] of counts.stats) {
      if (stats.source !== 'board' || !stats.checkedAt) continue;
      const company = bySlug.get(slug);
      if (!company) continue;
      boards++;
      all += stats.openRoles ?? 0;
      if (stats.newRoles) added.push({ company, fresh: stats.newRoles });
      for (const total of totals) {
        if (!isRadarType(company, total.id)) continue;
        total.open += stats.openRoles ?? 0;
        total.fresh += stats.newRoles ?? 0;
      }
    }
    added.sort((a, b) => b.fresh - a.fresh);
    return { byType: totals, growing: added.slice(0, 6), counted: boards, open: all };
  }, [baseTypeCounts, bySlug, counts.stats]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <header>
        <h2 className="text-base font-semibold text-ink">Who’s hiring</h2>
        <p className="mt-1 text-[13px] text-ink3">
          {counted
            ? `${open.toLocaleString()} open roles across ${counted.toLocaleString()} ${counted === 1 ? 'company' : 'companies'} with recent counts.`
            : counts.canCount
              ? 'Open a company to check its current openings.'
              : 'Sign in to see how many roles each company has open.'}
        </p>
      </header>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[20rem] text-[12px]">
          <thead>
            <tr className="text-start text-ink3">
              <th scope="col" className="pb-1 text-start font-normal">
                Type
              </th>
              <th scope="col" className="pb-1 text-end font-normal">
                Companies
              </th>
              <th scope="col" className="pb-1 text-end font-normal">
                Open roles
              </th>
              <th scope="col" className="pb-1 text-end font-normal">
                New
              </th>
            </tr>
          </thead>
          <tbody>
            {byType.map((type) => (
              <tr key={type.id} className="border-t border-edge">
                <th scope="row" className="py-1.5 text-start font-medium">
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => onPickType(type.id)}
                    className="text-ink hover:text-accent hover:underline"
                  >
                    {type.label}
                  </button>
                </th>
                <td className="text-end tabular-nums text-ink2">
                  {type.companies.toLocaleString()}
                </td>
                <td className="text-end tabular-nums text-ink">
                  {type.open ? type.open.toLocaleString() : '–'}
                </td>
                <td className="text-end tabular-nums text-good">
                  {type.fresh ? `+${type.fresh.toLocaleString()}` : '–'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {growing.length ? (
        <section aria-label="Adding the most roles this week" className="grid gap-1.5">
          <h3 className="text-xs font-medium text-ink2">Adding the most roles this week</h3>
          <ul className="grid gap-0.5">
            {growing.map(({ company, fresh }) => (
              <li key={company.s}>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onOpen(company)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-start text-xs hover:bg-panel2"
                >
                  <span className="truncate font-medium text-ink">{company.n}</span>
                  <span className="shrink-0 tabular-nums text-good">+{fresh.toLocaleString()}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
