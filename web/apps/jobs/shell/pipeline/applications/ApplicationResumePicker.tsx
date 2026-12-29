import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { Application, ApplicationPatch } from '@jobs/shell/jobs/data/jobsApi';
import { listResumesResult, listResumeVariantsResult } from '@jobs/shell/resumes/data/resumesApi';
import { Link } from 'react-router-dom';

export function ApplicationResumePicker({
  app,
  save,
}: {
  app: Application;
  save: (patch: ApplicationPatch) => Promise<boolean>;
}) {
  const id = useId();
  const { queryClient } = useAppRuntime();
  const [open, setOpen] = useState(false);
  const [resumeId, setResumeId] = useState(app.resumeId ?? '');
  const [variantId, setVariantId] = useState(app.resumeVariantId ?? '');
  const [saving, setSaving] = useState(false);
  const resumes = useQuery(
    {
      queryKey: ['jobs', 'quick-add-resumes'],
      enabled: open,
      queryFn: async () => {
        const result = await listResumesResult();
        if (!result.ok) throw new Error('Could not load your résumés.');
        return result.data;
      },
    },
    queryClient,
  );
  const variants = useQuery(
    {
      queryKey: ['jobs', 'application-resume-versions', resumeId],
      enabled: open && !!resumeId,
      queryFn: async () => {
        const result = await listResumeVariantsResult(resumeId);
        if (!result.ok) throw new Error('Could not load saved versions.');
        return result.data;
      },
    },
    queryClient,
  );
  const changed = resumeId !== (app.resumeId ?? '') || variantId !== (app.resumeVariantId ?? '');
  const loading = resumes.isFetching || (resumeId && variants.isFetching);
  const error = resumes.error ?? variants.error;
  return (
    <details className="jobs-card p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">
        {app.resumeId ? 'Change résumé or version' : 'Choose résumé or version'}
      </summary>
      {open && (
        <div className="mt-3 grid gap-2">
          {error ? <p role="alert">{error.message}</p> : null}
          {loading ? <p role="status">Loading résumés…</p> : null}
          {resumes.data?.length === 0 ? (
            <Link to={JOBS_PATHS.resumes}>Create a résumé</Link>
          ) : (
            <>
              <label htmlFor={id}>Résumé</label>
              <select
                id={id}
                className="jobs-input"
                disabled={saving || !resumes.data}
                value={resumeId}
                onChange={(event) => {
                  setResumeId(event.target.value);
                  setVariantId('');
                }}
              >
                <option value="">Use my default résumé</option>
                {resumes.data?.map((resume) => (
                  <option key={resume.id} value={resume.id}>
                    {resume.title || resume.originalFilename || 'Résumé'}
                  </option>
                ))}
              </select>
              {resumeId && variants.data?.length ? (
                <>
                  <label htmlFor={`${id}-version`}>Saved version</label>
                  <select
                    id={`${id}-version`}
                    className="jobs-input"
                    disabled={saving}
                    value={variantId}
                    onChange={(event) => setVariantId(event.target.value)}
                  >
                    <option value="">Base résumé</option>
                    {variants.data.map((variant) => (
                      <option key={variant.id} value={variant.id}>
                        {variant.label || variant.targetRole}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              <button
                type="button"
                className="jobs-btn-hue"
                tabIndex={!changed || saving || loading || error ? -1 : 0}
                disabled={!changed || saving || !!loading || !!error}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await save({ resumeId: resumeId || null, resumeVariantId: variantId || null });
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                {saving ? 'Saving…' : 'Use for this job'}
              </button>
            </>
          )}
        </div>
      )}
    </details>
  );
}
