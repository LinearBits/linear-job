import { describe, expect, it, vi } from 'vitest';
import type { Application, ApplicationUpdateResult } from '@jobs/shell/jobs/data/jobsApi';
import {
  CHANGED_ELSEWHERE,
  NOT_SAVED_CHANGED_ELSEWHERE,
  mergeApplicationPatch,
  saveApplicationPatch,
} from './applicationConflict';

vi.mock('@jobs/shell/jobs/data/jobsApi', () => ({ updateApplication: vi.fn() }));

const SERVER_TIME = '2026-12-14T10:00:00.123456Z';

function row(over: Partial<Application> = {}): Application {
  return {
    id: 'a1',
    jobId: 'j1',
    status: 'saved',
    notes: 'Base notes',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    job: null,
    appliedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: SERVER_TIME,
    tags: ['remote'],
    ...over,
  };
}

const conflict = (theirs: Application): ApplicationUpdateResult => ({
  ok: false,
  status: 409,
  error: 'conflict',
  conflict: theirs,
});

describe('mergeApplicationPatch', () => {
  it('keeps their value for fields the edit did not change and flags fields both changed', () => {
    const base = row();
    const theirs = row({
      notes: 'Companion notes',
      tags: ['remote', 'referral'],
      status: 'applied',
    });
    const merged = mergeApplicationPatch(
      base,
      base,
      { notes: 'Web notes', tags: ['remote'], status: 'applied', priority: 'high' },
      theirs,
    );
    expect(merged.patch).toEqual({ notes: 'Web notes', status: 'applied', priority: 'high' });
    expect(merged.conflicts).toEqual(['notes']);
  });

  it('reads one instant written two ways as the same timestamp', () => {
    const base = row({ nextFollowUpAt: '2026-12-20T09:00:00Z' });
    const theirs = row({ nextFollowUpAt: '2026-12-20T09:00:00.000000Z', notes: 'Companion' });
    const merged = mergeApplicationPatch(
      base,
      base,
      { nextFollowUpAt: '2026-12-20T09:00:00.000Z', notes: 'Web' },
      theirs,
    );
    expect(merged.patch).toEqual({ notes: 'Web' });

    const moved = mergeApplicationPatch(
      base,
      base,
      { nextFollowUpAt: '2026-12-21T09:00:00.000Z' },
      row({ nextFollowUpAt: '2026-12-20T09:00:00.000000Z' }),
    );
    expect(moved).toEqual({
      patch: { nextFollowUpAt: '2026-12-21T09:00:00.000Z' },
      conflicts: [],
    });
  });
});

describe('saveApplicationPatch', () => {
  it('sends the server updatedAt string unparsed as expectedUpdatedAt', async () => {
    const update = vi.fn().mockResolvedValue({ ok: true, data: row({ notes: 'New' }) });
    await saveApplicationPatch('a1', { notes: 'New' }, row(), undefined, update);
    expect(update).toHaveBeenCalledWith('a1', { notes: 'New', expectedUpdatedAt: SERVER_TIME });
  });

  it('sends no expectedUpdatedAt when the row has none (old behavior)', async () => {
    const update = vi.fn().mockResolvedValue({ ok: true, data: row() });
    await saveApplicationPatch(
      'a1',
      { status: 'applied' },
      row({ updatedAt: '' }),
      undefined,
      update,
    );
    expect(update).toHaveBeenCalledWith('a1', { status: 'applied' });
  });

  it('merges a change to another field without asking', async () => {
    const theirs = row({ notes: 'Companion notes', updatedAt: '2026-12-14T10:05:00.5Z' });
    const update = vi
      .fn()
      .mockResolvedValueOnce(conflict(theirs))
      .mockResolvedValueOnce({ ok: true, data: { ...theirs, status: 'applied' } });
    const resolve = vi.fn();
    const result = await saveApplicationPatch('a1', { status: 'applied' }, row(), resolve, update);
    expect(resolve).not.toHaveBeenCalled();
    expect(update).toHaveBeenLastCalledWith('a1', {
      status: 'applied',
      expectedUpdatedAt: '2026-12-14T10:05:00.5Z',
    });
    expect(result).toEqual({ ok: true, data: { ...theirs, status: 'applied' } });
  });

  it('asks which notes win and saves mine over the newer version', async () => {
    const theirs = row({ notes: 'Companion notes', updatedAt: '2026-12-14T10:05:00.5Z' });
    const update = vi
      .fn()
      .mockResolvedValueOnce(conflict(theirs))
      .mockResolvedValueOnce({ ok: true, data: { ...theirs, notes: 'Web notes' } });
    const resolve = vi.fn().mockResolvedValue('mine');
    const result = await saveApplicationPatch('a1', { notes: 'Web notes' }, row(), resolve, update);
    expect(resolve).toHaveBeenCalledWith({
      base: row(),
      mine: { notes: 'Web notes' },
      theirs,
      fields: ['notes'],
    });
    expect(update).toHaveBeenLastCalledWith('a1', {
      notes: 'Web notes',
      expectedUpdatedAt: '2026-12-14T10:05:00.5Z',
    });
    expect(result.ok).toBe(true);
  });

  it('uses theirs without another write, and cancel saves nothing', async () => {
    const theirs = row({ notes: 'Companion notes' });
    const update = vi.fn().mockResolvedValue(conflict(theirs));
    await expect(
      saveApplicationPatch('a1', { notes: 'Mine' }, row(), async () => 'theirs', update),
    ).resolves.toEqual({ ok: true, data: theirs, resolution: 'theirs' });
    await expect(
      saveApplicationPatch('a1', { notes: 'Mine' }, row(), async () => 'cancel', update),
    ).resolves.toEqual({ ok: false, error: NOT_SAVED_CHANGED_ELSEWHERE, current: theirs });
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('"Use theirs" gives up only the fields in conflict and still saves the others', async () => {
    const theirs = row({ notes: 'Companion notes', updatedAt: '2026-12-14T10:05:00.5Z' });
    const saved = { ...theirs, priority: 'high' as const };
    const update = vi
      .fn()
      .mockResolvedValueOnce(conflict(theirs))
      .mockResolvedValueOnce({ ok: true, data: saved });

    const result = await saveApplicationPatch(
      'a1',
      { notes: 'Web notes', priority: 'high' },
      row(),
      async () => 'theirs',
      update,
    );

    expect(update).toHaveBeenLastCalledWith('a1', {
      priority: 'high',
      expectedUpdatedAt: '2026-12-14T10:05:00.5Z',
    });
    expect(result).toEqual({ ok: true, data: saved, resolution: 'theirs' });
  });

  it('reports a 409 without the newer row instead of guessing', async () => {
    const update = vi.fn().mockResolvedValue({ ok: false, status: 409, error: 'stale' });
    await expect(
      saveApplicationPatch('a1', { notes: 'Mine' }, row(), vi.fn(), update),
    ).resolves.toEqual({ ok: false, error: CHANGED_ELSEWHERE });
  });
});
