import { describe, expect, it } from 'vitest';
import {
  renderTemplate,
  templateProblems,
  templateStrings,
  templateVariables,
} from '@linearbits/shared/templates';
import {
  CANDIDATE_NOTE_CATEGORIES,
  CANDIDATE_NOTE_TEMPLATES,
  INTERVIEW_ROUNDS,
  ROUND_NOTE_TEMPLATES,
} from '@jobs/shell/employer/interviewTemplates';
import {
  ACCEPT_NOTE_TEMPLATES,
  APPLICATION_NOTE_CATEGORIES,
  APPLICATION_NOTE_TEMPLATES,
  NEXT_ACTIONS,
  REMINDERS,
} from '@jobs/shell/pipeline/applications/applicationNoteTemplates';
import {
  DEBRIEF_TEMPLATES,
  PITCH_CATEGORIES,
  PITCH_TEMPLATES,
  PREP_NOTE_CATEGORIES,
  PREP_NOTE_TEMPLATES,
  QUESTION_CATEGORIES,
  QUESTION_TEMPLATES,
} from '@jobs/shell/pipeline/interviews/interviewNoteTemplates';
import {
  INSTRUCTION_CATEGORIES,
  INSTRUCTION_TEMPLATES,
} from '@jobs/shell/resumes/ai/instructionTemplates';
import {
  BULLET_CATEGORIES,
  BULLET_MAX_LENGTH,
  BULLET_TEMPLATES,
  SUMMARY_CATEGORIES,
  SUMMARY_MAX_LENGTH,
  SUMMARY_TEMPLATES,
} from '@jobs/shell/resumes/customize/resumeSnippets';
import type { TextTemplate } from './textTemplates';

type Groups = readonly { readonly id: string }[] | null;

const LISTS: readonly [string, readonly TextTemplate[], Groups, number][] = [
  ['interview plans', ROUND_NOTE_TEMPLATES, null, 10_000],
  ['candidate notes', CANDIDATE_NOTE_TEMPLATES, CANDIDATE_NOTE_CATEGORIES, 10_000],
  ['pitches', PITCH_TEMPLATES, PITCH_CATEGORIES, 8_000],
  ['questions to ask', QUESTION_TEMPLATES, QUESTION_CATEGORIES, 8_000],
  ['debriefs', DEBRIEF_TEMPLATES, null, 8_000],
  ['prep notes', PREP_NOTE_TEMPLATES, PREP_NOTE_CATEGORIES, 8_000],
  ['application notes', APPLICATION_NOTE_TEMPLATES, APPLICATION_NOTE_CATEGORIES, 20_000],
  ['acceptance notes', ACCEPT_NOTE_TEMPLATES, null, 20_000],
  ['AI instructions', INSTRUCTION_TEMPLATES, INSTRUCTION_CATEGORIES, 3_000],
  ['résumé bullets', BULLET_TEMPLATES, BULLET_CATEGORIES, BULLET_MAX_LENGTH],
  ['résumé summaries', SUMMARY_TEMPLATES, SUMMARY_CATEGORIES, SUMMARY_MAX_LENGTH],
];

const examples = (template: TextTemplate) =>
  Object.fromEntries(
    templateVariables(template).map((item) => [
      item.key,
      item.defaultValue ?? item.placeholder ?? 'example',
    ]),
  );

describe.each(LISTS)('%s', (_name, templates, groups, limit) => {
  it('are well formed, grouped, and fit the box they fill', () => {
    expect(new Set(templates.map((item) => item.id)).size).toBe(templates.length);
    for (const template of templates) {
      expect(templateProblems(template.payload.body), template.id).toEqual([]);
      if (groups) expect(groups.map((group) => group.id)).toContain(template.category);
      expect(templateStrings(template.payload).join('\n'), template.id).not.toContain('—');
      const text = renderTemplate(template.payload.body, examples(template), {
        variables: templateVariables(template),
      });
      expect(text.length, template.id).toBeLessThanOrEqual(limit);
      expect(text, template.id).not.toMatch(/\{\{|\[\[|\n{3}/);
    }
  });

  it('show an example answer, not the question again', () => {
    for (const template of templates) {
      for (const variable of templateVariables(template)) {
        const example = variable.placeholder ?? variable.defaultValue ?? variable.options?.[0];
        expect(example ?? variable.type, `${template.id}.${variable.key}`).toBeTruthy();
        expect(variable.placeholder).not.toBe(variable.label);
      }
    }
  });
});

describe('ready values', () => {
  it('give every interview round a plan that adds up to its length or less', () => {
    for (const round of INTERVIEW_ROUNDS) {
      const planned = [...round.agenda.matchAll(/^- (\d+) min/gm)].reduce(
        (sum, match) => sum + Number(match[1]),
        0,
      );
      expect(planned, round.id).toBeLessThanOrEqual(round.minutes);
    }
  });

  it('name each next step once', () => {
    for (const steps of [NEXT_ACTIONS, REMINDERS]) {
      expect(new Set(steps.map((step) => step.label)).size).toBe(steps.length);
    }
  });
});
