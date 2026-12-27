import type { ResumeSectionId } from '../data/resumesApi';
import type { CatalogTemplateId } from './templateCatalog';

export type TemplatePurpose =
  | 'one-page'
  | 'first-job'
  | 'career-change'
  | 'engineering'
  | 'leadership'
  | 'business'
  | 'research'
  | 'government'
  | 'creative'
  | 'long-history';

export const TEMPLATE_PURPOSES: readonly { id: TemplatePurpose; label: string }[] = [
  { id: 'one-page', label: 'Fitting one page' },
  { id: 'first-job', label: 'A first job' },
  { id: 'career-change', label: 'A career change' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'leadership', label: 'Leading people' },
  { id: 'business', label: 'Finance, law and business' },
  { id: 'research', label: 'Research and teaching' },
  { id: 'government', label: 'Government jobs' },
  { id: 'creative', label: 'Design and media' },
  { id: 'long-history', label: 'A long history' },
];

interface TemplateGuide {
  readonly bestFor: readonly TemplatePurpose[];
  /** What the structure means on the page. */
  readonly note?: string;
  /** Sections this design is meant to open with, after the summary. */
  readonly lead?: readonly ResumeSectionId[];
}

/** Who each design suits, for the gallery's filter, its search and its tip. */
export const TEMPLATE_GUIDE: Readonly<Record<CatalogTemplateId | 'original', TemplateGuide>> = {
  original: { bestFor: [] },
  classic: { bestFor: ['business', 'long-history'] },
  'classic-serif': { bestFor: ['business', 'long-history'], note: 'Name on every page' },
  ivy: { bestFor: ['business', 'first-job'], note: 'Harvard entries' },
  compact: { bestFor: ['one-page', 'long-history'] },
  executive: { bestFor: ['leadership', 'business'] },
  modern: { bestFor: ['engineering', 'career-change'] },
  minimal: { bestFor: ['creative', 'first-job'] },
  faang: { bestFor: ['engineering', 'one-page'], note: 'Split header' },
  academic: { bestFor: ['research', 'long-history'], note: 'Dates column' },
  product: { bestFor: ['creative'], note: 'Side panel' },
  editorial: { bestFor: ['creative'], note: 'Margin titles' },
  swiss: { bestFor: ['creative'], note: 'Margin titles' },
  slate: { bestFor: ['engineering', 'business'] },
  mono: { bestFor: ['engineering'] },
  atlas: { bestFor: ['leadership'], note: 'Side panel' },
  horizon: { bestFor: ['creative', 'leadership'], note: 'Header band' },
  timeline: { bestFor: ['long-history'], note: 'Timeline' },
  bold: { bestFor: ['creative', 'leadership'] },
  elegant: { bestFor: ['leadership', 'creative'] },
  cascade: { bestFor: ['creative'], note: 'Side panel' },
  briefing: { bestFor: ['leadership', 'one-page', 'business'], note: 'Split header' },
  graduate: { bestFor: ['first-job', 'one-page'], lead: ['education', 'projects'] },
  scholar: {
    bestFor: ['research', 'long-history'],
    note: 'Name on every page',
    lead: ['education', 'publications'],
  },
  federal: { bestFor: ['government', 'long-history'], note: 'Name on every page' },
  pivot: { bestFor: ['career-change', 'first-job'], lead: ['skills', 'projects'] },
  principal: { bestFor: ['engineering', 'one-page', 'long-history'], note: 'Split header' },
};

export const purposeLabel = (id: TemplatePurpose) =>
  TEMPLATE_PURPOSES.find((purpose) => purpose.id === id)?.label ?? '';

/** The order a design is meant for: the summary, its leading sections, then the rest as they are. */
export function leadingOrder(
  order: readonly ResumeSectionId[],
  lead: readonly ResumeSectionId[] | undefined,
): ResumeSectionId[] | null {
  if (!lead?.length) return null;
  const opening: ResumeSectionId[] = ['summary', ...lead];
  const next = [...opening, ...order.filter((section) => !opening.includes(section))];
  return next.every((section, index) => section === order[index]) ? null : next;
}
