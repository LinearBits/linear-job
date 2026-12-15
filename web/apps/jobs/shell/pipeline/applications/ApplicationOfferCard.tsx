import { useEffect, useState } from 'react';
import { Award, Copy, Handshake, Plus, TrendingUp } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  buildNegotiationPlan,
  createJobOffer,
  getApplicationOffer,
  type JobOfferRecord,
  type NegotiationPlan,
} from '@jobs/shell/jobs/data/featuresApi';
import { formatMoney } from '@jobs/lib/format';
import { PipelineDialog } from '../PipelineDialog';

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
            placeholder="e.g. 220000"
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
            placeholder="e.g. 235000"
            className="h-8 w-40 rounded-theme border border-edge bg-panel px-2.5 text-ink"
          />
        </label>
        <Button
          size="xs"
          variant="primary"
          disabled={loading || baseSalary <= 0}
          onClick={() => void generate(Number(competingOffer) || 0, Number(targetTotal) || 0)}
        >
          <TrendingUp className="h-3 w-3" aria-hidden />
          {loading ? 'Recalculating…' : 'Update counter anchors'}
        </Button>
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
                    <Copy className="h-3 w-3" aria-hidden />
                    Copy script
                  </Button>
                </div>
                <div className="text-[11px] text-ink3">Subject: {s.subject}</div>
                <pre className="whitespace-pre-wrap font-sans text-ink2">{s.body}</pre>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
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
  const [logging, setLogging] = useState(false);
  const [playbookOpen, setPlaybookOpen] = useState(false);
  const [baseSalary, setBaseSalary] = useState('');
  const [bonusPct, setBonusPct] = useState('10');
  const [signOn, setSignOn] = useState('');
  const [equityTotal, setEquityTotal] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoadFailed(false);
    getApplicationOffer(applicationId).then(setOffer, () => setLoadFailed(true));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId]);

  const handleSaveOffer = async () => {
    const base = Math.round(Number(baseSalary) || 0);
    if (base <= 0) {
      push('Enter base salary to log the offer.', 'bad');
      return;
    }
    setSaving(true);
    const res = await createJobOffer({
      applicationId,
      companyName: companyName || 'Company',
      roleTitle: roleTitle || 'Role',
      currency: 'USD',
      baseSalary: base,
      annualBonusPct: Number(bonusPct) || 0,
      signOnBonus: Math.round(Number(signOn) || 0),
      equityTotal: Math.round(Number(equityTotal) || 0),
      equityVestYears: 4,
      status: 'negotiating',
    });
    setSaving(false);
    if (!res.ok || !res.data?.offer) {
      push(res.ok ? 'Could not log offer.' : res.error || 'Could not log offer.', 'bad');
      return;
    }
    setOffer(res.data.offer);
    setLogging(false);
    push('Offer saved and linked to application.', 'good');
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
          <Award className="h-4 w-4 text-good" aria-hidden />
          {offer ? 'Offer numbers' : 'Offer'}
        </span>
        {offer ? (
          <Button size="xs" variant="primary" onClick={() => setPlaybookOpen(true)}>
            <Handshake className="h-3 w-3" aria-hidden />
            Counter-offer plan
          </Button>
        ) : canWrite ? (
          <Button size="xs" variant="quiet" onClick={() => setLogging((v) => !v)}>
            <Plus className="h-3 w-3" aria-hidden />
            Log offer numbers
          </Button>
        ) : null}
      </div>

      {offer ? (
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
        </div>
      ) : logging ? (
        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <input
              type="number"
              placeholder="Base ($)"
              value={baseSalary}
              onChange={(e) => setBaseSalary(e.target.value)}
              className="h-8 rounded-theme border border-edge bg-panel px-2 text-ink"
            />
            <input
              type="number"
              placeholder="Bonus %"
              value={bonusPct}
              onChange={(e) => setBonusPct(e.target.value)}
              className="h-8 rounded-theme border border-edge bg-panel px-2 text-ink"
            />
            <input
              type="number"
              placeholder="Sign-on ($)"
              value={signOn}
              onChange={(e) => setSignOn(e.target.value)}
              className="h-8 rounded-theme border border-edge bg-panel px-2 text-ink"
            />
            <input
              type="number"
              placeholder="4y Equity ($)"
              value={equityTotal}
              onChange={(e) => setEquityTotal(e.target.value)}
              className="h-8 rounded-theme border border-edge bg-panel px-2 text-ink"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button size="xs" variant="quiet" onClick={() => setLogging(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              variant="primary"
              disabled={saving}
              onClick={() => void handleSaveOffer()}
            >
              Save linked offer
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-ink3">Log the numbers to see a counter-offer plan.</p>
      )}

      {offer && playbookOpen ? (
        <PipelineDialog
          title={`Counter-offer plan · ${offer.companyName}`}
          description={`${offer.roleTitle}: targets set against market pay for the role.`}
          icon={Handshake}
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
