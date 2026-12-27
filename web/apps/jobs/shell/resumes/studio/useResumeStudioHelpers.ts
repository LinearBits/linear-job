import { useCallback, useMemo } from 'react';
import {
  EyeIcon,
  HighlighterIcon,
  PanelLeftIcon,
  PanelRightIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SpellCheckIcon,
  TimerIcon,
  Volume2Icon,
  VolumeXIcon,
  Wand2Icon,
  ZapIcon,
} from 'lucide-react';
import type { ResumeAiRoute, ResumeMapping } from '../data/resumesApi';
import { rewriteBullet } from '../data/resumesApi';
import { isOpenAIKeyError } from '../formatResumeAiError';
import { canonicalizeSkillsWithEncyclopedia } from '../encyclopedia/encyclopediaEngine';
import type { EncyclopediaCatalog } from '../encyclopedia/encyclopediaLoader';
import type { SelectedBulletRewriteRequest } from '../customize/BulletBoosterStrip';
import type { ResumeCommand } from '../workspace/ResumeCommandPalette';
import type { StudioDensityPreset } from './StudioStatusBar';
import { applyStudioDensity } from './studioDensity';
import type { StudioTailorState } from './useStudioTailor';
import type { TargetJobState } from './useTargetJob';

export function useCanvasBulletRewrite({
  resumeId,
  readOnly,
  aiRoute,
  shownMapping,
  target,
  flushBeforeAi,
  showConnectAi,
  editShown,
  toast,
}: {
  resumeId: string;
  readOnly: boolean;
  aiRoute: ResumeAiRoute | null;
  shownMapping: ResumeMapping;
  target: TargetJobState;
  flushBeforeAi: () => Promise<boolean>;
  showConnectAi: () => void;
  editShown: (update: ResumeMapping | ((current: ResumeMapping) => ResumeMapping)) => void;
  toast: (message: string, tone?: 'good' | 'bad' | 'info') => void;
}) {
  return useCallback(
    async (req: SelectedBulletRewriteRequest) => {
      if (readOnly) return;
      if (aiRoute && !aiRoute.available) {
        showConnectAi();
        return;
      }
      if (!(await flushBeforeAi())) return;
      toast('Rewriting bullet with AI…', 'info');
      const role = req.section === 'experience' ? shownMapping.experience?.[req.index] : undefined;
      const res = await rewriteBullet(resumeId, {
        text: req.text,
        role: role?.role ?? target.target.role,
        company: role?.company ?? '',
        focus: target.target.focus || target.target.role,
      });
      if (!res.ok) {
        if (isOpenAIKeyError(res.error)) showConnectAi();
        else toast(res.error, 'bad');
        return;
      }
      editShown((cur) =>
        req.section === 'experience'
          ? {
              ...cur,
              experience: (cur.experience ?? []).map((r, ri) =>
                ri !== req.index
                  ? r
                  : {
                      ...r,
                      bullets: (r.bullets ?? []).map((b, bi) =>
                        bi !== req.bulletIndex ? b : { ...b, text: res.rewritten },
                      ),
                    },
              ),
            }
          : {
              ...cur,
              projects: (cur.projects ?? []).map((p, pi) =>
                pi !== req.index
                  ? p
                  : {
                      ...p,
                      bullets: (p.bullets ?? []).map((b, bi) =>
                        bi !== req.bulletIndex ? b : { ...b, text: res.rewritten },
                      ),
                    },
              ),
            },
      );
      toast('Bullet rewritten.', 'good');
    },
    [
      aiRoute,
      editShown,
      flushBeforeAi,
      readOnly,
      resumeId,
      showConnectAi,
      shownMapping.experience,
      target.target.focus,
      target.target.role,
      toast,
    ],
  );
}

export function useStudioExtraCommands({
  readOnly,
  target,
  tailor,
  aiRoute,
  showConnectAi,
  pages,
  pageTarget,
  shrinkToFit,
  autosave,
  setAutosave,
  coachFixes,
  nextFix,
  shownMapping,
  showAllSections,
  aliasCount,
  encCatalog,
  editShown,
  toast,
  spellcheck,
  setSpellcheck,
  readAloud,
  toggleReadAloud,
  toggleLeftRail,
  toggleRightDock,
}: {
  readOnly: boolean;
  target: TargetJobState;
  tailor: StudioTailorState;
  aiRoute: ResumeAiRoute | null;
  showConnectAi: () => void;
  pages: number;
  pageTarget: number;
  shrinkToFit: () => void;
  autosave: boolean;
  setAutosave: (on: boolean) => void;
  coachFixes: number;
  nextFix: () => void;
  shownMapping: ResumeMapping;
  showAllSections: () => void;
  aliasCount: number;
  encCatalog: EncyclopediaCatalog;
  editShown: (update: ResumeMapping | ((current: ResumeMapping) => ResumeMapping)) => void;
  toast: (message: string, tone?: 'good' | 'bad' | 'info') => void;
  spellcheck: boolean;
  setSpellcheck: (on: boolean) => void;
  readAloud: { supported: boolean; speaking: boolean };
  toggleReadAloud: () => void;
  toggleLeftRail: () => void;
  toggleRightDock: () => void;
}): ResumeCommand[] {
  return useMemo<ResumeCommand[]>(() => {
    const out: ResumeCommand[] = [];
    if (!readOnly) {
      out.push(
        {
          id: 'tailor-rules',
          group: 'Tailor',
          label: 'Instant reorder for the target job',
          icon: ZapIcon,
          keywords: 'tailor reorder keywords',
          disabled: !target.isSet && !target.target.focus,
          run: () => tailor.runRules(),
        },
        {
          id: 'tailor-ai',
          group: 'Tailor',
          label: 'Tailor with AI (Token-Saver Lean)',
          icon: SparklesIcon,
          keywords: 'tailor ai rewrite job token cache',
          disabled: !target.isSet || !tailor.canSaveVariants,
          run: () => {
            if (aiRoute?.available) void tailor.runAi(false, false, 'lean');
            else showConnectAi();
          },
        },
        {
          id: 'shrink',
          group: 'Page',
          label: 'Shrink to fit',
          icon: HighlighterIcon,
          keywords: 'one page fit spacing margins',
          disabled: pages <= pageTarget + 0.02,
          run: shrinkToFit,
        },
        {
          id: 'autosave',
          group: 'Résumé',
          label: autosave ? 'Turn autosave off' : 'Turn autosave on',
          icon: TimerIcon,
          keywords: 'save automatic',
          run: () => setAutosave(!autosave),
        },
        {
          id: 'next-fix',
          group: 'Review',
          label: 'Go to the next fix',
          icon: Wand2Icon,
          keywords: 'coach issue problem next review',
          disabled: coachFixes === 0,
          run: nextFix,
        },
        {
          id: 'show-all-sections',
          group: 'Page',
          label: 'Show every hidden section',
          icon: EyeIcon,
          keywords: 'unhide sections visible',
          disabled: (shownMapping.presentation?.hiddenSections?.length ?? 0) === 0,
          run: showAllSections,
        },
        {
          id: 'canonicalize-skills',
          group: 'Encyclopedia',
          label: 'Canonicalize & categorize skills with Encyclopedia',
          icon: SparklesIcon,
          keywords: 'encyclopedia normalize aliases categories skills',
          disabled: aliasCount === 0,
          run: () => {
            const { mapping: next, changedCount } = canonicalizeSkillsWithEncyclopedia(
              shownMapping,
              encCatalog,
            );
            if (changedCount > 0) {
              editShown(next);
              toast(
                `Standardized ${changedCount} ${changedCount === 1 ? 'skill' : 'skills'} via Tech Encyclopedia.`,
                'good',
              );
            }
          },
        },
        {
          id: 'spellcheck',
          group: 'Page',
          label: spellcheck ? 'Hide spelling marks' : 'Show spelling marks',
          icon: SpellCheckIcon,
          keywords: 'spell check typo underline',
          run: () => setSpellcheck(!spellcheck),
        },
        ...(
          [
            ['tight', 'Tight'],
            ['balanced', 'Standard'],
            ['airy', 'Airy'],
          ] as const satisfies readonly [StudioDensityPreset, string][]
        ).map(([preset, title]) => ({
          id: `density-${preset}`,
          group: 'Page',
          label: `Page density: ${title}`,
          icon: SlidersHorizontalIcon,
          keywords: 'density spacing margins line height tight standard airy',
          run: () =>
            editShown((m) => ({ ...m, presentation: applyStudioDensity(m.presentation, preset) })),
        })),
      );
    }
    out.push(
      {
        id: 'toggle-left-rail',
        group: 'View',
        label: 'Pin or unpin outline rail',
        icon: PanelLeftIcon,
        keys: ['['],
        keywords: 'outline sidebar rail left pin',
        run: toggleLeftRail,
      },
      {
        id: 'toggle-right-dock',
        group: 'View',
        label: 'Toggle side inspector',
        icon: PanelRightIcon,
        keys: [']'],
        keywords: 'dock inspector right panel collapse',
        run: toggleRightDock,
      },
    );
    if (readAloud.supported) {
      out.push({
        id: 'read-aloud',
        group: 'Page',
        label: readAloud.speaking ? 'Stop reading aloud' : 'Read the résumé aloud',
        icon: readAloud.speaking ? VolumeXIcon : Volume2Icon,
        keywords: 'speech listen voice proofread',
        run: toggleReadAloud,
      });
    }
    return out;
  }, [
    aiRoute?.available,
    aliasCount,
    autosave,
    coachFixes,
    editShown,
    encCatalog,
    nextFix,
    pageTarget,
    pages,
    readAloud.speaking,
    readAloud.supported,
    readOnly,
    setAutosave,
    setSpellcheck,
    showAllSections,
    showConnectAi,
    shownMapping,
    shrinkToFit,
    spellcheck,
    tailor,
    target.isSet,
    target.target.focus,
    toast,
    toggleLeftRail,
    toggleReadAloud,
    toggleRightDock,
  ]);
}
