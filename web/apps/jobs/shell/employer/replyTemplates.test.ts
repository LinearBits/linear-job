import { describe, expect, it } from 'vitest';
import {
  plainTemplateValues,
  renderTemplate,
  resolveTemplateValues,
  templateProblems,
  templateVariables,
} from '@linearbits/shared/templates';
import { templateGaps } from '@jobs/shell/hub/templates/textTemplates';
import { REPLY_TEMPLATES, REPLY_TEMPLATE_CATEGORIES } from './replyTemplates';

const CONTEXT = {
  candidate: 'Amina Hassan',
  role: 'Senior Backend Engineer',
  company: 'Northwind',
  sender: 'Sara Ahmed',
};
/** The text as it stands when the dialog opens, with every default in place. */
const opened = (id: string) => {
  const variables = templateVariables(byId(id));
  const values = plainTemplateValues(resolveTemplateValues({ variables, context: CONTEXT }));
  return renderTemplate(byId(id).payload.body, values, { variables });
};
const byId = (id: string) => REPLY_TEMPLATES.find((item) => item.id === id)!;
const render = (id: string, values: Record<string, string> = {}) => {
  const template = byId(id);
  return renderTemplate(
    template.payload.body,
    { ...CONTEXT, ...values },
    { variables: templateVariables(template) },
  );
};

describe('employer reply templates', () => {
  it('covers every step from received to the first day with well-formed text', () => {
    expect(REPLY_TEMPLATES.length).toBeGreaterThanOrEqual(14);
    expect(new Set(REPLY_TEMPLATES.map((item) => item.id)).size).toBe(REPLY_TEMPLATES.length);
    const groups = REPLY_TEMPLATE_CATEGORIES.map((item) => item.id);
    for (const template of REPLY_TEMPLATES) {
      expect(templateProblems(template.payload.body)).toEqual([]);
      expect(groups).toContain(template.category);
      expect(template.when).toBeTruthy();
      for (const variable of templateVariables(template)) {
        expect(variable.placeholder ?? variable.defaultValue ?? variable.type).toBeTruthy();
      }
    }
  });

  it('greets by first name, and politely when the name is not known', () => {
    expect(render('received', { update_by: '2026-12-30' })).toMatch(
      /^Hi Amina,\n\nThank you for applying for the Senior Backend Engineer role\./,
    );
    const { candidate: _candidate, ...rest } = CONTEXT;
    expect(renderTemplate(byId('received').payload.body, rest)).toMatch(/^Hi there,/);
  });

  it('declines without promising feedback, and drops an empty reason cleanly', () => {
    for (const id of ['decline-application', 'decline-call', 'decline-final', 'role-closed']) {
      const text = render(id, { state: 'closed' });
      expect(text).not.toMatch(/feedback|keep your (résumé|resume|details) on file/i);
      expect(text).not.toMatch(/ {2}|\n{3}| \n/);
      expect(text).not.toContain('[[');
    }
    expect(render('decline-call', { reason: 'We need more Go experience.' })).toContain(
      'We will not be moving to the next step. We need more Go experience. I know',
    );
  });

  it('never guesses the day of an interview, or what happened to it', () => {
    for (const [id, gap] of [
      ['confirm-interview', 'Day'],
      ['interview-prep', 'Day'],
      ['reschedule', 'Who asked to move it'],
      ['missed-interview', 'Interview day'],
      ['after-interview', 'When you met'],
      ['role-closed', 'What happened'],
    ] as const) {
      expect(templateGaps(opened(id)), id).toContain(gap);
    }
    expect(opened('reschedule')).not.toMatch(/This is on us|Thank you for telling us/);
    expect(opened('role-closed')).not.toMatch(/We have (?:closed|paused)/);
    for (const who of ['us', 'candidate']) {
      expect(render('reschedule', { who })).toContain('interview from [[The day it was planned]]');
    }
    expect(render('reschedule', { who: 'candidate' })).toContain('Thank you for telling us.');
  });

  it('never says a file is attached, because a reply cannot carry one', () => {
    for (const { payload } of REPLY_TEMPLATES) expect(payload.body).not.toMatch(/attach/i);
  });

  it('leaves out offer lines that were not filled in', () => {
    const text = render('offer-details', { salary: '$118,000 a year', equity: '4,000 options' });
    expect(text).toContain('- Base pay: $118,000 a year\n- Equity: 4,000 options\n- Start date:');
    expect(text).not.toContain('Bonus');
  });
});
