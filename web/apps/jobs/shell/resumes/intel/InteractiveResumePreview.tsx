// The studio's résumé preview: the shared insight layer, with cards for each
// skill and title. Never used on export paths.

import type { ReactNode } from 'react';
import { ResumeInsightLayer } from '@jobs/shell/resume-insight/ResumeInsightLayer';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { SkillIntelCard } from './SkillIntelCard';
import { TitleIntelCard } from './TitleIntelCard';

export function ResumeEntityPopoverLayer({
  mapping,
  className,
  allowClickThrough = false,
  prefetchOnMount = true,
  onAddSkill,
  children,
}: {
  mapping: ResumeMapping;
  className?: string | undefined;
  allowClickThrough?: boolean | undefined;
  prefetchOnMount?: boolean | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
  children: ReactNode;
}) {
  return (
    <ResumeInsightLayer
      resume={mapping}
      audience="candidate"
      titles
      eager={prefetchOnMount}
      className={className}
      allowClickThrough={allowClickThrough}
      cardWidth={416}
      renderCard={(term, finder) =>
        term.kind === 'title' ? (
          <TitleIntelCard title={term.key} />
        ) : (
          <SkillIntelCard
            skillKey={term.key}
            finder={finder}
            mapping={mapping}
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
  xrayMode = false,
  onAddSkill,
}: {
  mapping: ResumeMapping;
  templateId?: string | undefined;
  redactContact?: boolean | undefined;
  className?: string | undefined;
  templateClassName?: string | undefined;
  xrayMode?: boolean | undefined;
  onAddSkill?: ((skillName: string) => void) | undefined;
}) {
  return (
    <ResumeEntityPopoverLayer mapping={mapping} className={className} onAddSkill={onAddSkill}>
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
