import assert from 'node:assert/strict';
import { storedToken } from './tokenVaultHarness.mjs';

export async function runReliabilityAccountTests(harness, { operation, clone }) {
  const { storage, listeners, requests, send } = harness;

  const accountAOperation = clone(operation);
  accountAOperation.id = 'account-a-queued';
  accountAOperation.payload.clientEventId = accountAOperation.id;
  accountAOperation.payload.url = 'https://jobs.example.com/job/account-a';
  accountAOperation.payload.canonicalUrl = accountAOperation.payload.url;
  accountAOperation.nextAttemptAt = Date.now() + 60 * 60 * 1000;
  storage.linearJobOutbox = [accountAOperation];
  storage.linearJobBootstrapCache = {
    updatedAt: new Date().toISOString(),
    profileSummary: { fullName: 'Person A' },
    answers: [{ question: 'What is your citizenship?', answer: 'Account A answer' }],
  };
  storage.linearJobNotesTags = { 'account-a': { notes: 'Private account A notes' } };
  storage.linearJobStatusCache = { 'account-a': { status: 'applied' } };
  storage.linearJobRecentJobsV1 = [{ title: 'Account A role', url: accountAOperation.payload.url }];
  storage.linearJobSnapshotsV1 = [{ id: 'account-a', markdown: 'Private account A snapshot' }];
  storage.linearJobAiApply = { enabled: true, recentEvents: [{ detail: 'Account A run' }] };
  const consent = await send({ action: 'setTelemetryEnabled', enabled: true });
  assert.equal(consent.telemetry.enabled, true);
  storage['companion:telemetry'].queue = [{ type: 'extraction' }];
  const blockedSwitch = await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  assert.equal(blockedSwitch.ok, false);
  assert.match(blockedSwitch.error, /Pause AI Apply/);
  assert.equal((await send({ action: 'getTelemetrySettings' })).telemetry.queued, 1);
  assert.equal(await storedToken(storage), 'replacement-token');
  storage.linearJobAiApply.enabled = false;

  const switchToB = await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  assert.equal(switchToB.ok, true);
  const { telemetry } = await send({ action: 'getTelemetrySettings' });
  assert.equal(telemetry.enabled, false);
  assert.equal(telemetry.queued, 0);
  assert.equal(storage.linearJobOutbox.length, 0);
  assert.deepEqual(storage.linearJobNotesTags, {});
  assert.deepEqual(storage.linearJobStatusCache, {});
  assert.deepEqual(storage.linearJobRecentJobsV1, []);
  assert.deepEqual(storage.linearJobSnapshotsV1, []);
  // Only account B's own verified /bootstrap is cached; nothing of A carries over.
  assert.equal(storage.linearJobBootstrapCache.profileSummary.fullName, 'Person B');
  assert.equal(storage.linearJobAccountDataV1['https://api.example.com|profile-a'].linearJobOutbox.length, 1);
  assert.equal(
    'linearJobBootstrapCache' in storage.linearJobAccountDataV1['https://api.example.com|profile-a'],
    false,
    'archives never keep a profile or saved-answer copy',
  );
  assert.equal(JSON.stringify(storage).includes('Account A answer'), false);
  const accountBBootstrap = await send({ action: 'getCompanionBootstrap' });
  assert.equal(accountBBootstrap.profileSummary.fullName, 'Person B');
  const accountBAnswer = await send({ action: 'suggestAnswer', question: 'What is your citizenship?' });
  assert.equal(accountBAnswer.answer, '');
  assert.equal(
    requests.some((request) => request.options.headers.Authorization === 'Bearer other-account-token' &&
      String(request.options.body || '').includes('/job/account-a')),
    false,
  );

  const switchBackToA = await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });
  assert.equal(switchBackToA.ok, true);
  assert.equal(storage.linearJobOutbox[0].id, 'account-a-queued');
  assert.equal(
    storage.linearJobBootstrapCache.profileSummary.fullName,
    'Person A',
    'the profile comes from the verified /bootstrap, never from the archive',
  );
  assert.equal((await send({ action: 'getCompanionBootstrap' })).profileSummary.fullName, 'Person A');
  assert.equal(storage.linearJobNotesTags['account-a'].notes, 'Private account A notes');
  assert.equal(storage.linearJobRecentJobsV1[0].title, 'Account A role');
  assert.equal(storage.linearJobSnapshotsV1[0].id, 'account-a');
  storage.linearJobAiApply.enabled = true;
  await send({ action: 'setTelemetryEnabled', enabled: true });
  const blockedDisconnect = await send({ action: 'setSettings', settings: { clearToken: true } });
  assert.equal(blockedDisconnect.ok, false);
  assert.match(blockedDisconnect.error, /Pause AI Apply/);
  assert.equal((await send({ action: 'getTelemetrySettings' })).telemetry.enabled, true);
  assert.equal(await storedToken(storage), 'replacement-token');
  storage.linearJobAiApply.enabled = false;
  storage.linearJobAiApply.pendingFinish = { runId: 'pending-run' };
  const pendingDisconnect = await send({ action: 'setSettings', settings: { clearToken: true } });
  assert.equal(pendingDisconnect.ok, false);
  assert.equal(await storedToken(storage), 'replacement-token');
  delete storage.linearJobAiApply.pendingFinish;
  storage.linearJobAccountDataV1 = {
    ...storage.linearJobAccountDataV1,
    'https://api.example.com|legacy': {
      linearJobOutbox: [],
      linearJobBootstrapCache: { answers: [{ question: 'Q', answer: 'Archived legacy answer' }] },
    },
  };
  harness.sessionStorage.linearJobSavedAnswersV1 = [{ question: 'Q', answer: 'Session answer' }];
  await send({ action: 'setSettings', settings: { clearToken: true } });
  assert.equal((await send({ action: 'getTelemetrySettings' })).telemetry.enabled, false);
  assert.equal(storage.linearJobBootstrapCache, null);
  assert.equal(JSON.stringify(storage).includes('Archived legacy answer'), false);
  assert.equal(harness.sessionStorage.linearJobSavedAnswersV1, undefined);
  assert.equal(storage.linearJobOutbox[0].id, 'account-a-queued', 'queued work survives Disconnect');
  assert.equal(storage.linearJobNotesTags['account-a'].notes, 'Private account A notes');
  assert.deepEqual(await send({ action: 'getCompanionBootstrap' }), { ok: true, connected: false });
  const disconnectedAnswer = await send({ action: 'suggestAnswer', question: 'What is your citizenship?' });
  assert.equal(disconnectedAnswer.answer, '');
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  const ordinaryFetch = globalThis.fetch;
  let releaseBootstrap = () => {};
  let bootstrapEntered = () => {};
  const bootstrapWait = new Promise((resolve) => { releaseBootstrap = resolve; });
  const bootstrapStarted = new Promise((resolve) => { bootstrapEntered = resolve; });
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/bootstrap') && options.headers.Authorization === 'Bearer replacement-token') {
      bootstrapEntered();
      await bootstrapWait;
    }
    return ordinaryFetch(url, options);
  };
  const oldBootstrap = send({ action: 'getCompanionBootstrap', refresh: true });
  await bootstrapStarted;
  await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  releaseBootstrap();
  assert.equal((await oldBootstrap).ok, false);
  assert.equal(
    storage.linearJobBootstrapCache.profileSummary.fullName,
    'Person B',
    'account A’s late profile never lands in account B',
  );
  globalThis.fetch = ordinaryFetch;
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  let releaseOldResponses = () => {};
  let bothRequestsStarted = () => {};
  let startedOldRequests = 0;
  const oldResponseWait = new Promise((resolve) => { releaseOldResponses = resolve; });
  const oldRequestsStarted = new Promise((resolve) => { bothRequestsStarted = resolve; });
  globalThis.fetch = async (url, options) => {
    const oldAccount = options.headers.Authorization === 'Bearer replacement-token';
    const answerRequest = String(url).includes('/answers/suggest');
    const resumeRequest = String(url).includes('/resumes/res-1/file');
    if (!oldAccount || (!answerRequest && !resumeRequest)) return ordinaryFetch(url, options);
    startedOldRequests += 1;
    if (startedOldRequests === 2) bothRequestsStarted();
    await oldResponseWait;
    if (answerRequest) {
      return { ok: true, status: 200, async json() { return { answer: 'Account A answer', source: 'vault' }; } };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/pdf' },
      async arrayBuffer() { return new Uint8Array([1, 2, 3]).buffer; },
    };
  };
  const oldAnswer = send({ action: 'suggestAnswer', question: 'What is your citizenship?' });
  const oldResume = send({ action: 'downloadResumeFile', resumeId: 'res-1' });
  await oldRequestsStarted;
  await send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  releaseOldResponses();
  assert.equal((await oldAnswer).answer, '');
  assert.equal((await oldResume).ok, false);
  globalThis.fetch = ordinaryFetch;
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  const firstFeedUrl = 'https://jobs.example.com/job/feed-account-a-1';
  const secondFeedUrl = 'https://jobs.example.com/job/feed-account-a-2';
  const saveStorage = globalThis.chrome.storage.local.set;
  let initialFeedWrite;
  const firstFeedWriteStarted = new Promise((resolve) => { initialFeedWrite = resolve; });
  let resumeFeedWrite;
  const feedWritePaused = new Promise((resolve) => { resumeFeedWrite = resolve; });
  let pausedFeedWrite = false;
  globalThis.chrome.storage.local.set = async (values) => {
    if (!pausedFeedWrite && values.linearJobOutbox?.some((item) => item.payload.canonicalUrl === firstFeedUrl)) {
      pausedFeedWrite = true;
      initialFeedWrite();
      await feedWritePaused;
    }
    return saveStorage(values);
  };
  await send({
    action: 'setSettings',
    settings: {
      apiBase: 'https://api.example.com',
      appBase: 'https://linearbits.com/jobs',
      connectionToken: 'replacement-token',
    },
  });
  const batchSave = send(
    {
      action: 'bridge:importJobs',
      userActivation: true,
      jobs: [
        { url: firstFeedUrl, title: 'Account A first role' },
        { url: secondFeedUrl, title: 'Account A second role' },
      ],
    },
    { id: 'linear-job-extension', frameId: 0, url: 'https://linearbits.com/jobs', tab: { id: 3, url: 'https://linearbits.com/jobs' } },
  );
  await firstFeedWriteStarted;
  const switchDuringBatch = send({ action: 'setSettings', settings: { connectionToken: 'other-account-token' } });
  await new Promise((resolve) => setImmediate(resolve));
  resumeFeedWrite();
  const [batchResult, switched] = await Promise.all([batchSave, switchDuringBatch]);
  globalThis.chrome.storage.local.set = saveStorage;
  assert.equal(switched.ok, true);
  await send({ action: 'flushOutbox' });
  assert.equal(storage.linearJobOutbox.some((op) => op.payload.canonicalUrl === secondFeedUrl), false);
  assert.equal(requests.some((request) => request.options.headers.Authorization === 'Bearer other-account-token' &&
    String(request.options.body || '').includes('/feed-account-a-2')), false);
  assert.equal(batchResult.code, 'connection_changed');
  await send({ action: 'setSettings', settings: { connectionToken: 'replacement-token' } });

  const baseFetch = globalThis.fetch;
  let releaseSlowFetch = () => {};
  let markSlowFetchEntered = () => {};
  const slowFetch = new Promise((resolve) => {
    releaseSlowFetch = resolve;
  });
  const enteredSlowFetch = new Promise((resolve) => {
    markSlowFetchEntered = resolve;
  });
  let gated = true;
  globalThis.fetch = async (url, options) => {
    if (gated) {
      gated = false;
      markSlowFetchEntered();
      await slowFetch;
    }
    return baseFetch(url, options);
  };
  const dueOperation = clone(operation);
  dueOperation.id = 'due-operation';
  dueOperation.payload.clientEventId = dueOperation.id;
  dueOperation.payload.url = 'https://jobs.example.com/job/due';
  dueOperation.payload.canonicalUrl = dueOperation.payload.url;
  dueOperation.payload.detection.fingerprint = 'due-fingerprint';
  dueOperation.attempts = 1;
  dueOperation.nextAttemptAt = 0;
  dueOperation.terminal = false;
  dueOperation.paused = false;
  const backedOffOperation = clone(dueOperation);
  backedOffOperation.id = 'backed-off-operation';
  backedOffOperation.payload.clientEventId = backedOffOperation.id;
  backedOffOperation.payload.url = 'https://jobs.example.com/job/backed-off';
  backedOffOperation.payload.canonicalUrl = backedOffOperation.payload.url;
  backedOffOperation.payload.detection.fingerprint = 'backed-off-fingerprint';
  backedOffOperation.nextAttemptAt = Date.now() + 60 * 60 * 1000;
  storage.linearJobOutbox = [dueOperation, backedOffOperation];
  listeners.alarm({ name: 'linear-job-outbox' });
  await enteredSlowFetch;
  const forcedFlush = send({ action: 'flushOutbox' });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  releaseSlowFetch();
  const forcedResult = await forcedFlush;
  assert.equal(forcedResult.ok, true);
  assert.deepEqual(storage.linearJobOutbox, [], 'an explicit retry ignores backoff even behind an in-flight flush');
  globalThis.fetch = baseFetch;

  // Disconnect and erase local data: every account-scoped key and archive goes,
  // the server addresses stay, and it waits for AI Apply like Disconnect does.
  storage.linearJobOutbox = [clone(dueOperation)];
  storage.linearJobDeadLetters = [clone(backedOffOperation)];
  storage.linearJobAccountDataV1 = {
    'https://api.example.com|profile-b': {
      linearJobOutbox: [clone(dueOperation), clone(backedOffOperation)],
      linearJobNotesTags: { 'account-b': { notes: 'Archived account B notes' } },
    },
  };
  storage.linearJobNotesTags = { 'account-a': { notes: 'Private account A notes' } };
  storage.linearJobSnippetsV1 = [{ label: 'Portfolio', value: 'https://example.com' }];
  storage.linearJobWeeklyGoal = { target: 5 };
  harness.sessionStorage.linearJobSavedAnswersV1 = [{ question: 'Q', answer: 'Session answer' }];
  storage.linearJobAiApply = { enabled: true };
  const summary = await send({ action: 'localDataSummary' });
  assert.deepEqual(
    { queued: summary.queued, archivedAccounts: summary.archivedAccounts, aiApplyBusy: summary.aiApplyBusy },
    { queued: 4, archivedAccounts: 1, aiApplyBusy: true },
  );
  const refused = await send({ action: 'eraseLocalData' });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /Pause AI Apply/);
  assert.equal(storage.linearJobOutbox.length, 1);
  storage.linearJobAiApply = { enabled: false };
  const fromPage = await send(
    { action: 'eraseLocalData' },
    { id: 'linear-job-extension', tab: { id: 3 }, url: 'https://linearbits.com/jobs' },
  );
  assert.deepEqual(fromPage, { ok: false, error: 'Unauthorized sender.' });

  const erased = await send({ action: 'eraseLocalData' });
  assert.equal(erased.ok, true);
  assert.equal(erased.queued, 4);
  assert.equal(erased.settings.connected, false);
  for (const key of [
    'linearJobOutbox',
    'linearJobDeadLetters',
    'linearJobAccountDataV1',
    'linearJobAccountIdV1',
    'linearJobNotesTags',
    'linearJobSnippetsV1',
    'linearJobWeeklyGoal',
    'linearJobBootstrapCache',
    'linearJobStatusCache',
    'linearJobRecentJobsV1',
  ]) {
    assert.equal(storage[key], undefined, key);
  }
  assert.equal(harness.sessionStorage.linearJobSavedAnswersV1, undefined);
  assert.equal(await storedToken(storage), '');
  assert.equal(storage.linearJobSettings.apiBase, 'https://api.example.com');
  assert.equal(JSON.stringify(storage).includes('notes'), false);

  // Protected archives survive MAX_ARCHIVED_ACCOUNTS eviction, and a storage quota failure
  // aborts the switch without dropping other accounts' queues, dead letters, or notes.
  harness.setFetchMode('success');
  harness.setBootstrapProfiles({
    'token-1': { profileId: 'profile-1', fullName: 'Person 1' },
    'token-2': { profileId: 'profile-2', fullName: 'Person 2' },
    'token-3': { profileId: 'profile-3', fullName: 'Person 3' },
    'token-4': { profileId: 'profile-4', fullName: 'Person 4' },
    'token-5': { profileId: 'profile-5', fullName: 'Person 5' },
  });
  const makeQueueItem = (id) => ({
    ...clone(dueOperation),
    id,
    payload: {
      ...clone(dueOperation.payload),
      clientEventId: id,
      url: `https://jobs.example.com/job/${id}`,
      canonicalUrl: `https://jobs.example.com/job/${id}`,
      detection: { ...clone(dueOperation.payload.detection), fingerprint: `fp-${id}` },
    },
  });
  const reconnectA = await send({
    action: 'setSettings',
    settings: { apiBase: 'https://api.example.com', connectionToken: 'replacement-token' },
  });
  assert.equal(reconnectA.ok, true);
  assert.equal(storage.linearJobAccountIdV1, 'https://api.example.com|profile-a');

  storage.linearJobOutbox = [makeQueueItem('outbox-a')];
  storage.linearJobDeadLetters = [makeQueueItem('dead-a')];
  storage.linearJobNotesTags = { 'job-a': { notes: 'Active A note' } };
  storage.linearJobAccountDataV1 = {
    'https://api.example.com|empty-cache-1': { linearJobOutbox: [], linearJobDeadLetters: [], linearJobNotesTags: {} },
    'https://api.example.com|profile-1': {
      linearJobOutbox: [makeQueueItem('outbox-1')],
      linearJobDeadLetters: [makeQueueItem('dead-1')],
      linearJobNotesTags: { 'job-1': { notes: 'Note 1' } },
    },
    'https://api.example.com|profile-2': {
      linearJobOutbox: [makeQueueItem('outbox-2')],
      linearJobDeadLetters: [],
      linearJobNotesTags: { 'job-2': { notes: 'Note 2' } },
    },
    'https://api.example.com|profile-3': {
      linearJobOutbox: [makeQueueItem('outbox-3')],
      linearJobDeadLetters: [makeQueueItem('dead-3')],
      linearJobNotesTags: {},
    },
    'https://api.example.com|profile-4': {
      linearJobOutbox: [makeQueueItem('outbox-4')],
      linearJobDeadLetters: [],
      linearJobNotesTags: { 'job-4': { notes: 'Note 4' } },
    },
    'https://api.example.com|profile-5': {
      linearJobOutbox: [makeQueueItem('outbox-5')],
      linearJobDeadLetters: [],
      linearJobNotesTags: { 'job-5': { notes: 'Note 5' } },
    },
  };

  const capSafeSwitch = await send({
    action: 'setSettings',
    settings: { connectionToken: 'other-account-token' },
  });
  assert.equal(capSafeSwitch.ok, true);
  assert.equal(storage.linearJobAccountIdV1, 'https://api.example.com|profile-b');
  assert.equal(
    'https://api.example.com|empty-cache-1' in storage.linearJobAccountDataV1,
    false,
    'disposable cache-only archive may still be evicted by cap',
  );
  for (const id of ['profile-1', 'profile-2', 'profile-3', 'profile-4', 'profile-5', 'profile-a']) {
    const key = `https://api.example.com|${id}`;
    assert.ok(key in storage.linearJobAccountDataV1, `${key} preserved past archive cap`);
  }

  for (const [token, profileId, outboxId, deadId, noteKey] of [
    ['token-1', 'profile-1', 'outbox-1', 'dead-1', 'job-1'],
    ['token-2', 'profile-2', 'outbox-2', null, 'job-2'],
    ['token-3', 'profile-3', 'outbox-3', 'dead-3', null],
    ['token-4', 'profile-4', 'outbox-4', null, 'job-4'],
    ['token-5', 'profile-5', 'outbox-5', null, 'job-5'],
    ['replacement-token', 'profile-a', 'outbox-a', 'dead-a', 'job-a'],
  ]) {
    const paired = await send({ action: 'setSettings', settings: { connectionToken: token } });
    assert.equal(paired.ok, true);
    assert.equal(storage.linearJobAccountIdV1, `https://api.example.com|${profileId}`);
    assert.deepEqual(
      storage.linearJobOutbox.map((item) => item.id),
      [outboxId],
    );
    assert.deepEqual(
      storage.linearJobDeadLetters.map((item) => item.id),
      deadId ? [deadId] : [],
    );
    assert.deepEqual(
      Object.keys(storage.linearJobNotesTags || {}),
      noteKey ? [noteKey] : [],
    );
  }

  const snapshotBeforeQuota = {
    accountId: storage.linearJobAccountIdV1,
    outbox: clone(storage.linearJobOutbox),
    deadLetters: clone(storage.linearJobDeadLetters),
    notes: clone(storage.linearJobNotesTags),
    archives: clone(storage.linearJobAccountDataV1),
  };
  harness.setStorageSetHook((values) => {
    if (
      values.linearJobAccountDataV1 &&
      Object.keys(values.linearJobAccountDataV1).length > 3
    ) {
      throw new Error('QuotaExceededError: quota exceeded while writing archives');
    }
  });
  const quotaFailed = await send({
    action: 'setSettings',
    settings: { connectionToken: 'other-account-token' },
  });
  assert.equal(quotaFailed.ok, false);
  assert.match(quotaFailed.error, /storage is full|quota/i);
  assert.equal(storage.linearJobAccountIdV1, snapshotBeforeQuota.accountId);
  assert.deepEqual(storage.linearJobOutbox, snapshotBeforeQuota.outbox);
  assert.deepEqual(storage.linearJobDeadLetters, snapshotBeforeQuota.deadLetters);
  assert.deepEqual(storage.linearJobNotesTags, snapshotBeforeQuota.notes);
  assert.deepEqual(storage.linearJobAccountDataV1, snapshotBeforeQuota.archives);
  harness.setStorageSetHook(null);
  harness.setBootstrapProfiles({});

  // Legacy pre-pairing archive recovery: never auto-attributed on pair,
  // previews counts without leaking named archives, rolls back on quota failure,
  // deduplicates without overwriting current notes, and supports export/discard.
  harness.setBootstrapProfiles({
    'token-a': {
      profileSummary: { id: 'profile-a', fullName: 'Person A', accountEmail: 'a@example.com' },
      scopes: ['applications:read', 'applications:write'],
      answers: [],
    },
  });
  await send({ action: 'setSettings', settings: { connectionToken: 'token-a' } });
  storage.linearJobNotesTags = {
    'job-keep': { notes: 'Newer account note', tags: ['priority'] },
  };
  storage.linearJobRecentJobsV1 = [{ id: 'job-keep', url: 'https://jobs.example.com/keep', title: 'Keep' }];
  storage.linearJobScratchV1 = 'Current scratch';
  storage.linearJobAccountDataV1 = {
    'https://api.example.com|profile-other': {
      linearJobNotesTags: { 'job-secret': { notes: 'Other user note', tags: ['private'] } },
    },
    'legacy:unidentified': {
      linearJobBootstrapCache: { answers: [{ question: 'Secret', answer: 'Should never export' }] },
      linearJobAiApply: { enabled: true },
      linearJobNotesTags: {
        'job-keep': { notes: 'Old overwritten note', tags: ['legacy-tag'] },
        'job-old': { notes: 'Pre-pairing note', tags: ['referral'] },
      },
      linearJobRecentJobsV1: [
        { id: 'job-keep', url: 'https://jobs.example.com/keep', title: 'Duplicate' },
        { id: 'job-old', url: 'https://jobs.example.com/old', title: 'Older Role' },
      ],
      linearJobHistoryV1: [{ url: 'https://jobs.example.com/old', title: 'Older Role' }],
      linearJobScratchV1: 'Older scratch should not clobber',
    },
  };

  const legacySummary = await send({ action: 'localDataSummary' });
  assert.equal(legacySummary.legacyArchive.present, true);
  assert.equal(legacySummary.legacyArchive.notesCount, 2);
  assert.equal(legacySummary.legacyArchive.historyCount, 1);
  assert.equal(legacySummary.legacyArchive.hasScratch, true);

  const exportedLegacy = await send({ action: 'exportLegacyArchive' });
  assert.equal(exportedLegacy.ok, true);
  assert.match(exportedLegacy.filename, /^job-companion-legacy-archive-\d{4}-\d{2}-\d{2}\.json$/);
  assert.equal(exportedLegacy.text.includes('Other user note'), false);
  assert.equal(exportedLegacy.text.includes('Should never export'), false);
  assert.equal(exportedLegacy.text.includes('Pre-pairing note'), true);

  // Storage failure must roll back cleanly, keeping legacy:unidentified intact.
  harness.setStorageSetHook(() => {
    throw new Error('QuotaExceededError: disk full during restore');
  });
  const failedRestore = await send({ action: 'restoreLegacyArchive' });
  assert.equal(failedRestore.ok, false);
  assert.match(failedRestore.error, /storage is full|quota/i);
  assert.ok(storage.linearJobAccountDataV1['legacy:unidentified'], 'legacy archive survives quota error');
  assert.equal(storage.linearJobNotesTags['job-old'], undefined);
  harness.setStorageSetHook(null);

  const restored = await send({ action: 'restoreLegacyArchive' });
  assert.equal(restored.ok, true);
  assert.equal(restored.legacyArchive.present, false);
  assert.equal(storage.linearJobAccountDataV1['legacy:unidentified'], undefined);
  assert.ok(storage.linearJobAccountDataV1['https://api.example.com|profile-other']);
  assert.equal(storage.linearJobNotesTags['job-keep'].notes, 'Newer account note');
  assert.deepEqual(storage.linearJobNotesTags['job-keep'].tags, ['priority', 'legacy-tag']);
  assert.equal(storage.linearJobNotesTags['job-old'].notes, 'Pre-pairing note');
  assert.deepEqual(
    storage.linearJobRecentJobsV1.map((item) => item.url),
    ['https://jobs.example.com/keep', 'https://jobs.example.com/old'],
  );
  assert.equal(storage.linearJobScratchV1, 'Current scratch');
  assert.equal(storage.linearJobAiApply.enabled, false, 'legacy archive never enables AI Apply');

  const repeatRestore = await send({ action: 'restoreLegacyArchive' });
  assert.equal(repeatRestore.ok, false);
  assert.match(repeatRestore.error, /No older browser data/);

  // Disconnected account cannot restore legacy archive directly; discard cleans only legacy key.
  storage.linearJobAccountDataV1['legacy:unidentified'] = {
    linearJobNotesTags: { 'job-discard': { notes: 'Discardable note', tags: [] } },
  };
  await send({ action: 'setSettings', settings: { clearToken: true } });
  const disconnectedRestore = await send({ action: 'restoreLegacyArchive' });
  assert.equal(disconnectedRestore.ok, false);
  assert.match(disconnectedRestore.error, /Connect your Linear Jobs account/);

  const discarded = await send({ action: 'discardLegacyArchive' });
  assert.equal(discarded.ok, true);
  assert.equal(discarded.discarded, true);
  assert.equal(storage.linearJobAccountDataV1['legacy:unidentified'], undefined);
  assert.ok(storage.linearJobAccountDataV1['https://api.example.com|profile-other']);

  harness.setBootstrapProfiles({});

  assert.equal(typeof listeners.installed, 'function');
  assert.equal(typeof listeners.startup, 'function');
}
