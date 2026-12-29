import { useState, type ReactNode } from 'react';
import {
  OfferCounterScriptPanel,
  OfferSharePanel,
  OfferTakeHomePanel,
  OfferVestingPanel,
  type StudioOfferInput,
} from './OfferCompStudioTabs';

type StudioTab = 'vesting' | 'takehome' | 'script' | 'share';

const TABS: readonly { id: StudioTab; label: string }[] = [
  { id: 'vesting', label: 'Vesting timeline' },
  { id: 'takehome', label: 'Net take-home (est.)' },
  { id: 'script', label: 'Counter-offer script' },
  { id: 'share', label: 'Share snapshot' },
];

export function OfferStudioWorkbench({
  offers,
  currency,
  negotiationSlot,
}: {
  offers: StudioOfferInput[];
  currency: string;
  negotiationSlot?: ReactNode;
}) {
  const [tab, setTab] = useState<StudioTab>('vesting');
  const [playbookOpen, setPlaybookOpen] = useState(false);
  return (
    <section aria-label="Offer analysis studio" className="jobs-studio-surface mt-4 grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--jobs-hairline)] pb-2.5">
        <div>
          <h3 className="jobs-editorial-title text-xl text-ink">Compensation studio</h3>
          <p className="text-xs text-ink3">
            Explore 4-year equity vesting, approximate take-home pay, counter-offer drafts, and
            revocable share links.
          </p>
        </div>
        <div role="tablist" aria-label="Compensation tools" className="flex flex-wrap gap-1.5">
          {TABS.map((item) => {
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                type="button"
                tabIndex={0}
                aria-selected={selected}
                onClick={() => setTab(item.id)}
                className={selected ? 'jobs-btn-hue' : 'jobs-btn-soft'}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
      <div role="tabpanel">
        {tab === 'vesting' ? (
          <OfferVestingPanel offers={offers} currency={currency} />
        ) : tab === 'takehome' ? (
          <OfferTakeHomePanel offers={offers} currency={currency} />
        ) : tab === 'script' ? (
          <div className="grid gap-3">
            <OfferCounterScriptPanel offers={offers} currency={currency} />
            {negotiationSlot ? (
              <div className="border-t border-[var(--jobs-hairline)] pt-3">
                <button
                  type="button"
                  tabIndex={0}
                  onClick={() => setPlaybookOpen((v) => !v)}
                  className="jobs-btn-soft"
                >
                  {playbookOpen ? 'Hide negotiation playbook' : 'Open negotiation playbook'}
                </button>
                {playbookOpen ? (
                  <div className="mt-2.5 rounded-xl border border-edge bg-[var(--jobs-linen)] p-3">
                    {negotiationSlot}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <OfferSharePanel offers={offers} currency={currency} />
        )}
      </div>
    </section>
  );
}
