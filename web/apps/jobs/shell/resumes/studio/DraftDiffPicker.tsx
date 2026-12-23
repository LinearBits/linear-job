import { useMemo } from 'react';
import { ArrowRightIcon, CheckIcon, RotateCcwIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ResumeMapping } from '../data/resumesApi';
import { diffResumes } from '../history/resumeHistory';
import type { TailorDraft } from './useStudioTailor';

interface BulletDiffPair {
  readonly key: string;
  readonly section: 'experience' | 'projects';
  readonly itemIndex: number;
  readonly bulletIndex: number;
  readonly role: string;
  readonly before: string;
  readonly after: string;
  readonly status: 'rewritten' | 'reordered';
}

function revertBulletInMapping(
  draftMapping: ResumeMapping,
  baseMapping: ResumeMapping,
  pair: BulletDiffPair,
): ResumeMapping {
  // Match by the displayed `before` text first, falling back to deleting a
  // newly inserted bullet if there was no base bullet to restore.
  const isNewBullet = pair.before === '(New bullet)';
  if (pair.section === 'experience') {
    const baseText = isNewBullet
      ? undefined
      : (baseMapping.experience?.[pair.itemIndex]?.bullets?.[pair.bulletIndex]?.text ??
        pair.before);
    const experience = (draftMapping.experience ?? []).map((role, ri) => {
      if (ri !== pair.itemIndex) return role;
      const bullets = role.bullets ?? [];
      if (isNewBullet) {
        return { ...role, bullets: bullets.filter((b) => (b.text ?? '').trim() !== pair.after) };
      }
      const nextText = baseText ?? pair.before;
      return {
        ...role,
        bullets: bullets.map((b, bi) => {
          if ((b.text ?? '').trim() === pair.after) return { ...b, text: nextText };
          if (
            bi === pair.bulletIndex &&
            !bullets.some((x) => (x.text ?? '').trim() === pair.after)
          ) {
            return { ...b, text: nextText };
          }
          return b;
        }),
      };
    });
    return { ...draftMapping, experience };
  }
  const baseText = isNewBullet
    ? undefined
    : (baseMapping.projects?.[pair.itemIndex]?.bullets?.[pair.bulletIndex]?.text ?? pair.before);
  const projects = (draftMapping.projects ?? []).map((proj, pi) => {
    if (pi !== pair.itemIndex) return proj;
    const bullets = proj.bullets ?? [];
    if (isNewBullet) {
      return { ...proj, bullets: bullets.filter((b) => (b.text ?? '').trim() !== pair.after) };
    }
    const nextText = baseText ?? pair.before;
    return {
      ...proj,
      bullets: bullets.map((b, bi) => {
        if ((b.text ?? '').trim() === pair.after) return { ...b, text: nextText };
        if (bi === pair.bulletIndex && !bullets.some((x) => (x.text ?? '').trim() === pair.after)) {
          return { ...b, text: nextText };
        }
        return b;
      }),
    };
  });
  return { ...draftMapping, projects };
}

/**
 * Interactive per-bullet diff picker shown on the studio stage when comparing
 * a tailored draft against the base résumé: lets the user keep or revert the
 * summary and every individual bullet directly before applying or saving.
 */
export function DraftDiffPicker({
  title,
  baseMapping,
  draft,
  draftSummary,
  readOnly,
  onUpdateDraft,
  onClose,
}: {
  title: string;
  baseMapping: ResumeMapping;
  draft: TailorDraft;
  draftSummary: string;
  readOnly: boolean;
  onUpdateDraft: (next: ResumeMapping) => void;
  onClose: () => void;
}) {
  const draftChanges = useMemo(
    () => diffResumes({ title, mapping: baseMapping }, { title, mapping: draft.mapping }),
    [baseMapping, draft.mapping, title],
  );

  const bulletPairs = useMemo<BulletDiffPair[]>(() => {
    const pairs: BulletDiffPair[] = [];
    (draft.mapping.experience ?? []).forEach((role, ri) => {
      const baseRole = baseMapping.experience?.[ri];
      if (!baseRole) return;
      const roleName = [role.role, role.company].filter(Boolean).join(' · ') || `Role ${ri + 1}`;
      const baseBulletSet = new Set(
        (baseRole.bullets ?? []).map((b) => (b.text ?? '').trim()).filter(Boolean),
      );
      (role.bullets ?? []).forEach((bullet, bi) => {
        const afterText = (bullet.text ?? '').trim();
        const beforeText = (baseRole.bullets?.[bi]?.text ?? '').trim();
        if (!afterText || afterText === beforeText) return;
        pairs.push({
          key: `exp-${ri}-${bi}`,
          section: 'experience',
          itemIndex: ri,
          bulletIndex: bi,
          role: roleName,
          before: beforeText || '(New bullet)',
          after: afterText,
          status: baseBulletSet.has(afterText) ? 'reordered' : 'rewritten',
        });
      });
    });
    (draft.mapping.projects ?? []).forEach((proj, pi) => {
      const baseProj = baseMapping.projects?.[pi];
      if (!baseProj) return;
      const projName = proj.name || `Project ${pi + 1}`;
      const baseBulletSet = new Set(
        (baseProj.bullets ?? []).map((b) => (b.text ?? '').trim()).filter(Boolean),
      );
      (proj.bullets ?? []).forEach((bullet, bi) => {
        const afterText = (bullet.text ?? '').trim();
        const beforeText = (baseProj.bullets?.[bi]?.text ?? '').trim();
        if (!afterText || afterText === beforeText) return;
        pairs.push({
          key: `proj-${pi}-${bi}`,
          section: 'projects',
          itemIndex: pi,
          bulletIndex: bi,
          role: projName,
          before: beforeText || '(New bullet)',
          after: afterText,
          status: baseBulletSet.has(afterText) ? 'reordered' : 'rewritten',
        });
      });
    });
    return pairs;
  }, [
    baseMapping.experience,
    baseMapping.projects,
    draft.mapping.experience,
    draft.mapping.projects,
  ]);

  const summaryChanged =
    (baseMapping.summary ?? '').trim() !== (draft.mapping.summary ?? '').trim();
  const baseSkillNames = useMemo(
    () => (baseMapping.skills ?? []).map((s) => s.name.trim()).filter(Boolean),
    [baseMapping.skills],
  );
  const draftSkillNames = useMemo(
    () => (draft.mapping.skills ?? []).map((s) => s.name.trim()).filter(Boolean),
    [draft.mapping.skills],
  );
  const skillsChanged =
    baseSkillNames.length !== draftSkillNames.length ||
    baseSkillNames.some((name, idx) => name !== draftSkillNames[idx]);

  return (
    <div
      className="rstudio-diff-picker shadow-sm"
      role="region"
      aria-label="Draft vs. base résumé comparison"
      data-testid="studio-stage-diff"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge pb-2">
        <div>
          <h3 className="text-[length:var(--fs-sm)] font-semibold text-ink">
            Comparing “{draft.label}” vs. your base résumé
          </h3>
          <p className="text-[length:var(--fs-2xs)] text-ink3">
            Keep or revert individual summary and bullet changes before applying.
          </p>
        </div>
        <button tabIndex={0} type="button" onClick={onClose} className="jobs-btn-soft rstudio-mini">
          Close diff
        </button>
      </div>

      {draftChanges.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {draftChanges.map((change) => (
            <span key={change.section} className="resume-chip">
              <strong className="text-ink">{change.label}:</strong> {change.detail}
            </span>
          ))}
        </div>
      ) : null}

      {summaryChanged ? (
        <div className="rstudio-diff-row mt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-ink2">Summary</span>
            {!readOnly ? (
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft rstudio-mini"
                onClick={() =>
                  onUpdateDraft({ ...draft.mapping, summary: baseMapping.summary ?? '' })
                }
                title="Revert summary back to your base résumé"
              >
                <RotateCcwIcon className="h-3 w-3" aria-hidden />
                Revert summary
              </button>
            ) : null}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <span className="block text-[length:var(--fs-2xs)] font-semibold text-ink3">
                Base summary
              </span>
              <p className="mt-0.5 text-ink2">{baseMapping.summary || '(None)'}</p>
            </div>
            <div>
              <span className="block text-[length:var(--fs-2xs)] font-semibold text-good">
                Tailored summary
              </span>
              <p className="mt-0.5 text-ink">{draft.mapping.summary || '(None)'}</p>
            </div>
          </div>
        </div>
      ) : null}

      {skillsChanged ? (
        <div className="rstudio-diff-row mt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-ink2">Skills order / set</span>
            {!readOnly ? (
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft rstudio-mini"
                onClick={() => onUpdateDraft({ ...draft.mapping, skills: baseMapping.skills })}
                title="Revert skills back to your base résumé"
              >
                <RotateCcwIcon className="h-3 w-3" aria-hidden />
                Revert skills
              </button>
            ) : null}
          </div>
          <p className="text-[11px] text-ink2">
            {(() => {
              const baseSet = new Set(baseMapping.skills.map((s) => s.name.trim().toLowerCase()));
              const draftSet = new Set(draftSkillNames.map((n) => n.trim().toLowerCase()));
              const added = draftSkillNames.filter((n) => !baseSet.has(n.trim().toLowerCase()));
              const removed = baseMapping.skills
                .map((s) => s.name)
                .filter((n) => !draftSet.has(n.trim().toLowerCase()));
              return (
                <>
                  <span className="font-medium text-ink">Tailored:</span>{' '}
                  {draftSkillNames.slice(0, 12).join(', ')}
                  {draftSkillNames.length > 12 ? ` (+${draftSkillNames.length - 12} more)` : ''}
                  {added.length > 0 ? (
                    <span className="ml-1.5 text-good">
                      +{added.length} added ({added.slice(0, 4).join(', ')})
                    </span>
                  ) : null}
                  {removed.length > 0 ? (
                    <span className="ml-1.5 text-ink3">−{removed.length} removed</span>
                  ) : null}
                </>
              );
            })()}
          </p>
        </div>
      ) : null}

      {bulletPairs.length > 0 ? (
        <ul className="mt-2.5 grid max-h-60 gap-1.5 overflow-y-auto pr-1 text-[length:var(--fs-xs)]">
          {bulletPairs.map((pair) => (
            <li key={pair.key} className="rstudio-diff-row">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold text-ink2">{pair.role}</span>
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      'resume-chip',
                      pair.status === 'rewritten' ? 'text-good' : 'text-ink2',
                    )}
                  >
                    <CheckIcon className="mr-0.5 inline h-2.5 w-2.5" aria-hidden />
                    {pair.status === 'rewritten' ? 'Rewritten' : 'Reordered'}
                  </span>
                  {!readOnly ? (
                    <button
                      tabIndex={0}
                      type="button"
                      className="jobs-btn-soft rstudio-mini"
                      onClick={() =>
                        onUpdateDraft(revertBulletInMapping(draft.mapping, baseMapping, pair))
                      }
                      aria-label={
                        pair.before === '(New bullet)'
                          ? `Remove new bullet in ${pair.role}`
                          : `Revert bullet in ${pair.role}`
                      }
                      title={
                        pair.before === '(New bullet)'
                          ? 'Remove this newly added bullet'
                          : 'Keep original bullet from base résumé'
                      }
                    >
                      <RotateCcwIcon className="h-2.5 w-2.5" aria-hidden />
                      {pair.before === '(New bullet)' ? 'Remove' : 'Revert'}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-[1fr_auto_1fr] sm:items-start">
                <p className="rounded bg-panel2/70 p-1.5 text-ink3 line-through">{pair.before}</p>
                <ArrowRightIcon
                  className="mt-1.5 hidden h-3.5 w-3.5 text-ink3 sm:block"
                  aria-hidden
                />
                <p className="rounded bg-good/10 p-1.5 text-ink">{pair.after}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : draftChanges.length === 0 ? (
        <p className="mt-2 text-[length:var(--fs-xs)] text-ink2">
          {draftSummary}. Skills or bullets were prioritized without changing wording.
        </p>
      ) : null}
    </div>
  );
}
