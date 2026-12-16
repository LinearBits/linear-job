import type { WorkspaceFile } from './workspaceTypes';

interface Source {
  source: string;
  date: string;
  url: string;
  name?: string;
  inside?: string;
  export?: boolean;
}

interface Metadata {
  id: number;
  label: string;
  section: string;
  sub: string;
  path: string;
  date: string;
  fmt: string;
  sources: Source[];
  pages?: number;
  kind?: string;
  check?: string;
  review?: boolean;
  combined?: boolean;
  equivalent?: boolean;
  packet?: boolean;
  shared?: number;
  members?: number[];
  parent?: number;
  span?: string;
  start?: number;
  repeat?: number;
  priorPath?: string;
  previousLabel?: string;
  recordYear?: string;
  recordDate?: string;
  topic?: string;
  keywords?: string;
  note?: string;
  sender?: string;
  subject?: string;
  body?: string;
  attached?: number[];
}

interface ExportData {
  records: Metadata[];
  originals: Metadata[];
  special: Record<string, number[]>;
  guide: [string, string][];
  blocked?: string;
  clinical?: number;
  stats?: { records: number; originals: number; combined: number };
}

export interface Entry {
  file: WorkspaceFile;
  meta?: Metadata;
  label: string;
  section: string;
  sub: string;
  fmt: string;
  date: string;
  year: string;
  search: string;
}

interface Collection {
  name: string;
  rows: Entry[];
  category?: boolean;
}

export interface Catalog {
  collections: Map<string, Collection>;
  byId: Map<number, Entry>;
  shortcuts: string[];
  guide: [string, string][];
  exports: WorkspaceFile[];
  blocked: string | undefined;
  report: WorkspaceFile | undefined;
  stats: ExportData['stats'];
  localSources: Map<string, WorkspaceFile>;
}

export function filename(file: WorkspaceFile) {
  return file.path.slice(file.path.lastIndexOf('/') + 1);
}

// Make a form number, date or name searchable with or without punctuation.
function fold(value: string) {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function describe(file: WorkspaceFile, meta?: Metadata): Entry {
  const folders = file.path.split('/').slice(0, -1);
  const label = meta?.label || filename(file);
  const section = meta?.section || folders[0] || 'Workspace';
  const sub = meta?.sub || folders.slice(1).join('/');
  const fmt = meta?.fmt || filename(file).split('.').slice(1).at(-1)?.toUpperCase() || 'File';
  const date = meta?.recordDate || meta?.date || file.modified.slice(0, 10);
  const year = meta?.recordYear || date.slice(0, 4);
  const search = fold(
    [
      file.path,
      label,
      section,
      sub,
      fmt,
      date,
      year,
      meta?.date,
      meta?.kind,
      meta?.topic,
      meta?.note,
      meta?.keywords,
      meta?.priorPath,
      meta?.previousLabel,
      meta?.sender,
      meta?.subject,
      meta?.body,
      ...(meta?.sources.flatMap((s) => [s.name, s.source, s.date]) ?? []),
    ].join(' '),
  );
  return { file, ...(meta && { meta }), label, section, sub, fmt, date, year, search };
}

function newest(a: Entry, b: Entry) {
  return b.date.localeCompare(a.date) || a.label.localeCompare(b.label, 'en', { numeric: true });
}

export function rawFiles(files: WorkspaceFile[]) {
  return files.map((file) => describe(file)).sort(newest);
}

// Read only the JSON catalog and literal navigation labels. Never evaluate the
// archive's scripts or use saved file URLs to fetch anything.
export function parseCatalog(html: string, index: WorkspaceFile, files: WorkspaceFile[]): Catalog {
  const json = html.match(/<script\b[^>]*\bid=["']records["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!json) throw new Error('Missing record index');
  const data: ExportData = JSON.parse(json);
  const root = index.path.slice(0, index.path.lastIndexOf('/') + 1);
  const paths = new Map(files.map((f) => [f.path.normalize(), f]));
  const localSources = new Map<string, WorkspaceFile>();
  const byId = new Map<number, Entry>();
  for (const item of [...data.records, ...data.originals]) {
    const file = paths.get((root + item.path).normalize());
    if (!file || !Number.isInteger(item.id) || byId.has(item.id) || !Array.isArray(item.sources)) {
      throw new Error('Record index does not match the archive');
    }
    byId.set(item.id, describe(file, item));
    for (const source of item.sources) {
      if (!root || !source.url?.startsWith('file:///')) continue;
      try {
        const pathname = decodeURIComponent(new URL(source.url).pathname).normalize();
        // Only the full path inside the archived records folder can match.
        // Never fetch a local URL or substitute a same-named file elsewhere.
        const offset = pathname.lastIndexOf('/' + root.normalize());
        if (offset < 0) continue;
        const original = paths.get(pathname.slice(offset + 1));
        if (original) localSources.set(source.url, original);
      } catch {
        // Keep malformed legacy paths available as plain text.
      }
    }
  }
  const entries = (ids: number[]) =>
    ids.map((id) => {
      const item = byId.get(id);
      if (!item) throw new Error('Missing record reference');
      return item;
    });
  const active = entries(data.records.map((item) => item.id)).sort(newest);
  const collections = new Map<string, Collection>([['all', { name: 'All records', rows: active }]]);
  const nav = html.match(/const collections=\[(.*?)\];/)?.[1] ?? '';
  const aliases = new Map(
    Array.from(nav.matchAll(/\['([^']+)','([^']+)'/g), (m) => [m[2]!, m[1]!]),
  );
  for (const [name, ids] of Object.entries(data.special)) {
    collections.set(aliases.get(name) ?? name, { name, rows: entries(ids).sort(newest) });
  }
  collections.set('emails', { name: 'Emails', rows: active.filter((item) => item.fmt === 'EML') });
  for (const name of [...new Set(active.map((item) => item.section))].sort()) {
    collections.set('category-' + name.slice(0, 2), {
      name,
      category: true,
      rows: active.filter((item) => item.section === name),
    });
  }
  const quick = html.match(/for\(const x of \[(.*?)\]\)quick\(x,x\)/)?.[1] ?? '';
  return {
    collections,
    stats: data.stats,
    localSources,
    byId,
    shortcuts: Array.from(quick.matchAll(/'([^']+)'/g), (m) => m[1]!),
    guide: data.guide,
    blocked: data.blocked,
    report: data.clinical === undefined ? undefined : byId.get(data.clinical)?.file,
    exports: files.filter(
      (f) => f.path.startsWith(root) && /^[^/]+\.csv$/i.test(f.path.slice(root.length)),
    ),
  };
}

export interface Filters {
  search: string;
  year: string;
  format: string;
  source: string;
}

export const clear: Filters = { search: '', year: '', format: '', source: '' };

export function matchRows(filters: Filters, catalog?: Catalog) {
  const { year, format, source, search } = filters;
  const words = search.split(/\s+/).map(fold).filter(Boolean);
  const eligible = (item: Entry) =>
    (!year || item.year === year) &&
    (!format || item.fmt === format) &&
    (!source || item.meta?.sources.some((s) => s.source === source));

  return (item: Entry) => {
    const related = [item];
    for (const id of item.meta?.members ?? []) {
      const part = catalog?.byId.get(id);
      if (part) related.push(part);
    }
    return (
      related.some(eligible) && words.every((word) => related.some((r) => r.search.includes(word)))
    );
  };
}

export function groupRows(rows: Entry[], mode: string) {
  const groups = new Map<string, Entry[]>();
  for (const row of rows) {
    const name =
      mode === 'Year'
        ? row.year
        : mode === 'Format'
          ? row.fmt
          : mode === 'Folder'
            ? row.sub.split('/')[0] || row.section
            : mode === 'Subfolder'
              ? row.sub || row.section
              : row.section;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(row);
  }
  return Array.from(groups).sort(([a], [b]) =>
    mode === 'Year' ? b.localeCompare(a) : a.localeCompare(b, 'en', { numeric: true }),
  );
}
