import type { ResumeFontFamily, ResumePresentation, ResumeSectionId } from '../data/resumesApi';
import {
  originalTemplateLook,
  sourceFontStack,
  type OriginalTemplateLook,
} from '../source/originalTemplate';
import {
  mixWithWhite,
  resolveTemplateDesign,
  type ResumeTemplateSpec,
  type TemplateDates,
  type TemplateEntry,
  type TemplateHeader,
  type TemplateHeading,
  type TemplateLayout,
} from './templateCatalog';

/**
 * What the live page draws for one template: the `--rs-*` variables the
 * original-look stylesheet already understands, the `--rt-*` extras, and the
 * structural choices the markup needs (side panel, header, dates, entries).
 */
export interface TemplatePageLook extends Omit<OriginalTemplateLook, 'dateAlign'> {
  vars: Record<`--rs-${string}` | `--rt-${string}`, string>;
  dates: TemplateDates;
  layout: TemplateLayout;
  header: TemplateHeader;
  /** Absent for "Your original", which draws its own heading. */
  heading?: TemplateHeading | undefined;
  entry: TemplateEntry;
  sidebar: readonly ResumeSectionId[];
  headerAlign?: 'left' | 'center' | 'right' | undefined;
}

const FAMILY_STACKS: Record<ResumeFontFamily, string> = {
  serif: 'Georgia, Cambria, "Times New Roman", serif',
  sans: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Arial, sans-serif',
  mono: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Courier New", monospace',
};
const CASES = { upper: 'uppercase', title: 'capitalize', asis: 'none' } as const;
const RULES: Partial<Record<TemplateHeading, string>> = {
  rule: '1px solid',
  double: '3px double',
  dashed: '1px dashed',
};

const pt = (value: number) => `${value}pt`;
const em = (value: number) => `${value}em`;

export function catalogTemplateLook(
  spec: ResumeTemplateSpec,
  presentation: ResumePresentation | undefined,
): TemplatePageLook {
  const d = resolveTemplateDesign(spec, presentation);
  const bodyFont = d.bodyFace
    ? (sourceFontStack(d.bodyFace, d.bodyFamily) ?? FAMILY_STACKS[d.bodyFamily])
    : FAMILY_STACKS[d.bodyFamily];
  const displayFont = d.displayFace
    ? (sourceFontStack(d.displayFace, d.displayFamily) ?? FAMILY_STACKS[d.displayFamily])
    : FAMILY_STACKS[d.displayFamily];
  const rule = RULES[d.heading];
  const vars: TemplatePageLook['vars'] = {
    '--rs-body-size': pt(d.bodySize),
    '--rs-meta-size': pt(d.metaSize),
    '--rs-heading-size': pt(d.headingSize),
    '--rs-name-size': pt(d.nameSize),
    '--rs-heading-weight': d.heading === 'ornament' ? '600' : '700',
    '--rs-heading-case': CASES[d.headingCase],
    '--rs-name-case': d.nameCase === 'upper' ? 'uppercase' : 'none',
    '--rs-text': d.colors.text,
    '--rs-meta': d.colors.muted,
    '--rs-heading-color': d.colors.heading,
    '--rs-name-color': d.colors.name,
    '--rs-rule': rule ? `${rule} ${d.colors.rule}` : '0',
    '--rs-bullet': JSON.stringify(d.bullet),
    '--rs-meta-style': d.metaItalic ? 'italic' : 'normal',
    '--rs-line': String(d.lineSpacing),
    '--rs-margin': `${d.marginInches}in`,
    '--rs-body-font': bodyFont,
    '--rs-heading-font': displayFont,
    '--rs-name-font': displayFont,
    '--rt-accent': d.colors.accent,
    '--rt-rule-color': d.colors.rule,
    '--rt-tint': mixWithWhite(d.colors.accent, 0.12),
    '--rt-heading-tracking': em(d.headingTracking),
    '--rt-heading-style': d.headingItalic ? 'italic' : 'normal',
    '--rt-name-tracking': em(d.nameTracking),
    '--rt-name-weight': String(d.nameWeight),
    '--rt-panel': d.colors.panel ?? 'transparent',
    '--rt-panel-text': d.colors.panelText,
    '--rt-panel-muted': d.colors.panelMuted,
    '--rt-panel-rule': d.colors.panelRule,
    // On a solid panel headings and markers turn white; on a tint they keep their colour.
    '--rt-panel-heading':
      d.colors.panel && d.colors.panelText === '#ffffff' ? '#ffffff' : d.colors.heading,
    '--rt-panel-accent':
      d.colors.panel && d.colors.panelText === '#ffffff' ? '#ffffff' : d.colors.accent,
  };
  return {
    vars,
    bodyFont,
    contactSeparator: d.separator,
    contactOrder: d.contactOrder,
    headingStyle:
      d.heading === 'rule' || d.heading === 'double' || d.heading === 'dashed'
        ? 'rule'
        : d.heading === 'bar' || d.heading === 'box'
          ? 'accent'
          : 'plain',
    dates: d.dates,
    layout: d.layout,
    header: d.header,
    heading: d.heading,
    entry: d.entry,
    sidebar: d.sidebar,
    headerAlign: d.headerAlign,
  };
}

/** "Your original" in the same shape: one column, its own heading and dates. */
export function originalPageLook(presentation: ResumePresentation | undefined): TemplatePageLook {
  const look = originalTemplateLook(presentation);
  return {
    ...look,
    dates: look.dateAlign,
    layout: 'single',
    header: presentation?.headerAlignment === 'center' ? 'center' : 'left',
    entry: 'role-first',
    sidebar: [],
  };
}
