import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIcon,
  AlertTriangleIcon,
  BotIcon,
  KeyIcon,
  Loader2Icon,
  RefreshCwIcon,
  SaveIcon,
  ShieldAlertIcon,
  SparklesIcon,
} from 'lucide-react';
import { cn } from '@linearbits/shared/ui/cn';
import {
  btnCls,
  primaryBtnCls,
  useUnsavedChangesWarning,
  useAdminModulePermission,
  useGuardedAction,
  useToast,
} from './host';
import {
  fetchAdminAIProviders,
  updateAdminAIProviders,
  type AdminAISettingsResponse,
} from './adminAiProvidersApi';

export function JobsAiProvidersPanel() {
  const { toast } = useToast();
  // Reading needs config view rights; switching providers needs manage rights.
  const canManage = useAdminModulePermission('config', 'manage');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<AdminAISettingsResponse | null>(null);

  // Form draft
  const [disabledProviders, setDisabledProviders] = useState<string[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const guardAction = useGuardedAction();
  useUnsavedChangesWarning(isDirty);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetchAdminAIProviders();
    setLoading(false);
    if (!res.ok) {
      toast('Failed to load AI provider settings', 'bad');
      return;
    }
    setData(res.data);
    setDisabledProviders(res.data.disabledProviders ?? []);
    setIsDirty(false);
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleProvider = (providerId: string) => {
    setDisabledProviders((prev) => {
      const next = prev.includes(providerId)
        ? prev.filter((id) => id !== providerId)
        : [...prev, providerId];
      setIsDirty(true);
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    // The server ignores platformFallbackEnabled now; send back what it stored.
    const res = await updateAdminAIProviders({
      platformFallbackEnabled: data?.platformFallbackEnabled ?? false,
      disabledProviders,
    });
    setSaving(false);
    if (!res.ok) {
      toast(res.error || 'Failed to update AI provider settings', 'bad');
      return;
    }
    setData(res.data);
    setDisabledProviders(res.data.disabledProviders ?? []);
    setIsDirty(false);
    toast('AI provider settings saved', 'good');
  };

  if (!data) {
    if (loading) {
      return (
        <div className="flex h-64 items-center justify-center gap-2 text-ink3 text-xs">
          <Loader2Icon className="size-4 animate-spin" />
          Loading AI provider settings…
        </div>
      );
    }
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 text-center text-xs text-ink3">
        <AlertTriangleIcon className="size-6 text-warn" />
        <p className="font-medium text-ink">Failed to load AI provider settings</p>
        <button tabIndex={0} type="button" className={btnCls} onClick={() => void load()}>
          <RefreshCwIcon className="size-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const stats = data.stats;
  const usage24h = stats.usage24h;

  return (
    <div className="space-y-6">
      {/* Top action header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-edge pb-4">
        <div>
          <h1 className="text-base font-semibold text-ink">AI Provider Controls & Adoption</h1>
          <p className="mt-0.5 text-xs text-ink3">
            Manage Bring-Your-Own-AI (BYOK) provider availability and view real-time adoption.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            tabIndex={loading || saving ? -1 : 0}
            type="button"
            className={btnCls}
            onClick={() => guardAction(() => void load())}
            disabled={loading || saving}
            title="Refresh AI stats"
          >
            <RefreshCwIcon className={cn('size-3.5', loading && 'animate-spin')} />
            Refresh
          </button>
          {canManage ? (
            <button
              tabIndex={!isDirty || saving ? -1 : 0}
              type="button"
              className={primaryBtnCls}
              onClick={() => void handleSave()}
              disabled={!isDirty || saving}
            >
              {saving ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <SaveIcon className="size-3.5" />
              )}
              Save changes
            </button>
          ) : null}
        </div>
      </div>

      {/* 24h Activity summary cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-edge bg-panel2/50 p-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink3">
            <ActivityIcon className="size-3.5 text-brand" />
            24h AI Invocations
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-ink">
            {usage24h?.totalCalls ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-edge bg-panel2/50 p-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink3">
            <ShieldAlertIcon className="size-3.5 text-warn" />
            24h Error Rate
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-ink">
            {usage24h && usage24h.totalCalls > 0
              ? `${Math.round((usage24h.totalErrors / usage24h.totalCalls) * 100)}%`
              : '0%'}
          </div>
        </div>
        <div className="rounded-lg border border-edge bg-panel2/50 p-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink3">
            <BotIcon className="size-3.5 text-accent" />
            Members with keys
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-ink">
            {stats.totalProfilesWithKeys}
          </div>
        </div>
        <div className="rounded-lg border border-edge bg-panel2/50 p-3">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink3">
            <KeyIcon className="size-3.5 text-good" />
            Total Configured Keys
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-ink">
            {Object.values(stats.byProvider).reduce((sum, count) => sum + count, 0)}
          </div>
        </div>
      </div>

      {/* Platform AI policy (read-only) */}
      <div className="rounded-xl border border-edge bg-panel p-5">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2">
            <SparklesIcon className="size-4 text-brand" />
            <h2 className="text-sm font-semibold text-ink">Platform AI is staff-only</h2>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-ink3">
            The platform AI keys (the Railway environment variables) are reserved for the owner and
            admins. Members bring their own key (BYOK) in Settings → AI to polish résumés, run AI
            edits, write cover letters, and use AI Apply; without one, AI tools stay off for them
            and no platform tokens are spent.
          </p>
        </div>
      </div>

      {/* Allowed Providers Grid */}
      <div className="rounded-xl border border-edge bg-panel p-5">
        <div className="mb-4">
          <h2 className="text-sm font-semibold text-ink">Supported AI Providers</h2>
          <p className="mt-0.5 text-xs text-ink3">
            Enable or disable specific LLM providers. Disabled providers cannot be connected or used
            by learners.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(data.catalog ?? []).map((provider) => {
            const isDisabled = disabledProviders.includes(provider.id);
            const keyCount = stats?.byProvider?.[provider.id] ?? 0;
            const callCount = usage24h?.byProvider?.[provider.id]?.calls ?? 0;
            return (
              <div
                key={provider.id}
                className={cn(
                  'flex flex-col justify-between rounded-lg border p-3.5 transition-colors',
                  isDisabled ? 'border-edge bg-panel2/30 opacity-70' : 'border-edge bg-panel2/70',
                )}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-ink">{provider.label}</span>
                      <p className="mt-0.5 text-[12px] text-ink3">{provider.description}</p>
                    </div>
                    <label className="relative inline-flex cursor-pointer items-center">
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={`Let members use ${provider.label}`}
                        className="sr-only peer"
                        checked={!isDisabled}
                        // A switch flipped mid-save was overwritten by the response.
                        disabled={saving || !canManage}
                        onChange={() => toggleProvider(provider.id)}
                      />
                      <div className="h-5 w-9 rounded-full bg-edge peer-checked:bg-good peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)] peer-focus-visible:ring-offset-1 after:absolute after:top-[2px] after:left-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:after:translate-x-full"></div>
                    </label>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-edge/60 pt-2 text-[12px] text-ink3">
                  <span>{isDisabled ? 'Disabled' : 'Enabled'}</span>
                  <span className="tabular-nums">
                    {keyCount} {keyCount === 1 ? 'key' : 'keys'} · {callCount}{' '}
                    {callCount === 1 ? 'call' : 'calls'} in 24h
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
