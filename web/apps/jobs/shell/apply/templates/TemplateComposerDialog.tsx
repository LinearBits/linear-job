import { useMemo } from 'react';
import { PenLineIcon } from 'lucide-react';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { templatesForStage, type TemplateContext } from './jobTemplates';
import { TemplateWorkbench } from './TemplateWorkbench';
import { useTemplateProfileName } from './useTemplateProfileName';
import { WritingKitToolbarProvider } from '../writing-kit/WritingKitToolbar';

/**
 * Draft a message for one tracked role: the templates that fit its stage come
 * first, with the role, company, and contact already filled in.
 */
export function TemplateComposerDialog({
  status,
  context,
  onClose,
}: {
  status: ApplicationStatus;
  context: TemplateContext;
  onClose: () => void;
}) {
  const signedIn = useSignedIn();
  const myName = useTemplateProfileName();
  const suggested = useMemo(() => templatesForStage(status), [status]);
  const role = context.role?.trim();
  const company = context.company?.trim();

  return (
    <PipelineDialog
      title="Draft a message"
      description={[role, company].filter(Boolean).join(' · ') || 'Templates for this role'}
      icon={PenLineIcon}
      onClose={onClose}
      className="max-w-5xl"
    >
      <div className="jobs-dialog__body">
        {/* A dialog keeps its own controls, even when opened from inside the Writing Kit. */}
        <WritingKitToolbarProvider value={null}>
          <TemplateWorkbench
            context={{ ...context, myName: context.myName || myName }}
            suggested={suggested}
            canSave={signedIn}
            compact
          />
        </WritingKitToolbarProvider>
      </div>
    </PipelineDialog>
  );
}
