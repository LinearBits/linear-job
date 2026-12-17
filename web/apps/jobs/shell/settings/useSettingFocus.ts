import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { listFocusables } from '@linearbits/shared/ui/focusable';

const WAIT_MS = 6000;
const STEP_MS = 150;
const FLASH_MS = 2200;

function norm(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Smallest element whose text names the setting, skipping top KPI summary tiles. */
function findLabel(root: HTMLElement, label: string): HTMLElement | null {
  const want = norm(label);
  let best: HTMLElement | null = null;
  for (const el of root.querySelectorAll<HTMLElement>('label, span, legend, h2, h3, dt, p')) {
    if (el.closest('[data-settings-kpis="true"]')) continue;
    const text = norm(el.textContent ?? '');
    if (text !== want && !(text.startsWith(want) && text.length <= want.length + 18)) continue;
    if (!best || best.contains(el)) best = el;
  }
  return best;
}

function firstControl(scope: Element | null): HTMLElement | null {
  return scope instanceof HTMLElement ? (listFocusables(scope)[0] ?? null) : null;
}

function controlNear(el: HTMLElement): HTMLElement | null {
  const label = el.closest('label');
  if (label) {
    const bound = (label as HTMLLabelElement).control;
    return (bound as HTMLElement | null) ?? firstControl(label);
  }
  const section = el.closest('section');
  if (section && el.closest('header')) {
    for (const part of section.children) {
      if (part.tagName === 'HEADER') continue;
      const control = firstControl(part);
      if (control) return control;
    }
  }
  return (
    firstControl(el.parentElement) ??
    firstControl(el.closest('.settings-row')) ??
    firstControl(section)
  );
}

function openAncestors(el: HTMLElement): void {
  let node: HTMLElement | null = el.parentElement;
  while (node) {
    if (node instanceof HTMLDetailsElement && !node.open) {
      node.open = true;
    }
    node = node.parentElement;
  }
}

function flash(el: HTMLElement): void {
  const previous = {
    outline: el.style.outline,
    offset: el.style.outlineOffset,
    radius: el.style.borderRadius,
  };
  el.style.outline = '2px solid var(--jh, var(--accent))';
  el.style.outlineOffset = '3px';
  el.style.borderRadius = 'var(--radius)';
  window.setTimeout(() => {
    el.style.outline = previous.outline;
    el.style.outlineOffset = previous.offset;
    el.style.borderRadius = previous.radius;
  }, FLASH_MS);
}

/**
 * Handles `?find=<label>` deep links from the Settings Hub and All Settings
 * directory: waits for async panels, opens collapsed `<details>`, scrolls
 * smoothly to the target control, briefly outlines it, focuses its input, and
 * removes `?find=` so reloads stay still.
 */
export function useSettingFocus(): void {
  const [searchParams, setSearchParams] = useSearchParams();
  const find = searchParams.get('find') ?? '';

  useEffect(() => {
    if (!find) return undefined;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const root =
        document.querySelector<HTMLElement>('.jobs-settings-body') ?? document.body;
      const hit = findLabel(root, find);
      if (!hit && Date.now() - started < WAIT_MS) return;
      window.clearInterval(timer);
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('find');
          return next;
        },
        { replace: true },
      );
      if (!hit) return;
      openAncestors(hit);
      const box =
        hit.closest<HTMLElement>('label, .settings-row, .jobs-card, section') ?? hit;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      box.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
      flash(box);
      const control = controlNear(hit);
      control?.focus({ preventScroll: true });
    }, STEP_MS);
    return () => window.clearInterval(timer);
  }, [find, setSearchParams]);
}
