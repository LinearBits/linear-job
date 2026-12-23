/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RuntimeProvider } from '@/lib/runtime/RuntimeContext';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import { MailOutboxBar } from './MailOutboxBar';
import { outboxSnapshot, queueMailSend, resetOutboxForTests } from './mailOutbox';

describe('MailOutboxBar', () => {
  let runtime = createTestRuntime();
  const renderBar = () =>
    render(
      <RuntimeProvider runtime={runtime}>
        <MailOutboxBar />
      </RuntimeProvider>,
    );
  afterEach(() => {
    cleanup();
    act(() => resetOutboxForTests(runtime));
    runtime = createTestRuntime();
    vi.useRealTimers();
  });

  it('speaks each send once, not every countdown tick', () => {
    vi.useFakeTimers();
    renderBar();
    act(() => {
      queueMailSend(
        { label: 'Reply to Priya Shah', run: async () => null, delayMs: 5_000 },
        runtime,
      );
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
    renderBar();
    act(() => {
      queueMailSend(
        {
          label: 'To dana@umbrella.test',
          run: async () => null,
          delayMs: 60_000,
          onUndo,
        },
        runtime,
      );
      queueMailSend(
        { label: 'Reply to Priya Shah', run: async () => null, delayMs: 60_000 },
        runtime,
      );
    });
    expect(screen.getByRole('region', { name: 'Outgoing mail' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo send: To dana@umbrella.test' }));
    expect(onUndo).toHaveBeenCalled();
    expect(outboxSnapshot(runtime).map((item) => item.label)).toEqual(['Reply to Priya Shah']);
    expect(screen.getByRole('button', { name: 'Send now: Reply to Priya Shah' })).toBeTruthy();
  });

  it('turns a refused send back into its draft instead of dropping it', async () => {
    const onUndo = vi.fn();
    renderBar();
    act(() => {
      queueMailSend(
        {
          label: 'Reply to Priya Shah',
          run: async () => {
            throw new Error('Mailbox full');
          },
          delayMs: 0,
          onUndo,
        },
        runtime,
      );
    });
    const edit = await screen.findByRole('button', { name: 'Edit: Reply to Priya Shah' });
    expect(screen.getByRole('button', { name: 'Retry send: Reply to Priya Shah' })).toBeTruthy();
    fireEvent.click(edit);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(outboxSnapshot(runtime)).toEqual([]);
  });

  it('stops the countdown ticker once nothing is counting down', async () => {
    vi.useFakeTimers();
    renderBar();
    act(() => {
      queueMailSend(
        {
          label: 'Reply to Priya Shah',
          run: async () => {
            throw new Error('Mailbox full');
          },
          delayMs: 1_000,
        },
        runtime,
      );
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
    renderBar();
    act(() => {
      queueMailSend(
        {
          label: 'Reply to Priya Shah',
          run: async () => {
            throw new Error('Mailbox full');
          },
          delayMs: 0,
        },
        runtime,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    vi.setSystemTime(Date.now() + 300_000);
    act(() => {
      queueMailSend(
        { label: 'To dana@umbrella.test', run: async () => null, delayMs: 5_000 },
        runtime,
      );
    });
    expect(screen.getByText('Sending in 5s')).toBeTruthy();
  });
});
