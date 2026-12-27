/** @vitest-environment happy-dom */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { builtInTemplate } from './jobTemplates';
import { useWritingDraft, type WritingDraftOptions } from './useWritingDraft';

const NOTHING = {};

/** One open screen that moves between templates, as the library and the picker do. */
function writing(firstId: string, options: Partial<WritingDraftOptions> = {}) {
  const hook = renderHook(
    ({ id }: { id: string }) =>
      useWritingDraft(builtInTemplate(id), { context: NOTHING, profile: NOTHING, ...options }),
    { initialProps: { id: firstId } },
  );
  return {
    draft: () => hook.result.current,
    open: (id: string) => hook.rerender({ id }),
    type: (key: string, value: string) => act(() => hook.result.current.setValue(key, value)),
    reset: (key: string) => act(() => hook.result.current.resetValue(key)),
  };
}

afterEach(cleanup);

describe('answers typed into one template', () => {
  it('stay out of every other template that asks for the same thing', () => {
    const { draft, open, type } = writing('offer/decline');
    type('reason', 'I have accepted another role');
    expect(draft().text.body).toContain('because I have accepted another role');

    open('offer/more-time');
    expect(draft().values['reason']).toBe('');
    expect(draft().text.body).toContain('because [[Reason]]');

    // `reason` is a choice here, so a stranger's answer would drop the paragraph without a gap.
    open('offer/negotiate-base');
    expect(draft().gaps.map((gap) => gap.key)).toContain('reason');

    open('offer/decline');
    expect(draft().text.body).toContain('because I have accepted another role');
  });

  it('carry the job, the person and the writer along, and nothing else', () => {
    const { draft, open, type, reset } = writing('offer/decline');
    type('contact', 'Dana');
    type('myName', 'Sam Lee');
    type('role', 'Nurse');
    type('company', 'Initech');
    open('follow-up/withdraw');
    expect(draft().values).toMatchObject({
      contact: 'Dana',
      myName: 'Sam Lee',
      role: 'Nurse',
      reason: '',
    });
    reset('role');
    open('follow-up/one-week');
    expect(draft().values).toMatchObject({ role: '', company: 'Initech' });
  });
});

describe('what the screen knows', () => {
  it('does not hide the profile when it is blank', () => {
    const { draft } = writing('offer/decline', {
      context: { contact: 'Dana', myName: '  ' },
      profile: { myName: 'Sam Lee' },
    });
    expect(draft().values['myName']).toBe('Sam Lee');
    expect(draft().text.body).toMatch(/Sam Lee$/);
  });

  it('can be cleared, which leaves a gap instead of the old value', () => {
    const { draft, type, reset } = writing('follow-up/withdraw', { context: { role: 'Nurse' } });
    type('role', '');
    expect(draft().text.subject).toBe('Withdrawing from the [[Job title]] process');
    expect(draft().gaps.map((gap) => gap.key)).toContain('role');
    reset('role');
    expect(draft().text.subject).toBe('Withdrawing from the Nurse process');
  });
});

describe('an answer', () => {
  it('goes in exactly as typed, also after the words were changed by hand', () => {
    const { draft, type } = writing('follow-up/withdraw');
    type('reason', "of $1, $& and $' costs");
    expect(draft().text.body).toContain("because of $1, $& and $' costs.");
    act(() => draft().edit({ body: 'For [[Job title]].' }));
    type('role', '$1 {{lead}}');
    expect(draft().text.body).toBe('For $1 {{lead}}.');
  });
});
