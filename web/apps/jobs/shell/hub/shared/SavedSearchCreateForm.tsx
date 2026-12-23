import { useId, type RefObject } from 'react';
import { Loader2Icon } from 'lucide-react';
import type { SavedSearchCadence } from '@jobs/shell/jobs/data/jobsApi';
import { CADENCE_OPTIONS, THRESHOLD_OPTIONS } from './savedSearchesHelpers';

interface SavedSearchCreateFormProps {
  name: string;
  onNameChange: (value: string) => void;
  nameInputRef: RefObject<HTMLInputElement | null>;
  cadence: SavedSearchCadence;
  onCadenceChange: (value: SavedSearchCadence) => void;
  threshold: number;
  onThresholdChange: (value: number) => void;
  activeResumeId: string | null | undefined;
  emailAlerts: boolean;
  onEmailAlertsChange: (checked: boolean) => void;
  showPriorityAlerts: boolean;
  canCreateWithPriority: boolean;
  priorityAlerts: boolean;
  onPriorityAlertsChange: (checked: boolean) => void;
  busy: boolean;
  onSubmit: () => void;
}

/** Inline creation controls inside the expanded saved-search drawer. */
export function SavedSearchCreateForm({
  name,
  onNameChange,
  nameInputRef,
  cadence,
  onCadenceChange,
  threshold,
  onThresholdChange,
  activeResumeId,
  emailAlerts,
  onEmailAlertsChange,
  showPriorityAlerts,
  canCreateWithPriority,
  priorityAlerts,
  onPriorityAlertsChange,
  busy,
  onSubmit,
}: SavedSearchCreateFormProps) {
  const thresholdHintId = useId();
  return (
    <form
      aria-label="Save the current search"
      aria-busy={busy}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (!name.trim()) nameInputRef.current?.focus();
        onSubmit();
      }}
    >
      <fieldset disabled={busy} className="min-w-0">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            ref={nameInputRef}
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder="Name this search (e.g. Staff Go, Berlin)"
            required
            className="h-8 flex-1 rounded-lg border border-edge bg-panel px-2.5 text-[length:var(--fs-xs)] text-ink outline-none transition focus:border-[var(--jh-line)] focus:ring-2 focus:ring-[var(--jh-glow)]"
            aria-label="Saved search name"
          />
          <select
            value={cadence}
            onChange={(event) => onCadenceChange(event.target.value as SavedSearchCadence)}
            className="rounded-lg border border-edge bg-panel px-2 py-1.5 text-[length:var(--fs-xs)] text-ink"
            aria-label="Alert cadence"
          >
            {CADENCE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select
            value={threshold}
            onChange={(event) => onThresholdChange(Number(event.target.value))}
            disabled={!activeResumeId}
            aria-describedby={activeResumeId ? undefined : thresholdHintId}
            className="rounded-lg border border-edge bg-panel px-2 py-1.5 text-[length:var(--fs-xs)] text-ink disabled:opacity-50"
            aria-label="Match threshold"
          >
            {THRESHOLD_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        {!activeResumeId ? (
          <p id={thresholdHintId} className="mt-1.5 text-[length:var(--fs-xs)] text-ink3">
            Select a résumé to filter alerts by match score.
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
            <input
              type="checkbox"
              checked={emailAlerts}
              onChange={(event) => onEmailAlertsChange(event.target.checked)}
            />
            Also email me a digest
          </label>
          {showPriorityAlerts ? (
            <label className="inline-flex items-center gap-1.5 text-[length:var(--fs-xs)] text-ink2">
              <input
                type="checkbox"
                checked={canCreateWithPriority && priorityAlerts}
                disabled={!canCreateWithPriority || busy}
                onChange={(event) => onPriorityAlertsChange(event.target.checked)}
              />
              <span>Priority in-app alerts</span>
              {!canCreateWithPriority ? (
                <span className="text-ink3">Available with Instant and in-app delivery.</span>
              ) : null}
            </label>
          ) : null}
          <button
            tabIndex={busy ? -1 : 0}
            type="submit"
            disabled={busy}
            className="jobs-primary-btn inline-flex h-8 items-center gap-1 rounded-lg px-3 text-[length:var(--fs-xs)] font-semibold"
          >
            {busy && (
              <Loader2Icon
                className="size-3.5 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
            )}
            {busy ? 'Saving search…' : 'Save search'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
