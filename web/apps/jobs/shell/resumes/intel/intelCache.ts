// Session cache for entity intel. One batch POST prefetches every entity on
// the resume when the preview mounts; hovering an entity the batch missed (or
// when the batch failed) falls back to a lazy per-entity GET. A failed single
// GET is sticky-'unavailable' so a dead backend never gets hammered.

import { useEffect, useSyncExternalStore } from 'react';
import { createRuntimeToken, type AppRuntime } from '@/lib/runtime/appRuntimeTypes';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { canonicalSkill, findSkillSpans, findTitleSpans } from '@jobs/shell/jobs/data/skillSpans';
import type { ResumeMapping } from '@jobs/shell/resumes/data/resumesApi';
import {
  batchResumeIntel,
  getSkillIntel,
  getTitleIntel,
  type SkillIntel,
  type TitleIntel,
} from './intelApi';

export type IntelEntry<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'unavailable' };

const LOADING: { status: 'loading' } = { status: 'loading' };

type AnyEntry = IntelEntry<SkillIntel> | IntelEntry<TitleIntel>;

interface IntelCacheStore {
  cache: Map<string, AnyEntry>;
  inflight: Set<string>;
  listeners: Set<() => void>;
  lastPrefetchKey: string;
}

const INTEL_STORE_TOKEN = createRuntimeToken<IntelCacheStore>('jobs/resume-intel-store');

function getStore(runtime: AppRuntime): IntelCacheStore {
  return runtime.get(INTEL_STORE_TOKEN, (rt) => {
    const store: IntelCacheStore = {
      cache: new Map(),
      inflight: new Set(),
      listeners: new Set(),
      lastPrefetchKey: '',
    };
    rt.onAccountReset(() => {
      store.cache.clear();
      store.inflight.clear();
      store.lastPrefetchKey = '';
      for (const l of store.listeners) l();
    });
    return store;
  });
}

function notify(store: IntelCacheStore): void {
  for (const l of store.listeners) l();
}

function skillCacheKey(skill: string, country: string): string {
  return `skill:${skill.trim().toLowerCase()}|${country}`;
}

function titleCacheKey(title: string, country: string): string {
  return `title:${title.trim().toLowerCase()}|${country}`;
}

/** Distinct canonical skill names + experience titles found on the mapping. */
function collectResumeEntities(mapping: ResumeMapping): {
  skills: string[];
  titles: string[];
} {
  const skills = new Map<string, string>();
  const addSkill = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const canonical = canonicalSkill(trimmed) ?? trimmed;
    const key = canonical.toLowerCase();
    if (!skills.has(key)) skills.set(key, canonical);
  };
  for (const s of mapping.skills ?? []) addSkill(s.name);
  const texts: string[] = [mapping.summary ?? ''];
  for (const exp of mapping.experience ?? []) {
    for (const b of exp.bullets ?? []) texts.push(b.text);
  }
  for (const p of mapping.projects ?? []) {
    for (const b of p.bullets ?? []) texts.push(b.text);
  }
  for (const text of texts) {
    for (const span of findSkillSpans(text)) addSkill(span.skill);
  }

  const titles = new Map<string, string>();
  const addTitle = (raw: string) => {
    const t = raw.trim();
    if (t && !titles.has(t.toLowerCase())) titles.set(t.toLowerCase(), t);
  };
  for (const exp of mapping.experience ?? []) addTitle(exp.role ?? '');
  for (const text of texts) {
    for (const span of findTitleSpans(text)) addTitle(span.title);
  }

  // Server batch caps: 40 skills / 10 titles.
  return {
    skills: Array.from(skills.values()).slice(0, 40),
    titles: Array.from(titles.values()).slice(0, 10),
  };
}

/**
 * Seed the cache for every entity on the resume in one roundtrip. No-ops when
 * the entity set (and country) hasn't changed since the last call, so it is
 * safe to run on every mapping edit. A failed batch leaves entries unset so
 * per-entity lazy GETs can still try on hover.
 */
export function prefetchResumeIntel(
  mapping: ResumeMapping,
  country = '',
  runtime: AppRuntime = currentAppRuntime(),
): void {
  const store = getStore(runtime);
  const { skills, titles } = collectResumeEntities(mapping);
  if (skills.length === 0 && titles.length === 0) return;
  const prefetchKey = `${country}::${skills.join(',')}::${titles.join(',')}`;
  if (prefetchKey === store.lastPrefetchKey) return;
  store.lastPrefetchKey = prefetchKey;

  const missingSkills = skills.filter((s) => !store.cache.has(skillCacheKey(s, country)));
  const missingTitles = titles.filter((t) => !store.cache.has(titleCacheKey(t, country)));
  if (missingSkills.length === 0 && missingTitles.length === 0) return;

  for (const s of missingSkills) store.cache.set(skillCacheKey(s, country), LOADING);
  for (const t of missingTitles) store.cache.set(titleCacheKey(t, country), LOADING);
  notify(store);

  void batchResumeIntel(missingSkills, missingTitles, country).then((batch) => {
    if (!batch) {
      // Roll back to unset so the per-entity fallback can retry on hover.
      for (const s of missingSkills) {
        if (store.cache.get(skillCacheKey(s, country)) === LOADING)
          store.cache.delete(skillCacheKey(s, country));
      }
      for (const t of missingTitles) {
        if (store.cache.get(titleCacheKey(t, country)) === LOADING)
          store.cache.delete(titleCacheKey(t, country));
      }
      // Allow the same entity set to re-batch after a failed batch.
      if (store.lastPrefetchKey === prefetchKey) store.lastPrefetchKey = '';
      notify(store);
      return;
    }
    for (const s of missingSkills) {
      const intel = batch.skills[s];
      store.cache.set(
        skillCacheKey(s, country),
        intel ? { status: 'ready', data: intel } : { status: 'unavailable' },
      );
    }
    for (const t of missingTitles) {
      const intel = batch.titles[t];
      store.cache.set(
        titleCacheKey(t, country),
        intel ? { status: 'ready', data: intel } : { status: 'unavailable' },
      );
    }
    notify(store);
  });
}

function lazyFetch(
  store: IntelCacheStore,
  key: string,
  fetcher: () => Promise<SkillIntel | TitleIntel | null>,
): void {
  if (store.cache.has(key) || store.inflight.has(key)) return;
  store.inflight.add(key);
  store.cache.set(key, LOADING);
  notify(store);
  void fetcher().then((intel) => {
    store.inflight.delete(key);
    store.cache.set(
      key,
      intel ? ({ status: 'ready', data: intel } as AnyEntry) : { status: 'unavailable' },
    );
    notify(store);
  });
}

/** Intel for one skill; kicks off a lazy GET when the batch didn't cover it. */
export function useSkillIntel(skill: string, country = ''): IntelEntry<SkillIntel> {
  const runtime = useAppRuntime();
  const store = getStore(runtime);
  const key = skillCacheKey(skill, country);
  const entry = useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    () => store.cache.get(key),
  );
  useEffect(() => {
    if (entry === undefined) lazyFetch(store, key, () => getSkillIntel(skill, country));
  }, [store, entry, key, skill, country]);
  return (entry as IntelEntry<SkillIntel> | undefined) ?? LOADING;
}

/** Intel for one job title; kicks off a lazy GET when the batch didn't cover it. */
export function useTitleIntel(title: string, country = ''): IntelEntry<TitleIntel> {
  const runtime = useAppRuntime();
  const store = getStore(runtime);
  const key = titleCacheKey(title, country);
  const entry = useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    () => store.cache.get(key),
  );
  useEffect(() => {
    if (entry === undefined) lazyFetch(store, key, () => getTitleIntel(title, country));
  }, [store, entry, key, title, country]);
  return (entry as IntelEntry<TitleIntel> | undefined) ?? LOADING;
}

/** Test hook: wipe cached intel and prefetch memory on the given runtime. */
export function resetIntelCache(runtime: AppRuntime = currentAppRuntime()): void {
  const store = getStore(runtime);
  store.cache.clear();
  store.inflight.clear();
  store.lastPrefetchKey = '';
  notify(store);
}
