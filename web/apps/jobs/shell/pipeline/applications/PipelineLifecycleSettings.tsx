import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Settings2 } from 'lucide-react';
import { Button, FormItemLayout } from '@linearbits/sdk/ui';
import { useToast } from '@linearbits/shared/ui/toast';
import { useFeatureFlag } from '@/platform/config/useSiteConfigFeatures';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';

type Policy = { autoClose: boolean; noResponseDays: number };

const POLICY_PATH = '/api/jobs/pipeline/policy';

export function PipelineLifecycleForm({ popover = false }: { popover?: boolean }) {
  const { push } = useToast();
  const inbox = useFeatureFlag('jobs_inbox');
  const ids = useId();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [days, setDays] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void platformFetchResult<Policy>(POLICY_PATH, {
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result.ok || !result.data) {
          setFailed(true);
        } else {
          setPolicy(result.data);
          setDays(String(result.data.noResponseDays));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [attempt]);

  if (!policy) {
    return (
      <div className={popover ? 'p-3' : undefined}>
        {failed ? (
          <JobsInlineError
            message="Could not load your pipeline rules."
            onRetry={() => {
              setFailed(false);
              setAttempt((previous) => previous + 1);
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
    setFailed(false);
    const result = await platformFetchResult<Policy>(POLICY_PATH, {
      method: 'PUT',
      body: JSON.stringify({ ...policy, noResponseDays: validDays }),
    });
    setSaving(false);
    if (!result.ok) setFailed(true);
    else push('Pipeline rules saved.', 'good');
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
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-edge pt-3">
        {inbox && (
          <p className="min-w-[min(100%,11rem)] flex-1 leading-relaxed text-ink3">
            Forward a recruiter’s email to your{' '}
            <Link className="text-ink2 underline underline-offset-2" to={JOBS_PATHS.inbox}>
              Apply inbox
            </Link>{' '}
            to save the role for review.
          </p>
        )}
        <Button type="submit" size="sm" loading={saving} disabled={!valid || saving}>
          {saving ? 'Saving…' : 'Save rules'}
        </Button>
      </div>
    </form>
  );
}
export function PipelineLifecycleSettings() {
  return (
    <FilterDropdown label="Rules" icon={Settings2} value={null} active={false} width={340}>
      {() => <PipelineLifecycleForm popover />}
    </FilterDropdown>
  );
}
