import type { AIApplyConsent, AIApplySettings } from './aiApplyApi';
import { SettingsRow } from './AIApplySettingsUI';

function consentWhen(consent: AIApplyConsent): string {
  const at = Date.parse(consent.at);
  return Number.isFinite(at)
    ? new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : 'an unknown time';
}

export function consentRecordText(settings: Pick<AIApplySettings, 'enabled' | 'consent'>): string {
  const consent = settings.consent;
  if (!consent) {
    return settings.enabled
      ? 'Not recorded yet. Saving any AI Apply setting records it.'
      : 'Recorded when you turn AI Apply on.';
  }
  const who = consent.actor === 'admin' ? 'an admin on your behalf' : 'you';
  return `Turned on ${consentWhen(consent)} by ${who}, under terms ${consent.version}.`;
}

export function AIApplyReviewSettings({ settings }: { settings: AIApplySettings }) {
  return (
    <>
      <SettingsRow
        label="Review before submission"
        description="AI Apply pauses for new or changed drafts. When you queue a job, it can submit using your approved answers and selected résumé."
      />
      <SettingsRow label="Your consent record" description={consentRecordText(settings)} />
    </>
  );
}
