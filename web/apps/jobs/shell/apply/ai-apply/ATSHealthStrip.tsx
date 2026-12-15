import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils/cn';
import {
  getAIApplyATSHealth,
  type ATSProviderHealth,
  type SiteCooldownHealth,
} from '@jobs/shell/jobs/data/featuresApi';
import { atsProviderLabel } from './aiApplyHelpers';
import { SettingsBlock, SettingsSection } from './AIApplySettingsUI';

/**
 * Setup › Board reliability: how often AI Apply gets through on each
 * application system over the last 30 days, and any employer site cooling
 * down. Renders nothing until there is history.
 */
export function ATSHealthStrip({ className }: { className?: string }) {
  const [providers, setProviders] = useState<ATSProviderHealth[]>([]);
  const [cooldowns, setCooldowns] = useState<SiteCooldownHealth[]>([]);

  useEffect(() => {
    let active = true;
    void getAIApplyATSHealth()
      .then((res) => {
        if (!active || !res) return;
        setProviders(res.providers ?? []);
        setCooldowns(res.cooldowns ?? []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (providers.length === 0 && cooldowns.length === 0) return null;

  return (
    <SettingsSection
      title="Board reliability"
      help="Share of AI Apply runs that went through on each application system in the last 30 days."
      className={className}
    >
      {providers.length > 0 ? (
        <ul
          aria-label="ATS reliability telemetry"
          className="flex flex-col divide-y divide-[var(--jobs-hairline)]"
        >
          {providers.slice(0, 6).map((p) => {
            const label = p.label || atsProviderLabel(p.atsProvider) || p.atsProvider;
            const tone =
              p.successRate >= 80 ? 'text-good' : p.successRate >= 55 ? 'text-warn' : 'text-bad';
            return (
              <li
                key={p.atsProvider}
                className="flex min-w-0 items-center gap-3 px-3.5 py-2 text-[12px] tabular-nums"
              >
                <span className="min-w-0 flex-1 truncate font-medium text-ink">{label}</span>
                {p.activeCooldownSites > 0 ? (
                  <span className="text-warn">{p.activeCooldownSites} paused</span>
                ) : null}
                {p.avgSeconds ? (
                  <span className="text-ink3">{Math.round(p.avgSeconds)}s avg</span>
                ) : null}
                <span className={cn('w-16 text-right font-medium', tone)}>
                  {Math.round(p.successRate)}% pass
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {cooldowns.length > 0 ? (
        <SettingsBlock>
          <p className="text-[12px] text-ink3">
            <span className="font-medium text-warn">
              {cooldowns.length} site{cooldowns.length === 1 ? '' : 's'} cooling down:
            </span>{' '}
            {cooldowns
              .slice(0, 3)
              .map((c) => `${c.siteKey} (${c.lastReason || 'rate-limited'})`)
              .join(', ')}
            . AI Apply skips them until they are ready.
          </p>
        </SettingsBlock>
      ) : null}
    </SettingsSection>
  );
}
