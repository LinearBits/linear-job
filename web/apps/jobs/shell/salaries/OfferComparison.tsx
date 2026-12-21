import { useEffect, useState } from 'react';
import {
  CloudUpload,
  Copy,
  Handshake,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { cn } from '@/lib/utils/cn';
import { randomId } from '@linearbits/shared/randomId';
import { formatMoney } from '@jobs/lib/format';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  createJobOffer,
  deleteJobOffer,
  listJobOffers,
  updateJobOffer,
  type JobOfferRecord,
} from '@jobs/shell/jobs/data/featuresApi';
import { estimateBandPercentile, listStaticCompBands } from '@jobs/lib/radar/staticCompBenchmarks';
import { MarketCard } from '@jobs/shell/market/marketUi';
import { NegotiationPlanContent } from '@jobs/shell/pipeline/applications/ApplicationOfferCard';
import {
  jobsAccountScopeWritable,
  OFFER_COMPARE_KEY as STORAGE_KEY,
  scopedJobsKey,
} from '@jobs/store/jobsAccountScope';
import { MAX_BONUS_PCT, parseAmount } from './offerAmount';

const MIN_OFFERS = 2;
const MAX_OFFERS = 3;

const FIELDS = [
  { key: 'base', label: 'Base salary', percent: false },
  { key: 'bonusPct', label: 'Target bonus', percent: true },
  { key: 'equity', label: 'Equity per year', percent: false },
  { key: 'signOn', label: 'Sign-on bonus', percent: false },
  { key: 'benefits', label: 'Benefits value', percent: false },
] as const;

type FieldKey = (typeof FIELDS)[number]['key'];

export type OfferDraft = {
  id: string;
  name: string;
  /** The account's copy of this offer, once saved: Save updates it instead of adding another. */
  serverId?: string;
  /** The currency it was saved in; unset (new, or edited since) follows the page's. */
  currency?: string;
} & Record<FieldKey, string>;

export interface OfferTotals {
  bonus: number;
  /** Base, target bonus, yearly equity and benefits: every year's pay. */
  annualized: number;
  /** The annualized total plus the one-time sign-on bonus. */
  firstYear: number;
}

function blankOffer(): OfferDraft {
  return {
    id: randomId(),
    name: '',
    base: '',
    bonusPct: '',
    equity: '',
    signOn: '',
    benefits: '',
  };
}

function blankOffers(): OfferDraft[] {
  return Array.from({ length: MIN_OFFERS }, blankOffer);
}

export function offerTotals(offer: OfferDraft): OfferTotals {
  const base = parseAmount(offer.base);
  const bonus = (base * Math.min(parseAmount(offer.bonusPct), MAX_BONUS_PCT)) / 100;
  const annualized = base + bonus + parseAmount(offer.equity) + parseAmount(offer.benefits);
  return { bonus, annualized, firstYear: annualized + parseAmount(offer.signOn) };
}

function readOffers(): OfferDraft[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(scopedJobsKey(STORAGE_KEY)) ?? 'null',
    );
    if (!Array.isArray(parsed)) return blankOffers();
    const offers = parsed.slice(0, MAX_OFFERS).map((raw: Partial<OfferDraft>) => {
      const offer = blankOffer();
      for (const key of ['name', ...FIELDS.map((field) => field.key)] as const) {
        const value = raw?.[key];
        if (typeof value === 'string') offer[key] = value.slice(0, 60);
      }
      if (typeof raw?.serverId === 'string' && raw.serverId) offer.serverId = raw.serverId;
      if (typeof raw?.currency === 'string' && raw.currency) offer.currency = raw.currency;
      return offer;
    });
    while (offers.length < MIN_OFFERS) offers.push(blankOffer());
    return offers;
  } catch {
    return blankOffers();
  }
}

function isBlank(offers: readonly OfferDraft[]): boolean {
  return offers.every((offer) =>
    ['name', ...FIELDS.map((field) => field.key)].every(
      (key) => !offer[key as 'name' | FieldKey].trim(),
    ),
  );
}

function writeOffers(offers: OfferDraft[]) {
  if (!jobsAccountScopeWritable()) return;
  const key = scopedJobsKey(STORAGE_KEY);
  try {
    if (isBlank(offers)) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(offers));
  } catch {
    // Private browsing or a full quota: the comparison still works for this visit.
  }
}

const EQUITY_VEST_YEARS = 4;

function amountText(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? String(value) : '';
}

function draftFromRecord(record: JobOfferRecord): OfferDraft {
  const vestYears = record.equityVestYears > 0 ? record.equityVestYears : EQUITY_VEST_YEARS;
  const yearlyEquity =
    record.annualEquity > 0 ? record.annualEquity : (record.equityTotal ?? 0) / vestYears;
  return {
    id: randomId(),
    serverId: record.id,
    ...(record.currency ? { currency: record.currency } : {}),
    name: (record.companyName ?? '').trim().slice(0, 60),
    base: amountText(record.baseSalary),
    bonusPct: amountText(record.annualBonusPct),
    equity: amountText(Math.round(yearlyEquity)),
    signOn: amountText(record.signOnBonus),
    benefits: amountText(record.benefitsAnnual),
  };
}

function isBlankOffer(offer: OfferDraft): boolean {
  return !offer.serverId && isBlank([offer]);
}

/**
 * Folds the account's saved offers (in this currency) into the comparison.
 * Offers already on screen keep their typed figures; an unlinked offer whose
 * name matches a saved one adopts its id, so the next save updates rather than
 * duplicates. New saved offers fill empty columns first, up to the maximum.
 */
export function mergeServerOffers(
  local: readonly OfferDraft[],
  records: readonly JobOfferRecord[],
  currency: string,
): OfferDraft[] {
  const wanted = currency.trim().toUpperCase();
  const pending = records.filter(
    (record) =>
      record.id &&
      (record.currency ?? '').trim().toUpperCase() === wanted &&
      !local.some((offer) => offer.serverId === record.id),
  );
  const merged = local.map((offer) => {
    if (offer.serverId || !offer.name.trim()) return offer;
    const key = offer.name.trim().toLowerCase();
    const index = pending.findIndex(
      (record) => (record.companyName ?? '').trim().toLowerCase() === key,
    );
    if (index < 0) return offer;
    const [match] = pending.splice(index, 1);
    return { ...offer, serverId: match!.id };
  });
  for (const record of pending) {
    const slot = merged.findIndex(isBlankOffer);
    if (slot >= 0) merged[slot] = draftFromRecord(record);
    else if (merged.length < MAX_OFFERS) merged.push(draftFromRecord(record));
    else break;
  }
  return merged;
}

function offerPayload(offer: OfferDraft, index: number, currency: string) {
  return {
    companyName: offer.name.trim() || `Offer ${index + 1}`,
    currency: offer.currency || currency,
    baseSalary: Math.round(parseAmount(offer.base)),
    annualBonusPct: Math.min(parseAmount(offer.bonusPct), MAX_BONUS_PCT),
    equityTotal: Math.round(parseAmount(offer.equity) * EQUITY_VEST_YEARS),
    equityVestYears: EQUITY_VEST_YEARS,
    signOnBonus: Math.round(parseAmount(offer.signOn)),
    benefitsAnnual: Math.round(parseAmount(offer.benefits)),
  };
}

/** "1st", "2nd", "3rd", "11th", "22nd" … for a market percentile. */
function ordinal(value: number): string {
  const n = Math.round(value);
  const lastTwo = n % 100;
  const suffix =
    lastTwo >= 11 && lastTwo <= 13
      ? 'th'
      : n % 10 === 1
        ? 'st'
        : n % 10 === 2
          ? 'nd'
          : n % 10 === 3
            ? 'rd'
            : 'th';
  return `${n}${suffix}`;
}

const cellInput =
  'h-7 w-full min-w-[6.5rem] rounded-md border border-edge bg-panel px-2 text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink placeholder:text-ink3 focus:border-[color-mix(in_srgb,var(--text)_30%,var(--border))] focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]';

function TotalRow({
  label,
  hint,
  values,
  currency,
}: {
  label: string;
  hint: string;
  values: number[];
  currency: string;
}) {
  const best = Math.max(...values);
  const ranked = values.filter((value) => value > 0).length >= 2;
  return (
    <tr className="border-t border-[var(--jobs-hairline)]">
      <th scope="row" className="py-2 pr-3 text-left align-top font-semibold text-ink">
        {label}
        <span className="block text-[length:var(--fs-xs,0.75rem)] font-normal text-ink3">
          {hint}
        </span>
      </th>
      {values.map((value, index) => {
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
                    ? formatMoney(value, currency, { compact: false, maxFractionDigits: 0 })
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
                  {formatMoney(best - value, currency, { compact: false, maxFractionDigits: 0 })}{' '}
                  less
                </span>
              ) : null}
            </div>
          </td>
        );
      })}
    </tr>
  );
}

/**
 * Two or three offers side by side: base, target bonus, yearly equity,
 * sign-on and benefits roll up to first-year and annualized totals. Figures
 * stay on this device; signed in, Sync also saves them to the account.
 */
export function OfferComparison({
  currency,
  bare = false,
}: {
  currency: string;
  /** Inside a sheet that already names it: a plain region with its own toolbar, no card. */
  bare?: boolean;
}) {
  const [offers, setOffers] = useState<OfferDraft[]>(readOffers);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [bench, setBench] = useState<{
    offeredPercentile: number;
    p50: number;
    currency: string;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  // What Clear wiped, so one click can bring it back.
  const [cleared, setCleared] = useState<OfferDraft[] | null>(null);
  const [negotiationOpen, setNegotiationOpen] = useState(false);
  const signedIn = useSignedIn();

  useEffect(() => {
    writeOffers(offers);
  }, [offers]);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void listJobOffers()
      .then((records) => {
        // A failed read (null) leaves this device's copy as it is.
        if (!cancelled && records && records.length > 0) {
          setOffers((current) => mergeServerOffers(current, records, currency));
        }
      })
      .catch(() => {
        // The comparison still works from this device's copy.
      });
    return () => {
      cancelled = true;
    };
  }, [signedIn, currency]);

  const totals = offers.map(offerTotals);
  const names = offers.map((offer, index) => offer.name.trim() || `Offer ${index + 1}`);
  const topAnnual = Math.max(...totals.map((t) => t.annualized), 0);

  const handleSaveCloud = async () => {
    if (syncing) return;
    setSyncMsg(null);
    const valid = offers.filter((o) => o.name.trim() || parseAmount(o.base) > 0);
    if (valid.length === 0) {
      setSyncMsg('Enter at least one offer with a company name or base salary.');
      return;
    }
    setSyncing(true);
    try {
      await syncOffers(valid);
    } catch {
      setSyncMsg('Couldn’t reach your account. Your offers are still saved on this device.');
    } finally {
      setSyncing(false);
    }
  };
  const syncOffers = async (valid: OfferDraft[]) => {
    let saved = 0;
    let failed = 0;
    let lastError = '';
    if (signedIn) {
      for (const offer of valid) {
        const payload = offerPayload(offer, offers.indexOf(offer), currency);
        let res = offer.serverId ? await updateJobOffer(offer.serverId, payload) : null;
        // Deleted from the account elsewhere: save it again as a new offer.
        if (!res || (!res.ok && res.status === 404)) {
          res = await createJobOffer({ ...payload, roleTitle: payload.companyName });
        }
        if (res.ok) {
          saved++;
          const serverId = res.data?.offer?.id;
          if (serverId && (serverId !== offer.serverId || offer.currency !== payload.currency)) {
            const linked = { serverId, currency: payload.currency };
            setOffers((current) =>
              current.map((item) => (item.id === offer.id ? { ...item, ...linked } : item)),
            );
          }
        } else {
          failed++;
          lastError = res.error;
        }
      }
    }
    if (topAnnual > 0) {
      const band = listStaticCompBands('us_tier1').find(
        (row) => row.role === 'backend' && row.level === 'senior' && row.currency === currency,
      );
      setBench(
        band
          ? {
              offeredPercentile: estimateBandPercentile(topAnnual, band),
              p50: band.p50,
              currency: band.currency,
            }
          : null,
      );
    }
    if (!signedIn) {
      setSyncMsg('Sign in to save offers to your account. They stay on this device for now.');
    } else if (failed > 0) {
      setSyncMsg(
        `${saved > 0 ? `Saved ${saved} offer${saved === 1 ? '' : 's'}; ` : ''}${failed} couldn’t be saved${lastError ? ` (${lastError})` : ''}. They’re still on this device.`,
      );
    } else {
      setSyncMsg(`Saved ${saved} offer${saved === 1 ? '' : 's'} to your account.`);
    }
  };
  const removeOffer = (offer: OfferDraft) => {
    const index = offers.findIndex((item) => item.id === offer.id);
    setOffers((current) => {
      const next = current.filter((item) => item.id !== offer.id);
      return next.length < MIN_OFFERS ? [...next, blankOffer()] : next;
    });
    if (!signedIn || !offer.serverId) return;
    void deleteJobOffer(offer.serverId)
      .then((res) => {
        if (res.ok || res.status === 404) return;
        throw new Error(res.error);
      })
      .catch(() => {
        setOffers((current) =>
          current.length >= MAX_OFFERS
            ? current
            : [...current.slice(0, index), offer, ...current.slice(index)],
        );
        setSyncMsg(
          `Couldn’t remove ${offer.name.trim() || 'this offer'} from your account. Try again.`,
        );
      });
  };
  const edit = (id: string, key: keyof OfferDraft, value: string) => {
    setCleared(null);
    setOffers((current) =>
      current.map((offer) => {
        if (offer.id !== id) return offer;
        // Edited figures are in the page's currency; untouched saved offers keep theirs.
        const { currency: _saved, ...rest } = offer;
        return { ...rest, [key]: value };
      }),
    );
  };

  const nothingEntered = isBlank(offers);
  const clearOffers = () => {
    if (!nothingEntered) setCleared(offers);
    setOffers(blankOffers());
    setBench(null);
    setSyncMsg(null);
  };

  const allBlank = offers.every((o) => !o.name.trim() && !o.base.trim());

  const loadSampleOffers = () => {
    setOffers([
      {
        id: randomId(),
        name: 'Offer A',
        base: '175k',
        bonusPct: '15',
        equity: '40k',
        signOn: '20k',
        benefits: '12k',
      },
      {
        id: randomId(),
        name: 'Offer B',
        base: '190k',
        bonusPct: '10',
        equity: '25k',
        signOn: '10k',
        benefits: '10k',
      },
    ]);
  };

  const cloneOffer = (source: OfferDraft) => {
    if (offers.length >= MAX_OFFERS) return;
    const copy: OfferDraft = {
      ...source,
      id: randomId(),
      name: source.name ? `${source.name} (copy)` : '',
    };
    // A copy is a new offer, not another view of the saved one.
    delete copy.serverId;
    delete copy.currency;
    setOffers((current) => [...current, copy]);
  };

  const caption = `First-year and annualized total pay in ${currency}, side by side. ${
    signedIn ? 'Sync saves them to your account.' : 'Saved on this device only.'
  }`;
  const toolbar = (
    <div className="flex flex-wrap items-center gap-1">
      {allBlank ? (
        <Button variant="ghost" size="xs" onClick={loadSampleOffers}>
          <Sparkles className="size-3.5" aria-hidden />
          Try sample
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="xs"
        disabled={offers.length >= MAX_OFFERS}
        onClick={() => setOffers((current) => [...current, blankOffer()])}
      >
        <Plus className="size-3.5" aria-hidden />
        Add offer
      </Button>
      <Button
        variant="ghost"
        size="xs"
        disabled={syncing}
        aria-busy={syncing}
        onClick={() => void handleSaveCloud()}
      >
        {syncing ? (
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        ) : (
          <CloudUpload className="size-3.5" aria-hidden />
        )}
        {syncing ? 'Syncing…' : 'Sync & benchmark'}
      </Button>
      {cleared ? (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            setOffers(cleared);
            setCleared(null);
          }}
        >
          <Undo2 className="size-3.5" aria-hidden />
          Undo clear
        </Button>
      ) : (
        <Button variant="ghost" size="xs" disabled={nothingEntered} onClick={clearOffers}>
          <RotateCcw className="size-3.5" aria-hidden />
          Clear
        </Button>
      )}
    </div>
  );
  const content = (
    <>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full min-w-[26rem] border-collapse text-[length:var(--fs-xs,0.75rem)]">
          <thead>
            <tr>
              <th scope="col" className="w-36 pb-1.5 pr-3 text-left font-normal">
                <span className="sr-only">Offer detail</span>
              </th>
              {offers.map((offer, index) => (
                <th key={offer.id} scope="col" className="px-1 pb-1.5 text-left font-normal">
                  <span className="flex items-center gap-1">
                    <input
                      aria-label={`Offer ${index + 1} name`}
                      value={offer.name}
                      maxLength={60}
                      placeholder={`Offer ${index + 1}`}
                      onChange={(event) => edit(offer.id, 'name', event.target.value)}
                      className={cn(cellInput, 'font-semibold')}
                    />
                    {offers.length < MAX_OFFERS ? (
                      <button
                        type="button"
                        aria-label={`Duplicate ${names[index]}`}
                        title="Duplicate offer"
                        onClick={() => cloneOffer(offer)}
                        className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                      >
                        <Copy className="size-3" aria-hidden />
                      </button>
                    ) : null}
                    {offers.length > MIN_OFFERS || offer.serverId ? (
                      <button
                        type="button"
                        aria-label={`Remove ${names[index]}`}
                        onClick={() => removeOffer(offer)}
                        className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    ) : null}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FIELDS.map((field) => (
              <tr key={field.key}>
                <th scope="row" className="py-1 pr-3 text-left font-medium text-ink2">
                  {field.label}
                  {field.key === 'benefits' ? (
                    <span className="font-normal text-ink3"> / yr</span>
                  ) : null}
                </th>
                {offers.map((offer, index) => (
                  <td key={offer.id} className="px-1 py-1">
                    <span className="relative block">
                      <input
                        aria-label={`${names[index]} ${field.label.toLowerCase()}${field.percent ? ' (% of base)' : ''}`}
                        inputMode="decimal"
                        value={offer[field.key]}
                        maxLength={16}
                        placeholder="0"
                        onChange={(event) => edit(offer.id, field.key, event.target.value)}
                        className={cn(cellInput, field.percent && 'pr-6')}
                      />
                      {field.percent ? (
                        <span
                          aria-hidden
                          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink3"
                        >
                          %
                        </span>
                      ) : null}
                    </span>
                    {field.percent && totals[index]!.bonus > 0 ? (
                      <span className="mt-0.5 block px-1 text-[length:var(--fs-xs,0.75rem)] tabular-nums text-ink3">
                        ≈{' '}
                        {formatMoney(totals[index]!.bonus, currency, {
                          compact: false,
                          maxFractionDigits: 0,
                        })}
                      </span>
                    ) : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <TotalRow
              label="First-year total"
              hint="Includes the sign-on bonus"
              values={totals.map((total) => total.firstYear)}
              currency={currency}
            />
            <TotalRow
              label="Annualized total"
              hint="Each year after, without sign-on"
              values={totals.map((total) => total.annualized)}
              currency={currency}
            />
          </tfoot>
        </table>
      </div>
      {(syncMsg || bench) && (
        <div
          role="status"
          className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[length:var(--fs-xs,0.75rem)] text-ink2"
        >
          {syncMsg && <span>{syncMsg}</span>}
          {bench && bench.offeredPercentile !== undefined && (
            <span className="font-semibold text-ink">
              Top offer sits at the {ordinal(bench.offeredPercentile)} market percentile (median{' '}
              {formatMoney(bench.p50, bench.currency, { compact: false, maxFractionDigits: 0 })})
            </span>
          )}
        </div>
      )}
      {signedIn && topAnnual > 0 ? (
        <div className="mt-3 border-t border-[var(--jobs-hairline)] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[length:var(--fs-xs,0.75rem)] font-semibold text-ink">
              Negotiation Anchors & Counter Scripts
            </span>
            <Button size="xs" variant="quiet" onClick={() => setNegotiationOpen((v) => !v)}>
              <Handshake className="h-3.5 w-3.5" aria-hidden />
              {negotiationOpen ? 'Hide playbook' : 'Open counter-offer playbook'}
            </Button>
          </div>
          {negotiationOpen ? (
            <div className="mt-2.5 rounded-xl border border-edge bg-panel2/40 p-3">
              {(() => {
                const bestIdx = totals.findIndex((t) => t.annualized === topAnnual);
                const leadOffer = offers[Math.max(0, bestIdx)] ?? offers[0]!;
                return (
                  <NegotiationPlanContent
                    companyName={leadOffer.name.trim() || 'Target Company'}
                    roleTitle="Engineering Role"
                    baseSalary={Math.round(parseAmount(leadOffer.base))}
                    bonusPct={parseAmount(leadOffer.bonusPct)}
                    signOnBonus={Math.round(parseAmount(leadOffer.signOn))}
                    equityTotal={Math.round(parseAmount(leadOffer.equity) * EQUITY_VEST_YEARS)}
                    equityVestYears={EQUITY_VEST_YEARS}
                    currency={currency}
                  />
                );
              })()}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );

  if (bare) {
    return (
      <section aria-label="Compare offers" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-[length:var(--fs-xs,0.75rem)] text-ink3">{caption}</p>
          {toolbar}
        </div>
        {content}
      </section>
    );
  }

  return (
    <MarketCard title="Compare offers" caption={caption} action={toolbar}>
      {content}
    </MarketCard>
  );
}
