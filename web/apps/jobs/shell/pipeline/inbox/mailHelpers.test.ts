/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestRuntime } from '@/lib/runtime/createAppRuntime';
import type { Application } from '@jobs/lib/types/jobTypes';
import { parseMailSearch, hasMailOperators } from './mailSearch';
import {
  getUndoSeconds,
  hasPendingMail,
  outboxSnapshot,
  queueMailSend,
  resetOutboxForTests,
  restoreComposeDraft,
  restoredDraftsSnapshot,
  sendMailNow,
  setUndoSeconds,
  undoMailSend,
} from './mailOutbox';
import { announceAccountStateCleared } from '@/lib/session/accountStateCleared';
import { suggestApplicationForThread } from './mailLinkSuggest';
import { mailSendErrorText, messageTime, splitQuoted } from './mailText';
import { ApiRequestError } from '@jobs/platform/api/platformClient';
import { clearDraft, draftKey, draftKeys, readDraft, writeDraft } from './mailDrafts';
import { snoozeChoices } from './MailThreadActions';
import { appendSignature, nudgeBody } from './MailComposer';
import { waitingLabel } from './mailUi';
import { daysSince } from '@jobs/lib/format';

describe('parseMailSearch', () => {
  it('pulls operators out and leaves the free text', () => {
    expect(parseMailSearch('from:priya tag:interview is:unread backend role')).toEqual({
      text: 'backend role',
      from: 'priya',
      label: 'interview',
      folder: 'unread',
    });
  });

  it('reads quoted values, label names, and folder words', () => {
    expect(parseMailSearch('from:"Priya Shah" label:assessment in:sent')).toMatchObject({
      from: 'Priya Shah',
      label: 'assessment_invite',
      folder: 'sent',
      text: '',
    });
    expect(parseMailSearch('is:waiting').folder).toBe('awaiting');
    expect(parseMailSearch('in:trash').folder).toBe('trash');
  });

  it('takes either prefix for a folder word', () => {
    expect(parseMailSearch('is:sent').folder).toBe('sent');
    expect(parseMailSearch('is:trash').folder).toBe('trash');
    expect(parseMailSearch('in:unread').folder).toBe('unread');
    expect(parseMailSearch('in:waiting recruiter')).toMatchObject({
      folder: 'awaiting',
      text: 'recruiter',
    });
  });

  it('keeps unknown operators as plain text', () => {
    expect(parseMailSearch('tag:nonsense subject:hi')).toMatchObject({
      text: 'tag:nonsense subject:hi',
      label: '',
      folder: null,
    });
    expect(hasMailOperators('just words')).toBe(false);
    expect(hasMailOperators('is:starred')).toBe(true);
  });
});

describe('mail outbox (undo send)', () => {
  let runtime = createTestRuntime();
  beforeEach(() => {
    runtime = createTestRuntime();
    vi.useFakeTimers();
    resetOutboxForTests(runtime);
  });
  afterEach(() => {
    resetOutboxForTests(runtime);
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('holds a send for the delay, then runs it once', async () => {
    const run = vi.fn().mockResolvedValue('sent');
    const onSent = vi.fn();
    queueMailSend({ label: 'Reply to Priya', run, onSent, delayMs: 5000 }, runtime);
    expect(outboxSnapshot(runtime)).toHaveLength(1);
    expect(hasPendingMail(runtime)).toBe(true);
    await vi.advanceTimersByTimeAsync(4999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith('sent');
    expect(outboxSnapshot(runtime)).toHaveLength(0);
  });

  it('Undo cancels before it sends; Send now skips the wait', async () => {
    const run = vi.fn().mockResolvedValue('ok');
    const onUndo = vi.fn();
    const id = queueMailSend({ label: 'x', run, onUndo, delayMs: 5000 }, runtime);
    expect(undoMailSend(id, runtime)).toBe(true);
    expect(onUndo).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(6000);
    expect(run).not.toHaveBeenCalled();

    const second = queueMailSend({ label: 'y', run, delayMs: 5000 }, runtime);
    sendMailNow(second, runtime);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed send in the bar for Retry', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error('daily email limit reached'))
      .mockResolvedValue('ok');
    const onError = vi.fn();
    const id = queueMailSend({ label: 'z', run, onError, delayMs: 0 }, runtime);
    await vi.advanceTimersByTimeAsync(0);
    // The bar says what happened in the reader's words, not the API's.
    expect(outboxSnapshot(runtime)[0]).toMatchObject({
      status: 'failed',
      error: 'You’ve reached today’s sending limit. Try again tomorrow.',
    });
    expect(onError).toHaveBeenCalled();
    expect(hasPendingMail(runtime)).toBe(false);
    sendMailNow(id, runtime);
    await vi.advanceTimersByTimeAsync(0);
    expect(outboxSnapshot(runtime)).toHaveLength(0);
  });

  it('drops every queued, failed and in-flight send when the account changes', async () => {
    const pending = vi.fn().mockResolvedValue('ok');
    queueMailSend({ label: 'pending', run: pending, delayMs: 5000 }, runtime);
    const failing = vi.fn().mockRejectedValue(new Error('boom'));
    const failedId = queueMailSend({ label: 'failed', run: failing, delayMs: 0 }, runtime);
    await vi.advanceTimersByTimeAsync(0);
    let rejectInFlight: (err: Error) => void = () => undefined;
    const inFlight = vi.fn(
      () => new Promise<string>((_resolve, reject) => (rejectInFlight = reject)),
    );
    const onError = vi.fn();
    queueMailSend({ label: 'in flight', run: inFlight, onError, delayMs: 0 }, runtime);
    restoreComposeDraft({ to: 'recruiter@example.com', subject: 'Hi', body: 'Private' }, runtime);
    expect(outboxSnapshot(runtime)).toHaveLength(3);

    announceAccountStateCleared();
    expect(outboxSnapshot(runtime)).toEqual([]);
    expect(restoredDraftsSnapshot(runtime)).toEqual([]);
    expect(hasPendingMail(runtime)).toBe(false);

    rejectInFlight(new Error('401'));
    sendMailNow(failedId, runtime);
    await vi.advanceTimersByTimeAsync(6000);
    expect(pending).not.toHaveBeenCalled();
    expect(failing).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(outboxSnapshot(runtime)).toEqual([]);
  });

  it('remembers the undo window per device, with a sane default', () => {
    expect(getUndoSeconds()).toBe(5);
    setUndoSeconds(10);
    expect(getUndoSeconds()).toBe(10);
    window.localStorage.setItem('jobs.mail.undoSeconds', '999');
    expect(getUndoSeconds()).toBe(5);
  });
});

function app(over: Partial<Application>): Application {
  return {
    id: 'a',
    jobId: 'j',
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

describe('suggestApplicationForThread', () => {
  const apps = [
    app({ id: 'acme', jobCompany: 'Acme Inc.', jobTitle: 'Senior Backend Engineer' }),
    app({ id: 'globex', jobCompany: 'Globex Corporation' }),
    app({ id: 'gone', jobCompany: 'Initech', status: 'withdrawn' }),
  ];

  it('matches the sender domain to the company', () => {
    expect(suggestApplicationForThread({ counterpart: 'priya@acme.com' }, apps)?.id).toBe('acme');
    expect(suggestApplicationForThread({ counterpart: 'talent@globex.io' }, apps)?.id).toBe(
      'globex',
    );
  });

  it('sees through ATS and no-reply hosts to the name or subject', () => {
    expect(
      suggestApplicationForThread(
        { counterpart: 'no-reply@greenhouse.io', subject: 'Your application to Acme' },
        apps,
      )?.id,
    ).toBe('acme');
    expect(
      suggestApplicationForThread(
        { counterpart: 'no-reply@greenhouse.io', subject: 'Thanks' },
        apps,
      ),
    ).toBeNull();
  });

  it('suggests nothing for withdrawn roles or an ambiguous match', () => {
    expect(suggestApplicationForThread({ counterpart: 'hr@initech.com' }, apps)).toBeNull();
    const twins = [
      app({ id: 'x', jobCompany: 'Umbrella' }),
      app({ id: 'y', jobCompany: 'Umbrella Health' }),
    ];
    expect(suggestApplicationForThread({ counterpart: 'dana@umbrella.io' }, twins)).toBeNull();
  });
});

describe('mailSendErrorText', () => {
  it('says plainly when this deployment cannot send', () => {
    expect(mailSendErrorText(new ApiRequestError('mail not configured', 501))).toBe(
      'Sending mail isn’t available right now, so nothing was sent.',
    );
  });

  it('replaces the generic server line with what happened to the mail', () => {
    const text = mailSendErrorText(
      new ApiRequestError('Something went wrong on our side. Try again in a moment.', 503),
    );
    expect(text).toMatch(/nothing went out/);
    expect(text).not.toMatch(/on our side/);
  });

  it('turns operator text into a next step and keeps plain refusals', () => {
    expect(
      mailSendErrorText(new ApiRequestError('daily email limit reached; try again tomorrow', 429)),
    ).toMatch(/today’s sending limit/);
    expect(
      mailSendErrorText(new ApiRequestError('enable your apply inbox before replying', 400)),
    ).toMatch(/Set up your apply address/);
    expect(mailSendErrorText(new ApiRequestError('not found', 404))).toBe(
      'This conversation is no longer available.',
    );
    expect(mailSendErrorText(new Error('Recipient domain is blocked'))).toBe(
      'Recipient domain is blocked',
    );
  });

  it('keeps the daily-cap sentence for the daily cap only', () => {
    // The per-IP request limiter also answers 429, with different words.
    const limited = mailSendErrorText(new ApiRequestError('rate limit exceeded', 429));
    expect(limited).not.toMatch(/today’s sending limit/);
    expect(limited).toMatch(/Wait a minute/);
  });

  it('tells a missing role apart from a missing conversation', () => {
    expect(mailSendErrorText(new ApiRequestError('application not found', 404))).toMatch(
      /no longer in your pipeline/,
    );
    expect(mailSendErrorText(new ApiRequestError('thread not found', 404))).toBe(
      'This conversation is no longer available.',
    );
    expect(mailSendErrorText(new ApiRequestError('thread not found in trash', 404))).toBe(
      'Thread not found in trash',
    );
  });
});

describe('splitQuoted', () => {
  it('separates the reply from an "On … wrote:" history', () => {
    const { main, quoted } = splitQuoted(
      'Sounds good.\n\nOn Tue, Nov 10, Priya wrote:\n> Can you do Thursday?',
    );
    expect(main).toBe('Sounds good.');
    expect(quoted).toContain('Priya wrote:');
  });

  it('folds a trailing block of > lines and leaves plain mail alone', () => {
    expect(splitQuoted('Yes!\n> earlier\n> more').quoted).toBe('> earlier\n> more');
    expect(splitQuoted('Plain mail.\nSecond line.')).toEqual({
      main: 'Plain mail.\nSecond line.',
      quoted: '',
    });
    // A body that is only a quote keeps its text visible.
    expect(splitQuoted('> only quoted').main).toBe('> only quoted');
  });
});

describe('messageTime', () => {
  const now = new Date(2026, 10, 15, 18, 0);

  it('names today and yesterday instead of the date', () => {
    expect(messageTime(new Date(2026, 10, 15, 9, 5).toISOString(), now)).toMatch(/^Today, /);
    expect(messageTime(new Date(2026, 10, 14, 23, 59).toISOString(), now)).toMatch(/^Yesterday, /);
    expect(messageTime(new Date(2026, 10, 13, 12, 0).toISOString(), now)).not.toMatch(/day,/);
  });

  it('shows the year only for another year, and nothing for a bad date', () => {
    expect(messageTime(new Date(2025, 0, 3, 12, 0).toISOString(), now)).toContain('2025');
    expect(messageTime(new Date(2026, 0, 3, 12, 0).toISOString(), now)).not.toContain('2026');
    expect(messageTime('not a date', now)).toBe('');
  });
});

describe('reply drafts', () => {
  afterEach(() => window.localStorage.clear());

  it('saves per conversation and forgets an emptied draft', () => {
    const key = draftKey('mail', 't1');
    writeDraft(key, 'Hi Priya');
    expect(readDraft(key)).toBe('Hi Priya');
    expect(draftKeys().has('mail:t1')).toBe(true);
    writeDraft(key, '   ');
    expect(draftKeys().has('mail:t1')).toBe(false);
    writeDraft(key, 'again');
    clearDraft(key);
    expect(readDraft(key)).toBe('');
  });
});

describe('snooze choices', () => {
  it('never offers the same Monday twice on a Sunday evening', () => {
    const sunday = new Date(2026, 10, 15, 20, 30);
    const choices = snoozeChoices(sunday);
    const days = choices.map((c) => c.at.toDateString());
    expect(new Set(days).size).toBe(days.length);
    expect(choices.find((c) => c.id === 'later')).toBeUndefined();
    expect(choices.find((c) => c.id === 'tomorrow')?.at.getDay()).toBe(1);
    expect(choices.find((c) => c.id === 'next-week')?.at.getDate()).toBe(23);
  });

  it('offers later today and the weekend midweek', () => {
    const tuesday = new Date(2026, 10, 17, 10, 0);
    const ids = snoozeChoices(tuesday).map((c) => c.id);
    expect(ids).toEqual(['later', 'tomorrow', 'weekend', 'next-week', 'two-weeks']);
  });
});

describe('composer helpers', () => {
  it('appends a signature once', () => {
    expect(appendSignature('Hi.', 'Ahmed')).toBe('Hi.\n\nAhmed');
    expect(appendSignature('Hi.\n\nAhmed', 'Ahmed')).toBe('Hi.\n\nAhmed');
    expect(appendSignature('Hi.', '  ')).toBe('Hi.');
  });

  it('writes a nudge that names how long it has been', () => {
    expect(nudgeBody('Priya', 'Ahmed', 6)).toContain('6 days ago');
    expect(nudgeBody('', 'Ahmed', 14)).toMatch(/^Hi,\n/);
    expect(nudgeBody('', 'Ahmed', 14)).toContain('2 weeks ago');
    expect(nudgeBody('', 'Ahmed', 11)).toContain('2 weeks ago');
    expect(nudgeBody('', 'Ahmed', 9)).toContain('1 week ago');
  });

  it('counts whole waiting days', () => {
    const now = Date.parse('2026-11-15T12:00:00Z');
    expect(daysSince('2026-11-10T11:00:00Z', now)).toBe(5);
    expect(waitingLabel('2026-11-15T09:00:00Z', now)).toBe('Sent today');
    expect(waitingLabel('2026-11-12T09:00:00Z', now)).toBe('Waiting 3d');
  });
});
