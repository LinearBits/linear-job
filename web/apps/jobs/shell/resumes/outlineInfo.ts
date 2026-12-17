import { countLabel } from '@/lib/utils/plural';
import { certList, type ResumeMapping } from './data/resumesApi';
import { bulletList } from './resumeEditorHelpers';

export type OutlineSectionId =
  | 'summary'
  | 'contact'
  | 'experience'
  | 'skills'
  | 'projects'
  | 'education'
  | 'certifications'
  | 'more';

export type OutlineSectionStatus = 'empty' | 'partial' | 'done';

export interface OutlineSectionInfo {
  status: OutlineSectionStatus;
  stat: string;
  detail: string;
}

function filled(value: string | undefined | null): boolean {
  return Boolean(value && value.trim());
}

/** How complete each section is and how much is in it, for the outline rows. */
export function computeOutlineSectionInfo(
  mapping: ResumeMapping,
): Record<OutlineSectionId, OutlineSectionInfo> {
  const summaryWords = (mapping.summary ?? '').trim().split(/\s+/).filter(Boolean).length;
  const contact = mapping.contact;
  const contactParts: Array<[string, string | undefined | null]> = [
    ['name', contact?.name],
    ['email', contact?.email],
    ['phone', contact?.phone],
    ['location', contact?.location],
    ['a link', (contact?.links ?? []).find(filled)],
  ];
  const contactFields = contactParts.filter(([, value]) => filled(value)).length;
  const contactMissing = contactParts.filter(([, value]) => !filled(value)).map(([label]) => label);
  const roles = mapping.experience ?? [];
  const bullets = roles.reduce(
    (total, role) => total + bulletList(role.bullets).filter((b) => filled(b.text)).length,
    0,
  );
  const skills = (mapping.skills ?? []).filter((skill) => filled(skill.name));
  const projects = (mapping.projects ?? []).filter((project) => filled(project.name));
  const education = (mapping.education ?? []).filter((e) => filled(e.school) || filled(e.degree));
  const certs = certList(mapping.certifications).filter((cert) => filled(cert.name));
  const more = [
    ...(mapping.awards ?? []),
    ...(mapping.publications ?? []),
    ...(mapping.languages ?? []),
  ].filter(filled);
  const any = (n: number): OutlineSectionStatus => (n > 0 ? 'done' : 'empty');
  const counted = (n: number, one: string): Pick<OutlineSectionInfo, 'stat' | 'detail'> => ({
    stat: n ? String(n) : '',
    detail: countLabel(n, one),
  });
  return {
    summary: {
      status: summaryWords >= 15 ? 'done' : summaryWords > 0 ? 'partial' : 'empty',
      stat: summaryWords ? `${summaryWords}w` : '',
      detail:
        summaryWords === 0
          ? 'No summary yet'
          : `${countLabel(summaryWords, 'word')}${
              summaryWords < 30
                ? ' — a little short'
                : summaryWords > 80
                  ? ' — on the long side'
                  : ''
            }`,
    },
    contact: {
      status:
        filled(contact?.name) && filled(contact?.email)
          ? 'done'
          : filled(contact?.name) || filled(contact?.email) || filled(contact?.phone)
            ? 'partial'
            : 'empty',
      stat: `${contactFields}/5`,
      detail:
        contactMissing.length === 0
          ? 'All 5: name, email, phone, location, a link'
          : `${contactFields} of 5 · add ${contactMissing.join(', ')}`,
    },
    experience: {
      status:
        roles.length === 0
          ? 'empty'
          : roles.every((role) => bulletList(role.bullets).some((b) => filled(b.text)))
            ? 'done'
            : 'partial',
      stat: roles.length ? `${roles.length}·${bullets}` : '',
      detail: `${countLabel(roles.length, 'role')}, ${countLabel(bullets, 'bullet')}`,
    },
    skills: {
      status: skills.length >= 5 ? 'done' : skills.length > 0 ? 'partial' : 'empty',
      ...counted(skills.length, 'skill'),
    },
    projects: { status: any(projects.length), ...counted(projects.length, 'project') },
    education: { status: any(education.length), ...counted(education.length, 'school') },
    certifications: {
      status: any(certs.length),
      ...counted(certs.length, 'certification'),
    },
    more: { status: any(more.length), ...counted(more.length, 'item') },
  };
}
