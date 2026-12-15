import type { Answer, ApplicantProfile, CoverLetter } from '@jobs/lib/types/jobTypes';

export interface ApplicantKitPayload {
  exportedAt: string;
  profile: ApplicantProfile | null;
  answers: Answer[];
  coverLetters: CoverLetter[];
}

function tri(v: boolean | null | undefined): string {
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  return '—';
}

function line(label: string, value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  if (!v) return null;
  return `- **${label}:** ${v}`;
}

/** Build a portable markdown kit from vault + answer library + cover letters. */
export function buildApplicantKitMarkdown(kit: ApplicantKitPayload): string {
  const sections: string[] = ['# Applicant kit', '', `_Exported ${kit.exportedAt}_`, ''];

  const p = kit.profile;
  sections.push('## Profile vault', '');
  if (!p) {
    sections.push('_No vault saved yet._', '');
  } else {
    const rows = [
      line('Full name', p.fullName),
      line('Email', p.email),
      line('Phone', p.phone),
      line('Location', p.location),
      line('Address', p.address),
      line('Salary expectation', p.salaryExpectation),
      line('LinkedIn', p.linkedinUrl),
      line('GitHub', p.githubUrl),
      line('Portfolio', p.portfolioUrl),
      `- **Work authorized:** ${tri(p.workAuthorized)}`,
      `- **Needs sponsorship:** ${tri(p.needsSponsorship)}`,
      `- **Willing to relocate:** ${tri(p.willingToRelocate)}`,
      line('Gender (EEO)', p.gender),
      line('Veteran status (EEO)', p.veteranStatus),
      line('Disability status (EEO)', p.disabilityStatus),
      line('Apply inbox', p.applyInboxAddress),
    ].filter((row): row is string => typeof row === 'string' && row.length > 0);
    sections.push(...rows, '');
  }

  sections.push('## Answer library', '');
  if (kit.answers.length === 0) {
    sections.push('_No saved answers._', '');
  } else {
    for (const a of kit.answers) {
      sections.push(
        `### ${a.question}`,
        '',
        `_${a.category}${a.isDefault ? ' · default' : ''}_`,
        '',
        a.answer.trim() || '_Empty answer._',
        '',
      );
    }
  }

  sections.push('## Cover letters', '');
  if (kit.coverLetters.length === 0) {
    sections.push('_No cover letters._', '');
  } else {
    for (const letter of kit.coverLetters) {
      const title =
        letter.title.trim() ||
        [letter.jobCompany, letter.jobTitle].filter(Boolean).join(' — ') ||
        'Cover letter';
      sections.push(
        `### ${title}`,
        '',
        `_Tone: ${letter.tone || 'n/a'} · Source: ${letter.source}_`,
        '',
        letter.body.trim() || '_Empty body._',
        '',
      );
    }
  }

  return sections.join('\n').trimEnd() + '\n';
}

export function buildApplicantKitJson(kit: ApplicantKitPayload): string {
  return `${JSON.stringify(kit, null, 2)}\n`;
}

/** Delay before releasing the object URL — see the note in triggerDownload. */
const OBJECT_URL_TTL_MS = 30_000;

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  // Anchor must be in the document for the click to start a download in some
  // browsers (notably Firefox).
  document.body.append(a);
  a.click();
  a.remove();
  // Revoking synchronously cancels downloads the browser has not finished
  // reading yet — a megabyte-scale PDF silently never lands on disk. Hold the
  // URL briefly instead; the blob is released once it expires.
  setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_TTL_MS);
}

/** Download markdown + JSON kit files via Blob / object URL (client-only). */
export function downloadApplicantKit(kit: ApplicantKitPayload, basename = 'applicant-kit'): void {
  const stamp = kit.exportedAt.slice(0, 10);
  const base = `${basename}-${stamp}`;
  triggerDownload(
    new Blob([buildApplicantKitMarkdown(kit)], { type: 'text/markdown;charset=utf-8' }),
    `${base}.md`,
  );
  triggerDownload(
    new Blob([buildApplicantKitJson(kit)], { type: 'application/json;charset=utf-8' }),
    `${base}.json`,
  );
}

export function assembleApplicantKit(input: {
  profile: ApplicantProfile | null;
  answers: Answer[];
  coverLetters: CoverLetter[];
}): ApplicantKitPayload {
  return {
    exportedAt: new Date().toISOString(),
    profile: input.profile,
    answers: input.answers,
    coverLetters: input.coverLetters,
  };
}
