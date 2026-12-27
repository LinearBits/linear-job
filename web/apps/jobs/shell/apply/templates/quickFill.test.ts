import { describe, expect, it } from 'vitest';
import { builtInTemplate, fitsChannel, JOB_TEMPLATES, type JobTemplate } from './jobTemplates';
import { channelTemplates, menuTemplates, quickFill, quickReply } from './quickFill';
import { ownTemplate } from './useWritingLibrary';

const own = (id: string, family = 'follow_up'): JobTemplate =>
  ownTemplate({
    id,
    title: id,
    category: family,
    payload: { subject: '', body: 'Hi' },
  } as unknown as Parameters<typeof ownTemplate>[0]);

const library = (
  saved: readonly JobTemplate[] = [],
  stars: string[] = [],
  recent: string[] = [],
) => ({
  saved,
  stars: new Set(stars),
  recent,
});
const ids = (templates: readonly JobTemplate[]) => templates.map((template) => template.id);

describe('templates for one place', () => {
  it('lists own templates first, then the ones for this stage', () => {
    const list = channelTemplates(
      library([own('mine'), own('letter', 'cover_letter')]),
      'email',
      'offer',
    );
    expect(list[0]?.id).toBe('mine');
    expect(ids(list)).not.toContain('letter');
    expect(list[1]?.stages).toContain('offer');
    expect(list.every((template) => template.own || fitsChannel(template, 'email'))).toBe(true);
  });

  it('keeps a short menu with room for the usual replies', () => {
    const many = Array.from({ length: 9 }, (_, index) => own(`mine-${index}`));
    const starred = 'interview/thanks-manager';
    const menu = ids(menuTemplates(library(many, [starred], ['reply/received']), 'reply'));
    expect(menu).toHaveLength(8);
    expect(menu.slice(0, 4)).toEqual([starred, 'reply/received', 'mine-0', 'mine-1']);
    expect(menu).toContain('reply/confirm-time');
  });

  it('writes a quick reply only when it needs nothing more from the person', () => {
    const known = { contact: 'Dana', myName: 'Sam Lee' };
    expect(quickReply('reply/check-in', { ...known, waiting: '6 days ago' })?.body).toContain(
      'my message from 6 days ago',
    );
    expect(quickReply('reply/confirm-time', known)).toBeNull();
    expect(quickReply('reply/check-in', { contact: 'Dana', myName: '' })).toBeNull();
    expect(quickReply('gone', known)).toBeNull();
  });
});

describe('a saved template', () => {
  it('takes its limit and stage from the built-in one it came from', () => {
    const base = builtInTemplate('networking/linkedin-note')!;
    const mine = ownTemplate({
      id: 'x',
      title: 'Mine',
      category: base.family,
      basedOn: base.id,
      payload: { ...base.payload },
    } as unknown as Parameters<typeof ownTemplate>[0]);
    expect(mine).toMatchObject({ own: true, group: 'Yours', limit: 300, family: 'networking' });
  });

  it('survives a payload saved by a newer or broken version', () => {
    const odd = ownTemplate({
      id: 'x',
      title: 'Odd',
      category: 'something-new',
      payload: { body: 4 },
    } as unknown as Parameters<typeof ownTemplate>[0]);
    expect(odd).toMatchObject({ family: 'follow_up', payload: { subject: '', body: '' } });
  });
});

describe('a template with its options off', () => {
  it('has no hole where they were', () => {
    const holes = JOB_TEMPLATES.filter((template) => {
      const off = Object.fromEntries(
        (template.variables ?? [])
          .filter((variable) => variable.type === 'toggle')
          .map((variable) => [variable.key, 'false']),
      );
      return /\n{3,}|^\n|\n$/.test(quickFill(template, off).payload.body);
    });
    expect(holes.map((template) => template.id)).toEqual([]);
  });
});
