// Postings carry only a free-text `location`, so country is derived heuristically:
// scan location tokens (last-first) for a known country name/alias/ISO code. No
// country named means '' — remoteness is the work mode, never a pseudo-country.

const COUNTRY_ALIASES: Record<string, string> = {
  'united states': 'United States',
  'united states of america': 'United States',
  usa: 'United States',
  us: 'United States',
  'u.s.': 'United States',
  'u.s.a.': 'United States',
  america: 'United States',
  'united kingdom': 'United Kingdom',
  uk: 'United Kingdom',
  'u.k.': 'United Kingdom',
  england: 'United Kingdom',
  scotland: 'United Kingdom',
  wales: 'United Kingdom',
  'great britain': 'United Kingdom',
  britain: 'United Kingdom',
  germany: 'Germany',
  deutschland: 'Germany',
  canada: 'Canada',
  france: 'France',
  spain: 'Spain',
  españa: 'Spain',
  netherlands: 'Netherlands',
  'the netherlands': 'Netherlands',
  holland: 'Netherlands',
  ireland: 'Ireland',
  india: 'India',
  australia: 'Australia',
  'new zealand': 'New Zealand',
  singapore: 'Singapore',
  japan: 'Japan',
  china: 'China',
  brazil: 'Brazil',
  brasil: 'Brazil',
  mexico: 'Mexico',
  méxico: 'Mexico',
  poland: 'Poland',
  polska: 'Poland',
  portugal: 'Portugal',
  italy: 'Italy',
  italia: 'Italy',
  sweden: 'Sweden',
  norway: 'Norway',
  denmark: 'Denmark',
  finland: 'Finland',
  switzerland: 'Switzerland',
  austria: 'Austria',
  belgium: 'Belgium',
  'united arab emirates': 'United Arab Emirates',
  uae: 'United Arab Emirates',
  israel: 'Israel',
  'south africa': 'South Africa',
  argentina: 'Argentina',
  colombia: 'Colombia',
  chile: 'Chile',
  romania: 'Romania',
  ukraine: 'Ukraine',
  turkey: 'Turkey',
  türkiye: 'Turkey',
  'south korea': 'South Korea',
  korea: 'South Korea',
  philippines: 'Philippines',
  indonesia: 'Indonesia',
  vietnam: 'Vietnam',
  thailand: 'Thailand',
  'hong kong': 'Hong Kong',
  'czech republic': 'Czechia',
  czechia: 'Czechia',
  greece: 'Greece',
  hungary: 'Hungary',
  estonia: 'Estonia',
  lithuania: 'Lithuania',
  latvia: 'Latvia',
  bulgaria: 'Bulgaria',
  egypt: 'Egypt',
  nigeria: 'Nigeria',
  kenya: 'Kenya',
  pakistan: 'Pakistan',
  bangladesh: 'Bangladesh',
};

/** ISO 3166-1 alpha-2 → canonical job country. */
const ISO_COUNTRY_CODES: Record<string, string> = {
  US: 'United States',
  GB: 'United Kingdom',
  UK: 'United Kingdom',
  DE: 'Germany',
  CA: 'Canada',
  FR: 'France',
  ES: 'Spain',
  NL: 'Netherlands',
  IE: 'Ireland',
  IN: 'India',
  AU: 'Australia',
  NZ: 'New Zealand',
  SG: 'Singapore',
  JP: 'Japan',
  CN: 'China',
  BR: 'Brazil',
  MX: 'Mexico',
  PL: 'Poland',
  PT: 'Portugal',
  IT: 'Italy',
  SE: 'Sweden',
  NO: 'Norway',
  DK: 'Denmark',
  FI: 'Finland',
  CH: 'Switzerland',
  AT: 'Austria',
  BE: 'Belgium',
  AE: 'United Arab Emirates',
  IL: 'Israel',
  ZA: 'South Africa',
  AR: 'Argentina',
  CO: 'Colombia',
  CL: 'Chile',
  RO: 'Romania',
  UA: 'Ukraine',
  TR: 'Turkey',
  KR: 'South Korea',
  PH: 'Philippines',
  ID: 'Indonesia',
  VN: 'Vietnam',
  TH: 'Thailand',
  HK: 'Hong Kong',
  CZ: 'Czechia',
  GR: 'Greece',
  HU: 'Hungary',
  EE: 'Estonia',
  LT: 'Lithuania',
  LV: 'Latvia',
  BG: 'Bulgaria',
  EG: 'Egypt',
  NG: 'Nigeria',
  KE: 'Kenya',
  PK: 'Pakistan',
  BD: 'Bangladesh',
};

export function resolveIsoCountryCode(code: string | undefined | null): string | null {
  if (!code) return null;
  const cleaned = code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (!cleaned) return null;
  return ISO_COUNTRY_CODES[cleaned] ?? null;
}

// US state/territory postal codes — "City, CA" style locations have no country
// token, so a trailing state code resolves them to the United States. A real
// country token always wins because tokens are scanned last-first (country sits
// after the state in "City, State, Country").
const US_STATE_CODES = new Set([
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
  'DC',
]);

/**
 * Supported country codes that are also USPS state abbreviations.
 * A bare code has no country without context; a known city identifies the ISO
 * country even when an ATS wraps the code in parentheses.
 */
const US_STATE_ISO_COLLISIONS: Record<string, string> = {
  CA: 'Canada',
  IN: 'India',
  DE: 'Germany',
  IL: 'Israel',
  AR: 'Argentina',
  CO: 'Colombia',
  ID: 'Indonesia',
};

const OTHER_US_STATE_ISO_COLLISIONS = new Set([
  'AL',
  'AZ',
  'GA',
  'KY',
  'LA',
  'MA',
  'MD',
  'ME',
  'MN',
  'MO',
  'MS',
  'MT',
  'NC',
  'NE',
  'PA',
  'SC',
  'SD',
  'TN',
  'VA',
]);

/** Canadian province / territory codes used to disambiguate trailing "CA". */
const CANADIAN_PROVINCES = new Set([
  'ON',
  'BC',
  'AB',
  'MB',
  'SK',
  'QC',
  'NB',
  'NS',
  'PE',
  'NL',
  'NT',
  'YT',
  'NU',
]);

/**
 * Major city → country for city-only location strings (e.g. "London").
 * Keys are lowercase. Prefer unambiguous global hubs.
 */
const MAJOR_CITY_COUNTRIES: Record<string, string> = {
  london: 'United Kingdom',
  manchester: 'United Kingdom',
  edinburgh: 'United Kingdom',
  birmingham: 'United Kingdom',
  paris: 'France',
  lyon: 'France',
  berlin: 'Germany',
  munich: 'Germany',
  münchen: 'Germany',
  munchen: 'Germany',
  hamburg: 'Germany',
  frankfurt: 'Germany',
  cologne: 'Germany',
  köln: 'Germany',
  koln: 'Germany',
  stuttgart: 'Germany',
  düsseldorf: 'Germany',
  dusseldorf: 'Germany',
  leipzig: 'Germany',
  dresden: 'Germany',
  hannover: 'Germany',
  nuremberg: 'Germany',
  nürnberg: 'Germany',
  nurnberg: 'Germany',
  heidelberg: 'Germany',
  karlsruhe: 'Germany',
  mannheim: 'Germany',
  bremen: 'Germany',
  dortmund: 'Germany',
  essen: 'Germany',
  bonn: 'Germany',
  aachen: 'Germany',
  garching: 'Germany',
  amsterdam: 'Netherlands',
  rotterdam: 'Netherlands',
  dublin: 'Ireland',
  toronto: 'Canada',
  vancouver: 'Canada',
  montreal: 'Canada',
  montréal: 'Canada',
  calgary: 'Canada',
  ottawa: 'Canada',
  mississauga: 'Canada',
  sydney: 'Australia',
  melbourne: 'Australia',
  brisbane: 'Australia',
  perth: 'Australia',
  tokyo: 'Japan',
  osaka: 'Japan',
  singapore: 'Singapore',
  'hong kong': 'Hong Kong',
  seoul: 'South Korea',
  mumbai: 'India',
  bangalore: 'India',
  bengaluru: 'India',
  delhi: 'India',
  'new delhi': 'India',
  hyderabad: 'India',
  chennai: 'India',
  pune: 'India',
  shanghai: 'China',
  beijing: 'China',
  shenzhen: 'China',
  'mexico city': 'Mexico',
  'são paulo': 'Brazil',
  'sao paulo': 'Brazil',
  auckland: 'New Zealand',
  wellington: 'New Zealand',
  stockholm: 'Sweden',
  oslo: 'Norway',
  copenhagen: 'Denmark',
  helsinki: 'Finland',
  zurich: 'Switzerland',
  vienna: 'Austria',
  brussels: 'Belgium',
  warsaw: 'Poland',
  prague: 'Czechia',
  athens: 'Greece',
  budapest: 'Hungary',
  bucharest: 'Romania',
  lisbon: 'Portugal',
  madrid: 'Spain',
  barcelona: 'Spain',
  rome: 'Italy',
  milan: 'Italy',
  dubai: 'United Arab Emirates',
  'tel aviv': 'Israel',
  jerusalem: 'Israel',
  haifa: 'Israel',
  'buenos aires': 'Argentina',
  córdoba: 'Argentina',
  cordoba: 'Argentina',
  mendoza: 'Argentina',
  rosario: 'Argentina',
  bogotá: 'Colombia',
  bogota: 'Colombia',
  medellín: 'Colombia',
  medellin: 'Colombia',
  cali: 'Colombia',
  jakarta: 'Indonesia',
  bandung: 'Indonesia',
  surabaya: 'Indonesia',
  johannesburg: 'South Africa',
  cairo: 'Egypt',
  nairobi: 'Kenya',
  lagos: 'Nigeria',
};

/** Split a free-text location into its separator-delimited segments. */
function locationTokens(location: string): string[] {
  return (location ?? '')
    .trim()
    .replace(/[()]/g, ',')
    .split(/[,/|·•]|\s-\s|–|—/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function cleanedCode(token: string): string {
  return token.toUpperCase().replace(/[^A-Z]/g, '');
}

const PARENTHETICAL_CODE_CACHE = new Map<string, RegExp>();

/** EU/ATS often wrap the ISO code: "Garching b. München (DE)". */
function ambiguousCodeIsParenthetical(raw: string, code: string): boolean {
  let re = PARENTHETICAL_CODE_CACHE.get(code);
  if (!re) {
    if (PARENTHETICAL_CODE_CACHE.size >= 256) PARENTHETICAL_CODE_CACHE.clear();
    re = new RegExp(`\\(\\s*${code}\\s*\\)`, 'i');
    PARENTHETICAL_CODE_CACHE.set(code, re);
  }
  return re.test(raw);
}

/**
 * Country signaled by a known city in `token` (whole token, word, or bigram).
 * Handles ATS phrases like "Garching b. München" where the city is not the
 * whole comma-separated segment.
 */
function cityCountryFromToken(token: string): string | null {
  const lower = token.toLowerCase().trim();
  if (!lower) return null;
  const whole = MAJOR_CITY_COUNTRIES[lower];
  if (whole) return whole;
  const parts = lower.split(/[\s./]+/).filter(Boolean);
  let found: string | null = null;
  for (let i = 0; i < parts.length; i++) {
    const unigram = MAJOR_CITY_COUNTRIES[parts[i]!];
    const bigram =
      i + 1 < parts.length ? MAJOR_CITY_COUNTRIES[`${parts[i]} ${parts[i + 1]}`] : undefined;
    const hit = bigram ?? unigram;
    if (!hit) continue;
    if (found && found !== hit) return null;
    found = hit;
  }
  return found;
}

function tokenSignalsCityCountry(token: string, country: string): boolean {
  return cityCountryFromToken(token) === country;
}

/**
 * Codes that are both US state abbreviations and ISO country codes.
 * Prefer ATS "City, ST" → United States unless a known foreign city signals
 * the ISO country. Parentheses alone do not disambiguate the code.
 */
function resolveUsStateIsoCollision(
  code: string,
  tokens: string[],
  index: number,
  raw: string,
): string | null {
  const isoCountry = US_STATE_ISO_COLLISIONS[code];
  if (!isoCountry && !OTHER_US_STATE_ISO_COLLISIONS.has(code)) return null;

  const noPlace =
    index < 1 ||
    tokens.slice(0, index).every((token) => {
      const tokenCode = cleanedCode(token);
      return (
        Boolean(US_STATE_ISO_COLLISIONS[tokenCode]) ||
        OTHER_US_STATE_ISO_COLLISIONS.has(tokenCode) ||
        /^(?:(?:fully\s+)?remote(?:[\s-](?:first|friendly|eligible|ok))?|hybrid|on[\s-]?site|anywhere|worldwide|wfh|work\s+from\s+home|home[\s-]?based)$/i.test(
          token,
        )
      );
    });
  if (!isoCountry) return noPlace || ambiguousCodeIsParenthetical(raw, code) ? '' : 'United States';

  for (let i = 0; i < index; i++) {
    const prior = tokens[i]!;
    if (code === 'CA' && CANADIAN_PROVINCES.has(cleanedCode(prior))) return 'Canada';
    if (tokenSignalsCityCountry(prior, isoCountry)) return isoCountry;
  }
  for (let i = index + 1; i < tokens.length; i++) {
    if (tokenSignalsCityCountry(tokens[i]!, isoCountry)) return isoCountry;
  }

  // A bare code or work-mode qualifier could be a US state or an ISO country.
  if (noPlace) return '';

  // "Chicago (IL)" and "Unknownstadt (DE)" have the same ambiguous syntax.
  if (ambiguousCodeIsParenthetical(raw, code)) return '';

  return 'United States';
}

function segmentCountry(raw: string): string | null {
  const tokens = locationTokens(raw);
  let unresolvedCollision = false;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const token = tokens[i]!;
    const hit = COUNTRY_ALIASES[token.toLowerCase()];
    if (hit) return hit;

    const code = cleanedCode(token);
    if (!code) continue;

    const collision = resolveUsStateIsoCollision(code, tokens, i, raw);
    if (collision !== null) {
      if (collision) return collision;
      unresolvedCollision = true;
      continue;
    }

    const iso = resolveIsoCountryCode(code);
    if (iso) return iso;

    if (US_STATE_CODES.has(code)) return 'United States';
  }

  const whole = COUNTRY_ALIASES[raw.toLowerCase()];
  if (whole) return whole;
  if (unresolvedCollision) return '';

  for (const token of tokens) {
    const city = cityCountryFromToken(token);
    if (city) return city;
  }
  return cityCountryFromToken(raw);
}

const US_NAMED = /\bunited states( of america)?\b|(^|[^a-z0-9])(usa|u\.s\.a?\.?)([^a-z0-9]|$)/i;

/**
 * Best-effort country for a posting from its free-text location. Mirrors
 * linear_job.job_country (migrations 390–391): a location that names the
 * United States anywhere, or lists a US site among ';'/'|'-separated sites, is
 * a US role; otherwise the first site that names a country; else ''. Never a
 * 'Remote'/'Other' pseudo-country — remoteness is the work mode, not a place.
 */
export function jobCountry(location: string, _remote?: boolean): string {
  const raw = (location ?? '').trim();
  if (!raw) return '';
  // A bare upper-case "US" token counts too: "Remote (US/Canada only)".
  if (US_NAMED.test(raw) || /\bUS\b/.test(raw)) return 'United States';
  let first = '';
  for (const segment of raw.split(/[;|]/)) {
    const site = segment.trim();
    if (!site) continue;
    const hit = segmentCountry(site);
    if (hit === 'United States') return hit;
    if (hit && !first) first = hit;
  }
  return first;
}

/** The canonical country when the whole token names one ("USA", "Deutschland"), else null. */
export function countryNamed(token: string): string | null {
  return COUNTRY_ALIASES[token.trim().toLowerCase()] ?? null;
}
