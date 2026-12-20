import type { AIApplyConsent, AIApplySettings, AIApplySettingsPatch } from './aiApplyApi';
import { SettingsRow, SettingsSwitch } from './AIApplySettingsUI';

const REVIEW_LABEL = 'Review answers before Submit';

/** Review before Submit: on unless the candidate turned it off (a missing value reads as on). */
export function reviewBeforeSubmitOn(settings: Pick<AIApplySettings, 'reviewBeforeSubmit'>) {
  return settings.reviewBeforeSubmit !== false;
}

function consentWhen(consent: AIApplyConsent): string {
  const at = Date.parse(consent.at);
  return Number.isFinite(at)
    ? new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : 'an unknown time';
}

/** The record of AI Apply being turned on, in plain words. */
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

/**
 * Setup › Automation rows for the candidate's controls over submission: the
 * review-before-Submit hold and the consent record behind AI Apply being on.
 */
export function AIApplyReviewSettings({
  settings,
  disabled,
  onSettings,
}: {
  settings: AIApplySettings;
  disabled: boolean;
  onSettings: (patch: AIApplySettingsPatch) => void;
}) {
  const reviewOn = reviewBeforeSubmitOn(settings);
  return (
    <>
      <SettingsRow
        label={REVIEW_LABEL}
        inline
        help="When AI Apply drafts a written answer (with AI or from a template) or AI writes your cover letter, it stops before Submit and waits for you to approve or edit it. Letters you wrote or edited, and answers from your profile and Answer Library, go through as they are."
        description={
          reviewOn
            ? 'On (recommended, and the default). Nothing AI wrote is sent until you approve it.'
            : 'Off. AI-written answers are submitted without asking you first.'
        }
      >
        <SettingsSwitch
          checked={reviewOn}
          disabled={disabled}
          label={REVIEW_LABEL}
          onChange={(reviewBeforeSubmit) => onSettings({ reviewBeforeSubmit })}
        />
      </SettingsRow>
      <SettingsRow label="Your consent record" description={consentRecordText(settings)} />
    </>
  );
}
