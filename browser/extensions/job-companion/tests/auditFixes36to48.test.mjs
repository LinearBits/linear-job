import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { Window } from 'happy-dom';
import { createPairing } from '../background-pairing.js';
import { createBridgeHandler } from '../background-bridge.js';
import { createCapture } from '../background-capture.js';
import { accountFingerprintFor } from '../background-connection.js';
import { popupRuntime, popupScriptUrl } from './popupHarness.mjs';
import { mount as mountTools, settle as settleTools } from './popupToolsHarness.mjs';
import '../popup-portal.js';
import '../popup-apply-studio.js';

vm.runInThisContext(readFileSync(new URL('../popup-helpers.js', import.meta.url), 'utf8'));

const flush = async (turns = 15) => {
  for (let i = 0; i < turns; i += 1) await new Promise(setImmediate);
};

// Item 36: popup-runtime.js
test('36: undoStageAction captures notes/tags/job at mutation time and statusSelect guards render on job identity', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await flush();

  const calls = [];
  let releaseStatus;
  chrome.runtime.sendMessage = async (msg) => {
    if (msg.action === 'setStatus') {
      calls.push({
        job: msg.job,
        status: msg.status,
        notes: msg.notes,
        tags: msg.tags,
        undoOf: msg.undoOf,
      });
      await new Promise((resolve) => (releaseStatus = resolve));
      return { ok: true, status: msg.status, activityAt: '2026-12-31T10:00:00Z' };
    }
    return { ok: true };
  };

  vm.runInContext(
    `state.settings = { ...state.settings, connected: true, apiBase: 'https://linearbits.com' };
     state.job = { url: 'https://jobs.test/a', canonicalUrl: 'https://jobs.test/a', title: 'Job A', company: 'Acme' };
     state.currentStatus = 'saved';
     currentTags = ['remote'];`,
    context,
  );
  nodes.get('candidateNotes').value = 'Notes for A';
  nodes.get('statusSelect').value = 'applied';
  nodes.get('statusSelect').dispatch('change');
  await flush(5);

  // Switch to Job B and mutate notes/tags before Job A's setStatus resolves.
  vm.runInContext(
    `state.job = { url: 'https://jobs.test/b', canonicalUrl: 'https://jobs.test/b', title: 'Job B', company: 'Beta' };
     currentTags = ['onsite'];`,
    context,
  );
  nodes.get('candidateNotes').value = 'Notes for B';
  nodes.get('role').textContent = 'Job B';

  releaseStatus();
  await flush();

  assert.equal(nodes.get('role').textContent, 'Job B', 'stale response must not overwrite Job B UI');
  assert.equal(calls[0].job.title, 'Job A');
  assert.equal(calls[0].notes, 'Notes for A');
  assert.deepEqual([...calls[0].tags], ['remote']);

  // Trigger undo while still on Job B: must send Job A's captured snapshot and not overwrite Job B UI.
  const undoPromise = vm.runInContext('getToastActionCurrent()?.run?.()', context);
  await flush(5);
  releaseStatus();
  await undoPromise;
  await flush();

  assert.equal(calls[1].job.title, 'Job A');
  assert.equal(calls[1].status, 'saved');
  assert.equal(calls[1].notes, 'Notes for A');
  assert.deepEqual([...calls[1].tags], ['remote']);
  assert.equal(nodes.get('role').textContent, 'Job B');
});

// Items 37 & 38: popup-portal.js
test('37 & 38: popup-portal clears stale state on error, validates url/password, and blocks duplicate saves', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const makeEl = (tag = 'div', id = '') => {
    const listeners = {};
    return {
      tagName: tag.toUpperCase(),
      id,
      className: '',
      textContent: '',
      value: '',
      hidden: false,
      disabled: false,
      dataset: {},
      focused: false,
      focus() { this.focused = true; },
      setAttribute(k, v) { this[k] = v; },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, ev = {}) {
        return Promise.all((listeners[type] || []).map((fn) => fn({ target: this, ...ev })));
      },
    };
  };
  const ids = {};
  for (const id of [
    'portalLoginPanel', 'portalStatusBadge', 'portalEmailText', 'portalUsernameText', 'portalPasswordText',
    'portalCopyEmailBtn', 'portalCopyUsernameBtn', 'portalCopyPasswordBtn', 'portalRevealPasswordBtn',
    'portalFillLoginBtn', 'portalToggleSaveBtn', 'portalCancelSaveBtn', 'portalSaveSubmitBtn',
    'portalRefreshBtn', 'portalOpenSettingsBtn', 'portalHint', 'portalPasswordLabel', 'portalSaveForm',
    'portalSaveUrlInput', 'portalSaveLabelInput', 'portalSaveUsernameInput', 'portalSavePasswordInput',
  ]) ids[id] = makeEl('div', id);

  try {
    globalThis.document = {
      hidden: false,
      getElementById: (id) => ids[id] || null,
      addEventListener() {},
    };
    globalThis.window = { addEventListener() {} };
    let failCreds = false;
    let releaseSave;
    const savedCalls = [];
    const statuses = [];
    const state = { settings: { connected: true }, job: { company: 'Acme', url: 'https://acme.test/j/1' }, application: null };
    const portal = globalThis.LinearJobPopupPortal({
      extensionApi: { storage: { onChanged: { addListener() {} } } },
      state,
      send: async (action, payload) => {
        if (action === 'getPortalCredentials') {
          if (failCreds) throw new Error('network down');
          return {
            connected: true,
            tabHost: 'acme.test',
            portalUrl: 'https://acme.test/login',
            siteKey: 'generic:acme.test',
            siteLabel: 'Acme',
            portalAccount: null,
            identity: { email: 'ada@example.com', username: 'ada', secretsReady: true, hasCustomPassword: true },
          };
        }
        if (action === 'revealPortalPassword') return { password: 'TopSecretPassword!' };
        if (action === 'savePortalAccount') {
          savedCalls.push(payload);
          await new Promise((resolve) => (releaseSave = resolve));
          return { account: { id: 'a1' } };
        }
        return {};
      },
      setStatus: (msg, kind) => statuses.push({ msg, kind }),
      openApp: async () => {},
      writeClipboard: async () => {},
    });

    await portal.loadPortalCredentials();
    await ids.portalRevealPasswordBtn.dispatch('click');
    assert.equal(ids.portalPasswordText.textContent, 'TopSecretPassword!');
    assert.equal(ids.portalCopyEmailBtn.disabled, false);

    // 37: error resets portalData, clears secret, disables controls, and keeps retry hint.
    failCreds = true;
    await portal.loadPortalCredentials();
    assert.equal(ids.portalStatusBadge.textContent, 'Unpaired');
    assert.equal(ids.portalCopyEmailBtn.disabled, true);
    assert.equal(ids.portalPasswordText.textContent, 'Not set yet');
    assert.match(ids.portalHint.textContent, /Could not load portal credentials/);

    // 38: invalid URL and short password are rejected client-side.
    ids.portalSaveUrlInput.value = 'http://insecure.example.com/login';
    ids.portalSavePasswordInput.value = 'StrongPass!1';
    await ids.portalSaveSubmitBtn.dispatch('click');
    assert.equal(savedCalls.length, 0);
    assert.match(statuses.at(-1).msg, /HTTPS/);

    ids.portalSaveUrlInput.value = 'https://acme.test/login';
    ids.portalSavePasswordInput.value = '123';
    await ids.portalSaveSubmitBtn.dispatch('click');
    assert.equal(savedCalls.length, 0);
    assert.match(statuses.at(-1).msg, /6–200/);

    // 38: valid save disables button behind in-flight flag and blocks double-submit.
    failCreds = false;
    ids.portalSavePasswordInput.value = 'StrongPass!1';
    const first = ids.portalSaveSubmitBtn.dispatch('click');
    assert.equal(ids.portalSaveSubmitBtn.disabled, true);
    await ids.portalSaveSubmitBtn.dispatch('click');
    assert.equal(savedCalls.length, 1);
    releaseSave();
    await first;
    assert.equal(ids.portalSaveSubmitBtn.disabled, false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

// Item 39: popup-settings-actions.js
test('39: connect, clearToken, eraseLocalData, and refreshConnection clear full session state', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await flush();

  let currentSettings = { apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs', connected: true, needsReconnect: false };
  let bootCalls = 0;
  let holdBoot = false;
  let releaseBoot;
  chrome.runtime.sendMessage = async (msg) => {
    if (msg.action === 'getSettings') return { ok: true, settings: currentSettings };
    if (msg.action === 'getCompanionBootstrap') {
      bootCalls += 1;
      if (holdBoot) await new Promise((resolve) => (releaseBoot = resolve));
      return { ok: true, profileId: 'fresh' };
    }
    if (msg.action === 'setSettings') {
      currentSettings = { ...currentSettings, connected: !msg.settings?.clearToken };
      return { ok: true, settings: currentSettings };
    }
    if (msg.action === 'localDataSummary') return { ok: true, queued: 0, aiApplyBusy: false };
    if (msg.action === 'eraseLocalData') {
      currentSettings = { ...currentSettings, connected: false };
      return { ok: true, settings: currentSettings };
    }
    if (msg.action === 'getTelemetrySettings') return { ok: true, telemetry: { enabled: false } };
    return { ok: true, items: [] };
  };

  const dirty = () =>
    vm.runInContext(
      `state.bootstrap = { ok: true };
       state.resumes = [{ id: 'r1' }];
       state.activeResumeId = 'r1';
       state.activeResumeVariantId = 'v1';
       state.resumeChoice = 'r1::v1';
       state.lastAttachedResume = { value: 'r1::v1', label: 'CV' };
       state.application = { id: 'app-1' };
       state.matchScore = 88;
       state.matchEstimate = 75;
       state.matchScoreTitle = 'Server';
       state.matchResumeLabel = 'CV';
       state.matchVerdict = 'strong';
       state.atsScored = true;
       state.atsEstimate = true;`,
      context,
    );
  const snapshot = () =>
    JSON.parse(
      vm.runInContext(
        `JSON.stringify({
           bootstrap: state.bootstrap,
           resumesLen: state.resumes.length,
           activeResumeId: state.activeResumeId,
           activeResumeVariantId: state.activeResumeVariantId,
           resumeChoice: state.resumeChoice,
           lastAttachedResume: state.lastAttachedResume,
           application: state.application,
           matchScore: state.matchScore,
           matchEstimate: state.matchEstimate,
           matchScoreTitle: state.matchScoreTitle,
           matchResumeLabel: state.matchResumeLabel,
           matchVerdict: state.matchVerdict,
           atsScored: state.atsScored,
           atsEstimate: state.atsEstimate,
         })`,
        context,
      ),
    );
  const expectedClean = {
    bootstrap: null,
    resumesLen: 0,
    activeResumeId: '',
    activeResumeVariantId: '',
    resumeChoice: '',
    lastAttachedResume: null,
    application: null,
    matchScore: null,
    matchEstimate: null,
    matchScoreTitle: '',
    matchResumeLabel: '',
    matchVerdict: '',
    atsScored: false,
    atsEstimate: false,
  };

  dirty();
  holdBoot = true;
  nodes.get('connect').click();
  await flush(5);
  assert.deepEqual(snapshot(), expectedClean, 'connect clears session state before fresh profile arrives');
  releaseBoot?.();
  await flush();
  assert.ok(bootCalls >= 1);

  dirty();
  holdBoot = false;
  nodes.get('clearToken').click();
  await flush();
  assert.deepEqual(snapshot(), expectedClean, 'clearToken');

  dirty();
  nodes.get('eraseLocalData').click();
  await flush();
  nodes.get('eraseLocalData').click();
  await flush();
  assert.deepEqual(snapshot(), expectedClean, 'eraseLocalData');

  dirty();
  holdBoot = true;
  currentSettings = { ...currentSettings, connected: true };
  await vm.runInContext('refreshConnection()', context);
  assert.deepEqual(snapshot(), expectedClean, 'refreshConnection clears session state before fresh profile arrives');
  releaseBoot?.();
  await flush();
});

// Item 40: background-pairing.js
test('40: pairWithToken checks matching id before writing windowId and confirmPairing locks synchronously', async () => {
  const session = {};
  const removedWindows = [];
  const revokes = [];
  let releaseWindow;
  let releaseComplete;
  let saves = 0;

  const extensionApi = {
    runtime: { getManifest: () => ({ version: '0.11.1' }), getURL: (p) => `chrome-extension://id/${p}` },
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
      session: {
        get: async (k) => ({ [k]: session[k] }),
        set: async (obj) => Object.assign(session, structuredClone(obj)),
        remove: async (k) => delete session[k],
      },
    },
    windows: {
      create: async () => {
        await new Promise((resolve) => (releaseWindow = resolve));
        return { id: 99 };
      },
      remove: async (id) => removedWindows.push(id),
    },
  };

  const pairing = createPairing({
    extensionApi,
    configuredWorkspaceOrigin: '',
    defaultWorkspaceOrigin: 'https://linearbits.com',
    ACCOUNT_ID_KEY: 'linearJobAccountIdV1',
    getAiApplyRunner: () => ({ getState: async () => ({}), toggleGeneration: () => 0 }),
    getSettings: async () => ({ apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs', connectionToken: '' }),
    saveSettings: async () => {
      saves += 1;
      await new Promise((resolve) => (releaseComplete = resolve));
      return { connected: true };
    },
    cleanBase: (v) => v,
    testConnectionSettings: async () => ({}),
    verifyConnectionSettings: async () => ({ profileId: 'p1', body: { accountEmail: 'a@example.com' } }),
    readBootstrapCache: async () => null,
    connection: {
      health: async () => ({ needsReconnect: false }),
      accountFingerprint: async () => '',
      revokeToken: async (s) => revokes.push(s.connectionToken),
    },
  });

  const pairPromise = pairing.handleBridgePair(
    { userActivation: true, connectionToken: 'tok-1', apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs' },
    { url: 'https://linearbits.com/jobs', tab: { id: 1 } },
  );
  await flush(5);

  // Replace pending entry while openConfirmWindow is in flight.
  session.linearJobPendingPairV1 = { id: 'newer-id', createdAt: Date.now(), token: 'tok-2', apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs' };
  releaseWindow();
  await pairPromise;

  assert.equal(session.linearJobPendingPairV1.id, 'newer-id', 'must not overwrite newer pending entry');
  assert.equal(session.linearJobPendingPairV1.windowId, undefined);
  assert.deepEqual(removedWindows, [99], 'orphan confirmation window must be closed');

  // Synchronous confirming lock prevents concurrent confirmPairing calls.
  const c1 = pairing.confirmPairing('newer-id', true, { url: 'chrome-extension://id/popup.html' });
  const c2 = pairing.confirmPairing('newer-id', true, { url: 'chrome-extension://id/popup.html' });
  await assert.rejects(c2, /already in progress/);
  await flush(5);
  releaseComplete();
  const res = await c1;
  assert.equal(res.paired, true);
  assert.equal(saves, 1);
  assert.equal(revokes.includes('tok-2'), false);
});

// Item 41: background-bridge.js
test('41: bridge:getTelemetry strips account-specific fields without verified fingerprint and rejects mismatch', async () => {
  const mine = await accountFingerprintFor('profile-1');
  const other = await accountFingerprintFor('profile-2');
  const handler = createBridgeHandler({
    extensionApi: { runtime: { getManifest: () => ({ version: '0.11.1' }) } },
    getCachedAppBase: () => 'https://linearbits.com/jobs',
    getAiApplyRunner: () => ({
      getState: async () => ({
        enabled: true,
        permission: true,
        active: { title: 'Secret Role', step: 'Filling' },
        last: { id: 'r-old' },
        recentEvents: [{ type: 'submit' }],
        status: { queued: 3, needsUser: 1, entitled: true },
        pauseReason: 'scope',
        error: 'private error',
      }),
    }),
    getSettings: async () => ({ apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs', connectionToken: 'ljx' }),
    publicSettings: async () => ({ apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs', connected: true }),
    readBootstrapCache: async () => ({ applyInboxAddress: 'secret@careers.linearbits.com' }),
    rememberAppTheme: async () => {},
    readCompanionSummary: async () => null,
    capture: {},
    savePendingHandoff: async () => {},
    pairing: {},
    connection: {
      verifyAccountFingerprint: async (fp) => {
        if (fp !== mine) throw new Error('This Chrome is connected to a different Linear Jobs account.');
      },
    },
    liveSync: {},
    tabImport: {},
  });
  const sender = { url: 'https://linearbits.com/jobs', tab: { id: 1, url: 'https://linearbits.com/jobs' } };

  const missing = await handler({ action: 'bridge:getTelemetry' }, sender);
  assert.equal(missing.ok, true);
  assert.equal(missing.telemetry.enabled, true);
  assert.equal(missing.telemetry.active, null);
  assert.equal(missing.telemetry.last, null);
  assert.deepEqual(missing.telemetry.recentEvents, []);
  assert.equal(missing.telemetry.status, null);
  assert.equal(missing.telemetry.error, null);
  assert.equal(missing.aiApply, null);
  assert.equal(missing.aiApplyBusy, false);
  assert.equal(missing.aiApplyQueued, 0);
  assert.equal(missing.activeRunTitle, null);
  assert.equal(missing.applyInboxAddress, null);

  await assert.rejects(
    handler({ action: 'bridge:getTelemetry', accountFingerprint: other }, sender),
    /different Linear Jobs account/,
  );

  const ok = await handler({ action: 'bridge:getTelemetry', accountFingerprint: mine }, sender);
  assert.equal(ok.telemetry.active.title, 'Secret Role');
  assert.equal(ok.applyInboxAddress, 'secret@careers.linearbits.com');
  assert.equal(ok.aiApplyQueued, 3);
});

// Item 42: background-capture.js
test('42: handleOverlayAction keeps notice across transient error and consumes it only after success', async () => {
  const storage = {};
  const session = {};
  const notices = [];
  let shouldFail = true;
  let calls = 0;
  let gate = null;
  let releaseCall = null;
  const area = (values) => ({
    get: async (key) => ({ [key]: values[key] }),
    set: async (next) => Object.assign(values, structuredClone(next)),
  });
  const job = {
    url: 'https://boards.greenhouse.io/acme/jobs/1',
    canonicalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    title: 'Platform Engineer',
    company: 'Acme',
    location: 'Austin, TX',
    description: 'Build and maintain reliable distributed platform systems for engineering teams across every region.',
    ats: 'greenhouse',
    detection: { method: 'json-ld', confidence: 0.95 },
  };
  const cap = createCapture({
    extensionApi: {
      storage: { local: area(storage), session: area(session) },
      windows: { get: async () => ({ focused: true }) },
      permissions: { contains: async () => true },
      tabs: {
        get: async () => ({ id: 9, url: job.url, title: job.title, active: true, status: 'complete' }),
        sendMessage: async (_tabId, msg) => { if (msg.action === 'overlay:showToast') notices.push(msg); return { ok: true }; },
      },
    },
    getSettings: async () => ({ captureMode: 'automatic', connectionToken: 'tok' }),
    saveSettings: async (s) => s,
    isTrustedWorkspaceSenderUrl: () => false,
    isRunnerTab: () => false,
    extractFromTab: async () => job,
    lookupStatus: async () => ({ status: 'untracked', offline: false }),
    jobFit: async () => null,
    cachedStatus: async () => ({ applicationId: 'app-1', updatedAt: '2026-12-31T00:00:00Z' }),
    cacheStatus: async () => {},
    upsertFromPopup: async () => ({ status: 'saved', queued: false }),
    refreshJobOverlay: async () => {},
    setBadge: async () => {},
    apiRequest: async () => {
      calls += 1;
      if (gate) await gate;
      if (shouldFail) throw new Error('temporary network error');
      return { removed: true };
    },
    applicationPayload: (j) => j,
    withStorageKeyLock: (_k, fn) => fn(),
    readOverlayPrefs: async () => ({ pillEnabled: true, snoozedDomains: [] }),
    trackingEnabled: async () => false,
    peekHandoff: async () => null,
    forgetActivity: async () => {},
    notifyWorkspaceTabs: async () => {},
    dwellMs: 0,
  });

  await cap.review(9, job.url);
  const id = notices.at(-1).notice;

  // Transient failure releases lock and retains the notice for retry.
  await assert.rejects(cap.handleOverlayAction('overlay:undoCapture', 9, job.url, id), /temporary network error/);
  assert.equal(calls, 1);

  // Concurrent retries reject the second synchronously; first succeeds and consumes notice.
  shouldFail = false;
  gate = new Promise((resolve) => { releaseCall = resolve; });
  const first = cap.handleOverlayAction('overlay:undoCapture', 9, job.url, id);
  const second = cap.handleOverlayAction('overlay:undoCapture', 9, job.url, id);
  await assert.rejects(second, /out of date/);
  releaseCall();
  const done = await first;
  assert.equal(done.ok, true);

  // Once consumed on success, notice cannot be reused.
  await assert.rejects(cap.handleOverlayAction('overlay:undoCapture', 9, job.url, id), /out of date/);
});

// Item 43: popup-template-editor.js
test('43: template editor blocks saving syntax errors and disables submit while saving', async () => {
  let releaseSave;
  let saveCalls = 0;
  const page = await mountTools(
    { after: (fn) => test.after(fn) },
    {
      replies: {
        'tools:saveSnippets': async (msg) => {
          saveCalls += 1;
          await new Promise((resolve) => (releaseSave = resolve));
          return { snippets: msg.snippets };
        },
      },
    },
  );
  const body = await page.open('snippets');
  [...body.querySelectorAll('button')].find((b) => b.textContent.trim() === 'New').click();
  await settleTools();

  const text = body.querySelector('textarea');
  const form = body.querySelector('form');
  const saveBtn = form.querySelector('button[type="submit"]');

  text.value = 'Hi {{contact';
  page.fire(text, 'input');
  page.fire(form, 'submit');
  await settleTools();
  assert.equal(saveCalls, 0, 'half-brace syntax error must block save');
  assert.match(page.text(page.$('status')), /needs both \{\{ and \}\}/);

  text.value = '{{#if notice}}Open block';
  page.fire(text, 'input');
  page.fire(form, 'submit');
  await settleTools();
  assert.equal(saveCalls, 0, 'unclosed block must block save');
  assert.match(page.text(page.$('status')), /needs a closing/);

  text.value = 'Hi {{contact}}, thanks!';
  page.fire(text, 'input');
  page.fire(form, 'submit');
  assert.equal(saveBtn.disabled, true);
  page.fire(form, 'submit');
  await flush(5);
  assert.equal(saveCalls, 1, 'second submit while saving must be ignored');
  releaseSave();
  await settleTools();
});

// Item 44: popup-track.js
test('44: clearDeadLetters ignores event.detail > 1 and clears its disarm timer handle', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await flush();

  const timers = new Map();
  const cleared = [];
  let nextTimer = 1;
  context.setTimeout = (fn) => {
    const id = nextTimer++;
    timers.set(id, fn);
    return id;
  };
  context.clearTimeout = (id) => {
    cleared.push(id);
    timers.delete(id);
  };
  let clearCalls = 0;
  chrome.runtime.sendMessage = async (msg) => {
    if (msg.action === 'clearDeadLetters') {
      clearCalls += 1;
      return { ok: true, removed: 1 };
    }
    return { ok: true, items: [] };
  };

  nodes.get('clearDeadLetters').textContent = 'Clear all';
  nodes.get('clearDeadLetters').dispatch('click', { detail: 2 });
  await flush();
  assert.equal(nodes.get('clearDeadLetters').textContent, 'Clear all', 'double-click ignored');
  assert.equal(timers.size, 0);

  nodes.get('clearDeadLetters').dispatch('click', { detail: 1 });
  await flush();
  assert.equal(nodes.get('clearDeadLetters').textContent, 'Click again to clear');
  const firstTimer = [...timers.keys()][0];
  assert.ok(firstTimer);

  nodes.get('clearDeadLetters').dispatch('click', { detail: 1 });
  await flush();
  assert.equal(clearCalls, 1);
  assert.ok(cleared.includes(firstTimer), 'disarm timer must be cleared');
});

// Item 45: popup-capture.js
test('45: checkDuplicate catch matches jobKey and shows non-blocking warning', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await flush();

  chrome.runtime.sendMessage = async (msg) => {
    if (msg.action === 'checkDuplicate') throw new Error('boom');
    return { ok: true };
  };
  await vm.runInContext(
    `state.job = { url: 'https://jobs.test/dup', title: 'SRE', company: 'Acme' };
     controllers.checkDuplicate({ url: 'https://jobs.test/dup', title: 'SRE', company: 'Acme' }, {});`,
    context,
  );
  await flush();
  assert.equal(nodes.get('duplicateAlert').hidden, false);
  assert.equal(nodes.get('duplicateAlert').textContent, 'Could not check for duplicates right now.');
});

// Item 46: popup-chrome.js
test('46: respondToPendingPairing guards concurrent calls and disables both buttons until settled', async () => {
  const source = await readFile(popupScriptUrl, 'utf8');
  const { context, nodes, chrome } = popupRuntime(source);
  await flush();

  let releaseConfirm;
  const confirmCalls = [];
  chrome.runtime.sendMessage = async (msg) => {
    if (msg.action === 'confirmPairing') {
      confirmCalls.push(msg);
      await new Promise((resolve) => (releaseConfirm = resolve));
      return { ok: true, paired: true };
    }
    if (msg.action === 'getSettings') return { ok: true, settings: { connected: true, apiBase: 'https://linearbits.com', appBase: 'https://linearbits.com/jobs' } };
    return { ok: true };
  };

  vm.runInContext(
    `renderPendingPairing({ id: 'pair-1', accountEmail: 'a@example.com', confirmationWindowOpen: false });`,
    context,
  );
  const first = vm.runInContext('respondToPendingPairing(true)', context);
  assert.equal(nodes.get('pendingPairingConnect').disabled, true);
  assert.equal(nodes.get('pendingPairingCancel').disabled, true);
  await vm.runInContext('respondToPendingPairing(false)', context);
  assert.equal(confirmCalls.length, 1);

  releaseConfirm();
  await first;
  assert.equal(nodes.get('pendingPairingConnect').disabled, false);
  assert.equal(nodes.get('pendingPairingCancel').disabled, false);
});

// Item 47: popup-apply-studio.js
test('47: Apply Studio sets min date to today and rejects past follow-up dates', async () => {
  const prevDoc = globalThis.document;
  const makeEl = (tag = 'div', id = '') => {
    const listeners = {};
    return {
      tagName: tag.toUpperCase(),
      id,
      value: '',
      min: '',
      textContent: '',
      hidden: false,
      disabled: false,
      dataset: {},
      children: [],
      focused: false,
      focus() { this.focused = true; },
      setAttribute(k, v) { this[k] = v; },
      getAttribute(k) { return this[k]; },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
      dispatch(type, ev = {}) { return Promise.all((listeners[type] || []).map((fn) => fn({ currentTarget: this, target: this, ...ev }))); },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children.length = 0; this.children.push(...nodes); },
      querySelectorAll: () => [],
    };
  };
  const ids = {};
  for (const id of [
    'applyResumeStudio', 'applyResumeSelect', 'quickApplyFollowUpBar', 'quickApplyLogRow',
    'quickAppliedCard', 'quickAppliedSummary', 'quickFollowUpDate', 'markAppliedCustomBtn',
  ]) ids[id] = makeEl('div', id);

  try {
    globalThis.document = { getElementById: (id) => ids[id] || null, createElement: (tag) => makeEl(tag) };
    const statuses = [];
    const logged = [];
    globalThis.LinearJobPopupApplyStudio({
      extensionApi: {},
      state: { settings: { connected: true }, currentStatus: 'saved', job: { title: 'Dev', url: 'https://jobs.test/1' }, resumes: [] },
      elements: { applyResumeSelect: ids.applyResumeSelect },
      send: async () => ({}),
      setStatus: (msg, kind) => statuses.push({ msg, kind }),
      markAppliedWithFollowUp: (_d, iso) => logged.push(iso),
    });

    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const todayIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    assert.equal(ids.quickFollowUpDate.min, todayIso);

    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    ids.quickFollowUpDate.value = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;
    await ids.markAppliedCustomBtn.dispatch('click');
    assert.equal(logged.length, 0);
    assert.equal(statuses.at(-1).kind, 'warn');
    assert.match(statuses.at(-1).msg, /today or a future/);
    assert.equal(ids.quickFollowUpDate.focused, true);

    ids.quickFollowUpDate.value = todayIso;
    await ids.markAppliedCustomBtn.dispatch('click');
    assert.equal(logged.length, 1);
  } finally {
    globalThis.document = prevDoc;
  }
});

// Item 48: job-overlay-filter.js & job-overlay-tools.js
test('48: forget removes why pill and updates bar; pills and badges are scoped per anchor', async (t) => {
  const filterSource = readFileSync(new URL('../job-overlay-filter.js', import.meta.url), 'utf8');
  const toolsSource = readFileSync(new URL('../job-overlay-tools.js', import.meta.url), 'utf8');
  const window = new Window({ url: 'https://board.test/search' });
  t.after(() => window.happyDOM.close());
  window.document.body.innerHTML = `<main><ul>
    <li id="c1"><a id="a1" href="/jobs/101">Role One</a></li>
    <li id="c2"><a id="a2" href="/jobs/102">Role Two</a></li>
  </ul><div id="shared"><a id="s1" href="/jobs/103">Role Three</a><a id="s2" href="/jobs/104">Role Four</a></div></main>`;
  window.eval(filterSource);
  window.eval(toolsSource);
  const { document } = window;
  const filter = window.__linearJobOverlayFilter.createBoardFilter();

  const a1 = document.getElementById('a1');
  const a2 = document.getElementById('a2');
  const s1 = document.getElementById('s1');
  const s2 = document.getElementById('s2');
  const urlMap = new Map([
    ['https://board.test/jobs/101', [a1]],
    ['https://board.test/jobs/102', [a2]],
    ['https://board.test/jobs/103', [s1]],
    ['https://board.test/jobs/104', [s2]],
  ]);
  filter.apply(urlMap, {
    'https://board.test/jobs/101': { mode: 'hide', why: 'Applied' },
    'https://board.test/jobs/102': { mode: 'dim', why: 'Seen' },
    'https://board.test/jobs/103': { mode: 'dim', why: 'Why 3' },
    'https://board.test/jobs/104': { mode: 'dim', why: 'Why 4' },
  });
  assert.ok(document.getElementById('linear-job-board-bar'));
  assert.equal(s1.nextElementSibling?.textContent, 'Why 3');
  assert.equal(s2.nextElementSibling?.textContent, 'Why 4');

  filter.forget(a1);
  assert.equal(a1.nextElementSibling, null, 'why pill must be removed by forget');
  assert.equal(document.getElementById('c1').hasAttribute('data-lj-board'), false);
  assert.equal(document.getElementById('linear-job-board-bar'), null, 'bar must update via drawBar()');

  // Tools feed badges must also be scoped per anchor when sharing a parentElement.
  const state = { destroyed: false, feedProcessed: new WeakMap(), jobState: null, auto: false };
  const pill = document.createElement('div');
  const chip = document.createElement('button');
  const tools = window.__linearJobOverlayTools.createOverlayTools({
    state,
    pillEl: pill,
    answerChipEl: chip,
    highlightStyles: '',
    sendRuntime: async () => ({
      ok: true,
      statuses: {
        'https://board.test/jobs/103': { status: 'saved' },
        'https://board.test/jobs/104': { status: 'applied' },
      },
      marks: {},
    }),
    userClick: (fn) => fn,
    showToast: () => {},
    renderPill: () => {},
    refreshOverlayState: async () => {},
  });
  await tools.scanFeedDuplicates();
  assert.equal(s1.nextElementSibling?.getAttribute('data-lj-feed-badge'), 'saved');
  assert.equal(s2.nextElementSibling?.getAttribute('data-lj-feed-badge'), 'applied');
  tools.teardown();
});
