import {
  plainTemplateValues,
  renderTemplatePayload,
  resolveTemplateValues,
  templateProblems,
  templateVariables,
  variablePlaceholder,
} from '@linearbits/shared/templates';
import { describe, expect, it } from 'vitest';
import { APPLICATION_STATUSES } from '../../hub/applications/pipelineMeta';
import { letterPlaceholderFields } from '../cover-letters/letterPlaceholders';
import { answerStarters, coverStarters } from '../starterTemplates';
import {
  JOB_TEMPLATES,
  TEMPLATE_FAMILIES,
  builtInTemplate,
  fitsChannel,
  templatesForStage,
  wordCount,
  type JobTemplate,
} from './jobTemplates';
import { MAILTO_MAX_LENGTH, mailtoLink } from './mailtoLink';
import { quickFill } from './quickFill';

const isSample = ({ family }: JobTemplate) => family === 'cover_letter' || family === 'answer';
const WRITTEN = JOB_TEMPLATES.filter((template) => !isSample(template));

/** The text with every field answered by its own example or its first option. */
function filledWithExamples(template: JobTemplate) {
  const variables = templateVariables(template);
  const typed = Object.fromEntries(
    variables.map((item) => {
      const option = item.type === 'toggle' ? 'true' : item.options?.[0]?.value;
      const example = item.type === 'date' ? '2027-03-04' : variablePlaceholder(item);
      return [item.key, option ?? example];
    }),
  );
  const values = plainTemplateValues(resolveTemplateValues({ variables, typed }));
  return renderTemplatePayload(template.payload, values, { variables });
}

describe('job template library', () => {
  it('has unique ids and a template in every family', () => {
    expect(new Set(JOB_TEMPLATES.map((t) => t.id)).size).toBe(JOB_TEMPLATES.length);
    for (const family of TEMPLATE_FAMILIES) {
      expect(JOB_TEMPLATES.some((t) => t.family === family.id)).toBe(true);
    }
  });

  it('carries every cover-letter and answer sample', () => {
    const count = (family: string) => JOB_TEMPLATES.filter((t) => t.family === family).length;
    expect(count('cover_letter')).toBe(coverStarters.length);
    expect(count('answer')).toBe(answerStarters.length);
    expect(WRITTEN.length).toBeGreaterThanOrEqual(99);
  });

  it('is written without mistakes in the template language', () => {
    const problems = JOB_TEMPLATES.flatMap((template) =>
      templateProblems(template.payload).map(({ message, tag }) =>
        [template.id, message, tag].join(': '),
      ),
    );
    expect(problems).toEqual([]);
  });

  it('describes only variables the text uses, each with an example of an answer', () => {
    for (const template of WRITTEN) {
      const used = new Set(templateVariables(template).map((item) => item.key));
      for (const item of template.variables ?? []) {
        expect(used.has(item.key), `${template.id} never uses ${item.key}`).toBe(true);
      }
      for (const item of templateVariables(template)) {
        if (item.type === 'toggle' || item.type === 'choice' || item.type === 'date') continue;
        const example = item.placeholder ?? item.options?.[0]?.value ?? '';
        expect(example, `${template.id}: ${item.label} has no example`).not.toBe('');
        expect(example.toLowerCase()).not.toBe(item.label.toLowerCase());
      }
    }
  });

  it('never fills in a fact about the person or the deal by itself', () => {
    const facts = /pay|salary|range|amount|rate|result|number|start_date|last_day|reason/i;
    const guessed = WRITTEN.flatMap((template) =>
      (template.variables ?? [])
        .filter((item) => item.type !== 'choice' && item.type !== 'toggle')
        .filter((item) => facts.test(item.key) && item.defaultValue !== undefined)
        .map((item) => `${template.id}: ${item.key} = ${item.defaultValue}`),
    );
    expect(guessed).toEqual([]);
  });

  it('reads as finished text, within its limit, once every field is answered', () => {
    for (const template of WRITTEN) {
      const { subject, body } = filledWithExamples(template);
      expect(letterPlaceholderFields(`${subject}\n${body}`), template.id).toEqual([]);
      expect(body, template.id).not.toMatch(/\n{3,}|[ \t]\n|\s[,.]\s|\.\./);
      expect(`${subject}${body}`, template.id).not.toContain('\u2014');
      if (template.limit) expect([...body].length, template.id).toBeLessThanOrEqual(template.limit);
    }
  });

  it('suggests messages for every tracker stage except withdrawn', () => {
    for (const status of APPLICATION_STATUSES) {
      const suggested = templatesForStage(status);
      if (status === 'withdrawn') continue;
      expect(suggested.length, status).toBeGreaterThan(0);
      expect(suggested.some(isSample)).toBe(false);
    }
    const ids = (status: Parameters<typeof templatesForStage>[0]) =>
      templatesForStage(status).map((t) => t.id);
    expect(templatesForStage('offer')[0]!.family).toBe('offer');
    expect(templatesForStage('interviewing')[0]!.family).toBe('interview');
    expect(ids('offer')).toContain('offer/negotiate-base');
    expect(ids('accepted')).toContain('offer/accept');
    expect(ids('rejected')).toContain('follow-up/feedback-request');
  });
});

describe('filling a template', () => {
  it('fills what the screen knows and leaves the rest as gaps', () => {
    const template = builtInTemplate('follow-up/one-week')!;
    const { payload, complete } = quickFill(template, {
      role: 'Data Engineer',
      company: '  ',
      myName: 'Sam Lee',
    });
    expect(payload.subject).toContain('Data Engineer');
    expect(payload.body).toMatch(/Sam Lee$/);
    expect(letterPlaceholderFields(payload.body)).toContain('[[Company]]');
    expect(complete).toBe(false);
  });

  it('signs cover-letter samples with the writer’s name', () => {
    const cover = builtInTemplate('cover/concise')!;
    expect(cover.payload.body).not.toContain('[[your name]]');
    expect(quickFill(cover, { myName: 'Ana Ruiz' }).payload.body).toMatch(/Ana Ruiz$/);
  });

  it('offers a reply box only what can be sent as a reply', () => {
    const reply = JOB_TEMPLATES.filter((template) => fitsChannel(template, 'reply'));
    expect(reply.some((template) => template.id === 'reply/confirm-time')).toBe(true);
    expect(reply.some(isSample)).toBe(false);
    const outreach = JOB_TEMPLATES.filter((template) => fitsChannel(template, 'outreach'));
    expect(outreach.some((template) => template.family === 'networking')).toBe(true);
    expect(outreach.some((template) => template.family === 'offer')).toBe(false);
  });
});

describe('template helpers', () => {
  it('counts words', () => {
    expect(wordCount('  one two\nthree  ')).toBe(3);
    expect(wordCount('')).toBe(0);
  });

  it('shortens a long body to fit the mailto limit and says so', () => {
    const body = 'Ünïcode line\n'.repeat(400);
    const short = mailtoLink({ subject: 'Hi', body: 'Short' });
    expect(short.truncated).toBe(false);
    const long = mailtoLink({ to: 'a@b.co', subject: 'Hi', body });
    expect(long.truncated).toBe(true);
    expect(long.href.length).toBeLessThanOrEqual(MAILTO_MAX_LENGTH);
    expect(decodeURIComponent(long.href.split('body=')[1]!)).toMatch(/…$/);
  });

  it('builds a mailto link with encoded spaces and no injected headers', () => {
    const href = mailtoLink({
      to: 'a@b.co?cc=x',
      subject: 'Hi there',
      body: 'Line 1\nLine 2',
    }).href;
    expect(href.startsWith('mailto:a@b.cocc=x?')).toBe(true);
    expect(href).toContain('subject=Hi%20there');
    expect(href).toContain('body=Line%201%0ALine%202');
  });
});
