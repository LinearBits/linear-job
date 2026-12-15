export type XmlEvent =
  | {
      readonly kind: 'open';
      readonly name: string;
      readonly attrs: Readonly<Record<string, string>>;
      readonly selfClosing: boolean;
    }
  | { readonly kind: 'close'; readonly name: string }
  | { readonly kind: 'text'; readonly value: string };

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const name = match[1];
    if (name) attrs[name] = decodeEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

/**
 * A forgiving pull scanner for the well-formed XML inside office documents.
 * Comments, processing instructions, and doctype declarations are skipped, and
 * CDATA is reported as text. Entity references are never expanded beyond the
 * predefined and numeric ones, so a crafted document cannot balloon.
 */
export function* scanXml(xml: string): Generator<XmlEvent> {
  const pattern =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  for (const match of xml.matchAll(pattern)) {
    const [, cdata, closing, name, attrs, selfClosing, text] = match;
    if (cdata !== undefined) yield { kind: 'text', value: cdata };
    else if (text !== undefined) yield { kind: 'text', value: decodeEntities(text) };
    else if (name !== undefined) {
      if (closing) yield { kind: 'close', name };
      else
        yield {
          kind: 'open',
          name,
          attrs: parseAttrs(attrs ?? ''),
          selfClosing: selfClosing === '/',
        };
    }
  }
}
