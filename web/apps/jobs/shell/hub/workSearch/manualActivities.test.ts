import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  GUEST_OWNER,
  adoptGuestActivities,
  deleteManualActivity,
  manualActivitiesKey,
  manualActivityToRow,
  readManualActivities,
  removeStoredActivities,
  restoreManualActivity,
  saveManualActivity,
} from './manualActivities';

const ALICE = 'aaaaaaaa-0000-0000-0000-000000000001';
const BOB = 'bbbbbbbb-0000-0000-0000-000000000002';

const fair = {
  date: '2026-11-10',
  category: 'job_fair' as const,
  organization: 'Tech Expo 2026',
  roleOrTopic: 'Full Stack Engineer',
  method: 'In-person' as const,
  result: 'Attended',
  notes: 'Met 4 engineering managers',
};

describe('manualActivities', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('reads empty list when no activities exist', () => {
    expect(readManualActivities(ALICE)).toEqual([]);
  });

  it('saves and reads back a manual activity', () => {
    const saved = saveManualActivity(ALICE, fair);
    expect(saved?.id).toMatch(/^wsa_/);
    const list = readManualActivities(ALICE);
    expect(list).toHaveLength(1);
    expect(list[0]?.organization).toBe('Tech Expo 2026');
  });

  it('keeps each account’s log to itself on a shared browser', () => {
    saveManualActivity(ALICE, fair);
    expect(readManualActivities(BOB)).toEqual([]);
    expect(readManualActivities(GUEST_OWNER)).toEqual([]);
    expect(readManualActivities(ALICE)).toHaveLength(1);
  });

  it('moves a guest’s log into the account that signs in next', () => {
    saveManualActivity(GUEST_OWNER, fair);
    // Reading alone moves nothing.
    expect(readManualActivities(ALICE)).toEqual([]);
    adoptGuestActivities(ALICE);
    expect(readManualActivities(ALICE)).toHaveLength(1);
    expect(localStorage.getItem(manualActivitiesKey(GUEST_OWNER))).toBeNull();
    expect(readManualActivities(GUEST_OWNER)).toEqual([]);
    // A second account signing in later finds nothing to take.
    adoptGuestActivities(BOB);
    expect(readManualActivities(BOB)).toEqual([]);
    // The guest never adopts its own log.
    saveManualActivity(GUEST_OWNER, fair);
    adoptGuestActivities(GUEST_OWNER);
    expect(readManualActivities(GUEST_OWNER)).toHaveLength(1);
  });

  it('keeps the guest log when the account’s copy cannot be written', () => {
    const guestRaw = JSON.stringify([
      { ...fair, id: 'wsa_guest', organization: 'Guest fair', createdAt: '' },
    ]);
    localStorage.setItem(manualActivitiesKey(GUEST_OWNER), guestRaw);
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      adoptGuestActivities(ALICE);
    } finally {
      setItem.mockRestore();
    }
    expect(localStorage.getItem(manualActivitiesKey(GUEST_OWNER))).toBe(guestRaw);
    expect(readManualActivities(ALICE)).toEqual([]);
    // Once the store has room again, the account picks it up.
    adoptGuestActivities(ALICE);
    expect(readManualActivities(ALICE).map((a) => a.organization)).toEqual(['Guest fair']);
  });

  it('removes only the given ids from a device key', () => {
    const a = saveManualActivity(ALICE, { ...fair, organization: 'Keep' })!;
    const b = saveManualActivity(ALICE, { ...fair, organization: 'Uploaded' })!;
    removeStoredActivities(manualActivitiesKey(ALICE), new Set([b.id]));
    expect(readManualActivities(ALICE).map((x) => x.id)).toEqual([a.id]);
    removeStoredActivities(manualActivitiesKey(ALICE), new Set([a.id]));
    expect(localStorage.getItem(manualActivitiesKey(ALICE))).toBeNull();
  });

  it('drops corrupt entries instead of crashing the page', () => {
    localStorage.setItem(
      manualActivitiesKey(ALICE),
      JSON.stringify([{ id: 'x' }, null, 'junk', { ...fair, id: 'wsa_ok', createdAt: '' }]),
    );
    expect(readManualActivities(ALICE).map((a) => a.id)).toEqual(['wsa_ok']);
  });

  it('deletes an activity by id and can put it back (undo)', () => {
    const a1 = saveManualActivity(ALICE, { ...fair, organization: 'Acme Corp' })!;
    const a2 = saveManualActivity(ALICE, { ...fair, date: '2026-11-11', organization: 'Meetup' })!;

    const removed = deleteManualActivity(ALICE, a1.id);
    expect(removed?.organization).toBe('Acme Corp');
    expect(readManualActivities(ALICE).map((a) => a.id)).toEqual([a2.id]);

    restoreManualActivity(ALICE, removed!);
    expect(
      readManualActivities(ALICE)
        .map((a) => a.id)
        .sort(),
    ).toEqual([a1.id, a2.id].sort());
    expect(deleteManualActivity(ALICE, 'wsa_missing')).toBeNull();
  });

  it('keeps createdAt when an activity is edited', () => {
    const first = saveManualActivity(ALICE, fair)!;
    const edited = saveManualActivity(ALICE, { ...fair, id: first.id, result: 'Got a referral' })!;
    expect(edited.createdAt).toBe(first.createdAt);
    expect(readManualActivities(ALICE)).toHaveLength(1);
    expect(readManualActivities(ALICE)[0]?.result).toBe('Got a referral');
  });

  it('converts manual activity to a WorkSearchRow snapped to week-ending day', () => {
    const a = saveManualActivity(ALICE, {
      date: '2026-11-10', // Tuesday
      category: 'workshop',
      organization: 'State Workforce Center',
      roleOrTopic: 'Resume Optimization',
      contactPerson: 'Career Coach Bob',
      method: 'Online',
      result: 'Completed',
      notes: 'Received certificate of attendance',
    })!;

    // Saturday-ending week (weekEndingDay: 6) -> 2026-11-14
    const rowSaturday = manualActivityToRow(a, 6);
    expect(rowSaturday.contactDate).toBe('2026-11-10');
    expect(rowSaturday.weekEnding).toBe('2026-11-14');
    expect(rowSaturday.employerName).toBe('State Workforce Center');
    expect(rowSaturday.personContacted).toBe('Career Coach Bob');
    expect(rowSaturday.typeOfWork).toContain('Resume Optimization');
    expect(rowSaturday.resultShort).toBe('Completed');

    // Sunday-ending week (NY style, weekEndingDay: 0) -> 2026-11-15
    const rowSunday = manualActivityToRow(a, 0);
    expect(rowSunday.weekEnding).toBe('2026-11-15');
  });
});
