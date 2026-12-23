import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRightIcon, Columns3Icon, StarIcon, XIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { jobSearchPath } from '@jobs/shell/market/marketPaths';
import { trackMarket } from '@jobs/shell/market/marketAnalytics';
import { CompanyLogo, formatCount, formatShare } from '@jobs/shell/market/marketUi';
import { roleLabel, type RoleCategory } from '@jobs/shell/jobs/data/roleTaxonomy';
import type { DirectoryCompany } from './companyDirectoryApi';

/** Most companies the compare tray holds. */
export const COMPARE_LIMIT = 3;

export function companyKey(company: DirectoryCompany): string {
  return company.slug || company.id;
}

function focusNeighbor(button: HTMLButtonElement) {
  const removes = button
    .closest('ul,tr')
    ?.querySelectorAll<HTMLButtonElement>('[data-remove-company]');
  if (!removes) return;
  const index = Array.from(removes).indexOf(button);
  (removes[index + 1] ?? removes[index - 1])?.focus();
}

const ICON_BTN =
  'grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]';

/**
 * The slim tray that collects companies to compare. It sticks near the bottom
 * of the view (above the feedback button) and survives search, role and page
 * changes; one line on phones (the chips scroll inside it).
 */
export function CompareTray({
  companies,
  onRemove,
  onClear,
  onOpen,
}: {
  companies: readonly DirectoryCompany[];
  onRemove: (key: string) => void;
  onClear: () => void;
  onOpen: () => void;
}) {
  if (companies.length === 0) return null;
  const ready = companies.length >= 2;
  return (
    <section
      aria-label="Companies to compare"
      className="sticky bottom-16 z-20 flex min-w-0 items-center gap-1.5 rounded-lg border border-edge bg-panel p-2 shadow-sm"
    >
      <span className="hidden shrink-0 items-center gap-1 pl-1 text-[length:var(--fs-xs)] font-medium text-ink2 sm:inline-flex">
        <Columns3Icon className="size-3.5" aria-hidden />
        Compare
      </span>
      <ul className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {companies.map((company) => (
          <li
            key={companyKey(company)}
            className="flex min-w-0 shrink-0 items-center gap-1 rounded-md bg-[var(--jobs-muted-fill)] py-0.5 pl-0.5 pr-0.5 text-[length:var(--fs-xs)]"
          >
            <CompanyLogo
              name={company.name}
              slug={company.slug}
              logoUrl={company.logoUrl}
              size="xs"
            />
            <span
              className="max-w-[4.5rem] truncate font-medium text-ink sm:max-w-[8rem]"
              title={company.name}
            >
              {company.name}
            </span>
            <button
              tabIndex={0}
              type="button"
              data-remove-company
              onClick={(event) => {
                focusNeighbor(event.currentTarget);
                onRemove(companyKey(company));
              }}
              aria-label={`Remove ${company.name} from compare`}
              className={ICON_BTN}
            >
              <XIcon className="size-3" aria-hidden />
            </button>
          </li>
        ))}
        {companies.length < COMPARE_LIMIT ? (
          <li className="hidden shrink-0 text-[length:var(--fs-xs)] text-ink3 md:block">
            Add up to {COMPARE_LIMIT}
          </li>
        ) : null}
      </ul>
      <button
        tabIndex={0}
        type="button"
        onClick={onClear}
        className="h-8 shrink-0 rounded-lg px-2 text-[length:var(--fs-xs)] font-medium text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
      >
        Clear
      </button>
      <button
        tabIndex={!ready ? -1 : 0}
        type="button"
        onClick={onOpen}
        disabled={!ready}
        title={ready ? undefined : 'Add another company to compare'}
        aria-haspopup="dialog"
        className="jobs-btn-hue shrink-0 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Columns3Icon className="size-3.5" aria-hidden />
        Compare {companies.length}
      </button>
    </section>
  );
}

/** The index of the single highest value, or -1 when it is tied or zero. */
function leaderOf(values: readonly number[]): number {
  if (values.length < 2) return -1;
  const max = Math.max(...values);
  if (max <= 0 || values.filter((value) => value === max).length > 1) return -1;
  return values.indexOf(max);
}

function NumberCell({ value, lead }: { value: string; lead: boolean }) {
  return (
    <td className="px-2 py-2 align-top">
      <span
        className={cn(
          'tabular-nums',
          lead ? 'rounded bg-good/10 px-1 py-0.5 font-semibold text-good' : 'text-ink2',
        )}
      >
        {value}
      </span>
      {lead ? <span className="sr-only"> (highest)</span> : null}
    </td>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr className="border-t border-[var(--jobs-hairline)]">
      <th
        scope="row"
        className="sticky left-0 z-10 border-r border-[var(--jobs-hairline)] bg-panel px-3 py-2.5 text-left align-top text-[length:var(--fs-xs)] font-medium text-ink2"
      >
        {label}
      </th>
      {children}
    </tr>
  );
}

/**
 * Two or three companies side by side, from the directory rows already on
 * screen: open roles, this week's new ones, the remote share, what each hires
 * for, whether it's starred, and links to its roles in Find jobs.
 */
export function CompareCompaniesSheet({
  companies,
  role,
  starred,
  onToggleStar,
  onRemove,
  onClose,
}: {
  companies: readonly DirectoryCompany[];
  role: RoleCategory | null;
  starred: ReadonlySet<string>;
  onToggleStar: (key: string) => void;
  onRemove: (key: string) => void;
  onClose: () => void;
}) {
  const openLead = leaderOf(companies.map((company) => company.openRoles));
  const newLead = leaderOf(companies.map((company) => company.newRoles7d));
  const remoteLead = leaderOf(companies.map((company) => company.remoteShare));
  const leaderNotes = [
    openLead >= 0 ? `Most open: ${companies[openLead]!.name}` : null,
    newLead >= 0 ? `Most new this week: ${companies[newLead]!.name}` : null,
    remoteLead >= 0 ? `Most remote: ${companies[remoteLead]!.name}` : null,
  ].filter(Boolean);
  return (
    <SideSheet
      title="Compare companies"
      size="lg"
      subtitle={
        role ? `Open ${roleLabel(role)} roles, side by side` : 'Open tech roles, side by side'
      }
      icon={Columns3Icon}
      hue="sky"
      onClose={onClose}
    >
      <div className="p-3 sm:p-4">
        {leaderNotes.length > 0 ? (
          <p
            data-testid="company-compare-leader"
            className="mb-3 text-[length:var(--fs-xs)] text-ink3 [overflow-wrap:anywhere]"
          >
            {leaderNotes.join(' · ')}
          </p>
        ) : null}
        <div
          role="region"
          aria-label="Scrollable company comparison"
          tabIndex={0}
          className="overflow-x-auto rounded-lg border border-[var(--jobs-hairline)] focus-visible:outline-accent"
        >
          <table
            aria-label="Company comparison"
            className={cn(
              'w-full table-fixed border-collapse text-[length:var(--fs-xs)]',
              companies.length === 2 ? 'min-w-[23rem]' : 'min-w-[32rem]',
            )}
          >
            <thead className="bg-[var(--jobs-muted-fill)]">
              <tr>
                <td className="sticky left-0 z-10 w-28 border-r border-[var(--jobs-hairline)] bg-panel" />
                {companies.map((company) => (
                  <th
                    key={companyKey(company)}
                    scope="col"
                    className="px-2 py-2 text-left align-top"
                  >
                    <span className="flex min-w-0 flex-col items-start gap-1">
                      <span className="flex w-full items-start justify-between gap-1">
                        <CompanyLogo
                          name={company.name}
                          slug={company.slug}
                          logoUrl={company.logoUrl}
                          size="sm"
                        />
                        <button
                          tabIndex={0}
                          type="button"
                          data-remove-company
                          onClick={(event) => {
                            focusNeighbor(event.currentTarget);
                            onRemove(companyKey(company));
                          }}
                          aria-label={`Remove ${company.name} from compare`}
                          className={ICON_BTN}
                        >
                          <XIcon className="size-3.5" aria-hidden />
                        </button>
                      </span>
                      <span className="max-w-full text-sm font-semibold tracking-[-0.01em] [overflow-wrap:anywhere] text-ink">
                        {company.name}
                      </span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <Row label="Open roles">
                {companies.map((company, index) => (
                  <NumberCell
                    key={companyKey(company)}
                    value={formatCount(company.openRoles)}
                    lead={index === openLead}
                  />
                ))}
              </Row>
              <Row label="New this week">
                {companies.map((company, index) => (
                  <NumberCell
                    key={companyKey(company)}
                    value={company.newRoles7d > 0 ? `+${formatCount(company.newRoles7d)}` : '0'}
                    lead={index === newLead}
                  />
                ))}
              </Row>
              <Row label="Remote">
                {companies.map((company, index) => (
                  <NumberCell
                    key={companyKey(company)}
                    value={formatShare(company.remoteShare)}
                    lead={index === remoteLead}
                  />
                ))}
              </Row>
              <Row label="Hires most for">
                {companies.map((company) => (
                  <td key={companyKey(company)} className="px-2 py-2 align-top">
                    {company.topRoles.length > 0 ? (
                      <ul className="flex flex-wrap gap-1">
                        {company.topRoles.slice(0, 3).map((topRole) => (
                          <li
                            key={topRole}
                            className="jobs-tag h-auto min-h-5 max-w-full whitespace-normal py-0.5 leading-tight [overflow-wrap:anywhere]"
                          >
                            <span>{roleLabel(topRole)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-ink3">—</span>
                    )}
                  </td>
                ))}
              </Row>
              <Row label="Starred">
                {companies.map((company) => {
                  const key = companyKey(company);
                  const pinned = starred.has(key);
                  return (
                    <td key={key} className="px-2 py-2 align-top">
                      <button
                        tabIndex={0}
                        type="button"
                        onClick={() => onToggleStar(key)}
                        aria-pressed={pinned}
                        aria-label={`Star ${company.name}`}
                        className={cn(
                          '-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 font-medium transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]',
                          pinned ? 'text-ink' : 'text-ink3 hover:text-ink',
                        )}
                      >
                        <StarIcon
                          className={cn('size-3.5', pinned && 'fill-current')}
                          aria-hidden
                        />
                        <span aria-hidden>{pinned ? 'Starred' : 'Star'}</span>
                      </button>
                    </td>
                  );
                })}
              </Row>
              <Row label="Roles">
                {companies.map((company) => {
                  const target = company.slug || company.name;
                  return (
                    <td key={companyKey(company)} className="px-2 py-2 align-top">
                      <span className="flex flex-col items-start gap-1">
                        <Link
                          to={jobSearchPath({ company: target, role })}
                          onClick={() => trackMarket('company_roles')}
                          aria-label={`See ${company.name} roles in Find jobs`}
                          className="jobs-card__link"
                        >
                          All
                          <ArrowUpRightIcon className="size-3.5" aria-hidden />
                        </Link>
                        {company.remoteShare > 0 ? (
                          <Link
                            to={jobSearchPath({ company: target, role, remote: 'true' })}
                            onClick={() => trackMarket('company_roles')}
                            aria-label={`See ${company.name} remote roles in Find jobs`}
                            className="jobs-card__link"
                          >
                            Remote
                            <ArrowUpRightIcon className="size-3.5" aria-hidden />
                          </Link>
                        ) : null}
                      </span>
                    </td>
                  );
                })}
              </Row>
            </tbody>
          </table>
        </div>
      </div>
    </SideSheet>
  );
}
