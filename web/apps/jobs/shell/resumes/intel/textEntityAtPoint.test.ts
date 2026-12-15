/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { textEntityAtPoint } from './textEntityAtPoint';

type CaretDoc = Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };

function setup(text: string, offset: number, box: { left: number; right: number } | null) {
  const root = document.createElement('div');
  const bullet = document.createElement('li');
  bullet.textContent = text;
  root.appendChild(bullet);
  document.body.appendChild(root);
  const node = bullet.firstChild as Text;
  (document as CaretDoc).caretRangeFromPoint = () => {
    const range = document.createRange();
    range.setStart(node, offset);
    return range;
  };
  Range.prototype.getClientRects = function getClientRects() {
    const rects = box ? [new DOMRect(box.left, 10, box.right - box.left, 14)] : [];
    return rects as unknown as DOMRectList;
  };
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
  Reflect.deleteProperty(document, 'caretRangeFromPoint');
});

describe('textEntityAtPoint', () => {
  it('finds the skill under the pointer inside plain text', () => {
    const root = setup('Built Kafka, Kinesis Firehose, and Lambda pipelines', 8, {
      left: 40,
      right: 80,
    });
    expect(textEntityAtPoint(root, 60, 16)).toMatchObject({ kind: 'skill', key: 'Kafka' });
  });

  it('ignores blank space next to a term and words that are not terms', () => {
    const near = setup('Built Kafka pipelines', 8, { left: 40, right: 80 });
    expect(textEntityAtPoint(near, 200, 16)).toBeNull();
    document.body.innerHTML = '';
    const plain = setup('Built reliable pipelines', 8, { left: 40, right: 80 });
    expect(textEntityAtPoint(plain, 60, 16)).toBeNull();
  });

  it('leaves terms the page already marks to their own handler', () => {
    const root = setup('Kafka', 2, { left: 0, right: 40 });
    root.querySelector('li')!.setAttribute('data-entity', 'skill');
    expect(textEntityAtPoint(root, 20, 16)).toBeNull();
  });
});
