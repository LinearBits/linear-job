import {
  renderTemplate,
  templateVariables,
  type TemplateValues,
  type TemplateVariable,
} from '@linearbits/shared/templates';
import type { TemplateEditorResult } from '@linearbits/shared/templates/ui';
import type { EmployerJobInput } from '@jobs/platform/api/employerApi';
import {
  EMPLOYMENT_TYPE_LABELS,
  JOB_FIELD_LIMITS,
  WORK_MODE_LABELS,
  screeningQuestions,
  splitTokens,
} from '../employerJobsHelpers';
import { departmentLabel } from '../roleCategories';
import type { JobPostPayload, JobPostTemplate } from './jobPost';

/** The fields a template can fill. Pay, sponsorship and the application route are not here. */
export type JobPostFields = Pick<
  EmployerJobInput,
  | 'title'
  | 'department'
  | 'location'
  | 'workMode'
  | 'employmentType'
  | 'seniority'
  | 'industry'
  | 'companySize'
  | 'skills'
  | 'benefits'
  | 'description'
  | 'screeningQuestions'
>;

const FIELD_LABELS: Readonly<Record<keyof JobPostFields, string>> = {
  title: 'Job title',
  department: 'Role category',
  location: 'Location',
  workMode: 'Work mode',
  employmentType: 'Employment type',
  seniority: 'Seniority',
  industry: 'Industry',
  companySize: 'Company size',
  skills: 'Skills',
  benefits: 'Benefits',
  description: 'Description',
  screeningQuestions: 'Screening questions',
};

/** Fields that always hold a value, so what is in them may be the form's default. */
const PRESET_FIELDS = ['department', 'workMode', 'employmentType'] as const;
const TYPED_FIELDS = [
  'title',
  'location',
  'seniority',
  'industry',
  'companySize',
  'skills',
  'benefits',
  'description',
  'screeningQuestions',
] as const;

const isEmpty = (value: unknown): boolean =>
  Array.isArray(value) ? value.length === 0 : !(typeof value === 'string' && value.trim());

/** The fields of a post that already hold something the person wrote. */
export function writtenFields(job: EmployerJobInput): (typeof TYPED_FIELDS)[number][] {
  return TYPED_FIELDS.filter((field) => !isEmpty(job[field]));
}

/** What this template puts in each field. Fields it does not cover are left out. */
export function fillJobPost(
  payload: JobPostPayload,
  values: TemplateValues,
  variables: readonly TemplateVariable[],
): Partial<JobPostFields> {
  const text = (source: string | undefined, missing: 'blank' | 'label', max = 500) =>
    renderTemplate(source ?? '', values, { variables, missing })
      .trim()
      .slice(0, max);
  const items = (source: readonly string[] | undefined) =>
    [...new Set((source ?? []).map((item) => text(item, 'blank')))].filter(Boolean);
  const workMode = text(payload.workMode, 'blank');
  const questions = (payload.questions ?? []).map((question) => ({
    ...question,
    question: text(question.question, 'label'),
  }));
  const filled: Partial<JobPostFields> = {
    title: text(payload.title, 'label', JOB_FIELD_LIMITS.title),
    department: text(payload.department, 'blank'),
    location: text(payload.location, 'blank', JOB_FIELD_LIMITS.location),
    seniority: text(payload.seniority, 'blank', JOB_FIELD_LIMITS.seniority),
    industry: text(payload.industry, 'blank', JOB_FIELD_LIMITS.industry),
    companySize: text(payload.companySize, 'blank', JOB_FIELD_LIMITS.companySize),
    description: text(payload.description, 'label', JOB_FIELD_LIMITS.description),
    skills: items(payload.skills),
    benefits: items(payload.benefits),
    screeningQuestions: questions,
    ...(workMode in WORK_MODE_LABELS ? { workMode: workMode as EmployerJobInput['workMode'] } : {}),
    ...(payload.employmentType && payload.employmentType in EMPLOYMENT_TYPE_LABELS
      ? { employmentType: payload.employmentType }
      : {}),
  };
  return Object.fromEntries(
    Object.entries(filled).filter(([, value]) => !isEmpty(value)),
  ) as Partial<JobPostFields>;
}

/**
 * Puts a filled template into a post. `empty` keeps every word already there;
 * `replace` is for when the person said so. `picked` names the fields that were
 * set by hand in the template's form: a preset field cannot show it by itself.
 */
export function mergeJobPost(
  current: EmployerJobInput,
  filled: Partial<JobPostFields>,
  mode: 'empty' | 'replace',
  picked: readonly (typeof PRESET_FIELDS)[number][] = [],
): EmployerJobInput {
  if (mode === 'replace' || writtenFields(current).length === 0) return { ...current, ...filled };
  const next: EmployerJobInput = { ...current };
  for (const field of TYPED_FIELDS) {
    if (isEmpty(current[field]) && filled[field] !== undefined) {
      Object.assign(next, { [field]: filled[field] });
    }
  }
  for (const field of picked) {
    if (filled[field] !== undefined) Object.assign(next, { [field]: filled[field] });
  }
  return next;
}

/** Typed fields a replace would change, as the form names them. */
export function replacedFields(
  current: EmployerJobInput,
  filled: Partial<JobPostFields>,
): string[] {
  return writtenFields(current)
    .filter(
      (field) =>
        filled[field] !== undefined &&
        JSON.stringify(filled[field]) !== JSON.stringify(current[field]),
    )
    .map((field) => FIELD_LABELS[field].toLowerCase());
}

const questionText = (questions: EmployerJobInput['screeningQuestions']) =>
  questions.map((item) => item.prompt ?? item.question);

/** The values of an open post, for "Save as template". */
export function jobPostRecordFields(job: EmployerJobInput) {
  const display: Readonly<Record<keyof JobPostFields, string>> = {
    title: job.title,
    department: departmentLabel(job.department),
    location: job.location ?? '',
    workMode: WORK_MODE_LABELS[job.workMode],
    employmentType: EMPLOYMENT_TYPE_LABELS[job.employmentType],
    seniority: job.seniority ?? '',
    industry: job.industry ?? '',
    companySize: job.companySize ?? '',
    skills: job.skills.join(', '),
    benefits: job.benefits.join(', '),
    description: job.description.replace(/\s+/g, ' ').slice(0, 80),
    screeningQuestions:
      job.screeningQuestions.length === 1
        ? '1 question'
        : `${job.screeningQuestions.length} questions`,
  };
  return ([...PRESET_FIELDS, ...TYPED_FIELDS] as (keyof JobPostFields)[])
    .filter((field) => !isEmpty(job[field]))
    .map((field) => ({
      key: field,
      label: FIELD_LABELS[field],
      display: display[field],
      keep: true,
    }));
}

/** The kept fields of a post as a template payload. */
export function jobPostPayload(job: EmployerJobInput, keys: readonly string[]): JobPostPayload {
  const { screeningQuestions: questions, ...fields } = job;
  const kept = new Set(keys);
  const pick = Object.fromEntries(
    Object.entries(fields).filter(([key]) => kept.has(key) && key in FIELD_LABELS),
  ) as JobPostPayload;
  return kept.has('screeningQuestions') ? { ...pick, questions } : pick;
}

/** A template as the text boxes of the template editor. */
export function jobPostText(payload: JobPostPayload): Record<string, string> {
  return {
    title: payload.title ?? '',
    location: payload.location ?? '',
    seniority: payload.seniority ?? '',
    skills: (payload.skills ?? []).join(', '),
    benefits: (payload.benefits ?? []).join(', '),
    description: payload.description ?? '',
    questions: questionText([...(payload.questions ?? [])]).join('\n'),
  };
}

/** The template after an edit. What the editor does not show stays as it was. */
export function editedJobPost(
  template: JobPostTemplate,
  { title, category, payload: text }: TemplateEditorResult,
  variables: readonly TemplateVariable[],
): Omit<JobPostTemplate, 'id'> {
  const payload: JobPostPayload = {
    ...template.payload,
    title: text['title']?.trim(),
    location: text['location']?.trim(),
    seniority: text['seniority']?.trim(),
    skills: splitTokens(text['skills'] ?? ''),
    benefits: splitTokens(text['benefits'] ?? ''),
    description: text['description']?.trim(),
    questions: screeningQuestions(text['questions'] ?? '', [...(template.payload.questions ?? [])]),
  };
  return {
    title,
    category,
    when: template.when,
    payload,
    // The editor returns only what its text uses; the work mode may use one more.
    variables: templateVariables({
      payload,
      variables: [
        ...variables,
        ...(template.variables ?? []).filter(
          (item) => !variables.some((other) => other.key === item.key),
        ),
      ],
    }),
  };
}
