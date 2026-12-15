import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';
import type { FormId } from './formIds';

function templatePath(file: string): string | URL {
  const directory = process.env.WORK_SEARCH_FORMS_DIR;
  if (!directory) return new URL(`../assets/${file}`, import.meta.url);
  const path = resolve(directory, file);
  if (!existsSync(path)) throw new Error(`WORK_SEARCH_FORMS_DIR is missing ${file}`);
  return path;
}

export function assetBytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(templatePath(file)));
}

export function testTemplate(file: string) {
  const available = existsSync(templatePath(file));
  return { available, bytes: available ? assetBytes(file) : new Uint8Array() };
}

// Replace browser URL loading only. The registry, PDF adapters and export flow stay real.
vi.mock('./templateAssets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./templateAssets')>();
  return {
    ...actual,
    hasFormTemplate: (id: FormId) =>
      process.env.WORK_SEARCH_FORMS_DIR
        ? existsSync(templatePath(actual.formTemplateFiles[id]))
        : actual.hasFormTemplate(id),
    loadFormTemplate: async (id: FormId) => assetBytes(actual.formTemplateFiles[id]),
  };
});
