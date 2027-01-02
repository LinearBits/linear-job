import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { platformFetchStatus } from '@linearbits/shared/api/client';
import { Btn, FormCard, FormCardContent, FormCardFooter, FormCardHeader } from '@linearbits/sdk/ui';
import { useAuthOptional } from '@/platform/session/authContext';
import { humanizeRequestError } from '@/shell/auth/humanizeRequestError';

type Cadence = 'immediate' | 'daily' | 'weekly' | 'off';

interface JobsNotificationPreference {
  event: string;
  channel: string;
  cadence: Cadence;
  enabled: boolean;
  timezone: string;
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
  [key: string]: unknown;
}

const EVENT_LABELS: Record<string, string> = {
  '*': 'All job-search activity',
  reply: 'Employer replies',
  interview: 'Interview requests',
  stage_change: 'Application stage changes',
  job_match: 'New matching roles',
  in_progress_reminder: 'Incomplete applications',
  ai_apply_needs_you: 'AI Apply needs your attention',
};

export function JobsNotificationPreferencesSection({
  readOnly = false,
  compact = false,
  onDirtyChange,
}: {
  readOnly?: boolean;
  compact?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const auth = useAuthOptional();
  const signedIn = Boolean(auth && !auth.isAnonymous && auth.userId);
  const [draftRows, setDraftRows] = useState<JobsNotificationPreference[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['jobs', 'notifications', 'preferences', auth?.userId ?? 'anon'],
    enabled: signedIn,
    queryFn: async () => {
      const res = await platformFetchStatus<{ preferences?: JobsNotificationPreference[] }>(
        '/api/jobs/notifications/preferences',
      );
      if (!res.ok) throw new Error(humanizeRequestError({ status: res.status, error: res.error }));
      return res.data.preferences ?? [];
    },
  });

  const rows = draftRows ?? query.data ?? [];

  const updateRow = (idx: number, patch: Partial<JobsNotificationPreference>) => {
    const next = rows.map((row, i) => (i === idx ? { ...row, ...patch } : row));
    setDraftRows(next);
    setStatusMessage(null);
    onDirtyChange?.(true);
  };

  const handleSave = async () => {
    if (readOnly || !signedIn) return;
    setSaving(true);
    setStatusMessage(null);
    const res = await platformFetchStatus<unknown>('/api/jobs/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify({ preferences: rows }),
    });
    setSaving(false);
    if (!res.ok) {
      setStatusMessage(humanizeRequestError({ status: res.status, error: res.error }));
      return;
    }
    setDraftRows(null);
    onDirtyChange?.(false);
    setStatusMessage('Saved.');
    void query.refetch();
  };

  return (
    <FormCard>
      <FormCardHeader
        title="Job notifications"
        description={
          compact
            ? 'Email and in-app delivery preferences for your search pipeline.'
            : 'Choose how Linear Jobs notifies you about replies, interviews, and AI Apply runs.'
        }
      />
      <FormCardContent className="space-y-3">
        {!signedIn ? (
          <p className="text-xs text-foreground-light">
            Sign in to manage notification preferences.
          </p>
        ) : query.isLoading ? (
          <p className="text-xs text-foreground-light">Loading notification preferences…</p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-foreground-light">
            No customizable notification channels yet.
          </p>
        ) : (
          <div className="space-y-2">
            {rows.map((row, idx) => (
              <div
                key={`${row.event}:${row.channel}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-surface-100 px-3 py-2 text-xs"
              >
                <div>
                  <div className="font-medium text-foreground">
                    {EVENT_LABELS[row.event] ?? row.event}
                  </div>
                  <div className="text-foreground-light">{row.channel}</div>
                </div>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={row.enabled}
                    onChange={(e) => updateRow(idx, { enabled: e.target.checked })}
                  />
                  <span>Enabled</span>
                </label>
              </div>
            ))}
          </div>
        )}
        {statusMessage ? <p className="text-xs text-foreground-light">{statusMessage}</p> : null}
      </FormCardContent>
      <FormCardFooter className="flex justify-end">
        <Btn
          type="button"
          disabled={readOnly || !signedIn || saving || draftRows === null}
          onClick={() => void handleSave()}
        >
          {saving ? 'Saving…' : 'Save preferences'}
        </Btn>
      </FormCardFooter>
    </FormCard>
  );
}
