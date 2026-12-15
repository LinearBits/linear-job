import { beforeEach, describe, expect, it, vi } from 'vitest';

type Init = { method?: string; body?: string; onErrorBody?: (body: unknown) => void };
const fetchResult = vi.hoisted(() => vi.fn());
vi.mock('@jobs/platform/api/platformClient', () => ({ platformFetchResult: fetchResult }));
const changed = vi.hoisted(() => vi.fn());
vi.mock('@jobs/lib/events/applicationsChanged', () => ({ notifyApplicationsChanged: changed }));

import {
  NO_EMPLOYER_ADDRESS,
  canWithdrawByEmail,
  previewWithdrawalEmail,
  withdrawApplicationByEmail,
} from './withdrawByEmailApi';

function failWith(status: number, body: Record<string, unknown>) {
  fetchResult.mockImplementation(async (_path: string, init?: Init) => {
    init?.onErrorBody?.(body);
    return { ok: false, status, error: typeof body.error === 'string' ? body.error : '' };
  });
}

describe('withdrawApplicationByEmail', () => {
  beforeEach(() => fetchResult.mockReset());

  it('sends the standard letter when no message is given', async () => {
    fetchResult.mockResolvedValue({
      ok: true,
      status: 200,
      data: { application: { id: 'app-1', status: 'withdrawn' }, to: 'jobs@acme.test' },
    });

    await expect(withdrawApplicationByEmail('app-1', '   ')).resolves.toEqual({
      ok: true,
      application: { id: 'app-1', status: 'withdrawn' },
      to: 'jobs@acme.test',
    });
    const [path, init] = fetchResult.mock.calls[0] as [string, Init];
    expect(path).toBe('/api/jobs/applications/app-1/withdraw-email');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body ?? '')).toEqual({});
    expect(changed).toHaveBeenCalledWith(['app-1']);
  });

  it('sends the candidate’s own message, trimmed', async () => {
    fetchResult.mockResolvedValue({ ok: true, status: 200, data: { to: 'jobs@acme.test' } });
    await withdrawApplicationByEmail('app-1', '  I accepted another offer.  ');
    const [, init] = fetchResult.mock.calls[0] as [string, Init];
    expect(JSON.parse(init.body ?? '')).toEqual({ message: 'I accepted another offer.' });
  });

  it('explains that no employer address is on record', async () => {
    failWith(409, {
      code: 'no_employer_address',
      error: 'There is no employer email address on record for this application.',
    });

    const result = await withdrawApplicationByEmail('app-1');
    expect(result).toEqual({
      ok: false,
      code: 'no_employer_address',
      status: 409,
      error: NO_EMPLOYER_ADDRESS,
    });
    expect(NO_EMPLOYER_ADDRESS).toMatch(/Add the recruiter or hiring manager under Contacts/);
  });

  it('passes the other refusals through in the server’s words', async () => {
    failWith(409, { code: 'already_withdrawn', error: 'This application is already withdrawn.' });
    await expect(withdrawApplicationByEmail('app-1')).resolves.toEqual({
      ok: false,
      code: 'already_withdrawn',
      status: 409,
      error: 'This application is already withdrawn.',
    });

    failWith(400, { error: 'enable your apply inbox before sending' });
    await expect(withdrawApplicationByEmail('app-1')).resolves.toEqual({
      ok: false,
      status: 400,
      error: 'enable your apply inbox before sending',
    });

    failWith(403, {});
    const refused = await withdrawApplicationByEmail('app-1');
    expect(refused.ok ? '' : refused.error).toMatch(/not available while impersonating/);
  });
});

describe('previewWithdrawalEmail', () => {
  beforeEach(() => fetchResult.mockReset());

  it('asks for a dry run and returns the recipient and the letter', async () => {
    const preview = {
      from: 'Alex <alex@apply.linearbits.com>',
      to: 'recruiter@acme.test',
      subject: 'Withdrawing my application: Staff Engineer',
      body: 'Hello, I am withdrawing.',
      threadId: '',
    };
    fetchResult.mockResolvedValue({ ok: true, status: 200, data: preview });

    await expect(previewWithdrawalEmail('app-1', ' Thanks! ')).resolves.toEqual({
      ok: true,
      preview,
    });
    const [path, init] = fetchResult.mock.calls[0] as [string, Init];
    expect(path).toBe('/api/jobs/applications/app-1/withdraw-email?dryRun=1');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body ?? '')).toEqual({ message: 'Thanks!' });
  });

  it('is refused for the reasons the send would be', async () => {
    failWith(409, { code: 'no_employer_address', error: 'no address' });
    changed.mockClear();
    await expect(previewWithdrawalEmail('app-1')).resolves.toMatchObject({
      ok: false,
      code: 'no_employer_address',
      error: NO_EMPLOYER_ADDRESS,
    });

    failWith(400, { error: 'fill in the placeholders before sending' });
    await expect(previewWithdrawalEmail('app-1', 'Hi [Name]')).resolves.toMatchObject({
      ok: false,
      status: 400,
      error: 'fill in the placeholders before sending',
    });
    expect(changed).not.toHaveBeenCalled();
  });

  it('treats a preview without a recipient as having no employer address', async () => {
    fetchResult.mockResolvedValue({ ok: true, status: 200, data: { body: 'Hello' } });
    await expect(previewWithdrawalEmail('app-1')).resolves.toMatchObject({
      ok: false,
      code: 'no_employer_address',
    });
  });
});

describe('canWithdrawByEmail', () => {
  it('offers it only once the employer has the application', () => {
    for (const status of ['applied', 'interviewing', 'offer', 'no_response'] as const) {
      expect(canWithdrawByEmail({ status })).toBe(true);
    }
    for (const status of ['tentative', 'saved', 'withdrawn', 'rejected', 'accepted'] as const) {
      expect(canWithdrawByEmail({ status })).toBe(false);
    }
  });
});
