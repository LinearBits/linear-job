import { useMemo } from 'react';
import { BookOpenIcon, PlusIcon, SparklesIcon } from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import type { ResumeMapping } from '../data/resumesApi';
import type { ResumeEditTarget } from './editorModel';
import { getBulletEncyclopediaBoosts } from '../encyclopedia/encyclopediaEngine';
import { useEncyclopediaCatalog } from '../encyclopedia/encyclopediaLoader';

export interface SelectedBulletRewriteRequest {
  readonly text: string;
  readonly section: 'experience' | 'projects';
  readonly index: number;
  readonly bulletIndex: number;
}

type BulletTarget = Extract<ResumeEditTarget, { kind: 'bullet' }>;

function readSelectedBulletText(mapping: ResumeMapping, target: ResumeEditTarget | null): string {
  if (!target || target.kind !== 'bullet') return '';
  if (target.section === 'experience') {
    return mapping.experience?.[target.index]?.bullets?.[target.bulletIndex]?.text ?? '';
  }
  if (target.section === 'projects') {
    return mapping.projects?.[target.index]?.bullets?.[target.bulletIndex]?.text ?? '';
  }
  return '';
}

function appendTermToBullet(
  mapping: ResumeMapping,
  target: BulletTarget,
  term: string,
): ResumeMapping {
  const cleanTerm = term.trim();
  if (!cleanTerm) return mapping;
  const merge = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return cleanTerm;
    const endedWithDot = trimmed.endsWith('.');
    const withoutDot = endedWithDot ? trimmed.slice(0, -1) : trimmed;
    return `${withoutDot} (${cleanTerm})${endedWithDot ? '.' : ''}`;
  };
  if (target.section === 'experience') {
    const experience = (mapping.experience ?? []).map((role, ri) =>
      ri !== target.index
        ? role
        : {
            ...role,
            bullets: (role.bullets ?? []).map((b, bi) =>
              bi !== target.bulletIndex ? b : { ...b, text: merge(b.text ?? '') },
            ),
          },
    );
    return { ...mapping, experience };
  }
  if (target.section === 'projects') {
    const projects = (mapping.projects ?? []).map((proj, pi) =>
      pi !== target.index
        ? proj
        : {
            ...proj,
            bullets: (proj.bullets ?? []).map((b, bi) =>
              bi !== target.bulletIndex ? b : { ...b, text: merge(b.text ?? '') },
            ),
          },
    );
    return { ...mapping, projects };
  }
  return mapping;
}

/**
 * Zero-token Encyclopedia Bullet Booster mounted inside the floating canvas
 * block toolbar when a bullet is selected: surfaces real Cheat-Sheet technical
 * vocabulary for the skills in that bullet plus 1-click AI rewrite handoff.
 */
export function BulletBoosterStrip({
  mapping,
  target,
  onApply,
  onOpenEncyclopediaSkill,
  onAiRewriteBullet,
}: {
  mapping: ResumeMapping;
  target: ResumeEditTarget | null;
  onApply: (next: ResumeMapping) => void;
  onOpenEncyclopediaSkill?: ((skillId: string) => void) | undefined;
  onAiRewriteBullet?: ((bullet: SelectedBulletRewriteRequest) => void) | undefined;
}) {
  const { push: toast } = useToast();
  const isBullet = target?.kind === 'bullet';
  const bulletText = readSelectedBulletText(mapping, target);
  const { catalog } = useEncyclopediaCatalog(isBullet && bulletText.length > 0);

  const cues = useMemo(
    () => (isBullet && bulletText ? getBulletEncyclopediaBoosts(bulletText, catalog) : []),
    [bulletText, catalog, isBullet],
  );

  if (!isBullet || !bulletText.trim()) return null;
  const primary = cues[0] ?? null;
  const seenTerms = new Set<string>();
  const terms = cues
    .flatMap((c) => c.vocabTerms.slice(0, 2))
    .filter((item) => {
      const key = item.term.trim().toLowerCase();
      if (!key || seenTerms.has(key)) return false;
      seenTerms.add(key);
      return true;
    })
    .slice(0, 4);

  if (!primary && !onAiRewriteBullet) return null;

  return (
    <div className="rstudio-micro-booster" aria-label="Encyclopedia bullet booster">
      {primary ? (
        <button
          tabIndex={0}
          type="button"
          className="rstudio-booster-chip"
          onClick={() => onOpenEncyclopediaSkill?.(primary.skill.id)}
          title={`Inspect ${primary.skill.name} in Tech Encyclopedia (0 tokens)`}
        >
          <BookOpenIcon className="h-3 w-3 text-accent" aria-hidden />
          {primary.skill.name}
        </button>
      ) : null}

      {terms.map((item) => (
        <button
          tabIndex={0}
          key={item.term}
          type="button"
          className="rstudio-booster-chip"
          title={`${item.meaning} — click to insert into this bullet (0 AI tokens)`}
          onClick={() => {
            onApply(appendTermToBullet(mapping, target, item.term));
            toast(`Inserted “${item.term}” (0 AI tokens).`, 'good');
          }}
        >
          <PlusIcon className="h-2.5 w-2.5" aria-hidden />
          {item.term}
        </button>
      ))}

      {onAiRewriteBullet ? (
        <button
          tabIndex={0}
          type="button"
          className="rstudio-booster-chip"
          onClick={() =>
            onAiRewriteBullet({
              text: bulletText,
              section: target.section,
              index: target.index,
              bulletIndex: target.bulletIndex,
            })
          }
          title="Rewrite or quantify this bullet with AI"
        >
          <SparklesIcon className="h-3 w-3 text-accent" aria-hidden />
          AI rewrite
        </button>
      ) : null}
    </div>
  );
}
