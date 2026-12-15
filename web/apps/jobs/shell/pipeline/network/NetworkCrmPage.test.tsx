/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import type {
  NetworkContactOverview,
  NetworkOverviewQuery,
} from '@jobs/shell/jobs/data/featuresApi';

const api = vi.hoisted(() => ({
  overview: vi.fn(),
  outreach: vi.fn(),
  listAllApplicationsStrict: vi.fn(),
  createContact: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({ useSignedIn: () => true }));
vi.mock('@/platform/session/authContext', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('@linearbits/shared/ui/toast', () => ({ useToast: () => ({ push: api.push }) }));
vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  getNetworkOverview: api.overview,
  quickContactOutreach: api.outreach,
}));
vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({
  listAllApplicationsStrict: api.listAllApplicationsStrict,
  createContact: api.createContact,
}));

import { appliedCompanies, companyKey, NetworkCrmPage } from './NetworkCrmPage';

function app(id: string, company: string, status: Application['status']): Application {
  return {
    id,
    jobId: `job-${id}`,
    status,
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: `Role ${id}`,
    jobCompany: company,
    job: null,
    appliedAt: null,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
  };
}

function contact(over: Partial<NetworkContactOverview> = {}): NetworkContactOverview {
  return {
    id: 'c1',
    companyName: 'Acme, Inc.',
    fullName: 'Sam Lee',
    role: 'Engineering manager',
    email: 'sam@acme.test',
    linkedinUrl: '',
    relationship: 'referral',
    notes: '',
    touchCount: 0,
    matchingApplications: [],
    needsOutreach: false,
    suggestedMessage: 'Hi Sam',
    ...over,
  };
}

/** Answers like the server: filter and search over every contact, then one page. */
function serve(all: NetworkContactOverview[]) {
  api.overview.mockImplementation(async (query: NetworkOverviewQuery = {}) => {
    const q = (query.q ?? '').toLowerCase();
    const matching = all.filter(
      (c) =>
        (query.filter !== 'warm' || c.matchingApplications.length > 0) &&
        (query.filter !== 'needs_outreach' || c.needsOutreach) &&
        `${c.fullName} ${c.companyName} ${c.role} ${c.email}`.toLowerCase().includes(q),
    );
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 50;
    const companies = new Map<string, number>();
    for (const c of all) companies.set(c.companyName, (companies.get(c.companyName) ?? 0) + 1);
    return {
      contacts: matching.slice(offset, offset + limit),
      total: matching.length,
      limit,
      offset,
      contactCount: all.length,
      companies: [...companies].map(([name, contacts]) => ({ name, contacts })),
      warmReferralCount: all.filter((c) => c.matchingApplications.length > 0).length,
      needsOutreachCount: all.filter((c) => c.needsOutreach).length,
    };
  });
}

beforeEach(() => {
  serve([]);
  api.listAllApplicationsStrict.mockResolvedValue({
    ok: true,
    applications: [
      app('a1', 'Acme', 'applied'),
      app('a2', 'Globex', 'interviewing'),
      app('a3', 'Initech', 'rejected'),
    ],
    total: 3,
  });
  api.createContact.mockResolvedValue({ ok: true, data: {} });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderPage = (pageSize?: number) =>
  render(
    <MemoryRouter>
      <NetworkCrmPage pageSize={pageSize} />
    </MemoryRouter>,
  );

describe('companyKey', () => {
  it('pairs a contact company with an application company across suffixes and case', () => {
    expect(companyKey('Acme, Inc.')).toBe(companyKey('ACME'));
    expect(companyKey('Globex Corporation')).toBe('globex');
  });
});

describe('appliedCompanies', () => {
  it('lists open applications by company, companies without a contact first', () => {
    const companies = appliedCompanies(
      [app('1', 'Acme', 'applied'), app('2', 'Acme Inc', 'offer'), app('3', 'Globex', 'saved')],
      [{ name: 'Acme, Inc.', contacts: 1 }],
    );
    expect(companies.map((c) => [c.name, c.roles, c.status, c.contacts])).toEqual([
      ['Globex', 1, 'saved', 0],
      ['Acme', 2, 'offer', 1],
    ]);
  });

  it('leaves closed and tentative applications out', () => {
    expect(
      appliedCompanies([app('1', 'Acme', 'rejected'), app('2', 'Globex', 'tentative')], []),
    ).toEqual([]);
  });
});

describe('NetworkCrmPage', () => {
  it('shows the contacts column and the companies you applied to, even with no contacts', async () => {
    renderPage();
    expect(await screen.findByText(/No contacts yet/)).toBeTruthy();
    const rail = screen.getByRole('region', { name: 'Companies you applied to' });
    expect(await within(rail).findByText('Acme')).toBeTruthy();
    expect(within(rail).getByText('Globex')).toBeTruthy();
    // Closed applications are not companies to network into.
    expect(within(rail).queryByText('Initech')).toBeNull();
  });

  it('says when the network or the applications fail to load, and retries each', async () => {
    api.overview.mockRejectedValueOnce(new Error('down'));
    api.listAllApplicationsStrict.mockResolvedValueOnce({ ok: false, error: 'down' });
    renderPage();
    const failed = await screen.findByText('Your network did not load.');
    expect(screen.queryByText(/No contacts yet/)).toBeNull();
    fireEvent.click(
      within(failed.closest('[role="alert"]') as HTMLElement).getByRole('button', {
        name: 'Retry',
      }),
    );
    expect(await screen.findByText(/No contacts yet/)).toBeTruthy();
    const rail = screen.getByRole('region', { name: 'Companies you applied to' });
    expect(within(rail).getByText('Your applications did not load.')).toBeTruthy();
    fireEvent.click(within(rail).getByRole('button', { name: 'Retry' }));
    expect(await within(rail).findByText('Acme')).toBeTruthy();
  });

  it('opens Add contact as a sheet with the company filled in, and saves it', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Add a contact at Acme' }));
    const sheet = screen.getByRole('dialog', { name: 'Add contact' });
    expect((within(sheet).getByLabelText('Company') as HTMLInputElement).value).toBe('Acme');
    fireEvent.change(within(sheet).getByLabelText('Full name'), {
      target: { value: 'Dana Ortiz' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save contact' }));
    await waitFor(() =>
      expect(api.createContact).toHaveBeenCalledWith({
        fullName: 'Dana Ortiz',
        companyName: 'Acme',
        relationship: 'referral',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add contact' })).toBeNull());
    expect(api.overview).toHaveBeenCalledTimes(2);
  });

  it('links a contact’s LinkedIn only as a web address', async () => {
    serve([
      contact({ linkedinUrl: 'javascript:alert(1)' }),
      contact({ id: 'c2', fullName: 'Lee Park', linkedinUrl: 'linkedin.com/in/leepark' }),
    ]);
    renderPage();
    expect(await screen.findByText('Sam Lee')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open Sam Lee LinkedIn' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Lee Park LinkedIn' }).getAttribute('href')).toBe(
      'https://linkedin.com/in/leepark',
    );
  });

  it('lists contacts, filters them from the company rail, and logs outreach', async () => {
    serve([
      contact(),
      contact({ id: 'c2', fullName: 'Lee Park', companyName: 'Globex', email: '' }),
    ]);
    api.outreach.mockResolvedValue({ ok: true, data: { touch: { id: 1 } } });
    renderPage();
    expect(await screen.findByText('Sam Lee')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Show 1 contact at Globex' }));
    await waitFor(() => expect(screen.queryByText('Sam Lee')).toBeNull());
    expect(screen.getByText('Lee Park')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Reach out to Lee Park' }));
    const dialog = screen.getByRole('dialog', { name: 'Reach out to Lee Park' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Log outreach' }));
    await waitFor(() =>
      expect(api.outreach).toHaveBeenCalledWith('c2', {
        channel: 'linkedin',
        summary: 'Hi Sam',
        followUpDays: 7,
      }),
    );
  });

  it('pages past the first page of contacts and counts companies across every page', async () => {
    serve(
      Array.from({ length: 12 }, (_, i) =>
        contact({
          id: `c${i}`,
          fullName: `Person ${String(i).padStart(2, '0')}`,
          companyName: i === 11 ? 'Globex' : 'Acme, Inc.',
        }),
      ),
    );
    renderPage(5);
    expect(await screen.findByText('Person 04')).toBeTruthy();
    expect(screen.queryByText('Person 05')).toBeNull();
    expect(screen.getByText('Showing 5 of 12')).toBeTruthy();
    const rail = screen.getByRole('region', { name: 'Companies you applied to' });
    expect(
      await within(rail).findByRole('button', { name: 'Show 1 contact at Globex' }),
    ).toBeTruthy();
    expect(within(rail).getByRole('button', { name: 'Show 11 contacts at Acme' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Person 09')).toBeTruthy();
    expect(api.overview).toHaveBeenLastCalledWith({ limit: 5, offset: 5, q: '', filter: 'all' });
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Person 11')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();

    fireEvent.click(within(rail).getByRole('button', { name: 'Show 1 contact at Globex' }));
    await waitFor(() => expect(screen.queryByText('Person 00')).toBeNull());
    expect(screen.getByText('Person 11')).toBeTruthy();
  });

  it('reads the next page only after a new filter has loaded, so no contact is skipped', async () => {
    serve(
      Array.from({ length: 12 }, (_, i) =>
        contact({
          id: `c${i}`,
          fullName: `Person ${String(i).padStart(2, '0')}`,
          needsOutreach: i % 2 === 0,
        }),
      ),
    );
    renderPage(3);
    expect(await screen.findByText('Person 02')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Person 05')).toBeTruthy();

    const answer = api.overview.getMockImplementation()!;
    let release!: () => void;
    api.overview.mockImplementationOnce(
      (query: NetworkOverviewQuery) =>
        new Promise((resolve) => {
          release = () => resolve(answer(query));
        }),
    );
    fireEvent.click(screen.getByTitle('Show only needs outreach'));
    await waitFor(() =>
      expect(api.overview).toHaveBeenLastCalledWith({ limit: 3, q: '', filter: 'needs_outreach' }),
    );
    // Six contacts of the old list are still on screen while the new one loads.
    const more = screen.getByRole('button', { name: 'Load more' }) as HTMLButtonElement;
    expect(more.disabled).toBe(true);
    fireEvent.click(more);
    expect(api.overview).not.toHaveBeenCalledWith(
      expect.objectContaining({ filter: 'needs_outreach', offset: 6 }),
    );

    release();
    expect(await screen.findByText('Showing 3 of 6')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Person 10')).toBeTruthy();
    expect(api.overview).toHaveBeenLastCalledWith({
      limit: 3,
      offset: 3,
      q: '',
      filter: 'needs_outreach',
    });
  });
});
