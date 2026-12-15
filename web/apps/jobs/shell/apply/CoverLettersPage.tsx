import { PanelLoading } from './PanelLoading';
import { CoverLettersPanel } from './cover-letters/CoverLettersPanel';
import { useApplyKitSources } from './useApplyKitSources';

/** Auto-apply › Cover letters: the generator beside the saved letters on wide screens. */
export function CoverLettersPage() {
  const { resumes, jobs, loading, error, retry } = useApplyKitSources();
  if (loading) return <PanelLoading label="Loading cover letters" />;
  return (
    <CoverLettersPanel resumes={resumes} jobs={jobs} sourcesError={error} onRetrySources={retry} />
  );
}
