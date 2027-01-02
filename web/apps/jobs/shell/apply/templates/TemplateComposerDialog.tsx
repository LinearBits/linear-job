import { useMemo, useState } from 'react';
import { PenLineIcon } from 'lucide-react';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import { useSignedIn } from '@jobs/hooks/useSignedIn';
import { PipelineDialog } from '@jobs/shell/pipeline/PipelineDialog';
import { templatesForStage } from './jobTemplates';
import { TemplateWorkbench, type WorkbenchView } from './TemplateWorkbench';
import type { TemplateContext } from './writingContext';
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
  const fits = useMemo(() => templatesForStage(status), [status]);
  const [view, setView] = useState<WorkbenchView>({
    filter: fits.length > 0 ? 'fits' : 'all',
    templateId: null,
  });
  const role = context.role?.trim();
  const company = context.company?.trim();

  return (
    <PipelineDialog
      title="Draft a message"
      description={[role, company].filter(Boolean).join(' · ') || 'Templates for this role'}
      icon={PenLineIcon}
      hue="indigo"
      onClose={onClose}
      className="max-w-5xl"
    >
      <div className="jobs-dialog__body">
        {/* A dialog keeps its own controls, even when opened from inside the Writing Kit. */}
        <WritingKitToolbarProvider value={null}>
          <TemplateWorkbench
            view={view}
            onViewChange={setView}
            context={context}
            fits={fits}
            canSave={signedIn}
          />
        </WritingKitToolbarProvider>
      </div>
    </PipelineDialog>
  );
}
