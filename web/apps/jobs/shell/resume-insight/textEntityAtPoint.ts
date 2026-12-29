import type { TermFinder } from './terms';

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

interface Line {
  text: string;
  /** Each text node of the line, and where it starts in `text`. */
  runs: { node: Text; start: number }[];
}

/**
 * The line of text around `node`. Drawn documents may split a line into runs,
 * even one per word; their container says so with `data-text-runs` and ends
 * each line with a `<br>`. Anywhere else a text node stands alone.
 */
function lineAround(node: Text): Line {
  const container = node.parentElement?.closest('[data-text-runs]');
  const nodes = [node];
  if (container) {
    const walk = (step: 'previousNode' | 'nextNode', add: (text: Text) => void) => {
      const walker = node.ownerDocument.createTreeWalker(container);
      walker.currentNode = node;
      for (let at = walker[step](); at && at.nodeName !== 'BR'; at = walker[step]()) {
        if (at.nodeType === Node.TEXT_NODE) add(at as Text);
      }
    };
    walk('previousNode', (text) => nodes.unshift(text));
    walk('nextNode', (text) => nodes.push(text));
  }
  let text = '';
  const runs = nodes.map((run) => {
    const start = text.length;
    text += run.data;
    return { node: run, start };
  });
  return { text, runs };
}

function positionIn(line: Line, index: number, end: boolean): [Text, number] {
  const run =
    line.runs.findLast(({ start }) => (end ? start < index : start <= index)) ?? line.runs[0]!;
  return [run.node, index - run.start];
}

/** The box around every piece of a term that shares a row with the piece at `y`. */
function rowBox(rects: DOMRect[], y: number): DOMRect {
  const row = rects.filter((box) => y >= box.top - 1 && y <= box.bottom + 1);
  const left = Math.min(...row.map((box) => box.left));
  const top = Math.min(...row.map((box) => box.top));
  const right = Math.max(...row.map((box) => box.right));
  const bottom = Math.max(...row.map((box) => box.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

/**
 * The skill or job title under the pointer in plain résumé text, found from
 * the text itself — the page keeps no markup for it, so editable text stays
 * untouched. Null over blank space, over terms the page already marks
 * (`[data-entity]`), and outside `root`.
 */
export function textEntityAtPoint(
  root: HTMLElement,
  x: number,
  y: number,
  find: TermFinder['find'],
): TextEntityHit | null {
  const doc = root.ownerDocument;
  const caret = caretAt(doc, x, y);
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE || !root.contains(caret.node)) return null;
  const parent = caret.node.parentElement;
  if (!parent || parent.closest('[data-entity], [data-xray-diagnostics]')) return null;
  const line = lineAround(caret.node as Text);
  const offset = caret.offset + (line.runs.find((run) => run.node === caret.node)?.start ?? 0);
  const span = find(line.text).find(({ start, end }) => offset >= start && offset <= end);
  if (!span) return null;
  const range = doc.createRange();
  range.setStart(...positionIn(line, span.start, false));
  range.setEnd(...positionIn(line, span.end, true));
  const rects = Array.from(range.getClientRects());
  // The caret APIs answer with the nearest position even over blank space,
  // so the pointer must be on the term's own glyph boxes.
  const hit = rects.some(
    (box) => x >= box.left - 1 && x <= box.right + 1 && y >= box.top - 1 && y <= box.bottom + 1,
  );
  return hit ? { kind: span.kind, key: span.key, rect: rowBox(rects, y) } : null;
}
