#!/usr/bin/env node
/**
 * Compiles the curated + verified ATS company pointers from
 * `../linear-bits/backend/db/seeds/jobtrace_seed.sql` into a compact,
 * zero-database static JSON catalog for client-side Company Radar.
 *
 * `company-kinds.json` adds the kind of employer (consulting, government,
 * staffing) and employers the seed does not list.
 *
 * Output: `web/apps/jobs/lib/radar/companies-radar.json`, and a byte-identical
 * copy the server embeds, `backend/internal/careersite/companies.json`.
 * Schema:
 *   { version: 1, count: number, providers: Record<string, number>,
 *     companies: Array<{ n: string, s: string, p: string, t: string, u?: string, d?: string,
 *                        k?: string[], i?: string }> }
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const JOB_ROOT = path.resolve(SCRIPTS_DIR, '..');
const SEED_PATH = path.join(JOB_ROOT, 'backend', 'db', 'seeds', 'jobtrace_seed.sql');
const KINDS_PATH = path.join(SCRIPTS_DIR, 'company-kinds.json');
const OUT_PATH = path.join(JOB_ROOT, 'web', 'apps', 'jobs', 'lib', 'radar', 'companies-radar.json');
const SERVER_COPY_PATH = path.join(JOB_ROOT, 'backend', 'internal', 'careersite', 'companies.json');
const KINDS = ['consulting', 'government', 'staffing'];

/** Explicit industry overrides for well-known employers whose names don't carry a keyword. */
const INDUSTRY_OVERRIDES = {
  // Financial & FinTech
  stripe: 'financial',
  robinhood: 'financial',
  brex: 'financial',
  coinbase: 'financial',
  affirm: 'financial',
  chime: 'financial',
  plaid: 'financial',
  square: 'financial',
  block: 'financial',
  adyen: 'financial',
  addepar: 'financial',
  acorns: 'financial',
  '9fin': 'financial',
  abound: 'financial',
  ramp: 'financial',
  mercury: 'financial',
  wise: 'financial',
  klarna: 'financial',
  sofi: 'financial',
  carta: 'financial',
  gusto: 'financial',
  intuit: 'financial',
  visa: 'financial',
  mastercard: 'financial',
  paypal: 'financial',
  amex: 'financial',
  'american-express': 'financial',
  jpmorgan: 'financial',
  'jp-morgan': 'financial',
  goldman: 'financial',
  'goldman-sachs': 'financial',
  'morgan-stanley': 'financial',
  citigroup: 'financial',
  citi: 'financial',
  'wells-fargo': 'financial',
  'bank-of-america': 'financial',
  'capital-one': 'financial',
  blackrock: 'financial',
  fidelity: 'financial',
  schwab: 'financial',
  'charles-schwab': 'financial',
  vanguard: 'financial',
  citadel: 'financial',
  'two-sigma': 'financial',
  'jane-street': 'financial',
  'hudson-river-trading': 'financial',
  'd-e-shaw': 'financial',
  bloomberg: 'financial',
  's-p-global': 'financial',
  moodys: 'financial',
  nasdaq: 'financial',
  fiserv: 'financial',
  fis: 'financial',
  marqeta: 'financial',
  ripple: 'financial',
  kraken: 'financial',
  circle: 'financial',
  chainalysis: 'financial',
  fireblocks: 'financial',
  alloy: 'financial',
  lithic: 'financial',
  moov: 'financial',
  moderna: 'medical',
  // Medical & Healthcare
  abbott: 'medical',
  abridge: 'medical',
  'abby-care': 'medical',
  acuitymd: 'medical',
  'abacus-insights': 'medical',
  aescape: 'medical',
  pfizer: 'medical',
  'johnson-johnson': 'medical',
  merck: 'medical',
  amgen: 'medical',
  gilead: 'medical',
  biogen: 'medical',
  regeneron: 'medical',
  illumina: 'medical',
  'eli-lilly': 'medical',
  lilly: 'medical',
  novartis: 'medical',
  roche: 'medical',
  astrazeneca: 'medical',
  sanofi: 'medical',
  medtronic: 'medical',
  stryker: 'medical',
  'boston-scientific': 'medical',
  dexcom: 'medical',
  'intuitive-surgical': 'medical',
  'unitedhealth-group': 'medical',
  cvs: 'medical',
  'cvs-health': 'medical',
  cigna: 'medical',
  humana: 'medical',
  elevance: 'medical',
  centene: 'medical',
  kaiser: 'medical',
  epic: 'medical',
  veeva: 'medical',
  tempus: 'medical',
  flatiron: 'medical',
  'flatiron-health': 'medical',
  oscar: 'medical',
  'oscar-health': 'medical',
  zocdoc: 'medical',
  ro: 'medical',
  hims: 'medical',
  'hims-hers': 'medical',
  hinge: 'medical',
  'hinge-health': 'medical',
  omada: 'medical',
  'omada-health': 'medical',
  'spring-health': 'medical',
  lyra: 'medical',
  'lyra-health': 'medical',
  headway: 'medical',
  alma: 'medical',
  'color-health': 'medical',
  verily: 'medical',
  doximity: 'medical',
  commure: 'medical',
  cedar: 'medical',
  nuna: 'medical',
  // Retail & Commerce
  airbnb: 'commerce',
  doordash: 'commerce',
  instacart: 'commerce',
  shopify: 'commerce',
  amazon: 'commerce',
  walmart: 'commerce',
  target: 'commerce',
  costco: 'commerce',
  'home-depot': 'commerce',
  lowes: 'commerce',
  nike: 'commerce',
  starbucks: 'commerce',
  mcdonalds: 'commerce',
  expedia: 'commerce',
  booking: 'commerce',
  'booking-com': 'commerce',
  tripadvisor: 'commerce',
  etsy: 'commerce',
  ebay: 'commerce',
  wayfair: 'commerce',
  chewy: 'commerce',
  faire: 'commerce',
  whatnot: 'commerce',
  'abc-fitness': 'commerce',
  peloton: 'commerce',
  // Industrial, Energy, Mobility & Robotics
  '3m': 'industrial',
  abb: 'industrial',
  lyft: 'industrial',
  uber: 'industrial',
  rivian: 'industrial',
  tesla: 'industrial',
  waymo: 'industrial',
  zoox: 'industrial',
  aurora: 'industrial',
  flexport: 'industrial',
  samsara: 'industrial',
  convoy: 'industrial',
  '1x': 'industrial',
  '42dot': 'industrial',
  aerones: 'industrial',
  aerovect: 'industrial',
  aerovironment: 'industrial',
  boeing: 'industrial',
  spacex: 'industrial',
  'blue-origin': 'industrial',
  'rocket-lab': 'industrial',
  relativity: 'industrial',
  ge: 'industrial',
  honeywell: 'industrial',
  siemens: 'industrial',
  caterpillar: 'industrial',
  deere: 'industrial',
  'john-deere': 'industrial',
  ford: 'industrial',
  gm: 'industrial',
  'general-motors': 'industrial',
  toyota: 'industrial',
  chevron: 'industrial',
  exxon: 'industrial',
  shell: 'industrial',
  // Media & Gaming
  '2k': 'media',
  reddit: 'media',
  discord: 'media',
  roblox: 'media',
  netflix: 'media',
  spotify: 'media',
  disney: 'media',
  warner: 'media',
  comcast: 'media',
  nbcuniversal: 'media',
  'new-york-times': 'media',
  nytimes: 'media',
  pinterest: 'media',
  snap: 'media',
  tiktok: 'media',
  bytedance: 'media',
  twitch: 'media',
  'epic-games': 'media',
  'riot-games': 'media',
  'electronic-arts': 'media',
  ea: 'media',
  activision: 'media',
  blizzard: 'media',
  zynga: 'media',
  niantic: 'media',
  unity: 'media',
  descript: 'media',
  vimeo: 'media',
  substack: 'media',
  // Education
  duolingo: 'education',
  coursera: 'education',
  udemy: 'education',
  chegg: 'education',
  'khan-academy': 'education',
  quizlet: 'education',
  clever: 'education',
  instructure: 'education',
  'renaissance-learning': 'education',
  // Real Estate
  zillow: 'real_estate',
  redfin: 'real_estate',
  compass: 'real_estate',
  opendoor: 'real_estate',
  costar: 'real_estate',
  procore: 'real_estate',
  appfolio: 'real_estate',
  yardi: 'real_estate',
  // Government & Defense
  anduril: 'government',
  palantir: 'government',
  lockheed: 'government',
  'lockheed-martin': 'government',
  northrop: 'government',
  'northrop-grumman': 'government',
  raytheon: 'government',
  rtx: 'government',
  'general-dynamics': 'government',
  l3harris: 'government',
  'shield-ai': 'government',
  // Business Services & Enterprise Ops
  aderant: 'business',
  achievers: 'business',
  acxiom: 'business',
  '84-51-degrees': 'business',
  adp: 'business',
  workday: 'business',
  rippling: 'business',
  deel: 'business',
  lattice: 'business',
  greenhouse: 'business',
  ashby: 'business',
  lever: 'business',
  bamboohr: 'business',
  paylocity: 'business',
  paycom: 'business',
  paychex: 'business',
  deloitte: 'business',
  ey: 'business',
  kpmg: 'business',
  mckinsey: 'business',
  bcg: 'business',
  bain: 'business',
  docusign: 'business',
  'ironclad-hq': 'business',
  ironclad: 'business',
  clio: 'business',
  harvey: 'business',
};

const INDUSTRY_RULES = [
  {
    id: 'medical',
    re: /\b(health|healthcare|medical|medtech|medicine|bio|biotech|biosciences|pharma|pharmaceutical|therapeutics|clinic|clinical|hospital|care|dental|oncology|genomic|genomics|diagnostics|life\s*sciences|surgery|surgical|patient|rx|md|wellness|mental\s*health|radiology|pathology|nursing|neuro|cardio|ortho|pediatric|telehealth|healthtech|biopharma)\b/i,
  },
  {
    id: 'financial',
    re: /\b(bank|banking|financial|finance|fintech|capital|credit|insurance|insurtech|payments|pay|wealth|asset\s*management|trading|securities|brokerage|crypto|blockchain|treasury|lending|loan|loans|mortgage|accounting|tax|audit|invest|investing|investment|fund|funds|exchange|clearing|underwriting|actuarial|payroll|billing|ledger)\b/i,
  },
  {
    id: 'government',
    re: /\b(defense|defence|federal|gov|govtech|military|intelligence|national\s*security|homeland|aerospace\s*&\s*defense|tactical|munition|ballistic|navy|army|air\s*force)\b/i,
  },
  {
    id: 'staffing',
    re: /\b(staffing|recruiting|recruitment|talent\s*solutions|workforce\s*solutions|headhunting|placement|temp\s*agency)\b/i,
  },
  {
    id: 'education',
    re: /\b(education|edtech|learning|university|college|school|schools|academy|academic|curriculum|student|campus|tutoring|classroom)\b/i,
  },
  {
    id: 'real_estate',
    re: /\b(real\s*estate|realty|proptech|property|properties|housing|homes|homebuilder|apartment|apartments|commercial\s*real|landlord|leasing|title\s*company|construction)\b/i,
  },
  {
    id: 'commerce',
    re: /\b(retail|commerce|ecommerce|e-commerce|shop|shopping|store|stores|grocery|food|foods|beverage|restaurant|restaurants|hospitality|hotel|hotels|travel|airline|airlines|apparel|fashion|beauty|cosmetics|consumer|brands|delivery|marketplace|fitness|gym|pet|pets|auto\s*parts|pharmacy)\b/i,
  },
  {
    id: 'industrial',
    re: /\b(robotics|robot|aviation|aerospace|space|energy|solar|wind|power|electric|battery|batteries|oil|gas|petroleum|mining|chemical|chemicals|materials|manufacturing|industrial|automotive|motors|mobility|vehicle|vehicles|fleet|freight|logistics|supply\s*chain|shipping|maritime|rail|transport|transportation|drone|drones|autonomous|machinery|automation|semiconductor|semiconductors|photonics)\b/i,
  },
  {
    id: 'media',
    re: /\b(game|games|gaming|esports|entertainment|media|studios|studio|music|audio|podcast|film|cinema|television|tv|broadcast|publishing|news|magazine|sports|betting|casino|telecom|telecommunications|wireless|streaming|social)\b/i,
  },
  {
    id: 'business',
    re: /\b(consulting|consultancy|advisory|partners|legal|law\s*firm|marketing|advertising|agency|pr|public\s*relations|hr|human\s*resources|recruiting|workforce|operations|business\s*services|management|bpo|outsourcing|compliance|risk|governance|procurement|enterprise\s*services)\b/i,
  },
];

function inferIndustry({ n, s, d, k }, overrides) {
  if (overrides && overrides[s]) return overrides[s];
  if (INDUSTRY_OVERRIDES[s]) return INDUSTRY_OVERRIDES[s];
  if (k?.includes('staffing')) return 'staffing';
  if (k?.includes('government')) return 'government';
  const haystack = `${n} ${s.replace(/-/g, ' ')} ${d ?? ''}`;
  for (const rule of INDUSTRY_RULES) {
    if (rule.re.test(haystack)) return rule.id;
  }
  if (k?.includes('consulting')) return 'business';
  return 'technology';
}

function unescapeSql(s) {
  return s.replace(/''/g, "'").trim();
}

/** Writes a company the way oxfmt does, so both copies pass the format check unchanged. */
function companyLine(company) {
  const fields = Object.entries(company).map(
    ([key, value]) =>
      `"${key}": ${Array.isArray(value) ? `[${value.map((item) => JSON.stringify(item)).join(', ')}]` : JSON.stringify(value)}`,
  );
  const line = `    { ${fields.join(', ')} }`;
  return line.length < 100 ? line : `    {\n      ${fields.join(',\n      ')}\n    }`;
}

function buildDirectory(sql, kinds) {
  const seenKey = new Set();
  const seenSlug = new Set();
  const companies = [];

  const add = ({ n, s, p, t, u, d, k }) => {
    const provider = p.toLowerCase();
    const token = t.trim();
    if (!n || !s || !provider || !token) return;
    const key = `${provider}::${token.toLowerCase()}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);

    let slug = s.toLowerCase();
    if (seenSlug.has(slug)) {
      slug = `${slug}-${provider}`;
    }
    seenSlug.add(slug);

    const entry = { n, s: slug, p: provider, t: token };
    if (u) entry.u = u;
    if (d) entry.d = d;
    const kind = KINDS.filter((name) => k?.includes(name) || kinds[name].includes(slug));
    if (kind.length) entry.k = kind;
    entry.i = inferIndustry(entry, kinds.industries);
    companies.push(entry);
  };

  for (const line of sql.split(/\r?\n/)) {
    // 5-tuple curated block: (name, slug, ats_provider, board_token, poll_enabled)
    const m5 = line.match(
      /^\s*\('((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*(true|false)\)/,
    );
    if (m5) {
      if (m5[5] === 'true') {
        add({
          n: unescapeSql(m5[1]),
          s: unescapeSql(m5[2]),
          p: unescapeSql(m5[3]),
          t: unescapeSql(m5[4]),
        });
      }
      continue;
    }

    // 4-tuple catalog block or staffing career_jsonld block:
    // (name, slug, ats_provider, board_token) OR (name, slug, careers_url, domain)
    const m4 = line.match(
      /^\s*\('((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'\)/,
    );
    if (m4) {
      const col3 = unescapeSql(m4[3]);
      const col4 = unescapeSql(m4[4]);
      if (col3.startsWith('http://') || col3.startsWith('https://')) {
        add({
          n: unescapeSql(m4[1]),
          s: unescapeSql(m4[2]),
          p: 'career_jsonld',
          t: col3,
          u: col3,
          d: col4,
        });
      } else {
        add({
          n: unescapeSql(m4[1]),
          s: unescapeSql(m4[2]),
          p: col3,
          t: col4,
        });
      }
    }
  }

  // Standalone single-row inserts at tail of jobtrace_seed.sql (oorwin / bullhorn)
  const standaloneRe =
    /select\s+'((?:[^']|'')*)',\s*case[\s\S]*?else\s+'((?:[^']|'')*)'\s+end,\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*true,\s*'((?:[^']|'')*)',\s*'((?:[^']|'')*)'/gi;
  let sm;
  while ((sm = standaloneRe.exec(sql)) !== null) {
    add({
      n: unescapeSql(sm[1]),
      s: unescapeSql(sm[2]),
      p: unescapeSql(sm[3]),
      t: unescapeSql(sm[4]),
      u: unescapeSql(sm[5]),
      d: unescapeSql(sm[6]),
    });
  }

  for (const extra of kinds.add) add(extra);

  const unknown = KINDS.flatMap((name) => kinds[name]).filter((slug) => !seenSlug.has(slug));
  if (unknown.length) {
    throw new Error(
      `company-kinds.json names employers that are not listed: ${unknown.join(', ')}`,
    );
  }

  companies.sort((a, b) => a.n.localeCompare(b.n, 'en', { sensitivity: 'base' }));

  const providers = {};
  const industries = {};
  for (const c of companies) {
    providers[c.p] = (providers[c.p] || 0) + 1;
    industries[c.i] = (industries[c.i] || 0) + 1;
  }

  return {
    version: 1,
    count: companies.length,
    providers,
    industries,
    companies,
  };
}

const sql = fs.readFileSync(SEED_PATH, 'utf8');
const catalog = buildDirectory(sql, JSON.parse(fs.readFileSync(KINDS_PATH, 'utf8')));
const { companies, industries, ...summary } = catalog;
const payload = `${JSON.stringify(summary, null, 2).slice(0, -2)},\n  "companies": [\n${companies.map(companyLine).join(',\n')}\n  ]\n}\n`;
for (const file of [OUT_PATH, SERVER_COPY_PATH]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, payload, 'utf8');
}

const rawBytes = Buffer.byteLength(payload, 'utf8');
const gzipBytes = zlib.gzipSync(payload, { level: 9 }).length;
console.log(
  `Exported ${catalog.count} companies to ${path.relative(JOB_ROOT, OUT_PATH)} (${(rawBytes / 1024).toFixed(1)} KiB raw, ${(gzipBytes / 1024).toFixed(1)} KiB gzip)`,
);
console.log('Providers:', catalog.providers);
console.log('Industries:', industries);
