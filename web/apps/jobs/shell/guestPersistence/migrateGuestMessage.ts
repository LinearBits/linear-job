import type { MigrationResult } from '@jobs/store/guestPersistence/types';
import { countLabel } from '@/lib/utils/plural';

export function buildMigrationMessage(result: MigrationResult): string | null {
  const parts: string[] = [];
  if (result.applications > 0) parts.push(countLabel(result.applications, 'tracked job'));
  if (result.resumes > 0) parts.push(countLabel(result.resumes, 'résumé'));
  if (result.coverLetters > 0) parts.push(countLabel(result.coverLetters, 'cover letter'));
  if (result.answers > 0) parts.push(countLabel(result.answers, 'answer'));
  if (result.savedSearches > 0) {
    parts.push(countLabel(result.savedSearches, 'saved search', 'saved searches'));
  }
  if (result.notes > 0) parts.push(countLabel(result.notes, 'note'));

  const messages: string[] = [];
  if (parts.length > 0) {
    const saved =
      parts.length === 1
        ? parts[0]!
        : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
    messages.push(`Saved ${saved} to your account.`);
  }

  // Failed rows stay in guest storage and go up on the next sign-in.
  const stayed = (count: number, one: string) =>
    `${countLabel(count, one)} couldn’t be saved yet and ${count === 1 ? 'stays' : 'stay'} on this device.`;
  if (result.failedApplications > 0) {
    messages.push(stayed(result.failedApplications, 'tracked job'));
  }
  if (result.failedCoverLetters > 0) {
    messages.push(stayed(result.failedCoverLetters, 'cover letter'));
  }
  if (result.failedAnswers > 0) messages.push(stayed(result.failedAnswers, 'answer'));
  if (result.failedNotes > 0) messages.push(stayed(result.failedNotes, 'note'));
  const refused = result.refusedNotes ?? 0;
  if (refused > 0) {
    messages.push(
      `${countLabel(refused, 'note')} ${refused === 1 ? 'is' : 'are'} too long or over your account’s note limit, so ${refused === 1 ? 'it stays' : 'they stay'} on this device; open ${refused === 1 ? 'it' : 'them'} to see what to trim.`,
    );
  }

  const retained = result.retainedResumes;
  const remain = retained === 1 ? 'remains' : 'remain';
  if (result.failedResumes > 0) {
    messages.push(
      `${countLabel(result.failedResumes, 'résumé')} ${result.failedResumes === 1 ? 'needs' : 'need'} attention; ` +
        `${countLabel(retained, 'résumé')} ${remain} safely on this device.`,
    );
  } else if (result.skippedResumes) {
    messages.push(
      `Your ${countLabel(retained, 'résumé')} ${retained === 1 ? 'stays' : 'stay'} on this device until your plan includes résumé storage.`,
    );
  } else if (retained > 0) {
    messages.push(`${countLabel(retained, 'résumé')} ${remain} on this device.`);
  }
  return messages.length > 0 ? messages.join(' ') : null;
}
