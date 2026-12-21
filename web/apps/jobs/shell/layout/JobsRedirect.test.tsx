// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { JobsRedirect } from './JobsRedirect';

function LocationEcho() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="loc">{`${pathname}${search}${hash}`}</output>;
}

afterEach(cleanup);

describe('JobsRedirect', () => {
  it('splits query strings out of `to` and merges incoming query and hash', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/resume-parser?resume=r-1#details']}>
        <Routes>
          <Route
            path="/jobs/resume-parser"
            element={<JobsRedirect to={JOBS_PATHS.resumeParser} />}
          />
          <Route path="/jobs/resumes" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('loc').textContent).toBe(
      '/jobs/resumes?view=parser&resume=r-1#details',
    );
  });

  it('redirects resume-parser templates cleanly without crashing React Router', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/resume-parser/templates']}>
        <Routes>
          <Route
            path="/jobs/resume-parser/templates"
            element={<JobsRedirect to={JOBS_PATHS.resumeParserTemplates} />}
          />
          <Route path="/jobs/resumes" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('loc').textContent).toBe('/jobs/resumes?view=templates');
  });

  it('preserves hash from target when the incoming URL has none', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/old']}>
        <Routes>
          <Route path="/jobs/old" element={<JobsRedirect to="/jobs/new?tab=1#top" />} />
          <Route path="/jobs/new" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('loc').textContent).toBe('/jobs/new?tab=1#top');
  });
});
