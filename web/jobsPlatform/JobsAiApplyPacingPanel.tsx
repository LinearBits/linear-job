import { useCallback, useEffect, useRef, useState } from 'react';
import { GaugeIcon, Loader2Icon, RefreshCwIcon, RotateCcwIcon, SaveIcon } from 'lucide-react';
import { cn } from '@linearbits/shared/ui/cn';
import {
  btnCls,
  ErrorRetry,
  inputCls,
  primaryBtnCls,
  useAdminModulePermission,
  useUnsavedChangesWarning,
  useGuardedAction,
  useToast,
} from './host';
import {
  clearAIApplyCooldown,
  fetchAIApplyPacing,
  saveAIApplyPacing,
  type PacingConfig,
  type PacingMode,
  type PacingModeLimits,
  type PacingSitePolicy,
  type SiteCooldown,
} from './adminAiApplyPacingApi';

const MODES: { id: PacingMode; label: string }[] = [
  { id: 'manual', label: 'Manual' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'auto', label: 'Automatic' },
];

const MODE_FIELDS: { key: keyof Omit<PacingModeLimits, 'mode'>; label: string; max: number }[] = [
  { key: 'dailyMax', label: 'Per day', max: 500 },
  { key: 'hourlyMax', label: 'Per hour', max: 120 },
  { key: 'perSiteDailyMax', label: 'Per employer / day', max: 50 },
  { key: 'minGapSeconds', label: 'Gap (s)', max: 3600 },
  { key: 'queueMax', label: 'Queue size', max: 2000 },
];

const SITE_FIELDS: { key: keyof PacingSitePolicy; label: string; hint: string; max: number }[] = [
  {
    key: 'siteMinGapSeconds',
    label: 'Gap at one employer (s)',
    hint: 'Across every customer.',
    max: 3600,
  },
  {
    key: 'siteMaxRunning',
    label: 'Open runs per employer',
    hint: 'Across every customer.',
    max: 500,
  },
  {
    key: 'providerMaxRunning',
    label: 'Open runs per ATS',
    hint: 'Greenhouse, Lever, Workday…',
    max: 5000,
  },
  {
    key: 'captchaCooldownMins',
    label: 'CAPTCHA rest (min)',
    hint: 'Doubles per strike in a day.',
    max: 1440,
  },
  { key: 'maxCooldownMins', label: 'Longest rest (min)', hint: 'Cap for doubling.', max: 10080 },
];

export function clampPacingNumber(raw: string, max: number, fallback = 0): number {
  const trimmed = raw.trim();
  if (trimmed === '') return 0;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) {
    const safeFallback = Number.isFinite(fallback) ? fallback : 0;
    return Math.max(0, Math.min(max, Math.round(safeFallback)));
  }
  return Math.max(0, Math.min(max, Math.round(n)));
}

function sanitizePacingConfig(cfg: PacingConfig): PacingConfig {
  const modes = { ...cfg.modes };
  for (const m of MODES) {
    const cur = modes[m.id];
    if (!cur) continue;
    const next = { ...cur };
    for (const f of MODE_FIELDS) {
      const v = next[f.key];
      next[f.key] = Number.isFinite(v) ? Math.max(0, Math.min(f.max, Math.round(v))) : 0;
    }
    modes[m.id] = next;
  }
  const site = { ...cfg.site };
  for (const f of SITE_FIELDS) {
    const v = site[f.key];
    site[f.key] = Number.isFinite(v) ? Math.max(0, Math.min(f.max, Math.round(v))) : 0;
  }
  return { modes, site };
}

function NumberField({
  label,
  value,
  max,
  hint,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  hint?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const safeValue = Number.isFinite(value) ? value : 0;
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[12px] font-medium text-ink2">{label}</span>
      <input
        type="number"
        min={0}
        max={max}
        disabled={disabled}
        className={cn(inputCls, 'tabular-nums')}
        value={safeValue}
        onChange={(e) =>
          onChange(
            e.target.validity?.badInput
              ? safeValue
              : clampPacingNumber(e.target.value, max, safeValue),
          )
        }
      />
      {hint ? <span className="text-[12px] text-ink3">{hint}</span> : null}
    </label>
  );
}

/** Platform AI Apply pacing: per-mode limits, cross-customer site policy, resting sites. */
export function JobsAiApplyPacingPanel() {
  const { toast } = useToast();
  const canManage = useAdminModulePermission('config', 'manage');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<PacingConfig | null>(null);
  const [defaults, setDefaults] = useState<PacingConfig | null>(null);
  const [cooldowns, setCooldowns] = useState<SiteCooldown[]>([]);
  const [dirty, setDirty] = useState(false);
  // Bumped by every edit, so a save only adopts the server's copy when nothing
  // was typed while it was in flight.
  const editsRef = useRef(0);
  const guardAction = useGuardedAction();
  useUnsavedChangesWarning(canManage && dirty);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const res = await fetchAIApplyPacing();
    setLoading(false);
    if (!res.ok) {
      setLoadError(res.error || 'Could not load AI Apply pacing.');
      toast('Could not load AI Apply pacing', 'bad');
      return;
    }
    editsRef.current += 1;
    setDraft(sanitizePacingConfig(res.data.config));
    setDefaults(sanitizePacingConfig(res.data.defaults));
    setCooldowns(res.data.cooldowns ?? []);
    setDirty(false);
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const setMode = (mode: PacingMode, key: keyof Omit<PacingModeLimits, 'mode'>, value: number) => {
    setDraft((prev) =>
      prev
        ? { ...prev, modes: { ...prev.modes, [mode]: { ...prev.modes[mode], [key]: value } } }
        : prev,
    );
    editsRef.current += 1;
    setDirty(true);
  };
  const setSite = (key: keyof PacingSitePolicy, value: number) => {
    setDraft((prev) => (prev ? { ...prev, site: { ...prev.site, [key]: value } } : prev));
    editsRef.current += 1;
    setDirty(true);
  };

  const save = async () => {
    if (!draft) return;
    const submitted = editsRef.current;
    setSaving(true);
    const res = await saveAIApplyPacing(draft);
    setSaving(false);
    if (!res.ok) {
      toast(res.error || 'Could not save AI Apply pacing', 'bad');
      return;
    }
    setCooldowns(res.data.cooldowns ?? []);
    if (editsRef.current === submitted) {
      setDraft(sanitizePacingConfig(res.data.config));
      setDirty(false);
    }
    toast('AI Apply pacing saved', 'good');
  };

  const clear = async (siteKey: string) => {
    const res = await clearAIApplyCooldown(siteKey);
    if (!res.ok) {
      toast(res.error || 'Could not lift the rest', 'bad');
      return;
    }
    setCooldowns((prev) => prev.filter((c) => c.siteKey !== siteKey));
    toast(`${siteKey} may receive applications again`, 'good');
  };

  if (loading && !draft) {
    return (
      <div className="flex h-32 items-center justify-center gap-2 text-xs text-ink3">
        <Loader2Icon className="size-4 animate-spin" aria-hidden />
        Loading AI Apply pacing…
      </div>
    );
  }
  if (!draft) {
    return (
      <section aria-label="AI Apply pacing" className="border-t border-edge pt-6">
        <ErrorRetry
          message={loadError || 'Could not load AI Apply pacing.'}
          onRetry={() => void load()}
        />
      </section>
    );
  }

  return (
    <section aria-label="AI Apply pacing" className="space-y-4 border-t border-edge pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-base font-semibold text-ink">
            <GaugeIcon className="size-4 text-ink3" aria-hidden />
            AI Apply pacing
          </h2>
          <p className="mt-0.5 max-w-2xl text-xs text-ink3">
            Every application leaves from the shared apply domain. These limits keep any one
            employer from seeing a burst. Candidates can only set a lower daily limit.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            tabIndex={0}
            type="button"
            className={btnCls}
            onClick={() => guardAction(() => void load())}
            disabled={loading}
          >
            <RefreshCwIcon className={cn('size-3.5', loading && 'animate-spin')} aria-hidden />
            Refresh
          </button>
          {canManage && defaults ? (
            <button
              tabIndex={0}
              type="button"
              className={btnCls}
              disabled={saving}
              onClick={() => {
                setDraft(defaults);
                editsRef.current += 1;
                setDirty(true);
              }}
            >
              <RotateCcwIcon className="size-3.5" aria-hidden />
              Defaults
            </button>
          ) : null}
          {canManage ? (
            <button
              tabIndex={0}
              type="button"
              className={primaryBtnCls}
              disabled={!dirty || saving}
              onClick={() => void save()}
            >
              {saving ? (
                <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <SaveIcon className="size-3.5" aria-hidden />
              )}
              Save pacing
            </button>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-edge">
        <table className="w-full min-w-[36rem] text-xs">
          <thead className="bg-panel text-start text-ink3">
            <tr>
              <th className="px-3 py-2 font-medium">Mode</th>
              {MODE_FIELDS.map((f) => (
                <th key={f.key} className="px-3 py-2 font-medium">
                  {f.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODES.map((m) => (
              <tr key={m.id} className="border-t border-edge">
                <th scope="row" className="px-3 py-2 text-start font-medium text-ink">
                  {m.label}
                </th>
                {MODE_FIELDS.map((f) => {
                  const rawVal = draft.modes[m.id]?.[f.key];
                  const safeVal =
                    typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : 0;
                  return (
                    <td key={f.key} className="px-2 py-1.5">
                      <input
                        type="number"
                        min={0}
                        max={f.max}
                        disabled={!canManage || saving}
                        aria-label={`${m.label} ${f.label}`}
                        className={cn(inputCls, 'w-24 tabular-nums')}
                        value={safeVal}
                        onChange={(e) =>
                          setMode(
                            m.id,
                            f.key,
                            e.target.validity?.badInput
                              ? safeVal
                              : clampPacingNumber(e.target.value, f.max, safeVal),
                          )
                        }
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {SITE_FIELDS.map((f) => (
          <NumberField
            key={f.key}
            label={f.label}
            hint={f.hint}
            max={f.max}
            disabled={!canManage || saving}
            value={draft.site[f.key]}
            onChange={(value) => setSite(f.key, value)}
          />
        ))}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-ink">Employers resting now</h3>
        {cooldowns.length === 0 ? (
          <p className="text-xs text-ink3">No employer site has pushed back recently.</p>
        ) : (
          <ul className="divide-y divide-edge rounded-lg border border-edge">
            {cooldowns.map((c) => (
              <li key={c.siteKey} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
                <span className="min-w-0 flex-1 truncate font-mono text-ink">{c.siteKey}</span>
                <span className="text-ink3">
                  {c.reason} · {c.strikes} strike{c.strikes === 1 ? '' : 's'} · until{' '}
                  {new Date(c.until).toLocaleString()}
                </span>
                {canManage ? (
                  <button
                    tabIndex={0}
                    type="button"
                    className={btnCls}
                    disabled={saving}
                    onClick={() => void clear(c.siteKey)}
                  >
                    Lift rest
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
