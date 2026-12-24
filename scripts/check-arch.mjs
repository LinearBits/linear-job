#!/usr/bin/env node
/**
 * Frontend architecture gate for linear-job/web:
 *  1. Module isolation: web/modules/<domain>/<id>/ imports only the SDK, React,
 *     lucide-react and @jobs/jobsPaths, and never escapes its own folder.
 *  2. Operator console isolation: web/jobsPlatform/ never imports the sealed
 *     @admin app or the sibling ERP, and never escapes its folder.
 *  3. Layer boundaries inside web/apps/jobs/ (LAYER_ALLOW below).
 *  4. Host seams only: `@/` imports stay within @/lib, @/platform and @/shell
 *     (AGENTS.md); older imports are frozen in hostImportBaseline.json.
 *
 * Zero circular imports, the shrink-only file-size ratchet and the frozen-import
 * ratchet come from `runSuiteArchGate` in @linearbits/arch-tools, loaded through
 * its package export map in the linear-bits checkout beside this repository.
 * `--prune-frozen-imports` drops baseline entries that are no longer used.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FILE_SIZE_RATCHET, MAX_PRODUCTION_FILE_LINES } from './fileSizeRatchet.mjs';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(SCRIPTS_DIR, '..');
const WORKSPACE_DIR = path.dirname(ROOT_DIR);
const WEB_DIR = path.join(ROOT_DIR, 'web');
const JOBS_APP_DIR = path.join(WEB_DIR, 'apps', 'jobs');
const JOBS_PLATFORM_DIR = path.join(WEB_DIR, 'jobsPlatform');
const MODULES_DIR = path.join(WEB_DIR, 'modules');
const ARCH_TOOLS_DIR = path.join(WORKSPACE_DIR, 'linear-bits', 'packages', 'arch-tools');

async function importArchTools(subpath) {
  const manifest = path.join(ARCH_TOOLS_DIR, 'package.json');
  if (!fs.existsSync(manifest)) {
    console.error(
      `linear-job web arch check needs linear-bits checked out beside linear-job (${ARCH_TOOLS_DIR}).`,
    );
    process.exit(1);
  }
  const entry = JSON.parse(fs.readFileSync(manifest, 'utf8')).exports?.[subpath];
  if (!entry) {
    console.error(
      `@linearbits/arch-tools in ${ARCH_TOOLS_DIR} has no "${subpath}" export; update linear-bits.`,
    );
    process.exit(1);
  }
  return import(pathToFileURL(path.join(ARCH_TOOLS_DIR, entry)).href);
}

const { hostAliasClassifier, runSuiteArchGate } = await importArchTools('./suite-gate');

const ALLOWED_MODULE_EXTERNALS = new Set([
  'react',
  'react/jsx-runtime',
  'lucide-react',
  '@linearbits/sdk',
  '@linearbits/sdk/ui',
  '@jobs/jobsPaths',
]);

const LAYER_ALLOW = {
  jobsPaths: new Set(['@host/lib']),
  styles: new Set(),
  lib: new Set(['jobsPaths', '@host/lib']),
  design: new Set(['lib', 'jobsPaths', '@host/lib']),
  platform: new Set(['lib', 'jobsPaths', '@host/lib', '@host/platform']),
  store: new Set([
    'platform',
    'lib',
    'jobsPaths',
    '@host/lib',
    '@host/platform',
    '@host/shell',
    '@host/store',
  ]),
  hooks: new Set([
    'store',
    'platform',
    'lib',
    'jobsPaths',
    '@host/lib',
    '@host/platform',
    '@host/shell',
    '@host/store',
  ]),
  components: new Set(['design', 'lib', 'jobsPaths', '@host/components', '@host/lib']),
  shell: new Set([
    'components',
    'design',
    'hooks',
    'store',
    'platform',
    'lib',
    'jobsPaths',
    '@host/components',
    '@host/content',
    '@host/hooks',
    '@host/lib',
    '@host/platform',
    '@host/shell',
    '@host/store',
    '@host/surfaces',
  ]),
  root: new Set([
    'shell',
    'components',
    'design',
    'hooks',
    'store',
    'platform',
    'lib',
    'jobsPaths',
    'styles',
    '@host/lib',
  ]),
};

const relOf = (file) => path.relative(WEB_DIR, file).replace(/\\/g, '/');

function layerOfAppFile(filePath) {
  const rel = path.relative(JOBS_APP_DIR, filePath).replace(/\\/g, '/');
  if (!rel.includes('/')) {
    if (rel === 'jobsPaths.ts') return 'jobsPaths';
    return 'root';
  }
  return rel.split('/')[0];
}

function layerOfTarget(fromFile, spec) {
  if (spec.startsWith('@jobs/')) {
    const rest = spec.slice('@jobs/'.length);
    const first = rest.split('/')[0];
    if (first === 'jobsPaths' || first === 'jobsPaths.ts') return 'jobsPaths';
    return first;
  }
  if (spec.startsWith('.')) {
    const resolved = path.resolve(path.dirname(fromFile), spec);
    if (resolved.startsWith(JOBS_APP_DIR + path.sep)) {
      return layerOfAppFile(resolved);
    }
    if (path.relative(JOBS_APP_DIR, resolved) === 'jobsPaths') return 'jobsPaths';
    return 'external_relative';
  }
  if (spec.startsWith('@/')) {
    return `@host/${spec.slice(2).split('/')[0]}`;
  }
  return null;
}

function checkModuleFile(file, rel, specs) {
  const violations = [];
  const modParts = path.relative(MODULES_DIR, file).split(path.sep);
  const moduleDir = path.join(MODULES_DIR, modParts[0], modParts[1]);
  for (const spec of specs) {
    if (spec.startsWith('.')) {
      const target = path.resolve(path.dirname(file), spec);
      if (!target.startsWith(moduleDir + path.sep) && target !== moduleDir) {
        violations.push(`module-isolation: ${rel} escapes module directory via "${spec}"`);
      }
      continue;
    }
    if (!ALLOWED_MODULE_EXTERNALS.has(spec) && !spec.startsWith('node:')) {
      violations.push(`module-isolation: ${rel} imports disallowed specifier "${spec}"`);
    }
  }
  return violations;
}

function checkPlatformFile(file, rel, specs) {
  const violations = [];
  for (const spec of specs) {
    if (spec.startsWith('@admin/') || spec === '@admin') {
      violations.push(`jobs-platform-isolation: ${rel} must not import sealed @admin ("${spec}")`);
    } else if (spec.startsWith('@erp/') || spec.startsWith('@erp-platform/')) {
      violations.push(`jobs-platform-isolation: ${rel} must not import sibling ERP ("${spec}")`);
    } else if (spec.startsWith('.')) {
      const target = path.resolve(path.dirname(file), spec);
      if (!target.startsWith(JOBS_PLATFORM_DIR + path.sep) && target !== JOBS_PLATFORM_DIR) {
        violations.push(`jobs-platform-isolation: ${rel} escapes jobsPlatform via "${spec}"`);
      }
    }
  }
  return violations;
}

function checkAppFile(file, rel, specs) {
  const fromLayer = layerOfAppFile(file);
  const allowed = LAYER_ALLOW[fromLayer];
  if (!allowed) return [`layer: ${rel} lives in unrecognized top-level folder "${fromLayer}"`];
  const violations = [];
  for (const spec of specs) {
    const targetLayer = layerOfTarget(file, spec);
    if (!targetLayer || targetLayer === fromLayer) continue;
    if (!allowed.has(targetLayer)) {
      violations.push(`layer: ${rel} (${fromLayer} -> ${targetLayer}) disallowed import "${spec}"`);
    }
  }
  return violations;
}

function checkFile({ absPath, specs }) {
  const rel = relOf(absPath);
  if (absPath.startsWith(MODULES_DIR + path.sep)) return checkModuleFile(absPath, rel, specs);
  if (absPath.startsWith(JOBS_PLATFORM_DIR + path.sep))
    return checkPlatformFile(absPath, rel, specs);
  if (absPath.startsWith(JOBS_APP_DIR + path.sep)) return checkAppFile(absPath, rel, specs);
  return [];
}

process.exitCode = runSuiteArchGate({
  name: 'linear-job web',
  webDir: WEB_DIR,
  boundaryRoot: WORKSPACE_DIR,
  aliases: {
    '@jobs/': JOBS_APP_DIR,
    '@jobs-platform/': JOBS_PLATFORM_DIR,
  },
  exts: new Set(['.ts', '.tsx', '.mts', '.cts']),
  skipDirs: ['node_modules', 'dist'],
  checkFile,
  fileSize: {
    ratchet: FILE_SIZE_RATCHET,
    maxLines: MAX_PRODUCTION_FILE_LINES,
    staleWhenMissing: false,
  },
  serverState: {
    baselineFile: path.join(SCRIPTS_DIR, 'serverStateRatchet.json'),
  },
  smallText: { baselineFile: path.join(SCRIPTS_DIR, 'smallTextRatchet.json') },
  frozenImports: [
    {
      name: 'host-internal',
      classify: hostAliasClassifier({ allow: ['lib', 'platform', 'shell'] }),
      baselineFile: path.join(SCRIPTS_DIR, 'hostImportBaseline.json'),
      hint: 'Import only the host seams (@/lib, @/platform, @/shell/<slice>); promote what you need into a seam.',
    },
  ],
});
