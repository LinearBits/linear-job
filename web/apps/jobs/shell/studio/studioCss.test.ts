import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./studio.css', import.meta.url), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

interface Rule {
  selector: string;
  props: Map<string, string>;
  /** The enclosing `@media` / `@container` prelude, or '' at the top level. */
  at: string;
  order: number;
}

/** Every style rule in source order, with the at-rule it sits in (one level deep is enough here). */
function rules(source: string): Rule[] {
  const out: Rule[] = [];
  const stack: string[] = [];
  let buffer = '';
  let order = 0;
  for (const char of source) {
    if (char === '{') {
      stack.push(buffer.trim().replace(/\s+/g, ' '));
      buffer = '';
    } else if (char === '}') {
      const prelude = stack.pop() ?? '';
      if (!prelude.startsWith('@')) {
        const props = new Map<string, string>();
        for (const decl of buffer.split(';')) {
          const colon = decl.indexOf(':');
          if (colon > 0) props.set(decl.slice(0, colon).trim(), decl.slice(colon + 1).trim());
        }
        const at = stack.find((entry) => entry.startsWith('@')) ?? '';
        for (const selector of prelude.split(',')) {
          out.push({ selector: selector.trim(), props, at, order: order++ });
        }
      }
      buffer = '';
    } else {
      buffer += char;
    }
  }
  return out;
}

const all = rules(css);
const narrow = (rule: Rule) => /max-width/.test(rule.at);

function sizeOf(selector: string, prop: string, at: RegExp): string | undefined {
  return all
    .filter((rule) => rule.selector === selector && at.test(rule.at))
    .at(-1)
    ?.props.get(prop);
}

describe('studio phone overrides', () => {
  it('are never undone by an equal-specificity base rule declared after them', () => {
    const lost: string[] = [];
    for (const phone of all.filter(narrow)) {
      for (const base of all) {
        if (base.at || base.selector !== phone.selector || base.order < phone.order) continue;
        for (const prop of phone.props.keys()) {
          if (base.props.has(prop)) lost.push(`${phone.selector} { ${prop} } in ${phone.at}`);
        }
      }
    }
    expect(lost).toEqual([]);
  });

  it('moves the switcher into the drawer on phones and keeps compact icon buttons', () => {
    expect(css).toMatch(
      /@container jobs-topbar \(max-width: 639px\) \{\s*\.jobs-app \.jobs-topbar\[data-mode='full'\] \.jobs-topbar-btn--drawer \{\s*display: inline-flex;/,
    );
    expect(css).not.toMatch(/\.jobs-footer|\.jobs-dock|\.jobs-tree-trail|\.jobs-topbar-cluster/);
    const iconButton = '.jobs-app .jobs-topbar-btn--icon';
    expect(sizeOf(iconButton, 'width', /^$/)).toBe('var(--studio-control-h, 2rem)');
    expect(sizeOf(iconButton, 'width', /pointer: coarse/)).toBe('var(--studio-target-h, 2.75rem)');
  });

  it('keeps the current page icon visible when it replaces the drawer icon', () => {
    const icon = '.jobs-topbar-page-icon';
    expect(sizeOf(`.jobs-app ${icon}`, 'display', /max-width: 479px/)).toBe('block');
    expect(
      all.filter(
        (rule) =>
          narrow(rule) && rule.selector.endsWith(icon) && rule.props.get('display') === 'none',
      ),
    ).toEqual([]);
  });

  it('keeps the tab row scrollable and every page disclosure available on phones', () => {
    const row = '.jobs-app .jobs-topbar-pages';
    const phone = /max-width: 639px/;
    expect(sizeOf(row, 'overflow-x', /^$/)).toBe('auto');
    expect(sizeOf(row, 'min-width', /^$/)).toBe('0');
    expect(sizeOf(row, 'overflow-x', phone)).toBeUndefined();
    expect(sizeOf(row, 'min-width', phone)).toBeUndefined();
    const hidden = all
      .filter((rule) => phone.test(rule.at) && rule.props.get('display') === 'none')
      .map((rule) => rule.selector);
    expect(hidden.join('\n')).not.toContain('.jobs-topbar-split__more');

    const disclosure = '.jobs-app .jobs-topbar-split .jobs-topbar-split__more > .jobs-filter-pill';
    expect(sizeOf(disclosure, 'width', /pointer: coarse/)).toBe('var(--studio-target-h, 2.75rem)');
    expect(sizeOf(disclosure, 'height', /pointer: coarse/)).toBe('var(--studio-target-h, 2.75rem)');
  });
});
