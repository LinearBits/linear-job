/**
 * @vitest-environment happy-dom
 */
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTemplateLibrariesForTests } from '@/lib/templates';
import type { ResumeMapping } from '../data/resumesApi';

vi.mock('../ResumeTemplate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ResumeTemplate')>()),
  ResumeTemplate: () => null,
}));

import { ResumeTemplatePicker } from './ResumeTemplatePicker';

const MAPPING: ResumeMapping = {
  templateId: 'graduate',
  contact: { name: 'Ada', headline: '', email: '', phone: '', location: '', links: [] },
  summary: 'Builds things.',
  skills: [],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
};

const onPresentationChange = vi.fn();

function Picker() {
  const [mapping, setMapping] = useState(MAPPING);
  return (
    <ResumeTemplatePicker
      mapping={mapping}
      staff={false}
      onTemplateChange={(templateId) => setMapping({ ...mapping, templateId })}
      onPresentationChange={onPresentationChange}
    />
  );
}

const names = () =>
  screen
    .getAllByRole('button', { name: / template$/ })
    .map((button) => button.getAttribute('aria-label'));
const shelf = (name: string) =>
  within(screen.getByRole('group', { name: 'Template categories' })).queryByRole('button', {
    name,
  });

beforeEach(() => {
  localStorage.clear();
  resetTemplateLibrariesForTests();
  onPresentationChange.mockClear();
});
afterEach(cleanup);

describe('ResumeTemplatePicker', () => {
  it('finds designs by what they are and who they suit', () => {
    render(<Picker />);
    const all = names().length;

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search templates' }), {
      target: { value: 'serif' },
    });
    expect(names().length).toBeGreaterThan(0);
    expect(names().length).toBeLessThan(all);

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search templates' }), {
      target: { value: '' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Best for' }), {
      target: { value: 'government' },
    });
    expect(names()).toEqual(['Government template']);

    fireEvent.click(shelf('Creative')!);
    expect(screen.getByRole('status').textContent).toContain('No template matches');
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(names()).toHaveLength(all);
  });

  it('keeps starred and recent designs on their own shelves', () => {
    render(<Picker />);
    expect(shelf('Starred')).toBeNull();
    expect(shelf('Recent')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Star Research CV' }));
    fireEvent.click(screen.getByRole('button', { name: 'Career Change template' }));

    fireEvent.click(shelf('Starred')!);
    expect(names()).toEqual(['Research CV template']);
    fireEvent.click(shelf('Recent')!);
    expect(names()).toEqual(['Career Change template']);
    expect(
      screen.getByRole('button', { name: 'Career Change template' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('offers the section order a design is meant for, and does not change it by itself', () => {
    render(<Picker />);
    expect(onPresentationChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Put education and projects first' }));
    const [patch] = onPresentationChange.mock.calls[0]!;
    expect(patch.sectionOrder.slice(0, 3)).toEqual(['summary', 'education', 'projects']);
  });
});
