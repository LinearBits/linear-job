import { Suspense, useState } from 'react';
import { Settings2Icon } from 'lucide-react';
import { preloadableLazy } from '@/shell/preloadableLazy';
import { PipelineDialog } from '../PipelineDialog';

const PipelineLifecycleForm = preloadableLazy<{
  popover?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}>(() => import('./PipelineLifecycleForm').then((m) => m.PipelineLifecycleForm));

/** Fetches the rules form; the More menu calls it as "Pipeline rules" is reached for. */
export const preloadPipelineRules = () => void PipelineLifecycleForm.preload();

/** The pipeline rules behind More › Pipeline rules. Closing with unsaved edits asks first. */
export function PipelineRulesDialog({ onClose }: { onClose: () => void }) {
  const [dirty, setDirty] = useState(false);
  return (
    <PipelineDialog
      title="Pipeline rules"
      description="What the tracker does on its own with applications that go quiet."
      icon={Settings2Icon}
      onClose={onClose}
      className="max-w-md"
      dirty={dirty}
    >
      <div className="jobs-dialog__body">
        <Suspense
          fallback={
            <p role="status" className="text-xs text-ink3">
              Loading pipeline rules…
            </p>
          }
        >
          <PipelineLifecycleForm onDirtyChange={setDirty} />
        </Suspense>
      </div>
    </PipelineDialog>
  );
}
