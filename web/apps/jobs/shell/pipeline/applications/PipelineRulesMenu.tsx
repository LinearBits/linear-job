import { Suspense } from 'react';
import { Settings2Icon } from 'lucide-react';
import { preloadableLazy } from '@/shell/preloadableLazy';
import { FilterDropdown } from '@jobs/shell/hub/job-search/FilterDropdown';

const PipelineLifecycleForm = preloadableLazy<{ popover?: boolean }>(() =>
  import('./PipelineLifecycleForm').then((m) => m.PipelineLifecycleForm),
);
const preloadForm = () => void PipelineLifecycleForm.preload();

/** The pipeline rules behind the toolbar's Rules button; the form loads as it is reached for. */
export function PipelineRulesMenu() {
  return (
    <span className="contents" onPointerOver={preloadForm} onFocus={preloadForm}>
      <FilterDropdown label="Rules" icon={Settings2Icon} value={null} active={false} width={340}>
        {() => (
          <Suspense
            fallback={
              <p role="status" className="p-3 text-xs text-ink3">
                Loading pipeline rules…
              </p>
            }
          >
            <PipelineLifecycleForm popover />
          </Suspense>
        )}
      </FilterDropdown>
    </span>
  );
}
