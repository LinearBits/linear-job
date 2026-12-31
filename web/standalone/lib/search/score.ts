import type { SearchDocument, SearchFacets } from './types';

/** Title tie-break shared by every ranked list; `localeCompare` re-resolves the locale per call. */
export const titleCollator = new Intl.Collator();

const NON_ASCII = /[^\u0020-\u007e]/;

/** Lowercase, with accents dropped so "resume" finds "Résumé" and the other way around. */
function foldSearchText(value: string): string {
  const lower = value.toLowerCase();
  return NON_ASCII.test(lower) ? lower.normalize('NFD').replace(/\p{M}/gu, '') : lower;
}

/** Strip non-alphanumeric chars for punctuation-free matching (two-sum ↔ twosum). */
export function compactSearchText(value: string): string {
  return foldSearchText(value).replace(/[^a-z0-9]/g, '');
}

export function parseSearchTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

type FieldBlob = {
  title: string;
  subtitle: string;
  id: string;
  compactId: string;
  keywords: string;
  text: string;
  compactText: string;
  compactTitle: string;
  compactKeywords: string;
};

function fieldBlob(doc: SearchDocument): FieldBlob {
  const title = foldSearchText(doc.title);
  const subtitle = foldSearchText(doc.subtitle ?? '');
  const id = doc.id.toLowerCase();
  const keywords = foldSearchText((doc.keywords ?? []).join(' '));
  const text = `${title} ${subtitle} ${id} ${keywords}`;
  const compactTitle = compactSearchText(title);
  const compactSubtitle = subtitle ? compactSearchText(subtitle) : '';
  const compactId = compactSearchText(id);
  const compactKeywords = keywords ? compactSearchText(keywords) : '';
  const compactText = `${compactTitle}${compactSubtitle}${compactId}${compactKeywords}`;
  return {
    title,
    subtitle,
    id,
    compactId,
    keywords,
    text,
    compactText,
    compactTitle,
    compactKeywords,
  };
}

/** Lowercase+compacted title, for callers that rank on exact title hits. */
export function compactDocumentTitle(doc: SearchDocument): string {
  return fieldBlob(doc).compactTitle;
}

function compactTerms(terms: string[]): string[] {
  return terms.map(compactSearchText);
}

/**
 * Multi-term AND score. Higher is better. Returns 0 when any term fails to match.
 * Weights: title prefix > title contains > compact title > subtitle/keywords/id.
 */
export function scoreDocument(doc: SearchDocument, terms: string[]): number {
  if (terms.length === 0) return 1;
  const folded = terms.map(foldSearchText);
  const fields = fieldBlob(doc);
  const compacted = compactTerms(terms);
  let score = 0;

  for (let index = 0; index < terms.length; index += 1) {
    const term = folded[index]!;
    // `c++` and `c#` compact to `c`. A one-character compact token matches almost every doc.
    const compactTerm = compacted[index]!.length >= 2 ? compacted[index]! : '';
    const textMatch = fields.text.includes(term);
    const compactMatch = compactTerm.length >= 2 && fields.compactText.includes(compactTerm);
    if (!textMatch && !compactMatch) return 0;

    if (fields.title.startsWith(term)) score += 8;
    else if (fields.title.includes(term)) score += 4;
    else if (compactTerm && fields.compactTitle.startsWith(compactTerm)) score += 6;
    else if (compactTerm && fields.compactTitle.includes(compactTerm)) score += 2;

    if (fields.subtitle === term) score += 3;
    else if (fields.subtitle.includes(term)) score += 1;

    if (fields.id.includes(term) || (compactTerm && fields.compactId.includes(compactTerm)))
      score += 1;

    if (
      fields.keywords.includes(term) ||
      (compactTerm && fields.compactKeywords.includes(compactTerm))
    )
      score += 2;
  }

  return score;
}

export function documentMatchesFacets(doc: SearchDocument, facets?: SearchFacets): boolean {
  if (!facets) return true;
  const f = doc.facets;
  if (facets.difficulty) {
    if (!f?.difficulty || f.difficulty.toLowerCase() !== facets.difficulty.toLowerCase())
      return false;
  }
  if (facets.track) {
    if (!f?.track || f.track.toLowerCase() !== facets.track.toLowerCase()) return false;
  }
  if (facets.tag) {
    const needle = facets.tag.toLowerCase();
    if (f?.tag?.toLowerCase() === needle) return true;
    // Lowercase each keyword as it is tested, rather than materialising a
    // lowercased copy of every keyword for every document in the index.
    const keywords = doc.keywords ?? [];
    let hit = false;
    for (const keyword of keywords) {
      const tag = keyword.toLowerCase();
      if (tag === needle || tag.includes(needle)) {
        hit = true;
        break;
      }
    }
    if (!hit) return false;
  }
  if (facets.categoryId) {
    if (!f?.categoryId || f.categoryId !== facets.categoryId) return false;
  }
  return true;
}

type ParsedQuery = { terms: string[]; compacted: string[] };

function parsedQuery(query: string): ParsedQuery | null {
  const needle = foldSearchText(query.trim());
  const terms = needle ? parseSearchTerms(needle) : [];
  return terms.length > 0 ? { terms, compacted: terms.map(compactSearchText) } : null;
}

/** Case-insensitive substring match across fields. */
export function matchesSearchFields(query: string, ...fields: (string | undefined)[]): boolean {
  const parsed = parsedQuery(query);
  if (!parsed) return true;
  const blob = fields.map((f) => foldSearchText(f?.trim() ?? '')).join(' ');
  const compactBlob = compactSearchText(blob);
  const { terms, compacted } = parsed;
  for (let index = 0; index < terms.length; index += 1) {
    const term = terms[index]!;
    const compactTerm = compacted[index]!.length >= 2 ? compacted[index]! : '';
    if (!(blob.includes(term) || (compactTerm.length >= 2 && compactBlob.includes(compactTerm))))
      return false;
  }
  return true;
}
