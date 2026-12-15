import { APPLY_CARDS } from '@jobs/jobsPaths';
import { ExtensionPanel } from '@jobs/shell/hub/shared/ExtensionPanel';
import { useScrollToHashCard } from './ApplyCard';
import { SettingsBlock, SettingsSection } from './ai-apply/AIApplySettingsUI';
import { ApplyPreferencesPanel } from './preferences/ApplyPreferencesPanel';

/**
 * AI Apply › Setup sections owned outside the AI Apply engine: what the match
 * deck looks for, and the Job Companion extension's install links and keys.
 * `section` renders just one, so Setup can place each in its column.
 */
export function ApplySettingsPage({ section }: { section?: 'preferences' | 'extension' }) {
  useScrollToHashCard(section === undefined);
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {section !== 'extension' ? (
        <SettingsSection
          id={APPLY_CARDS.preferences.id}
          title="Match preferences"
          help="Roles, places, match floor and daily cap for your match deck."
        >
          <SettingsBlock className="py-3.5">
            <ApplyPreferencesPanel />
          </SettingsBlock>
        </SettingsSection>
      ) : null}
      {section !== 'preferences' ? (
        <div
          id={APPLY_CARDS.extension.id}
          tabIndex={-1}
          className="min-w-0 scroll-mt-24 @4xl/settings:scroll-mt-3"
        >
          <ExtensionPanel aiApply />
        </div>
      ) : null}
    </div>
  );
}
