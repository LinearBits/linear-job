/**
 * @vitest-environment happy-dom
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listResumeFormats } from './data/resumesApi';
import { FALLBACK_RESUME_FORMAT_CATALOG, type ResumeFormatCatalog } from './data/resumeFormats';
import {
  DEGRADED_RESUME_FORMAT_RETRY_MS,
  RESUME_FORMAT_CATALOG_TTL_MS,
  resetResumeFormatCatalogCacheForTests,
  useResumeFormats,
} from './useResumeFormats';

vi.mock('./data/resumesApi', () => ({
  listResumeFormats: vi.fn(),
}));

const LIVE_CATALOG: ResumeFormatCatalog = {
  available: true,
  source: 'python',
  maxUploadBytes: 25 * 1024 * 1024,
  formats: [
    {
      id: 'odt',
      label: 'OpenDocument text',
      extensions: ['.odt'],
      mimeTypes: ['application/vnd.oasis.opendocument.text'],
      maxBytes: 25 * 1024 * 1024,
    },
  ],
};

async function flushCatalog(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useResumeFormats catalog refresh', () => {
  beforeEach(() => {
    resetResumeFormatCatalogCacheForTests();
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries a degraded catalog and widens formats when the reader recovers', async () => {
    vi.mocked(listResumeFormats)
      .mockResolvedValueOnce(FALLBACK_RESUME_FORMAT_CATALOG)
      .mockResolvedValueOnce(LIVE_CATALOG);
    const { result } = renderHook(() => useResumeFormats());
    await flushCatalog();

    expect(result.current.degraded).toBe(true);
    // Markdown and JSON Resume are imported in the browser, reader or not.
    expect(result.current.extensionList).toBe('PDF, DOCX, TXT, Markdown, JSON');
    expect(result.current.extensionSentence).toBe('PDF, DOCX, TXT, Markdown, or JSON');
    expect(result.current.accept.split(',')).toEqual(
      expect.arrayContaining(['.pdf', '.md', '.markdown', '.json']),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEGRADED_RESUME_FORMAT_RETRY_MS);
    });

    expect(result.current.degraded).toBe(false);
    expect(result.current.extensionList).toBe('ODT, Markdown, JSON');
    expect(listResumeFormats).toHaveBeenCalledTimes(2);
  });

  it('expires a healthy catalog instead of trusting stale parser availability forever', async () => {
    vi.mocked(listResumeFormats)
      .mockResolvedValueOnce(LIVE_CATALOG)
      .mockResolvedValueOnce(FALLBACK_RESUME_FORMAT_CATALOG);
    const { result } = renderHook(() => useResumeFormats());
    await flushCatalog();

    expect(result.current.degraded).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RESUME_FORMAT_CATALOG_TTL_MS - 1);
    });
    expect(listResumeFormats).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(result.current.degraded).toBe(true);
    expect(result.current.extensionList).toBe('PDF, DOCX, TXT, Markdown, JSON');
    expect(listResumeFormats).toHaveBeenCalledTimes(2);
  });
});
