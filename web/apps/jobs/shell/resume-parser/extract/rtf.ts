const SKIPPED_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'footer',
  'headerl',
  'headerr',
  'headerf',
  'footerl',
  'footerr',
  'footerf',
  'listtable',
  'listoverridetable',
  'rsidtbl',
  'generator',
  'xmlnstbl',
  'themedata',
  'colorschememapping',
  'latentstyles',
  'datastore',
  'fldinst',
]);

const CP1252: Readonly<Record<number, number>> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};

const SYMBOLS: Readonly<Record<string, string>> = {
  par: '\n',
  line: '\n',
  sect: '\n\n',
  page: '\n\n',
  row: '\n',
  cell: '\t',
  tab: '\t',
  emdash: '—',
  endash: '–',
  bullet: '•',
  lquote: '‘',
  rquote: '’',
  ldblquote: '“',
  rdblquote: '”',
  emspace: ' ',
  enspace: ' ',
  qmspace: ' ',
};

interface GroupState {
  skip: boolean;
  unicodeSkip: number;
}

/** Plain text of an RTF document: control words become breaks and characters, metadata is dropped. */
export function rtfToText(rtf: string): string {
  const out: string[] = [];
  const stack: GroupState[] = [];
  let state: GroupState = { skip: false, unicodeSkip: 1 };
  let pendingSkip = 0;
  let index = 0;
  const write = (value: string) => {
    if (pendingSkip > 0) {
      pendingSkip -= 1;
      return;
    }
    if (!state.skip) out.push(value);
  };

  while (index < rtf.length) {
    const character = rtf[index] ?? '';
    if (character === '{') {
      stack.push(state);
      state = { ...state };
      index += 1;
      continue;
    }
    if (character === '}') {
      state = stack.pop() ?? { skip: false, unicodeSkip: 1 };
      index += 1;
      continue;
    }
    if (character === '\r' || character === '\n') {
      index += 1;
      continue;
    }
    if (character !== '\\') {
      write(character);
      index += 1;
      continue;
    }
    const next = rtf[index + 1] ?? '';
    if (next === '\\' || next === '{' || next === '}') {
      write(next);
      index += 2;
      continue;
    }
    if (next === '~') {
      write('\u00a0');
      index += 2;
      continue;
    }
    if (next === '-' || next === '_') {
      if (next === '_') write('-');
      index += 2;
      continue;
    }
    if (next === '*') {
      state.skip = true;
      index += 2;
      continue;
    }
    if (next === "'") {
      const code = Number.parseInt(rtf.slice(index + 2, index + 4), 16);
      if (Number.isFinite(code)) write(String.fromCharCode(CP1252[code] ?? code));
      index += 4;
      continue;
    }
    if (next === '\n' || next === '\r') {
      write('\n');
      index += 2;
      continue;
    }
    const control = /^([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(rtf.slice(index + 1, index + 48));
    if (!control) {
      index += 2;
      continue;
    }
    index += 1 + control[0].length;
    const word = control[1] ?? '';
    const parameter = control[2] === undefined ? null : Number(control[2]);
    if (SKIPPED_DESTINATIONS.has(word)) {
      state.skip = true;
    } else if (word === 'uc' && parameter !== null) {
      state.unicodeSkip = Math.max(0, parameter);
    } else if (word === 'u' && parameter !== null) {
      write(String.fromCharCode(parameter < 0 ? parameter + 65536 : parameter));
      pendingSkip = state.unicodeSkip;
    } else if (SYMBOLS[word] !== undefined) {
      write(SYMBOLS[word]);
    }
  }
  return out.join('');
}
