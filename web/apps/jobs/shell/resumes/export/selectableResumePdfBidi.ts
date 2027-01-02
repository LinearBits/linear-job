const ARABIC_CHAR_RE = /\p{Script=Arabic}/u;
const STRONG_LTR_RE =
  /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const DIGIT_RE = /[0-9\u0660-\u0669]/;
const ARABIC_PUNCT_RE = /[،؛؟ـ]/u;

const MIRROR_PAIRS: Readonly<Record<string, string>> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
  '«': '»',
  '»': '«',
  '‹': '›',
  '›': '‹',
};

type DirClass = 'R' | 'L' | 'N';

export interface BidiRun {
  text: string;
  isRtl: boolean;
  useArabicFont: boolean;
}

function charDirClass(ch: string): DirClass {
  if (ARABIC_CHAR_RE.test(ch) && !/[\u0660-\u0669]/.test(ch)) return 'R';
  if (STRONG_LTR_RE.test(ch)) return 'L';
  return 'N';
}

function hasStrongArabic(text: string): boolean {
  for (const ch of text) {
    if (charDirClass(ch) === 'R') return true;
  }
  return false;
}

export function isBaseRtlParagraph(text: string): boolean {
  for (const ch of text) {
    const cls = charDirClass(ch);
    if (cls === 'R') return true;
    if (cls === 'L') return false;
  }
  return false;
}

function mirrorPairedPunctuation(text: string): string {
  let out = '';
  for (const ch of text) {
    out += MIRROR_PAIRS[ch] ?? ch;
  }
  return out;
}

/**
 * Splits a single line into visually left-to-right ordered PDF runs following
 * UBA base paragraph direction and neutral/punctuation resolution:
 * - Strong RTL phrases (`\p{Script=Arabic}` + internal combining marks/spaces) keep Arabic shaping inside Cairo.
 * - Arabic punctuation (`،`, `؛`, `؟`, etc.) stays with Cairo font and separates adjacent Arabic clauses cleanly in RTL order.
 * - Embedded LTR words/numbers (`React`, `Go`, `2026`) retain internal LTR character order inside RTL lines.
 */
export function buildBidiVisualRuns(text: string): BidiRun[] {
  if (!hasStrongArabic(text)) {
    return [{ text, isRtl: false, useArabicFont: false }];
  }

  const baseRtl = isBaseRtlParagraph(text);
  const rawTokens: { text: string; kind: 'R' | 'L' | 'N' }[] = [];

  // Tokenize into:
  // 1) Arabic letter words + internal spaces between purely Arabic words inside a single clause
  // 2) Arabic punctuation/tatweel
  // 3) LTR words / digits (keeping internal spaces between consecutive LTR words)
  // 4) Other neutral spans (ASCII spaces/punctuation)
  const tokenRe =
    /(\p{Script=Arabic}[\p{Script=Arabic}\p{M}\u200c\u200d]*(?: +(?=\p{Script=Arabic}[\p{Script=Arabic}\p{M}\u200c\u200d]*)\p{Script=Arabic}[\p{Script=Arabic}\p{M}\u200c\u200d]*)*|[،؛؟]+|[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}0-9][\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}0-9._+/:#-]*(?: +(?=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}0-9])[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}0-9._+/:#-]*)*|\s+|[^\p{Script=Arabic}\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}0-9\s،؛؟]+)/gu;

  for (const m of text.matchAll(tokenRe)) {
    const part = m[0]!;
    if (!part) continue;
    if (ARABIC_CHAR_RE.test(part) && !ARABIC_PUNCT_RE.test(part) && !DIGIT_RE.test(part[0]!)) {
      rawTokens.push({ text: part, kind: 'R' });
    } else if (STRONG_LTR_RE.test(part) || DIGIT_RE.test(part[0]!)) {
      rawTokens.push({ text: part, kind: 'L' });
    } else {
      rawTokens.push({ text: part, kind: 'N' });
    }
  }

  // Assign UBA embedding levels per token: base L=0, base R=1.
  const baseLevel = baseRtl ? 1 : 0;
  const levels = rawTokens.map((tok, i): number => {
    if (tok.kind === 'R') return 1;
    if (tok.kind === 'L') return baseRtl ? 2 : 0;
    // Neutral N: resolve against enclosing strong directions (UBA N1/N2).
    let prevDir: 'R' | 'L' = baseRtl ? 'R' : 'L';
    for (let j = i - 1; j >= 0; j--) {
      if (rawTokens[j]!.kind !== 'N') {
        prevDir = rawTokens[j]!.kind as 'R' | 'L';
        break;
      }
    }
    let nextDir: 'R' | 'L' = baseRtl ? 'R' : 'L';
    for (let j = i + 1; j < rawTokens.length; j++) {
      if (rawTokens[j]!.kind !== 'N') {
        nextDir = rawTokens[j]!.kind as 'R' | 'L';
        break;
      }
    }
    if (prevDir === 'R' && nextDir === 'R') return 1;
    if (prevDir === 'L' && nextDir === 'L' && !baseRtl) return 0;
    // Spaces/neutrals between L tokens in an RTL paragraph stay level 2 ONLY if both neighbors are L;
    // spaces between R and L resolve to baseLevel (1).
    if (baseRtl && prevDir === 'L' && nextDir === 'L') return 2;
    return baseLevel;
  });

  const runs: BidiRun[] = rawTokens.map((tok, idx) => {
    const level = levels[idx]!;
    const isRtl = level % 2 === 1;
    const display = isRtl && tok.kind === 'N' ? mirrorPairedPunctuation(tok.text) : tok.text;
    const useArabicFont =
      tok.kind === 'R' || ARABIC_PUNCT_RE.test(display) || ARABIC_CHAR_RE.test(display);
    return { text: display, isRtl, useArabicFont };
  });

  // UBA L2 visual reordering by level (from max level down to 1):
  const maxLevel = Math.max(...levels, 0);
  const order = rawTokens.map((_, idx) => idx);
  for (let lvl = maxLevel; lvl >= 1; lvl--) {
    let i = 0;
    while (i < order.length) {
      if (levels[order[i]!]! >= lvl) {
        let j = i;
        while (j + 1 < order.length && levels[order[j + 1]!]! >= lvl) j++;
        const slice = order.slice(i, j + 1).reverse();
        order.splice(i, slice.length, ...slice);
        i = j + 1;
      } else {
        i++;
      }
    }
  }

  return order.map((idx) => runs[idx]!);
}
