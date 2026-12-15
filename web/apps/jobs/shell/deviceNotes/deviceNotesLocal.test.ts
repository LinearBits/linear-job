/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PAD } from './interviewPad';
import {
  adoptAnonymousRoleNote,
  claimGuestNotes,
  clearSyncedNoteCopies,
  markNote,
  noteMark,
  notesAwaitingUpload,
  readLocalPad,
  readLocalRoleNote,
  roleNoteKey,
  sweepUnsyncedRoleNotes,
  writeLocalPad,
  writeLocalRoleNote,
} from './deviceNotesLocal';

const JOB_A = 'f4000000-0000-4000-8000-0000000000a1';
const JOB_B = 'f4000000-0000-4000-8000-0000000000b2';

beforeEach(() => {
  localStorage.clear();
});

describe('note copies on this device', () => {
  it('keeps each owner’s role note under its own key and drops a blank one', () => {
    writeLocalRoleNote(JOB_A, 'profile-a', 'Ask about the stack');
    writeLocalRoleNote(JOB_A, 'guest', 'Visitor note');

    expect(localStorage.getItem(`jobs.roleNote.v2.profile-a.${JOB_A}`)).toBe('Ask about the stack');
    expect(readLocalRoleNote(JOB_A, 'guest')).toBe('Visitor note');

    writeLocalRoleNote(JOB_A, 'profile-a', '  ');
    expect(localStorage.getItem(`jobs.roleNote.v2.profile-a.${JOB_A}`)).toBeNull();
  });

  it('keeps the pad under the account-scoped key the prep sheet always used', () => {
    writeLocalPad('profile-a', { ...DEFAULT_PAD, pitchNotes: 'Pitch' });
    writeLocalPad('guest', { ...DEFAULT_PAD, pitchNotes: 'Guest pitch' });

    expect(localStorage.getItem('jobs.interviewPrepPad.v1:account:profile-a')).toContain('Pitch');
    expect(readLocalPad('guest')?.pitchNotes).toBe('Guest pitch');
    expect(readLocalPad('profile-b')).toBeNull();
  });

  it('lists the notes an owner has not saved to the account', () => {
    markNote('profile-a', roleNoteKey(JOB_A), 'pending');
    markNote('profile-a', roleNoteKey(JOB_B), 'synced');
    markNote('profile-a', 'pad', 'merge');
    markNote('profile-b', 'pad', 'pending');

    expect(notesAwaitingUpload('profile-a').sort()).toEqual(['pad', `role:${JOB_A}`]);
    markNote('profile-a', 'pad', undefined);
    expect(noteMark('profile-a', 'pad')).toBeUndefined();
  });

  it("gives an anonymous session's older notes to the signed-out visitor", () => {
    localStorage.setItem(`jobs.roleNote.v2.anon-1.${JOB_A}`, 'From the anonymous session');
    writeLocalRoleNote(JOB_A, 'guest', 'Typed as a guest');

    adoptAnonymousRoleNote(JOB_A, 'anon-1');

    expect(readLocalRoleNote(JOB_A, 'guest')).toBe(
      'Typed as a guest\n\nFrom the anonymous session',
    );
    expect(localStorage.getItem(`jobs.roleNote.v2.anon-1.${JOB_A}`)).toBeNull();
  });
});

describe('claiming the visitor’s notes for the account that signed up', () => {
  it('moves catalog-job notes and the pad to the account, joined with its copies, to merge', () => {
    writeLocalRoleNote(JOB_A, 'guest', 'Guest thoughts');
    writeLocalRoleNote(JOB_B, 'guest', 'Second role');
    writeLocalRoleNote(JOB_B, 'profile-a', 'Account thoughts');
    writeLocalRoleNote('local-job-1', 'guest', 'Demo job note');
    writeLocalPad('guest', { ...DEFAULT_PAD, pitchNotes: 'Guest pitch' });
    writeLocalPad('profile-a', { ...DEFAULT_PAD, pitchNotes: 'Account pitch', confidence: 2 });
    markNote('profile-a', roleNoteKey(JOB_B), 'pending');

    expect(claimGuestNotes('profile-a')).toBe(3);

    expect(readLocalRoleNote(JOB_A, 'profile-a')).toBe('Guest thoughts');
    expect(readLocalRoleNote(JOB_B, 'profile-a')).toBe('Account thoughts\n\nSecond role');
    expect(readLocalRoleNote(JOB_A, 'guest')).toBe('');
    expect(readLocalRoleNote('local-job-1', 'guest')).toBe('Demo job note');
    expect(readLocalPad('profile-a')).toMatchObject({
      pitchNotes: 'Account pitch\n\nGuest pitch',
      confidence: 2,
    });
    expect(readLocalPad('guest')).toBeNull();
    expect(noteMark('profile-a', roleNoteKey(JOB_A))).toBe('merge');
    expect(noteMark('profile-a', roleNoteKey(JOB_B))).toBe('pending');
    expect(noteMark('profile-a', 'pad')).toBe('merge');
  });

  it('moves an untouched pad without marking it for upload, and never claims for the guest', () => {
    writeLocalPad('guest', DEFAULT_PAD);

    expect(claimGuestNotes('guest')).toBe(0);
    expect(claimGuestNotes('profile-a')).toBe(0);
    expect(readLocalPad('profile-a')).toEqual(DEFAULT_PAD);
    expect(notesAwaitingUpload('profile-a')).toEqual([]);
  });
});

describe('clearing synced copies', () => {
  it('removes copies the account holds and keeps unsaved ones and the visitor’s', () => {
    writeLocalRoleNote(JOB_A, 'profile-a', 'Synced');
    writeLocalRoleNote(JOB_B, 'profile-a', 'Unsaved');
    writeLocalRoleNote(JOB_A, 'guest', 'Visitor');
    writeLocalPad('profile-a', { ...DEFAULT_PAD, pitchNotes: 'Synced pad' });
    writeLocalPad('profile-b', { ...DEFAULT_PAD, pitchNotes: 'Unsaved pad' });
    markNote('profile-a', roleNoteKey(JOB_A), 'synced');
    markNote('profile-a', roleNoteKey(JOB_B), 'pending');
    markNote('profile-a', 'pad', 'synced');
    markNote('profile-b', 'pad', 'merge');

    clearSyncedNoteCopies();

    expect(readLocalRoleNote(JOB_A, 'profile-a')).toBe('');
    expect(readLocalRoleNote(JOB_B, 'profile-a')).toBe('Unsaved');
    expect(readLocalRoleNote(JOB_A, 'guest')).toBe('Visitor');
    expect(readLocalPad('profile-a')).toBeNull();
    expect(readLocalPad('profile-b')?.pitchNotes).toBe('Unsaved pad');
    expect(noteMark('profile-a', roleNoteKey(JOB_A))).toBeUndefined();
    expect(noteMark('profile-a', 'pad')).toBeUndefined();
    expect(notesAwaitingUpload('profile-a')).toEqual([`role:${JOB_B}`]);
    expect(notesAwaitingUpload('profile-b')).toEqual(['pad']);
  });
});

describe('sweeping notes kept before sync', () => {
  it('marks an account’s unmarked role notes on catalog jobs to merge, once', () => {
    writeLocalRoleNote(JOB_A, 'profile-a', 'Kept before sync');
    writeLocalRoleNote(JOB_B, 'profile-a', 'Already saved');
    markNote('profile-a', roleNoteKey(JOB_B), 'synced');
    writeLocalRoleNote('demo-job', 'profile-a', 'Demo only');
    writeLocalRoleNote(JOB_A, 'profile-b', 'Another account');

    expect(sweepUnsyncedRoleNotes('profile-a')).toBe(true);
    expect(notesAwaitingUpload('profile-a')).toEqual([roleNoteKey(JOB_A)]);
    expect(noteMark('profile-a', roleNoteKey(JOB_B))).toBe('synced');
    expect(notesAwaitingUpload('profile-b')).toEqual([]);

    markNote('profile-a', roleNoteKey(JOB_A), 'synced');
    expect(sweepUnsyncedRoleNotes('profile-a')).toBe(false);
    expect(noteMark('profile-a', roleNoteKey(JOB_A))).toBe('synced');
    expect(sweepUnsyncedRoleNotes('guest')).toBe(false);
  });
});
