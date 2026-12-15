/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RejectionPattern } from './learningApi';

const api = vi.hoisted(() => ({
  listRejectionPatterns: vi.fn(),
  addRejectionPattern: vi.fn(),
  removeRejectionPattern: vi.fn(),
}));

vi.mock('./learningApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./learningApi')>()),
  ...api,
}));

import { RejectionPatternsCard } from './RejectionPatternsCard';

function pattern(over: Partial<RejectionPattern>): RejectionPattern {
  return {
    kind: 'title',
    key: 'data engineer',
    label: 'Data Engineer',
    source: 'learned',
    muted: false,
    rejected: 2,
    updatedAt: '2026-11-15T00:00:00Z',
    ...over,
  };
}

describe('RejectionPatternsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listRejectionPatterns.mockResolvedValue([
      pattern({}),
      pattern({ kind: 'skill', key: 'snowflake', label: 'Snowflake', rejected: 1 }),
      pattern({ kind: 'skill', key: 'cobol', label: 'COBOL', source: 'manual', rejected: 0 }),
    ]);
    api.addRejectionPattern.mockResolvedValue(pattern({ source: 'manual' }));
    api.removeRejectionPattern.mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it('lists learned and manual patterns by kind', async () => {
    render(<RejectionPatternsCard />);
    expect(await screen.findByText('Data Engineer')).toBeTruthy();
    expect(screen.getByText('2 declined')).toBeTruthy();
    expect(screen.getByText('Snowflake')).toBeTruthy();
    expect(screen.getByText('Added by you')).toBeTruthy();
  });

  it('adds a title and removes a pattern', async () => {
    render(<RejectionPatternsCard />);
    await screen.findByText('Data Engineer');
    fireEvent.change(screen.getByLabelText('Add a title, such as Data Engineer'), {
      target: { value: 'Sales Engineer' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    await waitFor(() =>
      expect(api.addRejectionPattern).toHaveBeenCalledWith('title', 'Sales Engineer'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove Snowflake' }));
    await waitFor(() =>
      expect(api.removeRejectionPattern).toHaveBeenCalledWith('skill', 'snowflake'),
    );
    expect(api.listRejectionPatterns).toHaveBeenCalledTimes(3);
  });

  it('shows what went wrong when adding fails', async () => {
    api.addRejectionPattern.mockRejectedValue(
      new Error('enter a job title, such as Data Engineer'),
    );
    render(<RejectionPatternsCard />);
    await screen.findByText('Data Engineer');
    fireEvent.change(screen.getByLabelText('Add a title, such as Data Engineer'), {
      target: { value: 'Senior' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]!);
    expect((await screen.findByRole('alert')).textContent).toBe(
      'enter a job title, such as Data Engineer',
    );
  });
});
