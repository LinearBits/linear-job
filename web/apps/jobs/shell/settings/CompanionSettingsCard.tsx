import { ArrowRightIcon, PuzzleIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { APPLY_CARDS } from '@jobs/jobsPaths';
import { ExtensionPanel } from '@jobs/shell/hub/shared/ExtensionPanel';
import { companionConnectionIssue } from '@jobs/shell/hub/shared/companionConnectionIssue';
import { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { SettingsCard } from './SettingsCard';

export function CompanionSettingsCard({ aiApply }: { aiApply: boolean }) {
  if (aiApply) return <CompanionSetupLink />;
  return (
    <div id={APPLY_CARDS.extension.id} tabIndex={-1} className="min-w-0 scroll-mt-3">
      <ExtensionPanel />
    </div>
  );
}

function CompanionSetupLink() {
  const { state } = useCompanionBridge();
  const issue = companionConnectionIssue(state);
  return (
    <SettingsCard
      id={APPLY_CARDS.extension.id}
      icon={<PuzzleIcon />}
      title="Job Companion"
      lede="Save jobs from employer sites and fill applications in your browser."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-[min(100%,12rem)] flex-1 text-xs text-ink2">
          {issue?.detail ??
            (state.connected
              ? 'This browser is connected. Manage paired devices in AI Apply.'
              : 'Install the extension or connect a browser in AI Apply.')}
        </p>
        <Link to={APPLY_CARDS.extension.to} className="jobs-btn-soft">
          Companion setup
          <ArrowRightIcon className="size-3.5" aria-hidden />
        </Link>
      </div>
    </SettingsCard>
  );
}
