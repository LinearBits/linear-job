import type { WorkspaceFile } from './workspaceTypes';

export type GuideDestination =
  | { file: WorkspaceFile; anchor?: string }
  | { folder: WorkspaceFile[] }
  | { url: string };

/** Local links are lookups in this manifest only. No original path reaches the network. */
export function guideDestination(
  files: WorkspaceFile[],
  file: WorkspaceFile,
  href: string,
): GuideDestination | undefined {
  const raw = href.trim();
  if (!raw || raw.startsWith('//') || raw.includes('\\')) return;
  try {
    const base = 'file:///' + file.path.split('/').map(encodeURIComponent).join('/');
    const url = new URL(raw, base);
    if (url.username || url.password) return;
    if (url.protocol === 'https:') return { url: url.href };
    if (url.protocol !== 'file:' || url.host) return;
    const path = decodeURIComponent(url.pathname).normalize('NFC');
    const anchor = decodeURIComponent(url.hash.slice(1));
    // Browser bookmark exports have absolute file URLs on the old machine.
    // Prefer the longest matching manifest path (a basename may also exist at the root).
    const absolute = raw.startsWith('/') || /^file:/i.test(raw);
    let match: WorkspaceFile | undefined;
    for (const candidate of files) {
      const suffix = '/' + candidate.path.normalize('NFC');
      if (absolute ? path.endsWith(suffix) : path === suffix) {
        if (!match || candidate.path.length > match.path.length) match = candidate;
      }
    }
    if (match) return anchor ? { file: match, anchor } : { file: match };
    const prefix = path.slice(1).replace(/\/$/, '') + '/';
    const folder = files.filter((candidate) => candidate.path.normalize('NFC').startsWith(prefix));
    if (folder.length) return { folder };
  } catch {
    // A malformed link should not hide the rest of the guide.
  }
  return undefined;
}

/**
 * A template in a separate document keeps the input inert even during parsing.
 * Never attach these nodes to the page. Only text and selected fields are read.
 */
export function parseGuide(html: string): DocumentFragment {
  const template = document.implementation.createHTMLDocument().createElement('template');
  template.innerHTML = html;
  const root = template.content;
  root
    .querySelectorAll(
      'script,style,noscript,iframe,object,embed,svg,math,template,link,meta,title,base,img,video,audio',
    )
    .forEach((node) => node.remove());
  return root;
}

export function guideText(node: Node | null) {
  return node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

function fold(value: string) {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();
}

export function matchText(query: string) {
  const words = fold(query).split(/\s+/);
  return (value: string) => {
    const text = fold(value);
    return words.every((word) => text.includes(word));
  };
}

// Netscape bookmarks omit many closing tags. Use document order so nested
// folders and their links work across different HTML parsers.
function bookmarks(root: DocumentFragment) {
  const doc = root.ownerDocument;
  const groups = doc.createElement('div');
  let group = doc.createElement('section');
  groups.append(group);
  root.querySelectorAll('h3, a[href]').forEach((node) => {
    if (node.localName === 'h3') {
      group = doc.createElement('section');
      groups.append(group);
    }
    group.append(node);
  });
  groups.className = 'bookmarks';
  return groups;
}

export function readGuide(html: string, files: WorkspaceFile[], file: WorkspaceFile) {
  const source = parseGuide(html);
  const links = new Map<Element, GuideDestination>();
  source.querySelectorAll('a[href]').forEach((el) => {
    const destination = guideDestination(files, file, el.getAttribute('href') ?? '');
    if (destination) links.set(el, destination);
  });

  const shortcuts = Array.from(source.querySelectorAll('.jumpList a[href]'));
  const main = source.querySelector('main');
  const body = main ?? bookmarks(source);
  const intro = source.querySelector('.landing .intro, header:not([class])');
  if (intro && !body.contains(intro)) body.prepend(intro);
  const sectionLabel = guideText(body.querySelector('.sectionButton'));
  const labels = Array.from(body.querySelectorAll('.tabs a'), guideText);
  const panels = Array.from(body.querySelectorAll('[data-view]'));
  // Replace the old controls and hidden messages with Jobs controls.
  body
    .querySelectorAll('.tabs,.toolrow,.emptyState,.sectionButton,[data-empty],.count')
    .forEach((el) => el.remove());
  panels.forEach((panel) => panel.removeAttribute('hidden'));
  return { body, panels, labels, links, shortcuts, sectionLabel };
}

export type Guide = ReturnType<typeof readGuide>;

const itemSelector = 'details.entry,.chunk .row,[data-item],.bookmarks a';
const groupSelector = 'details.chunk,details.group,details.job-status,.bookmarks section';

export function guideItems(scope: Element) {
  const items = Array.from(scope.querySelectorAll(itemSelector));
  const groups = Array.from(scope.querySelectorAll(groupSelector));
  const labels = Array.from(scope.querySelectorAll('.tag'));
  const fields = Array.from(scope.querySelectorAll('select[data-filter]'), (select) => ({
    key: select.getAttribute('data-filter') ?? '',
    label: select.getAttribute('aria-label') ?? 'Filter',
    options: Array.from(select.querySelectorAll('option'), (option) => ({
      value: option.getAttribute('value') ?? guideText(option),
      label: guideText(option),
    })),
  }));
  return { items, groups, labels, fields };
}

export function filterGuide(
  index: ReturnType<typeof guideItems>,
  query: string,
  filters: Record<string, string>,
) {
  const match = matchText(query);
  const hidden = new Set<Element>();
  const counts = new Map<Element, number>();
  for (const item of index.items) {
    const group = item.closest(groupSelector);
    const heading = group?.querySelector('summary,h3');
    const text = guideText(heading ?? null) + ' ' + guideText(item);
    const matchesFilters = Object.entries(filters).every(
      ([key, value]) =>
        !value ||
        item
          .getAttribute('data-' + key)
          ?.split(',')
          .includes(value),
    );
    if (!matchesFilters || !match(text)) hidden.add(item);
  }
  const visible = index.items.length - hidden.size;
  for (const group of index.groups) {
    const count = index.items.filter((item) => group.contains(item) && !hidden.has(item)).length;
    counts.set(group, count);
    if (!count) hidden.add(group);
  }
  for (const label of index.labels) {
    let entry = label.nextElementSibling;
    while (entry?.matches('.entry') && hidden.has(entry)) entry = entry.nextElementSibling;
    if (!entry?.matches('.entry')) hidden.add(label);
  }
  return { hidden, counts, visible };
}
