/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import { JobCard } from './JobCard';

const ROLE: JobSummary = {
  id: 'job-1',
  companyId: 'company-1',
  companyName: 'Stripe',
  companySlug: 'stripe',
  companyLogoUrl: '',
  source: 'greenhouse',
  title: 'Senior Backend Engineer',
  location: 'Chicago, United States',
  remote: true,
  department: 'Engineering',
  workMode: 'remote',
  employmentType: 'full_time',
  seniority: 'senior',
  salaryMin: 175_000,
  salaryMax: 215_000,
  salaryCurrency: 'USD',
  sponsorship: true,
  applicationChannel: 'external',
  applyUrl: 'https://stripe.example/jobs/job-1',
  status: 'active',
  ghostScore: 12,
  firstSeenAt: '2026-07-10T00:00:00Z',
  lastSeenAt: '2026-07-20T00:00:00Z',
  lastChangedAt: '2026-07-20T00:00:00Z',
  postedAt: '2026-07-18T00:00:00Z',
};

function openMore(title = ROLE.title) {
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${title}` }));
  return screen.getByRole('dialog', { name: `More actions for ${title}` });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-20T12:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('JobCard', () => {
  it.each([
    ['2026-06-15T00:00:00Z', 'Old · 30–59 days'],
    ['2026-05-01T00:00:00Z', 'Very old · 60+ days'],
  ])('blocks old active postings (%s)', (postedAt, label) => {
    render(
      <JobCard
        job={{ ...ROLE, postedAt, lastSeenAt: postedAt }}
        match={null}
        application={null}
        canSave
        onAIApply={vi.fn()}
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.queryByRole('button', { name: `Apply for ${ROLE.title}` })).toBeNull();
    const menu = openMore();
    expect(within(menu).queryByRole('button', { name: /^Open original posting/ })).toBeNull();
    expect(within(menu).queryByRole('button', { name: /^AI Apply/ })).toBeNull();
  });

  it('keeps 30–89 day evergreen roles applyable when verified active within 48 hours', () => {
    render(
      <JobCard
        job={{
          ...ROLE,
          postedAt: '2026-06-05T00:00:00Z',
          firstSeenAt: '2026-06-05T00:00:00Z',
          lastSeenAt: '2026-07-20T00:00:00Z',
        }}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    const applyBtn = screen.getByRole('button', { name: `Apply for ${ROLE.title}` });
    expect(applyBtn.getAttribute('data-eligibility')).toBe('evergreen');
    expect(applyBtn.getAttribute('title')).toContain('confirmed active');
    expect(screen.getByText(/Verified active/)).toBeTruthy();
  });

  it('renders a compact card with no artwork banner and clear actions', () => {
    const { container } = render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(container.querySelector('.job-card-scene')).toBeNull();
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: ROLE.title })).toBeTruthy();
    expect(screen.getByText('$175K–$215K')).toBeTruthy();
    expect(screen.getByText('Remote')).toBeTruthy();
    expect(screen.getByText('Full-time')).toBeTruthy();
    expect(screen.getByText('Senior')).toBeTruthy();
    expect(screen.getByText('Visa sponsor')).toBeTruthy();
    expect(screen.getByText('via Greenhouse')).toBeTruthy();
    // Low ghost risk is the quiet default; only medium/high earns a badge.
    expect(screen.queryByLabelText('Ghost risk 12%')).toBeNull();
    expect(screen.getByLabelText(/^Freshness:/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Apply for Senior Backend Engineer/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Apply for Senior Backend Engineer' })).toBeTruthy();
  });

  it('shows matched skills as chips beside the match score', () => {
    render(
      <JobCard
        job={{ ...ROLE, title: 'Senior TypeScript Engineer' }}
        match={{
          score: 87,
          matchedSkills: ['TypeScript', 'React', 'PostgreSQL'],
          missingSkills: [],
          verdict: 'Excellent fit',
        }}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(screen.getByText('TypeScript')).toBeTruthy();
    expect(screen.getByText('React')).toBeTruthy();
    expect(screen.getByText('PostgreSQL')).toBeTruthy();
    expect(screen.getByTitle('87% skill match')).toBeTruthy();
    expect(screen.getByLabelText(/^Freshness:/)).toBeTruthy();
  });

  it('keeps opening, saving, and compare selection independently actionable', async () => {
    const onOpen = vi.fn();
    const onSave = vi.fn().mockResolvedValue(null);
    const onToggleSelect = vi.fn();

    render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        selectable
        onToggleSelect={onToggleSelect}
        onOpen={onOpen}
        onSave={onSave}
      />,
    );

    // Compare is a ⋯ action until the role is in the comparison.
    expect(screen.queryByRole('checkbox', { name: /Select Senior Backend Engineer/ })).toBeNull();
    openMore();
    fireEvent.click(screen.getByRole('button', { name: /^Add to compare/ }));
    expect(onToggleSelect).toHaveBeenCalledWith(ROLE);

    fireEvent.click(screen.getByRole('button', { name: 'Apply for Senior Backend Engineer' }));
    expect(onOpen).toHaveBeenCalledWith('job-1');

    fireEvent.click(screen.getByRole('button', { name: `Save ${ROLE.title}` }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('job-1'));
  });

  it('honors optional insight visibility without hiding core job details', () => {
    render(
      <JobCard
        job={ROLE}
        match={{
          score: 87,
          matchedSkills: ['TypeScript'],
          missingSkills: [],
          verdict: 'Excellent fit',
        }}
        application={null}
        canSave
        signalVisibility={{ salary: false, match: false, freshness: false, ghostRisk: false }}
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(screen.getByRole('heading', { name: ROLE.title })).toBeTruthy();
    expect(screen.queryByText('$175K–$215K')).toBeNull();
    expect(screen.queryByTitle('87% skill match')).toBeNull();
    expect(screen.queryByLabelText(/^Freshness:/)).toBeNull();
    expect(screen.queryByLabelText('Ghost risk 12%')).toBeNull();
    expect(screen.getByText('via Greenhouse')).toBeTruthy();
  });

  it('renders the salary range and apply action in compact row mode', () => {
    const { container } = render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    // Narrow rows carry pay in the meta line; wide rows in the facts column.
    expect(screen.getAllByText('$175K–$215K')).toHaveLength(2);
    expect(container.querySelector('.jobs-job-row__facts')?.textContent).toContain('$175K–$215K');
    expect(container.querySelector('.job-card-scene-row')).toBeNull();
    const apply = screen.getByRole('button', { name: 'Apply for Senior Backend Engineer' });
    // One quiet Apply per row, not a gradient button on every result.
    expect(apply.className).toContain('jobs-btn-soft');
    expect(apply.className).not.toContain('jobs-btn-hue');
  });

  it('lists facts the title does not already say, and never a 0% fit ring', () => {
    const { container } = render(
      <JobCard
        job={{
          ...ROLE,
          title: 'Software Engineering Intern',
          employmentType: 'internship',
          seniority: 'intern',
          workMode: 'hybrid',
          matchScore: 0,
          matchVerdict: 'Stretch',
        }}
        match={{
          score: 0,
          verdict: 'Needs review',
          roleScore: 40,
          matchedSkills: [],
          missingSkills: [],
        }}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    const facts = container.querySelector('.jobs-job-row__facts');
    expect(facts?.textContent).toContain('Hybrid');
    // "Internship" and "Intern" repeat the title, so they stay off the row.
    expect(facts?.textContent).not.toContain('Intern');
    expect(screen.queryByText('0%')).toBeNull();
    expect(screen.queryByTitle(/% skill match$/)).toBeNull();
    expect(screen.queryByText('Needs review')).toBeNull();
  });

  it('keeps a real weak fit on the card but leaves a stretch score off the dense row', () => {
    const weak = {
      score: 0,
      verdict: 'Stretch',
      matchedSkills: [],
      missingSkills: ['go', 'kafka', 'postgres', 'kubernetes', 'grpc', 'terraform'],
    };
    const { unmount } = render(
      <JobCard
        job={ROLE}
        match={weak}
        application={null}
        canSave
        variant="grid"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByTitle('0% skill match')).toBeTruthy();
    unmount();
    render(
      <JobCard
        job={ROLE}
        match={weak}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.queryByTitle('0% skill match')).toBeNull();
    expect(screen.queryByText('Stretch')).toBeNull();
  });

  it('folds medium ghost risk into the age instead of a separate chip', () => {
    render(
      <JobCard
        job={{ ...ROLE, ghostScore: 40 }}
        match={null}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByRole('img', { name: 'Ghost risk 40%' })).toBeTruthy();
    expect(screen.queryByText('Aging')).toBeNull();
  });

  it('replaces apply actions with a closed status for unavailable jobs', () => {
    render(
      <JobCard
        job={{ ...ROLE, status: 'gone' }}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Apply for Senior Backend Engineer' })).toBeNull();
  });

  it('renders normalized RemoteOK shorthand salary as annual USD', () => {
    render(
      <JobCard
        job={{
          ...ROLE,
          source: 'remoteok',
          salaryMin: 55_000,
          salaryMax: 70_000,
          salaryCurrency: 'USD',
        }}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(screen.getByText('$55K–$70K')).toBeTruthy();
  });

  it.each(['NGN', 'PKR', 'CNY', 'KRW', 'SAR'])(
    'formats a structured %s salary without dropping its currency',
    (currency) => {
      const formatter = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        notation: 'compact',
        maximumFractionDigits: 0,
      });
      render(
        <JobCard
          job={{
            ...ROLE,
            salaryMin: 120_000,
            salaryMax: 150_000,
            salaryCurrency: currency,
          }}
          match={null}
          application={null}
          canSave
          onOpen={vi.fn()}
          onSave={vi.fn().mockResolvedValue(null)}
        />,
      );

      const expected = `${formatter.format(120_000)}–${formatter.format(150_000)}`;
      expect(screen.getByTitle(/^Reported compensation:/).getAttribute('title')).toBe(
        `Reported compensation: ${expected}`,
      );
    },
  );

  it.each([
    ['minimum-only', 175_000, null, '$175K+'],
    ['maximum-only', null, 215_000, 'Up to $215K'],
    ['equal', 190_000, 190_000, '$190K'],
    ['reversed', 215_000, 175_000, '$175K–$215K'],
  ])('formats %s salary values', (_case, min, max, expected) => {
    const job: JobSummary = { ...ROLE };
    if (min == null) delete job.salaryMin;
    else job.salaryMin = min;
    if (max == null) delete job.salaryMax;
    else job.salaryMax = max;

    render(
      <JobCard
        job={job}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(screen.getByText(expected)).toBeTruthy();
  });

  it.each([
    ['zero', 0],
    ['negative', -10_000],
    ['not finite', Number.POSITIVE_INFINITY],
  ])('does not render a %s salary bound', (_case, salaryMin) => {
    const { salaryMax: _salaryMax, ...withoutMax } = ROLE;
    render(
      <JobCard
        job={{ ...withoutMax, salaryMin }}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(screen.queryByTitle(/^Reported compensation:/)).toBeNull();
  });

  it('badges high ghost risk and hides an unscored 0% fit ring', () => {
    render(
      <JobCard
        job={{ ...ROLE, ghostScore: 80, matchScore: 0 }}
        match={null}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByLabelText('Ghost risk 80%')).toBeTruthy();
    expect(screen.queryByTitle(/% skill match$/)).toBeNull();
    expect(screen.queryByLabelText('Machine learning')).toBeNull();
  });

  it('shows a clean short location and a stated hourly rate', () => {
    render(
      <JobCard
        job={{
          ...ROLE,
          workMode: '',
          remote: false,
          location: 'Austin, TX; Denver, CO; REMOTE (US)',
          salaryMin: 37_440,
          salaryMax: 56_160,
          compUnit: 'hour',
          compMin: 18,
          compMax: 27,
        }}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByText('Austin, TX +1')).toBeTruthy();
    expect(screen.getByText('$18–$27/hr')).toBeTruthy();
    expect(screen.getByText(/^Remote/)).toBeTruthy();
    expect(screen.queryByText(/REMOTE \(US\)/)).toBeNull();
  });

  it('reads as visited in both layouts once the user has opened the role', () => {
    const { rerender } = render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        viewed
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    const open = screen.getByRole('button', { name: ROLE.title });
    expect(open.getAttribute('data-job-open')).toBe('job-1');
    expect(
      open
        .getAttribute('aria-describedby')
        ?.split(' ')
        .map((id) => document.getElementById(id)?.textContent?.trim()),
    ).toEqual(['Stripe', 'Viewed']);
    expect(screen.getByText('Viewed')).toBeTruthy();

    rerender(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        variant="row"
        viewed
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByText('Viewed')).toBeTruthy();
    expect(screen.getByRole('article').getAttribute('data-viewed')).toBe('true');

    rerender(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.queryByText('Viewed')).toBeNull();
    const unviewed = screen.getByRole('button', { name: ROLE.title });
    expect(
      unviewed
        .getAttribute('aria-describedby')
        ?.split(' ')
        .map((id) => document.getElementById(id)?.textContent?.trim()),
    ).toEqual(['Stripe']);
  });

  it.each(['grid', 'row'] as const)(
    'is an article headed by its title, whose button opens it (%s)',
    (variant) => {
      const onOpen = vi.fn();
      const onSave = vi.fn().mockResolvedValue(null);
      render(
        <JobCard
          job={ROLE}
          match={null}
          application={null}
          canSave
          variant={variant}
          onOpen={onOpen}
          onSave={onSave}
        />,
      );
      const article = screen.getByRole('article', { name: ROLE.title });
      const heading = within(article).getByRole('heading', { level: 3, name: ROLE.title });
      // The open control lives in the heading, named by the title alone.
      const open = within(heading).getByRole('button', { name: ROLE.title });
      expect(open.parentElement).toBe(heading);
      // No button wraps the heading, and secondary actions sit beside it.
      expect(heading.closest('button')).toBeNull();
      for (const name of [`Save ${ROLE.title}`, `Apply for ${ROLE.title}`]) {
        const action = within(article).getByRole('button', { name });
        expect(heading.contains(action)).toBe(false);
        expect(action.contains(heading)).toBe(false);
      }

      // Enter or Space on the title activates it like any button (a click event).
      open.focus();
      expect(document.activeElement).toBe(open);
      fireEvent.click(open);
      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenLastCalledWith('job-1');

      // The rest of the card is still a mouse target for opening it …
      fireEvent.click(within(article).getByText('Stripe'));
      expect(onOpen).toHaveBeenCalledTimes(2);
      // … but not its own actions.
      fireEvent.click(within(article).getByRole('button', { name: `Save ${ROLE.title}` }));
      expect(onOpen).toHaveBeenCalledTimes(2);
      expect(onSave).toHaveBeenCalled();
    },
  );

  it('does not open the role when the click ends a text selection', () => {
    const onOpen = vi.fn();
    render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        onOpen={onOpen}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    const company = screen.getByText('Stripe');
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(company);
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.click(company);
    expect(onOpen).not.toHaveBeenCalled();
    // The title button itself always opens.
    fireEvent.click(screen.getByRole('button', { name: ROLE.title }));
    expect(onOpen).toHaveBeenCalledWith('job-1');
    selection?.removeAllRanges();
  });

  it('triggers 1-click AI Apply and shows queued state on cards', () => {
    const onAIApply = vi.fn();
    const { rerender } = render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
        onAIApply={onAIApply}
      />,
    );

    expect(screen.queryByRole('button', { name: `AI Apply to ${ROLE.title}` })).toBeNull();
    openMore();
    fireEvent.click(screen.getByRole('button', { name: /^AI Apply/ }));
    expect(onAIApply).toHaveBeenCalledWith(ROLE);

    rerender(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        aiQueued
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
        onAIApply={onAIApply}
      />,
    );
    expect(
      screen.getByRole('button', { name: `AI Apply queued for ${ROLE.title}` }).textContent,
    ).toContain('Queued');
  });

  it('keeps Save and Apply on the card and the rest behind its ⋯ menu', async () => {
    const onHide = vi.fn();
    const onHideCompany = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    try {
      for (const variant of ['grid', 'row'] as const) {
        const { unmount } = render(
          <JobCard
            job={ROLE}
            match={null}
            application={null}
            canSave
            variant={variant}
            selectable
            onToggleSelect={vi.fn()}
            onOpen={vi.fn()}
            onSave={vi.fn().mockResolvedValue(null)}
            onHide={onHide}
            onHideCompany={onHideCompany}
          />,
        );
        expect(screen.getByRole('button', { name: `Save ${ROLE.title}` })).toBeTruthy();
        expect(screen.getByRole('button', { name: `Apply for ${ROLE.title}` })).toBeTruthy();
        expect(screen.queryByRole('button', { name: `Hide ${ROLE.title}` })).toBeNull();
        expect(screen.queryByRole('button', { name: /to Studio/ })).toBeNull();

        let menu = openMore();
        expect(within(menu).getByRole('button', { name: /^Pin to Studio/ })).toBeTruthy();
        fireEvent.click(within(menu).getByRole('button', { name: /^Hide this role/ }));
        expect(onHide).toHaveBeenLastCalledWith('job-1');

        menu = openMore();
        fireEvent.click(within(menu).getByRole('button', { name: /^Not interested in Stripe/ }));
        expect(onHideCompany).toHaveBeenLastCalledWith(ROLE);

        menu = openMore();
        fireEvent.click(within(menu).getByRole('button', { name: /^Open original posting/ }));
        expect(open).toHaveBeenLastCalledWith(ROLE.applyUrl, '_blank', 'noopener,noreferrer');

        menu = openMore();
        fireEvent.click(within(menu).getByRole('button', { name: 'Copy link' }));
        await waitFor(() =>
          expect(writeText).toHaveBeenLastCalledWith(
            `${window.location.origin}/jobs/search?job=job-1`,
          ),
        );
        unmount();
      }
    } finally {
      open.mockRestore();
    }
  });

  it('keeps the compare tick on a card already being compared', () => {
    const onToggleSelect = vi.fn();
    render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        selectable
        selected
        onToggleSelect={onToggleSelect}
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    const tick = screen.getByRole('checkbox', { name: /Select Senior Backend Engineer/ });
    expect((tick as HTMLInputElement).checked).toBe(true);
    openMore();
    fireEvent.click(screen.getByRole('button', { name: /^Remove from compare/ }));
    expect(onToggleSelect).toHaveBeenCalledWith(ROLE);
  });
});

describe('JobCard formatting', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

  it('rounds a fractional ghost score', () => {
    render(
      <JobCard
        job={{ ...ROLE, ghostScore: 72.6 }}
        match={null}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByLabelText('Ghost risk 73%')).toBeTruthy();
  });

  it('reads an old posting in months instead of a long day count', () => {
    render(
      <JobCard
        job={{ ...ROLE, postedAt: daysAgo(75) }}
        match={null}
        application={null}
        canSave
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByText('Posted 2mo ago')).toBeTruthy();
  });

  it('shows a failed save on a list row, not only to screen readers', async () => {
    render(
      <JobCard
        job={ROLE}
        match={null}
        application={null}
        canSave
        variant="row"
        onOpen={vi.fn()}
        onSave={vi.fn().mockResolvedValue('Could not save — try again.')}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: `Save ${ROLE.title}` }));
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      'Could not save — try again.',
    );
  });
});
