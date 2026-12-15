import type { Application } from '@jobs/lib/types/jobTypes';

/**
 * Which tracked role an unlinked conversation is probably about: the sender's
 * domain or name, or the subject, names the company. ATS and mail-provider
 * hosts are skipped so "jobs@acme.greenhouse.io" still points at Acme, and a
 * "noreply@greenhouse.io" mail with nothing else to go on suggests nothing.
 */

const NOISE = new Set([
  'mail',
  'email',
  'jobs',
  'job',
  'careers',
  'career',
  'talent',
  'recruiting',
  'recruitment',
  'hiring',
  'hr',
  'people',
  'team',
  'noreply',
  'no',
  'reply',
  'notifications',
  'notification',
  'info',
  'hello',
  'support',
  'apply',
  'applications',
  'application',
  'greenhouse',
  'lever',
  'ashbyhq',
  'ashby',
  'workday',
  'myworkday',
  'myworkdayjobs',
  'icims',
  'smartrecruiters',
  'jobvite',
  'bamboohr',
  'workable',
  'teamtailor',
  'recruitee',
  'breezy',
  'jazzhr',
  'gmail',
  'outlook',
  'hotmail',
  'yahoo',
  'icloud',
  'proton',
  'protonmail',
  'com',
  'io',
  'co',
  'net',
  'org',
  'ai',
  'app',
  'dev',
  'us',
  'uk',
  'de',
  'inc',
  'llc',
  'ltd',
  'the',
  'and',
  'your',
  'for',
  'with',
  'from',
  're',
  'fwd',
  'update',
  'interview',
  'role',
  'position',
  'thank',
  'thanks',
]);

function key(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function companyKeys(company: string): string[] {
  const words = company
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|corporation|co|gmbh|plc|technologies|labs)\b\.?/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 2);
  const whole = words.join('');
  return [
    ...new Set([whole, ...words.filter((word) => word.length >= 4 && !NOISE.has(word))]),
  ].filter((value) => value.length >= 3);
}

function senderTokens(counterpart: string, name: string, subject: string): string[] {
  const [local = '', domain = ''] = counterpart.toLowerCase().split('@');
  const tokens = [
    ...domain.split('.'),
    ...local.split(/[^a-z0-9]+/),
    ...name.toLowerCase().split(/[^a-z0-9]+/),
    ...subject.toLowerCase().split(/[^a-z0-9]+/),
  ];
  return [...new Set(tokens.filter((token) => token.length >= 3 && !NOISE.has(token)))];
}

export function suggestApplicationForThread(
  thread: { counterpart?: string; counterpartName?: string; subject?: string },
  applications: readonly Application[],
): Application | null {
  const tokens = senderTokens(
    thread.counterpart ?? '',
    thread.counterpartName ?? '',
    thread.subject ?? '',
  );
  if (tokens.length === 0) return null;
  const joinedSubject = key(thread.subject ?? '');
  let best: { app: Application; score: number } | null = null;
  let tie = false;
  for (const app of applications) {
    if (!app.jobCompany || app.status === 'withdrawn') continue;
    const keys = companyKeys(app.jobCompany);
    let score = 0;
    for (const companyKey of keys) {
      if (tokens.includes(companyKey)) score = Math.max(score, 3);
      else if (
        tokens.some(
          (token) =>
            token.length >= 4 && (token.startsWith(companyKey) || companyKey.startsWith(token)),
        )
      )
        score = Math.max(score, 2);
      else if (companyKey.length >= 5 && joinedSubject.includes(companyKey))
        score = Math.max(score, 1);
    }
    if (score === 0) continue;
    // A role named in the subject breaks a tie between roles at one company.
    const title = key(app.jobTitle ?? '');
    if (title.length >= 6 && joinedSubject.includes(title)) score += 0.5;
    if (!best || score > best.score) {
      best = { app, score };
      tie = false;
    } else if (score === best.score && app.jobCompany !== best.app.jobCompany) {
      tie = true;
    }
  }
  if (!best || tie || best.score < 2) return null;
  return best.app;
}
