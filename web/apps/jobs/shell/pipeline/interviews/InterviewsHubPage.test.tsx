/** @vitest-environment happy-dom */
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigationType } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@jobs/shell/pipeline/scheduler/SchedulerPage', () => ({
  SchedulerPage: () => <p>scheduler view</p>,
}));
vi.mock('./InterviewRequestsPage', () => ({
  InterviewRequestsPage: () => <p>requests view</p>,
}));

import { InterviewsHubPage } from './InterviewsHubPage';

function NavType() {
  return <p data-testid="nav">{useNavigationType()}</p>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/jobs/pipeline/interviews" element={<InterviewsHubPage />} />
        <Route path="/jobs/pipeline/scheduler" element={<InterviewsHubPage />} />
      </Routes>
      <NavType />
    </MemoryRouter>,
  );
}

describe('InterviewsHubPage', () => {
  it('opens the view its route names and switches routes from the tabs', () => {
    renderAt('/jobs/pipeline/scheduler');
    const scheduler = screen.getByRole('tab', { name: 'Scheduler' });
    expect(scheduler.getAttribute('aria-selected')).toBe('true');
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(scheduler.id);
    expect(panel.textContent).toBe('scheduler view');

    fireEvent.click(screen.getByRole('tab', { name: 'Requests & prep' }));
    expect(screen.getByRole('tab', { name: 'Requests & prep' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('tabpanel').textContent).toBe('requests view');
  });

  it('stays put when the open view is picked again', () => {
    renderAt('/jobs/pipeline/interviews');
    fireEvent.click(screen.getByRole('tab', { name: 'Requests & prep' }));
    expect(screen.getByTestId('nav').textContent).toBe('POP');
    fireEvent.click(screen.getByRole('tab', { name: 'Scheduler' }));
    expect(screen.getByTestId('nav').textContent).toBe('PUSH');
  });
});
