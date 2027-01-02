import type { BuiltInJobsToolId } from '@jobs/lib/featureRegistry';

export interface JobsToolContext {
  readonly applicationId?: string | undefined;
  readonly jobId?: string | undefined;
  readonly title?: string | undefined;
  readonly company?: string | undefined;
  readonly url?: string | undefined;
  readonly description?: string | undefined;
  readonly resumeId?: string | undefined;
  readonly orgId?: string | undefined;
}

export interface JobsToolRequest {
  readonly toolId: BuiltInJobsToolId;
  readonly context?: JobsToolContext | undefined;
}
