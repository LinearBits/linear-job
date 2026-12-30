import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('WXT builds Chrome MV3 and Firefox MV3 manifests with expected extension metadata', (t) => {
  const chromePath = join(root, 'dist-wxt/chrome-mv3/manifest.json');
  const firefoxPath = join(root, 'dist-wxt/firefox-mv3/manifest.json');
  if (!existsSync(chromePath) || !existsSync(firefoxPath)) {
    t.skip('Run npm run build:wxt after build.mjs first.');
    return;
  }
  const chromeManifest = JSON.parse(readFileSync(chromePath, 'utf8'));
  const firefoxManifest = JSON.parse(readFileSync(firefoxPath, 'utf8'));
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(firefoxManifest.manifest_version, 3);
  assert.ok(chromeManifest.side_panel?.default_path, 'Chrome MV3 keeps sidePanel');
  assert.equal(firefoxManifest.browser_specific_settings?.gecko?.id, 'job-companion@linearbits.com');
  assert.ok(firefoxManifest.sidebar_action?.default_panel, 'Firefox MV3 maps sidePanel to sidebar_action');
});
