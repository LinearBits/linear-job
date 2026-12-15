#!/usr/bin/env node
/**
 * Fails when a sqlc query in backend/db/sqlc/queries has no caller in
 * production Go code. A query only tests use is dead weight that still costs a
 * schema review on every migration, so tests seed with plain SQL instead.
 *
 * A query counts as used when production code names its generated method
 * (`q.Name(` or a method value such as `r.db.Q.Name,`). The generated package
 * (internal/jobdb/postgres) and *_test.go files do not count.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'backend');
const queriesDir = path.join(backend, 'db', 'sqlc', 'queries');
const generated = path.join(backend, 'internal', 'jobdb', 'postgres') + path.sep;

const names = [];
for (const file of fs
  .readdirSync(queriesDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()) {
  for (const match of fs
    .readFileSync(path.join(queriesDir, file), 'utf8')
    .matchAll(/^-- name: (\w+) /gm)) {
    names.push({ name: match[1], file });
  }
}

function productionGo(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'testdata' && !entry.name.startsWith('.')) productionGo(full, out);
    } else if (
      entry.name.endsWith('.go') &&
      !entry.name.endsWith('_test.go') &&
      !full.startsWith(generated)
    ) {
      out.push(fs.readFileSync(full, 'utf8'));
    }
  }
  return out;
}

const source = productionGo(backend).join('\n');
const unused = names.filter(({ name }) => !new RegExp(`\\.${name}\\b`).test(source));

if (unused.length > 0) {
  console.error('sqlc queries with no production caller (delete them, or call them):');
  for (const { name, file } of unused) console.error(`  ${file}: ${name}`);
  process.exit(1);
}
console.log(`sqlc usage check passed (${names.length} queries, all called).`);
