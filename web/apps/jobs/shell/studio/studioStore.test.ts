/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_STUDIO_PREFS,
  MAX_RIGHT_WIDTH,
  MIN_RIGHT_WIDTH,
  STUDIO_STORAGE_KEY,
  moveStudioPin,
  readStudioPrefs,
  sanitizeStudioPrefs,
  updateStudioPrefs,
  upsertStudioPin,
  type StudioPin,
} from './studioStore';

describe('studioStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('sanitizes malformed values and clamps right sidebar width', () => {
    const clean = sanitizeStudioPrefs({
      rightWidth: 9999,
      rightTab: 'invalid-tab',
      scratchpad: 'Target $240k',
      pins: [
        {
          id: 'job:1',
          zone: 'left',
          kind: 'job',
          label: 'Staff Engineer',
          to: '/jobs/search?job=1',
        },
        { id: 'job:1', zone: 'right', kind: 'job', label: 'Duplicate', to: '/jobs/search?job=1' },
        { id: 'bad', kind: 'nowhere', label: 'Bad', to: '/x' },
      ],
    });
    expect(clean.rightWidth).toBe(MAX_RIGHT_WIDTH);
    expect(clean.rightTab).toBe(DEFAULT_STUDIO_PREFS.rightTab);
    expect(clean.scratchpad).toBe('Target $240k');
    expect(clean.pins).toHaveLength(1);
    expect(clean.pins[0]?.id).toBe('job:1');

    expect(sanitizeStudioPrefs({ rightWidth: 10 }).rightWidth).toBe(MIN_RIGHT_WIDTH);
  });

  it('keeps only known settings and still reads pins saved with a dock zone', () => {
    const clean = sanitizeStudioPrefs({
      leftMode: 'collapsed',
      pins: [
        { id: 'page:market', zone: 'top', kind: 'page', label: 'Market', to: '/jobs/market' },
        { id: 'job:9', zone: 'left', kind: 'job', label: 'SRE', to: '/jobs/search?job=9' },
      ],
    });
    expect(Object.keys(clean).sort()).toEqual(Object.keys(DEFAULT_STUDIO_PREFS).sort());
    expect(clean.pins.map((pin) => pin.id)).toEqual(['page:market', 'job:9']);
    expect(clean.pins.every((pin) => !('zone' in pin))).toBe(true);
  });

  it('starts new users with Home’s two views pinned', () => {
    expect(readStudioPrefs().pins.map((pin) => [pin.id, pin.to])).toEqual([
      ['page:search', '/jobs/search'],
      ['page:companies', '/jobs/companies'],
    ]);
  });

  it('drops pins that would open a script or another origin’s protocol-relative URL', () => {
    const pins = sanitizeStudioPrefs({
      pins: [
        { id: 'a', zone: 'left', kind: 'job', label: 'Script', to: 'javascript:alert(1)' },
        { id: 'b', zone: 'left', kind: 'job', label: 'Data', to: 'data:text/html,hi' },
        { id: 'c', zone: 'left', kind: 'job', label: 'Elsewhere', to: '//evil.example/x' },
        { id: 'd', zone: 'left', kind: 'job', label: 'Posting', to: 'https://jobs.example/1' },
        { id: 'e', zone: 'right', kind: 'page', label: 'Inbox', to: ' /jobs/pipeline/inbox ' },
      ],
    }).pins;
    expect(pins.map((pin) => [pin.id, pin.to])).toEqual([
      ['d', 'https://jobs.example/1'],
      ['e', '/jobs/pipeline/inbox'],
    ]);
  });

  it('upserts pins and moves each one past its neighbour in the one dock list', () => {
    const base: StudioPin[] = [
      { id: 'a', kind: 'page', label: 'A', to: '/a', createdAt: 1 },
      { id: 'dock1', kind: 'page', label: 'Dock', to: '/t', createdAt: 2 },
      { id: 'b', kind: 'job', label: 'B', to: '/b', createdAt: 3 },
    ];
    const reordered = moveStudioPin(base, 'b', -1);
    expect(reordered.map((p) => p.id)).toEqual(['a', 'b', 'dock1']);
    expect(moveStudioPin(reordered, 'a', -1)).toBe(reordered);

    const renamed = upsertStudioPin(reordered, { id: 'a', kind: 'page', label: 'A2', to: '/a' });
    expect(renamed[0]).toMatchObject({ id: 'a', label: 'A2', createdAt: 1 });
  });

  it('persists studio prefs cleanly in localStorage', () => {
    updateStudioPrefs((prev) => ({
      ...prev,
      scratchpad: 'Follow up with Stripe Friday',
      pins: upsertStudioPin(prev.pins, {
        id: 'job:stripe',
        kind: 'job',
        label: 'Backend Eng',
        to: '/jobs/search?job=stripe',
      }),
    }));
    const raw = window.localStorage.getItem(STUDIO_STORAGE_KEY);
    expect(raw).toContain('Backend Eng');
    expect(readStudioPrefs().scratchpad).toBe('Follow up with Stripe Friday');
  });
});
