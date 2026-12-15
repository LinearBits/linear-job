import type { Dispatch, SetStateAction } from 'react';
import {
  certList,
  type ResumeCertification,
  type ResumeEducation,
  type ResumeExperience,
  type ResumeMapping,
  type ResumeProject,
  type ResumeSkill,
} from './data/resumesApi';
import { bulletList, emptyEducation } from './resumeEditorHelpers';

function replaceAt<T>(items: T[], index: number, patch: Partial<T>): T[] {
  return items.map((entry, idx) => (idx === index ? { ...entry, ...patch } : entry));
}

function updateItemBullets<T extends { bullets?: unknown[] }>(
  items: T[],
  itemIdx: number,
  updater: (bullets: ReturnType<typeof bulletList>) => ReturnType<typeof bulletList>,
): T[] {
  return items.map((entry, idx) =>
    idx === itemIdx ? { ...entry, bullets: updater(bulletList(entry.bullets)) } : entry,
  );
}

/** Pure section & bullet array mutators for the resume editor mapping state. */
export function createResumeMappingMutators(setMapping: Dispatch<SetStateAction<ResumeMapping>>) {
  return {
    updateSkill: (i: number, patch: Partial<ResumeSkill>) =>
      setMapping((m) => ({ ...m, skills: replaceAt(m.skills, i, patch) })),
    addSkill: () =>
      setMapping((m) => ({
        ...m,
        skills: [...m.skills, { name: '', category: '', tags: [], weight: 1 }],
      })),
    removeSkill: (i: number) =>
      setMapping((m) => ({ ...m, skills: m.skills.filter((_, idx) => idx !== i) })),

    updateExp: (i: number, patch: Partial<ResumeExperience>) =>
      setMapping((m) => ({ ...m, experience: replaceAt(m.experience, i, patch) })),
    addExperience: () =>
      setMapping((m) => ({
        ...m,
        experience: [...m.experience, { company: '', role: '', start: '', end: '', bullets: [] }],
      })),
    removeExperience: (ei: number) =>
      setMapping((m) => ({ ...m, experience: m.experience.filter((_, idx) => idx !== ei) })),
    updateExpBullet: (ei: number, bi: number, text: string, tags: string[]) =>
      setMapping((m) => ({
        ...m,
        experience: updateItemBullets(m.experience, ei, (bullets) =>
          bullets.map((b, j) => (j === bi ? { text, tags } : b)),
        ),
      })),
    addExpBullet: (ei: number) =>
      setMapping((m) => ({
        ...m,
        experience: updateItemBullets(m.experience, ei, (bullets) => [
          ...bullets,
          { text: '', tags: [] },
        ]),
      })),
    removeExpBullet: (ei: number, bi: number) =>
      setMapping((m) => ({
        ...m,
        experience: updateItemBullets(m.experience, ei, (bullets) =>
          bullets.filter((_, j) => j !== bi),
        ),
      })),

    updateProject: (i: number, patch: Partial<ResumeProject>) =>
      setMapping((m) => ({ ...m, projects: replaceAt(m.projects, i, patch) })),
    addProject: () =>
      setMapping((m) => ({ ...m, projects: [...m.projects, { name: '', tags: [], bullets: [] }] })),
    removeProject: (pi: number) =>
      setMapping((m) => ({ ...m, projects: m.projects.filter((_, idx) => idx !== pi) })),
    updateProjectBullet: (pi: number, bi: number, text: string, tags: string[]) =>
      setMapping((m) => ({
        ...m,
        projects: updateItemBullets(m.projects, pi, (bullets) =>
          bullets.map((b, j) => (j === bi ? { text, tags } : b)),
        ),
      })),
    addProjectBullet: (pi: number) =>
      setMapping((m) => ({
        ...m,
        projects: updateItemBullets(m.projects, pi, (bullets) => [
          ...bullets,
          { text: '', tags: [] },
        ]),
      })),
    removeProjectBullet: (pi: number, bi: number) =>
      setMapping((m) => ({
        ...m,
        projects: updateItemBullets(m.projects, pi, (bullets) =>
          bullets.filter((_, j) => j !== bi),
        ),
      })),

    updateEducation: (i: number, patch: Partial<ResumeEducation>) =>
      setMapping((m) => ({ ...m, education: replaceAt(m.education, i, patch) })),
    addEducation: () =>
      setMapping((m) => ({ ...m, education: [...m.education, { ...emptyEducation }] })),
    removeEducation: (i: number) =>
      setMapping((m) => ({ ...m, education: m.education.filter((_, idx) => idx !== i) })),

    updateCertification: (i: number, patch: Partial<ResumeCertification>) =>
      setMapping((m) => ({
        ...m,
        certifications: replaceAt(certList(m.certifications), i, patch),
      })),
    addCertification: () =>
      setMapping((m) => ({
        ...m,
        certifications: [...certList(m.certifications), { name: '' }],
      })),
    removeCertification: (i: number) =>
      setMapping((m) => ({
        ...m,
        certifications: certList(m.certifications).filter((_, idx) => idx !== i),
      })),
  };
}
