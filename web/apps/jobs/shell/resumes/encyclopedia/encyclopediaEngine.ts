import type {
  ReferenceStack,
  TechComparison,
  TechSkillDef,
  TechSkillRelationKind,
} from '@/lib/utils/encyclopediaCatalog';
import { escapeRegExp } from '@linearbits/shared/escapeRegExp';
import { findSkillSpans } from '@jobs/shell/jobs/data/skillSpans';
import { certList, type ResumeMapping } from '../data/resumesApi';
import { bulletList } from '../resumeEditorHelpers';
import type { OutlineSectionId } from '../ResumeOutline';
import type { TargetKeyword } from '../studio/targetJob';
import { resolveEncyclopediaSkill, type EncyclopediaCatalog } from './encyclopediaLoader';

export interface AuditedSkill {
  readonly id: string;
  readonly name: string;
  readonly listedName: string;
  readonly entry: TechSkillDef;
  readonly bulletMentions: number;
  readonly samplePath?: string | undefined;
}

export interface AliasNormalization {
  readonly index: number;
  readonly from: string;
  readonly to: string;
  readonly category: string;
  readonly skillId: string;
}

export interface TransferableSkillMatch {
  readonly missingLabel: string;
  readonly missingEntry: TechSkillDef;
  readonly viaEntry: TechSkillDef;
  readonly relationKind: TechSkillRelationKind;
  readonly comparison?: TechComparison | undefined;
  readonly bridgeTip: string;
}

export interface StackAlignment {
  readonly stack: ReferenceStack;
  readonly matchedIds: readonly string[];
  readonly missingIds: readonly string[];
  readonly matchPercent: number;
}

export interface ResumeEncyclopediaAudit {
  readonly backedSkills: readonly AuditedSkill[];
  readonly unbackedSkills: readonly AuditedSkill[];
  readonly implicitSkills: readonly { entry: TechSkillDef; mentions: number; samplePath: string }[];
  readonly aliasNormalizations: readonly AliasNormalization[];
  readonly transferableMatches: readonly TransferableSkillMatch[];
  readonly stackAlignments: readonly StackAlignment[];
  readonly bulletProofPercent: number;
  readonly detectedSkillIds: ReadonlySet<string>;
}

export interface BulletBoosterCue {
  readonly skill: TechSkillDef;
  readonly vocabTerms: readonly { term: string; meaning: string }[];
  readonly productionCues: readonly string[];
}

interface TextSlice {
  readonly path: string;
  readonly text: string;
}

function collectEvidenceSlices(mapping: ResumeMapping): TextSlice[] {
  const out: TextSlice[] = [];
  if (mapping.summary?.trim()) {
    out.push({ path: 'summary', text: mapping.summary });
  }
  (mapping.experience ?? []).forEach((role, ri) => {
    bulletList(role.bullets).forEach((b, bi) => {
      if (b.text?.trim()) {
        out.push({ path: `experience.${ri}.bullets.${bi}.text`, text: b.text });
      }
    });
  });
  (mapping.projects ?? []).forEach((proj, pi) => {
    if (proj.name?.trim()) {
      out.push({ path: `projects.${pi}.name`, text: proj.name });
    }
    bulletList(proj.bullets).forEach((b, bi) => {
      if (b.text?.trim()) {
        out.push({ path: `projects.${pi}.bullets.${bi}.text`, text: b.text });
      }
    });
  });
  return out;
}

function skillAppearsInText(entry: TechSkillDef, text: string): boolean {
  const names = [entry.lexiconName, entry.name, ...(entry.aliases ?? [])].filter((n): n is string =>
    Boolean(n && n.trim().length >= 2),
  );
  for (const name of names) {
    const trimmed = name.trim();
    // Short everyday words ("Go", "R") require stricter boundary matching.
    if (trimmed.length <= 2) {
      const strict = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(trimmed)}(?![A-Za-z0-9])`);
      if (strict.test(text)) return true;
      continue;
    }
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(trimmed)}(?![A-Za-z0-9])`, 'i');
    if (re.test(text)) return true;
  }
  return false;
}

export function canonicalCategoryTitle(entry: TechSkillDef, catalog: EncyclopediaCatalog): string {
  const firstId = entry.categoryIds[0];
  if (!firstId) return '';
  return catalog.categoryById.get(firstId)?.title ?? '';
}

/**
 * Deterministic, zero-token audit of a résumé against the 160-entry Tech
 * Encyclopedia: proof-depth per listed skill, implicit bullet skills, alias
 * normalizations, transferable JD skill matches, and reference stack alignment.
 */
export function auditResumeWithEncyclopedia(
  mapping: ResumeMapping,
  catalog: EncyclopediaCatalog,
  missingTargetKeywords: readonly TargetKeyword[] = [],
): ResumeEncyclopediaAudit {
  if (catalog.skills.length === 0) {
    return {
      backedSkills: [],
      unbackedSkills: [],
      implicitSkills: [],
      aliasNormalizations: [],
      transferableMatches: [],
      stackAlignments: [],
      bulletProofPercent: 100,
      detectedSkillIds: new Set(),
    };
  }

  const slices = collectEvidenceSlices(mapping);
  const bulletMentionsById = new Map<string, { count: number; samplePath: string }>();

  const bumpMention = (id: string, path: string) => {
    const cur = bulletMentionsById.get(id);
    if (cur) cur.count += 1;
    else bulletMentionsById.set(id, { count: 1, samplePath: path });
  };

  for (const slice of slices) {
    const spans = findSkillSpans(slice.text);
    const seenInSlice = new Set<string>();
    for (const span of spans) {
      const def = resolveEncyclopediaSkill(span.skill, catalog);
      if (def && !seenInSlice.has(def.id)) {
        seenInSlice.add(def.id);
        bumpMention(def.id, slice.path);
      }
    }
  }

  const listedIds = new Set<string>();
  const backedSkills: AuditedSkill[] = [];
  const unbackedSkills: AuditedSkill[] = [];
  const aliasNormalizations: AliasNormalization[] = [];

  (mapping.skills ?? []).forEach((sk, index) => {
    const raw = sk.name?.trim() ?? '';
    if (!raw) return;
    const entry = resolveEncyclopediaSkill(raw, catalog);
    if (!entry) return;

    const canonicalName = entry.lexiconName ?? entry.name;
    const canonicalCat = canonicalCategoryTitle(entry, catalog);
    if (raw !== canonicalName || (!sk.category?.trim() && canonicalCat)) {
      aliasNormalizations.push({
        index,
        from: raw,
        to: canonicalName,
        category: sk.category?.trim() || canonicalCat,
        skillId: entry.id,
      });
    }

    if (listedIds.has(entry.id)) return;
    listedIds.add(entry.id);

    // Double-check mentions by direct alias match if span detector skipped a variant.
    let mention = bulletMentionsById.get(entry.id);
    if (!mention) {
      for (const slice of slices) {
        if (skillAppearsInText(entry, slice.text)) {
          bumpMention(entry.id, slice.path);
        }
      }
      mention = bulletMentionsById.get(entry.id);
    }

    const audited: AuditedSkill = {
      id: entry.id,
      name: canonicalName,
      listedName: raw,
      entry,
      bulletMentions: mention?.count ?? 0,
      samplePath: mention?.samplePath,
    };
    if (audited.bulletMentions > 0) backedSkills.push(audited);
    else unbackedSkills.push(audited);
  });

  const implicitSkills: { entry: TechSkillDef; mentions: number; samplePath: string }[] = [];
  for (const [id, info] of bulletMentionsById) {
    if (listedIds.has(id)) continue;
    const entry = catalog.byId.get(id);
    if (entry) {
      implicitSkills.push({ entry, mentions: info.count, samplePath: info.samplePath });
    }
  }
  implicitSkills.sort(
    (a, b) => b.mentions - a.mentions || a.entry.name.localeCompare(b.entry.name),
  );

  const detectedSkillIds = new Set<string>([...listedIds, ...bulletMentionsById.keys()]);

  // Transferable adjacent matches for missing JD keywords via Encyclopedia graph.
  const transferableMatches: TransferableSkillMatch[] = [];
  const seenMissingIds = new Set<string>();
  for (const kw of missingTargetKeywords) {
    const missingEntry = resolveEncyclopediaSkill(kw.label, catalog);
    if (
      !missingEntry ||
      detectedSkillIds.has(missingEntry.id) ||
      seenMissingIds.has(missingEntry.id)
    ) {
      continue;
    }
    seenMissingIds.add(missingEntry.id);

    let bestVia: { via: TechSkillDef; kind: TechSkillRelationKind; weight: number } | null = null;
    const rankKind = (k: TechSkillRelationKind): number =>
      k === 'alternative' ? 4 : k === 'depends_on' ? 3 : k === 'pairs_with' ? 2 : 1;

    for (const rel of missingEntry.related ?? []) {
      if (!detectedSkillIds.has(rel.toId)) continue;
      const via = catalog.byId.get(rel.toId);
      if (!via) continue;
      const weight = rankKind(rel.kind);
      if (!bestVia || weight > bestVia.weight) {
        bestVia = { via, kind: rel.kind, weight };
      }
    }
    if (!bestVia) {
      for (const id of detectedSkillIds) {
        const owned = catalog.byId.get(id);
        const rel = owned?.related?.find((r) => r.toId === missingEntry.id);
        if (owned && rel) {
          const weight = rankKind(rel.kind);
          if (!bestVia || weight > bestVia.weight) {
            bestVia = { via: owned, kind: rel.kind, weight };
          }
        }
      }
    }

    if (bestVia) {
      const comparison = catalog.comparisons.find(
        (c) => c.skillIds.includes(missingEntry.id) && c.skillIds.includes(bestVia!.via.id),
      );
      const relationPhrase =
        bestVia.kind === 'alternative'
          ? `Direct ecosystem alternative to ${bestVia.via.name}`
          : bestVia.kind === 'depends_on'
            ? `Builds directly on your ${bestVia.via.name} foundation`
            : `Frequently paired with ${bestVia.via.name}`;
      transferableMatches.push({
        missingLabel: kw.label,
        missingEntry,
        viaEntry: bestVia.via,
        relationKind: bestVia.kind,
        comparison,
        bridgeTip: comparison?.summary || relationPhrase,
      });
    }
  }

  // Reference stack alignment.
  const stackAlignments: StackAlignment[] = [];
  for (const stack of catalog.stacks) {
    if (stack.skillIds.length === 0) continue;
    const matchedIds = stack.skillIds.filter((id) => detectedSkillIds.has(id));
    if (matchedIds.length < 2) continue;
    const missingIds = stack.skillIds.filter((id) => !detectedSkillIds.has(id));
    const matchPercent = Math.round((matchedIds.length / stack.skillIds.length) * 100);
    stackAlignments.push({ stack, matchedIds, missingIds, matchPercent });
  }
  stackAlignments.sort(
    (a, b) => b.matchPercent - a.matchPercent || b.matchedIds.length - a.matchedIds.length,
  );

  const totalListed = backedSkills.length + unbackedSkills.length;
  const bulletProofPercent =
    totalListed === 0 ? 100 : Math.round((backedSkills.length / totalListed) * 100);

  return {
    backedSkills,
    unbackedSkills,
    implicitSkills,
    aliasNormalizations,
    transferableMatches,
    stackAlignments: stackAlignments.slice(0, 4),
    bulletProofPercent,
    detectedSkillIds,
  };
}

/**
 * Normalizes skill aliases ("k8s" -> "Kubernetes", "pg" -> "PostgreSQL"),
 * removes duplicates, and assigns canonical Encyclopedia category names.
 */
export function canonicalizeSkillsWithEncyclopedia(
  mapping: ResumeMapping,
  catalog: EncyclopediaCatalog,
): { mapping: ResumeMapping; changedCount: number } {
  const seen = new Set<string>();
  let changedCount = 0;
  const nextSkills = [];

  for (const sk of mapping.skills ?? []) {
    const raw = sk.name?.trim() ?? '';
    if (!raw) continue;
    const def = resolveEncyclopediaSkill(raw, catalog);
    const nextName = def ? (def.lexiconName ?? def.name) : raw;
    const nextCategory = sk.category?.trim() || (def ? canonicalCategoryTitle(def, catalog) : '');
    const key = nextName.toLowerCase();
    if (seen.has(key)) {
      changedCount += 1;
      continue;
    }
    seen.add(key);
    if (nextName !== raw || nextCategory !== (sk.category ?? '')) {
      changedCount += 1;
    }
    nextSkills.push({
      ...sk,
      name: nextName,
      category: nextCategory,
    });
  }

  if (changedCount === 0) return { mapping, changedCount: 0 };
  return {
    mapping: { ...mapping, skills: nextSkills },
    changedCount,
  };
}

/**
 * Zero-token Encyclopedia bullet booster: detects skills mentioned in one
 * bullet and surfaces unused Cheat-Sheet vocabulary and production cues.
 */
export function getBulletEncyclopediaBoosts(
  bulletText: string,
  catalog: EncyclopediaCatalog,
): BulletBoosterCue[] {
  const text = bulletText.trim();
  if (!text || catalog.skills.length === 0) return [];

  const lower = text.toLowerCase();
  const spans = findSkillSpans(text);
  const seen = new Set<string>();
  const cues: BulletBoosterCue[] = [];

  for (const span of spans) {
    const skill = resolveEncyclopediaSkill(span.skill, catalog);
    if (!skill || seen.has(skill.id)) continue;
    seen.add(skill.id);

    const vocabTerms = (skill.cheatSheet ?? [])
      .filter((entry) => entry.term && !lower.includes(entry.term.toLowerCase()))
      .slice(0, 4)
      .map((entry) => ({ term: entry.term, meaning: entry.meaning }));

    const productionCues: string[] = [];
    if (skill.scaleProfile?.bestForWorkload) {
      productionCues.push(`Scale context: ${skill.scaleProfile.bestForWorkload}`);
    }
    for (const item of (skill.productionChecklist ?? []).slice(0, 2)) {
      productionCues.push(item);
    }
    for (const pitfall of (skill.pitfalls ?? []).slice(0, 1)) {
      productionCues.push(`Mitigated: ${pitfall.title}`);
    }

    if (vocabTerms.length > 0 || productionCues.length > 0) {
      cues.push({ skill, vocabTerms, productionCues: productionCues.slice(0, 3) });
    }
  }
  return cues;
}

/**
 * Estimates each outline section's share of vertical page budget (0-100%)
 * so the ultra-compact left outline rail renders visual space-budget bars.
 */
export function computeSectionSpaceBudget(
  mapping: ResumeMapping,
): Record<OutlineSectionId, { percent: number; weight: number }> {
  const wordsOf = (text: string | undefined | null) =>
    (text ?? '').trim().split(/\s+/).filter(Boolean).length;

  const weights: Record<OutlineSectionId, number> = {
    contact: 18,
    summary: Math.max(0, wordsOf(mapping.summary) * 1.15),
    experience: (mapping.experience ?? []).reduce(
      (sum, role) =>
        sum +
        14 +
        bulletList(role.bullets).reduce((bSum, b) => bSum + Math.max(8, wordsOf(b.text)), 0),
      0,
    ),
    skills: Math.max(0, (mapping.skills ?? []).filter((s) => s.name?.trim()).length * 3.5),
    projects: (mapping.projects ?? []).reduce(
      (sum, proj) =>
        sum +
        12 +
        wordsOf(proj.name) +
        bulletList(proj.bullets).reduce((bSum, b) => bSum + Math.max(8, wordsOf(b.text)), 0),
      0,
    ),
    education: (mapping.education ?? []).length * 16,
    certifications: certList(mapping.certifications).length * 9,
    more:
      ((mapping.awards ?? []).length +
        (mapping.publications ?? []).length +
        (mapping.languages ?? []).length) *
      9,
  };

  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  const result = {} as Record<OutlineSectionId, { percent: number; weight: number }>;
  (Object.keys(weights) as OutlineSectionId[]).forEach((id) => {
    result[id] = {
      weight: Math.round(weights[id]),
      percent: Math.round((weights[id] / total) * 100),
    };
  });
  return result;
}
