import type { ResumeBullet, ResumeMapping, ResumeSkill } from '../data/resumesApi';

export type RoleId =
  | 'backend'
  | 'staff'
  | 'llm'
  | 'product-fullstack'
  | 'frontend'
  | 'site-reliability'
  | 'data-engineer'
  | 'data-analyst'
  | 'mobile'
  | 'test-automation'
  | 'security'
  | 'support-engineer'
  | 'product-manager'
  | 'engineering-manager'
  | 'product-designer'
  | 'new-graduate'
  | 'career-change'
  | 'researcher'
  | 'government-it';

export interface RoleBlueprint {
  id: RoleId;
  /** A drawing for the first roles. The others show their own page instead. */
  art?: string;
  label: string;
  title: string;
  blurb: string;
  mapping: ResumeMapping;
}

export const sk = (name: string, category: string): ResumeSkill => ({
  name,
  category,
  tags: [],
  weight: 1,
});

export const bl = (text: string): ResumeBullet => ({
  text,
  tags: [],
});

interface StarterSpec {
  id: RoleId;
  label: string;
  title: string;
  blurb: string;
  templateId: string;
  /** Sections this page opens with, when that is not the usual order. */
  sectionOrder?: NonNullable<ResumeMapping['presentation']>['sectionOrder'];
  headline: string;
  links?: readonly string[];
  summary: string;
  /** Skill group to skills, most useful first. */
  skills: Readonly<Record<string, readonly string[]>>;
  jobs: readonly { role: string; bullets: readonly string[] }[];
  projects?: readonly { name: string; tags: readonly string[]; bullets: readonly string[] }[];
  degree: string;
  /** What to say under the degree. Worth a line only early on or in research. */
  study?: string;
  certifications?: readonly { name: string; issuer: string }[];
  publications?: readonly string[];
}

/**
 * A starter page. Names, numbers, dates, degrees and certificates are in brackets,
 * so the export check lists each one until it is replaced.
 */
export function starter(spec: StarterSpec): RoleBlueprint {
  return {
    id: spec.id,
    label: spec.label,
    title: spec.title,
    blurb: spec.blurb,
    mapping: {
      templateId: spec.templateId,
      ...(spec.sectionOrder ? { presentation: { sectionOrder: [...spec.sectionOrder] } } : {}),
      contact: {
        name: 'Your Name',
        headline: spec.headline,
        email: 'you@example.com',
        phone: '',
        location: 'City, State',
        links: [...(spec.links ?? ['linkedin.com/in/yourhandle'])],
      },
      summary: spec.summary,
      skills: Object.entries(spec.skills).flatMap(([category, names]) =>
        names.map((name) => sk(name, category)),
      ),
      experience: spec.jobs.map((job, index) => ({
        company: index === 0 ? '[Company]' : '[Earlier company]',
        role: job.role,
        start: '[Month Year]',
        end: index === 0 ? 'Present' : '[Month Year]',
        bullets: job.bullets.map(bl),
      })),
      projects: (spec.projects ?? []).map((project) => ({
        name: project.name,
        tags: [...project.tags],
        bullets: project.bullets.map(bl),
      })),
      education: [
        {
          school: '[University]',
          degree: spec.degree,
          start: '',
          end: '[Year]',
          details: spec.study ?? '',
        },
      ],
      certifications: (spec.certifications ?? []).map((item) => ({ ...item, date: '[Year]' })),
      ...(spec.publications ? { publications: [...spec.publications] } : {}),
    },
  };
}
