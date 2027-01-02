import { CopyIcon, XIcon } from 'lucide-react';
import { formatMoney } from '@jobs/lib/format';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { MAX_OFFERS, MIN_OFFERS, type OfferDraft } from './offerDraft';
import { SALARY_CURRENCIES } from './salaryCurrencies';

export const OFFER_CELL_INPUT_CLASS =
  'h-7 w-full min-w-[6.5rem] rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink placeholder:text-ink3 focus:border-[color-mix(in_srgb,var(--text)_30%,var(--border))] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

export function OfferColumnHeader({
  offer,
  index,
  name,
  currency,
  totalColumns,
  onNameChange,
  onCurrencyChange,
  onClone,
  onRemove,
}: {
  offer: OfferDraft;
  index: number;
  name: string;
  currency: string;
  totalColumns: number;
  onNameChange: (value: string) => void;
  onCurrencyChange: (value: string) => void;
  onClone: () => void;
  onRemove: () => void;
}) {
  return (
    <th scope="col" className="px-1 pb-1.5 text-left font-normal">
      <span className="flex items-center gap-1">
        <input
          aria-label={`Offer ${index + 1} name`}
          value={offer.name}
          maxLength={60}
          placeholder={`Offer ${index + 1}`}
          onChange={(event) => onNameChange(event.target.value)}
          className={cn(OFFER_CELL_INPUT_CLASS, 'font-semibold')}
        />
        <select
          aria-label={`${name} currency`}
          value={currency}
          onChange={(event) => onCurrencyChange(event.target.value)}
          className="h-7 shrink-0 rounded-md border border-edge bg-panel px-1 text-[length:var(--fs-xs,0.75rem)] font-medium text-ink2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
        >
          {Array.from(new Set([...SALARY_CURRENCIES, currency])).map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
        {totalColumns < MAX_OFFERS ? (
          <button
            tabIndex={0}
            type="button"
            aria-label={`Duplicate ${name}`}
            title="Duplicate offer"
            onClick={onClone}
            className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <CopyIcon className="size-3" aria-hidden />
          </button>
        ) : null}
        {totalColumns > MIN_OFFERS || offer.serverId ? (
          <button
            tabIndex={0}
            type="button"
            aria-label={`Remove ${name}`}
            onClick={onRemove}
            className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
          >
            <XIcon className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </span>
    </th>
  );
}

export function TotalRow({
  label,
  hint,
  values,
  currencies,
}: {
  label: string;
  hint: string;
  values: number[];
  currencies: string[];
}) {
  const activeCurrencies = new Set(currencies.filter((_, index) => values[index]! > 0));
  const mixedUnits = activeCurrencies.size > 1;
  const best = Math.max(...values);
  const ranked = !mixedUnits && values.filter((value) => value > 0).length >= 2;
  return (
    <tr className="border-t border-[var(--jobs-hairline)]">
      <th scope="row" className="py-2 pr-3 text-left align-top font-semibold text-ink">
        {label}
        <span className="block text-[length:var(--fs-xs,0.75rem)] font-normal text-ink3">
          {mixedUnits ? `${hint} (mixed currencies — not ranked)` : hint}
        </span>
      </th>
      {values.map((value, index) => {
        const unit = currencies[index] ?? 'USD';
        const highest = ranked && value === best;
        return (
          <td key={index} className="px-1 py-2 align-top">
            <div className="px-2">
              <span className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    'text-[length:var(--fs-sm,0.8125rem)] tabular-nums',
                    highest ? 'font-semibold text-ink' : 'font-medium text-ink2',
                  )}
                >
                  {value > 0
                    ? formatMoney(value, unit, { compact: false, maxFractionDigits: 0 })
                    : '—'}
                </span>
                {highest ? (
                  <span className="jobs-tag">
                    <span className="jobs-dot jobs-dot--good" aria-hidden />
                    Highest
                  </span>
                ) : null}
              </span>
              {ranked && !highest && value > 0 ? (
                <span className="block text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
                  {formatMoney(best - value, unit, { compact: false, maxFractionDigits: 0 })} less
                </span>
              ) : null}
            </div>
          </td>
        );
      })}
    </tr>
  );
}

export function OfferConflictBanner({
  offers,
  onKeepMine,
  onUseServer,
}: {
  offers: readonly OfferDraft[];
  onKeepMine: (offerId: string) => void;
  onUseServer: (offerId: string) => void;
}) {
  const conflicted = offers.filter((offer) => Boolean(offer.conflict));
  if (conflicted.length === 0) return null;
  return (
    <div
      role="status"
      className="mb-2 flex flex-col gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[length:var(--fs-xs,0.75rem)] text-ink"
    >
      {conflicted.map((offer, index) => {
        const conflict = offer.conflict!;
        const name = offer.name.trim() || conflict.companyName || `Offer ${index + 1}`;
        const serverPay = formatMoney(conflict.baseSalary, conflict.currency || 'USD', {
          compact: false,
          maxFractionDigits: 0,
        });
        return (
          <div key={offer.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {name} changed on your account ({serverPay} base). Your unsaved local edits are
              preserved.
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Button variant="quiet" size="xs" onClick={() => onUseServer(offer.id)}>
                Use saved copy ({name})
              </Button>
              <Button variant="ghost" size="xs" onClick={() => onKeepMine(offer.id)}>
                Keep my edits ({name})
              </Button>
            </span>
          </div>
        );
      })}
    </div>
  );
}
