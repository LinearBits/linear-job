/** @vitest-environment happy-dom */
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import { InteractiveResumePreview } from './InteractiveResumePreview';

function mapping(): ResumeMapping {
  return {
    contact: { name: 'A', email: '', phone: '', location: '', links: [] },
    summary: '',
    skills: [
      { name: 'React', category: 'Frontend', tags: [], weight: 3 },
      { name: 'Docker', category: 'Infra', tags: [], weight: 2 },
    ],
    experience: [
      { company: 'Acme', role: 'Backend Engineer', start: '2020', end: '', bullets: [] },
    ],
    projects: [],
    education: [],
    certifications: [],
  };
}

let runtime = createTestRuntime();

function renderPreview() {
  return render(
    <RuntimeProvider runtime={runtime}>
      <MemoryRouter>
        <InteractiveResumePreview mapping={mapping()} />
      </MemoryRouter>
    </RuntimeProvider>,
  );
}

beforeEach(() => {
  runtime = createTestRuntime();
});

describe('InteractiveResumePreview', () => {
  it('opens a skill popover on click-pin and shows résumé evidence and job search CTA', async () => {
    const { container } = renderPreview();

    const span = container.querySelector('[data-entity-key="React"]') as HTMLElement;
    fireEvent.click(span);

    const dialog = await screen.findByRole('dialog', { name: 'About React' });
    expect(dialog).toBeTruthy();
    expect(span.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Frontend')).toBeTruthy();

    const cta = screen.getByRole('link', { name: /Browse React jobs/ });
    expect(cta.getAttribute('href')).toBe('/jobs/search?skills=react');
  });

  it('opens a title popover with role header and search link', async () => {
    const { container } = renderPreview();
    fireEvent.click(container.querySelector('[data-entity="title"]') as HTMLElement);

    await screen.findByRole('dialog', { name: 'About the role Backend Engineer' });
    expect(screen.getByText('Tech role')).toBeTruthy();
  });

  it('keeps only one popover open at a time', async () => {
    const { container } = renderPreview();
    fireEvent.click(container.querySelector('[data-entity-key="React"]') as HTMLElement);
    await screen.findByRole('dialog', { name: 'About React' });

    fireEvent.click(container.querySelector('[data-entity-key="Docker"]') as HTMLElement);
    await screen.findByRole('dialog', { name: 'About Docker' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByRole('dialog', { name: 'About React' })).toBeNull();
  });

  it('opens on hover only after the intent delay', async () => {
    vi.useFakeTimers();
    try {
      const { container } = renderPreview();
      const span = container.querySelector('[data-entity-key="React"]') as HTMLElement;
      fireEvent.pointerOver(span);
      expect(screen.queryByRole('dialog')).toBeNull();
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(screen.getByRole('dialog', { name: 'About React' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
