/**
 * @vitest-environment happy-dom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { triggerDownload } from '../resume-lab/applicantKitExport';

/**
 * Regression cover for a silent data-loss bug: the helper used to revoke the
 * object URL synchronously after click(), which cancelled downloads the browser
 * had not finished reading — a 1 MB work-search PDF reported success in the UI
 * but never reached disk, while a 0.3 MB one happened to survive.
 */
describe('triggerDownload', () => {
  let created: string[];
  let revoked: string[];
  let clicks: { filename: string; inDocument: boolean }[];

  beforeEach(() => {
    vi.useFakeTimers();
    created = [];
    revoked = [];
    clicks = [];
    let n = 0;
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: (_blob: Blob) => {
        const url = `blob:mock/${n++}`;
        created.push(url);
        return url;
      },
      revokeObjectURL: (url: string) => revoked.push(url),
    });
    // happy-dom does not implement anchor downloads; record the click instead.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push({ filename: this.download, inDocument: this.isConnected });
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clicks an anchor that is attached to the document', () => {
    triggerDownload(new Blob(['x'], { type: 'application/pdf' }), 'record.pdf');
    expect(clicks).toEqual([{ filename: 'record.pdf', inDocument: true }]);
    // …and cleans it up again.
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
  });

  it('does not revoke the URL before the browser can read the blob', () => {
    triggerDownload(new Blob([new Uint8Array(1_048_576)], { type: 'application/pdf' }), 'big.pdf');
    expect(created).toHaveLength(1);
    expect(revoked).toEqual([]);

    vi.advanceTimersByTime(29_000);
    expect(revoked).toEqual([]);

    vi.advanceTimersByTime(2_000);
    expect(revoked).toEqual(created);
  });

  it('keeps each URL alive when several files download back to back', () => {
    triggerDownload(new Blob(['a']), 'a.md');
    triggerDownload(new Blob(['b']), 'b.json');
    expect(created).toHaveLength(2);
    expect(revoked).toEqual([]);
    expect(clicks.map((c) => c.filename)).toEqual(['a.md', 'b.json']);

    vi.advanceTimersByTime(31_000);
    expect(revoked).toEqual(created);
  });
});
