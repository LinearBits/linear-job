import { describe, expect, it } from 'vitest';
import { EmployerApiError } from '@jobs/platform/api/employerApi';
import { compactError, roleTitle, statusColor } from './employerUi';
import { deliveryLabel } from './EmployerInbox';
import { jobEditorProblem, salaryProblem, salaryWarning } from './EmployerJobs';

describe('employer copy helpers', () => {
  it('turns terse server keys into plain sentences and keeps real messages', () => {
    expect(compactError(new EmployerApiError('insufficient organization role', 403))).toMatch(
      /Your role on this team/,
    );
    expect(compactError(new EmployerApiError('Not Found', 404))).toMatch(/no longer exists/);
    expect(
      compactError(new EmployerApiError('The minimum salary is higher than the maximum.', 400)),
    ).toBe('The minimum salary is higher than the maximum.');
    expect(compactError('boom')).toMatch(/Something went wrong/);
    // The rate limiter's raw key read as an error code on the Hiring error card.
    expect(compactError(new EmployerApiError('rate limit exceeded', 429))).toMatch(
      /Too many requests at once/,
    );
  });

  it('names untitled roles', () => {
    expect(roleTitle('  ')).toBe('Untitled role');
    expect(roleTitle(null)).toBe('Untitled role');
    expect(roleTitle('Staff Engineer')).toBe('Staff Engineer');
  });

  it('colours statuses by meaning, not by brand hue', () => {
    expect(statusColor('rejected')).toBe('var(--bad)');
    expect(statusColor('manual_pending')).toBe('var(--warn)');
    expect(statusColor('verified')).toBe('var(--good)');
    expect(statusColor('draft')).toBeUndefined();
  });

  it('labels message delivery in words and hides unknown keys', () => {
    expect(deliveryLabel('received')).toBe('Delivered in LinearBits');
    expect(deliveryLabel('failed')).toBe('Failed to send');
    expect(deliveryLabel('mystery_state')).toBe('');
  });
});

describe('salary checks', () => {
  it('blocks values the server refuses and warns on a likely typo', () => {
    expect(salaryProblem(0, null)).toMatch(/more than zero/);
    expect(salaryProblem(120000, 3_000_000_000)).toMatch(/too large/);
    expect(salaryProblem(120000, 160000)).toBe('');
    expect(salaryWarning(15000, 1_500_000)).toMatch(/ten times/);
    expect(salaryWarning(120000, 160000)).toBe('');
  });

  it('reports an inverted range as the reason a draft cannot save', () => {
    const draft = {
      title: 'Engineer',
      workMode: 'remote' as const,
      employmentType: 'full_time' as const,
      sponsorship: false,
      skills: [],
      benefits: [],
      description: '',
      screeningQuestions: [],
      applicationRoute: 'internal' as const,
      salaryMin: 200000,
      salaryMax: 100000,
    };
    expect(jobEditorProblem(draft)).toMatch(/Swap them to save/);
    expect(jobEditorProblem({ ...draft, salaryMax: 250000 })).toBe('');
  });
});
