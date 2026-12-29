/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/api/contentApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/platform/api/contentApi')>()),
  pullTechSkills: vi.fn().mockResolvedValue({ ok: false, status: 503, error: 'off' }),
}));

import { ResumeMatchesPanel } from './ResumeMatchesPanel';
import * as jobsApi from '@jobs/shell/jobs/data/jobsApi';
import { emptyResumeMapping } from '@jobs/store/guestPersistence';
import type { ResumeMapping } from '../data/resumesApi';
import type { StudioTailorState } from '../studio/useStudioTailor';
import { useTargetJob } from '../studio/useTargetJob';
const mapping: ResumeMapping = {
  ...emptyResumeMapping(),
  skills: [
    { name: 'Go', weight: 4, tags: [], category: '' },
    { name: 'React', weight: 5, tags: [], category: '' },
  ],
  experience: [
    {
      role: 'Engineer',
      company: 'Example',
      start: '',
      end: '',
      bullets: [{ text: 'Built React dashboards.', tags: [] }],
    },
  ],
  projects: [],
};

function Panel({ guest = false }: { guest?: boolean }) {
  const target = useTargetJob('r1', mapping);
  return (
    <ResumeMatchesPanel
      resumeId="r1"
      skills={mapping.skills}
      isAnonymous={guest}
      target={target}
      mapping={mapping}
      tailor={{ variants: [], openVariant: vi.fn() } as unknown as StudioTailorState}
      onOpenTailored={vi.fn()}
    />
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('ResumeMatchesPanel', () => {
  it('keeps on-device drafts private', () => {
    render(
      <MemoryRouter>
        <Panel guest />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('link', { name: 'Browse jobs with these skills' }).getAttribute('href'),
    ).toContain('skills=react%2Cgo');
  });

  it('loads the saved description without requiring a posting ID and explains each skill', async () => {
    vi.spyOn(jobsApi, 'getApplication').mockResolvedValue({
      id: 'app-1',
      jobTitle: 'Engineer',
      jobCompany: 'Acme',
      jobId: '',
      capturedDescription: 'Required: React. Preferred: Kubernetes.',
    } as jobsApi.Application);
    render(
      <MemoryRouter initialEntries={['/jobs/resumes?panel=matches&application=app-1']}>
        <Panel />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Engineer · Acme')).toBeTruthy();
    expect(await screen.findByText('React · Required')).toBeTruthy();
    expect(screen.getByText('Built React dashboards.')).toBeTruthy();
    expect(screen.getByText('Kubernetes · Preferred')).toBeTruthy();
    expect(screen.getByText('Missing from your résumé')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit job description' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Job description' }), {
      target: { value: 'Required: Go.' },
    });
    expect(await screen.findByText('Go · Required')).toBeTruthy();
    expect(screen.queryByText('Kubernetes · Preferred')).toBeNull();
  });
});
