import { platformFetch } from '@jobs/platform/api/platformClient';

interface PipelineStageDwell {
  status: string;
  label: string;
  activeCount: number;
  medianDays: number | null;
}

interface PipelineTransitionStat {
  fromStatus: string;
  toStatus: string;
  count: number;
  medianDays: number | null;
}

interface ChannelConversionStat {
  channel: string;
  label: string;
  submitted: number;
  interviews: number;
  offers: number;
  interviewRate: number;
  offerRate: number;
}

interface MatchBandConversionStat {
  band: string;
  submitted: number;
  responded: number;
  interviews: number;
  offers: number;
  responseRate: number;
  interviewRate: number;
}

interface EmployerVelocityStat {
  company: string;
  submissions: number;
  interviews: number;
  medianResponseDays: number;
}

export interface JobTypeConversionStat {
  employmentType: string;
  label: string;
  submitted: number;
  responded: number;
  interviews: number;
  offers: number;
  responseRate: number;
  interviewRate: number;
  medianDaysToReply: number | null;
}

export interface LeadSourceConversionStat {
  leadSource: string;
  label: string;
  submitted: number;
  responded: number;
  interviews: number;
  offers: number;
  responseRate: number;
  interviewRate: number;
}

export interface FunnelDiagnosticTip {
  id: string;
  severity: 'good' | 'warn' | 'info';
  title: string;
  detail: string;
  actionLabel?: string;
  actionPath?: string;
}

export interface PipelineVelocityReport {
  windowDays: number;
  totalApplications: number;
  submittedCount: number;
  interviewedCount: number;
  offerCount: number;
  acceptedCount: number;
  overallReplyRate: number;
  stageDwell: PipelineStageDwell[];
  transitions: PipelineTransitionStat[];
  channelConversion: ChannelConversionStat[];
  jobTypeConversion?: JobTypeConversionStat[];
  leadSourceConversion?: LeadSourceConversionStat[];
  matchBandBreakdown: MatchBandConversionStat[];
  fastestEmployers: EmployerVelocityStat[];
  diagnosticTips?: FunnelDiagnosticTip[];
}

export async function getPipelineVelocity(days = 60): Promise<PipelineVelocityReport | null> {
  return platformFetch<PipelineVelocityReport>(`/api/jobs/analytics/velocity?days=${days}`);
}
