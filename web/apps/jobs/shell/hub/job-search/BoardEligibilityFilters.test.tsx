// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  BoardEligibilityFilters,
  eligibleOnlyActive,
  matchCoverageLabel,
} from './BoardEligibilityFilters';
import { EMPTY_JOBS_FILTER } from './jobsFilterConstants';
import { matchScorerLabel } from './matchScorerLabel';
import { jobAvailabilityNote, jobIsClosed } from './jobAvailability';

const VAULT_APPLIED = { available: true, applied: true, fromVault: true, excludeClearance: true };

describe('eligibleOnlyActive', () => {
  it('follows the vault until the seeker chooses', () => {
    expect(eligibleOnlyActive({}, VAULT_APPLIED)).toBe(true);
    expect(eligibleOnlyActive({}, { ...VAULT_APPLIED, fromVault: false })).toBe(false);
    expect(eligibleOnlyActive({ eligibleOnly: false }, VAULT_APPLIED)).toBe(false);
    expect(eligibleOnlyActive({ eligibleOnly: true }, { ...VAULT_APPLIED, available: false })).toBe(
      false,
    );
    expect(eligibleOnlyActive({}, null)).toBe(false);
  });
});

describe('matchCoverageLabel', () => {
  it('reports partial coverage only', () => {
    expect(matchCoverageLabel({ resumeId: 'r', scored: 1200, total: 4800 })).toBe(
      'Scored 1,200 of 4,800',
    );
    expect(matchCoverageLabel({ resumeId: 'r', scored: 10, total: 10 })).toBeNull();
    expect(matchCoverageLabel({ resumeId: 'r', scored: 0, total: 0 })).toBeNull();
    expect(matchCoverageLabel(null)).toBeNull();
  });
});

describe('matchScorerLabel', () => {
  it('names known scorers and stays quiet otherwise', () => {
    expect(matchScorerLabel('lexicon-v1')).toBe('Keyword match');
    expect(matchScorerLabel('hybrid-v1')).toBe('Keyword + semantic match');
    expect(matchScorerLabel('v9')).toBeNull();
    expect(matchScorerLabel(undefined)).toBeNull();
  });
});

describe('BoardEligibilityFilters', () => {
  it('turns the vault default off and toggles clearance and pay filters', () => {
    const set = vi.fn();
    render(
      <BoardEligibilityFilters
        filter={EMPTY_JOBS_FILTER}
        eligibility={VAULT_APPLIED}
        payPostedCount={42}
        set={set}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Only roles I'm eligible for/ }));
    expect(set).toHaveBeenLastCalledWith({ eligibleOnly: false });
    fireEvent.click(screen.getByRole('button', { name: /Hide roles needing clearance/ }));
    expect(set).toHaveBeenLastCalledWith({ excludeClearance: true });
    fireEvent.click(screen.getByRole('button', { name: /Pay posted/ }));
    expect(set).toHaveBeenLastCalledWith({ payTransparency: 'disclosed' });
  });

  it('disables the eligibility toggle without vault data', () => {
    render(
      <BoardEligibilityFilters
        filter={EMPTY_JOBS_FILTER}
        eligibility={{
          available: false,
          applied: false,
          fromVault: false,
          excludeClearance: false,
        }}
        set={vi.fn()}
      />,
    );
    const toggle = screen.getByRole('button', { name: /Only roles I'm eligible for/ });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('job availability', () => {
  it('treats gone and unverified postings as closed and notes unverified ones', () => {
    expect(jobIsClosed('active')).toBe(false);
    expect(jobIsClosed('gone')).toBe(true);
    expect(jobIsClosed('unverified')).toBe(true);
    expect(jobAvailabilityNote('unverified')).toBe("Unverified · can't apply");
    expect(jobAvailabilityNote('gone')).toBeNull();
  });
});
