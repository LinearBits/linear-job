export type CompUnit = 'hour' | 'day' | 'week' | 'month' | 'year';

const SUPPORTED_COMP_CURRENCIES = new Set([
  'USD',
  'GBP',
  'EUR',
  'CAD',
  'AUD',
  'INR',
  'NZD',
  'SGD',
  'CHF',
  'SEK',
]);

const UNSUPPORTED_ISO_CURRENCIES = new Set([
  'JPY',
  'PLN',
  'BRL',
  'MXN',
  'NOK',
  'DKK',
  'HKD',
  'CNY',
  'RMB',
  'KRW',
  'TWD',
  'THB',
  'MYR',
  'IDR',
  'PHP',
  'VND',
  'ILS',
  'AED',
  'SAR',
  'QAR',
  'KWD',
  'ZAR',
  'TRY',
  'RUB',
  'UAH',
  'CZK',
  'HUF',
  'RON',
  'BGN',
  'ISK',
  'BTC',
  'ETH',
  'COP',
  'ARS',
  'CLP',
  'PEN',
  'NGN',
  'EGP',
]);

function parseLocalizedCompNumber(
  tokenStr: string,
  suffix: string | undefined,
): { value: number; hasThousands: boolean; scaled: boolean } | null {
  const clean = tokenStr.trim();
  if (!clean) return null;
  let num: number;
  let hasThousands = false;
  if (/^\d{1,3}(?:\.\d{3})+$/.test(clean)) {
    num = Number(clean.replace(/\./g, ''));
    hasThousands = true;
  } else if (/^\d{1,3}(?:,\d{3})+$/.test(clean)) {
    num = Number(clean.replace(/,/g, ''));
    hasThousands = true;
  } else if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(clean)) {
    num = Number(clean.replace(/\./g, '').replace(',', '.'));
    hasThousands = true;
  } else if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(clean)) {
    num = Number(clean.replace(/,/g, ''));
    hasThousands = true;
  } else if (/^\d+,\d{1,2}$/.test(clean)) {
    num = Number(clean.replace(',', '.'));
  } else if (/^\d+(?:\.\d+)?$/.test(clean)) {
    num = Number(clean);
  } else {
    return null;
  }
  if (!Number.isFinite(num) || num <= 0) return null;
  const scaled = Boolean(suffix);
  const factor =
    suffix?.toLowerCase() === 'm' ? 1_000_000 : suffix?.toLowerCase() === 'k' ? 1000 : 1;
  return { value: Math.round(num * factor), hasThousands, scaled };
}

function detectCurrencies(source: string): {
  supported: Set<string>;
  unsupported: Set<string>;
} {
  const supported = new Set<string>();
  const unsupported = new Set<string>();
  let remaining = source;
  for (const [pattern, code, isSupported] of [
    [/\bUS\s*\$|US\$/gi, 'USD', true],
    [/\bCA\s*\$|\bC\s*\$/gi, 'CAD', true],
    [/\bAU\s*\$|\bA\s*\$/gi, 'AUD', true],
    [/\bNZ\s*\$/gi, 'NZD', true],
    [/\bS\s*\$/gi, 'SGD', true],
    [/\bR\s*\$/gi, 'BRL', false],
  ] as const) {
    if (pattern.test(remaining)) {
      (isSupported ? supported : unsupported).add(code);
      remaining = remaining.replace(pattern, ' ');
    }
  }
  if (/€/.test(remaining)) supported.add('EUR');
  if (/£/.test(remaining)) supported.add('GBP');
  if (/₹/.test(remaining)) supported.add('INR');
  if (/\$/.test(remaining)) supported.add('USD');
  if (/¥/.test(remaining)) unsupported.add('JPY');
  if (/zł/i.test(remaining)) unsupported.add('PLN');
  if (/\bkr\b/i.test(remaining)) unsupported.add('kr');
  for (const m of remaining.matchAll(/\b([A-Za-z]{3})\b/g)) {
    const code = m[1]!.toUpperCase();
    if (SUPPORTED_COMP_CURRENCIES.has(code)) supported.add(code);
    else if (UNSUPPORTED_ISO_CURRENCIES.has(code)) unsupported.add(code);
  }
  return { supported, unsupported };
}

function detectExplicitCompPeriods(lower: string): Set<CompUnit> {
  const units = new Set<CompUnit>();
  if (/\/\s*h(?:r|our)?s?\b|\bper\s+h(?:r|our)\b|\bhourly\b|\ban\s+hour\b/.test(lower)) {
    units.add('hour');
  }
  if (/\/\s*d(?:ay)?s?\b|\bper\s+day\b|\bdaily\b|\bday\s+rate\b/.test(lower)) {
    units.add('day');
  }
  if (/\/\s*w(?:k|eek)?s?\b|\bper\s+week\b|\bweekly\b/.test(lower)) {
    units.add('week');
  }
  if (/\/\s*(?:mo|month|mth)s?\b|\bper\s+month\b|\bmonthly\b|\bp\.?m\.?\b/.test(lower)) {
    units.add('month');
  }
  if (
    /\/\s*(?:yr|year|y)s?\b|\bper\s+(?:year|annum)\b|\byearly\b|\bannual(?:ly)?\b|\bp\.?a\.?\b|\bsalary\b/.test(
      lower,
    )
  ) {
    units.add('year');
  }
  return units;
}

export function parseImportCompensation(raw: string): {
  compMin?: number;
  compMax?: number;
  compCurrency?: string;
  compUnit?: CompUnit;
  warning?: string;
} {
  const text = raw.trim();
  if (!text) return {};
  // A "401k match" is a benefit, not the top of the range.
  const without401k = text.replace(/\b401\s*(?:\(\s*k\s*\)|k\b)/gi, '');
  const primary = without401k.split('(')[0] ?? without401k;

  // Reject negative compensation rather than dropping the minus sign.
  if (
    /(?:^|\s)-\s*(?:[$€£₹¥]|[A-Z]{2,3}\s*)?\d/.test(
      primary.replace(/\d(?:[.,]\d+)*\s*[km]?\s*-\s*/gi, ' '),
    )
  ) {
    return { warning: `Invalid negative compensation "${text}"; kept in notes.` };
  }

  let { supported, unsupported } = detectCurrencies(primary);
  if (supported.size === 0 && unsupported.size === 0) {
    const fallbackCurrencies = detectCurrencies(without401k);
    if (fallbackCurrencies.supported.size === 1 && fallbackCurrencies.unsupported.size === 0) {
      supported = fallbackCurrencies.supported;
    } else if (fallbackCurrencies.unsupported.size > 0) {
      unsupported = fallbackCurrencies.unsupported;
    }
  }
  if (unsupported.size > 0) {
    return {
      warning: `Unsupported currency (${[...unsupported].join(', ')}) in "${text}"; kept in notes.`,
    };
  }
  if (supported.size > 1) {
    return {
      warning: `Conflicting currencies (${[...supported].join(', ')}) in "${text}"; kept in notes.`,
    };
  }

  const rawTokens = [
    ...primary.matchAll(/(?:(?:US|CA|AU|NZ|S|C|A)\$|[€£₹¥$])?\s*(\d+(?:[.,]\d+)*)\s*([km])?\b/gi),
  ];
  const parsedTokens = rawTokens
    .map((m) => ({
      parsed: parseLocalizedCompNumber(m[1] ?? '', m[2]),
      suffix: m[2],
    }))
    .filter(
      (
        item,
      ): item is {
        parsed: { value: number; hasThousands: boolean; scaled: boolean };
        suffix: string | undefined;
      } => item.parsed !== null,
    );
  if (parsedTokens.length === 0) {
    return { warning: `Unrecognized compensation "${text}"; kept in notes.` };
  }

  // "$180-200k" shares the right endpoint's suffix ONLY when the left lacks suffix and thousands separators.
  const sharedSuffix =
    parsedTokens.length >= 2 && !parsedTokens[0]!.suffix ? parsedTokens[1]!.suffix : undefined;
  const nums = parsedTokens.map((entry, index) => {
    if (index === 0 && sharedSuffix && !entry.parsed.hasThousands && entry.parsed.value < 1000) {
      return entry.parsed.value * (sharedSuffix.toLowerCase() === 'm' ? 1_000_000 : 1000);
    }
    return entry.parsed.value;
  });

  const min = nums[0]!;
  const max = nums[1] && nums[1] >= min ? nums[1] : undefined;
  const lower = primary.toLowerCase();
  const explicitUnits = detectExplicitCompPeriods(lower);
  if (explicitUnits.size > 1) {
    return {
      warning: `Conflicting payment periods in "${text}"; kept in notes.`,
    };
  }

  let unit: CompUnit;
  if (explicitUnits.size === 1) {
    unit = [...explicitUnits][0]!;
  } else if (parsedTokens.some((token) => token.parsed.scaled) || min >= 20_000) {
    unit = 'year';
  } else {
    return {
      warning: `Ambiguous payment period for "${text}"; add /hr, /month, or /year (kept in notes).`,
    };
  }

  return {
    compMin: min,
    ...(max ? { compMax: max } : {}),
    compCurrency: supported.size === 1 ? [...supported][0]! : 'USD',
    compUnit: unit,
  };
}
