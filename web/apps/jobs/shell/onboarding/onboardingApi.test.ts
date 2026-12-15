import { describe, expect, it } from 'vitest';
import { countedSetupSteps, setupDoneCount, SETUP_STEPS, type SetupStatus } from './onboardingApi';

const STATUS: SetupStatus = {
  resume: true,
  preferences: true,
  applyInbox: true,
  aiApply: true,
  aiApplyMode: 'manual',
  matching: false,
  kit: false,
  vault: true,
  vaultMissing: [],
  companion: true,
};

describe('setup steps', () => {
  it('follows the server order, with the form basics before matching and the Companion before the kit', () => {
    expect(SETUP_STEPS).toEqual(['resume', 'preferences', 'vault', 'matching', 'companion', 'kit']);
  });

  it('counts the Companion only where it is required', () => {
    expect(countedSetupSteps('required')).toHaveLength(6);
    expect(countedSetupSteps('optional')).not.toContain('companion');
    expect(countedSetupSteps('hidden')).not.toContain('companion');
    expect(setupDoneCount(STATUS, 'required')).toBe(4);
    expect(setupDoneCount(STATUS, 'optional')).toBe(3);
  });

  it('reads a status from an older server without the new steps as not done', () => {
    const { vault: _vault, companion: _companion, ...older } = STATUS;
    expect(setupDoneCount(older, 'required')).toBe(2);
  });
});
