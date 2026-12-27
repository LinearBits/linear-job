import { resumeLabel } from '@jobs/shell/resumes/library/resumeSummary';
import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { FileTextIcon, Loader2Icon } from 'lucide-react';
import {
  importApplicantProfileWithEnrichment,
  type ApplicantProfile,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { listResumesResult } from '@jobs/shell/resumes/data/resumesApi';
import { APPLY_BTN_SECONDARY, APPLY_INPUT, ApplyErrorNotice } from '../applyUi';
import { cn } from '@/lib/utils/cn';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';

/** The vault fields the import endpoint may fill from a parsed résumé. */
const IMPORTABLE = [
  ['fullName', 'name'],
  ['email', 'email'],
  ['phone', 'phone'],
  ['location', 'location'],
  ['city', 'city'],
  ['region', 'region'],
  ['country', 'country'],
  ['linkedinUrl', 'LinkedIn'],
  ['githubUrl', 'GitHub'],
  ['portfolioUrl', 'portfolio'],
  ['employmentStatus', 'employment status'],
  ['gpa', 'GPA'],
] as const satisfies readonly (readonly [keyof ApplicantProfile, string])[];

function blank(value: unknown): boolean {
  if (typeof value === 'number') return false;
  return typeof value !== 'string' || value.trim() === '';
}

/** Labels of the fields that were blank before and hold a value after the import. */
function filledByImport(before: ApplicantProfile, after: ApplicantProfile): string[] {
  return IMPORTABLE.filter(([key]) => blank(before[key]) && !blank(after[key])).map(
    ([, label]) => label,
  );
}

/**
 * Picks one of the user's résumés and fills the vault's blank contact fields
 * from it. The server merges into the stored vault, so unsaved edits must be
 * saved first or the refreshed form would drop them.
 */
export function ResumeImportBar({
  profile,
  dirty,
  saving,
  importing,
  setImporting,
  onImported,
}: {
  profile: ApplicantProfile;
  dirty: boolean;
  saving: boolean;
  importing: boolean;
  setImporting: (importing: boolean) => void;
  onImported: (profile: ApplicantProfile) => void;
}) {
  const selectId = useId();
  const { queryClient } = useAppRuntime();
  const [resumeId, setResumeId] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const {
    data: resumes,
    isError,
    refetch,
  } = useQuery(
    {
      queryKey: ['jobs', 'apply', 'resume-import-list'],
      staleTime: 0,
      queryFn: async () => {
        const res = await listResumesResult();
        if (!res.ok) throw new Error(res.error);
        return res.data;
      },
    },
    queryClient,
  );

  if (!resumes && isError) {
    return (
      <JobsInlineError
        message="Could not load your résumés to import from."
        retryLabel="Try again"
        onRetry={() => void refetch()}
      />
    );
  }
  if (!resumes || resumes.length === 0) return null;

  const activeResumeId = resumeId || resumes[0]!.id;

  const handleImport = async () => {
    if (!activeResumeId || importing || dirty || saving) return;
    setImporting(true);
    setNote(null);
    setError(null);
    try {
      const { profile: saved, enrichment } =
        await importApplicantProfileWithEnrichment(activeResumeId);
      const filled = filledByImport(profile, saved);
      const answersAdded = enrichment?.answersCreated ?? 0;
      onImported(saved);
      const summaryParts: string[] = [];
      if (filled.length > 0) {
        summaryParts.push(
          `filled ${filled.length} blank ${filled.length === 1 ? 'field' : 'fields'} (${filled.join(', ')})`,
        );
      }
      if (answersAdded > 0) {
        summaryParts.push(
          `added ${answersAdded} starter ${answersAdded === 1 ? 'answer' : 'answers'} to your library`,
        );
      }
      setNote(
        summaryParts.length === 0
          ? 'Nothing new to fill: every detail this résumé covers is already in your profile and answers.'
          : `${summaryParts[0]!.charAt(0).toUpperCase()}${summaryParts[0]!.slice(1)}${summaryParts.length > 1 ? ` and ${summaryParts[1]}` : ''}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import from that résumé');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <FileTextIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
        <label htmlFor={selectId} className="text-[length:var(--fs-xs)] font-semibold text-ink">
          Import from résumé
        </label>
        {/* On a phone the picker takes its own full-width row instead of shrinking to its arrow. */}
        <select
          id={selectId}
          value={activeResumeId}
          onChange={(event) => setResumeId(event.target.value)}
          className={cn(
            APPLY_INPUT,
            'h-8 min-w-0 basis-full max-sm:h-10 sm:w-auto sm:max-w-xs sm:flex-1 sm:basis-auto',
          )}
        >
          {resumes.map((resume) => (
            <option key={resume.id} value={resume.id}>
              {resumeLabel(resume)}
            </option>
          ))}
        </select>
        <button
          tabIndex={importing || dirty || saving || !activeResumeId ? -1 : 0}
          type="button"
          onClick={() => void handleImport()}
          disabled={importing || dirty || saving || !activeResumeId}
          title={dirty ? 'Save your edits first' : 'Only blank fields are filled'}
          className={cn(APPLY_BTN_SECONDARY, 'max-sm:h-10 max-sm:w-full')}
        >
          {importing ? <Loader2Icon className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
          Fill blanks from résumé
        </button>
      </div>
      {dirty ? (
        <p className="text-[12px] text-ink3">
          Save your edits first; the import never overwrites a filled field.
        </p>
      ) : null}
      {note ? (
        <p role="status" className="text-[12px] text-ink2">
          {note}
        </p>
      ) : null}
      {error ? <ApplyErrorNotice title="Import failed" description={error} /> : null}
    </div>
  );
}
