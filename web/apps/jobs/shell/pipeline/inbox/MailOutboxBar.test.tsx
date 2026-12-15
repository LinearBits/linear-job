/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MailOutboxBar } from './MailOutboxBar';
import { outboxSnapshot, queueMailSend, resetOutboxForTests } from './mailOutbox';

describe('MailOutboxBar', () => {
  afterEach(() => {
    cleanup();
    act(() => resetOutboxForTests());
    vi.useRealTimers();
  });

  it('speaks each send once, not every countdown tick', () => {
    vi.useFakeTimers();
    render(<MailOutboxBar />);
    act(() => {
      queueMailSend({ label: 'Reply to Priya Shah', run: async () => null, delayMs: 5_000 });
    });
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(
      'Reply to Priya Shah: sending in 5 seconds. Undo is available.',
    );
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByRole('status').textContent).toBe(status.textContent);
  });

  it('names the mail each control acts on', () => {
    const onUndo = vi.fn();
    render(<MailOutboxBar />);
    act(() => {
      queueMailSend({
        label: 'To dana@umbrella.test',
        run: async () => null,
        delayMs: 60_000,
        onUndo,
      });
      queueMailSend({ label: 'Reply to Priya Shah', run: async () => null, delayMs: 60_000 });
    });
    expect(screen.getByRole('region', { name: 'Outgoing mail' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo send: To dana@umbrella.test' }));
    expect(onUndo).toHaveBeenCalled();
    expect(outboxSnapshot().map((item) => item.label)).toEqual(['Reply to Priya Shah']);
    expect(screen.getByRole('button', { name: 'Send now: Reply to Priya Shah' })).toBeTruthy();
  });

  it('turns a refused send back into its draft instead of dropping it', async () => {
    const onUndo = vi.fn();
    render(<MailOutboxBar />);
    act(() => {
      queueMailSend({
        label: 'Reply to Priya Shah',
        run: async () => {
          throw new Error('Mailbox full');
        },
        delayMs: 0,
        onUndo,
      });
    });
    const edit = await screen.findByRole('button', { name: 'Edit: Reply to Priya Shah' });
    expect(screen.getByRole('button', { name: 'Retry send: Reply to Priya Shah' })).toBeTruthy();
    fireEvent.click(edit);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(outboxSnapshot()).toEqual([]);
  });

  it('stops the countdown ticker once nothing is counting down', async () => {
    vi.useFakeTimers();
    render(<MailOutboxBar />);
    act(() => {
      queueMailSend({
        label: 'Reply to Priya Shah',
        run: async () => {
          throw new Error('Mailbox full');
        },
        delayMs: 1_000,
      });
    });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByRole('button', { name: 'Retry send: Reply to Priya Shah' })).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts a new send down from now after the ticker sat idle', async () => {
    vi.useFakeTimers();
    render(<MailOutboxBar />);
    act(() => {
      queueMailSend({
        label: 'Reply to Priya Shah',
        run: async () => {
          throw new Error('Mailbox full');
        },
        delayMs: 0,
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    vi.setSystemTime(Date.now() + 300_000);
    act(() => {
      queueMailSend({ label: 'To dana@umbrella.test', run: async () => null, delayMs: 5_000 });
    });
    expect(screen.getByText('Sending in 5s')).toBeTruthy();
  });
});
