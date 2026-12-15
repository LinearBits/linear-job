import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { BriefcaseBusiness, Download, ExternalLink, FileText, UploadCloud } from 'lucide-react';
import {
  Btn,
  chromeText,
  cn,
  ConfirmDialog,
  EmptyState,
  Field,
  focusRing,
  formatDate,
  INPUT_CLS,
  RADIUS_CTRL,
  rescueFocus,
  Sheet,
  Skeleton,
  TextInput,
  useToast,
} from '@linearbits/sdk/ui';
import { navigateToAppUrl } from '@/lib/navigation/appRoute';
import { jobsLink } from '@/lib/navigation/jobsRoute';
import type { ResumeSummary } from '@/platform/api/resumesApi';
import { FormError, LoadFailedLine } from './FormError';
import { errorMessage } from '../lib/errorMessage';
import {
  listJobsResumeLibrary,
  loadJobsResumeIntoParser,
  saveParsedResumeToJobsLibrary,
} from '../lib/jobsResumeBridge';
import type { ParsedResume } from '../lib/types';

/**
 * The Linear Jobs résumé library: load a saved résumé into the parser, or save
 * the parsed (and corrected) résumé as a new library entry or over an existing
 * one, after a confirmation. `onSaved` runs once the library holds it.
 */
export function JobsResumeBridgeSheet({
  open,
  currentResume,
  currentResumeText,
  currentLabel,
  onLoadIntoParser,
  onSaved,
  onClose,
}: {
  readonly open: boolean;
  readonly currentResume: ParsedResume | null;
  readonly currentResumeText: string;
  readonly currentLabel: string;
  readonly onLoadIntoParser: (input: {
    readonly parsed: ParsedResume;
    readonly plainText: string;
    readonly label: string;
  }) => void;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const toast = useToast();
  const formId = useId();
  const listHeadingId = useId();
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const [library, setLibrary] = useState<readonly ResumeSummary[] | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [libraryRequest, setLibraryRequest] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [targetResumeId, setTargetResumeId] = useState<string>('');
  const busy = saving || loadingId !== null;
  const overwriteTarget = library?.find((item) => item.id === targetResumeId);
  const existingResumeId = overwriteTarget?.id ?? '';

  useEffect(() => {
    if (!open) return;
    setError(null);
    setTitle(currentResume?.name || currentLabel || 'Parsed Résumé');
    setTargetResumeId('');
  }, [open, currentResume?.name, currentLabel]);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setLoading(true);
    setLibraryError(null);
    listJobsResumeLibrary()
      .then((items) => {
        if (alive) setLibrary(items);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLibraryError(errorMessage(err, 'Sign in to connect your Linear Jobs résumé library.'));
        setLibrary(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, libraryRequest]);

  useEffect(() => {
    if (!loading) rescueFocus(listHeadingRef);
  }, [loading]);

  const handleLoad = async (id: string) => {
    setLoadingId(id);
    setError(null);
    try {
      const loaded = await loadJobsResumeIntoParser(id);
      onLoadIntoParser({
        parsed: loaded.parsed,
        plainText: loaded.plainText,
        label: loaded.title,
      });
      toast.push(`Loaded "${loaded.title}" from Linear Jobs`, 'success');
      onClose();
    } catch (err: unknown) {
      setError(errorMessage(err, 'Could not load the selected Linear Jobs résumé.'));
    } finally {
      setLoadingId(null);
    }
  };

  const save = async () => {
    if (!currentResume) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveParsedResumeToJobsLibrary({
        title,
        parsed: currentResume,
        resumeText: currentResumeText,
        ...(existingResumeId ? { existingResumeId } : {}),
      });
      onSaved();
      const studioUrl = jobsLink('resumes');
      toast.push(
        existingResumeId
          ? `Updated "${saved.title}" in Linear Jobs Résumés`
          : `Saved "${saved.title}" to Linear Jobs Résumés`,
        'success',
        {
          label: 'Open in Jobs',
          onClick: () => navigateToAppUrl(studioUrl),
        },
      );
      onClose();
    } catch (err: unknown) {
      setError(errorMessage(err, 'Could not save to Linear Jobs Résumés.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!currentResume || busy) return;
    if (existingResumeId) setConfirmOverwrite(true);
    else void save();
  };

  const resumesStudioHref = jobsLink('resumes');

  return (
    <Sheet
      open={open}
      onClose={busy ? () => undefined : onClose}
      title="Linear Jobs résumé library"
      subtitle="Load a résumé saved in Linear Jobs, or save the parsed and corrected résumé to your Linear Jobs library."
      footer={
        <>
          <a
            href={resumesStudioHref}
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                e.preventDefault();
                navigateToAppUrl(resumesStudioHref);
              }
            }}
            className={cn(
              chromeText.xs,
              focusRing,
              RADIUS_CTRL,
              'me-auto inline-flex items-center gap-1 font-semibold text-[var(--eh-ink)] hover:underline',
            )}
          >
            Open Jobs Résumés Studio
            <ExternalLink aria-hidden="true" className="size-3.5 rtl:-scale-x-100" />
          </a>
          <Btn variant="quiet" onClick={onClose} disabled={busy}>
            Close
          </Btn>
          {currentResume && (
            <Btn
              variant="primary"
              type="submit"
              form={formId}
              loading={saving}
              disabled={loadingId !== null}
              icon={<UploadCloud className="size-3.5" />}
            >
              {existingResumeId ? 'Update in Linear Jobs' : 'Save to Linear Jobs'}
            </Btn>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <FormError>{error}</FormError>}

        {currentResume && (
          <form
            id={formId}
            noValidate
            className="flex flex-col gap-3 rounded-[var(--radius)] border border-edge bg-panel2 p-3"
            onSubmit={handleSubmit}
          >
            <h3 className={cn(chromeText.sm, 'font-semibold text-ink')}>
              Save this résumé to Linear Jobs
            </h3>
            <Field label="Résumé title" hint="Leave it blank to use the candidate’s name.">
              <TextInput
                autoComplete="off"
                value={title}
                onChange={(e) => setTitle(e.currentTarget.value)}
                placeholder="e.g. Staff Backend Engineer — 2026"
              />
            </Field>
            {library && library.length > 0 && (
              <Field
                label="Destination"
                hint="Create a new Linear Jobs résumé or overwrite an existing one."
              >
                <select
                  className={INPUT_CLS}
                  value={targetResumeId}
                  onChange={(e) => setTargetResumeId(e.currentTarget.value)}
                >
                  <option value="">Create new résumé in Linear Jobs</option>
                  {library.map((item) => (
                    <option key={item.id} value={item.id}>
                      Overwrite: {item.title || item.originalFilename}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </form>
        )}

        <section aria-labelledby={listHeadingId} className="flex flex-col gap-2">
          <h3
            ref={listHeadingRef}
            id={listHeadingId}
            tabIndex={-1}
            className={cn(chromeText.sm, 'font-semibold text-ink outline-none')}
          >
            Your saved Linear Jobs résumés
          </h3>
          {loading ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : libraryError ? (
            <LoadFailedLine
              quiet
              what="your Linear Jobs résumés"
              error={libraryError}
              onRetry={() => setLibraryRequest((request) => request + 1)}
            />
          ) : !library || library.length === 0 ? (
            <EmptyState
              icon={<BriefcaseBusiness />}
              title="No saved Linear Jobs résumés found"
              hint="Parse a résumé here and save it to your cloud library, or upload one in Linear Jobs Résumés Studio."
            />
          ) : (
            <ul className="flex flex-col gap-2" aria-busy={loadingId !== null}>
              {library.map((item) => {
                const loadLabel = loadingId === item.id ? 'Loading…' : 'Load into parser';
                const updated = formatDate(item.updatedAt);
                return (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[var(--radius)] border border-edge bg-panel p-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span aria-hidden="true" className="erp-chip size-8">
                        <FileText className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className={cn(chromeText.sm, 'truncate font-semibold text-ink')}>
                          {item.title || item.originalFilename}
                        </p>
                        <p className={cn(chromeText.xs, 'truncate text-ink3')}>
                          {item.originalFilename}
                          {updated ? ` · Updated ${updated}` : ''}
                        </p>
                      </div>
                    </div>
                    <Btn
                      size="xs"
                      loading={loadingId === item.id}
                      disabled={busy && loadingId !== item.id}
                      aria-label={`${loadLabel}: ${item.title || item.originalFilename}`}
                      icon={<Download className="size-3.5" />}
                      onClick={() => void handleLoad(item.id)}
                    >
                      {loadLabel}
                    </Btn>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      <ConfirmDialog
        open={confirmOverwrite}
        title="Overwrite this Linear Jobs résumé?"
        body={`“${overwriteTarget?.title || overwriteTarget?.originalFilename || 'The selected résumé'}” in Linear Jobs will be replaced with this parsed résumé.`}
        confirmLabel="Overwrite"
        busy={saving}
        onConfirm={() => {
          setConfirmOverwrite(false);
          void save();
        }}
        onClose={() => setConfirmOverwrite(false)}
      />
    </Sheet>
  );
}
