import { randomId } from '@linearbits/shared/randomId';
import type { ParsedEducation, ParsedExperience, ParsedProject, ParsedResume } from './types';

/** Every editable entry carries a `uid` that keys it through edits and removals. */
interface Keyed {
  uid: string;
}

export type EditorExperience = Omit<ParsedExperience, 'highlights'> &
  Keyed & { highlights: string };
type EditorEducation = ParsedEducation & Keyed;
export type EditorProject = Omit<ParsedProject, 'technologies'> & Keyed & { technologies: string };

/** The correction form's shape: every list is one entry per line. */
export type EditorDraft = Omit<
  ParsedResume,
  | 'links'
  | 'skills'
  | 'experience'
  | 'education'
  | 'projects'
  | 'awards'
  | 'publications'
  | 'certifications'
  | 'languages'
> & {
  links: string;
  skills: string;
  experience: EditorExperience[];
  education: EditorEducation[];
  projects: EditorProject[];
  awards: string;
  publications: string;
  certifications: string;
  languages: string;
};

export type DraftTextField = Exclude<
  keyof EditorDraft,
  'experience' | 'education' | 'projects' | 'glossary'
>;

function entryUid(): string {
  return `entry-${randomId()}`;
}

export function blankExperience(): EditorExperience {
  return {
    uid: entryUid(),
    role: '',
    company: '',
    location: '',
    startDate: '',
    endDate: '',
    current: false,
    highlights: '',
  };
}

export function blankEducation(): EditorEducation {
  return { uid: entryUid(), institution: '', degree: '', field: '', startDate: '', endDate: '' };
}

export function blankProject(): EditorProject {
  return { uid: entryUid(), name: '', description: '', technologies: '', link: '' };
}

export function createDraft(resume: ParsedResume): EditorDraft {
  return {
    ...resume,
    links: resume.links.join('\n'),
    skills: resume.skills.join('\n'),
    experience: resume.experience.map((entry) => ({
      ...entry,
      uid: entryUid(),
      highlights: entry.highlights.join('\n'),
    })),
    education: resume.education.map((entry) => ({ ...entry, uid: entryUid() })),
    projects: resume.projects.map((entry) => ({
      ...entry,
      uid: entryUid(),
      technologies: entry.technologies.join('\n'),
    })),
    awards: (resume.awards ?? []).join('\n'),
    publications: (resume.publications ?? []).join('\n'),
    certifications: resume.certifications.join('\n'),
    languages: resume.languages.join('\n'),
  };
}

function linesToArray(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function createResume(draft: EditorDraft): ParsedResume {
  return {
    ...draft,
    links: linesToArray(draft.links),
    skills: linesToArray(draft.skills),
    experience: draft.experience.map(({ uid: _uid, ...entry }) => ({
      ...entry,
      highlights: linesToArray(entry.highlights),
    })),
    education: draft.education.map(({ uid: _uid, ...entry }) => entry),
    projects: draft.projects.map(({ uid: _uid, ...entry }) => ({
      ...entry,
      technologies: linesToArray(entry.technologies),
    })),
    awards: linesToArray(draft.awards),
    publications: linesToArray(draft.publications),
    certifications: linesToArray(draft.certifications),
    languages: linesToArray(draft.languages),
  };
}

/** The draft would save something other than `original`: a typed edit, an added or removed entry. */
export function isDraftChanged(draft: EditorDraft, original: ParsedResume): boolean {
  return (
    JSON.stringify(createResume(draft)) !== JSON.stringify(createResume(createDraft(original)))
  );
}
