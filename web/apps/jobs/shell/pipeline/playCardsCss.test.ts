import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./playCards.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

describe('tracker table select boxes', () => {
  it('reach a 40px tap area on touch screens and phones without resizing the row', () => {
    const media = /@media \(pointer: coarse\), \(max-width: 639px\) \{([\s\S]*?)\n\}/.exec(css);
    expect(media).toBeTruthy();
    const body = media![1]!;
    const box = Number(/\.jobs-row-check > input \{[^}]*width:\s*([\d.]+)rem/.exec(body)?.[1]);
    const reach = Number(/\.jobs-row-check::after \{[^}]*inset:\s*-([\d.]+)rem/.exec(body)?.[1]);
    expect((box + 2 * reach) * 16).toBe(40);
    // An absolutely placed tap area: the column and row keep their size.
    expect(body).toMatch(/\.jobs-row-check::after \{[^}]*position:\s*absolute/);
  });
});
