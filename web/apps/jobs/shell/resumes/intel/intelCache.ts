// Session cache for entity intel. One batch POST prefetches every entity on
// the resume when the preview mounts; hovering an entity the batch missed (or
// when the batch failed) falls back to a lazy per-entity GET. A failed single
// GET is sticky-'unavailable' so a dead backend never gets hammered.

import { useEffect, useSyncExternalStore } from 'react';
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

const cache = new Map<string, AnyEntry>();
const inflight = new Set<string>();
const listeners = new Set<() => void>();
let lastPrefetchKey = '';

function notify(): void {
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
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
export function prefetchResumeIntel(mapping: ResumeMapping, country = ''): void {
  const { skills, titles } = collectResumeEntities(mapping);
  if (skills.length === 0 && titles.length === 0) return;
  const prefetchKey = `${country}::${skills.join(',')}::${titles.join(',')}`;
  if (prefetchKey === lastPrefetchKey) return;
  lastPrefetchKey = prefetchKey;

  const missingSkills = skills.filter((s) => !cache.has(skillCacheKey(s, country)));
  const missingTitles = titles.filter((t) => !cache.has(titleCacheKey(t, country)));
  if (missingSkills.length === 0 && missingTitles.length === 0) return;

  for (const s of missingSkills) cache.set(skillCacheKey(s, country), LOADING);
  for (const t of missingTitles) cache.set(titleCacheKey(t, country), LOADING);
  notify();

  void batchResumeIntel(missingSkills, missingTitles, country).then((batch) => {
    if (!batch) {
      // Roll back to unset so the per-entity fallback can retry on hover.
      for (const s of missingSkills) {
        if (cache.get(skillCacheKey(s, country)) === LOADING)
          cache.delete(skillCacheKey(s, country));
      }
      for (const t of missingTitles) {
        if (cache.get(titleCacheKey(t, country)) === LOADING)
          cache.delete(titleCacheKey(t, country));
      }
      // Allow the same entity set to re-batch after a failed batch.
      if (lastPrefetchKey === prefetchKey) lastPrefetchKey = '';
      notify();
      return;
    }
    for (const s of missingSkills) {
      const intel = batch.skills[s];
      cache.set(
        skillCacheKey(s, country),
        intel ? { status: 'ready', data: intel } : { status: 'unavailable' },
      );
    }
    for (const t of missingTitles) {
      const intel = batch.titles[t];
      cache.set(
        titleCacheKey(t, country),
        intel ? { status: 'ready', data: intel } : { status: 'unavailable' },
      );
    }
    notify();
  });
}

function lazyFetch(key: string, fetcher: () => Promise<SkillIntel | TitleIntel | null>): void {
  if (cache.has(key) || inflight.has(key)) return;
  inflight.add(key);
  cache.set(key, LOADING);
  notify();
  void fetcher().then((intel) => {
    inflight.delete(key);
    cache.set(
      key,
      intel ? ({ status: 'ready', data: intel } as AnyEntry) : { status: 'unavailable' },
    );
    notify();
  });
}

/** Intel for one skill; kicks off a lazy GET when the batch didn't cover it. */
export function useSkillIntel(skill: string, country = ''): IntelEntry<SkillIntel> {
  const key = skillCacheKey(skill, country);
  const entry = useSyncExternalStore(subscribe, () => cache.get(key));
  useEffect(() => {
    if (entry === undefined) lazyFetch(key, () => getSkillIntel(skill, country));
  }, [entry, key, skill, country]);
  return (entry as IntelEntry<SkillIntel> | undefined) ?? LOADING;
}

/** Intel for one job title; kicks off a lazy GET when the batch didn't cover it. */
export function useTitleIntel(title: string, country = ''): IntelEntry<TitleIntel> {
  const key = titleCacheKey(title, country);
  const entry = useSyncExternalStore(subscribe, () => cache.get(key));
  useEffect(() => {
    if (entry === undefined) lazyFetch(key, () => getTitleIntel(title, country));
  }, [entry, key, title, country]);
  return (entry as IntelEntry<TitleIntel> | undefined) ?? LOADING;
}

/** Test hook: wipe cached intel and prefetch memory. */
export function resetIntelCache(): void {
  cache.clear();
  inflight.clear();
  lastPrefetchKey = '';
  notify();
}
