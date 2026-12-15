// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActiveFilterChips } from './ActiveFilterChips';
import {
  chosenSponsorship,
  clearedEligibility,
  effectiveExcludeClearance,
  effectiveSponsorship,
} from './boardEligibilityState';
import { countActiveFilters, EMPTY_JOBS_FILTER } from './jobsFilterConstants';
import { jobsFilterToSearchParams, resolveInitialJobsFilter } from './jobSearchRouteState';

afterEach(() => {
  cleanup();
});

const VAULT = {
  available: true,
  applied: true,
  fromVault: true,
  sponsorship: 'not_false',
  excludeClearance: true,
  vaultSponsorship: 'not_false',
  vaultExcludeClearance: true,
};

describe('vault-derived eligibility controls', () => {
  it('show the vault defaults until the seeker chooses', () => {
    expect(effectiveSponsorship({ sponsorship: '' }, VAULT)).toBe('not_false');
    expect(effectiveExcludeClearance({}, VAULT)).toBe(true);
    expect(effectiveSponsorship({ sponsorship: 'true' }, VAULT)).toBe('true');
    expect(effectiveSponsorship({ sponsorship: 'any' }, VAULT)).toBe('');
    expect(effectiveExcludeClearance({ excludeClearance: false }, VAULT)).toBe(false);
    expect(effectiveSponsorship({ sponsorship: '', eligibleOnly: false }, VAULT)).toBe('');
    expect(effectiveExcludeClearance({ eligibleOnly: false }, VAULT)).toBe(false);
    expect(effectiveSponsorship({ sponsorship: '' }, null)).toBe('');
  });

  it('store an explicit off value only over a vault default', () => {
    expect(chosenSponsorship('', { sponsorship: '' }, VAULT)).toBe('any');
    expect(chosenSponsorship('', { sponsorship: '' }, { ...VAULT, vaultSponsorship: '' })).toBe('');
    expect(chosenSponsorship('', { sponsorship: '', eligibleOnly: false }, VAULT)).toBe('');
    expect(chosenSponsorship('true', { sponsorship: '' }, VAULT)).toBe('true');
  });

  it('clear all turns the vault filter off too', () => {
    expect(clearedEligibility(VAULT)).toEqual({ eligibleOnly: false });
    expect(clearedEligibility({ ...VAULT, available: false, applied: false })).toEqual({});
    expect(clearedEligibility(null)).toEqual({});
  });
});

describe('eligible roles chip', () => {
  it('counts as a filter and removes the vault filter', () => {
    expect(countActiveFilters(EMPTY_JOBS_FILTER, VAULT)).toBe(1);
    expect(countActiveFilters({ ...EMPTY_JOBS_FILTER, eligibleOnly: false }, VAULT)).toBe(0);
    expect(countActiveFilters({ ...EMPTY_JOBS_FILTER, sponsorship: 'any' }, null)).toBe(0);
    const onFilter = vi.fn();
    render(
      <ActiveFilterChips
        filter={EMPTY_JOBS_FILTER}
        eligibility={VAULT}
        onFilter={onFilter}
        onClearAll={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText('Remove filter Eligible roles only'));
    expect(onFilter).toHaveBeenCalledWith({ ...EMPTY_JOBS_FILTER, eligibleOnly: false });
  });

  it('is not shown once the seeker turned the vault filter off', () => {
    render(
      <ActiveFilterChips
        filter={{ ...EMPTY_JOBS_FILTER, eligibleOnly: false, sponsorship: 'any' }}
        eligibility={{ ...VAULT, applied: false }}
        onFilter={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Remove filter Eligible roles only')).toBeNull();
    expect(screen.queryByLabelText(/Remove filter .*sponsor/i)).toBeNull();
  });
});

describe('eligibility URL state', () => {
  it('round-trips explicit off values, not_false and pay posted', () => {
    const filter = {
      ...EMPTY_JOBS_FILTER,
      eligibleOnly: false,
      excludeClearance: false,
      sponsorship: 'not_false' as const,
      payTransparency: 'disclosed' as const,
    };
    const params = jobsFilterToSearchParams(new URLSearchParams(), filter);
    expect(params.get('eligibleOnly')).toBe('false');
    expect(params.get('excludeClearance')).toBe('false');
    expect(params.get('sponsorship')).toBe('not_false');
    expect(params.get('payTransparency')).toBe('disclosed');
    expect(resolveInitialJobsFilter(params.toString())).toMatchObject({
      eligibleOnly: false,
      excludeClearance: false,
      sponsorship: 'not_false',
      payTransparency: 'disclosed',
    });
    const anyParams = jobsFilterToSearchParams(params, {
      ...EMPTY_JOBS_FILTER,
      sponsorship: 'any',
    });
    expect(anyParams.has('eligibleOnly')).toBe(false);
    expect(anyParams.has('excludeClearance')).toBe(false);
    expect(resolveInitialJobsFilter(anyParams.toString()).sponsorship).toBe('any');
  });
});
