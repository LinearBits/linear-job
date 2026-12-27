import { describe, expect, it } from 'vitest';
import {
  plainTemplateValues,
  resolveTemplateValues,
  templateProblems,
  templateStrings,
  templateVariables,
} from '@linearbits/shared/templates';
import type { EmployerJobInput } from '@jobs/platform/api/employerApi';
import { JOB_POST_CATEGORIES, JOB_POST_TEMPLATES, type JobPostTemplate } from '.';
import { EMPTY_JOB, JOB_FIELD_LIMITS } from '../employerJobsHelpers';
import { HIRING_ROLE_CATEGORIES } from '../roleCategories';
import {
  editedJobPost,
  fillJobPost,
  jobPostPayload,
  jobPostText,
  mergeJobPost,
  replacedFields,
} from './applyJobPost';

const fill = (template: JobPostTemplate, typed: Record<string, string> = {}) => {
  const variables = templateVariables(template);
  const values = plainTemplateValues(resolveTemplateValues({ variables, typed }));
  return fillJobPost(template.payload, values, variables);
};
/** Every variable answered with its own example. */
const complete = (template: JobPostTemplate) =>
  fill(
    template,
    Object.fromEntries(
      templateVariables(template).map((item) => [
        item.key,
        item.defaultValue ?? item.placeholder ?? (item.type === 'toggle' ? 'true' : 'example'),
      ]),
    ),
  );
const byId = (id: string) => JOB_POST_TEMPLATES.find((template) => template.id === id)!;

describe('job post templates', () => {
  it('has a full post for every group', () => {
    expect(JOB_POST_TEMPLATES.length).toBeGreaterThanOrEqual(16);
    expect(new Set(JOB_POST_TEMPLATES.map((item) => item.id)).size).toBe(JOB_POST_TEMPLATES.length);
    for (const { id } of JOB_POST_CATEGORIES) {
      expect(JOB_POST_TEMPLATES.some((item) => item.category === id)).toBe(true);
    }
    const departments: readonly string[] = HIRING_ROLE_CATEGORIES.map((entry) => entry.label);
    for (const template of JOB_POST_TEMPLATES) {
      expect(templateStrings(template.payload).flatMap((text) => templateProblems(text))).toEqual(
        [],
      );
      const post = complete(template);
      expect(departments).toContain(post.department);
      expect(post.skills!.length).toBeGreaterThanOrEqual(3);
      expect(post.skills!.length).toBeLessThanOrEqual(8);
      expect(post.benefits!.length).toBeGreaterThanOrEqual(3);
      expect(post.screeningQuestions!.length).toBeGreaterThanOrEqual(1);
      expect(post.screeningQuestions!.length).toBeLessThanOrEqual(4);
      expect(post.description!.length).toBeLessThan(JOB_FIELD_LIMITS.description);
      const text = `${post.title}\n${post.description}`;
      expect(text).not.toMatch(/\[\[|\{\{| {2}|\n{3}|\.\.(?!\.)|—/);
      for (const heading of ['What you will do', 'What we look for', 'Nice to have']) {
        expect(text).toContain(`\n\n${heading}\n- `);
      }
      // The job page shows at most this much of a bullet.
      for (const line of text.split('\n')) {
        if (line.startsWith('- ')) expect(line.length).toBeLessThanOrEqual(222);
      }
    }
  });

  it('never fills pay, sponsorship or where people apply', () => {
    for (const template of JOB_POST_TEMPLATES) {
      expect(Object.keys(complete(template))).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/salary|sponsorship|application/)]),
      );
    }
  });

  it('follows the level and the work style', () => {
    const backend = byId('backend');
    expect(fill(backend, { level: 'Mid-level' })).toMatchObject({
      title: 'Backend Engineer',
      seniority: 'Mid-level',
      workMode: 'remote',
    });
    const junior = fill(backend, {
      level: 'Junior',
      work_mode: 'hybrid',
      location: 'Cairo, Egypt',
      office_days: 'two days a week',
    });
    expect(junior.title).toBe('Junior Backend Engineer');
    expect(junior.workMode).toBe('hybrid');
    expect(junior.description).toContain('at work, in school or on your own');
    expect(junior.description).toContain(
      'This is a hybrid role in Cairo, Egypt, two days a week in the office.',
    );
  });

  it('leaves an unknown place empty in the field and named in the text', () => {
    const post = fill(byId('frontend'));
    expect(post).not.toHaveProperty('location');
    expect(post.description).toContain('people based in [[Location]]');
  });
});

describe('putting a template in a post', () => {
  const written: EmployerJobInput = {
    ...EMPTY_JOB,
    title: 'Payments Engineer',
    workMode: 'onsite',
    description: 'Mine',
    salaryMin: 90_000,
  };

  it('keeps every typed word unless told to replace', () => {
    const filled = complete(byId('data-engineer'));
    const kept = mergeJobPost(written, filled, 'empty');
    expect(kept).toMatchObject({
      title: 'Payments Engineer',
      description: 'Mine',
      workMode: 'onsite',
      skills: filled.skills,
      salaryMin: 90_000,
    });
    expect(replacedFields(written, filled)).toEqual(['job title', 'description']);
    expect(mergeJobPost(written, filled, 'replace')).toMatchObject({
      title: 'Data Engineer',
      workMode: 'remote',
      salaryMin: 90_000,
    });
  });

  it('fills the rest with the work style picked in the form', () => {
    const filled = fill(byId('data-engineer'), { work_mode: 'hybrid' });
    expect(mergeJobPost(written, filled, 'empty', ['workMode'])).toMatchObject({
      title: 'Payments Engineer',
      workMode: 'hybrid',
    });
  });

  it('keeps only the chosen fields of a saved post', () => {
    expect(jobPostPayload(written, ['title', 'workMode', 'salaryMin'])).toEqual({
      title: 'Payments Engineer',
      workMode: 'onsite',
    });
  });

  it('round-trips through the template editor without losing what it does not show', () => {
    const template = byId('it-support');
    const text = jobPostText(template.payload);
    const edited = editedJobPost(
      template,
      { title: 'Ours', payload: { ...text, description: 'Help people.' }, variables: [] },
      [],
    );
    expect(edited.payload).toMatchObject({
      department: 'IT operations',
      workMode: '{{work_mode}}',
      employmentType: 'full_time',
      description: 'Help people.',
      questions: template.payload.questions,
    });
    expect(edited.variables?.map((item) => item.key)).toContain('work_mode');
    expect(fill({ id: 'x', ...edited }).workMode).toBe('onsite');
  });
});
