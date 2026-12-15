import { joinPresent, tidyResumeText } from '@/platform/api/resumesApi';
import {
  certList,
  RESUME_SECTION_IDS,
  type ResumeBullet,
  type ResumeMapping,
  type ResumeSectionId,
} from '../data/resumesApi';

const SECTION_TITLES: Record<ResumeSectionId, string> = {
  summary: 'Summary',
  skills: 'Skills',
  experience: 'Experience',
  projects: 'Projects',
  education: 'Education',
  certifications: 'Certifications',
  awards: 'Awards',
  publications: 'Publications',
  languages: 'Languages',
};

function sectionOrder(order: readonly string[] | undefined): ResumeSectionId[] {
  const known = new Set<string>(RESUME_SECTION_IDS);
  const chosen = [...new Set(order ?? [])].filter((id): id is ResumeSectionId => known.has(id));
  return [...chosen, ...RESUME_SECTION_IDS.filter((id) => !chosen.includes(id))];
}

function paragraph(text: string | undefined): string {
  return (text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function bulletLines(bullets: readonly (ResumeBullet | null | undefined)[] | null | undefined) {
  return (bullets ?? [])
    .map((bullet) => tidyResumeText(typeof bullet === 'string' ? bullet : bullet?.text))
    .filter(Boolean)
    .map((text) => `- ${text}`);
}

function listLines(values: readonly string[] | undefined): string[] {
  return (values ?? [])
    .map((value) => tidyResumeText(value))
    .filter(Boolean)
    .map((text) => `- ${text}`);
}

function sectionLines(mapping: ResumeMapping, id: ResumeSectionId): string[] {
  switch (id) {
    case 'summary': {
      const summary = paragraph(mapping.summary);
      return summary ? [summary] : [];
    }
    case 'skills': {
      const seen = new Set<string>();
      const names = (mapping.skills ?? []).flatMap((skill) => {
        const name = tidyResumeText(typeof skill === 'string' ? skill : skill?.name);
        if (!name || seen.has(name.toLowerCase())) return [];
        seen.add(name.toLowerCase());
        return [name];
      });
      return names.length ? [names.join(', ')] : [];
    }
    case 'experience':
      return (mapping.experience ?? []).flatMap((entry, index) => {
        const start = tidyResumeText(entry?.start);
        const end =
          tidyResumeText(entry?.end) || (entry?.current !== false && start ? 'Present' : '');
        const heading = joinPresent(
          [entry?.role, entry?.company, entry?.location, joinPresent([start, end], ' - ')],
          ' | ',
        );
        const bullets = bulletLines(entry?.bullets);
        if (!heading && bullets.length === 0) return [];
        return [...(index > 0 ? [''] : []), ...(heading ? [heading] : []), ...bullets];
      });
    case 'projects':
      return (mapping.projects ?? []).flatMap((project, index) => {
        const heading = joinPresent(
          [project?.name, project?.role, (project?.tags ?? []).join(', ')],
          ' | ',
        );
        const link = tidyResumeText(project?.link);
        const bullets = bulletLines(project?.bullets);
        if (!heading && !link && bullets.length === 0) return [];
        return [
          ...(index > 0 ? [''] : []),
          ...(heading ? [heading] : []),
          ...(link ? [link] : []),
          ...bullets,
        ];
      });
    case 'education':
      return (mapping.education ?? []).flatMap((entry, index) => {
        const heading = joinPresent(
          [
            entry?.degree,
            entry?.school,
            entry?.location,
            joinPresent([entry?.start, entry?.end], ' - '),
          ],
          ' | ',
        );
        const details = paragraph(entry?.details);
        if (!heading && !details) return [];
        return [
          ...(index > 0 ? [''] : []),
          ...(heading ? [heading] : []),
          ...(details ? [details] : []),
        ];
      });
    case 'certifications':
      return certList(mapping.certifications)
        .map((cert) => joinPresent([cert.name, cert.issuer, cert.date, cert.url], ' | '))
        .filter(Boolean)
        .map((line) => `- ${line}`);
    case 'awards':
      return listLines(mapping.awards);
    case 'publications':
      return listLines(mapping.publications);
    case 'languages':
      return listLines(mapping.languages);
  }
}

/**
 * The résumé as plain text for paste-only application forms: no styling, ASCII
 * separators and `-` bullets, in the résumé's own section order, titles, and
 * visibility, so it reads the same as the exported document.
 */
export function resumePlainText(mapping: ResumeMapping): string {
  const presentation = mapping.presentation;
  const hidden = new Set<string>(presentation?.hiddenSections ?? []);
  const sections = sectionOrder(presentation?.sectionOrder).flatMap((id) =>
    hidden.has(id) ? [] : [sectionText(mapping, id)],
  );
  return [contactText(mapping), ...sections].filter(Boolean).join('\n\n');
}

function contactText(mapping: ResumeMapping): string {
  const contact = mapping.contact;
  return [
    tidyResumeText(contact?.name),
    tidyResumeText(contact?.headline),
    tidyResumeText(contact?.tagline),
    joinPresent([contact?.email, contact?.phone, contact?.location], ' | '),
    joinPresent(contact?.links ?? [], ' | '),
  ]
    .filter(Boolean)
    .join('\n');
}

function sectionText(mapping: ResumeMapping, id: ResumeSectionId): string {
  const lines = sectionLines(mapping, id);
  if (lines.length === 0) return '';
  const title = tidyResumeText(mapping.presentation?.sectionTitles?.[id]) || SECTION_TITLES[id];
  return [title.toUpperCase(), ...lines].join('\n');
}

/**
 * Part of the résumé as plain text — the contact block or the given sections
 * (hidden ones included: copying asks for them by name). Empty when blank.
 */
export function resumePartPlainText(
  mapping: ResumeMapping,
  part: 'contact' | readonly ResumeSectionId[],
): string {
  if (part === 'contact') return contactText(mapping);
  return part
    .map((id) => sectionText(mapping, id))
    .filter(Boolean)
    .join('\n\n');
}
