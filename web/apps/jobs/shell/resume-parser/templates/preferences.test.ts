import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXPORT_PREFERENCES,
  EXPORT_PREFERENCES_KEY,
  normalizeExportPreferences,
  readExportPreferences,
  writeExportPreferences,
} from './preferences';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

describe('export preferences', () => {
  it('rejects invalid stored template and widget values', () => {
    expect(
      normalizeExportPreferences({
        templateId: 'unknown',
        widgetIds: ['skills', 'skills', 'malware', 7],
      }),
    ).toEqual({ templateId: 'signal', widgetIds: ['skills'] });
  });

  it('falls back safely for malformed storage and round-trips valid defaults', () => {
    const storage = new MemoryStorage();
    storage.setItem(EXPORT_PREFERENCES_KEY, '{broken');
    expect(readExportPreferences(storage)).toEqual(DEFAULT_EXPORT_PREFERENCES);

    expect(
      writeExportPreferences(
        { templateId: 'executive', widgetIds: ['contact', 'experience'] },
        storage,
      ),
    ).toEqual({
      templateId: 'executive',
      widgetIds: ['contact', 'experience'],
    });
    expect(readExportPreferences(storage)).toEqual({
      templateId: 'executive',
      widgetIds: ['contact', 'experience'],
    });
  });

  it('starts with every section, including awards and publications', () => {
    expect(readExportPreferences(new MemoryStorage())).toEqual(DEFAULT_EXPORT_PREFERENCES);
    expect(DEFAULT_EXPORT_PREFERENCES.widgetIds).toEqual(
      expect.arrayContaining(['awards', 'publications']),
    );
  });
});
