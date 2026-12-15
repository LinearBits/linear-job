import { decodeEntities } from './xml';

const BLOCKS =
  'address|article|aside|blockquote|body|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|main|nav|ol|p|pre|section|summary|table|tbody|thead|tfoot|tr|ul';
const BLOCK_TAG_RE = new RegExp(`</?(?:${BLOCKS})\\b[^>]*>`, 'gi');

// Private-use markers: a block edge collapses with its neighbours, a rule leaves a gap.
const EDGE = String.fromCharCode(0xe000);
const RULE = String.fromCharCode(0xe001);
const EDGE_RUN = new RegExp(`[ \\t]*${EDGE}[\\s${EDGE}]*`, 'g');

function linkText(url: string, label: string): string {
  const text = label.replace(/<[^>]*>/g, '').trim();
  const target = url.trim();
  if (!target || /^(?:#|javascript:|data:|vbscript:)/i.test(target)) return text;
  const shown = /^mailto:/i.test(target) ? (target.slice(7).split('?')[0] ?? '') : target;
  return text && text !== shown ? `${text} (${shown})` : text || shown;
}

/**
 * Readable text of an HTML document without loading it into a live DOM:
 * scripts, styles, and comments go; each block or list item starts one new
 * line (a horizontal rule leaves a blank one); links keep their address next
 * to the label.
 */
export function htmlToText(html: string): string {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const marked = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<(script|style|noscript|template|svg|canvas|iframe|object|head)\b[\s\S]*?<\/\1\s*>/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .replace(
      /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi,
      (_whole, double: string | undefined, single: string | undefined, label: string) =>
        linkText(decodeEntities(double ?? single ?? ''), label),
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\b[^>]*>/gi, RULE)
    .replace(/<li\b[^>]*>/gi, `${EDGE}• `)
    .replace(/<\/li\s*>/gi, EDGE)
    .replace(/<(?:td|th)\b[^>]*>/gi, '\t')
    .replace(BLOCK_TAG_RE, EDGE)
    .replace(/<[^>]*>/g, '');
  return decodeEntities(marked)
    .replace(EDGE_RUN, '\n')
    .split(RULE)
    .join('\n\n')
    .replace(/\t+/g, '\t')
    .replace(/^\t|\t$/gm, '');
}
