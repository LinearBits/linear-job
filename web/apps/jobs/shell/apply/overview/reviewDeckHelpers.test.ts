import { describe, expect, it } from 'vitest';
import { approvedForAiApplyText, reviewSkipText } from './reviewDeckHelpers';

describe('reviewSkipText', () => {
  it('explains a citizenship-only role', () => {
    expect(reviewSkipText('citizenship-required')).toContain(
      'open only to citizens or permanent residents',
    );
    expect(
      approvedForAiApplyText('Engineer', { queued: false, skipReason: 'citizenship-required' })
        .text,
    ).toContain('AI Apply will skip it: It is open only to citizens');
  });

  it('keeps the unchecked and fallback lines', () => {
    expect(reviewSkipText('eligibility-unchecked')).toContain('could not be checked');
    expect(reviewSkipText('something-new')).toBe('Your work eligibility rules it out.');
  });
});
