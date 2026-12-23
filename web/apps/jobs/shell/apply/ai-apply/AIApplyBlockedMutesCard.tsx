import { useState, type FormEvent } from 'react';
import { Loader2Icon, PlusIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { AccountMutesSection } from '@jobs/shell/hub/job-search/AccountMutesSection';
import { upsertJobMute } from '@jobs/shell/jobs/data/featuresApi';
import { APPLY_BTN_SOFT, APPLY_INPUT } from '../applyUi';
import { errorText } from './aiApplyHelpers';
import { SettingsBlock } from './AIApplySettingsUI';

/** Muted roles and companies, plus a title keyword to mute. */
export function BlockedMutesCard({ onChanged }: { onChanged: () => void }) {
  const [keyword, setKeyword] = useState('');
  const [saving, setSaving] = useState(false);
  const [muteError, setMuteError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const handleAddKeyword = async (event: FormEvent) => {
    event.preventDefault();
    const targetValue = keyword.trim();
    if (targetValue.length < 2 || saving) {
      setMuteError('Enter 2–80 characters for a title keyword mute.');
      return;
    }
    setSaving(true);
    setMuteError('');
    try {
      const res = await upsertJobMute({
        kind: 'keyword',
        targetValue,
        reason: 'Blocked from AI Apply setup',
      });
      if (!res.ok) {
        setMuteError(res.error || 'Could not add keyword mute.');
        return;
      }
      setKeyword('');
      setRefreshKey((k) => k + 1);
      onChanged();
    } catch (err) {
      setMuteError(errorText(err, 'Could not add keyword mute.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsBlock className="px-0 pb-2.5">
      <p className="px-3.5 text-[12px] font-medium text-ink2">Muted roles and companies</p>
      <AccountMutesSection
        key={refreshKey}
        onChanged={() => {
          setRefreshKey((k) => k + 1);
          onChanged();
        }}
      />
      <form
        onSubmit={(e) => void handleAddKeyword(e)}
        className="flex flex-wrap items-center gap-1.5 px-3.5"
      >
        <input
          type="text"
          aria-label="Mute title keyword"
          placeholder="Mute a title keyword, e.g. Intern"
          value={keyword}
          maxLength={80}
          disabled={saving}
          onChange={(e) => setKeyword(e.target.value)}
          className={cn(APPLY_INPUT, 'h-8 min-w-0 flex-1')}
        />
        <button
          tabIndex={0}
          type="submit"
          disabled={saving || keyword.trim().length < 2}
          className={APPLY_BTN_SOFT}
        >
          {saving ? (
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <PlusIcon className="size-3.5" aria-hidden />
          )}
          Mute keyword
        </button>
      </form>
      {muteError ? (
        <p role="alert" className="px-3.5 text-[length:var(--fs-2xs)] text-bad">
          {muteError}
        </p>
      ) : null}
    </SettingsBlock>
  );
}
