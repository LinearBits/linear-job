/**
 * @vitest-environment happy-dom
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobsModuleGate } from './JobsModuleGate';

const flags = vi.hoisted(() => ({ off: new Set<string>() }));
vi.mock('@/platform/config/useSiteConfigFeatures', () => ({
  useFeatureFlag: (key: string) => !flags.off.has(key),
}));

function Where() {
  const { pathname, search, hash } = useLocation();
  return <output aria-label="where">{pathname + search + hash}</output>;
}

function renderGate(path = '/jobs/apply/ai') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/jobs/apply/ai"
          element={
            <JobsModuleGate flag="jobs_ai_apply">
              <p>AI Apply page</p>
            </JobsModuleGate>
          }
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('JobsModuleGate', () => {
  beforeEach(() => flags.off.clear());

  it('renders the module while its flag is on', () => {
    renderGate();
    expect(screen.getByText('AI Apply page')).toBeTruthy();
  });

  it('says the module is switched off and points back to Jobs while its flag is off', () => {
    flags.off.add('jobs_ai_apply');
    renderGate();
    expect(screen.queryByText('AI Apply page')).toBeNull();
    expect(
      screen.getByRole('heading', { level: 1, name: 'AI Apply is switched off for now' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to Jobs Home' }).getAttribute('href')).toBe(
      '/jobs',
    );
  });

  it('sends a Companion pairing link to Settings while AI Apply is off', () => {
    flags.off.add('jobs_ai_apply');
    renderGate('/jobs/apply/ai?view=setup&companion=pair#extension');
    expect(screen.getByLabelText('where').textContent).toBe(
      '/jobs/settings?view=setup&companion=pair#extension',
    );
  });

  it('keeps the switched-off page for a pairing link when the Companion is off too', () => {
    flags.off.add('jobs_ai_apply');
    flags.off.add('jobs_extension');
    renderGate('/jobs/apply/ai?view=setup#extension');
    expect(
      screen.getByRole('heading', { level: 1, name: 'AI Apply is switched off for now' }),
    ).toBeTruthy();
  });
});
