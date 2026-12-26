import { Link } from 'react-router-dom';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import type { AIApplyOpenApplication } from '@jobs/shell/apply/ai-apply/aiApplyApi';

export function AIApplyRunLink({ run }: { run: AIApplyOpenApplication }) {
  const label =
    run.status === 'needs_user'
      ? 'AI needs you'
      : run.status === 'running'
        ? 'AI running'
        : 'AI queued';
  return (
    <Link className="jobs-tag" to={`${JOBS_PATHS.applyAI}?run=${encodeURIComponent(run.runId)}`}>
      <span aria-hidden className="jobs-dot jobs-dot--accent" />
      {label}
    </Link>
  );
}
