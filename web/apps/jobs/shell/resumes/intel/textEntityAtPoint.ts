import { findEntitySpans } from '@jobs/shell/jobs/data/skillSpans';

export interface TextEntityHit {
  kind: 'skill' | 'title';
  key: string;
  /** Where the term sits on screen (viewport coordinates). */
  rect: DOMRect;
}

type CaretDocument = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

function caretAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
  const caret = doc as CaretDocument;
  const position = caret.caretPositionFromPoint?.(x, y);
  if (position) return { node: position.offsetNode, offset: position.offset };
  const range = caret.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/**
 * The skill or job title under the pointer in plain résumé text, found from
 * the text itself — the page keeps no markup for it, so editable text stays
 * untouched. Null over blank space, over terms the page already marks
 * (`[data-entity]`), and outside `root`.
 */
export function textEntityAtPoint(root: HTMLElement, x: number, y: number): TextEntityHit | null {
  const doc = root.ownerDocument;
  const caret = caretAt(doc, x, y);
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE || !root.contains(caret.node)) return null;
  const parent = caret.node.parentElement;
  if (!parent || parent.closest('[data-entity], [data-xray-diagnostics]')) return null;
  const text = (caret.node as Text).data;
  const span = findEntitySpans(text).find(
    ({ start, end }) => caret.offset >= start && caret.offset <= end,
  );
  if (!span) return null;
  const range = doc.createRange();
  range.setStart(caret.node, span.start);
  range.setEnd(caret.node, span.end);
  // The caret APIs answer with the nearest position even over blank space,
  // so the pointer must be on the term's own glyph boxes.
  const rect = Array.from(range.getClientRects()).find(
    (box) => x >= box.left - 1 && x <= box.right + 1 && y >= box.top - 1 && y <= box.bottom + 1,
  );
  return rect ? { kind: span.kind, key: span.key, rect } : null;
}
