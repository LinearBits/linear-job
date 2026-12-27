/** @vitest-environment happy-dom */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { AIApplyEmailReviews } from './AIApplyEmailReviews';
import type { EmailApplyReview } from './aiApplyApi';

afterEach(cleanup);

const review: EmailApplyReview = {
  id: 'review-1',
  applicationId: 'app-1',
  jobTitle: 'Platform Engineer',
  jobCompany: 'Acme',
  toAddress: 'jobs@acme.example',
  kind: 'content',
  createdAt: '2026-11-11T12:00:00Z',
};

it('requires an explicit check and note before resolving an email outcome', async () => {
  const onResolve = vi.fn().mockResolvedValue(true);
  render(
    <AIApplyEmailReviews
      reviews={[review]}
      hasMore={false}
      error=""
      moreError=""
      busy={null}
      refreshing={false}
      loadingMore={false}
      onRefresh={() => {}}
      onLoadMore={async () => true}
      onResolve={onResolve}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Review outcome' }));
  expect(screen.getByText(/Confirming it was not sent refunds the credit/)).toBeTruthy();
  const sent = screen.getByRole('button', { name: 'It was sent' }) as HTMLButtonElement;
  expect(sent.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the application outcome.' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'What did you check?' }), {
    target: { value: 'Employer portal shows no submission.' },
  });
  expect(sent.disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'It was not sent' }));
  await waitFor(() =>
    expect(onResolve).toHaveBeenCalledWith(
      'review-1',
      'confirmed_not_sent',
      'Employer portal shows no submission.',
    ),
  );
  await waitFor(() => expect(screen.queryByRole('button', { name: 'It was sent' })).toBeNull());
});

it('asks before a typed note is dropped for another email', async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  try {
    render(
      <AIApplyEmailReviews
        reviews={[review, { ...review, id: 'review-2', jobTitle: 'Data Engineer' }]}
        hasMore={false}
        error=""
        moreError=""
        busy={null}
        refreshing={false}
        loadingMore={false}
        onRefresh={() => {}}
        onLoadMore={async () => true}
        onResolve={async () => true}
      />,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Review outcome' })[0]!);
    const note = () =>
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'What did you check?' });
    fireEvent.change(note(), { target: { value: 'Asked the recruiter.' } });
    expect(hasUnsavedEdits()).toBe(true);
    const other = () => fireEvent.click(screen.getByRole('button', { name: 'Review outcome' }));
    other();
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(note().value).toBe('Asked the recruiter.');
    confirm.mockReturnValue(true);
    other();
    await waitFor(() => expect(note().value).toBe(''));
    expect(hasUnsavedEdits()).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps the current email review open while its outcome is being recorded', async () => {
  let complete: (success: boolean) => void = () => {};
  const onResolve = vi.fn(() => new Promise<boolean>((resolve) => (complete = resolve)));
  const reviews = [review, { ...review, id: 'review-2', jobTitle: 'Design Engineer' }];
  const props = {
    reviews,
    hasMore: false,
    error: '',
    moreError: '',
    refreshing: false,
    loadingMore: false,
    onRefresh: () => {},
    onLoadMore: async () => true,
    onResolve,
  };
  const { rerender } = render(<AIApplyEmailReviews {...props} busy={null} />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Review outcome' })[0]!);
  fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the application outcome.' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'What did you check?' }), {
    target: { value: 'I checked the employer portal.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'It was not sent' }));
  rerender(<AIApplyEmailReviews {...props} busy="email-review:review-1" />);
  const otherReview = screen.getByRole('button', { name: 'Review outcome' }) as HTMLButtonElement;
  expect(otherReview.disabled).toBe(true);
  fireEvent.click(otherReview);
  expect(screen.getByRole('button', { name: 'Close review' })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'What did you check?' })).toHaveProperty(
    'value',
    'I checked the employer portal.',
  );
  complete(true);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Close review' })).toBeNull());
  expect(onResolve).toHaveBeenCalledTimes(1);
});

it('keeps a long review list compact while allowing every item to be reached', () => {
  render(
    <AIApplyEmailReviews
      reviews={Array.from({ length: 12 }, (_, index) => ({
        ...review,
        id: `review-${index}`,
        jobTitle: `Role ${index}`,
      }))}
      hasMore={false}
      error=""
      moreError=""
      busy={null}
      refreshing={false}
      loadingMore={false}
      onRefresh={() => {}}
      onLoadMore={async () => true}
      onResolve={async () => true}
    />,
  );
  expect(screen.queryByText('Role 11 · Acme')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show 2 more emails' }));
  expect(screen.getByText('Role 11 · Acme')).toBeTruthy();
});

it('loads older email reviews after the visible page', async () => {
  function Reviews() {
    const [items, setItems] = useState(
      Array.from({ length: 10 }, (_, index) => ({
        ...review,
        id: `review-${index}`,
        jobTitle: `Role ${index}`,
      })),
    );
    return (
      <AIApplyEmailReviews
        reviews={items}
        hasMore={items.length === 10}
        error=""
        moreError=""
        busy={null}
        refreshing={false}
        loadingMore={false}
        onRefresh={() => {}}
        onLoadMore={async () => {
          setItems((previous) => [
            ...previous,
            { ...review, id: 'review-10', jobTitle: 'Older role' },
          ]);
          return true;
        }}
        onResolve={async () => true}
      />
    );
  }
  render(<Reviews />);
  fireEvent.click(screen.getByRole('button', { name: 'Load older emails' }));
  expect(await screen.findByText('Older role · Acme')).toBeTruthy();
});

it('opens the email picked in the queue, even past the first ten', async () => {
  const reviews = Array.from({ length: 12 }, (_, index) => ({
    ...review,
    id: `review-${index}`,
    jobTitle: `Role ${index}`,
  }));
  const list = (selectedId: string | null) => (
    <AIApplyEmailReviews
      reviews={reviews}
      selectedId={selectedId}
      hasMore={false}
      error=""
      moreError=""
      busy={null}
      refreshing={false}
      loadingMore={false}
      onRefresh={() => {}}
      onLoadMore={async () => true}
      onResolve={async () => true}
    />
  );
  const view = render(list(null));
  expect(screen.queryByText(/^Role 11/)).toBeNull();
  view.rerender(list('review-11'));
  const picked = (await screen.findByText(/^Role 11/)).closest('li')!;
  expect(
    within(picked).getByRole('checkbox', { name: 'I checked the application outcome.' }),
  ).toBeTruthy();
});
