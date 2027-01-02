// Tools sheet and Settings toggle for LeetCode Spatial Memory Rooms.
// Merged from @linearbits/extension-leetcode (AGPL-3.0-or-later).
globalThis.LinearJobPopupLeetCode = function createPopupLeetCode(api) {
  const { extensionApi, send, ui, run, setStatus } = api;
  const { h, icon, row, section, pill, put } = ui;
  const LEETCODE_ORIGINS = ['https://leetcode.com/*', 'https://*.leetcode.com/*'];
  const LEETCODE_PROBLEMSET_URL = 'https://leetcode.com/problemset/';
  const DEFAULT_ORIGIN = 'https://linearbits.com';
  const $ = (id) => document.getElementById(id);

  let state = {
    enabled: false,
    hasPermission: false,
    learnOrigin: DEFAULT_ORIGIN,
    activeSlug: null,
    activeRoom: null,
  };

  function roomsStudioUrl(origin = state.learnOrigin, chamber = '') {
    const base = String(origin || DEFAULT_ORIGIN).replace(/\/+$/, '');
    const query = ['palace=algorithms-house'];
    if (chamber) query.push(`chamber=${encodeURIComponent(chamber)}`);
    query.push('ref=leetcode_ext');
    return `${base}/learn/rooms-studio?${query.join('&')}`;
  }

  function syncSettingsToggle() {
    const btn = $('leetcodeRoomsToggle');
    if (!btn) return;
    btn.setAttribute('aria-checked', String(Boolean(state.enabled)));
    btn.textContent = state.enabled ? 'On' : 'Off';
  }

  async function refreshState() {
    try {
      const res = await send('leetcode:getState');
      if (res && typeof res.enabled === 'boolean') {
        state = {
          enabled: Boolean(res.enabled),
          hasPermission: Boolean(res.hasPermission),
          learnOrigin: res.learnOrigin || DEFAULT_ORIGIN,
          activeSlug: res.activeSlug || null,
          activeRoom: res.activeRoom || null,
        };
      }
    } catch {
      // Leave previous state if background is unavailable.
    }
    syncSettingsToggle();
    return state;
  }

  async function setEnabled(next) {
    if (next && extensionApi?.permissions?.request) {
      const granted = await Promise.resolve(
        extensionApi.permissions.request({ origins: LEETCODE_ORIGINS }),
      ).catch(() => false);
      if (!granted) {
        setStatus('Allow access to leetcode.com to show the room drawer there.', 'warn');
        syncSettingsToggle();
        return false;
      }
    }
    const res = await run(() => send('leetcode:setEnabled', { enabled: next }));
    if (!res || typeof res.enabled !== 'boolean') {
      syncSettingsToggle();
      return false;
    }
    state = {
      ...state,
      enabled: Boolean(res.enabled),
      hasPermission: Boolean(res.hasPermission),
      learnOrigin: res.learnOrigin || state.learnOrigin,
      activeSlug: res.activeSlug || null,
      activeRoom: res.activeRoom || null,
    };
    syncSettingsToggle();
    setStatus(
      state.enabled
        ? 'LeetCode memory rooms enabled. Open any LeetCode problem.'
        : 'LeetCode memory rooms disabled.',
      'ok',
    );
    return true;
  }

  function roomCard(room, slug) {
    const href = room.roomUrl || roomsStudioUrl(state.learnOrigin, room.chamber);
    return section(
      slug ? `Current problem: ${slug}` : 'Matched room',
      h(
        'div',
        { class: 't-form' },
        h(
          'div',
          { class: 't-bar' },
          h('strong', { class: 't-grow', text: room.roomTitle }),
          pill(room.guessed ? 'Guessed' : room.matched === false ? 'Pick a room' : room.pattern),
        ),
        h('p', { class: 't-note', text: `${room.character} · ${room.district}` }),
        h('p', { class: 'muted', text: room.spatialCue }),
        h(
          'details',
          { class: 'subsec' },
          h('summary', { text: 'Core invariant rule' }),
          h('code', { class: 'mono-text', text: room.invariant }),
        ),
        h(
          'a',
          {
            class: 'btn btn-primary btn-sm',
            href,
            target: '_blank',
            rel: 'noopener noreferrer',
          },
          'Walk this Room in 3D →',
        ),
      ),
    );
  }

  async function draw(body) {
    await refreshState();
    const catalog = globalThis.LinearBitsRoomCatalog;
    const rooms = catalog?.PATTERN_ROOMS ? Object.values(catalog.PATTERN_ROOMS) : [];

    const switchBtn = h('button', {
      type: 'button',
      class: 'switch',
      role: 'switch',
      'aria-checked': String(Boolean(state.enabled)),
      'aria-label': 'LeetCode memory rooms drawer',
      text: state.enabled ? 'On' : 'Off',
      onclick: async () => {
        const ok = await setEnabled(!state.enabled);
        if (ok) {
          switchBtn.setAttribute('aria-checked', String(state.enabled));
          switchBtn.textContent = state.enabled ? 'On' : 'Off';
          api.redraw();
        }
      },
    });

    put(
      body,
      h('p', {
        class: 'muted',
        text: 'Open any LeetCode problem to launch its spatial memory room, or explore all 3D chambers in LinearBits Learn.',
      }),
      h(
        'div',
        { class: 'setting-row' },
        h(
          'div',
          {},
          h('strong', { text: 'Show drawer on LeetCode' }),
          h('span', {
            class: 'muted',
            text: 'Adds a LinearBits Room button on leetcode.com problem pages.',
          }),
        ),
        switchBtn,
      ),
      state.activeRoom ? roomCard(state.activeRoom, state.activeSlug) : null,
      h(
        'div',
        { class: 't-bar' },
        h(
          'a',
          {
            class: 'btn btn-primary btn-sm t-grow',
            href: roomsStudioUrl(state.learnOrigin),
            target: '_blank',
            rel: 'noopener noreferrer',
          },
          'Open 3D Rooms Studio →',
        ),
        h(
          'a',
          {
            class: 'btn btn-sm',
            href: LEETCODE_PROBLEMSET_URL,
            target: '_blank',
            rel: 'noopener noreferrer',
          },
          'Browse LeetCode Problems',
        ),
      ),
      rooms.length
        ? section(
            'Algorithms House rooms',
            h(
              'ul',
              { class: 't-list', 'aria-label': 'Spatial memory rooms' },
              rooms.map((room) =>
                row({
                  title: room.pattern,
                  meta: `${room.roomTitle} · ${room.character}`,
                  actions: [
                    h(
                      'a',
                      {
                        class: 'btn btn-xs btn-ghost',
                        href: roomsStudioUrl(state.learnOrigin, room.chamber),
                        target: '_blank',
                        rel: 'noopener noreferrer',
                        'aria-label': `Open ${room.pattern} in 3D Rooms Studio`,
                      },
                      '3D ',
                      icon('external'),
                    ),
                  ],
                }),
              ),
            ),
          )
        : null,
    );
  }

  $('leetcodeRoomsToggle')?.addEventListener('click', () => {
    void setEnabled(!state.enabled);
  });

  return {
    draw,
    refreshState,
    isEnabled: () => state.enabled,
  };
};
