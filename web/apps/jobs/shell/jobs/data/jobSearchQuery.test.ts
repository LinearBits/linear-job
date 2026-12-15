import { describe, expect, it } from 'vitest';
import { buildJobSearchQuery } from './jobSearchQuery';

describe('buildJobSearchQuery eligibility, pay transparency and cursor', () => {
  it('sends explicit eligibility choices, pay transparency and the keyset cursor', () => {
    const params = new URLSearchParams(
      buildJobSearchQuery({
        sponsorship: 'not_false',
        eligibleOnly: false,
        excludeClearance: true,
        payTransparency: 'disclosed',
        cursor: 'abc',
      }).slice(1),
    );
    expect(params.get('sponsorship')).toBe('not_false');
    expect(params.get('eligibleOnly')).toBe('false');
    expect(params.get('excludeClearance')).toBe('true');
    expect(params.get('payTransparency')).toBe('disclosed');
    expect(params.get('cursor')).toBe('abc');
  });

  it('leaves eligibility to the server default when unset', () => {
    const qs = buildJobSearchQuery({ q: 'go' });
    expect(qs).not.toContain('eligibleOnly');
    expect(qs).not.toContain('excludeClearance');
    expect(qs).not.toContain('cursor');
  });
});
