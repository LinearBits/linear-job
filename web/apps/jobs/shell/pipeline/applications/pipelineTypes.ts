import type {
  Application,
  ApplicationCounts,
  ApplicationPatch,
  ApplicationStatus,
} from '@jobs/shell/jobs/data/jobsApi';
import type { ApplicationUrlInput } from './applicationsByUrlApi';
import type { ParsedSpreadsheetLeadFields } from './trackerLeadImport';

export type PipelineMutationResult =
  | {
      ok: true;
      /** Adds only: false when the role was already tracked (nothing new was added). */
      created?: boolean;
      /** Adds only: the stage the role is tracked at after the call. */
      status?: ApplicationStatus;
      /** Adds only: the stage a role already on the board had before the call, when known. */
      previous?: ApplicationStatus;
      /** The created or saved application record when available. */
      application?: Application;
      /** Patches only: the row changed elsewhere and the person kept that version. */
      resolution?: 'theirs';
    }
  | { ok: false; error: string; application?: Application };

export interface PipelineApplications {
  applications: Application[];
  /** Server pipeline aggregate; absent for guests (count loaded rows instead). */
  counts: ApplicationCounts | undefined;
  total: number;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  needsRefresh: boolean;
  reload: () => void;
  loadMore: () => void;
  move: (id: string, status: ApplicationStatus) => Promise<PipelineMutationResult>;
  /** `base`: the row the edit started from (an editor's); the row as it is now when omitted. */
  patch: (
    id: string,
    patch: ApplicationPatch,
    base?: Application,
  ) => Promise<PipelineMutationResult>;
  remove: (id: string) => Promise<PipelineMutationResult>;
  addJob: (jobId: string, options?: AddJobOptions) => Promise<PipelineMutationResult>;
  addUrl: (input: ApplicationUrlInput) => Promise<PipelineMutationResult>;
  /**
   * The stage each catalog job is tracked at, in one read per hundred jobs (an
   * import asks once, not per row). Untracked jobs are absent; null when the
   * read failed.
   */
  trackedStatuses: (
    jobIds: readonly string[],
  ) => Promise<ReadonlyMap<string, ApplicationStatus> | null>;
}

export interface AddJobOptions {
  resumeId?: string;
  status?: ApplicationStatus;
  appliedAt?: string;
  /** Lead metadata & notes imported or captured alongside a catalog role. */
  leadFields?: ParsedSpreadsheetLeadFields;
  /** Previously created application id when retrying a failed metadata patch. */
  existingApplicationId?: string;
  /**
   * What the server says this job is tracked at (from `trackedStatuses`): a
   * stage, or null when it is not tracked. Left out when that read failed or
   * was not made; the board's row is the fallback then.
   */
  tracked?: ApplicationStatus | null;
}
