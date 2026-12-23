import { useCallback, useEffect, useState } from 'react';
import { FileTextIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import { ResumeDocument } from '@/shell/resume-insight/ResumeDocument';
import { getApplicantResumeSections } from '@jobs/platform/api/applicantResumeApi';
import type { ApplicantDetail } from '@jobs/platform/api/employerApi';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { InlineAlert, LoadingState, compactError } from './employerUi';

/** The résumé as it was when they applied: readable here, and the file itself. */
export function SubmittedResume({
  organizationId,
  submissionId,
  file,
  onAddQuestion,
  isAdded,
}: {
  organizationId: string;
  submissionId: string;
  file: NonNullable<ApplicantDetail['submittedResume']>;
  onAddQuestion: (question: string) => void;
  isAdded: (question: string) => boolean;
}) {
  const [resume, setResume] = useState<ResumeMapping | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'file-only'>('loading');
  const [error, setError] = useState('');

  const load = useCallback(
    async (isCurrent: () => boolean) => {
      setState('loading');
      setError('');
      try {
        const sections = await getApplicantResumeSections(organizationId, submissionId);
        if (!isCurrent()) return;
        setResume(sections);
        setState('ready');
      } catch (err) {
        if (!isCurrent()) return;
        setState('file-only');
        if (!(err instanceof ApiRequestError && err.status === 404)) setError(compactError(err));
      }
    },
    [organizationId, submissionId],
  );
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => {
      current = false;
    };
  }, [load]);

  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2.5 rounded-theme border border-[var(--jobs-hairline)] px-3 py-1.5">
        <FileTextIcon className="size-4 shrink-0 text-ink3" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm text-ink2">
          {file.filename || 'Résumé snapshot'}
        </span>
        {file.downloadUrl ? (
          <Button size="xs" asChild>
            <a href={file.downloadUrl} target="_blank" rel="noreferrer">
              Open
            </a>
          </Button>
        ) : null}
      </div>
      {state === 'loading' ? <LoadingState label="Loading the résumé" rows={2} /> : null}
      {error ? (
        <InlineAlert
          action={
            <Button size="xs" onClick={() => void load(() => true)}>
              Try again
            </Button>
          }
        >
          {error}
        </InlineAlert>
      ) : null}
      {state === 'ready' && resume ? (
        <ResumeDocument
          resume={resume}
          audience="interviewer"
          eager
          showContact={false}
          onAddQuestion={onAddQuestion}
          isAdded={isAdded}
        />
      ) : null}
    </div>
  );
}
