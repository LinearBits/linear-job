/** @vitest-environment happy-dom */
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetTemplateLibrariesForTests, templateLibrary } from '@/lib/templates';
import { TextTemplateTools } from './TextTemplateTools';
import { addBelow, gapList, templateGaps, type TextTemplate } from './textTemplates';

const TEMPLATES: readonly TextTemplate[] = [
  {
    id: 'thanks',
    title: 'Thanks',
    category: 'after',
    payload: { body: 'Hi {{name}}, thank you for {{topic}}.' },
    variables: [
      { key: 'name', label: 'Name' },
      { key: 'topic', label: 'Topic', placeholder: 'the call' },
    ],
  },
  {
    id: 'times',
    title: 'Times',
    payload: { body: '{{topic}} at {{hour}} ({{zone}})' },
    variables: [
      { key: 'topic', label: 'Topic' },
      { key: 'hour', label: 'Hour' },
      { key: 'zone', label: 'Time zone', remember: true },
    ],
  },
  { id: 'plain', title: 'Plain note', payload: { body: 'Call again on Monday.' } },
];

function Box({ initial = '', maxLength = 500 }: { initial?: string; maxLength?: number }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <textarea aria-label="Box" value={value} onChange={(event) => setValue(event.target.value)} />
      <TextTemplateTools
        surface="test-notes"
        templates={TEMPLATES}
        context={{ name: 'Amina' }}
        noun="note"
        value={value}
        onChange={setValue}
        maxLength={maxLength}
      />
    </>
  );
}

const box = () => screen.getByLabelText('Box') as HTMLTextAreaElement;
const open = async (name = 'Templates') => {
  fireEvent.click(screen.getByRole('button', { name }));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  localStorage.clear();
  resetTemplateLibrariesForTests();
});
afterEach(cleanup);

describe('TextTemplateTools', () => {
  it('fills a template from what the screen knows and leaves a named gap for the rest', async () => {
    render(<Box />);
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Thanks' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use template' }));
    expect(box().value).toBe('Hi Amina, thank you for [[Topic]].');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('never replaces typed text without a choice', async () => {
    render(<Box initial="Mine" />);
    let dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Plain note' }));
    expect(box().value).toBe('Mine');
    fireEvent.click(await screen.findByRole('button', { name: 'Add below my note' }));
    expect(box().value).toBe('Mine\n\nCall again on Monday.');

    dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Plain note' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Replace my note' }));
    expect(box().value).toBe('Call again on Monday.');
  });

  it('keeps only lasting facts for next time, never what one text said', async () => {
    render(<Box />);
    fireEvent.click(within(await open()).getByRole('button', { name: 'Times' }));
    const dialog = await screen.findByRole('dialog');
    const type = (name: string, value: string) =>
      fireEvent.change(within(dialog).getByRole('textbox', { name }), { target: { value } });
    type('Topic', 'Her salary');
    type('Hour', '10:00');
    type('Time zone', 'EET');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use template' }));
    expect(box().value).toBe('Her salary at 10:00 (EET)');
    const { answers } = templateLibrary('jobs', 'test-notes').getState();
    expect(Object.keys(answers)).toEqual(['zone']);
  });

  it('keeps answers on the way back, and asks before closing drops them', async () => {
    render(<Box />);
    fireEvent.click(within(await open()).getByRole('button', { name: 'Thanks' }));
    const topic = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Topic' });
    fireEvent.change(topic(), { target: { value: 'the tour' } });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thanks' }));
    expect(topic().value).toBe('the tour');
    fireEvent.click(screen.getAllByRole('button', { name: /^Close/ }).at(-1)!);
    expect(screen.getByRole('alert').textContent).toContain('Your answers will be lost');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(topic().value).toBe('the tour');
    fireEvent.click(screen.getAllByRole('button', { name: /^Close/ }).at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: 'Discard answers' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(box().value).toBe('');
  });

  it('refuses text the box cannot hold', async () => {
    render(<Box initial="Mine is already here" maxLength={30} />);
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Plain note' }));
    const add = (await screen.findByRole('button', {
      name: 'Add below my note',
    })) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Replace my note' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('keeps what was written as a template that shows up beside the built-in ones', async () => {
    render(<Box initial="Amina asked about parking." />);
    const dialog = await open('Save as template');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Name/ }), {
      target: { value: 'Parking' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn Amina into Name' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save template' }));
    await screen.findByRole('button', { name: 'Templates' });
    fireEvent.change(box(), { target: { value: '' } });
    const gallery = await open();
    fireEvent.click(within(gallery).getByRole('button', { name: 'Parking' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use template' }));
    expect(box().value).toBe('Amina asked about parking.');
  });
});

describe('text template helpers', () => {
  it('names gaps once and joins them into a sentence', () => {
    expect(templateGaps('[[Time]] and [[Link]] at [[Time]], not [this]')).toEqual(['Time', 'Link']);
    expect(gapList(['Time', 'Link', 'Day'])).toBe('time, link and day');
    expect(gapList([])).toBe('');
  });

  it('adds text below with one empty line', () => {
    expect(addBelow('', 'New')).toBe('New');
    expect(addBelow('Old\n\n\n', 'New')).toBe('Old\n\nNew');
  });
});
