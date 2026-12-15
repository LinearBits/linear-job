import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Settings2 } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { useToast } from '@linearbits/shared/ui/toast';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';

type Policy = { autoClose: boolean; noResponseDays: number };

export function PipelineLifecycleForm({ popover = false }: { popover?: boolean }) {
  const { push } = useToast();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [days, setDays] = useState('60');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void platformFetchResult<Policy>('/api/jobs/pipeline/policy', {
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      if (!result.ok || !result.data) {
        setError(result.ok ? 'Settings are unavailable.' : result.error);
      } else {
        setPolicy(result.data);
        setDays(String(result.data.noResponseDays));
      }
    });
    return () => {
      controller.abort();
    };
  }, []);
  const validDays = Number(days);
  const valid = Number.isInteger(validDays) && validDays >= 14 && validDays <= 365;
  const save = async () => {
    if (!policy || !valid || saving) return;
    setSaving(true);
    setError('');
    const result = await platformFetchResult<Policy>('/api/jobs/pipeline/policy', {
      method: 'PUT',
      body: JSON.stringify({ ...policy, noResponseDays: validDays }),
    });
    setSaving(false);
    if (!result.ok) setError(result.error);
    else push('Pipeline rules saved.', 'good');
  };

  return (
    <form
      className={popover ? 'grid gap-2.5 p-3 text-sm' : 'grid gap-2.5 text-sm'}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {popover ? <p className="font-medium text-ink">Keep the pipeline current</p> : null}
      {error ? (
        <p role="alert" className="text-bad">
          {error}
        </p>
      ) : null}
      {!policy && !error ? <p role="status">Loading settings…</p> : null}
      <label className="flex items-start gap-2 text-ink2">
        <input
          type="checkbox"
          checked={policy?.autoClose ?? false}
          disabled={!policy || saving}
          onChange={(event) =>
            setPolicy((current) =>
              current ? { ...current, autoClose: event.target.checked } : current,
            )
          }
        />
        Close silent Applied and Interviewing entries automatically
      </label>
      <label className="grid gap-1 text-ink2">
        Days without meaningful activity
        <input
          className="h-9 rounded-lg border border-edge bg-panel px-3 text-ink"
          type="number"
          min={14}
          max={365}
          step={1}
          value={days}
          disabled={!policy || saving}
          onChange={(event) => setDays(event.target.value)}
        />
      </label>
      <p
        className="text-xs leading-relaxed text-ink3"
        title="Checked hourly. Interviewing entries close after half the days (at least 14). Notes and automated acknowledgements do not reset the clock; reminders and pending interviews hold an entry open."
      >
        Default 60. Applied roles close as “No response” after this many quiet days; interviewing
        roles after half.
      </p>
      <Button type="submit" size="sm" disabled={!policy || !valid || saving}>
        {saving ? 'Saving…' : 'Save rules'}
      </Button>
      <div className="border-t border-edge pt-3 text-xs leading-relaxed text-ink2">
        Forward a recruiter’s email to your Apply Inbox and the role lands in Saved for review.{' '}
        <Link className="text-accent underline underline-offset-2" to={JOBS_PATHS.inbox}>
          Find your address
        </Link>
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
