import { isPlaceholderSource } from '../library/resumeSummary';
import {
  certList,
  type Resume,
  type ResumeMapping,
  type ResumeSourceLayout,
  type ResumeSourceStyle,
  type ResumeVectorStatus,
  type SourceLineRole,
} from '../data/resumesApi';
import { confidencePercent } from '../parseDiagnostics';
import { countLabel } from '@/lib/utils/plural';

/** How each role on the uploaded page is named and tinted in the X-ray. */
export const SOURCE_ROLES: readonly { id: SourceLineRole; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'headline', label: 'Headline' },
  { id: 'contact', label: 'Contact' },
  { id: 'heading', label: 'Section heading' },
  { id: 'entry', label: 'Role, place & dates' },
  { id: 'date', label: 'Dates' },
  { id: 'bullet', label: 'Bullet' },
  { id: 'body', label: 'Text' },
];

const SECTION_NAMES: Record<string, string> = {
  header: 'Header',
  summary: 'Summary',
  skills: 'Skills',
  experience: 'Experience',
  projects: 'Projects',
  education: 'Education',
  certifications: 'Certifications',
  awards: 'Awards',
  publications: 'Publications',
  languages: 'Languages',
  other: 'Not placed',
};

export function sourceSectionName(id: string | undefined): string {
  return (id && SECTION_NAMES[id]) || 'Not placed';
}

function pt(size: number | undefined): string {
  return size ? `${Math.round(size * 10) / 10} pt` : '';
}

function face(font: string | undefined, family: string | undefined): string {
  return font?.trim() || (family === 'serif' ? 'Serif' : family === 'mono' ? 'Monospace' : 'Sans');
}

/** A few plain phrases for a measured style: "Calibri 10.5 pt text", "rules under headings"… */
export function describeSourceStyle(style: ResumeSourceStyle): string[] {
  const parts: string[] = [];
  if (style.bodyFont || style.bodySize) {
    parts.push(`${face(style.bodyFont, style.bodyFamily)} ${pt(style.bodySize)} text`.trim());
  }
  if (style.headingFont || style.headingSize) {
    const traits = [
      style.headingBold === false ? '' : 'bold',
      style.headingCase === 'upper' ? 'capitals' : '',
    ].filter(Boolean);
    const sameFace = !style.headingFont || style.headingFont === style.bodyFont;
    parts.push(
      [sameFace ? '' : style.headingFont, pt(style.headingSize), ...traits, 'headings']
        .filter(Boolean)
        .join(' '),
    );
  }
  if (style.headingRule) parts.push('rules under headings');
  if (style.dateAlign === 'right') parts.push('dates on the right');
  if (style.columns === 2) parts.push('two columns');
  if (style.bulletGlyph) parts.push(`“${style.bulletGlyph}” bullets`);
  if (style.marginInches) parts.push(`${Math.round(style.marginInches * 100) / 100}″ margins`);
  return parts.slice(0, 6);
}

export type ImportStepState = 'done' | 'active' | 'warn' | 'skip';

export interface ImportStep {
  id: 'file' | 'text' | 'layout' | 'sections' | 'fields' | 'index' | 'design';
  title: string;
  state: ImportStepState;
  summary: string;
  details?: string[] | undefined;
}

export type SourceLayoutState = 'loading' | 'ready' | 'none' | 'error';

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatName(resume: Resume): string {
  const type = resume.contentType.toLowerCase();
  const name = resume.originalFilename.toLowerCase();
  if (type.includes('pdf') || name.endsWith('.pdf')) return 'PDF';
  if (type.includes('wordprocessingml') || name.endsWith('.docx')) return 'Word';
  if (name.endsWith('.odt')) return 'OpenDocument';
  if (name.endsWith('.rtf')) return 'Rich text';
  if (name.endsWith('.md') || name.endsWith('.markdown')) return 'Markdown';
  if (name.endsWith('.html') || name.endsWith('.htm')) return 'Web page';
  if (type.startsWith('text/') || name.endsWith('.txt')) return 'Plain text';
  return 'File';
}

/** Whether the résumé came from a file whose look can be measured. */
export function hasDesignSource(resume: Pick<Resume, 'contentType' | 'originalFilename'>): boolean {
  const type = resume.contentType.toLowerCase();
  const name = resume.originalFilename.toLowerCase();
  return (
    type.includes('pdf') ||
    type.includes('wordprocessingml') ||
    name.endsWith('.pdf') ||
    name.endsWith('.docx')
  );
}

/** What landed in the editable fields, counted. */
export function mappingCounts(mapping: ResumeMapping): string[] {
  const bullets =
    (mapping.experience ?? []).reduce((n, e) => n + (e.bullets?.length ?? 0), 0) +
    (mapping.projects ?? []).reduce((n, p) => n + (p.bullets?.length ?? 0), 0);
  const counts: [number, string, string?][] = [
    [(mapping.experience ?? []).length, 'role'],
    [bullets, 'bullet'],
    [(mapping.skills ?? []).length, 'skill'],
    [(mapping.projects ?? []).length, 'project'],
    [(mapping.education ?? []).length, 'school'],
    [certList(mapping.certifications).length, 'certification'],
  ];
  return counts.filter(([n]) => n > 0).map(([n, one, many]) => countLabel(n, one, many));
}

/**
 * The import, told as steps: what we received, how the text came out, what the
 * design measured, which sections were found, what filled the fields, whether
 * AI can search it, and how the page was rebuilt. Never names an engine.
 */
export function buildImportSteps({
  resume,
  mapping,
  layout,
  layoutState,
  vector,
  isGuest = false,
}: {
  resume: Resume;
  mapping: ResumeMapping;
  layout: ResumeSourceLayout | null;
  layoutState: SourceLayoutState;
  vector?: ResumeVectorStatus | null | undefined;
  isGuest?: boolean;
}): ImportStep[] {
  const diagnostics = resume.parseDiagnostics;
  const extraction = diagnostics?.extraction;
  const processing = resume.parseStatus === 'processing';
  const failed = resume.parseStatus === 'failed';
  const fromFile = !isPlaceholderSource(resume);
  const steps: ImportStep[] = [];

  const pages = layout?.pageCount || extraction?.metrics?.pageCount || 0;
  steps.push({
    id: 'file',
    title: fromFile ? 'Received your file' : 'Started from text',
    state: 'done',
    summary: fromFile
      ? [
          formatName(resume),
          formatBytes(resume.fileSizeBytes ?? extraction?.sizeBytes),
          pages ? countLabel(pages, 'page') : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : 'Typed or pasted — no file to read.',
    details: fromFile
      ? [
          resume.originalFilename,
          isGuest
            ? 'Kept on this device only.'
            : 'The original is stored unchanged — download it any time.',
        ]
      : undefined,
  });

  const lineCount = layout?.pages.reduce((n, page) => n + page.lines.length, 0) ?? 0;
  const characters = extraction?.metrics?.characters ?? extraction?.metrics?.chars;
  steps.push({
    id: 'text',
    title: 'Pulled out the text',
    state: failed ? 'warn' : extraction?.truncated ? 'warn' : 'done',
    summary: failed
      ? 'No readable text — a scan or image-only file?'
      : [
          lineCount ? countLabel(lineCount, 'line') : '',
          typeof characters === 'number' ? `${characters.toLocaleString()} characters` : '',
        ]
          .filter(Boolean)
          .join(' · ') || 'Every page read in order.',
    details: [
      ...(extraction?.truncated ? ['Only the first part of a very long file was read.'] : []),
      ...(extraction?.warnings ?? []).slice(0, 3),
    ],
  });

  const measured = layout ? describeSourceStyle(layout.style) : [];
  steps.push({
    id: 'layout',
    title: 'Measured the design',
    state:
      layoutState === 'loading'
        ? 'active'
        : layoutState === 'ready' && measured.length > 0
          ? 'done'
          : layoutState === 'error'
            ? 'warn'
            : 'skip',
    summary:
      layoutState === 'loading'
        ? 'Reading fonts, sizes and colours…'
        : layoutState === 'ready' && measured.length > 0
          ? measured.slice(0, 3).join(' · ')
          : layoutState === 'error'
            ? 'Couldn’t measure the design this time.'
            : isGuest
              ? mapping.presentation?.sourceStyle
                ? 'Your file’s design is kept; sign in to see how each line was read.'
                : 'Sign in to keep your file’s design.'
              : fromFile
                ? 'This format carries no page design to keep.'
                : 'No file, so nothing to measure.',
    details: layout ? [...measured.slice(3), ...layout.notes] : undefined,
  });

  const found = layout?.sections ?? [];
  // A heading the file repeats ("… Continued") names its section once.
  const foundNames = [...new Set(found.map((section) => sourceSectionName(section.id || 'other')))];
  const recognized = diagnostics?.diagnostics.recognizedSections ?? [];
  steps.push({
    id: 'sections',
    title: 'Found the sections',
    state: processing && found.length === 0 ? 'active' : 'done',
    summary:
      found.length > 0
        ? `${countLabel(found.length, 'heading')}: ${foundNames.slice(0, 4).join(', ')}${
            foundNames.length > 4 ? '…' : ''
          }`
        : recognized.length > 0
          ? `${countLabel(recognized.length, 'section')}: ${recognized.slice(0, 4).join(', ')}`
          : processing
            ? 'Looking for headings…'
            : 'Sections inferred from the text.',
    details: found.map(
      (section) =>
        `“${section.title}” → ${sourceSectionName(section.id || 'other')}${
          section.lines ? ` (${countLabel(section.lines, 'line')})` : ''
        }`,
    ),
  });

  const counts = mappingCounts(mapping);
  const missing = diagnostics?.diagnostics.missingFields ?? [];
  steps.push({
    id: 'fields',
    title: 'Filled the fields',
    state: processing
      ? 'active'
      : resume.parseStatus === 'needs_review' || failed
        ? 'warn'
        : 'done',
    summary: processing
      ? 'Reading roles, dates and bullets…'
      : counts.slice(0, 4).join(' · ') || 'Nothing to fill yet — add your details.',
    details: [
      ...(diagnostics
        ? [`${confidencePercent(diagnostics.diagnostics.confidence)}% sure of the fields`]
        : []),
      ...(missing.length > 0 ? [`Not found: ${missing.slice(0, 5).join(', ')}`] : []),
      ...(resume.parseStatus === 'needs_review' && resume.parseError ? [resume.parseError] : []),
    ],
  });

  const chunks = vector?.chunkCount ?? resume.chunkCount ?? 0;
  steps.push({
    id: 'index',
    title: 'Ready for AI',
    state: isGuest ? 'skip' : processing ? 'active' : chunks > 0 ? 'done' : 'skip',
    summary: isGuest
      ? 'Sign in so AI can search your résumé.'
      : processing
        ? 'Splitting it into searchable passages…'
        : chunks > 0
          ? `${countLabel(chunks, 'passage')} indexed — AI reads only the ones it needs`
          : 'Not indexed yet — it will be on the next save.',
    details:
      vector && vector.estimatedSavingsPercent > 0
        ? [`About ${Math.round(vector.estimatedSavingsPercent)}% fewer tokens per AI call.`]
        : undefined,
  });

  const original = mapping.templateId === 'original';
  steps.push({
    id: 'design',
    title: 'Rebuilt the page',
    state: original || !layout ? 'done' : 'warn',
    summary: original
      ? 'Drawn in your original look — every line still editable.'
      : layout
        ? 'You’re on another template now. Your original look is one click away.'
        : 'Drawn in a clean, ATS-safe template.',
  });

  return steps;
}
