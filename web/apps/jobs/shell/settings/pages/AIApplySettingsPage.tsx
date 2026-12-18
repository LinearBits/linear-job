import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Loader2, Plug, RefreshCw, Target } from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import { useEntitlements } from '@/shell/jobsSettingsSeam';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import {
  getAIApplyOverview,
  saveAIApplySettings,
  type AIApplyOverview,
  type AIApplySettingsPatch,
} from '@jobs/shell/apply/ai-apply/aiApplyApi';
import { AIApplyAutomationSection } from '@jobs/shell/apply/ai-apply/AIApplyControlCard';
import { AccountsCard, IdentityCard } from '@jobs/shell/apply/ai-apply/AIApplySetupPanel';
import { BlockedMutesCard } from '@jobs/shell/apply/ai-apply/AIApplyBlockedMutesCard';
import { RejectionPatternsCard } from '@jobs/shell/apply/ai-apply/RejectionPatternsCard';
import { ATSHealthStrip } from '@jobs/shell/apply/ai-apply/ATSHealthStrip';
import { SettingsSection } from '@jobs/shell/apply/ai-apply/AIApplySettingsUI';
import { AIApplyGatedWorkspace } from '@jobs/shell/apply/ai-apply/AIApplySubpanels';
import {
  GuestAccountNotice,
  JobsSettingsPageShell,
  ReadOnlyNote,
  type RelatedSettingsLink,
  type SectionJumpLink,
} from '../SettingsPrimitives';
import { useJobsSettingsEnvironment } from '../settingsContext';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '../settingsPaths';

const SECTIONS: readonly SectionJumpLink[] = [
  { id: 'automation', label: 'Automation' },
  { id: 'apply-identity', label: 'Applies as' },
  { id: 'site-accounts', label: 'Site accounts' },
  { id: 'skip-rules', label: 'Skip rules' },
  { id: 'ats-health', label: 'Board reliability' },
];

const RELATED: readonly RelatedSettingsLink[] = [
  {
    to: JOBS_PATHS.applyAI,
    label: 'AI Apply cockpit',
    description: 'Monitor the live queue, match deck, and application runs.',
    icon: Bot,
  },
  {
    to: jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.matching),
    label: 'Match preferences',
    description: 'Edit target titles, places, salary floor, and daily review cap.',
    icon: Target,
  },
  {
    to: `${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.connections)}#extension`,
    label: 'Job Companion & AI keys',
    description: 'Manage your paired browser extension and connected AI providers.',
    icon: Plug,
  },
];

/**
 * `/jobs/settings/ai-apply`: Single source of truth for AI Apply automation,
 * pacing, portal identity, site accounts, skip rules, and ATS board reliability,
 * sharing components directly with `/jobs/apply/ai?view=setup`.
 */
export function AIApplySettingsPage() {
  const { signedIn, readOnly } = useJobsSettingsEnvironment();
  const { can } = useEntitlements();
  const { push: toast } = useToast();
  const entitled = can('auto_apply');

  const [overview, setOverview] = useState<AIApplyOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!signedIn || !entitled || readOnly) return;
    setLoading(true);
    setError(null);
    try {
      const next = await getAIApplyOverview();
      setOverview(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load AI Apply settings.');
    } finally {
      setLoading(false);
    }
  }, [signedIn, entitled, readOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSettings = async (patch: AIApplySettingsPatch) => {
    if (readOnly || busy) return;
    setBusy('settings');
    try {
      const updated = await saveAIApplySettings(patch);
      setOverview((prev) => (prev ? { ...prev, settings: updated } : prev));
      toast('AI Apply settings saved.', 'good');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save AI Apply settings.', 'bad');
    } finally {
      setBusy(null);
    }
  };

  return (
    <JobsSettingsPageShell
      icon={Bot}
      title="AI Apply"
      description="Automation mode, pacing limits, shared employer portal identity, saved site accounts, skip rules, and board reliability."
      sections={signedIn && entitled && !readOnly ? SECTIONS : undefined}
      relatedLinks={RELATED}
      wide
      actions={
        signedIn ? (
          <>
            {entitled && !readOnly ? (
              <button
                type="button"
                className="jobs-btn-soft"
                disabled={loading}
                onClick={() => void load()}
              >
                <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden />
                <span>Refresh</span>
              </button>
            ) : null}
            <Link to={JOBS_PATHS.applyAI} className="jobs-btn-soft">
              <Bot className="size-3.5" aria-hidden />
              <span>Open AI Apply</span>
            </Link>
          </>
        ) : undefined
      }
    >
      {!signedIn ? (
        <GuestAccountNotice
          icon={<Bot className="h-6 w-6" strokeWidth={1.5} />}
          title="Sign in to configure AI Apply"
          lede="Automation rules, portal credentials, and site accounts belong to your account."
        />
      ) : readOnly ? (
        <ReadOnlyNote>
          AI Apply automation and saved employer portal credentials are private and hidden while
          viewing another account.
        </ReadOnlyNote>
      ) : !entitled ? (
        <AIApplyGatedWorkspace signedIn />
      ) : loading && !overview ? (
        <p role="status" className="inline-flex items-center gap-2 text-xs text-ink3">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading AI Apply settings…
        </p>
      ) : error && !overview ? (
        <JobsInlineError message={error} onRetry={() => void load()} />
      ) : overview ? (
        <div className="flex min-w-0 flex-col gap-5">
          {error ? <JobsInlineError message={error} onRetry={() => void load()} /> : null}
          <AIApplyAutomationSection
            overview={overview}
            busy={busy}
            onSettings={(patch) => void handleSettings(patch)}
          />
          <IdentityCard overview={overview} onChanged={() => void load()} />
          <AccountsCard
            accounts={overview.accounts}
            hasSharedPassword={Boolean(
              overview.identity.hasCustomPassword && !overview.identity.sharedPasswordWeak,
            )}
            secretsReady={overview.identity.secretsReady}
            onChanged={() => void load()}
          />
          <SettingsSection
            id="skip-rules"
            title="Skip rules"
            help="AI Apply and Autopick skip or score down jobs that match these. Declines teach it; you can add your own."
          >
            <RejectionPatternsCard />
            <BlockedMutesCard onChanged={() => void load()} />
          </SettingsSection>
          <div id="ats-health" tabIndex={-1} className="min-w-0 scroll-mt-6">
            <ATSHealthStrip />
          </div>
        </div>
      ) : null}
    </JobsSettingsPageShell>
  );
}
