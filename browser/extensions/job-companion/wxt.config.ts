import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'wxt';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  srcDir: 'wxt',
  entrypointsDir: 'entrypoints',
  outDir: 'dist-wxt',
  outDirTemplate: '{{browser}}-mv{{manifestVersion}}',
  publicDir: 'wxt/public',
  hooks: {
    'build:publicAssets': async (_wxt, files) => {
      const chromeDist = resolve(rootDir, 'dist/chrome');
      if (!existsSync(chromeDist)) return;
      const walk = async (dir, prefix = '') => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          const abs = resolve(dir, entry.name);
          if (entry.isDirectory()) {
            await walk(abs, rel);
          } else if (
            rel !== 'manifest.json' &&
            rel !== 'background.bundle.js' &&
            rel !== 'linearbits-bridge.js'
          ) {
            files.push({ absoluteSrc: abs, relativeDest: rel });
          }
        }
      };
      await walk(chromeDist);
    },
  },
  manifest: ({ browser }) => ({
    name: 'Job Companion',
    short_name: 'Job Companion',
    version: '0.11.1',
    description:
      'Capture jobs, check ATS fit, autofill forms, track applications, and optionally run AI Apply with Linear Jobs.',
    homepage_url: 'https://linearbits.com/',
    permissions: [
      'activeTab',
      'alarms',
      'contextMenus',
      'favicon',
      'notifications',
      'omnibox',
      'scripting',
      ...(browser === 'firefox' ? [] : ['sidePanel']),
      'storage',
      'tabs',
    ],
    host_permissions: ['https://linearbits.com/*', 'https://www.linearbits.com/*'],
    optional_host_permissions: ['https://*/*', 'http://*/*', '<all_urls>'],
    omnibox: { keyword: 'lj' },
    action: {
      default_title: 'Job Companion',
      default_popup: 'popup.html',
      default_icon: {
        16: 'icons/icon16.png',
        32: 'icons/icon32.png',
        48: 'icons/icon48.png',
        96: 'icons/icon96.png',
        128: 'icons/icon128.png',
      },
    },
    icons: {
      16: 'icons/icon16.png',
      32: 'icons/icon32.png',
      48: 'icons/icon48.png',
      96: 'icons/icon96.png',
      128: 'icons/icon128.png',
    },
    ...(browser === 'firefox'
      ? {
          sidebar_action: {
            default_panel: 'popup.html',
            default_title: 'Job Companion',
          },
          browser_specific_settings: {
            gecko: {
              id: 'job-companion@linearbits.com',
              strict_min_version: '128.0',
              data_collection_permissions: { required: ['none'] },
            },
          },
        }
      : {
          side_panel: { default_path: 'popup.html' },
        }),
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+J' },
        description: 'Open Job Companion',
      },
      _execute_side_panel: {
        suggested_key: { default: 'Alt+Shift+K' },
        description: 'Open Linear Jobs Side Panel',
      },
    },
  }),
});
