/** @vitest-environment happy-dom */
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import type { SkillIntel } from './intelApi';

const mockBatch = vi.hoisted(() => vi.fn());
const mockGetSkill = vi.hoisted(() => vi.fn());
const mockGetTitle = vi.hoisted(() => vi.fn());

vi.mock('./intelApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('./intelApi')>();
  return {
    ...original,
    batchResumeIntel: mockBatch,
    getSkillIntel: mockGetSkill,
    getTitleIntel: mockGetTitle,
  };
});

import { InteractiveResumePreview } from './InteractiveResumePreview';
import { resetIntelCache } from './intelCache';

function skillIntel(): SkillIntel {
  return {
    skill: 'react',
    inLexicon: true,
    activeJobs: 128,
    newJobs30d: 9,
    companyCount: 40,
    topCompanies: [{ id: 'c1', name: 'Acme', slug: 'acme', jobCount: 6 }],
    coSkills: [{ skill: 'typescript', count: 90 }],
    comp: null,
    sampleJobs: [],
  };
}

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
  resetIntelCache(runtime);
  mockBatch.mockResolvedValue(null);
  mockGetSkill.mockResolvedValue(null);
  mockGetTitle.mockResolvedValue(null);
});

describe('InteractiveResumePreview', () => {
  it('opens a skill popover on click-pin and shows live intel', async () => {
    mockBatch.mockResolvedValue({
      generatedAt: '',
      country: '',
      currency: 'USD',
      skills: { React: skillIntel() },
      titles: {},
    });
    const { container } = renderPreview();

    const span = container.querySelector('[data-entity-key="React"]') as HTMLElement;
    fireEvent.click(span);

    const dialog = await screen.findByRole('dialog', { name: 'About React' });
    expect(dialog).toBeTruthy();
    await waitFor(() => expect(screen.getByText('Open roles')).toBeTruthy());
    expect(screen.getByText('128')).toBeTruthy();
    expect(span.getAttribute('aria-expanded')).toBe('true');

    const cta = screen.getByRole('link', { name: /Browse React jobs/ });
    expect(cta.getAttribute('href')).toBe('/jobs/search?skills=react');
  });

  it('degrades to what the résumé says when intel is unavailable', async () => {
    const { container } = renderPreview();
    fireEvent.click(container.querySelector('[data-entity-key="React"]') as HTMLElement);

    await screen.findByRole('dialog', { name: 'About React' });
    await waitFor(() =>
      expect(screen.getByText(/Live job-board demand data is disabled/)).toBeTruthy(),
    );
    // The résumé's own category still renders; no encyclopedia text while it is off.
    expect(screen.getByText('Frontend')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Open in encyclopedia/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Browse React jobs/ })).toBeTruthy();
  });

  it('labels a title by the server’s role classification, generic until it answers', async () => {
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
