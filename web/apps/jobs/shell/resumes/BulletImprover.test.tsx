/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mockRewriteBullet = vi.fn();
vi.mock('./data/resumesApi', () => ({
  rewriteBullet: (...args: unknown[]) => mockRewriteBullet(...args),
}));

import { BulletImprover } from './BulletImprover';
import { METRIC_NUDGE_DEBOUNCE_MS, resetMetricNudgeDismissals } from './bulletMetrics';

async function flushTipDebounce() {
  await act(async () => {
    vi.advanceTimersByTime(METRIC_NUDGE_DEBOUNCE_MS);
  });
}

describe('BulletImprover', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMetricNudgeDismissals();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a quantification tip for a bullet with no metric (no AI needed)', async () => {
    render(
      <BulletImprover
        resumeId="r1"
        text="Led the migration"
        canUseAI={false}
        onAccept={() => {}}
      />,
    );
    await flushTipDebounce();
    expect(screen.getByTitle(/recruiters scan for impact/i)).toBeTruthy();
  });

  it('hides the tip for short bullets under the min length', async () => {
    render(<BulletImprover resumeId="r1" text="Led team" canUseAI={false} onAccept={() => {}} />);
    await flushTipDebounce();
    expect(screen.queryByTitle(/recruiters scan for impact/i)).toBeNull();
  });

  it('renders nothing when AI is unavailable and the bullet already has a metric', () => {
    const { container } = render(
      <BulletImprover
        resumeId="r1"
        text="Cut latency by 40%"
        canUseAI={false}
        onAccept={() => {}}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('dismisses the tip for the session', async () => {
    render(
      <BulletImprover
        resumeId="r1"
        text="Led the migration"
        canUseAI={false}
        onAccept={() => {}}
      />,
    );
    await flushTipDebounce();
    fireEvent.click(screen.getByLabelText('Dismiss tip'));
    expect(screen.queryByTitle(/recruiters scan for impact/i)).toBeNull();
  });

  it('softens tip color when quantification grade is already good', async () => {
    render(
      <BulletImprover
        resumeId="r1"
        text="Led the migration"
        canUseAI={false}
        quantStatus="good"
        onAccept={() => {}}
      />,
    );
    await flushTipDebounce();
    const tip = screen.getByTitle(/recruiters scan for impact/i);
    expect(tip.className).toContain('text-ink3');
    expect(tip.className).not.toContain('text-warn');
  });

  it('shows grade link when requested', async () => {
    render(
      <BulletImprover
        resumeId="r1"
        text="Led the migration"
        canUseAI={false}
        showGradeLink
        onAccept={() => {}}
      />,
    );
    await flushTipDebounce();
    expect(screen.getByText(/affects quantified impact score/i)).toBeTruthy();
  });

  it('rewrites, previews original vs suggestion, and applies on Accept', async () => {
    const rewritten = 'Cut p99 latency 40% by caching hot queries';
    mockRewriteBullet.mockResolvedValue({ ok: true, rewritten });
    const onAccept = vi.fn();

    render(
      <BulletImprover
        resumeId="r1"
        text="Made things faster"
        role="Engineer"
        company="Acme"
        canUseAI
        onAccept={onAccept}
      />,
    );

    fireEvent.click(screen.getByText('Improve with AI'));
    await waitFor(() =>
      expect(mockRewriteBullet).toHaveBeenCalledWith('r1', {
        text: 'Made things faster',
        role: 'Engineer',
        company: 'Acme',
      }),
    );

    expect(await screen.findByText('Suggested rewrite')).toBeTruthy();
    expect(screen.getByText(rewritten)).toBeTruthy();
    expect(screen.getByText('Made things faster')).toBeTruthy(); // original shown for comparison

    fireEvent.click(screen.getByText('Accept'));
    expect(onAccept).toHaveBeenCalledWith(rewritten);
    await waitFor(() => expect(screen.queryByText('Suggested rewrite')).toBeNull());
  });

  it('discards a suggestion without applying it', async () => {
    mockRewriteBullet.mockResolvedValue({ ok: true, rewritten: 'Better bullet' });
    const onAccept = vi.fn();

    render(<BulletImprover resumeId="r1" text="Did stuff" canUseAI onAccept={onAccept} />);
    fireEvent.click(screen.getByText('Improve with AI'));
    expect(await screen.findByText('Suggested rewrite')).toBeTruthy();

    fireEvent.click(screen.getByText('Discard'));
    await waitFor(() => expect(screen.queryByText('Suggested rewrite')).toBeNull());
    expect(onAccept).not.toHaveBeenCalled();
  });

  it('drops a rewrite once the bullet under it holds other text', async () => {
    mockRewriteBullet.mockResolvedValue({ ok: true, rewritten: 'Better bullet' });
    const onAccept = vi.fn();
    const { rerender } = render(
      <BulletImprover resumeId="r1" text="Did stuff" canUseAI onAccept={onAccept} />,
    );
    fireEvent.click(screen.getByText('Improve with AI'));
    expect(await screen.findByText('Suggested rewrite')).toBeTruthy();

    // The bullet above was removed: this row now holds the next bullet.
    rerender(<BulletImprover resumeId="r1" text="Shipped the API" canUseAI onAccept={onAccept} />);
    expect(screen.queryByText('Suggested rewrite')).toBeNull();
    expect(screen.queryByText('Accept')).toBeNull();
  });

  it('surfaces an error when the rewrite fails', async () => {
    mockRewriteBullet.mockResolvedValue({ ok: false, error: 'Add your OpenAI API key' });
    render(<BulletImprover resumeId="r1" text="Did stuff" canUseAI onAccept={() => {}} />);
    fireEvent.click(screen.getByText('Improve with AI'));
    expect(await screen.findByText('Add your OpenAI API key')).toBeTruthy();
  });
});
