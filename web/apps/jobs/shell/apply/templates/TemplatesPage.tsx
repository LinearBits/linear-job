import { useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { useApplyKitSources } from '../useApplyKitSources';
import { TEMPLATE_FAMILIES, type TemplateFamily } from './jobTemplates';
import { TemplateWorkbench, type FamilyFilter, type TemplateSource } from './TemplateWorkbench';
import { useTemplateProfileName } from './useTemplateProfileName';

const FAMILY_IDS = new Set<string>(TEMPLATE_FAMILIES.map((family) => family.id));

function parseFamily(value: string | null): TemplateFamily | 'all' | undefined {
  if (value === 'all') return 'all';
  return value && FAMILY_IDS.has(value) ? (value as TemplateFamily) : undefined;
}

/**
 * Apply kit › Templates: every reusable email, message, letter, answer, and
 * snippet in Jobs. `?family=` opens a family; `?t=` opens one template. The
 * open family and template are written back to the address (replacing the
 * entry), so a reload or a shared link reopens the same draft source.
 */
export function TemplatesPage() {
  const signedIn = useSignedIn();
  const { jobs } = useApplyKitSources();
  const myName = useTemplateProfileName();
  const [params, setParams] = useSearchParams();
  const familyParam = parseFamily(params.get('family'));
  const templateParam = params.get('t');
  // `?t=` alone searches every family; with `?family=` it opens inside that family.
  const initialFamily = templateParam && !familyParam ? 'all' : familyParam;

  // A link or Back that changes the address remounts the workbench on it; the
  // address this page writes itself must not, or typing context would reset.
  const written = useRef<string | null>(null);
  const mountKey = useRef('');
  const addressKey = `${familyParam ?? ''}:${templateParam ?? ''}`;
  if (addressKey !== written.current) mountKey.current = addressKey;

  const keepInAddress = useCallback(
    (family: FamilyFilter, templateId: string | null) => {
      if (family === 'suggested') return;
      const next = `${family}:${templateId ?? ''}`;
      if (next === `${params.get('family') ?? ''}:${params.get('t') ?? ''}`) return;
      written.current = next;
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          out.set('family', family);
          if (templateId) out.set('t', templateId);
          else out.delete('t');
          return out;
        },
        { replace: true },
      );
    },
    [params, setParams],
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
    <TemplateWorkbench
      key={mountKey.current}
      context={{ myName }}
      sources={sources}
      canSave={signedIn}
      onSelectionChange={keepInAddress}
      {...(initialFamily ? { initialFamily } : {})}
      {...(templateParam ? { initialTemplateId: templateParam } : {})}
    />
  );
}
