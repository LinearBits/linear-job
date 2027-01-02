import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckIcon, CopyIcon, Link2Icon, Loader2Icon, Share2Icon, Trash2Icon } from 'lucide-react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { formatMoney } from '@jobs/lib/format';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import {
  buildCounterOfferScript,
  computeVestingTimeline,
  estimateTakeHome,
  LOCATION_PRESETS,
  VESTING_SCHEDULES,
  type VestingSchedule,
} from './offerCompModel';
import { createOfferShare, listOfferShares, revokeOfferShare } from './offerSharesApi';

export interface StudioOfferInput {
  name: string;
  base: number;
  bonus: number;
  equityYearly: number;
  signOn: number;
  benefits: number;
  annualized: number;
}

export function OfferVestingPanel({
  offers,
  currency,
}: {
  offers: StudioOfferInput[];
  currency: string;
}) {
  const [scheduleId, setScheduleId] = useState<VestingSchedule['id']>('standard');
  const [growthPct, setGrowthPct] = useState(0);
  const fmt = (n: number) => formatMoney(n, currency, { compact: false, maxFractionDigits: 0 });
  const populated = offers.filter((o) => o.name.trim() || o.base > 0 || o.equityYearly > 0);
  if (populated.length === 0) {
    return (
      <p className="py-4 text-sm text-ink3">
        Add base or equity numbers above to project the 4-year vesting timeline.
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-medium text-ink2">
          Vesting schedule
          <select
            value={scheduleId}
            onChange={(e) => setScheduleId(e.target.value as VestingSchedule['id'])}
            className="h-9 rounded-lg border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            {VESTING_SCHEDULES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-ink2">
          Annual equity growth assumption ({growthPct}%)
          <input
            type="range"
            min={-25}
            max={40}
            step={5}
            value={growthPct}
            onChange={(e) => setGrowthPct(Number(e.target.value))}
            className="w-44"
          />
        </label>
      </div>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {populated.map((offer, idx) => {
          const timeline = computeVestingTimeline({
            base: offer.base,
            bonus: offer.bonus,
            equityTotal4Yr: offer.equityYearly * 4,
            signOn: offer.signOn,
            benefits: offer.benefits,
            scheduleId,
            equityGrowthPct: growthPct,
          });
          const maxYear = Math.max(...timeline.map((y) => y.total), 1);
          const fourYrSum = timeline.reduce((sum, y) => sum + y.total, 0);
          return (
            <article key={idx} className="jobs-studio-surface grid gap-2.5 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="jobs-editorial-title text-lg text-ink">
                  {offer.name.trim() || `Offer ${idx + 1}`}
                </h4>
                <span className="text-xs font-medium tabular-nums text-ink2">
                  4-yr {fmt(fourYrSum)}
                </span>
              </div>
              <ol className="grid gap-2">
                {timeline.map((yr) => (
                  <li key={yr.year} className="grid gap-1">
                    <div className="flex justify-between text-xs tabular-nums">
                      <span className="font-medium text-ink2">Year {yr.year}</span>
                      <span className="font-semibold text-ink">{fmt(yr.total)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--jobs-linen)]">
                      <div
                        className="h-full rounded-full bg-[var(--jobs-green)] transition-[width] duration-200 ease-out motion-reduce:transition-none"
                        style={{ width: `${Math.round((yr.total / maxYear) * 100)}%` }}
                      />
                    </div>
                    <span className="text-xs text-ink3 tabular-nums">
                      Cash {fmt(yr.cash + yr.signOn)} · Equity {fmt(yr.vestedEquity)}
                    </span>
                  </li>
                ))}
              </ol>
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function OfferTakeHomePanel({
  offers,
  currency,
}: {
  offers: StudioOfferInput[];
  currency: string;
}) {
  const [locationId, setLocationId] = useState('austin');
  const fmt = (n: number) => formatMoney(n, currency, { compact: false, maxFractionDigits: 0 });
  const populated = offers.filter((o) => o.annualized > 0);
  const preset = LOCATION_PRESETS.find((p) => p.id === locationId) ?? LOCATION_PRESETS[3]!;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="grid gap-1 text-xs font-medium text-ink2">
          City / tax profile
          <select
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className="h-9 rounded-lg border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            {LOCATION_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <p className="max-w-md text-xs text-ink3">
          <strong>Estimate only:</strong> {preset.note}. Cost-of-living index{' '}
          <span className="tabular-nums font-medium">{preset.colIndex.toFixed(2)}×</span> US median.
          Consult a tax advisor for exact filing figures.
        </p>
      </div>
      {populated.length === 0 ? (
        <p className="py-3 text-sm text-ink3">
          Enter compensation figures to see net take-home estimates.
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {populated.map((offer, idx) => {
            const est = estimateTakeHome(offer.annualized, locationId);
            return (
              <article key={idx} className="jobs-studio-surface grid gap-1.5 p-4">
                <h4 className="jobs-editorial-title text-lg text-ink">
                  {offer.name.trim() || `Offer ${idx + 1}`}
                </h4>
                <p className="text-2xl font-semibold tabular-nums text-ink">
                  {fmt(est.netMonthly)}
                  <span className="text-xs font-normal text-ink3"> / mo est. net</span>
                </p>
                <dl className="mt-1 grid grid-cols-2 gap-2 border-t border-[var(--jobs-hairline)] pt-2 text-xs">
                  <div>
                    <dt className="text-ink3">Est. annual net</dt>
                    <dd className="font-medium tabular-nums text-ink">{fmt(est.netAnnual)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink3">Est. taxes</dt>
                    <dd className="font-medium tabular-nums text-ink2">{fmt(est.taxAmount)}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-ink3">COL-adjusted purchasing power (est.)</dt>
                    <dd className="font-semibold tabular-nums text-[var(--jobs-green-ink)]">
                      {fmt(est.colAdjustedPower)}
                    </dd>
                  </div>
                </dl>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function OfferCounterScriptPanel({
  offers,
  currency,
}: {
  offers: StudioOfferInput[];
  currency: string;
}) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [roleTitle, setRoleTitle] = useState('');
  const [copied, setCopied] = useState(false);
  const fmt = (n: number) => formatMoney(n, currency, { compact: false, maxFractionDigits: 0 });
  const chosen = offers[selectedIdx] ?? offers[0];
  const rival = offers
    .filter((_, idx) => idx !== selectedIdx)
    .toSorted((a, b) => b.annualized - a.annualized)[0];

  const script = useMemo(() => {
    if (!chosen) return '';
    return buildCounterOfferScript({
      companyName: chosen.name,
      roleTitle,
      currentBase: chosen.base,
      currentAnnualTotal: chosen.annualized,
      targetTotal: Math.max(Math.round(chosen.annualized * 1.12), rival?.annualized ?? 0),
      competingName: rival?.name,
      competingTotal: rival?.annualized,
      currencyFormatter: fmt,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    chosen?.name,
    chosen?.base,
    chosen?.annualized,
    rival?.name,
    rival?.annualized,
    roleTitle,
    currency,
  ]);

  const copy = async () => {
    await navigator.clipboard?.writeText(script);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  if (!chosen || chosen.annualized <= 0) {
    return (
      <p className="py-3 text-sm text-ink3">
        Enter at least one offer to draft a counter-offer email.
      </p>
    );
  }
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-medium text-ink2">
          Offer to negotiate
          <select
            value={selectedIdx}
            onChange={(e) => setSelectedIdx(Number(e.target.value))}
            className="h-9 rounded-lg border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            {offers.map((o, idx) => (
              <option key={idx} value={idx}>
                {o.name.trim() || `Offer ${idx + 1}`}
              </option>
            ))}
          </select>
        </label>
        <label className="grid min-w-[14rem] flex-1 gap-1 text-xs font-medium text-ink2">
          Role title (optional)
          <input
            type="text"
            value={roleTitle}
            onChange={(e) => setRoleTitle(e.target.value)}
            placeholder="Senior Software Engineer"
            className="h-9 rounded-lg border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <button type="button" tabIndex={0} onClick={() => void copy()} className="jobs-btn-hue">
          {copied ? (
            <CheckIcon className="size-3.5" aria-hidden />
          ) : (
            <CopyIcon className="size-3.5" aria-hidden />
          )}
          {copied ? 'Copied' : 'Copy script'}
        </button>
      </div>
      <textarea
        readOnly
        rows={11}
        aria-label="Counter-offer draft email"
        value={script}
        className="w-full rounded-xl border border-edge bg-[var(--jobs-linen)] p-3.5 font-sans text-sm leading-relaxed text-ink"
      />
    </div>
  );
}

export function OfferSharePanel({
  offers,
  currency,
}: {
  offers: StudioOfferInput[];
  currency: string;
}) {
  const signedIn = useSignedIn();
  const runtime = useAppRuntime();
  const queryClient = useQueryClient(runtime.queryClient);
  const [title, setTitle] = useState('Offer comparison snapshot');
  const [days, setDays] = useState(30);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const sharesQuery = useQuery(
    {
      queryKey: ['jobs', 'offerShares'],
      enabled: signedIn,
      queryFn: listOfferShares,
    },
    runtime.queryClient,
  );

  const createMutation = useMutation(
    {
      mutationFn: () =>
        createOfferShare({
          title: title.trim() || 'Offer comparison snapshot',
          expiresInDays: days,
          snapshot: { currency, offers: offers.filter((o) => o.name.trim() || o.base > 0) },
        }),
      onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['jobs', 'offerShares'] }),
    },
    runtime.queryClient,
  );

  const revokeMutation = useMutation(
    {
      mutationFn: (id: string) => revokeOfferShare(id),
      onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['jobs', 'offerShares'] }),
    },
    runtime.queryClient,
  );

  if (!signedIn) {
    return (
      <p className="py-3 text-sm text-ink3">
        Sign in to create revocable, expiring read-only snapshot links to share with mentors or
        partners.
      </p>
    );
  }

  const copyLink = async (slug: string) => {
    const link = `${window.location.origin}/jobs/offers/s/${slug}`;
    await navigator.clipboard?.writeText(link);
    setCopiedSlug(slug);
    window.setTimeout(() => setCopiedSlug(null), 1800);
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-[14rem] flex-1 gap-1 text-xs font-medium text-ink2">
          Snapshot title
          <input
            type="text"
            value={title}
            maxLength={140}
            onChange={(e) => setTitle(e.target.value)}
            className="h-9 rounded-lg border border-edge bg-panel px-2.5 text-sm text-ink"
          />
        </label>
        <label className="grid gap-1 text-xs font-medium text-ink2">
          Expires in
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="h-9 rounded-lg border border-edge bg-panel px-2.5 text-sm text-ink"
          >
            <option value={7}>7 days</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
        <button
          type="button"
          tabIndex={
            createMutation.isPending || offers.every((o) => !o.name.trim() && o.base <= 0) ? -1 : 0
          }
          disabled={createMutation.isPending || offers.every((o) => !o.name.trim() && o.base <= 0)}
          onClick={() => createMutation.mutate()}
          className="jobs-btn-hue"
        >
          {createMutation.isPending ? (
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Share2Icon className="size-3.5" aria-hidden />
          )}
          Create share link
        </button>
      </div>
      {createMutation.isError ? (
        <p role="alert" className="text-xs text-bad">
          Could not create share link. Try again.
        </p>
      ) : null}
      <div className="grid gap-2">
        {(sharesQuery.data ?? []).map((share) => {
          const active = !share.revokedAt && new Date(share.expiresAt).getTime() > Date.now();
          return (
            <div
              key={share.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-edge bg-panel px-3 py-2 text-xs"
            >
              <Link2Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-medium text-ink">{share.title}</span>
              <span className="tabular-nums text-ink3">
                {share.viewCount} views ·{' '}
                {active
                  ? `expires ${new Date(share.expiresAt).toLocaleDateString()}`
                  : share.revokedAt
                    ? 'Revoked'
                    : 'Expired'}
              </span>
              {active ? (
                <>
                  <button
                    type="button"
                    tabIndex={0}
                    className="jobs-btn-soft"
                    onClick={() => void copyLink(share.slug)}
                  >
                    {copiedSlug === share.slug ? 'Copied' : 'Copy link'}
                  </button>
                  <button
                    type="button"
                    tabIndex={revokeMutation.isPending ? -1 : 0}
                    className="jobs-btn-danger"
                    disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(share.id)}
                  >
                    <Trash2Icon className="size-3" aria-hidden />
                    Revoke
                  </button>
                </>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
