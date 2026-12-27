import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) =>
  readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const design = read('./jobs-design.css');
const command = read('./jobs-command.css');

/** Every declaration block whose selector list names `selector` exactly. */
function blocksFor(css: string, selector: string): string[] {
  const blocks: string[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((part) => part.trim().replace(/\s+/g, ' '));
    if (selectors.includes(selector)) blocks.push(match[2]!);
  }
  return blocks;
}

describe('Jobs design tokens', () => {
  it('inherits the platform palette and focus ring on every preset', () => {
    expect(design).not.toMatch(/--(?:accent(?:-contrast|-bg)?|ring|mono)\s*:/);
    const hues = blocksFor(design, '.jobs-app [data-hue]').join('');
    expect(hues).toMatch(/--jh-solid:\s*var\(--accent\)/);
    expect(hues).toMatch(/--jh-on:\s*var\(--accent-contrast\)/);
    expect(hues).toMatch(/--jh-glow:\s*var\(--ring\)/);
  });

  it('pairs the filled danger action with its own contrasting ink', () => {
    const danger = blocksFor(design, '.jobs-app .jobs-btn-danger:hover:not(:disabled)').join('');
    expect(danger).toMatch(/background:\s*var\(--bad\)/);
    expect(danger).toMatch(/color:\s*var\(--bad-contrast\)/);
  });

  it('uses stronger metadata text on the selected result tint', () => {
    const search = read('../shell/hub/shared/jobSearch.css');
    expect(search).toMatch(/\.jobs-card--active\s*\{[^}]*--text-3:\s*var\(--text-2\)/);
    expect(blocksFor(search, '.jobs-app .jobs-filter-pill__count')).toHaveLength(1);
  });

  it('adds a slim, solid theme accent only to cards that opt in', () => {
    expect(blocksFor(design, ':where(.jobs-app .jobs-card)::before')).toHaveLength(0);
    const accent = blocksFor(design, ':where(.jobs-app .jobs-card--accent)::before');
    expect(accent).toHaveLength(1);
    expect(accent[0]).toMatch(/height:\s*2px;/);
    expect(accent[0]).toMatch(/background:\s*var\(--jh,\s*var\(--accent\)\);/);
    expect(accent[0]).not.toMatch(/gradient\(/);
  });

  it('mixes colours in oklab, never oklch (Learn neutrals have no hue and turn pink)', () => {
    expect(design).not.toMatch(/in oklch/);
    expect(command).not.toMatch(/in oklch/);
  });

  it('ships the shared loading, error and danger primitives', () => {
    expect(blocksFor(design, '.jobs-app .jobs-page-skeleton').join('')).toMatch(/animation/);
    expect(blocksFor(design, '.jobs-app .jobs-inline-error').join('')).toMatch(/var\(--bad\)/);
    expect(blocksFor(design, '.jobs-app .jobs-btn-danger').join('')).toMatch(/var\(--bad\)/);
  });
});

describe('chips', () => {
  const fit = read('../shell/pipeline/applications/applicationFit.css');

  it('keep readable text at 12px while the desktop root font is 90%', () => {
    for (const [css, selector] of [
      [design, ':where(.jobs-app .jobs-tag)'],
      [design, ':where(.jobs-app) button:where(.jobs-tag)'],
      [command, '.jobs-app .jobs-live'],
      [fit, '.jobs-app .ad-fit-badge'],
    ] as const) {
      expect(blocksFor(css, selector).join(''), selector).toMatch(/font-size:\s*max\(12px,/);
    }
  });

  it('give a chip that is a button or a link a 24px target', () => {
    expect(blocksFor(design, ':where(.jobs-app) button:where(.jobs-tag)').join('')).toMatch(
      /height:\s*max\(24px,/,
    );
    expect(blocksFor(design, ':where(.jobs-app) a:where(.jobs-tag)').join('')).toMatch(
      /min-height:\s*24px/,
    );
  });
});

describe('inline empty state', () => {
  it('drops its action under the text when the row is too narrow for both', () => {
    expect(blocksFor(design, ':where(.jobs-app .jobs-empty[data-inline])').join('')).toMatch(
      /flex-flow:\s*row wrap/,
    );
    expect(blocksFor(design, ':where(.jobs-app .jobs-empty__text)').join('')).toMatch(
      /flex:\s*1 1 12rem/,
    );
  });
});

describe('Home on a narrow page', () => {
  it('moves a recent job’s fit and stage under its title', () => {
    const home = read('../shell/dashboard/home.css');
    const narrow = [...home.matchAll(/@container jobs-home \(max-width: 32rem\) \{([\s\S]*?)\n\}/g)]
      .map((block) => block[1])
      .join('');
    expect(blocksFor(narrow, '.jobs-app .jobs-recent-job__link').join('')).toMatch(
      /flex-wrap:\s*wrap/,
    );
    expect(blocksFor(narrow, '.jobs-app .jobs-recent-job__text').join('')).toMatch(
      /flex-basis:\s*calc\(100% - 2\.125rem\)/,
    );
  });
});

describe('buttons', () => {
  it('draw a solid focus ring in the theme focus colour, not a faint hue glow', () => {
    for (const selector of [
      '.jobs-app .jobs-btn-soft:focus-visible',
      '.jobs-app .jobs-btn-hue:focus-visible',
    ]) {
      const block = blocksFor(command, selector).join('');
      expect(block).toMatch(/0 0 0 4px var\(--ring/);
      expect(block).not.toMatch(/--jh-glow/);
    }
  });
});
