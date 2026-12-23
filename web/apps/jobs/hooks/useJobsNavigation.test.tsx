/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useJobsNavigation } from './useJobsNavigation';
import { useScrollToHashCard } from '@jobs/shell/apply/ApplyCard';

function Where() {
  const { pathname, hash } = useLocation();
  return <output aria-label="where">{pathname + hash}</output>;
}

function Opener() {
  const { openSettings } = useJobsNavigation();
  return (
    <button tabIndex={0} type="button" onClick={openSettings}>
      Open AI provider settings
    </button>
  );
}

function Settings({ ready }: { ready: boolean }) {
  useScrollToHashCard(ready);
  return <section id="ai-keys">AI keys</section>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Jobs navigation', () => {
  it('opens the AI keys card in Jobs settings without leaving the app', () => {
    render(
      <MemoryRouter initialEntries={['/jobs/resumes']}>
        <Opener />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open AI provider settings' }));
    expect(screen.getByLabelText('where').textContent).toBe('/jobs/settings#ai-keys');
  });

  it('scrolls to the card the address names once the page is ready', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = render(
      <MemoryRouter initialEntries={['/jobs/settings#ai-keys']}>
        <Settings ready={false} />
      </MemoryRouter>,
    );
    expect(scroll).not.toHaveBeenCalled();
    rerender(
      <MemoryRouter initialEntries={['/jobs/settings#ai-keys']}>
        <Settings ready />
      </MemoryRouter>,
    );
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});
