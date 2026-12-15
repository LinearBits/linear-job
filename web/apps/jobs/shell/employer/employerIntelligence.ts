import { quotedCsvCell } from '@linearbits/shared/csv';
import { STAGE_LABELS } from './employerCandidatesHelpers';
import type {
  ApplicantStage,
  ApplicantSummary,
  EmployerAnalytics,
  EmployerJob,
  EmployerJobInput,
} from '@jobs/platform/api/employerApi';

export interface JobTemplate {
  id: string;
  name: string;
  summary: string;
  job: EmployerJobInput;
}

interface JobQualityCheck {
  id: string;
  label: string;
  detail: string;
  complete: boolean;
  weight: number;
}

export interface JobQuality {
  score: number;
  ready: boolean;
  checks: JobQualityCheck[];
  missing: JobQualityCheck[];
}

export interface AttentionItem {
  id: string;
  title: string;
  detail: string;
  route: 'jobs' | 'candidates' | 'inbox' | 'settings';
  priority: 'high' | 'medium' | 'low';
}

const BASE_TEMPLATE: EmployerJobInput = {
  title: '',
  department: '',
  location: '',
  workMode: 'remote',
  employmentType: 'full_time',
  seniority: '',
  industry: '',
  companySize: '',
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: 'USD',
  sponsorship: false,
  skills: [],
  benefits: [],
  description: '',
  screeningQuestions: [],
  applicationRoute: 'internal',
  applicationEmail: '',
  applicationUrl: '',
};

export const EMPLOYER_JOB_TEMPLATES: JobTemplate[] = [
  {
    id: 'backend',
    name: 'Backend engineer',
    summary: 'APIs, data models and services in production',
    job: {
      ...BASE_TEMPLATE,
      title: 'Senior Backend Engineer',
      department: 'Backend',
      seniority: 'Senior',
      industry: 'Software',
      skills: ['Go', 'PostgreSQL', 'Distributed systems', 'API design'],
      benefits: ['Flexible work', 'Learning budget', 'Health coverage'],
      description:
        'You will design and run the services behind our product: APIs, data models and the background jobs that keep them fast and correct. You will own features from design review through on-call, improve observability, and make pragmatic trade-offs with product and frontend engineers.',
      screeningQuestions: [
        {
          question: 'Describe a service you designed and how it held up in production.',
          required: true,
        },
      ],
    },
  },
  {
    id: 'frontend',
    name: 'Frontend engineer',
    summary: 'Accessible, fast product UI',
    job: {
      ...BASE_TEMPLATE,
      title: 'Senior Frontend Engineer',
      department: 'Frontend',
      seniority: 'Senior',
      industry: 'Software',
      skills: ['TypeScript', 'React', 'Accessibility', 'Web performance'],
      benefits: ['Flexible work', 'Learning budget', 'Health coverage'],
      description:
        'You will build the interface our customers use every day, from component architecture to the last pixel. You will partner with design and backend engineers, raise the bar on accessibility and performance, and ship small, well-tested changes often.',
      screeningQuestions: [
        {
          question: 'Which UI performance or accessibility problem have you fixed, and how?',
          required: true,
        },
      ],
    },
  },
  {
    id: 'data-ai',
    name: 'Data / ML engineer',
    summary: 'Pipelines, models and the data behind them',
    job: {
      ...BASE_TEMPLATE,
      title: 'Machine Learning Engineer',
      department: 'AI / machine learning',
      seniority: 'Mid-level',
      industry: 'Software',
      skills: ['Python', 'SQL', 'Model evaluation', 'Data pipelines'],
      benefits: ['Flexible work', 'Conference budget', 'Health coverage'],
      description:
        'You will take models from notebook to production: data pipelines, training and evaluation, and the services that serve predictions. You will define the metrics that matter, monitor drift, and work with product engineers to ship features users trust.',
      screeningQuestions: [
        { question: 'Tell us about a model you shipped and how you measured it.', required: true },
      ],
    },
  },
  {
    id: 'sre',
    name: 'SRE / platform',
    summary: 'Reliability, infrastructure and developer tooling',
    job: {
      ...BASE_TEMPLATE,
      title: 'Site Reliability Engineer',
      department: 'DevOps, SRE & cloud',
      seniority: 'Senior',
      industry: 'Software',
      skills: ['Kubernetes', 'Terraform', 'Observability', 'Incident response'],
      benefits: ['Flexible work', 'On-call compensation', 'Health coverage'],
      description:
        'You will keep our platform reliable and our engineers fast: infrastructure as code, CI/CD, observability and a calm incident process. You will set SLOs with service owners, remove toil, and make the paved road the easiest road.',
      screeningQuestions: [
        {
          question: 'Walk us through an incident you led and what changed afterwards.',
          required: true,
        },
      ],
    },
  },
];

function routeIsComplete(job: EmployerJobInput): boolean {
  if (job.applicationRoute === 'email') {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(job.applicationEmail?.trim() ?? '');
  }
  if (job.applicationRoute === 'external') {
    try {
      const url = new URL(job.applicationUrl?.trim() ?? '');
      return url.protocol === 'https:' || url.protocol === 'http:';
    } catch {
      return false;
    }
  }
  return true;
}

export function assessJobQuality(job: EmployerJobInput): JobQuality {
  const description = job.description.trim();
  const checks: JobQualityCheck[] = [
    {
      id: 'title',
      label: 'Specific role title',
      detail: 'Use a recognizable title with at least three characters.',
      complete: job.title.trim().length >= 3,
      weight: 8,
    },
    {
      id: 'team-context',
      label: 'Category and level',
      detail: 'Pick a role category and add the seniority.',
      complete: Boolean(job.department?.trim() && job.seniority?.trim()),
      weight: 10,
    },
    {
      id: 'location',
      label: 'Location clarity',
      detail: 'State where the person can work, even for remote roles.',
      complete: Boolean(job.location?.trim()),
      weight: 8,
    },
    {
      id: 'compensation',
      label: 'Transparent compensation',
      detail: 'Add a valid minimum and maximum salary.',
      complete:
        typeof job.salaryMin === 'number' &&
        typeof job.salaryMax === 'number' &&
        job.salaryMin > 0 &&
        job.salaryMax >= job.salaryMin,
      weight: 12,
    },
    {
      id: 'description',
      label: 'Outcome-led description',
      detail: 'Write at least 160 characters about ownership and success.',
      complete: description.length >= 160,
      weight: 18,
    },
    {
      id: 'skills',
      label: 'Focused skill signal',
      detail: 'List three to eight skills instead of a wish list.',
      complete: job.skills.length >= 3 && job.skills.length <= 8,
      weight: 10,
    },
    {
      id: 'benefits',
      label: 'Candidate value',
      detail: 'Share at least two concrete benefits.',
      complete: job.benefits.length >= 2,
      weight: 8,
    },
    {
      id: 'application',
      label: 'Working application route',
      detail: 'Keep applications on LinearBits or configure the selected destination.',
      complete: routeIsComplete(job),
      weight: 10,
    },
    {
      id: 'screening',
      label: 'Focused screening',
      detail: 'Use one to four job-relevant questions.',
      complete: job.screeningQuestions.length >= 1 && job.screeningQuestions.length <= 4,
      weight: 6,
    },
    {
      id: 'candidate-context',
      label: 'Company context',
      detail: 'Add industry and company size so candidates can self-select.',
      complete: Boolean(job.industry?.trim() && job.companySize?.trim()),
      weight: 10,
    },
  ];
  const score = checks.reduce((total, check) => total + (check.complete ? check.weight : 0), 0);
  const mandatoryChecks = new Set(['title', 'location', 'description', 'application']);
  return {
    score,
    ready:
      score >= 70 &&
      checks.filter((check) => mandatoryChecks.has(check.id)).every((check) => check.complete),
    checks,
    missing: checks.filter((check) => !check.complete),
  };
}

export function applyJobTemplate(templateId: string): EmployerJobInput | null {
  const template = EMPLOYER_JOB_TEMPLATES.find((item) => item.id === templateId);
  if (!template) return null;
  return {
    ...template.job,
    skills: [...template.job.skills],
    benefits: [...template.job.benefits],
    screeningQuestions: template.job.screeningQuestions.map((question) => ({ ...question })),
  };
}

export function buildAttentionItems(
  analytics: EmployerAnalytics,
  jobs: EmployerJob[],
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const drafts = jobs.filter((job) => job.status === 'draft').length;
  const paused = jobs.filter((job) => job.status === 'paused').length;
  const unassigned =
    typeof analytics.unassigned === 'number'
      ? analytics.unassigned
      : (analytics.recentApplicants ?? []).filter((applicant) => !applicant.assigneeProfileId)
          .length;
  const newApplicants = analytics.stageCounts.new ?? 0;

  if (analytics.activeJobs === 0) {
    items.push({
      id: 'no-active-role',
      title: jobs.length ? 'Publish your next open role' : 'Create your first open role',
      detail: 'Candidate flow is paused while there are no published roles.',
      route: 'jobs',
      priority: 'high',
    });
  }
  if (newApplicants) {
    items.push({
      id: 'new-applicants',
      title: `Review ${newApplicants} new applicant${newApplicants === 1 ? '' : 's'}`,
      detail: 'Fast, consistent first review improves candidate trust.',
      route: 'candidates',
      priority: 'high',
    });
  }
  if (unassigned) {
    items.push({
      id: 'unassigned',
      title: `Assign ${unassigned} open applicant${unassigned === 1 ? '' : 's'}`,
      detail: 'Give every active candidate a clear owner.',
      route: 'candidates',
      priority: 'high',
    });
  }
  if (drafts) {
    items.push({
      id: 'drafts',
      title: `Finish ${drafts} role draft${drafts === 1 ? '' : 's'}`,
      detail: 'Use the readiness checklist before publishing.',
      route: 'jobs',
      priority: 'medium',
    });
  }
  if (paused) {
    items.push({
      id: 'paused',
      title: `Review ${paused} paused role${paused === 1 ? '' : 's'}`,
      detail: 'Close stale roles or reopen them with current details.',
      route: 'jobs',
      priority: 'low',
    });
  }
  return items.slice(0, 4);
}

export function stageDistribution(
  analytics: EmployerAnalytics,
): Array<{ stage: ApplicantStage; count: number; share: number }> {
  const stages: ApplicantStage[] = ['new', 'screening', 'interview', 'offer', 'hired'];
  const total = stages.reduce((sum, stage) => sum + (analytics.stageCounts[stage] ?? 0), 0);
  return stages.map((stage) => {
    const count = analytics.stageCounts[stage] ?? 0;
    return { stage, count, share: total ? Math.round((count / total) * 100) : 0 };
  });
}

export { quotedCsvCell as csvCell };

export function buildCandidatesCsv(applicants: ApplicantSummary[]): string {
  const header = ['Name', 'Email', 'Job', 'Stage', 'Assignee', 'Submitted'];
  const rows = applicants.map((applicant) => [
    applicant.candidateName,
    applicant.candidateEmail ?? '',
    applicant.jobTitle,
    STAGE_LABELS[applicant.stage] ?? applicant.stage,
    applicant.assigneeName ?? '',
    localIsoDate(applicant.submittedAt),
  ]);
  return [header, ...rows]
    .map((row) => row.map((value) => quotedCsvCell(value)).join(','))
    .join('\r\n');
}

/** "2026-11-12" in the reader's own timezone, matching the dates shown in the app. */
function localIsoDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
