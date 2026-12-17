import type { JobsSettingsEntry } from './settingsIndex';

/** Lowercase, accents stripped, punctuation collapsed to spaces. */
export function normalizeSettingsText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
}

function wordPrefix(text: string, term: string): boolean {
  return text.startsWith(term) || text.includes(` ${term}`);
}

/** Relevance score for `entry` against `query`; 0 when any word misses. */
export function scoreSetting(entry: JobsSettingsEntry, query: string): number {
  const q = normalizeSettingsText(query);
  if (!q) return 0;
  const label = normalizeSettingsText(entry.label);
  const section = normalizeSettingsText(entry.section);
  const page = normalizeSettingsText(entry.page);
  const rest = normalizeSettingsText(`${entry.hint ?? ''} ${entry.keywords ?? ''}`);
  let score = label === q ? 100 : label.startsWith(q) ? 70 : label.includes(q) ? 40 : 0;
  for (const term of q.split(' ')) {
    if (wordPrefix(label, term)) score += 12;
    else if (label.includes(term)) score += 6;
    else if (wordPrefix(section, term)) score += 5;
    else if (wordPrefix(page, term)) score += 4;
    else if (rest.includes(term)) score += 2;
    else return 0;
  }
  return score;
}

/** Entries matching every word of `query`, highest ranked first. */
export function searchSettings(
  entries: readonly JobsSettingsEntry[],
  query: string,
): JobsSettingsEntry[] {
  return entries
    .map((entry, index) => ({ entry, index, score: scoreSetting(entry, query) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.entry);
}

/** Destination URL for a settings entry, carrying `?find=` when focusable. */
export function settingHref(entry: JobsSettingsEntry): string {
  if (!entry.focusable) return entry.to;
  const [base = entry.to, hash = ''] = entry.to.split('#', 2);
  const sep = base.includes('?') ? '&' : '?';
  const query = `find=${encodeURIComponent(entry.label)}`;
  return `${base}${sep}${query}${hash ? `#${hash}` : ''}`;
}

export interface SettingsPageGroup {
  readonly page: string;
  readonly to: string;
  readonly sections: readonly {
    readonly title: string;
    readonly entries: readonly JobsSettingsEntry[];
  }[];
}

/** Entries grouped by page and section, preserving catalog order. */
export function groupSettings(entries: readonly JobsSettingsEntry[]): SettingsPageGroup[] {
  const pages = new Map<string, { to: string; sections: Map<string, JobsSettingsEntry[]> }>();
  for (const entry of entries) {
    let page = pages.get(entry.page);
    if (!page) {
      page = { to: entry.to.split(/[?#]/, 1)[0] ?? entry.to, sections: new Map() };
      pages.set(entry.page, page);
    }
    const list = page.sections.get(entry.section);
    if (list) list.push(entry);
    else page.sections.set(entry.section, [entry]);
  }
  return [...pages.entries()].map(([title, group]) => ({
    page: title,
    to: group.to,
    sections: [...group.sections.entries()].map(([section, list]) => ({
      title: section,
      entries: list,
    })),
  }));
}

/** Merged `[start, end)` character spans matching any term in `query`. */
export function matchRanges(text: string, query: string): [number, number][] {
  const terms = normalizeSettingsText(query).split(' ').filter(Boolean);
  if (terms.length === 0) return [];
  const lower = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (const term of terms) {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(term, from);
      if (at === -1) break;
      ranges.push([at, at + term.length]);
      from = at + term.length;
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}
