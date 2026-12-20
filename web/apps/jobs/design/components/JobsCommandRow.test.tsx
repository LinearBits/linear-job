// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { JobsCommandRow } from './JobsCommandRow';

afterEach(cleanup);

describe('JobsCommandRow', () => {
  it('is a flat row: no scene, whatever the route', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/pipeline/inbox']}>
        <JobsCommandRow title="Inbox" hue="amber" />
      </MemoryRouter>,
    );
    expect(container.querySelector('header')?.hasAttribute('data-art')).toBe(false);
    expect(container.querySelector('.jobs-cmd__art')).toBeNull();
  });

  it('keeps the page purpose line on phones, clamped to two lines', () => {
    render(
      <MemoryRouter>
        <JobsCommandRow title="Inbox" subtitle="Everything waiting on you" />
      </MemoryRouter>,
    );
    const subtitle = screen.getByText('Everything waiting on you');
    expect(subtitle.className).toContain('line-clamp-2');
    expect(subtitle.className).not.toMatch(/\bhidden\b/);
  });
});
