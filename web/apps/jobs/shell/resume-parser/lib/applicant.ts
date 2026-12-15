import type { ApplicantHandoff } from '@/lib/resume/applicantHandoff';
import { safeWebLink } from './links';
import { formatDateRange } from './resumeUtils';
import type { ParsedResume } from './types';

const NOTES_LIMIT = 4000;

/** "MAYA CHEN" → "Maya Chen"; names already in mixed case are kept as written. */
export function displayName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (trimmed !== trimmed.toUpperCase() || trimmed === trimmed.toLowerCase()) return trimmed;
  return trimmed
    .toLowerCase()
    .replace(
      /(^|[\s'-])(\p{L})/gu,
      (_match, lead: string, letter: string) => lead + letter.toUpperCase(),
    );
}

/** A recruiter's digest of the résumé for the application's notes. */
export function applicantNotes(resume: ParsedResume): string {
  const lines: string[] = [];
  if (resume.headline) lines.push(resume.headline);
  const contact = [
    resume.phone && `Phone: ${resume.phone}`,
    resume.location && `Location: ${resume.location}`,
  ].filter(Boolean);
  if (contact.length > 0) lines.push(contact.join(' · '));
  if (resume.links.length > 0) lines.push(`Links: ${resume.links.join(', ')}`);
  if (resume.skills.length > 0) lines.push('', `Skills: ${resume.skills.slice(0, 30).join(', ')}`);
  if (resume.experience.length > 0) {
    lines.push('', 'Experience:');
    for (const entry of resume.experience.slice(0, 8)) {
      const title = [entry.role, entry.company].filter(Boolean).join(', ');
      const dates = formatDateRange(entry.startDate, entry.endDate, entry.current);
      lines.push(`- ${title || 'Position'}${dates ? ` (${dates})` : ''}`);
    }
  }
  if (resume.education.length > 0) {
    lines.push('', 'Education:');
    for (const entry of resume.education.slice(0, 5)) {
      const title = [[entry.degree, entry.field].filter(Boolean).join(' '), entry.institution]
        .filter(Boolean)
        .join(', ');
      const dates = formatDateRange(entry.startDate, entry.endDate);
      lines.push(`- ${title || 'Education'}${dates ? ` (${dates})` : ''}`);
    }
  }
  if (resume.certifications.length > 0) {
    lines.push('', `Certifications: ${resume.certifications.join('; ')}`);
  }
  if (resume.languages.length > 0) lines.push(`Languages: ${resume.languages.join(', ')}`);
  if (resume.summary) lines.push('', `Summary: ${resume.summary}`);
  const notes = lines.join('\n').trim();
  return notes.length <= NOTES_LIMIT ? notes : `${notes.slice(0, NOTES_LIMIT - 1).trimEnd()}…`;
}

/** The résumé's own links that the server would accept as a résumé link. */
export function resumeLinkOptions(resume: ParsedResume): string[] {
  return [
    ...new Set(
      [...resume.links, ...resume.projects.map((project) => project.link)]
        .map(safeWebLink)
        .filter((link): link is string => Boolean(link)),
    ),
  ];
}

/**
 * What ERP Recruitment needs to file this résumé as an applicant: the name
 * (title-cased when shouted), the email, a notes digest, and the résumé's own
 * web links. Recruitment checks and completes it (the opening, the date).
 */
export function applicantHandoff(resume: ParsedResume, source: string): ApplicantHandoff {
  return {
    candidateName: displayName(resume.name),
    candidateEmail: resume.email.trim().toLowerCase(),
    notes: applicantNotes(resume),
    resumeLinks: resumeLinkOptions(resume),
    source,
  };
}
