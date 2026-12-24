import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { LIVE_READ } from '@jobs/platform/api/liveRead';
import { Link } from 'react-router-dom';
import { Button, FormItemLayout } from '@linearbits/sdk/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { SettingsSaveBar } from '@jobs/shell/settings/SettingsPrimitives';
import { JOBS_SETTINGS_SUBPATHS, jobsSettingsPath } from '@jobs/shell/settings/settingsPaths';

type Policy = { autoClose: boolean; noResponseDays: number };

const POLICY_PATH = '/api/jobs/pipeline/policy';

export function PipelineLifecycleForm({
  popover = false,
  useSaveBar = false,
  onDirtyChange,
}: {
  popover?: boolean;
  useSaveBar?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const runtime = useAppRuntime();
  const { push } = useToast();
  const inbox = useFeatureFlag('jobs_inbox');
  const ids = useId();
  const [draft, setDraft] = useState<{ policy: Policy; days: string } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const policyQuery = useQuery(
    {
      queryKey: ['jobs', 'pipeline-policy'],
      queryFn: async ({ signal }) => {
        const result = await platformFetchResult<Policy>(POLICY_PATH, { signal });
        if (!result.ok || !result.data) throw new Error('policy-load-failed');
        return result.data;
      },
      ...LIVE_READ,
    },
    runtime.queryClient,
  );

  const baseline = policyQuery.data ?? null;
  const policy = draft?.policy ?? baseline;
  const days = draft ? draft.days : baseline ? String(baseline.noResponseDays) : '';
  const failed = saveFailed || (!policy && policyQuery.isError && !policyQuery.isFetching);

  const setPolicy = (next: Policy) => setDraft({ policy: next, days });
  const setDays = (nextDays: string) => {
    if (!policy) return;
    setDraft({ policy, days: nextDays });
  };

  const dirty = Boolean(
    policy &&
    baseline &&
    (policy.autoClose !== baseline.autoClose || days !== String(baseline.noResponseDays)),
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  if (!policy) {
    return (
      <div className={popover ? 'p-3' : undefined}>
        {failed ? (
          <JobsInlineError
            message="Could not load your pipeline rules."
            onRetry={() => {
              void policyQuery.refetch();
            }}
          />
        ) : (
          <p role="status" className="text-xs text-ink3">
            Loading pipeline rules…
          </p>
        )}
      </div>
    );
  }

  const validDays = Number(days);
  const valid = Number.isInteger(validDays) && validDays >= 14 && validDays <= 365;
  const save = async () => {
    if (!valid || saving) return;
    setSaving(true);
    setSaveFailed(false);
    const nextPolicy: Policy = { ...policy, noResponseDays: validDays };
    const result = await platformFetchResult<Policy>(POLICY_PATH, {
      method: 'PUT',
      body: JSON.stringify(nextPolicy),
    });
    setSaving(false);
    if (!result.ok) {
      setSaveFailed(true);
    } else {
      const saved = result.data ?? nextPolicy;
      runtime.queryClient.setQueryData(['jobs', 'pipeline-policy'], saved);
      setDraft(null);
      push('Pipeline rules saved.', 'good');
    }
  };

  return (
    <form
      className={popover ? 'grid gap-3 p-3 text-xs' : 'grid gap-3 text-xs'}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {popover && <p className="font-medium text-ink">Pipeline rules</p>}
      <FormItemLayout
        layout="flex-row-reverse"
        label="Close inactive applications automatically"
        htmlFor={`${ids}-auto`}
        description="Move inactive applications to No response. Upcoming interviews, reminders and active applications in AI Apply keep them open."
      >
        <input
          id={`${ids}-auto`}
          type="checkbox"
          checked={policy.autoClose}
          disabled={saving}
          className="size-4 accent-[var(--accent)]"
          onChange={(event) => setPolicy({ ...policy, autoClose: event.target.checked })}
        />
      </FormItemLayout>
      <FormItemLayout
        layout={popover ? 'vertical' : 'horizontal'}
        label="Days without meaningful activity"
        htmlFor={`${ids}-days`}
        description="Applied roles use this limit. Interviewing roles use half, with a minimum of 14 days."
      >
        <input
          id={`${ids}-days`}
          className="min-h-8 w-full rounded-[var(--radius)] border border-edge bg-panel px-2 py-1 text-ink pointer-coarse:min-h-11"
          type="number"
          min={14}
          max={365}
          step={1}
          value={days}
          disabled={saving}
          required
          aria-invalid={!valid}
          aria-describedby={valid ? undefined : `${ids}-error`}
          onChange={(event) => setDays(event.target.value)}
        />
        {!valid && (
          <p id={`${ids}-error`} className="mt-1 text-xs text-bad">
            Enter a whole number from 14 to 365.
          </p>
        )}
      </FormItemLayout>
      {failed && (
        <JobsInlineError message="Could not save your pipeline rules. Try saving again." />
      )}
      {useSaveBar ? (
        <SettingsSaveBar
          dirty={dirty}
          saving={saving}
          disabled={!valid}
          saveLabel="Save rules"
          onDiscard={() => {
            if (!baseline) return;
            setDraft(null);
            setSaveFailed(false);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-edge pt-3">
          {popover ? (
            <Link
              to={`${jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.pipeline)}#pipeline-rules`}
              className="min-w-[min(100%,9rem)] flex-1 text-ink2 underline underline-offset-2 hover:text-ink"
            >
              All pipeline settings
            </Link>
          ) : inbox ? (
            <p className="min-w-[min(100%,11rem)] flex-1 leading-relaxed text-ink3">
              Forward a recruiter’s email to your{' '}
              <Link className="text-ink2 underline underline-offset-2" to={JOBS_PATHS.inbox}>
                Apply inbox
              </Link>{' '}
              to save the role for review.
            </p>
          ) : null}
          <Button type="submit" size="sm" loading={saving} disabled={!dirty || !valid || saving}>
            {saving ? 'Saving…' : 'Save rules'}
          </Button>
        </div>
      )}
    </form>
  );
}
