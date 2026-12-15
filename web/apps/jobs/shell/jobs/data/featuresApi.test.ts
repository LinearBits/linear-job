/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addApplicationReminder,
  addApplicationTimelineEvent,
  applicationsExportPath,
  completeApplicationReminder,
  createCompanySuggestion,
  createInterviewPrepNote,
  createJobOffer,
  deleteCompanyWatch,
  deleteInterviewPrepNote,
  deleteJobBookmark,
  deleteJobMute,
  deleteJobOffer,
  getAnalyticsFunnel,
  getCompBenchmark,
  getGlobalMarketTrends,
  getJobSignals,
  getJobSponsorship,
  getPipelineNudges,
  listApplicationReminders,
  listApplicationTimeline,
  listCompanySuggestions,
  listCompanyWatches,
  listCountryFacets,
  listInterviewPrepNotes,
  listJobMutes,
  listJobOffers,
  listJobSourceSightings,
  listSimilarJobs,
  runJobSkillGap,
  updateInterviewPrepNote,
  updateJobOffer,
  updateSavedSearchFeed,
  upsertCompanyWatch,
  upsertJobBookmark,
  upsertJobMute,
} from './featuresApi';
import { sourceLabel } from './jobLabels';

const mockPlatformFetch = vi.fn();
const mockPlatformFetchResult = vi.fn();

vi.mock('@jobs/platform/api/platformClient', () => ({
  platformFetch: (...args: unknown[]) => mockPlatformFetch(...args),
  platformFetchResult: (...args: unknown[]) => mockPlatformFetchResult(...args),
}));

describe('featuresApi & expanded source labels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('provides human-readable labels for all newly added ATS and job feeds', () => {
    expect(sourceLabel('pinpoint')).toBe('Pinpoint');
    expect(sourceLabel('teamtailor')).toBe('Teamtailor');
    expect(sourceLabel('dover')).toBe('Dover');
    expect(sourceLabel('jazzhr')).toBe('JazzHR');
    expect(sourceLabel('jobvite')).toBe('Jobvite');
    expect(sourceLabel('comeet')).toBe('Comeet');
    expect(sourceLabel('career_jsonld')).toBe('Company Careers (JSON-LD)');
    expect(sourceLabel('themuse')).toBe('The Muse');
    expect(sourceLabel('builtin')).toBe('Built In');
    expect(sourceLabel('golangcafe')).toBe('Golang Cafe');
    expect(sourceLabel('pythonjobs')).toBe('Python.org Jobs');
    expect(sourceLabel('devitjobs')).toBe('DevITjobs');
    expect(sourceLabel('yc_jobs')).toBe('Work at a Startup (YC)');
    expect(sourceLabel('fourdayweek')).toBe('4 Day Week');
  });

  it('queries discovery, market, and intelligence endpoints cleanly', async () => {
    mockPlatformFetch.mockResolvedValue({});
    await listCountryFacets('active');
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/facets/countries?status=active');

    await listSimilarJobs('j1', 6);
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/jobs/j1/similar?limit=6');

    await listJobMutes();
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/mutes');

    await listJobSourceSightings('j1');
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/jobs/j1/sources');

    await getJobSignals('j1');
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/jobs/j1/signals');

    await getCompBenchmark({ roleCategory: 'backend', country: 'Canada', currency: 'CAD' });
    expect(mockPlatformFetch).toHaveBeenCalledWith(
      '/api/jobs/comp/benchmark?roleCategory=backend&country=Canada&currency=CAD',
    );

    await getJobSponsorship('j1');
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/jobs/j1/sponsorship');

    await listCompanyWatches();
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/company-watches');

    await getAnalyticsFunnel(30);
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/analytics/funnel?days=30');

    await listCompanySuggestions();
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/companies/suggest');

    await getGlobalMarketTrends(14, 'Germany');
    expect(mockPlatformFetch).toHaveBeenCalledWith(
      '/api/jobs/market/trends?days=14&country=Germany',
    );
  });

  it('calls pipeline, offers, prep, feed, mute, watch, and admin test mutations', async () => {
    mockPlatformFetchResult.mockResolvedValue({ ok: true, data: {} });
    mockPlatformFetch.mockResolvedValue({});

    await upsertJobBookmark({ jobId: 'j1', collection: 'saved', priority: 3 });
    await deleteJobBookmark('j1');
    await updateSavedSearchFeed('s1', {
      enableFeed: true,
      webhookUrl: 'https://hooks.example.com/jobs',
    });
    await upsertJobMute({ kind: 'company', targetValue: 'SpamCorp' });
    await deleteJobMute('m1');
    await listApplicationTimeline('a1');
    await addApplicationTimelineEvent('a1', { kind: 'note', note: 'Tech screen' });
    await listApplicationReminders('a1');
    await addApplicationReminder('a1', { dueAt: '2026-12-01T10:00:00Z', note: 'Follow up' });
    await completeApplicationReminder('r1');
    await getPipelineNudges();
    await listJobOffers();
    await createJobOffer({ companyName: 'Linear', roleTitle: 'Staff Eng', baseSalary: 220000 });
    await updateJobOffer('o1', { status: 'accepted' });
    await deleteJobOffer('o1');
    await listInterviewPrepNotes('a1');
    await createInterviewPrepNote('a1', { roundName: 'System design' });
    await updateInterviewPrepNote('p1', { outcome: 'passed' });
    await deleteInterviewPrepNote('p1');
    await runJobSkillGap('j1', 'resume-1');
    await upsertCompanyWatch({ companyId: 'c1' });
    await deleteCompanyWatch('c1');
    await createCompanySuggestion({
      companyName: 'Stripe',
      careersUrl: 'https://stripe.com/jobs',
      verifyLive: true,
    });

    expect(applicationsExportPath('csv')).toBe('/api/jobs/applications/export?format=csv');
    expect(applicationsExportPath('json')).toBe('/api/jobs/applications/export?format=json');
    expect(mockPlatformFetchResult).toHaveBeenCalled();
  });

  it('rejects when an application timeline read fails, so the sheet can offer a retry', async () => {
    mockPlatformFetchResult.mockResolvedValueOnce({
      ok: false,
      status: 500,
      error: 'Server error',
    });
    await expect(listApplicationTimeline('a1')).rejects.toThrow('Server error');
    mockPlatformFetchResult.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { events: [{ id: 'e1' }] },
    });
    await expect(listApplicationTimeline('a1')).resolves.toEqual([{ id: 'e1' }]);
  });
});
