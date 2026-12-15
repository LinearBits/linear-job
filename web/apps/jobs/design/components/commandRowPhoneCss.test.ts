import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../styles/jobs-command.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

/** Declarations of every block whose selector list names `selector`, in source order. */
function blocksFor(selector: string): string[] {
  const blocks: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((part) => part.trim().replace(/\s+/g, ' '));
    if (selectors.includes(selector)) blocks.push(match[2]!);
  }
  return blocks;
}

const rem = (block: string, prop: string) =>
  Number(new RegExp(`${prop}:\\s*(-?[\\d.]+)rem`).exec(block)?.[1] ?? NaN);

describe('command row on phones', () => {
  it('fades the edge of a sideways row that hides more pills or tabs', () => {
    expect(blocksFor('.jobs-app [data-scroll-edges]').join('')).toMatch(/mask-image:/);
    expect(blocksFor(".jobs-app [data-scroll-edges~='end']").join('')).toMatch(/--jobs-fade-end/);
    expect(blocksFor(".jobs-app [data-scroll-edges~='start']").join('')).toMatch(
      /--jobs-fade-start/,
    );
  });

  it('gives stat pills a 40px tap area inside the row padding', () => {
    const pill = rem(blocksFor('.jobs-app .jobs-stat').join(''), 'height');
    const hit = blocksFor('.jobs-app .jobs-cmd > .jobs-stats > .jobs-stat::after').join('');
    const reach = Number(/inset:\s*-([\d.]+)rem/.exec(hit)?.[1]);
    expect((pill + 2 * reach) * 16).toBe(40);
    // The row pads that far, so its scroller does not clip the tap area.
    const row = blocksFor('.jobs-app .jobs-cmd > .jobs-stats').join('');
    expect(row).toMatch(new RegExp(`padding:\\s*${reach}rem`));
  });

  it('gives view switch buttons a 40px tap area', () => {
    const btn = rem(blocksFor('.jobs-app .jobs-cmd .jobs-seg .jobs-seg__btn').join(''), 'height');
    const hit = blocksFor('.jobs-app .jobs-cmd .jobs-seg .jobs-seg__btn::after').join('');
    const reach = Number(/inset:\s*-([\d.]+)rem/.exec(hit)?.[1]);
    expect((btn + 2 * reach) * 16).toBe(40);
  });
});
