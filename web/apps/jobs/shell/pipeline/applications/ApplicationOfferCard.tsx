import { useEffect, useState } from 'react';
import {
  AwardIcon,
  CopyIcon,
  HandshakeIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  TrendingUpIcon,
} from 'lucide-react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  buildNegotiationPlan,
  createJobOffer,
  deleteJobOffer,
  getApplicationOffer,
  updateJobOffer,
  type JobOfferRecord,
  type NegotiationPlan,
} from '@jobs/shell/jobs/data/featuresApi';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { formatMoney } from '@jobs/lib/format';
import { SuggestionChips } from '@jobs/shell/hub/templates/Suggestions';
import { PipelineDialog } from '../PipelineDialog';

/** How far above the base to aim, in percent. The plan ignores a target past 35%. */
const TARGET_STEPS = [10, 15, 20, 25] as const;
const targetLabel = (step: number) => `Base + ${step}%`;

export function NegotiationPlanContent({
  companyName,
  roleTitle,
  baseSalary,
  bonusPct = 0,
  signOnBonus = 0,
  equityTotal = 0,
  equityVestYears = 4,
  currency = 'USD',
}: {
  companyName: string;
  roleTitle: string;
  baseSalary: number;
  bonusPct?: number;
  signOnBonus?: number;
  equityTotal?: number;
  equityVestYears?: number;
  currency?: string;
}) {
  const { push } = useToast();
  const [competingOffer, setCompetingOffer] = useState('');
  const [targetTotal, setTargetTotal] = useState('');
  const [plan, setPlan] = useState<NegotiationPlan | null>(null);
  const [loading, setLoading] = useState(false);

  const generate = async (competingVal?: number, targetVal?: number) => {
    if (baseSalary <= 0) return;
    setLoading(true);
    const res = await buildNegotiationPlan({
      companyName,
      roleTitle,
      currency,
      baseSalary,
      annualBonusPct: bonusPct,
      signOnBonus,
      equityTotal,
      equityVestYears,
      ...(competingVal && competingVal > 0 ? { competingOfferAnnual: competingVal } : {}),
      ...(targetVal && targetVal > 0 ? { targetAnnual: targetVal } : {}),
    });
    setLoading(false);
    if (!res.ok || !res.data?.plan) {
      push(
        res.ok ? 'Could not build negotiation plan.' : res.error || 'Could not build plan.',
        'bad',
      );
      return;
    }
    setPlan(res.data.plan);
  };

  useEffect(() => {
    if (baseSalary > 0 && !plan) {
      void generate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseSalary, companyName]);

  const targetFor = (step: number) => Math.round((baseSalary * (100 + step)) / 100 / 500) * 500;

  const copyScript = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      push('Negotiation script copied to clipboard.', 'good');
    } catch {
      push('Could not copy script.', 'bad');
    }
  };

  return (
    <div className="grid gap-3 text-[length:var(--fs-xs)]">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          <span className="font-medium text-ink2">Competing offer annual (optional)</span>
          <input
            type="number"
            min={0}
            value={competingOffer}
            onChange={(e) => setCompetingOffer(e.target.value)}
            placeholder="220000"
            className="h-8 w-40 rounded-theme border border-edge bg-panel px-2.5 text-ink"
          />
        </label>
        <label className="grid gap-1">
          <span className="font-medium text-ink2">Target annual (optional)</span>
          <input
            type="number"
            min={0}
            value={targetTotal}
            onChange={(e) => setTargetTotal(e.target.value)}
            placeholder="235000"
            className="h-8 w-40 rounded-theme border border-edge bg-panel px-2.5 text-ink"
          />
        </label>
        <Button
          size="xs"
          variant="primary"
          disabled={loading || baseSalary <= 0}
          onClick={() => void generate(Number(competingOffer) || 0, Number(targetTotal) || 0)}
        >
          <TrendingUpIcon className="h-3 w-3" aria-hidden />
          {loading ? 'Recalculating…' : 'Update counter anchors'}
        </Button>
        <SuggestionChips
          className="w-full"
          label="Target above this base"
          disabled={loading || baseSalary <= 0}
          options={TARGET_STEPS.map(targetLabel)}
          value={
            TARGET_STEPS.filter((step) => String(targetFor(step)) === targetTotal).map(
              targetLabel,
            )[0] ?? ''
          }
          onPick={(picked) => {
            const step = TARGET_STEPS.find((item) => targetLabel(item) === picked);
            if (!step) return;
            setTargetTotal(String(targetFor(step)));
            void generate(Number(competingOffer) || 0, targetFor(step));
          }}
        />
      </div>

      {plan ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-edge bg-panel2/60 p-2.5">
              <div className="text-ink3">Conservative (+7%)</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                {formatMoney(plan.conservativeCounter, currency, {
                  compact: false,
                  maxFractionDigits: 0,
                })}
              </div>
            </div>
            <div className="rounded-lg border border-good/40 bg-good/10 p-2.5">
              <div className="font-medium text-good">Recommended anchor</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                {formatMoney(plan.recommendedCounter, currency, {
                  compact: false,
                  maxFractionDigits: 0,
                })}
              </div>
            </div>
            <div className="rounded-lg border border-edge bg-panel2/60 p-2.5">
              <div className="text-ink3">Stretch ask</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                {formatMoney(plan.stretchCounter, currency, {
                  compact: false,
                  maxFractionDigits: 0,
                })}
              </div>
            </div>
            <div className="rounded-lg border border-edge bg-panel2/60 p-2.5">
              <div className="text-ink3">Sign-on fallback</div>
              <div className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                {formatMoney(plan.suggestedSignOnBridge, currency, {
                  compact: false,
                  maxFractionDigits: 0,
                })}
              </div>
            </div>
          </div>

          {plan.rationale.length > 0 ? (
            <ul className="grid gap-1 rounded-lg bg-[var(--jobs-muted-fill)] p-2.5 text-ink2">
              {plan.rationale.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          ) : null}

          <div className="grid gap-2">
            {plan.scripts.map((s) => (
              <div key={s.id} className="grid gap-1.5 rounded-lg border border-edge bg-panel p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{s.title}</span>
                  <Button
                    size="xs"
                    variant="quiet"
                    onClick={() => void copyScript(`Subject: ${s.subject}\n\n${s.body}`)}
                  >
                    <CopyIcon className="h-3 w-3" aria-hidden />
                    Copy script
                  </Button>
                </div>
                <div className="text-[12px] text-ink3">Subject: {s.subject}</div>
                <pre className="whitespace-pre-wrap font-sans text-ink2">{s.body}</pre>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

const OFFER_FIELDS = ['base', 'bonusPct', 'signOn', 'equity'] as const;

type OfferForm = Record<(typeof OFFER_FIELDS)[number], string> & { expiresAt: string };

function fieldLabel(field: (typeof OFFER_FIELDS)[number], offer: JobOfferRecord | null): string {
  const currency = offer?.currency || 'USD';
  if (field === 'base') return `Base (${currency})`;
  if (field === 'bonusPct') return 'Bonus %';
  if (field === 'signOn') return `Sign-on (${currency})`;
  return `${offer?.equityVestYears || 4}y equity (${currency})`;
}

const BLANK_OFFER_FORM: OfferForm = {
  base: '',
  bonusPct: '',
  signOn: '',
  equity: '',
  expiresAt: '',
};

/** Example amounts. Every number stays blank until the offer says it. */
const OFFER_EXAMPLES: Record<(typeof OFFER_FIELDS)[number], string> = {
  base: '145000',
  bonusPct: '10',
  signOn: '15000',
  equity: '80000',
};

/** The usual shapes of an offer. Each one marks what the offer leaves out, never an amount. */
const OFFER_SHAPES: readonly { label: string; without: readonly (keyof OfferForm)[] }[] = [
  { label: 'Salary only', without: ['bonusPct', 'signOn', 'equity'] },
  { label: 'Salary and bonus', without: ['signOn', 'equity'] },
  { label: 'Salary and equity', without: ['bonusPct', 'signOn'] },
  { label: 'Everything', without: [] },
];

/** Zero for the blank parts an offer leaves out. An amount someone typed stays. */
function withShape(form: OfferForm, without: readonly (keyof OfferForm)[]): OfferForm {
  const next = { ...form };
  for (const key of ['bonusPct', 'signOn', 'equity'] as const) {
    if (!without.includes(key)) next[key] = next[key] === '0' ? '' : next[key];
    else if (!next[key].trim()) next[key] = '0';
  }
  return next;
}

function offerForm(offer: JobOfferRecord): OfferForm {
  const text = (value: number) => (value > 0 ? String(value) : '');
  return {
    base: text(offer.baseSalary),
    bonusPct: text(offer.annualBonusPct),
    signOn: text(offer.signOnBonus),
    equity: text(offer.equityTotal),
    expiresAt: offer.expiresAt ? offer.expiresAt.slice(0, 10) : '',
  };
}

export function ApplicationOfferCard({
  applicationId,
  companyName,
  roleTitle,
  canWrite,
}: {
  applicationId: string;
  companyName: string;
  roleTitle: string;
  canWrite: boolean;
}) {
  const { push } = useToast();
  const [offer, setOffer] = useState<JobOfferRecord | null | undefined>(undefined);
  // A failed read is not "no offer": offering Log there created a second offer row.
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [playbookOpen, setPlaybookOpen] = useState(false);
  const [form, setForm] = useState(BLANK_OFFER_FORM);
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoadFailed(false);
    getApplicationOffer(applicationId).then(setOffer, () => setLoadFailed(true));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId]);

  const savedForm = offer ? offerForm(offer) : BLANK_OFFER_FORM;
  useUnsavedGuard(editing && JSON.stringify(form) !== JSON.stringify(savedForm));

  const toggleForm = () => {
    if (!editing) setForm(savedForm);
    setEditing((open) => !open);
  };

  const handleSaveOffer = async () => {
    const base = Math.round(Number(form.base) || 0);
    if (base <= 0) {
      push('Enter base salary to log the offer.', 'bad');
      return;
    }
    const numbers = {
      baseSalary: base,
      annualBonusPct: Number(form.bonusPct) || 0,
      signOnBonus: Math.round(Number(form.signOn) || 0),
      equityTotal: Math.round(Number(form.equity) || 0),
      ...(form.expiresAt !== savedForm.expiresAt
        ? {
            expiresAt: form.expiresAt
              ? new Date(`${form.expiresAt}T23:59:59Z`).toISOString()
              : null,
          }
        : {}),
    };
    setSaving(true);
    const res = offer
      ? await updateJobOffer(offer.id, numbers)
      : await createJobOffer({
          applicationId,
          companyName: companyName || 'Company',
          roleTitle: roleTitle || 'Role',
          currency: 'USD',
          ...numbers,
          equityVestYears: 4,
          status: 'negotiating',
        });
    setSaving(false);
    if (!res.ok || !res.data?.offer) {
      const failed = offer ? 'Could not save offer.' : 'Could not log offer.';
      push(res.ok ? failed : res.error || failed, 'bad');
      return;
    }
    setOffer(res.data.offer);
    setEditing(false);
    push(offer ? 'Offer updated.' : 'Offer saved and linked to application.', 'good');
  };

  const handleDeleteOffer = async (logged: JobOfferRecord) => {
    const confirmed = await requestConfirm({
      title: 'Delete these offer numbers?',
      body: `The offer from ${logged.companyName} is removed here and from Compare offers. The application keeps its stage. This can’t be undone.`,
      confirmLabel: 'Delete offer',
    });
    if (!confirmed) return;
    const res = await deleteJobOffer(logged.id);
    if (!res.ok && res.status !== 404) {
      push(res.error || 'Could not delete offer.', 'bad');
      return;
    }
    setOffer(null);
    setEditing(false);
    push('Offer numbers deleted.', 'good');
  };

  if (offer === undefined) {
    if (!loadFailed) return null;
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-panel2/50 p-3 text-[length:var(--fs-xs)] text-ink2"
      >
        Could not load this application’s offer.
        <Button size="xs" variant="quiet" onClick={load}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-2 rounded-lg border border-edge bg-panel2/50 p-3 text-[length:var(--fs-xs)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <AwardIcon className="h-4 w-4 text-good" aria-hidden />
          {offer ? 'Offer numbers' : 'Offer'}
        </span>
        {offer ? (
          <span className="flex items-center gap-1">
            {canWrite ? (
              <>
                <Button
                  size="xs"
                  variant="quiet"
                  aria-label="Edit offer numbers"
                  aria-expanded={editing}
                  onClick={toggleForm}
                >
                  <PencilIcon className="h-3 w-3" aria-hidden />
                  Edit
                </Button>
                <Button
                  size="xs"
                  variant="quiet"
                  aria-label="Delete offer numbers"
                  onClick={() => void handleDeleteOffer(offer)}
                >
                  <Trash2Icon className="h-3 w-3" aria-hidden />
                  Delete
                </Button>
              </>
            ) : null}
            <Button size="xs" variant="primary" onClick={() => setPlaybookOpen(true)}>
              <HandshakeIcon className="h-3 w-3" aria-hidden />
              Counter-offer plan
            </Button>
          </span>
        ) : canWrite ? (
          <Button size="xs" variant="quiet" aria-expanded={editing} onClick={toggleForm}>
            <PlusIcon className="h-3 w-3" aria-hidden />
            Log offer numbers
          </Button>
        ) : null}
      </div>

      {editing && canWrite ? (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSaveOffer();
          }}
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {OFFER_FIELDS.map((key) => (
              <label key={key} className="grid gap-1 text-ink3">
                {fieldLabel(key, offer)}
                <input
                  type="number"
                  min={0}
                  step={key === 'bonusPct' ? 'any' : 1}
                  value={form[key]}
                  placeholder={OFFER_EXAMPLES[key]}
                  onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                  className="h-8 min-w-0 rounded-theme border border-edge bg-panel px-2 tabular-nums text-ink placeholder:text-ink3"
                />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-ink3">
              Expires
              <input
                type="date"
                value={form.expiresAt}
                onChange={(event) => setForm({ ...form, expiresAt: event.target.value })}
                className="h-8 rounded-theme border border-edge bg-panel px-2 tabular-nums text-ink"
              />
            </label>
            {form.expiresAt ? (
              <Button
                type="button"
                size="xs"
                variant="quiet"
                onClick={() => setForm({ ...form, expiresAt: '' })}
              >
                Clear date
              </Button>
            ) : null}
          </div>
          <div className="grid gap-1">
            <span className="text-ink3">What the offer includes</span>
            <SuggestionChips
              label="What the offer includes"
              options={OFFER_SHAPES.map((shape) => shape.label)}
              onPick={(label) => {
                const shape = OFFER_SHAPES.find((item) => item.label === label);
                if (shape) setForm(withShape(form, shape.without));
              }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="xs" variant="quiet" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="submit" size="xs" variant="primary" disabled={saving}>
              {offer ? 'Save changes' : 'Save linked offer'}
            </Button>
          </div>
        </form>
      ) : offer ? (
        <div className="grid grid-cols-3 gap-2">
          <div>
            <div className="text-ink3">Base</div>
            <div className="font-semibold tabular-nums text-ink">
              {formatMoney(offer.baseSalary, offer.currency || 'USD', {
                compact: false,
                maxFractionDigits: 0,
              })}
            </div>
          </div>
          <div>
            <div className="text-ink3">Recurring/yr</div>
            <div className="font-semibold tabular-nums text-ink">
              {formatMoney(offer.recurringTotalComp, offer.currency || 'USD', {
                compact: false,
                maxFractionDigits: 0,
              })}
            </div>
          </div>
          <div>
            <div className="text-ink3">Year-1 total</div>
            <div className="font-semibold tabular-nums text-good">
              {formatMoney(offer.year1TotalComp, offer.currency || 'USD', {
                compact: false,
                maxFractionDigits: 0,
              })}
            </div>
          </div>
          {offer.expiresAt ? (
            <div className="col-span-3 text-ink3">
              Expires{' '}
              <span className="font-medium tabular-nums text-ink2">
                {offer.expiresAt.slice(0, 10)}
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-ink3">Log the numbers to see a counter-offer plan.</p>
      )}

      {offer && playbookOpen ? (
        <PipelineDialog
          title={`Counter-offer plan · ${offer.companyName}`}
          description={`${offer.roleTitle}: targets set against market pay for the role.`}
          icon={HandshakeIcon}
          onClose={() => setPlaybookOpen(false)}
          className="max-w-2xl"
        >
          <div className="jobs-dialog__body">
            <NegotiationPlanContent
              companyName={offer.companyName}
              roleTitle={offer.roleTitle}
              baseSalary={offer.baseSalary}
              bonusPct={offer.annualBonusPct}
              signOnBonus={offer.signOnBonus}
              equityTotal={offer.equityTotal}
              equityVestYears={offer.equityVestYears}
              currency={offer.currency || 'USD'}
            />
          </div>
        </PipelineDialog>
      ) : null}
    </div>
  );
}
