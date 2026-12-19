import type { JobsHue } from '@jobs/design/jobsHue';
import { isStagePromotion } from '@jobs/lib/types/pipelineStageOrder';
import type { ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';

export { isStagePromotion };

export const APPLICATION_STATUSES: ApplicationStatus[] = [
  'tentative',
  'saved',
  'in_progress',
  'applied',
  'interviewing',
  'offer',
  'accepted',
  'rejected',
  'withdrawn',
  'no_response',
];

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  tentative: 'Tentative · review',
  no_response: 'No response',
  saved: 'Saved',
  in_progress: 'In progress',
  applied: 'Applied',
  interviewing: 'Interviewing',
  offer: 'Offer',
  accepted: 'Offer accepted',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

export function statusLabel(status: ApplicationStatus): string {
  return STATUS_LABELS[status] ?? status;
}

export type PipelineStageId =
  | 'saved'
  | 'in_progress'
  | 'applied'
  | 'interviewing'
  | 'offer'
  | 'closed';

export interface PipelineStage {
  id: PipelineStageId;
  label: string;
  /** Statuses that live in this column. */
  statuses: readonly ApplicationStatus[];
  /** Status a card gets when it is moved into this column. */
  target: ApplicationStatus;
  /** One line that tells the user what belongs here. */
  hint: string;
  dot: string;
  /** The column's accent in the Jobs palette (matches the home tracker card). */
  hue: JobsHue;
}

/** The board's five columns, left to right. Rejected and withdrawn share "Closed". */
export const PIPELINE_STAGES: readonly PipelineStage[] = [
  {
    id: 'saved',
    label: 'Saved',
    statuses: ['tentative', 'saved'],
    target: 'saved',
    hint: 'Roles you are considering',
    dot: 'bg-ink3',
    hue: 'sky',
  },
  {
    id: 'in_progress',
    label: 'In progress',
    statuses: ['in_progress'],
    target: 'in_progress',
    hint: 'Applications started — finish submitting',
    dot: 'bg-warn',
    hue: 'amber',
  },
  {
    id: 'applied',
    label: 'Applied',
    statuses: ['applied'],
    target: 'applied',
    hint: 'Waiting to hear back',
    dot: 'bg-accent',
    hue: 'indigo',
  },
  {
    id: 'interviewing',
    label: 'Interviewing',
    statuses: ['interviewing'],
    target: 'interviewing',
    hint: 'Screens, loops and take-homes',
    dot: 'bg-warn',
    hue: 'amber',
  },
  {
    id: 'offer',
    label: 'Offer',
    statuses: ['offer', 'accepted'],
    target: 'offer',
    hint: 'Offers & accepted roles',
    dot: 'bg-good',
    hue: 'emerald',
  },
  {
    id: 'closed',
    label: 'Closed',
    statuses: ['rejected', 'withdrawn', 'no_response'],
    target: 'rejected',
    hint: 'Rejected, withdrawn or no response',
    dot: 'bg-bad',
    hue: 'rose',
  },
];

export function stageOf(status: ApplicationStatus): PipelineStage {
  return PIPELINE_STAGES.find((stage) => stage.statuses.includes(status)) ?? PIPELINE_STAGES[0]!;
}

/** Statuses that count as an active application (the nav badge and headline stat). */
export function isActiveStatus(status: ApplicationStatus): boolean {
  return (
    status === 'tentative' ||
    status === 'saved' ||
    status === 'in_progress' ||
    status === 'applied' ||
    status === 'interviewing' ||
    status === 'offer'
  );
}
