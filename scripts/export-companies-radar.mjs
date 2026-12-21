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
 *                        k?: string[] }> }
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const JOB_ROOT = path.resolve(SCRIPTS_DIR, '..');
const SEED_PATH = path.resolve(
  JOB_ROOT,
  '..',
  'linear-bits',
  'backend',
  'db',
  'seeds',
  'jobtrace_seed.sql',
);
const KINDS_PATH = path.join(SCRIPTS_DIR, 'company-kinds.json');
const OUT_PATH = path.join(JOB_ROOT, 'web', 'apps', 'jobs', 'lib', 'radar', 'companies-radar.json');
const SERVER_COPY_PATH = path.join(JOB_ROOT, 'backend', 'internal', 'careersite', 'companies.json');
const KINDS = ['consulting', 'government', 'staffing'];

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
  for (const c of companies) {
    providers[c.p] = (providers[c.p] || 0) + 1;
  }

  return {
    version: 1,
    count: companies.length,
    providers,
    companies,
  };
}

const sql = fs.readFileSync(SEED_PATH, 'utf8');
const catalog = buildDirectory(sql, JSON.parse(fs.readFileSync(KINDS_PATH, 'utf8')));
const { companies, ...summary } = catalog;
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
