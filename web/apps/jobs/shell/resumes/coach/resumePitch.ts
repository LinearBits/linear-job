import type { ResumeMapping } from '../data/resumesApi';
import { bulletList } from '../resumeEditorHelpers';
import { hasImpactMetric } from '@/lib/resume/resumeGrade';
import { resumeTimeline } from './resumeCoach';

/**
 * Lines you reuse everywhere the résumé goes: a headline for LinkedIn and
 * application forms, a one-sentence intro for messages, and a thirty-second
 * pitch for calls. Built from the résumé itself — no AI, nothing invented.
 */
export interface ResumePitchKit {
  headline: string;
  intro: string;
  pitch: string;
  years: number | null;
  topSkills: string[];
}

function clean(value: string | undefined | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function stripRolePunctuation(role: string): string {
  return clean(role.replace(/\s*\([^)]*\)\s*/g, ' '));
}

function firstSentence(text: string): string {
  const sentence = clean(text).split(/(?<=[.!?])\s+/)[0] ?? '';
  return sentence.replace(/[.!?]+$/, '');
}

function lowerFirst(text: string): string {
  if (!text) return text;
  // Keep acronyms and proper nouns ("AWS", "Kubernetes") as written.
  if (/^[A-Z]{2,}/.test(text)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? 'an' : 'a';
}

function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function topSkills(mapping: ResumeMapping, limit = 3): string[] {
  const skills = (mapping.skills ?? [])
    .map((skill, index) => ({ name: clean(skill.name), weight: skill.weight ?? 0, index }))
    .filter((skill) => skill.name && skill.name.length <= 28);
  const seen = new Set<string>();
  return skills
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .filter((skill) => {
      const key = skill.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit)
    .map((skill) => skill.name);
}

export function yearsOfExperience(mapping: ResumeMapping, now: Date = new Date()): number | null {
  const timeline = resumeTimeline(mapping, now);
  if (timeline.coveredMonths <= 0) return null;
  return Math.max(1, Math.floor(timeline.coveredMonths / 12));
}

function bestBullet(mapping: ResumeMapping): string {
  const bullets = (mapping.experience ?? []).flatMap((entry) =>
    bulletList(entry.bullets).map((b) => clean(b.text)),
  );
  return (
    bullets.find((text) => hasImpactMetric(text) && text.length <= 180) ??
    bullets.find((text) => text.length >= 40 && text.length <= 160) ??
    ''
  ).replace(/[.;]+$/, '');
}

export function buildPitchKit(mapping: ResumeMapping, now: Date = new Date()): ResumePitchKit {
  const latest = (mapping.experience ?? []).find((entry) => clean(entry.role));
  const role = stripRolePunctuation(latest?.role ?? '') || 'Professional';
  const company = clean(latest?.company);
  const skills = topSkills(mapping);
  const years = yearsOfExperience(mapping, now);

  const headline = [role, skills.length ? skills.join(', ') : '', years ? `${years}+ years` : '']
    .filter(Boolean)
    .join(' · ');

  const intro = [
    `${article(role)} ${role}`,
    years ? ` with ${years}+ years of experience` : '',
    skills.length ? ` in ${joinList(skills)}` : '',
  ].join('');

  const summaryLead = firstSentence(mapping.summary);
  const highlight = bestBullet(mapping);
  const pitchParts = [
    `I’m ${intro}.`,
    summaryLead && summaryLead.length <= 220 ? `${summaryLead}.` : '',
    highlight
      ? company
        ? `Most recently at ${company}, I ${lowerFirst(highlight)}.`
        : `Recently, I ${lowerFirst(highlight)}.`
      : '',
    `I’m looking for my next ${role} role where I can do more of that.`,
  ].filter(Boolean);

  return {
    headline,
    intro: `I’m ${intro}.`,
    pitch: pitchParts.join(' '),
    years,
    topSkills: skills,
  };
}
