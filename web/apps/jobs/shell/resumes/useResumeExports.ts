import { useCallback, useState, type MutableRefObject } from 'react';
import { track } from '@/lib/analytics/track';
import {
  downloadResumeExport,
  exportResumeToStorage,
  type ResumeMapping,
} from './data/resumesApi';

export function useResumeExports({
  resumeId,
  title,
  mapping,
  isGuest,
  readOnly,
  dirtyRef,
}: {
  resumeId: string;
  title: string;
  mapping: ResumeMapping;
  isGuest: boolean;
  readOnly: boolean;
  dirtyRef: MutableRefObject<boolean>;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportingDocx, setExportingDocx] = useState(false);
  const [storageExporting, setStorageExporting] = useState(false);
  const [storageNotice, setStorageNotice] = useState('');

  const handleExport = useCallback(
    async (fileStem?: string, options?: { redactContact?: boolean }) => {
      if (exporting) return;
      if (!isGuest && dirtyRef.current) {
        setExportError('Save your latest changes before exporting PDF.');
        return;
      }
      setExporting(true);
      setExportError('');
      setStorageNotice('');
      try {
        if (!isGuest) {
          const res = await downloadResumeExport(
            resumeId,
            'pdf',
            fileStem || title || 'resume',
            ...(options?.redactContact ? [{ redact: true }] : []),
          );
          if (!res.ok) setExportError(res.error || 'PDF export failed');
          else track('jobs_resume_export', { signed_in: 'yes' });
          return;
        }
        const redact = readOnly || Boolean(options?.redactContact);
        const exportMapping = redact
          ? {
              ...mapping,
              contact: {
                ...mapping.contact,
                email: 'Contact details available from the résumé owner',
                phone: '',
                location: '',
                links: [],
              },
            }
          : mapping;
        const { downloadSelectableResumePdf } = await import('./export/selectableResumePdf');
        const { truncated } = await downloadSelectableResumePdf(
          exportMapping,
          fileStem || title || 'resume',
        );
        track('jobs_resume_export', { signed_in: 'no' });
        if (truncated) {
          setStorageNotice(
            'PDF saved. Some content was omitted after reaching the 100-page limit.',
          );
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : '';
        setExportError(detail ? `PDF export failed: ${detail}` : 'PDF export failed');
      } finally {
        setExporting(false);
      }
    },
    [dirtyRef, exporting, isGuest, mapping, readOnly, resumeId, title],
  );

  const handleExportDocx = useCallback(
    async (fileStem?: string, options?: { redactContact?: boolean }) => {
      if (exportingDocx) return;
      if (isGuest) {
        setExportError('Sign in to export your résumé as Word (DOCX).');
        return;
      }
      if (dirtyRef.current) {
        setExportError('Save your latest changes before exporting DOCX.');
        return;
      }
      setExportingDocx(true);
      setExportError('');
      const res = await downloadResumeExport(
        resumeId,
        'docx',
        fileStem || title || 'resume',
        ...(options?.redactContact ? [{ redact: true }] : []),
      );
      setExportingDocx(false);
      if (!res.ok) setExportError(res.error || 'DOCX export failed');
      else track('jobs_resume_export', { signed_in: 'yes' });
    },
    [dirtyRef, exportingDocx, isGuest, resumeId, title],
  );

  const handleStorageExport = useCallback(
    async (format: 'docx' | 'pdf' = 'docx', options?: { redactContact?: boolean }) => {
      if (storageExporting) return;
      if (isGuest) {
        setExportError('Sign in to save exports to connected storage.');
        return;
      }
      if (dirtyRef.current) {
        setExportError('Save your latest changes before exporting them to storage.');
        return;
      }
      setStorageExporting(true);
      setExportError('');
      setStorageNotice('');
      const res = await exportResumeToStorage(resumeId, format, options);
      setStorageExporting(false);
      if (!res.ok) {
        setExportError(res.error || 'Storage export failed');
        return;
      }
      track('jobs_resume_export', { signed_in: 'yes' });
      setStorageNotice(`${res.data.filename} was saved to your active storage.`);
    },
    [dirtyRef, isGuest, resumeId, storageExporting],
  );

  return {
    exporting,
    exportError,
    setExportError,
    exportingDocx,
    storageExporting,
    storageNotice,
    setStorageNotice,
    handleExport,
    handleExportDocx,
    handleStorageExport,
  };
}
