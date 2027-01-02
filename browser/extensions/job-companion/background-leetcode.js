// Opt-in LeetCode Spatial Memory Rooms controller.
// Registers/unregisters the content script dynamically using optional host
// permissions so Job Companion's install-time permissions stay scoped to
// LinearBits origins.

export const LEETCODE_ROOMS_KEY = 'linearJobLeetCodeRoomsEnabled';
export const LEETCODE_SCRIPT_ID = 'linear-job-leetcode-rooms';
export const LEETCODE_ORIGINS = ['https://leetcode.com/*', 'https://*.leetcode.com/*'];
export const LEETCODE_JS_FILES = [
  'leetcode-room-catalog.js',
  'leetcode-room-overlay.js',
  'leetcode-content.js',
];
export const LEETCODE_CSS_FILES = ['leetcode-content.css'];

export function teardownLeetCodeRoomOverlay() {
  try {
    globalThis.LinearBitsRoomContent?.dispose?.();
    return true;
  } catch {
    return false;
  }
}

export function createLeetCodeRooms({
  extensionApi,
  getSettings,
  getActiveTab,
  defaultWorkspaceOrigin = 'https://linearbits.com',
}) {
  const catalog = () => globalThis.LinearBitsRoomCatalog;

  async function learnOrigin() {
    try {
      const settings = await getSettings?.();
      if (settings?.appBase) return new URL(settings.appBase).origin;
    } catch {
      // Fall back to default workspace origin.
    }
    return defaultWorkspaceOrigin;
  }

  async function hasPermission() {
    if (!extensionApi.permissions?.contains) return false;
    return Boolean(
      await Promise.resolve(extensionApi.permissions.contains({ origins: LEETCODE_ORIGINS })).catch(
        () => false,
      ),
    );
  }

  async function isRegistered() {
    if (!extensionApi.scripting?.getRegisteredContentScripts) return false;
    try {
      const scripts = await extensionApi.scripting.getRegisteredContentScripts({
        ids: [LEETCODE_SCRIPT_ID],
      });
      return Array.isArray(scripts) && scripts.some((s) => s?.id === LEETCODE_SCRIPT_ID);
    } catch {
      return false;
    }
  }

  async function readStoredEnabled() {
    const stored = await extensionApi.storage?.local?.get?.(LEETCODE_ROOMS_KEY).catch(() => ({}));
    return stored?.[LEETCODE_ROOMS_KEY] === true;
  }

  async function registerScript() {
    if (!extensionApi.scripting?.registerContentScripts) return;
    await Promise.resolve(
      extensionApi.scripting.unregisterContentScripts?.({ ids: [LEETCODE_SCRIPT_ID] }),
    ).catch(() => {});
    const registration = {
      id: LEETCODE_SCRIPT_ID,
      matches: [...LEETCODE_ORIGINS],
      js: [...LEETCODE_JS_FILES],
      css: [...LEETCODE_CSS_FILES],
      runAt: 'document_idle',
    };
    try {
      await extensionApi.scripting.registerContentScripts([
        { ...registration, persistAcrossSessions: true },
      ]);
    } catch {
      await extensionApi.scripting.registerContentScripts([registration]);
    }
  }

  async function unregisterScript() {
    if (!extensionApi.scripting?.unregisterContentScripts) return;
    await Promise.resolve(
      extensionApi.scripting.unregisterContentScripts({ ids: [LEETCODE_SCRIPT_ID] }),
    ).catch(() => {});
  }

  async function injectIntoOpenTabs() {
    if (!extensionApi.tabs?.query || !extensionApi.scripting?.executeScript) return;
    const tabs = await Promise.resolve(
      extensionApi.tabs.query({ url: LEETCODE_ORIGINS }),
    ).catch(() => []);
    for (const tab of Array.isArray(tabs) ? tabs : []) {
      if (!tab?.id) continue;
      if (extensionApi.scripting.insertCSS) {
        await Promise.resolve(
          extensionApi.scripting.insertCSS({
            target: { tabId: tab.id },
            files: [...LEETCODE_CSS_FILES],
          }),
        ).catch(() => {});
      }
      await Promise.resolve(
        extensionApi.scripting.executeScript({
          target: { tabId: tab.id },
          files: [...LEETCODE_JS_FILES],
        }),
      ).catch(() => {});
    }
  }

  async function teardownOpenTabs() {
    if (!extensionApi.tabs?.query || !extensionApi.scripting?.executeScript) return;
    const tabs = await Promise.resolve(
      extensionApi.tabs.query({ url: LEETCODE_ORIGINS }),
    ).catch(() => []);
    for (const tab of Array.isArray(tabs) ? tabs : []) {
      if (!tab?.id) continue;
      await Promise.resolve(
        extensionApi.scripting.executeScript({
          target: { tabId: tab.id },
          func: teardownLeetCodeRoomOverlay,
        }),
      ).catch(() => {});
    }
  }

  async function getState() {
    const [storedEnabled, permission, registered, origin, tab] = await Promise.all([
      readStoredEnabled(),
      hasPermission(),
      isRegistered(),
      learnOrigin(),
      getActiveTab?.().catch(() => null),
    ]);
    const enabled = storedEnabled && permission;
    const cat = catalog();
    let activeSlug = null;
    let activeRoom = null;
    if (cat && tab?.url && cat.isLeetCodeUrl(tab.url)) {
      try {
        activeSlug = cat.extractLeetCodeSlug(new URL(tab.url).pathname);
        if (activeSlug) activeRoom = cat.matchPatternRoom(activeSlug, origin);
      } catch {
        // Ignore malformed URLs.
      }
    }
    return {
      enabled,
      hasPermission: permission,
      registered,
      learnOrigin: origin,
      activeSlug,
      activeRoom,
    };
  }

  async function setEnabled(nextEnabled) {
    const enable = nextEnabled === true;
    if (enable) {
      if (!(await hasPermission())) {
        throw new Error('Allow access to leetcode.com before enabling memory rooms.');
      }
      await registerScript();
      await extensionApi.storage?.local?.set?.({ [LEETCODE_ROOMS_KEY]: true });
      await injectIntoOpenTabs();
      return getState();
    }
    await teardownOpenTabs();
    await unregisterScript();
    await extensionApi.storage?.local?.set?.({ [LEETCODE_ROOMS_KEY]: false });
    if (extensionApi.permissions?.remove) {
      await Promise.resolve(
        extensionApi.permissions.remove({ origins: LEETCODE_ORIGINS }),
      ).catch(() => {});
    }
    return getState();
  }

  async function syncRegistration() {
    const [storedEnabled, permission, registered] = await Promise.all([
      readStoredEnabled(),
      hasPermission(),
      isRegistered(),
    ]);
    if (storedEnabled && !permission) {
      await unregisterScript();
      await extensionApi.storage?.local?.set?.({ [LEETCODE_ROOMS_KEY]: false });
      return false;
    }
    if (storedEnabled && permission && !registered) {
      await registerScript();
      return true;
    }
    if (!storedEnabled && registered) {
      await unregisterScript();
      return false;
    }
    return storedEnabled && permission;
  }

  const actions = {
    'leetcode:getState': getState,
    'leetcode:setEnabled': ({ enabled }) => setEnabled(enabled),
  };

  return {
    handle: async (message) => ({ ok: true, ...(await actions[message.action](message)) }),
    getState,
    setEnabled,
    syncRegistration,
  };
}
