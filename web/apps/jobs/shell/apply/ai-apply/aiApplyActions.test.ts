/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanionBridgeState } from '@jobs/shell/hub/shared/useCompanionBridge';
import type { AIApplyRun, AIApplySkip } from './aiApplyApi';

const queueAIApply = vi.fn();
const quickPairCompanion = vi.fn();
const allowAiApplyOnThisChrome = vi.fn();

vi.mock('./aiApplyApi', () => ({
  queueAIApply: (...args: unknown[]) => queueAIApply(...args),
  saveAIApplySettings: vi.fn(),
}));
vi.mock('@jobs/shell/hub/shared/creditsSignal', () => ({ notifyCreditsChanged: vi.fn() }));
vi.mock('@jobs/shell/hub/shared/quickPairCompanion', () => ({
  quickPairCompanion: (...args: unknown[]) => quickPairCompanion(...args),
  allowAiApplyOnThisChrome: (...args: unknown[]) => allowAiApplyOnThisChrome(...args),
}));

import {
  companionWakeAction,
  dispatchAIApply,
  formatDispatchToast,
  runnerStartHint,
} from './aiApplyActions';

const run = (id: string): AIApplyRun =>
  ({ id, channel: 'browser', status: 'queued' }) as AIApplyRun;
const unsure = (id: string): AIApplySkip => ({
  id,
  title: 'Backend Engineer',
  reason: 'possible-previous-submit',
});

function bridgeWith(state: Partial<CompanionBridgeState>) {
  return {
    state: {
      installed: true,
      connected: true,
      aiApplyEnabled: true,
      aiApplyPermission: true,
      aiApplyPauseReason: null,
      ...state,
    } as CompanionBridgeState,
    runAiApplyNow: vi.fn().mockResolvedValue({}),
    setAiApplyRunner: vi.fn().mockResolvedValue({}),
  };
}

describe('dispatchAIApply', () => {
  beforeEach(() => {
    queueAIApply.mockReset();
  });

  it('queues a role an earlier run may have sent only after the member says it was not sent', async () => {
    queueAIApply
      .mockResolvedValueOnce({
        queued: [run('run-1')],
        newlyQueued: 1,
        // The server names this skip by the role's application id, not the job id sent.
        skipped: [unsure('app-2'), { id: 'job-3', reason: 'already applied' }],
      })
      .mockResolvedValueOnce({ queued: [run('run-2')], newlyQueued: 1, skipped: [] });
    const confirmNotSubmitted = vi.fn().mockResolvedValue(true);

    const res = await dispatchAIApply({
      jobIds: ['job-1', 'job-2', 'job-3'],
      resumeId: 'resume-1',
      confirmNotSubmitted,
    });

    expect(confirmNotSubmitted).toHaveBeenCalledWith([unsure('app-2')]);
    expect(queueAIApply).toHaveBeenLastCalledWith({
      applicationIds: ['app-2'],
      resumeId: 'resume-1',
      origin: 'manual',
      confirmNotSubmitted: true,
    });
    expect(res.queued.map((r) => r.id)).toEqual(['run-1', 'run-2']);
    expect(res.newlyQueued).toBe(2);
    expect(res.skipped).toEqual([{ id: 'job-3', reason: 'already applied' }]);
  });

  it('retries application ids as application ids', async () => {
    queueAIApply
      .mockResolvedValueOnce({ queued: [], skipped: [unsure('app-9')] })
      .mockResolvedValueOnce({ queued: [run('run-9')], skipped: [] });

    await dispatchAIApply({ applicationIds: ['app-9'], confirmNotSubmitted: () => true });

    expect(queueAIApply).toHaveBeenLastCalledWith({
      applicationIds: ['app-9'],
      origin: 'manual',
      confirmNotSubmitted: true,
    });
  });

  it('leaves the skip in place when the member is not sure', async () => {
    queueAIApply.mockResolvedValueOnce({ queued: [], skipped: [unsure('job-2')] });

    const res = await dispatchAIApply({ jobIds: ['job-2'], confirmNotSubmitted: () => false });

    expect(queueAIApply).toHaveBeenCalledOnce();
    expect(res.skipped).toEqual([unsure('job-2')]);
    expect(formatDispatchToast(res).text).toBe(
      'AI Apply skipped: an earlier AI Apply run may already have submitted this application; check the employer site and your email first.',
    );
  });

  it('asks with window.confirm by default, naming the role and the places to check', async () => {
    queueAIApply.mockResolvedValueOnce({ queued: [], skipped: [unsure('job-2')] });
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal('confirm', confirm);

    await dispatchAIApply({ jobIds: ['job-2'] });

    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0]?.[0]).toMatch(/may already have submitted Backend Engineer/);
    expect(confirm.mock.calls[0]?.[0]).toMatch(/employer site and your email/);
    vi.unstubAllGlobals();
  });

  it('does not wake Chrome for a new email hold beside an existing browser run', async () => {
    const bridge = bridgeWith({ aiApplyEnabled: false });
    queueAIApply.mockResolvedValueOnce({
      queued: [run('existing'), { ...run('held'), channel: 'email' }],
      newlyQueued: 1,
      newlyQueuedIds: ['held'],
      skipped: [],
    });
    const result = await dispatchAIApply({ jobIds: ['job-1', 'job-2'], bridge });
    expect(result.browserQueuedCount).toBe(0);
    expect(result.emailSentCount).toBe(0);
    expect(bridge.setAiApplyRunner).not.toHaveBeenCalled();
    expect(bridge.runAiApplyNow).not.toHaveBeenCalled();
    expect(formatDispatchToast(result).text).toBe('Queued for AI Apply (role).');
  });

  it('does not try to start a Chrome whose key lacks the AI Apply scope', async () => {
    queueAIApply.mockResolvedValueOnce({ queued: [run('run-1')], skipped: [] });
    const bridge = bridgeWith({ aiApplyPauseReason: 'scope', aiApplyEnabled: false });

    const res = await dispatchAIApply({ jobIds: ['job-1'], bridge });

    expect(res.wakeOutcome).toBe('needs_scope');
    expect(bridge.setAiApplyRunner).not.toHaveBeenCalled();
    expect(bridge.runAiApplyNow).not.toHaveBeenCalled();
    expect(formatDispatchToast(res).text).toBe(
      'Queued for AI Apply (role) — allow AI Apply on this Chrome to start applying.',
    );
  });

  it.each([
    ['its key stopped working', { needsReconnect: true }],
    ['it is paired with another account', { accountMismatch: true }],
  ])('asks to reconnect a Companion when %s, and starts nothing', async (_why, state) => {
    queueAIApply.mockResolvedValueOnce({ queued: [run('run-1')], newlyQueued: 1, skipped: [] });
    const bridge = bridgeWith(state);
    const res = await dispatchAIApply({ applicationIds: ['app-1'], bridge });
    expect(res.wakeOutcome).toBe('needs_reconnect');
    expect(bridge.runAiApplyNow).not.toHaveBeenCalled();
    expect(formatDispatchToast(res)).toEqual({
      text: 'Queued for AI Apply (role). Reconnect Job Companion to start applying.',
      tone: 'info',
    });
  });

  it('never calls the runner started when its answer carries an error', async () => {
    queueAIApply.mockResolvedValue({ queued: [run('run-1')], newlyQueued: 1, skipped: [] });
    const bridge = bridgeWith({});
    bridge.runAiApplyNow.mockResolvedValueOnce({
      aiApply: { error: 'Reconnect Job Companion to Linear Jobs to keep using AI Apply.' },
    });
    const dead = await dispatchAIApply({ applicationIds: ['app-1'], bridge });
    expect(dead.wakeOutcome).toBe('needs_reconnect');

    bridge.runAiApplyNow.mockResolvedValueOnce({ aiApply: { error: 'Server unavailable' } });
    const failed = await dispatchAIApply({ applicationIds: ['app-1'], bridge });
    expect(failed).toMatchObject({ wakeOutcome: 'wake_failed', wakeError: 'Server unavailable' });
  });

  it('shows a job-board skip in words', async () => {
    queueAIApply.mockResolvedValueOnce({
      queued: [],
      skipped: [{ id: 'job-1', reason: 'job-board' }],
    });

    const res = await dispatchAIApply({ jobIds: ['job-1'] });

    expect(formatDispatchToast(res).text).toMatch(
      /^AI Apply skipped: only a job-board link \(LinkedIn, Indeed, …\) is known/,
    );
  });
});

describe('companionWakeAction', () => {
  const bridge = () => ({
    openSidePanel: vi.fn().mockResolvedValue({}),
    pairBrowser: vi.fn().mockResolvedValue({}),
    setAiApplyRunner: vi.fn().mockResolvedValue({}),
    runAiApplyNow: vi.fn().mockResolvedValue({}),
  });

  beforeEach(() => {
    quickPairCompanion.mockReset();
    allowAiApplyOnThisChrome.mockReset();
  });

  it('pairs with an AI Apply key and reports a refused start cleanly', async () => {
    quickPairCompanion.mockResolvedValue({ ok: true, device: {} });
    const b = bridge();
    b.runAiApplyNow.mockRejectedValue(new Error('Click the button again to confirm'));
    const report = vi.fn();

    const action = companionWakeAction('needs_pair', b, report);
    expect(action?.label).toBe('Pair Chrome');
    action?.run();

    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledWith(
        'Paired Chrome. Click the button again to confirm',
        false,
        action,
      ),
    );
    expect(quickPairCompanion).toHaveBeenCalledWith({ pairBrowser: b.pairBrowser, aiApply: true });

    b.runAiApplyNow.mockResolvedValue({});
    action?.run();
    await vi.waitFor(() =>
      expect(report).toHaveBeenLastCalledWith('Paired Chrome and started AI Apply.', true),
    );
    expect(quickPairCompanion).toHaveBeenCalledOnce();
  });

  it('keeps the Pair Chrome button when the click ran out before the pairing was sent', async () => {
    quickPairCompanion.mockResolvedValue({ ok: false, error: 'Click again.', clickAgain: true });
    const report = vi.fn();

    const action = companionWakeAction('needs_pair', bridge(), report);
    action?.run();

    await vi.waitFor(() => expect(report).toHaveBeenCalledWith('Click again.', false, action));
  });

  it('allows AI Apply on a Chrome whose key lacks the scope', async () => {
    allowAiApplyOnThisChrome.mockResolvedValue({ ok: true });
    const b = bridge();
    const report = vi.fn();

    const action = companionWakeAction('needs_scope', b, report);
    expect(action?.label).toBe('Allow AI Apply');
    action?.run();

    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledWith('AI Apply is allowed and on in this Chrome.', true),
    );
    expect(allowAiApplyOnThisChrome).toHaveBeenCalledWith({ ...b, paired: false });
  });

  it('remembers a re-pair across clicks and keeps the button after a refused start', async () => {
    allowAiApplyOnThisChrome
      .mockResolvedValueOnce({
        ok: false,
        paired: true,
        error: 'Click the button again to confirm.',
      })
      .mockResolvedValueOnce({ ok: true });
    const b = bridge();
    const report = vi.fn();

    const action = companionWakeAction('needs_scope', b, report);
    action?.run();
    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledWith('Click the button again to confirm.', false, action),
    );
    action?.run();
    await vi.waitFor(() => expect(allowAiApplyOnThisChrome).toHaveBeenCalledTimes(2));
    expect(allowAiApplyOnThisChrome).toHaveBeenLastCalledWith({ ...b, paired: true });
  });

  it('starts the runner from a click after an automatic start was refused', async () => {
    const b = bridge();
    const report = vi.fn();

    const action = companionWakeAction('wake_failed', b, report);
    expect(action?.label).toBe('Start AI Apply');
    action?.run();

    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledWith('Started AI Apply in this Chrome.', true),
    );
    expect(b.setAiApplyRunner).toHaveBeenCalledWith(true);
    expect(b.runAiApplyNow).toHaveBeenCalledOnce();
  });

  it('keeps the Start AI Apply button when Chrome refuses the start', async () => {
    const b = bridge();
    b.setAiApplyRunner.mockRejectedValue(new Error('Click the button again to confirm.'));
    const report = vi.fn();

    const action = companionWakeAction('wake_failed', b, report);
    action?.run();

    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledWith('Click the button again to confirm.', false, action),
    );
  });

  it('reconnects a Companion with a dead key from the notice', async () => {
    quickPairCompanion.mockReset().mockResolvedValue({ ok: true, reply: {} });
    const bridge = {
      openSidePanel: vi.fn(),
      pairBrowser: vi.fn(),
      setAiApplyRunner: vi.fn(),
      runAiApplyNow: vi.fn().mockResolvedValue({}),
    };
    const report = vi.fn();
    const action = companionWakeAction('needs_reconnect', bridge, report);
    expect(action?.label).toBe('Reconnect');
    action?.run();
    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledWith('Reconnected Job Companion and started AI Apply.', true),
    );
  });

  it('offers nothing once Chrome is already running', () => {
    expect(companionWakeAction('woken', bridge(), vi.fn())).toBeNull();
  });
});

describe('runnerStartHint', () => {
  const ready = {
    installed: true,
    connected: true,
    pairingPending: false,
    accountMismatch: false,
    needsReconnect: false,
    aiApplyPermission: true,
    aiApplyPauseReason: '',
  } as Parameters<typeof runnerStartHint>[0];

  it('names the one step this Chrome still needs', () => {
    expect(runnerStartHint(ready, 2)).toBe('');
    expect(runnerStartHint({ ...ready, installed: false }, 0)).toBe('');
    expect(runnerStartHint({ ...ready, installed: false }, 2)).toMatch(
      /^Add Job Companion .* them$/,
    );
    expect(runnerStartHint({ ...ready, connected: false }, 1)).toMatch(
      /^Connect Job Companion .* it$/,
    );
    expect(runnerStartHint({ ...ready, connected: false, pairingPending: true }, 1)).toMatch(
      /^Confirm/,
    );
    expect(runnerStartHint({ ...ready, needsReconnect: true }, 1)).toMatch(/^Reconnect/);
    expect(runnerStartHint({ ...ready, aiApplyPauseReason: 'scope' }, 1)).toMatch(
      /^Allow AI Apply/,
    );
    expect(runnerStartHint({ ...ready, aiApplyPermission: false }, 1)).toMatch(/employer sites/);
  });
});
