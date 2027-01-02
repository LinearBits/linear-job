import {
  RESUME_SECTION_IDS,
  certList,
  type ResumeMapping,
  type ResumeSectionId,
} from '../data/resumesApi';
import type { AtsScoreBreakdown } from '@/lib/resume/types';
import { bulletList } from '../resumeEditorHelpers';
import { CHECK_FIELD_PATHS, scoreResume } from '../resumeScore';

type ResumeInsightFieldPath = readonly (string | number)[];

type ResumeTextFieldKind = 'header' | 'summary' | 'item' | 'bullet';

export interface ResumeTextField {
  path: ResumeInsightFieldPath;
  label: string;
  value: string;
  kind: ResumeTextFieldKind;
  section?: ResumeSectionId | undefined;
}

export interface ResumeContentCounts {
  wordCount: number;
  characterCount: number;
  bulletCount: number;
  sectionCount: number;
  visibleSectionCount: number;
  populatedFieldCount: number;
  wordsBySection: Record<ResumeSectionId, number>;
  charactersBySection: Record<ResumeSectionId, number>;
  bulletsBySection: Record<'experience' | 'projects', number>;
}

type ResumeOverflowRisk = 'low' | 'medium' | 'high';

export interface ResumePageEstimate {
  estimatedPageCount: number;
  estimatedLines: number;
  linesPerPage: number;
  pageUtilization: number;
  overflowLines: number;
  overflowRisk: ResumeOverflowRisk;
}

type ResumeIssueSeverity = 'info' | 'warning' | 'critical';

export interface ResumeActionableIssue {
  code: string;
  severity: ResumeIssueSeverity;
  message: string;
  fieldPath?: ResumeInsightFieldPath | undefined;
}

export interface ResumeFindMatch {
  fieldPath: ResumeInsightFieldPath;
  label: string;
  value: string;
  start: number;
  end: number;
}

export interface ResumeEditorInsights {
  counts: ResumeContentCounts;
  pagination: ResumePageEstimate;
  /** The one résumé strength score (see `resumeScore`). */
  score: AtsScoreBreakdown;
  issues: ResumeActionableIssue[];
}

const EMPTY_SECTION_COUNT = (): Record<ResumeSectionId, number> => ({
  summary: 0,
  skills: 0,
  experience: 0,
  projects: 0,
  education: 0,
  certifications: 0,
  awards: 0,
  publications: 0,
  languages: 0,
});

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function characterLength(value: string): number {
  return Array.from(clean(value)).length;
}

export function countWords(value: string): number {
  return clean(value).match(/[\p{L}\p{N}]+(?:['’.-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

function isInternalSkillCategory(category: string | undefined): boolean {
  const normalized = (category ?? '').trim().toLowerCase();
  return normalized === 'parsed' || normalized === 'general';
}

export function listResumeTextFields(
  mapping: ResumeMapping,
  includeHidden = false,
): ResumeTextField[] {
  const fields: ResumeTextField[] = [];
  const add = (
    path: ResumeInsightFieldPath,
    label: string,
    value: string | undefined,
    kind: ResumeTextFieldKind,
    section?: ResumeSectionId,
  ) => {
    fields.push({ path, label, value: value ?? '', kind, section });
  };

  const contact = mapping?.contact;
  add(['contact', 'name'], 'Name', contact?.name, 'header');
  if (contact?.headline) {
    add(['contact', 'headline'], 'Headline', contact.headline, 'header');
  }
  if (contact?.tagline) {
    add(['contact', 'tagline'], 'Tagline', contact.tagline, 'header');
  }
  add(['contact', 'email'], 'Email', contact?.email, 'header');
  add(['contact', 'phone'], 'Phone', contact?.phone, 'header');
  add(['contact', 'location'], 'Location', contact?.location, 'header');
  contact?.links?.forEach((link, index) => {
    add(['contact', 'links', index], `Link ${index + 1}`, link, 'header');
  });

  add(['summary'], 'Summary', mapping?.summary, 'summary', 'summary');

  mapping?.skills?.forEach((skill, index) => {
    add(['skills', index, 'name'], `Skill ${index + 1}`, skill.name, 'item', 'skills');
    if (!isInternalSkillCategory(skill.category)) {
      add(
        ['skills', index, 'category'],
        `Skill ${index + 1} category`,
        skill.category,
        'item',
        'skills',
      );
    }
  });

  mapping.experience?.forEach((entry, index) => {
    const prefix = `Experience ${index + 1}`;
    add(['experience', index, 'role'], `${prefix} role`, entry.role, 'item', 'experience');
    add(['experience', index, 'company'], `${prefix} company`, entry.company, 'item', 'experience');
    if (entry.location) {
      add(
        ['experience', index, 'location'],
        `${prefix} location`,
        entry.location,
        'item',
        'experience',
      );
    }
    add(['experience', index, 'start'], `${prefix} start date`, entry.start, 'item', 'experience');
    add(['experience', index, 'end'], `${prefix} end date`, entry.end, 'item', 'experience');
    entry.bullets?.forEach((bullet, bulletIndex) => {
      add(
        ['experience', index, 'bullets', bulletIndex, 'text'],
        `${prefix} bullet ${bulletIndex + 1}`,
        bullet.text,
        'bullet',
        'experience',
      );
    });
  });

  mapping.projects?.forEach((project, index) => {
    const prefix = `Project ${index + 1}`;
    add(['projects', index, 'name'], `${prefix} name`, project.name, 'item', 'projects');
    if (project.role) {
      add(['projects', index, 'role'], `${prefix} role`, project.role, 'item', 'projects');
    }
    if (project.link) {
      add(['projects', index, 'link'], `${prefix} link`, project.link, 'item', 'projects');
    }
    project.bullets?.forEach((bullet, bulletIndex) => {
      add(
        ['projects', index, 'bullets', bulletIndex, 'text'],
        `${prefix} bullet ${bulletIndex + 1}`,
        bullet.text,
        'bullet',
        'projects',
      );
    });
  });

  mapping.education?.forEach((education, index) => {
    const prefix = `Education ${index + 1}`;
    add(['education', index, 'degree'], `${prefix} degree`, education.degree, 'item', 'education');
    add(['education', index, 'school'], `${prefix} school`, education.school, 'item', 'education');
    if (education.location) {
      add(
        ['education', index, 'location'],
        `${prefix} location`,
        education.location,
        'item',
        'education',
      );
    }
    add(
      ['education', index, 'start'],
      `${prefix} start date`,
      education.start,
      'item',
      'education',
    );
    add(['education', index, 'end'], `${prefix} end date`, education.end, 'item', 'education');
    add(
      ['education', index, 'details'],
      `${prefix} details`,
      education.details,
      'item',
      'education',
    );
  });

  certList(mapping?.certifications).forEach((certification, index) => {
    const raw = mapping?.certifications?.[index];
    add(
      typeof raw === 'string' ? ['certifications', index] : ['certifications', index, 'name'],
      `Certification ${index + 1} name`,
      certification.name,
      'item',
      'certifications',
    );
    if (typeof raw !== 'string') {
      add(
        ['certifications', index, 'issuer'],
        `Certification ${index + 1} issuer`,
        certification.issuer,
        'item',
        'certifications',
      );
      add(
        ['certifications', index, 'date'],
        `Certification ${index + 1} date`,
        certification.date,
        'item',
        'certifications',
      );
    }
  });

  (mapping.awards ?? []).forEach((award, index) => {
    add(['awards', index], `Award ${index + 1}`, award, 'item', 'awards');
  });
  (mapping.publications ?? []).forEach((publication, index) => {
    add(['publications', index], `Publication ${index + 1}`, publication, 'item', 'publications');
  });
  (mapping.languages ?? []).forEach((language, index) => {
    add(['languages', index], `Language ${index + 1}`, language, 'item', 'languages');
  });

  const hiddenSections = new Set(mapping.presentation?.hiddenSections ?? []);
  return includeHidden
    ? fields
    : fields.filter((field) => !field.section || !hiddenSections.has(field.section));
}

function sectionIsPopulated(mapping: ResumeMapping, section: ResumeSectionId): boolean {
  if (section === 'summary') return clean(mapping.summary).length > 0;
  const fields = listResumeTextFields(mapping, true);
  return fields.some((field) => field.section === section && clean(field.value).length > 0);
}

export function countResumeContent(mapping: ResumeMapping): ResumeContentCounts {
  const wordsBySection = EMPTY_SECTION_COUNT();
  const charactersBySection = EMPTY_SECTION_COUNT();
  const fields = listResumeTextFields(mapping);
  let wordCount = 0;
  let characterCount = 0;
  let populatedFieldCount = 0;

  fields.forEach((field) => {
    const words = countWords(field.value);
    const characters = characterLength(field.value);
    if (characters > 0) populatedFieldCount += 1;
    wordCount += words;
    characterCount += characters;
    if (field.section) {
      wordsBySection[field.section] += words;
      charactersBySection[field.section] += characters;
    }
  });

  const bulletsBySection = {
    experience: fields.filter(
      (field) =>
        field.kind === 'bullet' && field.section === 'experience' && clean(field.value).length > 0,
    ).length,
    projects: fields.filter(
      (field) =>
        field.kind === 'bullet' && field.section === 'projects' && clean(field.value).length > 0,
    ).length,
  };
  const sectionCount = RESUME_SECTION_IDS.filter((section) =>
    sectionIsPopulated(mapping, section),
  ).length;
  const hidden = new Set(mapping.presentation?.hiddenSections ?? []);
  const visibleSectionCount = RESUME_SECTION_IDS.filter(
    (section) => !hidden.has(section) && sectionIsPopulated(mapping, section),
  ).length;

  return {
    wordCount,
    characterCount,
    bulletCount: bulletsBySection.experience + bulletsBySection.projects,
    sectionCount,
    visibleSectionCount,
    populatedFieldCount,
    wordsBySection,
    charactersBySection,
    bulletsBySection,
  };
}

function wrappedLines(value: string | undefined, charactersPerLine: number): number {
  const normalized = clean(value);
  if (!normalized) return 0;
  return Math.max(1, Math.ceil(Array.from(normalized).length / charactersPerLine));
}

function visible(mapping: ResumeMapping, section: ResumeSectionId): boolean {
  return !mapping.presentation?.hiddenSections?.includes(section);
}

export function estimateResumePages(mapping: ResumeMapping): ResumePageEstimate {
  const fontScale = Math.min(1.2, Math.max(0.85, mapping.presentation?.fontScale ?? 1));
  const margin = mapping.presentation?.pageMargin ?? 'standard';
  const marginCharacters = { narrow: 102, standard: 90, wide: 78 }[margin];
  const baseCapacity = { narrow: 58, standard: 52, wide: 46 }[margin];
  const lineHeightFactor = {
    compact: 0.91,
    comfortable: 1,
    relaxed: 1.13,
  }[mapping.presentation?.lineHeight ?? 'comfortable'];
  const sectionGap = {
    tight: 0.5,
    standard: 1,
    airy: 1.75,
  }[mapping.presentation?.sectionSpacing ?? 'standard'];
  const charactersPerLine = Math.max(52, Math.round(marginCharacters / fontScale));
  const linesPerPage = Math.max(34, Math.round(baseCapacity / (fontScale * lineHeightFactor)));

  const contact = mapping?.contact;
  const contactLine = [contact?.email, contact?.phone, contact?.location]
    .map(clean)
    .filter(Boolean)
    .join(' · ');
  let lines =
    wrappedLines(contact?.name, charactersPerLine) +
    wrappedLines(contact?.headline, charactersPerLine) +
    wrappedLines(contact?.tagline, charactersPerLine) +
    wrappedLines(contactLine, charactersPerLine) +
    (contact?.links ?? []).reduce((sum, link) => sum + wrappedLines(link, charactersPerLine), 0);

  const beginSection = (section: ResumeSectionId): boolean => {
    if (!visible(mapping, section) || !sectionIsPopulated(mapping, section)) return false;
    lines += 1 + sectionGap;
    return true;
  };

  if (beginSection('summary')) {
    lines += wrappedLines(mapping?.summary, charactersPerLine);
  }
  if (beginSection('skills')) {
    const skillsLine = (mapping?.skills ?? [])
      .map((skill) =>
        !isInternalSkillCategory(skill.category) && clean(skill.category)
          ? `${clean(skill.name)} (${clean(skill.category)})`
          : clean(skill.name),
      )
      .filter(Boolean)
      .join(' · ');
    lines += wrappedLines(skillsLine, charactersPerLine);
  }
  if (beginSection('experience')) {
    (mapping?.experience ?? []).forEach((entry) => {
      lines +=
        Math.max(
          1,
          wrappedLines(
            [entry.role, entry.start, entry.end].map(clean).filter(Boolean).join(' · '),
            charactersPerLine,
          ),
        ) +
        wrappedLines(
          [entry.company, entry.location].map(clean).filter(Boolean).join(' · '),
          charactersPerLine,
        );
      bulletList(entry.bullets).forEach((bullet) => {
        lines += wrappedLines(bullet.text, Math.max(45, charactersPerLine - 6));
      });
      lines += 0.5;
    });
  }
  if (beginSection('projects')) {
    (mapping?.projects ?? []).forEach((project) => {
      lines += wrappedLines(project.name, charactersPerLine);
      lines += wrappedLines(project.link, charactersPerLine);
      bulletList(project.bullets).forEach((bullet) => {
        lines += wrappedLines(bullet.text, Math.max(45, charactersPerLine - 6));
      });
      lines += 0.35;
    });
  }
  if (beginSection('education')) {
    (mapping?.education ?? []).forEach((education) => {
      lines += wrappedLines(
        [education.degree, education.school].map(clean).filter(Boolean).join(' — '),
        charactersPerLine,
      );
      lines += wrappedLines(
        [education.start, education.end, education.details, education.location]
          .map(clean)
          .filter(Boolean)
          .join(' · '),
        charactersPerLine,
      );
    });
  }
  if (beginSection('certifications')) {
    certList(mapping.certifications).forEach((certification) => {
      lines += wrappedLines(
        [certification.name, certification.issuer, certification.date]
          .map(clean)
          .filter(Boolean)
          .join(' — '),
        charactersPerLine,
      );
    });
  }
  (['awards', 'publications', 'languages'] as const).forEach((section) => {
    if (!beginSection(section)) return;
    (mapping[section] ?? []).forEach((value) => {
      lines += wrappedLines(value, charactersPerLine);
    });
  });

  const estimatedLines = Math.max(1, Math.ceil(lines));
  const pageUtilization = Number((estimatedLines / linesPerPage).toFixed(2));
  const overflowLines = Math.max(0, estimatedLines - linesPerPage);
  const overflowRisk: ResumeOverflowRisk =
    pageUtilization > 1.08 ? 'high' : pageUtilization > 0.9 ? 'medium' : 'low';

  return {
    estimatedPageCount: Math.max(1, Math.ceil(pageUtilization)),
    estimatedLines,
    linesPerPage,
    pageUtilization,
    overflowLines,
    overflowRisk,
  };
}

function populatedBullets(mapping: ResumeMapping): string[] {
  const entries = [
    ...(mapping?.presentation?.hiddenSections?.includes('experience')
      ? []
      : (mapping?.experience ?? [])),
    ...(mapping?.presentation?.hiddenSections?.includes('projects')
      ? []
      : (mapping?.projects ?? [])),
  ];
  return entries.flatMap((entry) =>
    bulletList(entry.bullets)
      .map((bullet) => clean(bullet.text))
      .filter(Boolean),
  );
}

function severityForImpact(impact: number): ResumeIssueSeverity {
  if (impact >= 8) return 'critical';
  if (impact >= 4) return 'warning';
  return 'info';
}

function duplicateBulletIssue(mapping: ResumeMapping): ResumeActionableIssue | undefined {
  const seen = new Set<string>();
  const duplicate = populatedBullets(mapping).find((bullet) => {
    const normalized = bullet.toLowerCase();
    if (seen.has(normalized)) return true;
    seen.add(normalized);
    return false;
  });
  if (!duplicate) return undefined;
  return {
    code: 'duplicate-bullets',
    severity: 'warning',
    message: 'Replace duplicate achievement bullets with distinct results.',
  };
}

function longBulletIssue(mapping: ResumeMapping): ResumeActionableIssue | undefined {
  const longFields = listResumeTextFields(mapping).filter(
    (field) => field.kind === 'bullet' && countWords(field.value) > 35,
  );
  if (longFields.length === 0) return undefined;
  return {
    code: 'long-bullets',
    severity: 'warning',
    message: `Shorten ${longFields.length} bullet${longFields.length === 1 ? '' : 's'} to 35 words or fewer.`,
    fieldPath: longFields[0]?.path,
  };
}

/**
 * The editor's "next moves": layout problems first (overflow, long and repeated
 * bullets), then whatever would raise the strength score most.
 */
export function getResumeActionableIssues(
  mapping: ResumeMapping,
  maxIssues = 6,
  score: AtsScoreBreakdown = scoreResume(mapping),
): ResumeActionableIssue[] {
  if (maxIssues <= 0) return [];
  const pagination = estimateResumePages(mapping);
  const issues: ResumeActionableIssue[] = [];
  if (pagination.overflowRisk === 'high') {
    issues.push({
      code: 'page-overflow',
      severity: 'critical',
      message: `Reduce about ${pagination.overflowLines} lines to fit one page.`,
    });
  }
  const longBullet = longBulletIssue(mapping);
  if (longBullet) issues.push(longBullet);
  const duplicateBullet = duplicateBulletIssue(mapping);
  if (duplicateBullet) issues.push(duplicateBullet);

  for (const suggestion of score.suggestions ?? []) {
    issues.push({
      code: `improve-${suggestion.id}`,
      severity: severityForImpact(suggestion.impact),
      message: suggestion.detail,
      fieldPath: CHECK_FIELD_PATHS[suggestion.id],
    });
  }
  return issues.slice(0, maxIssues);
}

export function findResumeMatches(mapping: ResumeMapping, query: string): ResumeFindMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: ResumeFindMatch[] = [];

  listResumeTextFields(mapping).forEach((field) => {
    const haystack = field.value.toLowerCase();
    let offset = 0;
    while (offset <= haystack.length - needle.length) {
      const start = haystack.indexOf(needle, offset);
      if (start < 0) break;
      matches.push({
        fieldPath: field.path,
        label: field.label,
        value: field.value,
        start,
        end: start + needle.length,
      });
      offset = start + Math.max(1, needle.length);
    }
  });

  return matches;
}

export function analyzeResume(mapping: ResumeMapping): ResumeEditorInsights {
  const score = scoreResume(mapping);
  return {
    counts: countResumeContent(mapping),
    pagination: estimateResumePages(mapping),
    score,
    issues: getResumeActionableIssues(mapping, 6, score),
  };
}
