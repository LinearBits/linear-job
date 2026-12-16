/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Resume, ResumeSummary } from '../data/resumesApi';
import { filterCommands, type ResumeCommand } from '../workspace/ResumeCommandPalette';
import { compareStats, ResumeCompareDialog } from './ResumeCompareDialog';

function resume(id: string, title: string, skills: string[], bullets: string[]): Resume {
  return {
    id,
    ownerProfileId: 'me',
    title,
    originalFilename: `${id}.pdf`,
    contentType: 'application/pdf',
    isPublic: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    mapping: {
      contact: { name: 'Dana', email: 'dana@example.com', phone: '', location: '', links: [] },
      summary: 'Backend engineer.',
      skills: skills.map((name) => ({ name, category: '', tags: [], weight: 1 })),
      experience: [
        {
          company: 'Acme',
          role: 'Engineer',
          start: '2020',
          end: 'Present',
          bullets: bullets.map((text) => ({ text, tags: [] })),
        },
      ],
      projects: [],
      education: [],
      certifications: [],
    },
  };
}

const backend = resume('a', 'Backend', ['Go', 'SQL'], ['Cut latency by 40% for 2M users.']);
const data = resume('b', 'Data', ['SQL', 'Spark'], ['Built pipelines.', 'Owned the warehouse.']);
const summaries: ResumeSummary[] = [backend, data].map((r) => ({
  id: r.id,
  title: r.title,
  originalFilename: r.originalFilename,
  isPublic: false,
  updatedAt: r.updatedAt,
}));

describe('ResumeCompareDialog', () => {
  it('computes comparable stats for a résumé', () => {
    expect(compareStats(backend)).toMatchObject({
      bullets: 1,
      quantified: 100,
      roles: 1,
      skills: ['Go', 'SQL'],
    });
    expect(compareStats(data).quantified).toBe(0);
  });

  it('loads both résumés and shows the stronger side and the skills split', async () => {
    const load = vi.fn(async (id: string) => (id === 'a' ? backend : data));
    render(<ResumeCompareDialog open onClose={vi.fn()} resumes={summaries} load={load} />);
    const table = await screen.findByRole('table');
    expect(load).toHaveBeenCalledWith('a');
    expect(load).toHaveBeenCalledWith('b');
    const quantified = within(table).getByText('Quantified bullets').closest('tr')!;
    expect(within(quantified).getByText('100%').hasAttribute('data-better')).toBe(true);
    expect(screen.getByText('Only in Backend').closest('div')!.textContent).toContain('Go');
    expect(screen.getByText('In both').closest('div')!.textContent).toContain('SQL');
    expect(screen.getByText('Only in Data').closest('div')!.textContent).toContain('Spark');
  });

  it('swaps sides when either picker chooses the other résumé', async () => {
    const load = vi.fn(async (id: string) => (id === 'a' ? backend : data));
    render(<ResumeCompareDialog open onClose={vi.fn()} resumes={summaries} load={load} />);
    await screen.findByRole('table');
    const first = screen.getByLabelText('First résumé') as HTMLSelectElement;
    const second = screen.getByLabelText('Second résumé') as HTMLSelectElement;
    fireEvent.change(first, { target: { value: 'b' } });
    expect([first.value, second.value]).toEqual(['b', 'a']);
    fireEvent.change(second, { target: { value: 'b' } });
    expect([first.value, second.value]).toEqual(['a', 'b']);
    await screen.findByRole('table');
  });

  it('says so when a résumé fails to load, and closes on Escape', async () => {
    const onClose = vi.fn();
    render(
      <ResumeCompareDialog
        open
        onClose={onClose}
        resumes={summaries}
        load={async (id) => (id === 'a' ? backend : null)}
      />,
    );
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('filterCommands', () => {
  const noop = () => {};
  const commands: ResumeCommand[] = [
    { id: 'pdf', group: 'Export', label: 'Download PDF', icon: (() => null) as never, run: noop },
    {
      id: 'md',
      group: 'Export',
      label: 'Download Markdown',
      icon: (() => null) as never,
      keywords: 'readme github',
      run: noop,
    },
    { id: 'coach', group: 'View', label: 'Open coach', icon: (() => null) as never, run: noop },
  ];

  it('matches every token against label, group and keywords', () => {
    expect(filterCommands(commands, '').map((c) => c.id)).toEqual(['pdf', 'md', 'coach']);
    expect(filterCommands(commands, 'export read').map((c) => c.id)).toEqual(['md']);
    expect(filterCommands(commands, 'COACH').map((c) => c.id)).toEqual(['coach']);
    expect(filterCommands(commands, 'nothing')).toEqual([]);
  });
});
