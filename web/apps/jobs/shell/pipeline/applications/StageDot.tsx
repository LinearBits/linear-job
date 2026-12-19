import { TONE_BAR, type UiTone } from '@linearbits/design/ui/tone';
import type { PipelineStageId } from '@jobs/shell/hub/applications/pipelineMeta';

export const STAGE_TONES = {
  saved: 'muted',
  in_progress: 'warn',
  applied: 'accent',
  interviewing: 'warn',
  offer: 'good',
  closed: 'bad',
} satisfies Record<PipelineStageId, UiTone>;

export function StageDot({ stage }: { stage: PipelineStageId }) {
  return (
    <span
      aria-hidden
      className="jobs-dot"
      style={{ backgroundColor: TONE_BAR[STAGE_TONES[stage]] }}
    />
  );
}
