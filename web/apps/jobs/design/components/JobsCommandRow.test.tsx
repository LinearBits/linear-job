// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { JobsCommandRow } from './JobsCommandRow';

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
});
