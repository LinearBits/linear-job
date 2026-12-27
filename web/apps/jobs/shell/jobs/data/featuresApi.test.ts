/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addApplicationReminder,
  addApplicationTimelineEvent,
  applicationsExportPath,
  completeApplicationReminder,
  createInterviewPrepNote,
  createJobOffer,
  deleteInterviewPrepNote,
  deleteJobOffer,
  getAnalyticsFunnel,
  getPipelineNudges,
  listApplicationReminders,
  listApplicationTimeline,
  listCountryFacets,
  listInterviewPrepNotes,
  listJobOffers,
  updateInterviewPrepNote,
  updateJobOffer,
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

  it('queries live discovery and funnel endpoints cleanly', async () => {
    mockPlatformFetch.mockResolvedValue({});
    await listCountryFacets('active');
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/facets/countries?status=active');

    await getAnalyticsFunnel(30);
    expect(mockPlatformFetch).toHaveBeenCalledWith('/api/jobs/analytics/funnel?days=30');
  });

  it('calls pipeline, offers, and prep endpoints', async () => {
    mockPlatformFetchResult.mockResolvedValue({ ok: true, data: {} });
    mockPlatformFetch.mockResolvedValue({});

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
