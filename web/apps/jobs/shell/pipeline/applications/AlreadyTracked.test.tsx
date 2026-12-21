// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { AlreadyTracked } from './AlreadyTracked';

afterEach(cleanup);

it('closes the dialog it sits in when the saved job is opened', () => {
  const onOpen = vi.fn();
  const application = {
    id: 'app-1',
    status: 'applied',
    sourceUrl: 'https://www.indeed.com/viewjob?jk=1',
  } as Application;
  render(
    <MemoryRouter>
      <AlreadyTracked
        tracked={{ application, canAddSeparately: false }}
        onOpen={onOpen}
        onAddSeparately={vi.fn()}
      />
    </MemoryRouter>,
  );
  const open = screen.getByRole('link', { name: 'Open it' });
  expect(open.getAttribute('href')).toBe('/jobs/pipeline?app=app-1');
  fireEvent.click(open);
  expect(onOpen).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: /different opening/ })).toBeNull();
});
