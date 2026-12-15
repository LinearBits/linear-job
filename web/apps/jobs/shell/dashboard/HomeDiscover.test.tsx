/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { JobSummary } from '@jobs/lib/types/jobTypes';
import { HomeDiscover } from './HomeDiscover';
import type { HomeDiscoverData } from './useHomeDiscover';

vi.mock('@/platform/session/authContext', () => ({
  useAuth: () => ({ configured: true, loading: false, userId: 'u1', isAnonymous: false }),
}));

const NOW = Date.parse('2026-11-15T12:00:00Z');

const job = (patch: Partial<JobSummary> = {}): JobSummary =>
  ({
    id: 'j1',
    title: 'Platform Engineer',
    companyName: 'Acme',
    companySlug: 'acme',
    companyLogoUrl: '',
    location: '',
    remote: false,
    firstSeenAt: '2026-11-01T00:00:00Z',
    ...patch,
  }) as JobSummary;

function data(patch: Partial<HomeDiscoverData> = {}): HomeDiscoverData {
  return {
    stats: null,
    newest: { status: 'ready', data: [job()] },
    companies: { status: 'ready', data: { items: [], total: 0 } },
    matches: {},
    savedJobIds: new Set(),
    saveRole: null,
    retry: () => {},
    ...patch,
  };
}

/** Holds saved ids in state, the way useHomeDiscover does, so Save can flip a tile. */
function SavingHarness({ result = null }: { result?: string | null }) {
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  return (
    <MemoryRouter>
      <HomeDiscover
        now={NOW}
        data={data({
          savedJobIds: saved,
          saveRole: async (role) => {
            if (!result) setSaved(new Set([role.id]));
            return result;
          },
        })}
      />
    </MemoryRouter>
  );
}

describe('HomeDiscover role tiles', () => {
  it('shows fit, work mode, pay and age, and leaves out fields the posting lacks', () => {
    render(
      <MemoryRouter>
        <HomeDiscover
          now={NOW}
          data={data({
            newest: {
              status: 'ready',
              data: [
                job({
                  remote: true,
                  workMode: 'remote',
                  salaryMin: 150_000,
                  salaryMax: 190_000,
                  salaryCurrency: 'USD',
                  postedAt: '2026-11-12T08:00:00Z',
                }),
                job({ id: 'j2', title: 'Data Engineer' }),
                job({ id: 'j3', title: 'Old Posting', postedAt: '2025-09-01T08:00:00Z' }),
              ],
            },
            matches: { j1: 92 },
          })}
        />
      </MemoryRouter>,
    );
    const rich = screen.getByRole('article', { name: 'Platform Engineer' });
    expect(within(rich).getByText('92% match').getAttribute('data-band')).toBe('excellent');
    expect(within(rich).getByText('Remote')).toBeTruthy();
    expect(rich.textContent).toMatch(/\$150K/);
    expect(within(rich).getByText('3d ago')).toBeTruthy();

    // A year-old posting reads in years, the way Find jobs rows do, not "440d ago".
    expect(
      within(screen.getByRole('article', { name: 'Old Posting' })).getByText('1y ago'),
    ).toBeTruthy();

    const bare = screen.getByRole('article', { name: 'Data Engineer' });
    expect(bare.textContent).not.toMatch(/match|not listed|not posted/i);
    // No save control without a way to save (an admin viewing a member).
    expect(within(bare).queryByRole('button', { name: /^Save / })).toBeNull();
  });

  it('keeps keyboard focus on the tile when Save turns into Saved', async () => {
    render(<SavingHarness />);
    const save = screen.getByRole('button', { name: 'Save Platform Engineer at Acme' });
    save.focus();
    fireEvent.click(save);
    const saved = await screen.findByRole('link', {
      name: 'Platform Engineer is saved. Open your tracker',
    });
    await waitFor(() => expect(document.activeElement).toBe(saved));
    expect(saved.getAttribute('href')).toBe('/jobs/pipeline');
  });

  it('stays a working Save button when saving fails', async () => {
    render(<SavingHarness result="Could not save" />);
    const save = screen.getByRole('button', { name: 'Save Platform Engineer at Acme' });
    fireEvent.click(save);
    await waitFor(() => expect(save.getAttribute('aria-busy')).toBe('false'));
    expect(save.getAttribute('aria-disabled')).toBe('false');
    expect(screen.queryByRole('link', { name: /is saved/ })).toBeNull();
  });

  it('filters discovery tiles by Strong fit, Remote, and With pay', () => {
    render(
      <MemoryRouter>
        <HomeDiscover
          now={NOW}
          data={data({
            newest: {
              status: 'ready',
              data: [
                job({
                  id: 'j1',
                  title: 'Platform Engineer',
                  remote: true,
                  workMode: 'remote',
                  salaryMin: 150_000,
                  salaryMax: 190_000,
                  salaryCurrency: 'USD',
                }),
                job({ id: 'j2', title: 'Onsite Legacy Role', remote: false }),
              ],
            },
            matches: { j1: 88, j2: 40 },
          })}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Strong fit' }));
    expect(screen.getByRole('article', { name: 'Platform Engineer' })).toBeTruthy();
    expect(screen.queryByRole('article', { name: 'Onsite Legacy Role' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByRole('article', { name: 'Onsite Legacy Role' })).toBeTruthy();
  });

  it('prioritizes starred companies and filters to starred companies on Home', () => {
    window.localStorage.setItem(
      'linearbits:jobs:ui-prefs:v1',
      JSON.stringify({ starredCompanies: ['stripe'] }),
    );
    render(
      <MemoryRouter>
        <HomeDiscover
          now={NOW}
          data={data({
            companies: {
              status: 'ready',
              data: {
                total: 2,
                items: [
                  {
                    id: 'c1',
                    slug: 'acme',
                    name: 'Acme',
                    logoUrl: '',
                    openRoles: 20,
                    newRoles7d: 2,
                    topRoles: ['backend'],
                    remoteShare: 0.5,
                    hasProfile: true,
                    boardIds: [],
                  },
                  {
                    id: 'c2',
                    slug: 'stripe',
                    name: 'Stripe',
                    logoUrl: '',
                    openRoles: 15,
                    newRoles7d: 4,
                    topRoles: ['backend'],
                    remoteShare: 0.5,
                    hasProfile: true,
                    boardIds: [],
                  },
                ],
              },
            },
          })}
        />
      </MemoryRouter>,
    );

    const starChip = screen.getByRole('button', { name: /Starred \(1\)/ });
    fireEvent.click(starChip);
    const companiesSection = screen.getByRole('region', { name: 'Companies hiring now' });
    expect(within(companiesSection).getByText('Stripe')).toBeTruthy();
    expect(within(companiesSection).queryByText('Acme')).toBeNull();
    window.localStorage.removeItem('linearbits:jobs:ui-prefs:v1');
  });
});
