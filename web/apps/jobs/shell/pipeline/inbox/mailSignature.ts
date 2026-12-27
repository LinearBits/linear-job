import type { WriterProfile } from '@jobs/shell/apply/templates/writingContext';
import { MAX_SIGNATURE_LENGTH } from './mailActionsApi';

export const MAIL_SIGNATURE_QUERY_KEY = ['jobs', 'mail-signature'] as const;

const bareLink = (link: string) =>
  link
    .trim()
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/\/+$/, '');

/** Name, then phone and links, as people expect to find them at the end of a mail. */
export function signatureFromProfile(profile: WriterProfile): string {
  const reach = [profile.phone.trim(), bareLink(profile.linkedin), bareLink(profile.portfolio)];
  const lines = [profile.name.trim(), reach.filter(Boolean).join(' · ')].filter(Boolean);
  while (lines.join('\n').length > MAX_SIGNATURE_LENGTH) lines.pop();
  return profile.name.trim() ? lines.join('\n') : '';
}

const CLOSING = /^[\p{L}' ]{2,30},$/u;
const words = (line: string | undefined) => (line ?? '').trim().toLocaleLowerCase();

const NAME = /^(?:[\p{Lu}\p{Lo}][\p{L}\p{M}'’-]*\.?(?: |$)){1,5}$/u;

/** The name a signature starts with, for someone whose profile has none yet. */
export function nameFromSignature(signature: string): string {
  const [first = '', second = ''] = signature
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const name = CLOSING.test(first) ? second : first;
  return NAME.test(name) ? name : '';
}

/**
 * Drop the name a template ends with when the signature says it again, and its
 * "Best regards," too when the signature brings its own.
 */
export function leaveSigningTo(signature: string, body: string): string {
  const signed = signature
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const lines = body.trimEnd().split('\n');
  const last = words(lines.at(-1));
  if (lines.length < 2 || !signed.slice(0, 2).some((line) => words(line) === last)) return body;
  lines.pop();
  if (CLOSING.test(signed[0] ?? '') && CLOSING.test((lines.at(-1) ?? '').trim())) lines.pop();
  return lines.join('\n').trimEnd();
}

export function appendSignature(body: string, signature: string): string {
  const sig = signature.trim();
  if (!sig || body.includes(sig)) return body;
  const text = leaveSigningTo(sig, body).trimEnd();
  // "Best," stays right above the name; anything else gets a blank line first.
  const joined = CLOSING.test(text.split('\n').at(-1)?.trim() ?? '') ? '\n' : '\n\n';
  return `${text}${joined}${sig}`;
}
