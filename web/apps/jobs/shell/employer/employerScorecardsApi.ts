import { apiRequest } from '@jobs/platform/api/platformClient';

export type ScorecardRecommendation = 'strong_yes' | 'yes' | 'mixed' | 'no' | 'strong_no';

export interface ScorecardCriterion {
  label: string;
  score: number;
  note?: string;
}

export interface InterviewScorecard {
  id: string;
  organizationId: string;
  postingId: string;
  submissionId: string;
  interviewerProfileId: string;
  stage: string;
  overallScore: number;
  recommendation: ScorecardRecommendation;
  rubric: ScorecardCriterion[];
  summary: string;
  submittedAt: string;
  updatedAt: string;
}

export interface ScorecardSummary {
  count: number;
  averageScore: number;
  recommendations: Record<string, number>;
}

export async function listApplicantScorecards(
  orgId: string,
  submissionId: string,
): Promise<{ scorecards: InterviewScorecard[]; summary: ScorecardSummary }> {
  const res = await apiRequest<{
    scorecards?: InterviewScorecard[];
    summary?: ScorecardSummary;
  }>(
    `/api/employer/organizations/${encodeURIComponent(orgId)}/applicants/${encodeURIComponent(submissionId)}/scorecards`,
  );
  if (!res.ok) throw new Error(res.error || 'Could not load interview scorecards.');
  return {
    scorecards: res.data?.scorecards ?? [],
    summary: res.data?.summary ?? { count: 0, averageScore: 0, recommendations: {} },
  };
}

export async function upsertApplicantScorecard(
  orgId: string,
  submissionId: string,
  input: {
    stage: string;
    overallScore: number;
    recommendation: ScorecardRecommendation;
    rubric: ScorecardCriterion[];
    summary: string;
  },
): Promise<InterviewScorecard> {
  const res = await apiRequest<{ scorecard: InterviewScorecard }>(
    `/api/employer/organizations/${encodeURIComponent(orgId)}/applicants/${encodeURIComponent(submissionId)}/scorecards`,
    { method: 'PUT', body: JSON.stringify(input) },
  );
  if (!res.ok || !res.data?.scorecard) {
    throw new Error((!res.ok && res.error) || 'Could not save scorecard.');
  }
  return res.data.scorecard;
}

export async function deleteApplicantScorecard(
  orgId: string,
  submissionId: string,
  scorecardId: string,
): Promise<void> {
  const res = await apiRequest<null>(
    `/api/employer/organizations/${encodeURIComponent(orgId)}/applicants/${encodeURIComponent(submissionId)}/scorecards/${encodeURIComponent(scorecardId)}`,
    { method: 'DELETE' },
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(res.error || 'Could not delete scorecard.');
  }
}
