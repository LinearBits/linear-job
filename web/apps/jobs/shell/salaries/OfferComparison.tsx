import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  CloudUploadIcon,
  CopyIcon,
  Loader2Icon,
  PlusIcon,
  RotateCcwIcon,
  SparklesIcon,
  Undo2Icon,
  XIcon,
} from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { Button } from '@linearbits/shared/ui/formControls';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { cn } from '@/lib/utils/cn';
import { randomId } from '@linearbits/shared/randomId';
import { formatMoney } from '@jobs/lib/format';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  createJobOffer,
  deleteJobOffer,
  listJobOffers,
  updateJobOffer,
} from '@jobs/shell/jobs/data/featuresApi';
import { estimateBandPercentile, listStaticCompBands } from '@jobs/lib/radar/staticCompBenchmarks';
import { OfferStudioWorkbench } from './OfferStudioWorkbench';
import { MarketCard } from '@jobs/shell/market/marketUi';
import { NegotiationPlanContent } from '@jobs/shell/pipeline/applications/ApplicationOfferCard';
import { parseAmount } from './offerAmount';
import {
  blankOffer,
  blankOffers,
  EQUITY_VEST_YEARS,
  FIELDS,
  isBlank,
  MAX_OFFERS,
  mergeServerOffers,
  MIN_OFFERS,
  type OfferDraft,
  offerPayload,
  offerTotals,
  padOffers,
  readOffers,
  writeOffers,
} from './offerDraft';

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
  const runtime = useAppRuntime();
  const { queryClient } = runtime;
  const [offers, setOffers] = useState<OfferDraft[]>(() => readOffers(runtime));
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [bench, setBench] = useState<{
    offeredPercentile: number;
    p50: number;
    currency: string;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  // What Clear wiped, so one click can bring it back.
  const [cleared, setCleared] = useState<OfferDraft[] | null>(null);
  const signedIn = useSignedIn();

  useEffect(() => {
    writeOffers(offers, runtime);
  }, [offers, runtime]);

  const serverOffersQuery = useQuery(
    {
      queryKey: ['jobs', 'jobOffers', currency],
      enabled: signedIn,
      ...LIVE_READ,
      queryFn: () => listJobOffers(),
    },
    queryClient,
  );

  useEffect(() => {
    const records = serverOffersQuery.data;
    // A failed read (null) leaves this device's copy as it is.
    if (signedIn && records && records.length > 0) {
      setOffers((current) => mergeServerOffers(current, records, currency));
    }
  }, [signedIn, currency, serverOffersQuery.data]);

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
      const benchRegion =
        currency === 'EUR' ? 'europe' : currency === 'CAD' ? 'canada' : 'us_tier1';
      const band = listStaticCompBands(benchRegion).find(
        (row) => row.role === 'backend' && row.level === 'senior' && row.currency === currency,
      );
      setBench(
        band
          ? { offeredPercentile: estimateBandPercentile(topAnnual, band), p50: band.p50, currency: band.currency }
          : null,
      );
    } else {
      setBench(null);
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
  const deleteSaved = async (serverId: string) => {
    const res = await deleteJobOffer(serverId);
    if (!res.ok && res.status !== 404) throw new Error(res.error);
  };
  const removeOffer = async (offer: OfferDraft) => {
    if (signedIn && offer.serverId) {
      const name = offer.name.trim() || 'this offer';
      const confirmed = await requestConfirm({
        title: `Delete ${name}?`,
        body: 'It is deleted from your account too, and from the application it was logged on, if any. This can’t be undone.',
        confirmLabel: 'Delete offer',
      });
      if (!confirmed) return;
    }
    const index = offers.findIndex((item) => item.id === offer.id);
    let addedBlankId: string | null = null;
    setOffers((current) => {
      const next = current.filter((item) => item.id !== offer.id);
      if (next.length >= MIN_OFFERS) return next;
      const blank = blankOffer();
      addedBlankId = blank.id;
      return [...next, blank];
    });
    if (!signedIn || !offer.serverId) return;
    void deleteSaved(offer.serverId).catch(() => {
      setOffers((current) => {
        const cleaned = addedBlankId
          ? current.filter((item) => item.id !== addedBlankId || item.name.trim() || parseAmount(item.base) > 0)
          : current;
        if (cleaned.length >= MAX_OFFERS) return cleaned;
        const pos = Math.min(Math.max(index, 0), cleaned.length);
        return [...cleaned.slice(0, pos), offer, ...cleaned.slice(pos)];
      });
      setSyncMsg(`Couldn’t remove ${offer.name.trim() || 'this offer'} from your account. Try again.`);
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
  const clearOffers = async () => {
    const saved = signedIn ? offers.filter((offer) => offer.serverId) : [];
    if (saved.length > 0) {
      const which = saved.length === 1 ? 'The saved offer is' : `${saved.length} saved offers are`;
      const confirmed = await requestConfirm({
        title: 'Clear and delete saved offers?',
        body: `${which} deleted from your account too, and from any application logged with them. This can’t be undone.`,
        confirmLabel: 'Clear and delete',
      });
      if (!confirmed) return;
    }
    setBench(null);
    setSyncMsg(null);
    // Undo brings back what was only on this device; a deleted offer is gone.
    const unsaved = offers.filter((offer) => !saved.includes(offer) && !isBlank([offer]));
    setCleared(unsaved.length > 0 ? padOffers(unsaved) : null);
    setOffers(blankOffers());
    if (saved.length === 0) return;
    const results = await Promise.allSettled(saved.map((offer) => deleteSaved(offer.serverId!)));
    const kept = saved.filter((_, index) => results[index]!.status === 'rejected');
    if (kept.length === 0) return;
    setCleared(null);
    setOffers(padOffers([...kept, ...unsaved]));
    setSyncMsg(
      `Couldn’t delete ${kept.map((offer) => offer.name.trim() || 'an offer').join(', ')} from your account. Try again.`,
    );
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
          <SparklesIcon className="size-3.5" aria-hidden />
          Try sample
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="xs"
        disabled={offers.length >= MAX_OFFERS}
        onClick={() => setOffers((current) => [...current, blankOffer()])}
      >
        <PlusIcon className="size-3.5" aria-hidden />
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
          <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        ) : (
          <CloudUploadIcon className="size-3.5" aria-hidden />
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
          <Undo2Icon className="size-3.5" aria-hidden />
          Undo clear
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          disabled={nothingEntered}
          onClick={() => void clearOffers()}
        >
          <RotateCcwIcon className="size-3.5" aria-hidden />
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
                        tabIndex={0}
                        type="button"
                        aria-label={`Duplicate ${names[index]}`}
                        title="Duplicate offer"
                        onClick={() => cloneOffer(offer)}
                        className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                      >
                        <CopyIcon className="size-3" aria-hidden />
                      </button>
                    ) : null}
                    {offers.length > MIN_OFFERS || offer.serverId ? (
                      <button
                        tabIndex={0}
                        type="button"
                        aria-label={`Remove ${names[index]}`}
                        onClick={() => void removeOffer(offer)}
                        className="grid size-6 shrink-0 place-items-center rounded-md text-ink3 transition-colors hover:bg-[var(--jobs-muted-fill)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
                      >
                        <XIcon className="size-3.5" aria-hidden />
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
      <OfferStudioWorkbench
        currency={currency}
        offers={offers.map((offer, idx) => ({
          name: offer.name,
          base: parseAmount(offer.base),
          bonus: totals[idx]?.bonus ?? 0,
          equityYearly: parseAmount(offer.equity),
          signOn: parseAmount(offer.signOn),
          benefits: parseAmount(offer.benefits),
          annualized: totals[idx]?.annualized ?? 0,
        }))}
        negotiationSlot={
          signedIn && topAnnual > 0
            ? (() => {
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
              })()
            : null
        }
      />
    </>
  );

  if (bare) {
    return (
      <section aria-label="Compare offers" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <p className="min-w-0 text-[length:var(--fs-xs,0.75rem)] text-ink3 sm:flex-[1_1_18rem]">
            {caption}
          </p>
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
