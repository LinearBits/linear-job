/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ResumeAIDiffModal } from './ResumeAIDiffModal';
import type { ResumeDiffChange, ResumeMapping } from '../data/resumesApi';

const original: ResumeMapping = {
  contact: { name: 'Jane Doe', email: 'jane@example.com', phone: '', location: '', links: [] },
  summary: 'Original summary',
  skills: [{ name: 'Go', category: 'Backend', tags: [], weight: 1 }],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
};

const updated: ResumeMapping = {
  contact: { name: 'Jane Doe', email: 'jane@example.com', phone: '', location: '', links: [] },
  summary: 'Polished summary [cut X% latency]',
  skills: [
    { name: 'Go', category: 'Backend', tags: [], weight: 1 },
    { name: 'Distributed Systems', category: 'Backend', tags: [], weight: 1 },
  ],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
};

const changes: ResumeDiffChange[] = [
  {
    id: 'diff-summary',
    path: 'summary',
    section: 'summary',
    title: 'Professional Summary',
    before: 'Original summary',
    after: 'Polished summary [cut X% latency]',
    reason: 'Elevated executive impact',
    placeholder: true,
  },
  {
    id: 'diff-skills',
    path: 'skills',
    section: 'skills',
    title: 'Core Skills',
    before: 'Go',
    after: 'Go, Distributed Systems',
    reason: 'Added relevant keywords',
    placeholder: false,
  },
];

describe('ResumeAIDiffModal', () => {
  it('renders changes and applies selected changes', () => {
    const onApply = vi.fn();
    const onClose = vi.fn();

    render(
      <ResumeAIDiffModal
        open
        title="AI Résumé Polish"
        original={original}
        updated={updated}
        changes={changes}
        hasPlaceholders={true}
        onClose={onClose}
        onApply={onApply}
      />,
    );

    expect(screen.getByText('AI Résumé Polish')).toBeTruthy();
    expect(screen.getByText('Bracketed placeholders detected')).toBeTruthy();
    expect(screen.getByText('Professional Summary')).toBeTruthy();
    expect(screen.getByText('Core Skills')).toBeTruthy();
    expect(screen.getByText('Original summary')).toBeTruthy();

    // Both changes checked by default -> Apply 2 changes
    const applyBtn = screen.getByRole('button', { name: /Apply 2 changes/i });
    expect(applyBtn).toBeTruthy();
    fireEvent.click(applyBtn);

    expect(onApply).toHaveBeenCalledTimes(1);
    const appliedMapping = onApply.mock.calls[0]![0] as ResumeMapping;
    expect(appliedMapping.summary).toBe('Polished summary [cut X% latency]');
  });

  it('allows deselecting all and selectively applying', () => {
    const onApply = vi.fn();
    const onClose = vi.fn();

    render(
      <ResumeAIDiffModal
        open
        title="AI Résumé Polish"
        original={original}
        updated={updated}
        changes={changes}
        hasPlaceholders={true}
        onClose={onClose}
        onApply={onApply}
      />,
    );

    // Deselect all
    fireEvent.click(screen.getByRole('button', { name: /Deselect all/i }));
    const applyBtn = screen.getByRole('button', { name: /Apply 0 changes/i }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    // Check only skills
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    fireEvent.click(checkboxes[1]!); // skills checkbox

    const applyOneBtn = screen.getByRole('button', { name: /Apply 1 change/i });
    fireEvent.click(applyOneBtn);

    expect(onApply).toHaveBeenCalledTimes(1);
    const appliedMapping = onApply.mock.calls[0]![0] as ResumeMapping;
    // Summary was unchecked -> remains original
    expect(appliedMapping.summary).toBe('Original summary');
    // Skills was checked -> updated
    expect(appliedMapping.skills).toEqual(updated.skills);
  });

  it('displays Vector RAG token savings and merges AI design recommendations when accepted', () => {
    const onApply = vi.fn();
    render(
      <ResumeAIDiffModal
        open
        title="AI Redesign (Content + Design)"
        original={original}
        updated={updated}
        changes={changes}
        hasPlaceholders={false}
        tokenSavings={{
          totalResumeTokens: 2000,
          sentChunkTokens: 680,
          savedTokens: 1320,
          savedPercent: 66,
          totalChunks: 10,
          selectedChunks: 4,
          vectorMode: 'vector_rag',
        }}
        provider="anthropic"
        model="claude-sonnet-4-20250514"
        design={{
          templateId: 'faang',
          accentColor: '#0f172a',
          fontFamily: 'mono',
          skillLayout: 'chips',
          sectionOrder: ['experience', 'skills', 'projects', 'education'],
          rationale: 'High-density engineering layout with monospace numerals.',
        }}
        onClose={vi.fn()}
        onApply={onApply}
      />,
    );

    expect(screen.getByText(/Saved 66% tokens/i)).toBeTruthy();
    expect(screen.getByText(/anthropic · claude-sonnet-4-20250514/i)).toBeTruthy();
    expect(screen.getByText('Visual & Layout Redesign Recommendation')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Apply 3 changes/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
    const merged = onApply.mock.calls[0]![0] as ResumeMapping;
    expect(merged.templateId).toBe('faang');
    expect(merged.presentation?.skillLayout).toBe('chips');
    expect(merged.presentation?.fontFamily).toBe('mono');
    expect(merged.presentation?.sectionOrder).toEqual([
      'experience',
      'skills',
      'projects',
      'education',
    ]);
  });

  it('applies only the design to a copy, leaving the editor’s résumé untouched', () => {
    const onApply = vi.fn();
    const base: ResumeMapping = { ...original, summary: 'Edited while the AI worked' };
    render(
      <ResumeAIDiffModal
        open
        title="AI Redesign"
        original={original}
        base={base}
        updated={updated}
        changes={changes}
        hasPlaceholders={false}
        design={{ templateId: 'faang', fontFamily: 'mono', rationale: 'Denser.' }}
        onClose={vi.fn()}
        onApply={onApply}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Deselect all/i }));
    fireEvent.click(screen.getByRole('button', { name: /Apply 1 change/i }));

    const merged = onApply.mock.calls[0]![0] as ResumeMapping;
    expect(merged).not.toBe(base);
    expect(merged.templateId).toBe('faang');
    expect(merged.summary).toBe('Edited while the AI worked');
    expect(base.templateId).toBeUndefined();
    expect(base.presentation).toBeUndefined();
  });
});
