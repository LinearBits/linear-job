import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  LEETCODE_CSS_FILES,
  LEETCODE_JS_FILES,
  LEETCODE_ORIGINS,
  LEETCODE_ROOMS_KEY,
  LEETCODE_SCRIPT_ID,
  createLeetCodeRooms,
} from '../background-leetcode.js';
import { PRIVILEGED_ACTIONS } from '../background-auth.js';

const catalogSource = readFileSync(new URL('../leetcode-room-catalog.js', import.meta.url), 'utf8');
runInNewContext(catalogSource, { globalThis, URL, URLSearchParams });
const catalog = globalThis.LinearBitsRoomCatalog;

function createMockExtensionApi({
  stored = {},
  granted = false,
  registered = false,
  tabs = [],
} = {}) {
  const local = { ...stored };
  let permissionGranted = granted;
  let scripts = registered
    ? [{ id: LEETCODE_SCRIPT_ID, matches: [...LEETCODE_ORIGINS], js: [...LEETCODE_JS_FILES] }]
    : [];
  const calls = { register: [], unregister: [], insertCSS: [], executeScript: [], removePerm: [] };

  const extensionApi = {
    storage: {
      local: {
        get: async (key) => ({ [key]: local[key] }),
        set: async (obj) => Object.assign(local, obj),
      },
    },
    permissions: {
      contains: async ({ origins }) =>
        permissionGranted && origins.every((o) => LEETCODE_ORIGINS.includes(o)),
      remove: async ({ origins }) => {
        calls.removePerm.push(origins);
        permissionGranted = false;
        return true;
      },
    },
    scripting: {
      getRegisteredContentScripts: async ({ ids } = {}) =>
        ids ? scripts.filter((s) => ids.includes(s.id)) : [...scripts],
      registerContentScripts: async (items) => {
        calls.register.push(items);
        scripts = [...items];
      },
      unregisterContentScripts: async ({ ids }) => {
        calls.unregister.push(ids);
        scripts = scripts.filter((s) => !ids.includes(s.id));
      },
      insertCSS: async (arg) => {
        calls.insertCSS.push(arg);
      },
      executeScript: async (arg) => {
        calls.executeScript.push(arg);
      },
    },
    tabs: {
      query: async () => tabs,
    },
  };

  return {
    extensionApi,
    local,
    calls,
    setGranted: (v) => {
      permissionGranted = v;
    },
  };
}

test('catalog extracts slugs, matches known and guessed rooms, and rejects partial words', () => {
  assert.equal(catalog.extractLeetCodeSlug('/problems/two-sum/'), 'two-sum');
  assert.equal(catalog.extractLeetCodeSlug('/problems/Two-Sum?envType=daily'), 'two-sum');
  assert.equal(catalog.extractLeetCodeSlug('/explore/featured/'), null);
  assert.equal(catalog.isLeetCodeUrl('https://leetcode.com/problems/two-sum/'), true);
  assert.equal(catalog.isLeetCodeUrl('https://cn.leetcode.com/problems/two-sum/'), true);
  assert.equal(catalog.isLeetCodeUrl('https://notleetcode.com/problems/two-sum/'), false);

  assert.equal(catalog.matchPatternRoom('two-sum').linearBitsSlug, 'prefix-sum');
  assert.equal(catalog.matchPatternRoom('two-sum-ii-input-array-is-sorted').character, 'Ness');
  assert.equal(catalog.matchPatternRoom('minimum-window-substring').character, 'Aria');
  assert.equal(catalog.matchPatternRoom('daily-temperatures').character, 'Kael');
  assert.equal(catalog.matchPatternRoom('number-of-islands').chamber, 'breadth-first-search');
  assert.equal(catalog.matchPatternRoom('path-sum').linearBitsSlug, 'binary-tree');
  assert.equal(catalog.matchPatternRoom('maximum-subarray').linearBitsSlug, 'dynamic-programming');
  assert.equal(catalog.matchPatternRoom('maximum-subarray').guessed, undefined);

  assert.equal(catalog.matchPatternRoom('longest-k-distinct-window').guessed, true);
  assert.equal(catalog.matchPatternRoom('count-houses-in-a-circular-street').matched, false);
  assert.equal(catalog.matchPatternRoom('minimum-energy-consumed').matched, false);
  assert.equal(catalog.matchPatternRoom('constructor').matched, false);

  const custom = catalog.matchPatternRoom('two-sum', 'https://learn.example.org:8443/jobs');
  assert.equal(
    custom.roomUrl,
    'https://learn.example.org:8443/learn/rooms-studio?palace=algorithms-house&chamber=prefix-sum&ref=leetcode_ext',
  );
  const unsafe = catalog.matchPatternRoom('two-sum', 'javascript:alert(1)');
  assert.equal(
    unsafe.roomUrl,
    'https://linearbits.com/learn/rooms-studio?palace=algorithms-house&chamber=prefix-sum&ref=leetcode_ext',
  );
});

test('leetcode controller actions are privileged and require optional host permission', async () => {
  assert.ok(PRIVILEGED_ACTIONS.has('leetcode:getState'));
  assert.ok(PRIVILEGED_ACTIONS.has('leetcode:setEnabled'));

  const mock = createMockExtensionApi({ granted: false });
  const controller = createLeetCodeRooms({
    extensionApi: mock.extensionApi,
    getSettings: async () => ({ appBase: 'https://learn.example.org/jobs' }),
    getActiveTab: async () => ({ id: 7, url: 'https://leetcode.com/problems/daily-temperatures/' }),
  });

  const initial = await controller.getState();
  assert.equal(initial.enabled, false);
  assert.equal(initial.hasPermission, false);
  assert.equal(initial.activeSlug, 'daily-temperatures');
  assert.equal(initial.activeRoom.character, 'Kael');
  assert.match(initial.activeRoom.roomUrl, /^https:\/\/learn\.example\.org\/learn\/rooms-studio\?/);

  await assert.rejects(() => controller.setEnabled(true), /Allow access to leetcode\.com/);
  assert.equal(mock.calls.register.length, 0);
});

test('leetcode controller registers, injects, disables, tears down, and syncs on revocation', async () => {
  const mock = createMockExtensionApi({
    granted: true,
    tabs: [{ id: 12, url: 'https://leetcode.com/problems/two-sum/' }],
  });
  const controller = createLeetCodeRooms({
    extensionApi: mock.extensionApi,
    getSettings: async () => ({ appBase: 'https://linearbits.com/jobs' }),
    getActiveTab: async () => ({ id: 12, url: 'https://leetcode.com/problems/two-sum/' }),
  });

  const enabled = await controller.setEnabled(true);
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.registered, true);
  assert.equal(mock.local[LEETCODE_ROOMS_KEY], true);
  assert.equal(mock.calls.register.length, 1);
  assert.deepEqual(mock.calls.register[0][0].js, LEETCODE_JS_FILES);
  assert.deepEqual(mock.calls.register[0][0].css, LEETCODE_CSS_FILES);
  assert.equal(mock.calls.insertCSS.length, 1);
  assert.equal(mock.calls.executeScript.length, 1);

  // Revoke permission externally -> syncRegistration cleans up
  mock.setGranted(false);
  assert.equal(await controller.syncRegistration(), false);
  assert.equal(mock.local[LEETCODE_ROOMS_KEY], false);
  assert.ok(mock.calls.unregister.length >= 1);

  // Re-enable then disable cleanly removes only LeetCode origins and disposes open tabs
  mock.setGranted(true);
  await controller.setEnabled(true);
  const disabled = await controller.setEnabled(false);
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.registered, false);
  assert.deepEqual(mock.calls.removePerm[0], LEETCODE_ORIGINS);
  assert.ok(mock.calls.executeScript.some((call) => typeof call.func === 'function'));
});
