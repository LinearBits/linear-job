// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobsToolsDrawer } from './JobsToolsDrawer';
import * as api from '@jobs/shell/jobs/data/elasticFeaturesApi';

vi.mock('@jobs/shell/jobs/data/elasticFeaturesApi', async (importOriginal) => {
  const actual = await importOriginal<typeof api>();
  return {
    ...actual,
    planSmartApply: vi.fn(),
    executeExpressApply: vi.fn(),
    analyzeJobDescription: vi.fn(),
    getJobsCapabilities: vi.fn(),
    modelFourYearOffer: vi.fn(),
  };
});

describe('JobsToolsDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('plans and executes Express Apply from the Smart Apply panel', async () => {
    vi.mocked(api.planSmartApply).mockResolvedValue({
      ok: true,
      data: {
        recommendedChannel: 'ai_apply',
        availableChannels: ['ai_apply', 'assisted'],
        confidenceScore: 92,
        readyToApply: true,
        eligible: true,
        ats: {
          id: 'greenhouse',
          label: 'Greenhouse',
          automationTier: 'full',
          requiresAccount: false,
          supportsResumeUpload: true,
          supportsCoverLetter: true,
          supportsPhotoUpload: false,
          typicalFillSeconds: 35,
        },
        recommendedResume: {
          resumeId: 'res-1',
          title: 'Staff Go Résumé',
          score: 88,
          verdict: 'Strong fit',
          matchedSkills: ['go', 'postgresql'],
          missingSkills: [],
          isActive: true,
          roleMatched: true,
        },
        resumeOptions: [],
        missingVaultFields: [],
        hasApplyInbox: true,
        extensionConnected: true,
        estimatedSeconds: 35,
        actionItems: [],
      },
    });
    vi.mocked(api.executeExpressApply).mockResolvedValue({
      ok: true,
      data: {
        channel: 'assisted',
        status: 'applied',
        createdApplication: true,
        nextStep: 'Recorded as Applied in your pipeline.',
      },
    });

    const onSelect = vi.fn();
    render(
      <JobsToolsDrawer
        toolId="smart-apply"
        context={{
          title: 'Staff Go Engineer',
          company: 'Stripe',
          url: 'https://boards.greenhouse.io/stripe/jobs/1',
        }}
        onSelectTool={onSelect}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /check readiness/i }));
    await waitFor(() => {
      expect(screen.getByText(/92\/100 confidence/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /express apply now/i }));
    await waitFor(() => {
      expect(screen.getByText(/Express Apply APPLIED/i)).toBeTruthy();
    });
  });

  it('switches tools and models a 4-year offer', async () => {
    vi.mocked(api.modelFourYearOffer).mockResolvedValue({
      ok: true,
      data: {
        companyName: 'Acme Corp',
        roleTitle: 'Staff Engineer',
        currency: 'USD',
        vestingPreset: 'standard',
        cityHub: 'chicago',
        colIndex: 1.04,
        effectiveTaxPct: 29.5,
        fourYearGrossTotal: 1311000,
        fourYearNetTotal: 924255,
        annualAvgGross: 327750,
        annualAvgNet: 231063,
        colAdjustedAnnual: 315144,
        effectiveHourly: 170,
        years: [
          {
            year: 1,
            vestPct: 25,
            base: 210000,
            bonus: 31500,
            signOn: 25000,
            equity: 80000,
            benefits: 0,
            grossTotal: 346500,
            estimatedNet: 244282,
            colAdjustedGross: 333173,
          },
        ],
        equityScenarios: [
          {
            label: 'Base (grant value)',
            multiplier: 1,
            fourYearTotalComp: 1311000,
            annualAverageComp: 327750,
          },
        ],
      },
    });

    render(<JobsToolsDrawer toolId="offer-modeler" onSelectTool={() => {}} onClose={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: /model 4-year total comp/i }));
    await waitFor(() => {
      expect(screen.getAllByText(/327,750\/yr/i).length).toBeGreaterThanOrEqual(1);
    });
  });
});
