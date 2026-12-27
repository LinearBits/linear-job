import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useApplyKitSources } from '../useApplyKitSources';
import { parseFilter } from './libraryFilters';
import { TemplateWorkbench, type TemplateSource, type WorkbenchView } from './TemplateWorkbench';

/**
 * Apply kit › Templates: every reusable email, message, letter, answer, and
 * snippet in Jobs. `?family=` opens a filter and `?t=` opens one template, so a
 * reload or a shared link comes back to the same place.
 */
export function TemplatesPage() {
  const signedIn = useSignedIn();
  const { jobs } = useApplyKitSources();
  const [params, setParams] = useSearchParams();
  const templateId = params.get('t') || null;
  const filter = parseFilter(params.get('family')) ?? 'all';
  const view = useMemo<WorkbenchView>(() => ({ filter, templateId }), [filter, templateId]);

  const changeView = useCallback(
    (next: WorkbenchView) => {
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          out.set('family', next.filter);
          if (next.templateId) out.set('t', next.templateId);
          else out.delete('t');
          return out;
        },
        // Opening a template is a step Back can undo; changing the filter is not.
        { replace: !next.templateId || templateId !== null },
      );
    },
    [setParams, templateId],
  );

  const sources = useMemo<TemplateSource[]>(() => {
    const seen = new Set<string>();
    const out: TemplateSource[] = [];
    for (const job of jobs) {
      if (!job.title || seen.has(job.id)) continue;
      seen.add(job.id);
      out.push({ id: job.id, role: job.title, company: job.companyName });
    }
    return out;
  }, [jobs]);

  return (
    <TemplateWorkbench view={view} onViewChange={changeView} sources={sources} canSave={signedIn} />
  );
}
