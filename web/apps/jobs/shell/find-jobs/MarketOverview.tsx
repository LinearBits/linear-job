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
  const { byType, growing, counted, open } = useMemo(() => {
    const totals = RADAR_TYPES.map((type) => ({ ...type, companies: 0, open: 0, fresh: 0 }));
    const added: { company: RadarCompany; fresh: number }[] = [];
    let all = 0;
    let boards = 0;
    for (const company of companies) {
      const stats = counts.stats.get(company.s);
      const board = stats?.source === 'board' && stats.checkedAt ? stats : undefined;
      if (board) {
        boards++;
        all += board.openRoles ?? 0;
        if (board.newRoles) added.push({ company, fresh: board.newRoles });
      }
      for (const total of totals) {
        if (!isRadarType(company, total.id)) continue;
        total.companies++;
        total.open += board?.openRoles ?? 0;
        total.fresh += board?.newRoles ?? 0;
      }
    }
    added.sort((a, b) => b.fresh - a.fresh);
    return { byType: totals, growing: added.slice(0, 6), counted: boards, open: all };
  }, [companies, counts.stats]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <header>
        <h2 className="text-base font-semibold text-ink">Who’s hiring</h2>
        <p className="mt-1 text-xs text-ink3">
          {counted
            ? `${open.toLocaleString()} open roles at the ${counted.toLocaleString()} companies counted so far. Open a company to add its numbers.`
            : counts.canCount
              ? 'Open a company to count its roles. The count is shared, so the next person sees it too.'
              : 'Sign in to see how many roles each company has open.'}
        </p>
      </header>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-ink3">
            <th scope="col" className="pb-1 font-normal">
              Type
            </th>
            <th scope="col" className="pb-1 text-right font-normal">
              Companies
            </th>
            <th scope="col" className="pb-1 text-right font-normal">
              Open roles
            </th>
            <th scope="col" className="pb-1 text-right font-normal">
              New
            </th>
          </tr>
        </thead>
        <tbody>
          {byType.map((type) => (
            <tr key={type.id} className="border-t border-edge">
              <th scope="row" className="py-1.5 text-left font-medium">
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() => onPickType(type.id)}
                  className="text-ink hover:text-accent hover:underline"
                >
                  {type.label}
                </button>
              </th>
              <td className="text-right tabular-nums text-ink2">
                {type.companies.toLocaleString()}
              </td>
              <td className="text-right tabular-nums text-ink">
                {type.open ? type.open.toLocaleString() : '–'}
              </td>
              <td className="text-right tabular-nums text-good">
                {type.fresh ? `+${type.fresh.toLocaleString()}` : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-panel2"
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
