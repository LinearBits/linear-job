// The studio's résumé preview: the shared insight layer, with cards that add
// what the job market says about each skill and title. Never used on export paths.

import { useEffect, type ReactNode } from 'react';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { ResumeInsightLayer } from '@/shell/resume-insight/ResumeInsightLayer';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { prefetchResumeIntel } from './intelCache';
import { SkillIntelCard } from './SkillIntelCard';
import { TitleIntelCard } from './TitleIntelCard';

export function ResumeEntityPopoverLayer({
  mapping,
  country = '',
  className,
  allowClickThrough = false,
  prefetchOnMount = true,
  onAddSkill,
  children,
}: {
  mapping: ResumeMapping;
  country?: string | undefined;
  className?: string | undefined;
  allowClickThrough?: boolean | undefined;
  prefetchOnMount?: boolean | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
  children: ReactNode;
}) {
  const runtime = useAppRuntime();
  // One batch roundtrip per distinct entity set; no-ops on unrelated edits.
  useEffect(() => {
    if (prefetchOnMount) prefetchResumeIntel(mapping, country, runtime);
  }, [mapping, country, prefetchOnMount, runtime]);

  return (
    <ResumeInsightLayer
      resume={mapping}
      audience="candidate"
      titles
      eager={prefetchOnMount}
      className={className}
      allowClickThrough={allowClickThrough}
      onInterest={() => prefetchResumeIntel(mapping, country, runtime)}
      cardWidth={416}
      renderCard={(term, finder) =>
        term.kind === 'title' ? (
          <TitleIntelCard
            title={term.key}
            country={country}
            mapping={mapping}
            onAddSkill={onAddSkill}
          />
        ) : (
          <SkillIntelCard
            skillKey={term.key}
            finder={finder}
            mapping={mapping}
            country={country}
            onAddSkill={onAddSkill}
          />
        )
      }
    >
      {children}
    </ResumeInsightLayer>
  );
}

export function InteractiveResumePreview({
  mapping,
  templateId,
  redactContact = false,
  className,
  templateClassName,
  country = '',
  xrayMode = false,
  onAddSkill,
}: {
  mapping: ResumeMapping;
  templateId?: string | undefined;
  redactContact?: boolean | undefined;
  className?: string | undefined;
  templateClassName?: string | undefined;
  country?: string | undefined;
  xrayMode?: boolean | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
}) {
  return (
    <ResumeEntityPopoverLayer
      mapping={mapping}
      country={country}
      className={className}
      onAddSkill={onAddSkill}
    >
      <ResumeTemplate
        interactive
        xrayMode={xrayMode}
        mapping={mapping}
        templateId={templateId}
        redactContact={redactContact}
        className={templateClassName}
      />
    </ResumeEntityPopoverLayer>
  );
}
