/** @vitest-environment happy-dom */
import { useState } from 'react';
import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ResumeMapping } from '../data/resumesApi';
import { EditableResumeCanvas } from './EditableResumeCanvas';

function mapping(): ResumeMapping {
  return {
    contact: {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '',
      location: 'London',
      links: [],
    },
    summary: 'Original summary',
    skills: [
      { name: 'TypeScript', category: 'Web', tags: [], weight: 2 },
      { name: 'Go', category: 'Backend', tags: [], weight: 1 },
    ],
    experience: [
      {
        company: 'Analytical Engines',
        role: 'Engineer',
        start: '1842',
        end: '1843',
        bullets: [{ text: 'Created the first published algorithm', tags: [] }],
      },
    ],
    projects: [{ name: 'Bernoulli notes', tags: [], bullets: [] }],
    education: [],
    certifications: [],
  };
}

function Harness({ readOnly = false }: { readOnly?: boolean }) {
  const [value, setValue] = useState(mapping);
  return (
    <>
      <EditableResumeCanvas
        mapping={value}
        readOnly={readOnly}
        resetKey="resume-1"
        saveState="dirty"
        onChange={setValue}
        onSave={() => undefined}
      />
      <output data-testid="mapping">{JSON.stringify(value)}</output>
    </>
  );
}

describe('EditableResumeCanvas', () => {
  it('commits a direct inline edit back to the structured mapping', () => {
    render(<Harness />);
    const name = screen.getByRole('textbox', { name: 'Edit name' });
    name.textContent = 'Grace Hopper';
    fireEvent.blur(name);

    expect(JSON.parse(screen.getByTestId('mapping').textContent ?? '{}').contact.name).toBe(
      'Grace Hopper',
    );
    expect(screen.getByRole('textbox', { name: 'Edit name' }).textContent).toBe('Grace Hopper');
  });

  it('normalizes pasted line breaks in single-line résumé fields', () => {
    render(<Harness />);
    const name = screen.getByRole('textbox', { name: 'Edit name' });
    name.textContent = 'Grace\nHopper';
    fireEvent.blur(name);

    expect(JSON.parse(screen.getByTestId('mapping').textContent ?? '{}').contact.name).toBe(
      'Grace Hopper',
    );
  });

  it('drops pasted list markers, and an empty paste keeps the selected text', () => {
    render(<Harness />);
    const bullet = screen.getByRole('textbox', { name: 'Edit experience bullet 1' });
    const paste = (text: string) => {
      bullet.focus();
      const range = document.createRange();
      range.selectNodeContents(bullet);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const event = createEvent.paste(bullet, {
        clipboardData: { getData: (type: string) => (type === 'text/plain' ? text : '') },
      });
      fireEvent(bullet, event);
    };

    paste('');
    expect(bullet.textContent).toBe('Created the first published algorithm');

    paste('• Led the analytical engine notes\n- Published the first algorithm');
    fireEvent.blur(bullet);
    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.experience[0]!.bullets[0]!.text).toMatch(
      /^Led the analytical engine notes\s*Published the first algorithm$/,
    );
  });

  it('detects the selected item and moves or deletes it with toolbar commands', () => {
    const { container } = render(<Harness />);
    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit skill 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move selected block down' }));

    let current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.skills.map((skill) => skill.name)).toEqual(['Go', 'TypeScript']);

    fireEvent.click(screen.getByRole('button', { name: 'Delete selected block' }));
    current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.skills.map((skill) => skill.name)).toEqual(['Go']);
    expect(container.querySelectorAll('.resume-template__skill')).toHaveLength(1);
  });

  it('clears stale selection when undo changes array indexes', () => {
    render(<Harness />);
    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit skill 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move selected block down' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.skills.map((skill) => skill.name)).toEqual(['TypeScript', 'Go']);
    expect(
      (screen.getByRole('button', { name: 'Delete selected block' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('moves keyboard focus with an Alt+Arrow reordered item', () => {
    const { container } = render(<Harness />);
    const firstSkill = container.querySelector(
      '[data-resume-target="item:skills:0"]',
    ) as HTMLElement;
    fireEvent.focus(firstSkill);
    fireEvent.keyDown(firstSkill, { key: 'ArrowDown', altKey: true });

    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.skills.map((skill) => skill.name)).toEqual(['Go', 'TypeScript']);
    expect(document.activeElement?.getAttribute('data-resume-target')).toBe('item:skills:1');
    expect(document.activeElement?.textContent).toContain('TypeScript');
  });

  it('applies contextual alignment and global colors', () => {
    render(<Harness />);
    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit summary' }));
    fireEvent.click(screen.getByRole('button', { name: 'Align selected block center' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open design controls' }));
    fireEvent.change(screen.getByLabelText('Accent'), {
      target: { value: '#dc2626' },
    });

    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.presentation?.sectionAlignments?.summary).toBe('center');
    expect(current.presentation?.accentColor).toBe('#dc2626');
  });

  it('applies a complete typography and layout system from the design inspector', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open design controls' }));
    fireEvent.change(screen.getByLabelText('Typography'), { target: { value: 'sans' } });
    const scale = screen.getByRole('slider');
    fireEvent.change(scale, { target: { value: '108' } });
    expect(
      (JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping).presentation
        ?.fontScale,
    ).toBeUndefined();
    fireEvent.pointerUp(scale);
    fireEvent.click(screen.getByRole('radio', { name: 'Relaxed' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Wide' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Airy' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Accent' }));

    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.presentation).toMatchObject({
      fontFamily: 'sans',
      fontScale: 1.08,
      lineHeight: 'relaxed',
      pageMargin: 'wide',
      sectionSpacing: 'airy',
      headingStyle: 'accent',
    });
  });

  it('manages section visibility, custom titles, and contextual additions', () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open design controls' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Sections' }));

    const skillsTitle = screen.getByLabelText('Rename Skills section');
    fireEvent.change(skillsTitle, { target: { value: 'Core strengths' } });
    fireEvent.blur(skillsTitle);
    fireEvent.click(screen.getByRole('button', { name: 'Hide Skills section' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Awards content' }));

    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.presentation?.sectionTitles?.skills).toBe('Core strengths');
    expect(current.presentation?.hiddenSections).toContain('skills');
    expect(current.awards).toEqual(['New award']);
    expect(container.querySelector('[data-resume-section-id="skills"]')).toBeNull();
  });

  it('changes bullet styles independently and can restore the template default', () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open design controls' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Sections' }));
    const experience = screen.getByRole('combobox', { name: 'Experience bullet style' });
    const projects = screen.getByRole('combobox', { name: 'Projects bullet style' });
    fireEvent.change(experience, { target: { value: 'square' } });
    fireEvent.change(projects, { target: { value: 'dash' } });
    const section = container.querySelector<HTMLElement>('[data-resume-section-id="experience"]');
    expect(section?.style.getPropertyValue('--rs-bullet')).toBe('"▪"');
    expect(
      JSON.parse(screen.getByTestId('mapping').textContent ?? '{}').presentation,
    ).toMatchObject({
      sectionBulletStyles: { experience: 'square', projects: 'dash' },
    });
    fireEvent.change(experience, { target: { value: '' } });
    expect(section?.style.getPropertyValue('--rs-bullet')).toBe('');
    expect(
      JSON.parse(screen.getByTestId('mapping').textContent ?? '{}').presentation
        .sectionBulletStyles,
    ).toEqual({ projects: 'dash' });
  });

  it('duplicates, locks, unlocks, and extends selected content', () => {
    render(<Harness />);
    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit skill 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate selected block' }));

    let current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.skills).toHaveLength(3);

    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit skill 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lock selected block' }));
    current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.presentation?.lockedTargets).toContain('item:skills:0');
    expect(
      (screen.getByRole('button', { name: 'Delete selected block' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Unlock selected block' }));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit experience 1 role' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add achievement bullet' }));
    current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.experience[0]?.bullets).toHaveLength(2);
  });

  it('disables destructive parent deletion while a descendant is locked', () => {
    render(<Harness />);
    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit experience bullet 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lock selected block' }));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Edit experience 1 role' }));

    expect(
      (screen.getByRole('button', { name: 'Delete selected block' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('reorders compatible blocks with drag and drop', () => {
    const { container } = render(<Harness />);
    const first = container.querySelector('[data-resume-target="item:skills:0"]') as HTMLElement;
    const second = container.querySelector('[data-resume-target="item:skills:1"]') as HTMLElement;
    const dataTransfer = { dropEffect: 'move' };
    expect(second.getAttribute('draggable')).toBe('true');
    fireEvent.dragStart(second, { dataTransfer });
    expect(
      container.querySelector('.resume-canvas__workspace')?.getAttribute('data-dragging'),
    ).toBe('item:skills:1');
    fireEvent.dragOver(first, { dataTransfer });
    fireEvent.drop(first, { dataTransfer });

    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.skills.map((skill) => skill.name)).toEqual(['Go', 'TypeScript']);

    const movedFirst = container.querySelector(
      '[data-resume-target="item:skills:0"]',
    ) as HTMLElement;
    const movedLast = container.querySelector(
      '[data-resume-target="item:skills:1"]',
    ) as HTMLElement;
    movedLast.getBoundingClientRect = () =>
      ({ left: 0, width: 100, top: 0, height: 20 }) as DOMRect;
    fireEvent.dragStart(movedFirst, { dataTransfer });
    fireEvent.dragOver(movedLast, { dataTransfer, clientX: 80 });
    const dropAfter = createEvent.drop(movedLast, { dataTransfer });
    Object.defineProperty(dropAfter, 'clientX', { value: 80 });
    fireEvent(movedLast, dropAfter);

    const restored = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(restored.skills.map((skill) => skill.name)).toEqual(['TypeScript', 'Go']);
  });

  it('provides searchable strength review and focuses a matching field', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Open strength review/ }));
    const search = screen.getByRole('searchbox', { name: 'Find résumé text' });
    fireEvent.change(search, { target: { value: 'Original' } });
    fireEvent.click(screen.getByRole('button', { name: /Summary Original summary/ }));

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Edit summary' }));
    expect(screen.getByLabelText(/Strength \d+ out of 100/)).toBeTruthy();
  });

  it('collapses repeated hits in one field into a single find result', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Open strength review/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find résumé text' }), {
      target: { value: 'a' },
    });

    const summaryRows = screen.getAllByRole('button', { name: /Original summary/ });
    expect(summaryRows).toHaveLength(1);
    expect(summaryRows[0]?.textContent).toContain('Summary · 2 hits');
  });

  it('shows quality checklist remediation only on the checks that fail', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Open strength review/ }));

    expect(screen.getAllByText(/a reachable phone number/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/your full name/)).toBeNull();
  });

  it('supports zoom, fit, page guides, focus mode, and a searchable command palette', () => {
    const { container } = render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByRole('button', { name: 'Reset zoom to 100%' }).textContent).toBe('110%');

    const guides = screen.getByRole('button', { name: 'Show page guides' });
    fireEvent.click(guides);
    expect(
      screen.getByRole('button', { name: 'Hide page guides' }).getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Enter focus mode' }));
    expect(container.querySelector('.resume-canvas--focus')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Exit focus mode' }));

    fireEvent.click(screen.getByRole('button', { name: 'Open command palette' }));
    fireEvent.change(screen.getByLabelText('Search résumé editor commands'), {
      target: { value: 'section manager' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open section manager S' }));
    expect(screen.getByRole('tab', { name: 'Sections' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('runs the single-key shortcuts advertised by the command palette', () => {
    const { container } = render(<Harness />);
    const firstSkill = container.querySelector(
      '[data-resume-target="item:skills:0"]',
    ) as HTMLElement;
    firstSkill.focus();

    fireEvent.keyDown(firstSkill, { key: 's' });
    expect(screen.getByRole('tab', { name: 'Sections' }).getAttribute('aria-selected')).toBe(
      'true',
    );

    fireEvent.keyDown(firstSkill, { key: 'g' });
    expect(screen.getByRole('button', { name: 'Hide page guides' })).toBeTruthy();

    fireEvent.keyDown(firstSkill, { key: 'F', shiftKey: true });
    expect(container.querySelector('.resume-canvas--focus')).toBeTruthy();
  });

  it('supports arrow-key navigation across inspector tabs', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open design controls' }));
    const designTab = screen.getByRole('tab', { name: 'Design' });
    designTab.focus();
    fireEvent.keyDown(designTab, { key: 'ArrowRight' });

    const sectionsTab = screen.getByRole('tab', { name: 'Sections' });
    expect(sectionsTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(sectionsTab);
    expect(sectionsTab.getAttribute('aria-controls')).toBe('resume-inspector-panel-sections');
  });

  it('traps command-palette focus and restores the trigger on escape', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open command palette' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Résumé editor commands' });
    const input = screen.getByLabelText('Search résumé editor commands');
    await waitFor(() => expect(document.activeElement).toBe(input));

    const lastCommand = within(dialog).getAllByRole('button').at(-1)!;
    fireEvent.focus(lastCommand);
    fireEvent.keyDown(lastCommand, { key: 'Tab' });
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Résumé editor commands' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('keeps a read-only preview free of editing controls and textboxes', () => {
    render(<Harness readOnly />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete selected block' })).toBeNull();
  });

  it('renames a Classic Serif skill category across every skill on the line', () => {
    function SerifHarness() {
      const [value, setValue] = useState<ResumeMapping>(() => ({
        ...mapping(),
        templateId: 'classic-serif',
        skills: [
          { name: 'TypeScript', category: 'Web', tags: [], weight: 2 },
          { name: 'Go', category: 'Backend', tags: [], weight: 1 },
          { name: 'React', category: 'Web', tags: [], weight: 1 },
        ],
      }));
      return (
        <>
          <EditableResumeCanvas
            mapping={value}
            resetKey="resume-serif"
            saveState="dirty"
            onChange={setValue}
            onSave={() => undefined}
          />
          <output data-testid="mapping">{JSON.stringify(value)}</output>
        </>
      );
    }
    const { container } = render(<SerifHarness />);
    const category = container.querySelector(
      '[data-resume-field="skills.0.category"]',
    ) as HTMLElement;
    category.textContent = 'Frontend';
    fireEvent.blur(category);

    const current = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(current.skills.map((skill) => skill.category)).toEqual([
      'Frontend',
      'Backend',
      'Frontend',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const undone = JSON.parse(screen.getByTestId('mapping').textContent ?? '{}') as ResumeMapping;
    expect(undone.skills.map((skill) => skill.category)).toEqual(['Web', 'Backend', 'Web']);
  });
});

describe('EditableResumeCanvas in the studio', () => {
  it('shows block tools only while a block is selected, and leaves zoom to the studio', () => {
    const onZoomPrefChange = vi.fn();
    const onZoomChange = vi.fn();
    const { container } = render(
      <EditableResumeCanvas
        variant="studio"
        mapping={mapping()}
        resetKey="resume-1"
        onChange={() => undefined}
        zoomPref={1.1}
        onZoomPrefChange={onZoomPrefChange}
        onZoomChange={onZoomChange}
      />,
    );
    // No permanent toolbar row: no "Select something", no zoom cluster on the page.
    expect(screen.queryByRole('toolbar', { name: 'Résumé canvas tools' })).toBeNull();
    expect(screen.queryByRole('toolbar', { name: 'Selected block tools' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
    expect(
      container
        .querySelector<HTMLElement>('.resume-canvas__document')!
        .style.getPropertyValue('--resume-canvas-zoom'),
    ).toBe('1.1');
    expect(onZoomChange).toHaveBeenLastCalledWith(1.1);

    const skill = screen.getByRole('textbox', { name: 'Edit skill 1' });
    fireEvent.focus(skill);
    const bar = screen.getByRole('toolbar', { name: 'Selected block tools' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Move selected block down' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Deselect block' }));
    expect(screen.queryByRole('toolbar', { name: 'Selected block tools' })).toBeNull();

    // ⌘= on the page asks the studio for the next step up.
    fireEvent.keyDown(skill, { key: '=', metaKey: true });
    expect(onZoomPrefChange).toHaveBeenCalledWith(1.2);
  });
});
