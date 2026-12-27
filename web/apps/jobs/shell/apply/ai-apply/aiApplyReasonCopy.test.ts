import { describe, expect, it } from 'vitest';
import type { AIApplyRun } from './aiApplyApi';
import { blockerGuidance as guidanceForRun } from './aiApplyHelpers';
import { canceledReason, needsUserReason, queueSkipReason } from './aiApplyReasonCopy';

const blockerGuidance = (reason: string) => guidanceForRun({ reason } as AIApplyRun);

describe('AI Apply reason copy', () => {
  it('never tells the member to apply again when Submit may have gone through', () => {
    const copy = [
      needsUserReason('uncertain-submit'),
      blockerGuidance('uncertain-submit').title,
      blockerGuidance('uncertain-submit').actionHint,
      queueSkipReason('possible-previous-submit'),
    ].join(' ');

    expect(copy).not.toMatch(/apply yourself/i);
    expect(needsUserReason('uncertain-submit')).toMatch(
      /may already be sent\. Check the employer site or confirmation email before retrying/,
    );
    expect(queueSkipReason('possible-previous-submit')).toMatch(
      /may already have submitted .* check the employer site and your email first/,
    );
  });

  it('sends a job-board page back to the board or the employer site', () => {
    expect(needsUserReason('job-board')).toBe(
      'This is a job-board page (LinkedIn, Indeed, …). Finish it there, or open the employer’s own site.',
    );
    expect(blockerGuidance('job-board').title).toBe(
      'This is a job-board page (LinkedIn, Indeed, …)',
    );
    expect(queueSkipReason('job-board')).toMatch(/only a job-board link .* employer’s own site/);
    expect(canceledReason('job-board')).toMatch(/^Only a job-board link .* employer’s own site\.$/);
  });

  it('points to an answer box only when the page shows one', () => {
    const open = { reason: 'unknown-field:Why us?', steps: [] } as unknown as AIApplyRun;
    expect(guidanceForRun(open, 'retry').actionHint).toBe(
      'Answer it below and retry, or finish in the employer tab.',
    );
    expect(guidanceForRun(open, 'none').actionHint).toBe(
      'Answer it in the employer tab and submit there, then choose “I finished it”.',
    );
    expect(guidanceForRun(open, 'save').actionHint).toMatch(/save your answer below/);
  });

  it('keeps the server words for other skips', () => {
    expect(queueSkipReason('already applied')).toBe('already applied');
    expect(queueSkipReason('reapply_cooldown')).toMatch(/applied to a matching role here recently/);
  });
});
