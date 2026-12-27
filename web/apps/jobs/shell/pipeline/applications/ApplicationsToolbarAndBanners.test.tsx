// @vitest-environment happy-dom
import type { ComponentProps } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { ApplicationsToolbarAndBanners } from './ApplicationsToolbarAndBanners';

it('wraps the bulk actions on phones instead of widening the page', () => {
  const app = { id: 'a', status: 'saved', notes: '' } as Application;
  render(
    <ApplicationsToolbarAndBanners
      {...({
        empty: true,
        signedIn: true,
        canWrite: true,
        applications: [],
        followUps: [],
        visible: [app],
        selectedVisible: [app],
        search: { text: '', active: false },
        searchParams: new URLSearchParams(),
      } as unknown as ComponentProps<typeof ApplicationsToolbarAndBanners>)}
    />,
  );
  const actions = screen.getByRole('button', { name: 'Export CSV' }).parentElement!;
  expect(actions.contains(screen.getByRole('button', { name: 'Clear' }))).toBe(true);
  expect(actions.className.split(' ')).toEqual(expect.arrayContaining(['flex-wrap', 'min-w-0']));
});
