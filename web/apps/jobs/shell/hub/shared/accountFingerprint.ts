/**
 * Which Linear Jobs account a paired Companion acts for, without telling the
 * page the account id: the first 32 lowercase hex characters of
 * SHA-256("linear-jobs-account:" + profileId). The server and the extension
 * compute the same value.
 */
export async function computeAccountFingerprint(profileId: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!profileId || !subtle) return null;
  const digest = await subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`linear-jobs-account:${profileId}`),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}
