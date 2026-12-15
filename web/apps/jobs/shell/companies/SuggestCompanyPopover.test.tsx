/** @vitest-environment happy-dom */
import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { listCompanySuggestions } from '@jobs/shell/jobs/data/featuresApi';
import { SuggestCompanySheet } from './SuggestCompanyPopover';

vi.mock('@jobs/shell/jobs/data/featuresApi', () => ({
  listCompanySuggestions: vi.fn(),
  createCompanySuggestion: vi.fn(),
}));
vi.mock('@jobs/shell/pipeline/SideSheet', () => ({
  SideSheet: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
afterEach(cleanup);

it('shows the current review decision when reopened', async () => {
  const pending = {
    id: 's',
    companyName: 'Example Company',
    careersUrl: 'https://example.com/careers',
    detectedProvider: 'greenhouse',
    detectedToken: 'example',
    notes: '',
    status: 'pending' as const,
    createdAt: '2026-11-20T13:00:00Z',
  };
  vi.mocked(listCompanySuggestions)
    .mockResolvedValueOnce([pending])
    .mockResolvedValueOnce([{ ...pending, status: 'approved', promotedCompanyId: 'board' }]);
  const props = { onClose: vi.fn(), onPromoted: vi.fn() };
  const { rerender } = render(<SuggestCompanySheet open {...props} />);
  expect(await screen.findByText('greenhouse · pending')).toBeTruthy();
  rerender(<SuggestCompanySheet open={false} {...props} />);
  rerender(<SuggestCompanySheet open {...props} />);
  expect(await screen.findByText('greenhouse · approved')).toBeTruthy();
  expect(listCompanySuggestions).toHaveBeenCalledTimes(2);
});
