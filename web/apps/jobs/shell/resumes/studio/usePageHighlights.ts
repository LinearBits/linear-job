import { useEffect, useState, type RefObject } from 'react';
import { termPattern } from '../coach/resumeCoach';

const KEYWORD_HIGHLIGHT = 'resume-studio-keyword';
const SCAN_HIGHLIGHT = 'resume-studio-scan';
const REPEAT_HIGHLIGHT = 'resume-studio-repeat';

// Numbers a recruiter's eye lands on: 40%, $2.1M, 3x, 120k, 10,000+.
const METRIC = /(?:[$€£]\s?)?\d[\d,.]*\s?(?:%|x|k|m|b|\+|ms|s\b)?/gi;

type HighlightRegistry = {
  set: (name: string, value: unknown) => void;
  delete: (name: string) => void;
};

function registry(): HighlightRegistry | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  const Ctor = (globalThis as { Highlight?: unknown }).Highlight;
  return css?.highlights && typeof Ctor === 'function' ? css.highlights : null;
}

/** Whether this browser can paint the highlight lenses (keywords, scan, repeats). */
export function pageHighlightsSupported(): boolean {
  return registry() !== null;
}

function textNodes(root: Element): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node as Text).data.trim()) nodes.push(node as Text);
  }
  return nodes;
}

function rangesFor(nodes: readonly Text[], patterns: readonly RegExp[]): Range[] {
  const ranges: Range[] = [];
  const compiled = patterns.map((pattern) => ({
    isMetric: pattern === METRIC,
    global: pattern.flags.includes('g') ? pattern : new RegExp(pattern.source, `${pattern.flags}g`),
  }));
  for (const node of nodes) {
    for (const { isMetric, global } of compiled) {
      for (const match of node.data.matchAll(global)) {
        if (match.index === undefined || !match[0].trim()) continue;
        // termPattern captures the boundary character in group 1; skip it.
        const lead = match[1] && !isMetric ? match[1].length : 0;
        const range = document.createRange();
        range.setStart(node, match.index + lead);
        range.setEnd(node, match.index + match[0].length);
        ranges.push(range);
      }
    }
  }
  return ranges;
}

/**
 * Paints lenses on the live page with the CSS Custom Highlight API — no
 * template markup changes: the target job's keywords, the recruiter scan's
 * numbers, and overused words. Returns whether the browser supports it (the
 * lens bar says so when it doesn't).
 */
export function usePageHighlights(
  rootRef: RefObject<HTMLElement | null>,
  {
    keywords,
    scan,
    repeats = null,
    revision,
  }: {
    keywords: readonly string[] | null;
    scan: boolean;
    repeats?: readonly string[] | null;
    revision: unknown;
  },
): boolean {
  const [supported] = useState(() => registry() !== null);

  useEffect(() => {
    const highlights = registry();
    const root = rootRef.current;
    if (!highlights || !root) return;
    const HighlightCtor = (globalThis as unknown as { Highlight: new (...r: Range[]) => unknown })
      .Highlight;
    const frame = window.requestAnimationFrame(() => {
      const page = root.querySelector('.resume-template') ?? root;
      const nodes = textNodes(page);
      if (keywords && keywords.length) {
        const ranges = rangesFor(
          nodes,
          keywords.map((keyword) => termPattern(keyword)),
        );
        highlights.set(KEYWORD_HIGHLIGHT, new HighlightCtor(...ranges));
      } else {
        highlights.delete(KEYWORD_HIGHLIGHT);
      }
      if (scan) highlights.set(SCAN_HIGHLIGHT, new HighlightCtor(...rangesFor(nodes, [METRIC])));
      else highlights.delete(SCAN_HIGHLIGHT);
      if (repeats && repeats.length) {
        const ranges = rangesFor(
          nodes,
          repeats.map((word) => termPattern(word)),
        );
        highlights.set(REPEAT_HIGHLIGHT, new HighlightCtor(...ranges));
      } else {
        highlights.delete(REPEAT_HIGHLIGHT);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [keywords, repeats, revision, rootRef, scan]);

  useEffect(
    () => () => {
      const highlights = registry();
      highlights?.delete(KEYWORD_HIGHLIGHT);
      highlights?.delete(SCAN_HIGHLIGHT);
      highlights?.delete(REPEAT_HIGHLIGHT);
    },
    [],
  );

  return supported;
}

/**
 * How many US Letter pages the rendered template fills, measured from the
 * page itself (height ÷ width × 8.5⁄11, so the zoom level doesn't matter).
 */
export function usePageCount(rootRef: RefObject<HTMLElement | null>, revision: unknown): number {
  const [pages, setPages] = useState(1);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let observer: ResizeObserver | null = null;
    const frame = window.requestAnimationFrame(() => {
      const page = root.querySelector<HTMLElement>('.resume-template');
      if (!page) return;
      const measure = () => {
        const rect = page.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pageHeight = (rect.width * 11) / 8.5;
        setPages(Math.max(1, Math.round((rect.height / pageHeight) * 100) / 100));
      };
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure);
        observer.observe(page);
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [revision, rootRef]);
  return pages;
}
