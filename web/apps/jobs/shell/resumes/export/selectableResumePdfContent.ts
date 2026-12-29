import type { ResumeCertificationEntry, ResumeMapping, ResumeSectionId } from '../data/resumesApi';
import type { TemplateDates } from '../templates/templateCatalog';
import { BULLET_GLYPHS } from '../sectionBullets';
import {
  ALIGNMENTS,
  MAX_BULLETS_PER_ENTRY,
  MAX_TITLE_LENGTH,
  SECTION_IDS,
  SECTION_TITLES,
  createContentBudget,
  enumValue,
  inlineText,
  limitedArray,
  populatedBlocks,
  resolveSectionOrder,
  resolveSelectableResumePdfTheme,
  safeCertification,
  visibleSkillCategory,
  winAnsiGlyph,
  type SelectableResumeContent,
  type SelectableResumeEntry,
  type SelectableResumeParagraph,
  type SelectableResumeSection,
} from './selectableResumePdfTheme';

export {
  LINE_HEIGHT_MULTIPLIERS,
  MAX_PAGES,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  SECTION_GAPS,
  containsNonWinAnsi,
  inlineText,
  marginPoints,
  pdfSafeText,
  resolveSelectableResumePdfTheme,
  winAnsiGlyph,
  type SelectableResumeContent,
  type SelectableResumeEntry,
  type SelectableResumeParagraph,
  type SelectableResumePdfTheme,
  type SelectableResumeSection,
} from './selectableResumePdfTheme';

export function createSelectableResumeContent(mapping: ResumeMapping): SelectableResumeContent {
  const safeMapping = mapping ?? ({} as ResumeMapping);
  const presentation = safeMapping.presentation;
  const theme = resolveSelectableResumePdfTheme(safeMapping);
  const budget = createContentBudget();
  const contact = safeMapping.contact ?? {
    name: '',
    email: '',
    phone: '',
    location: '',
    links: [],
  };
  const hidden = new Set(
    limitedArray<unknown>(presentation?.hiddenSections, SECTION_IDS.length).filter(
      (id): id is ResumeSectionId =>
        typeof id === 'string' && SECTION_IDS.includes(id as ResumeSectionId),
    ),
  );
  const sectionTitles = Object.fromEntries(
    SECTION_IDS.map((section) => [
      section,
      budget.takeInline(presentation?.sectionTitles?.[section], MAX_TITLE_LENGTH) ||
        budget.takeLiteral(SECTION_TITLES[section]),
    ]),
  ) as Record<ResumeSectionId, string>;
  const alignmentFor = (section: ResumeSectionId) =>
    enumValue(presentation?.sectionAlignments?.[section], ALIGNMENTS, 'left');
  // Every template is hand-set: "a | b" meta lines joined by the template's
  // (or the file's) separator, category skill lines, one contact line in the
  // template's order, and dates flush right, inline, or in a column of their own.
  const original = theme.source;
  const design = theme.design;
  const separator = winAnsiGlyph(original?.separator ?? design?.separator, '|');
  const metaSeparator = ` ${separator} `;
  const datePlacement: TemplateDates = original
    ? original.datesRight
      ? 'right'
      : 'inline'
    : (design?.dates ?? 'right');
  const datesApart = (id: ResumeSectionId) =>
    datePlacement !== 'inline' && alignmentFor(id) === 'left';
  const companyFirst = design?.entry === 'company-first';
  const nameUpper = original ? original.nameUpper : design?.nameCase === 'upper';
  const rawName = budget.takeInline(contact.name, 500) || budget.takeLiteral('Your Name');
  const headerName = nameUpper ? rawName.toUpperCase() : rawName;
  const headerHeadline = budget.takeInline(contact.headline, 500);
  const headerTagline = budget.takeInline(contact.tagline, 1_000);
  const contactOrder: string[] = original?.contactOrder.length
    ? [...original.contactOrder]
    : [...(design?.contactOrder ?? ['email', 'phone', 'location', 'links'])];
  for (const field of ['email', 'phone', 'location', 'links']) {
    if (!contactOrder.includes(field)) contactOrder.push(field);
  }
  const linkValues = limitedArray<unknown>(contact.links, 100)
    .map((value) => inlineText(value, 2_000))
    .filter(Boolean);
  const fieldValue = (field: string) =>
    field === 'email' || field === 'phone' || field === 'location'
      ? [inlineText(contact[field], 1_000)]
      : field === 'links'
        ? linkValues
        : [];
  const contactItems = contactOrder
    .flatMap(fieldValue)
    .filter(Boolean)
    .map((item) => budget.takeInline(item, 2_000))
    .filter(Boolean);
  const headerContact = contactItems.join(metaSeparator);

  const sections = new Map<ResumeSectionId, SelectableResumeSection>();
  const addSection = (
    id: ResumeSectionId,
    blocks: Array<SelectableResumeEntry | SelectableResumeParagraph | undefined>,
  ) => {
    const contentBlocks = populatedBlocks(blocks);
    if (hidden.has(id) || contentBlocks.length === 0) return;
    const style = presentation?.sectionBulletStyles?.[id];
    const glyph = style && BULLET_GLYPHS[style];
    sections.set(id, {
      id,
      ...(typeof glyph === 'string' ? { bulletGlyph: glyph } : {}),
      title: sectionTitles[id],
      alignment: alignmentFor(id),
      blocks: contentBlocks,
    });
  };
  const join = (parts: string[]) => parts.filter(Boolean).join(metaSeparator);

  if (!hidden.has('summary') && budget.claimBlock()) {
    addSection('summary', [{ kind: 'paragraph', text: budget.takeText(safeMapping.summary) }]);
  }

  if (!hidden.has('skills') && budget.claimBlock()) {
    // One "Category: a, b, c" line per category; uncategorised skills share a plain line.
    const lines = new Map<string, { category: string; names: string[] }>();
    for (const skill of limitedArray<ResumeMapping['skills'][number]>(safeMapping.skills)) {
      const name = inlineText(skill?.name);
      if (!name) continue;
      const category = visibleSkillCategory(skill?.category);
      const key = category.toLowerCase();
      const line = lines.get(key) ?? { category, names: [] };
      line.names.push(name);
      lines.set(key, line);
    }
    const blocks: SelectableResumeParagraph[] = [];
    for (const { category, names } of lines.values()) {
      if (blocks.length > 0 && !budget.claimBlock()) break;
      const lead = category ? budget.takeInline(`${category}:`) : '';
      const text = budget.takeInline(names.join(', '));
      if (!text) break;
      blocks.push({ kind: 'paragraph', text, lead });
    }
    addSection('skills', blocks);
  }

  if (!hidden.has('experience')) {
    const blocks: SelectableResumeEntry[] = [];
    for (const entry of limitedArray<ResumeMapping['experience'][number]>(safeMapping.experience)) {
      if (!budget.claimBlock()) break;
      const role = inlineText(entry?.role);
      const company = inlineText(entry?.company);
      const location = inlineText(entry?.location);
      const start = inlineText(entry?.start);
      const end = inlineText(entry?.end) || (entry?.current !== false && start ? 'Present' : '');
      const bullets: string[] = [];
      for (const bullet of limitedArray<{ text?: unknown }>(
        entry?.bullets,
        MAX_BULLETS_PER_ENTRY,
      )) {
        if (!budget.claimBlock()) break;
        const text = budget.takeText(bullet?.text);
        if (text) bullets.push(text);
      }
      const dates = [start, end].filter(Boolean).join(' - ');
      const apart = datesApart('experience') ? budget.takeInline(dates) : '';
      if (companyFirst && company) {
        // Harvard: the firm and its place, then the role with its dates.
        blocks.push({
          kind: 'entry',
          primary: budget.takeInline(company),
          ...(location ? { aside: budget.takeInline(location) } : {}),
          subtitle: budget.takeInline(join([role, apart ? '' : dates])),
          ...(apart ? { dates: apart } : {}),
          bullets,
        });
        continue;
      }
      // Role on its own line, then "Company | Location | Start - End" —
      // or the dates apart, flush right or in their own column.
      blocks.push({
        kind: 'entry',
        primary: budget.takeInline(role || company || location),
        meta: budget.takeInline(
          join([role ? company : '', role || company ? location : '', apart ? '' : dates]),
        ),
        ...(apart ? { dates: apart } : {}),
        bullets,
      });
    }
    addSection('experience', blocks);
  }

  if (!hidden.has('projects')) {
    const blocks: SelectableResumeEntry[] = [];
    for (const project of limitedArray<ResumeMapping['projects'][number]>(safeMapping.projects)) {
      if (!budget.claimBlock()) break;
      const bullets: string[] = [];
      for (const bullet of limitedArray<{ text?: unknown }>(
        project?.bullets,
        MAX_BULLETS_PER_ENTRY,
      )) {
        if (!budget.claimBlock()) break;
        const text = budget.takeText(bullet?.text);
        if (text) bullets.push(text);
      }
      const tags = limitedArray<unknown>(project?.tags, 100)
        .map((tag) => inlineText(tag, 200))
        .filter(Boolean)
        .join(', ');
      // "Name | Role", then a grey "link | tag, tag" line.
      blocks.push({
        kind: 'entry',
        primary: budget.takeInline(join([inlineText(project?.name), inlineText(project?.role)])),
        meta: budget.takeInline(join([inlineText(project?.link), tags])),
        bullets,
      });
    }
    addSection('projects', blocks);
  }

  if (!hidden.has('education')) {
    const blocks: Array<SelectableResumeEntry | SelectableResumeParagraph> = [];
    for (const entry of limitedArray<ResumeMapping['education'][number]>(safeMapping.education)) {
      if (!budget.claimBlock()) break;
      const degree = inlineText(entry?.degree);
      const school = inlineText(entry?.school);
      const location = inlineText(entry?.location);
      const years = [inlineText(entry?.start), inlineText(entry?.end)].filter(Boolean).join(' - ');
      const apart = datesApart('education') ? budget.takeInline(years) : '';
      if (companyFirst && school) {
        blocks.push({
          kind: 'entry',
          primary: budget.takeInline(school),
          ...(location ? { aside: budget.takeInline(location) } : {}),
          subtitle: budget.takeInline(join([degree, apart ? '' : years])),
          ...(apart ? { dates: apart } : {}),
          detail: budget.takeText(entry?.details),
          bullets: [],
        });
        continue;
      }
      // One line: bold degree, then "| School | Location | Year".
      blocks.push({
        kind: 'paragraph',
        lead: budget.takeInline(degree),
        leadSeparator: metaSeparator,
        text: budget.takeInline(join([school, location, apart ? '' : years])),
        detail: budget.takeText(entry?.details),
        ...(apart ? { dates: apart } : {}),
      });
    }
    addSection('education', blocks);
  }

  if (!hidden.has('certifications')) {
    const blocks: SelectableResumeEntry[] = [];
    for (const value of limitedArray<ResumeCertificationEntry>(safeMapping.certifications)) {
      if (!budget.claimBlock()) break;
      const certification = safeCertification(value);
      blocks.push({
        kind: 'entry',
        primary: budget.takeInline(certification.name),
        meta: budget.takeInline(join([certification.issuer, certification.date])),
        detail: budget.takeInline(certification.url),
        bullets: [],
      });
    }
    addSection('certifications', blocks);
  }

  const addStringListSection = (id: ResumeSectionId, values: unknown) => {
    if (hidden.has(id)) return;
    const blocks: SelectableResumeParagraph[] = [];
    for (const value of limitedArray<unknown>(values)) {
      if (!budget.claimBlock()) break;
      const text = budget.takeText(value);
      if (text) blocks.push({ kind: 'paragraph', text, bullet: true });
    }
    addSection(id, blocks);
  };
  addStringListSection('awards', safeMapping.awards);
  addStringListSection('publications', safeMapping.publications);
  addStringListSection('languages', safeMapping.languages);

  return {
    theme,
    header: {
      name: headerName,
      headline: headerHeadline,
      tagline: headerTagline,
      contact: headerContact,
      links: '',
      alignment: theme.headerAlignment,
      contactItems,
    },
    sections: resolveSectionOrder(presentation?.sectionOrder)
      .map((id) => sections.get(id))
      .filter((section): section is SelectableResumeSection => Boolean(section)),
  };
}
