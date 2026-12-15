// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SideSheet } from './SideSheet';

afterEach(cleanup);

it('associates the company and location with a job sheet that has a logo', () => {
  render(
    <SideSheet
      title="Staff Engineer"
      subtitle="Acme · Remote"
      leading={<span aria-hidden>A</span>}
      onClose={vi.fn()}
    >
      Role details
    </SideSheet>,
  );
  const sheet = screen.getByRole('dialog', { name: 'Staff Engineer' });
  expect(document.getElementById(sheet.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Acme · Remote',
  );
});
