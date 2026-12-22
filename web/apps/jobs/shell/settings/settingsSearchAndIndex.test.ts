import { describe, expect, it } from 'vitest';
import { buildJobsFeatureConfiguration, type JobsSettingsFlags } from './featureConfiguration';
import { buildJobsSettingsIndex, visibleJobsSettings } from './settingsIndex';
import {
  JOBS_SETTINGS_SUBPATHS,
  jobsSettingsPath,
  resolveLegacySettingsHash,
} from './settingsPaths';
import {
  groupSettings,
  matchRanges,
  normalizeSettingsText,
  scoreSetting,
  searchSettings,
  settingHref,
} from './settingsSearch';

const ALL_FLAGS: JobsSettingsFlags = {
  companion: true,
  connectors: true,
  inbox: true,
  billing: true,
  aiApply: true,
  resumes: true,
  writingKit: true,
  hiring: true,
  interviews: true,
  market: true,
};

describe('settingsPaths', () => {
  it('builds canonical settings routes and resolves legacy hash redirects preserving query params', () => {
    expect(jobsSettingsPath('')).toBe('/jobs/settings');
    expect(jobsSettingsPath(JOBS_SETTINGS_SUBPATHS.all)).toBe('/jobs/settings/all');
    expect(jobsSettingsPath('/search/')).toBe('/jobs/settings/search');

    expect(resolveLegacySettingsHash('#ai-keys', '')).toBe('/jobs/settings/connections#ai-keys');
    expect(resolveLegacySettingsHash('#extension', '?companion=pair')).toBe(
      '/jobs/settings/connections?companion=pair#extension',
    );
    expect(resolveLegacySettingsHash('#notifications', '?from=setup')).toBe(
      '/jobs/settings/notifications?from=setup#notifications',
    );
    expect(resolveLegacySettingsHash('#pipeline-rules', '')).toBe(
      '/jobs/settings/pipeline#pipeline-rules',
    );
    expect(resolveLegacySettingsHash('#mailbox', '')).toBe('/jobs/settings/pipeline#mailbox');
    expect(resolveLegacySettingsHash('#apply-identity', '')).toBe(
      '/jobs/settings/pipeline#apply-identity',
    );
    expect(resolveLegacySettingsHash('#site-accounts', '')).toBe(
      '/jobs/settings/pipeline#site-accounts',
    );
    expect(resolveLegacySettingsHash('#workspace-prefs', '')).toBe(
      '/jobs/settings/search#workspace-prefs',
    );
    expect(resolveLegacySettingsHash('#export', '')).toBe('/jobs/settings/data#export');
    expect(resolveLegacySettingsHash('#unknown', '')).toBeNull();
    expect(resolveLegacySettingsHash('', '')).toBeNull();
  });
});

describe('settingsIndex & settingsSearch', () => {
  const catalog = buildJobsSettingsIndex();

  it('has unique entry IDs across the entire Jobs settings catalog', () => {
    const ids = catalog.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(35);
  });

  it('filters catalog entries by deployment feature flags', () => {
    const restricted = visibleJobsSettings(catalog, {
      ...ALL_FLAGS,
      inbox: false,
      aiApply: false,
      connectors: false,
      companion: false,
      hiring: false,
      billing: false,
    });
    expect(restricted.some((entry) => entry.flag === 'inbox')).toBe(false);
    expect(restricted.some((entry) => entry.flag === 'aiApply')).toBe(false);
    expect(restricted.some((entry) => entry.flag === 'connectors')).toBe(false);
    expect(restricted.some((entry) => entry.flag === 'hiring')).toBe(false);
    expect(restricted.some((entry) => entry.label === 'Workspace density')).toBe(true);
    expect(restricted.some((entry) => entry.label === 'Watched skills')).toBe(true);
  });

  it('ranks exact label matches ahead of keyword and section matches', () => {
    const results = searchSettings(catalog, 'Undo send');
    expect(results[0]?.label).toBe('Undo send');
    expect(scoreSetting(results[0]!, 'Undo send')).toBeGreaterThan(100);

    const byKeyword = searchSettings(catalog, 'mcp claude');
    expect(byKeyword[0]?.label).toBe('MCP server address');

    const accented = normalizeSettingsText('Résumé match');
    expect(accented).toBe('resume match');
    expect(searchSettings(catalog, 'resume first kit')[0]?.label).toBe('Guided setup checklist');
  });

  it('builds ?find= links only for focusable settings while preserving hashes', () => {
    const focusable = catalog.find((entry) => entry.label === 'Undo send')!;
    expect(settingHref(focusable)).toBe('/jobs/settings/pipeline?find=Undo%20send#inbox-signature');
    const nonFocusable = catalog.find((entry) => entry.label === 'Guided setup checklist')!;
    expect(settingHref(nonFocusable)).toBe('/jobs/settings/getting-started');
  });

  it('groups entries by page and section and computes merged highlight spans', () => {
    const grouped = groupSettings(catalog);
    expect(grouped.some((group) => group.page === 'Search & board')).toBe(true);
    expect(grouped.some((group) => group.page === 'Display preferences')).toBe(true);

    expect(matchRanges('Workspace density', 'work dens')).toEqual([
      [0, 4],
      [10, 14],
    ]);
    expect(matchRanges('Undo send', 'undo un')).toEqual([[0, 4]]);
  });
});

describe('featureConfiguration', () => {
  it('exposes enabled feature configurations and respects feature flags in canOpen', () => {
    const full = buildJobsFeatureConfiguration(ALL_FLAGS);
    expect(full.features.map((f) => f.id)).toEqual([
      'search',
      'pipeline',
      'inbox',
      'ai-apply',
      'resumes',
      'writing-kit',
      'employer',
    ]);
    expect(full.featurePath('inbox')).toBe('/jobs/settings/features/inbox');
    expect(full.canOpen('/jobs/pipeline/inbox')).toBe(true);
    expect(full.canOpen('/jobs/employer/settings')).toBe(true);

    const minimal = buildJobsFeatureConfiguration({
      ...ALL_FLAGS,
      inbox: false,
      aiApply: false,
      resumes: false,
      writingKit: false,
      hiring: false,
    });
    expect(minimal.features.map((f) => f.id)).toEqual(['search', 'pipeline']);
    expect(minimal.canOpen('/jobs/pipeline/inbox')).toBe(false);
    expect(minimal.canOpen('/jobs/settings/ai-apply')).toBe(false);
    expect(minimal.canOpen('/jobs/employer/settings')).toBe(false);
    expect(minimal.canOpen('/jobs/search')).toBe(true);
  });
});
