import { randomId } from '@linearbits/shared/randomId';
import type { AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import type { JobOfferRecord } from '@jobs/shell/jobs/data/featuresApi';
import {
  OFFER_COMPARE_KEY as STORAGE_KEY,
  jobsAccountScope,
  jobsAccountScopeWritable,
  scopedJobsKey,
} from '@jobs/store/jobsAccountScope';
import { MAX_BONUS_PCT, parseAmount } from './offerAmount';

export const MIN_OFFERS = 2;
export const MAX_OFFERS = 3;

export const FIELDS = [
  { key: 'base', label: 'Base salary', percent: false },
  { key: 'bonusPct', label: 'Target bonus', percent: true },
  { key: 'equity', label: 'Equity per year', percent: false },
  { key: 'signOn', label: 'Sign-on bonus', percent: false },
  { key: 'benefits', label: 'Benefits value', percent: false },
] as const;

type FieldKey = (typeof FIELDS)[number]['key'];

export interface OfferServerSnapshot {
  name: string;
  base: string;
  bonusPct: string;
  equity: string;
  signOn: string;
  benefits: string;
  currency?: string;
  grant?: Pick<JobOfferRecord, 'equityTotal' | 'equityVestYears'>;
}

export type OfferDraft = {
  id: string;
  name: string;
  /** The account's copy of this offer, once saved: Save updates it instead of adding another. */
  serverId?: string;
  /** The currency it was saved in or explicitly set to; new offers follow the page's currency. */
  currency?: string;
  grant?: Pick<JobOfferRecord, 'equityTotal' | 'equityVestYears'>;
  /** True once edited locally and not yet saved to the server. */
  dirty?: boolean;
  /** Server values at the time this draft was last loaded/saved, for conflict checks. */
  serverSnapshot?: OfferServerSnapshot;
  /** Newer server copy detected while this draft also has unsaved local edits. */
  conflict?: JobOfferRecord;
} & Record<FieldKey, string>;

export interface OfferTotals {
  bonus: number;
  /** Base, target bonus, yearly equity and benefits: every year's pay. */
  annualized: number;
  /** The annualized total plus the one-time sign-on bonus. */
  firstYear: number;
}

export function blankOffer(): OfferDraft {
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

export function blankOffers(): OfferDraft[] {
  return Array.from({ length: MIN_OFFERS }, blankOffer);
}

export function sampleOffers(): OfferDraft[] {
  return [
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
  ];
}

/** The offers with enough blank columns after them for a comparison. */
export function padOffers(offers: readonly OfferDraft[]): OfferDraft[] {
  const blanks = Math.max(0, MIN_OFFERS - offers.length);
  return [...offers, ...Array.from({ length: blanks }, blankOffer)];
}

export function offerTotals(offer: OfferDraft): OfferTotals {
  const base = parseAmount(offer.base);
  const bonus = (base * Math.min(parseAmount(offer.bonusPct), MAX_BONUS_PCT)) / 100;
  const annualized = base + bonus + parseAmount(offer.equity) + parseAmount(offer.benefits);
  return { bonus, annualized, firstYear: annualized + parseAmount(offer.signOn) };
}

export function readOffers(runtime: AppRuntime = currentAppRuntime()): OfferDraft[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(scopedJobsKey(STORAGE_KEY, jobsAccountScope(runtime))) ?? 'null',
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
      if (typeof raw?.dirty === 'boolean') offer.dirty = raw.dirty;
      if (raw?.serverSnapshot && typeof raw.serverSnapshot === 'object') {
        offer.serverSnapshot = raw.serverSnapshot;
      }
      if (raw?.grant) {
        const { equityTotal, equityVestYears } = raw.grant;
        if (
          Number.isSafeInteger(equityTotal) &&
          equityTotal >= 0 &&
          Number.isInteger(equityVestYears) &&
          equityVestYears >= 1 &&
          equityVestYears <= 10
        ) {
          offer.grant = { equityTotal, equityVestYears };
        }
      }
      return offer;
    });
    while (offers.length < MIN_OFFERS) offers.push(blankOffer());
    return offers;
  } catch {
    return blankOffers();
  }
}

export function isBlank(offers: readonly OfferDraft[]): boolean {
  return offers.every((offer) =>
    ['name', ...FIELDS.map((field) => field.key)].every(
      (key) => !offer[key as 'name' | FieldKey].trim(),
    ),
  );
}

export function writeOffers(offers: OfferDraft[], runtime: AppRuntime = currentAppRuntime()) {
  if (!jobsAccountScopeWritable(runtime)) return;
  const key = scopedJobsKey(STORAGE_KEY, jobsAccountScope(runtime));
  try {
    if (isBlank(offers)) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(offers));
  } catch {
    // Private browsing or a full quota: the comparison still works for this visit.
  }
}

const EQUITY_VEST_YEARS = 4;

function savedGrant(record: JobOfferRecord) {
  return {
    equityTotal: record.equityTotal,
    equityVestYears: record.equityVestYears > 0 ? record.equityVestYears : EQUITY_VEST_YEARS,
  };
}

export function offerGrant({ grant, equity }: OfferDraft) {
  const annual = parseAmount(equity);
  const years = grant?.equityVestYears ?? EQUITY_VEST_YEARS;
  // Annual equity is rounded for display. It cannot reconstruct the original grant.
  if (grant && annual === Math.round(grant.equityTotal / years)) return grant;
  return { equityTotal: Math.round(annual * years), equityVestYears: years };
}

function amountText(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? String(value) : '';
}

export function draftFromRecord(record: JobOfferRecord, existingId?: string): OfferDraft {
  const grant = savedGrant(record);
  const yearlyEquity =
    record.annualEquity > 0
      ? record.annualEquity
      : (record.equityTotal ?? 0) / grant.equityVestYears;
  const baseDraft: OfferDraft = {
    id: existingId ?? randomId(),
    serverId: record.id,
    grant,
    ...(record.currency ? { currency: record.currency } : {}),
    name: (record.companyName ?? '').trim().slice(0, 60),
    base: amountText(record.baseSalary),
    bonusPct: amountText(record.annualBonusPct),
    equity: amountText(Math.round(yearlyEquity)),
    signOn: amountText(record.signOnBonus),
    benefits: amountText(record.benefitsAnnual),
    dirty: false,
  };
  return {
    ...baseDraft,
    serverSnapshot: snapshotFromDraft(baseDraft),
  };
}

export function snapshotFromDraft(offer: OfferDraft): OfferServerSnapshot {
  return {
    name: offer.name.trim(),
    base: offer.base,
    bonusPct: offer.bonusPct,
    equity: offer.equity,
    signOn: offer.signOn,
    benefits: offer.benefits,
    ...(offer.currency ? { currency: offer.currency } : {}),
    ...(offer.grant ? { grant: offer.grant } : {}),
  };
}

function snapshotsEqual(a: OfferServerSnapshot, b: OfferServerSnapshot): boolean {
  return (
    a.name === b.name &&
    a.base === b.base &&
    a.bonusPct === b.bonusPct &&
    a.equity === b.equity &&
    a.signOn === b.signOn &&
    a.benefits === b.benefits &&
    (a.currency ?? '') === (b.currency ?? '') &&
    a.grant?.equityTotal === b.grant?.equityTotal &&
    a.grant?.equityVestYears === b.grant?.equityVestYears
  );
}

function offerDiffersFromRecord(offer: OfferDraft, record: JobOfferRecord): boolean {
  const serverSnap = snapshotFromDraft(draftFromRecord(record));
  const localSnap = snapshotFromDraft(offer);
  return (
    localSnap.name !== serverSnap.name ||
    Math.round(parseAmount(localSnap.base)) !== Math.round(parseAmount(serverSnap.base)) ||
    parseAmount(localSnap.bonusPct) !== parseAmount(serverSnap.bonusPct) ||
    Math.round(parseAmount(localSnap.equity)) !== Math.round(parseAmount(serverSnap.equity)) ||
    Math.round(parseAmount(localSnap.signOn)) !== Math.round(parseAmount(serverSnap.signOn)) ||
    Math.round(parseAmount(localSnap.benefits)) !== Math.round(parseAmount(serverSnap.benefits)) ||
    Boolean(localSnap.currency && serverSnap.currency && localSnap.currency !== serverSnap.currency)
  );
}

function isBlankOffer(offer: OfferDraft): boolean {
  return !offer.serverId && isBlank([offer]);
}

/**
 * Folds the account's saved offers into the comparison.
 * Untouched linked drafts refresh from newer server records; edited linked drafts
 * preserve user changes and attach a `conflict` when the server changed concurrently.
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
  const merged = local.map((offer): OfferDraft => {
    if (offer.serverId) {
      const saved = records.find((record) => record.id === offer.serverId);
      if (!saved) return offer;
      if (!offer.dirty) {
        return draftFromRecord(saved, offer.id);
      }
      const nextSnap = snapshotFromDraft(draftFromRecord(saved));
      const serverChanged =
        !offer.serverSnapshot || !snapshotsEqual(offer.serverSnapshot, nextSnap);
      if (serverChanged && offerDiffersFromRecord(offer, saved)) {
        return { ...offer, grant: savedGrant(saved), conflict: saved };
      }
      const { conflict: _clearedConflict, ...rest } = offer;
      return { ...rest, grant: savedGrant(saved), serverSnapshot: nextSnap };
    }
    if (!offer.name.trim()) return offer;
    const key = offer.name.trim().toLowerCase();
    const index = pending.findIndex(
      (record) => (record.companyName ?? '').trim().toLowerCase() === key,
    );
    if (index < 0) return offer;
    const [match] = pending.splice(index, 1);
    const snap = snapshotFromDraft(draftFromRecord(match!));
    return {
      ...offer,
      serverId: match!.id,
      ...(match!.currency && !offer.currency ? { currency: match!.currency } : {}),
      grant: savedGrant(match!),
      serverSnapshot: snap,
      dirty: offerDiffersFromRecord(offer, match!),
    };
  });
  for (const record of pending) {
    const slot = merged.findIndex(isBlankOffer);
    if (slot >= 0) merged[slot] = draftFromRecord(record);
    else if (merged.length < MAX_OFFERS) merged.push(draftFromRecord(record));
    else break;
  }
  return merged;
}

export function offerPayload(offer: OfferDraft, index: number, currency: string) {
  return {
    companyName: offer.name.trim() || `Offer ${index + 1}`,
    currency: offer.currency || currency,
    baseSalary: Math.round(parseAmount(offer.base)),
    annualBonusPct: Math.min(parseAmount(offer.bonusPct), MAX_BONUS_PCT),
    ...offerGrant(offer),
    signOnBonus: Math.round(parseAmount(offer.signOn)),
    benefitsAnnual: Math.round(parseAmount(offer.benefits)),
  };
}
