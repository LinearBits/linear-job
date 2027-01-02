// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readScript = (file: string) => readFileSync(resolve(rootDir, file), 'utf8');

function loadCatalog() {
  const sandbox: Record<string, unknown> = { URL, URLSearchParams };
  sandbox.globalThis = sandbox;
  runInNewContext(readScript('leetcode-room-catalog.js'), sandbox);
  return sandbox.LinearBitsRoomCatalog as {
    matchPatternRoom: (slug: string | null) => {
      pattern: string;
      roomTitle: string;
      character: string;
      district: string;
      invariant: string;
      spatialCue: string;
      roomUrl: string;
      matched?: boolean;
      guessed?: boolean;
    };
  };
}

it('keeps drawer state and room rendering isolated between mounted views', () => {
  const { matchPatternRoom } = loadCatalog();
  const mount = runInNewContext(
    `${readScript('leetcode-room-overlay.js')}\nLinearBitsRoomOverlay.mountRoomOverlay;`,
  ) as (root: ShadowRoot) => {
    setOpen: (open: boolean) => void;
    handleKeydown: (event: KeyboardEvent) => void;
    updateRoom: (room: ReturnType<typeof matchPatternRoom>) => void;
  };
  const views = Array.from({ length: 2 }, () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    return { host, root, view: mount(root) };
  });
  try {
    const [first, second] = views;
    first.view.updateRoom({ ...matchPatternRoom('two-sum'), roomTitle: '<img src=x onerror=alert(1)>' });
    second.view.updateRoom(matchPatternRoom('daily-temperatures'));
    first.view.setOpen(true);
    expect(first.root.querySelector('#lb-open-btn')?.hasAttribute('inert')).toBe(true);
    expect(first.root.querySelector('#lb-dock-btn')?.hasAttribute('inert')).toBe(true);
    expect(first.root.querySelector('#lb-room-title')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(first.root.querySelector('#lb-room-title img')).toBeNull();
    expect(second.root.querySelector('#lb-room-title')?.textContent).toBe('The Foundry of Ordered Staves');
    const review = first.root.querySelector<HTMLDetailsElement>('#lb-invariant-panel')!;
    expect(review.open).toBe(false);
    review.open = true;
    first.view.updateRoom(matchPatternRoom('two-sum'));
    expect(review.open).toBe(true);
    first.view.updateRoom(matchPatternRoom('daily-temperatures'));
    expect(review.open).toBe(false);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    second.view.handleKeydown(escape);
    expect(escape.defaultPrevented).toBe(false);
    first.view.handleKeydown(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(first.root.querySelector('#lb-drawer')?.hasAttribute('inert')).toBe(true);
  } finally {
    views.forEach(({ host }) => host.remove());
  }
});

it('keeps keyboard focus inside the open drawer, updates on SPA navigation, and disposes cleanly', () => {
  const doc = window.document.implementation.createHTMLDocument();
  const onPageKeydown = vi.fn();
  doc.addEventListener('keydown', onPageKeydown);
  const navigation = new EventTarget();
  const page = Object.assign(new EventTarget(), {
    location: new URL('https://leetcode.com/problems/two-sum/description/'),
    navigation,
  });
  const realm: Record<string, unknown> = {
    document: doc,
    window: page,
    URL,
    URLSearchParams,
    MutationObserver,
  };
  realm.globalThis = realm;
  for (const script of ['leetcode-room-catalog.js', 'leetcode-room-overlay.js', 'leetcode-content.js']) {
    runInNewContext(readScript(script), realm);
  }
  doc.dispatchEvent(new Event('DOMContentLoaded'));

  const host = doc.getElementById('linearbits-extension-host');
  const shadow = host?.shadowRoot;
  if (!shadow) throw new Error('Expected the LeetCode room drawer');

  const trigger = shadow.querySelector<HTMLButtonElement>('#lb-open-btn')!;
  const close = shadow.querySelector<HTMLButtonElement>('#lb-close-btn')!;
  const room = shadow.querySelector<HTMLAnchorElement>('.lb-cta-btn')!;
  trigger.click();
  expect(shadow.activeElement).toBe(close);

  const backward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, composed: true, cancelable: true });
  close.dispatchEvent(backward);
  expect(shadow.activeElement).toBe(room);

  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
  close.dispatchEvent(escape);
  expect(shadow.activeElement).toBe(trigger);
  expect(onPageKeydown).not.toHaveBeenCalled();

  page.location = new URL('https://leetcode.com/problems/number-of-islands/description/');
  navigation.dispatchEvent(new Event('currententrychange'));
  expect(shadow.querySelector('#lb-room-title')?.textContent).toBe('The Archipelago Transit Tower');
  expect(shadow.querySelector<HTMLAnchorElement>('#lb-room-link')?.getAttribute('href')).toBe(
    'https://linearbits.com/learn/rooms-studio?palace=algorithms-house&chamber=breadth-first-search&ref=leetcode_ext',
  );

  (realm.LinearBitsRoomContent as { dispose: () => void }).dispose();
  expect(doc.getElementById('linearbits-extension-host')).toBeNull();
});

it('observes <title> with subtree: true when window.navigation is unavailable (Firefox MV3)', () => {
  const doc = window.document.implementation.createHTMLDocument();
  const titleEl = doc.createElement('title');
  titleEl.textContent = 'Two Sum - LeetCode';
  doc.head.appendChild(titleEl);
  const observed: Array<{ target: Node; options: MutationObserverInit }> = [];
  class SpyMutationObserver {
    observe(target: Node, options: MutationObserverInit) {
      observed.push({ target, options });
    }
    disconnect() {}
  }
  const page = Object.assign(new EventTarget(), {
    location: new URL('https://leetcode.com/problems/two-sum/description/'),
  });
  const realm: Record<string, unknown> = {
    document: doc,
    window: page,
    URL,
    URLSearchParams,
    MutationObserver: SpyMutationObserver,
  };
  realm.globalThis = realm;
  for (const script of ['leetcode-room-catalog.js', 'leetcode-room-overlay.js', 'leetcode-content.js']) {
    runInNewContext(readScript(script), realm);
  }
  expect(observed).toHaveLength(1);
  expect(observed[0].target).toBe(titleEl);
  expect(observed[0].options.subtree).toBe(true);
  expect(observed[0].options.characterData).toBe(true);
});
