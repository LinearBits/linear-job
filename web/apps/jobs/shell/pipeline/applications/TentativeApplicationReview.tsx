import { useEffect, useState } from 'react';
import { Button } from '@linearbits/shared/ui/formControls';
import { platformFetchResult } from '@jobs/platform/api/platformClient';
import { notifyApplicationsChanged } from '@jobs/lib/events/applicationsChanged';
import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { statusLabel } from '@jobs/shell/hub/applications/pipelineMeta';
import { useReportUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { localDateOf } from '@jobs/shell/hub/workSearch/workSearchEntries';

const FIELD = 'h-9 w-full rounded-lg border border-edge bg-panel px-3 text-sm text-ink';
/** Today on the device's calendar, as the date input reads it. */
const localToday = () => localDateOf(new Date().toISOString());

export function TentativeApplicationReview({
  app,
  onReviewed,
  onDirtyChange,
}: {
  app: Application;
  onReviewed?: (() => void) | undefined;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
}) {
  const [title, setTitle] = useState(app.jobTitle);
  const [company, setCompany] = useState(app.jobCompany);
  const [status, setStatus] = useState<ApplicationStatus>('saved');
  const [appliedDate, setAppliedDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dirty =
    title !== app.jobTitle ||
    company !== app.jobCompany ||
    status !== 'saved' ||
    appliedDate !== '';
  useReportUnsavedEdits(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const save = async () => {
    if (saving) return;
    const cleanTitle = title.trim();
    const cleanCompany = company.trim();
    if (!cleanTitle || !cleanCompany) {
      setError('Enter both a role and company before confirming.');
      return;
    }
    let appliedAt: string | null = null;
    if (status !== 'saved') {
      const today = localToday();
      const parsed = /^\d{4}-\d{2}-\d{2}$/.test(appliedDate)
        ? new Date(`${appliedDate}T12:00:00`)
        : null;
      const valid =
        parsed !== null &&
        !Number.isNaN(parsed.getTime()) &&
        localDateOf(parsed.toISOString()) === appliedDate;
      if (!valid) {
        setError('Enter a valid application date.');
        return;
      }
      if (appliedDate > today) {
        setError('Application date cannot be in the future.');
        return;
      }
      appliedAt = appliedDate === today ? new Date().toISOString() : parsed.toISOString();
    }
    setSaving(true);
    setError('');
    try {
      const result = await platformFetchResult<{ application: Application }>(
        `/api/jobs/applications/${encodeURIComponent(app.id)}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: cleanTitle,
            company: cleanCompany,
            status,
            appliedAt,
          }),
        },
      );
      if (!result.ok) setError(result.error);
      else {
        notifyApplicationsChanged();
        onReviewed?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm application. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="grid gap-3 rounded-xl border border-accent/30 bg-accent/5 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3 className="text-sm font-semibold text-ink">Review forwarded application</h3>
      <p className="text-xs leading-relaxed text-ink2">
        Extracted from a forwarded email. Confirm the role and company before this counts as an
        application. The original sender, subject and date appear below; the source email is in
        Messages.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
      <label className="grid gap-1 text-xs text-ink2">
        Role
        <input
          className={FIELD}
          maxLength={300}
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="grid gap-1 text-xs text-ink2">
        Company
        <input
          className={FIELD}
          maxLength={300}
          required
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
      </label>
      <label className="grid gap-1 text-xs text-ink2">
        Confirmed stage
        <select
          className={FIELD}
          value={status}
          onChange={(e) => setStatus(e.target.value as ApplicationStatus)}
        >
          {(['saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const).map(
            (value) => (
              <option key={value} value={value}>
                {statusLabel(value)}
              </option>
            ),
          )}
        </select>
      </label>
      {status !== 'saved' ? (
        <label className="grid gap-1 text-xs text-ink2">
          Actual application date
          <input
            type="date"
            className={FIELD}
            value={appliedDate}
            required
            max={localToday()}
            onChange={(e) => setAppliedDate(e.target.value)}
          />
        </label>
      ) : null}
      <Button size="sm" type="submit" disabled={saving || !title.trim() || !company.trim()}>
        {saving ? 'Confirming…' : 'Confirm application'}
      </Button>
    </form>
  );
}
