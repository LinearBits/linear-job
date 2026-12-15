import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./jobs-command.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

/** Every declaration block whose selector list names `selector` exactly. */
function blocksFor(selector: string): string[] {
  const blocks: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((part) => part.trim().replace(/\s+/g, ' '));
    if (selectors.includes(selector)) blocks.push(match[2]!);
  }
  return blocks;
}

describe('match deck game card styles', () => {
  it('moves the card off the edge on a swipe', () => {
    expect(blocksFor(".jobs-app .jobs-game-card[data-fly='right']").join('')).toMatch(
      /translateX\(130%\)/,
    );
  });

  it('clips the swiped card sideways so the page never scrolls horizontally', () => {
    const game = blocksFor('.jobs-app .jobs-game').join('');
    expect(game).toMatch(/overflow-x:\s*clip/);
    // `hidden` would turn the vertical axis into a scroller too.
    expect(game).not.toMatch(/overflow(-x)?:\s*hidden/);
  });
});
