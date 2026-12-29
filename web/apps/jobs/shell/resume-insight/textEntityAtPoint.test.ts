/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createTermFinder } from './terms';
import { textEntityAtPoint } from './textEntityAtPoint';

type CaretDoc = Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };

const { find } = createTermFinder({
  glossary: [{ term: 'ISO 20022', what: 'A payment message standard.', ask: [] }],
});
const nativeRects = Range.prototype.getClientRects;

/** A drawn page whose lines are split into one run per word; the caret sits in `word`. */
function drawn(lines: string[], word: string): { root: HTMLElement; ranges: string[] } {
  const root = document.createElement('div');
  root.innerHTML = `<div data-text-runs>${lines
    .map((line) =>
      line
        .split(/( )/)
        .map((run) => `<span>${run}</span>`)
        .join(''),
    )
    .join('<br>')}</div>`;
  document.body.append(root);
  const node = Array.from(root.querySelectorAll('span')).find((run) => run.textContent === word)!
    .firstChild as Text;
  (document as CaretDoc).caretRangeFromPoint = () => {
    const range = document.createRange();
    range.setStart(node, 1);
    return range;
  };
  const ranges: string[] = [];
  Range.prototype.getClientRects = function getClientRects() {
    ranges.push(this.toString());
    return [new DOMRect(10, 10, 20, 14), new DOMRect(34, 10, 40, 14)] as unknown as DOMRectList;
  };
  return { root, ranges };
}

afterEach(() => {
  document.body.innerHTML = '';
  Range.prototype.getClientRects = nativeRects;
  Reflect.deleteProperty(document, 'caretRangeFromPoint');
});

describe('textEntityAtPoint over a drawn page', () => {
  it('reads a term across the runs of its line and boxes all of it', () => {
    const { root, ranges } = drawn(['Built the ISO 20022 gateway'], '20022');
    const hit = textEntityAtPoint(root, 50, 16, find);
    expect(hit?.key).toBe('ISO 20022');
    expect(ranges).toEqual(['ISO 20022']);
    expect([hit?.rect.left, hit?.rect.right]).toEqual([10, 74]);
  });

  it('does not join the end of one line to the start of the next', () => {
    const { root } = drawn(['Certified in ISO', '20022 payments'], '20022');
    expect(textEntityAtPoint(root, 50, 16, find)).toBeNull();
  });

  it('judges a word by its line, not by its run', () => {
    const { root } = drawn(['Took the rest of the shift'], 'rest');
    expect(textEntityAtPoint(root, 50, 16, find)).toBeNull();
  });

  it('ignores the blank space beside a term', () => {
    const { root } = drawn(['Built the ISO 20022 gateway'], '20022');
    expect(textEntityAtPoint(root, 200, 16, find)).toBeNull();
  });

  it('leaves a term the page already marks to its own handler', () => {
    const { root } = drawn(['ISO 20022'], '20022');
    root.querySelector('[data-text-runs]')!.setAttribute('data-entity', 'skill');
    expect(textEntityAtPoint(root, 50, 16, find)).toBeNull();
  });
});
