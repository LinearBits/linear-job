/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/shell/ToastProvider';
import type { ResumeMapping } from '../data/resumesApi';
import { EncyclopediaPanel } from '../encyclopedia/EncyclopediaPanel';
import { BulletBoosterStrip } from '../customize/BulletBoosterStrip';
import { ResumeOutline } from '../ResumeOutline';
import { RESUME_SHORTCUTS } from '../workspace/resumeShortcuts';
import { useResumeShortcuts } from '../workspace/useResumeShortcuts';
import { StudioDock, studioPanels } from './StudioDock';
import { StudioStrength } from './StudioSignals';
import { StudioStage } from './StudioStage';
import { StudioStatusBar } from './StudioStatusBar';
import { TailorTokenHud } from './TailorTokenHud';

vi.mock('@/platform/session/authContext', () => ({
  useAuthOptional: () => ({ userId: 'member', isAnonymous: false }),
}));

const SAMPLE: ResumeMapping = {
  contact: { name: 'Ada Lovelace', email: 'ada@example.com', phone: '', location: 'London', links: [] },
  summary: 'Staff backend engineer building distributed Go and Kafka pipelines.',
  skills: [
    { name: 'k8s', category: '', tags: [], weight: 1 },
    { name: 'Kafka', category: '', tags: [], weight: 1 },
    { name: 'Docker', category: '', tags: [], weight: 1 },
  ],
  experience: [
    {
      company: 'Stripe',
      role: 'Staff Engineer',
      start: '2022',
      end: 'Present',
      bullets: [
        { text: 'Scaled PostgreSQL and Kafka ingestion pipelines on Kubernetes.', tags: [] },
        { text: 'Built Redis rate limiter for public APIs.', tags: [] },
      ],
    },
  ],
  projects: [],
  education: [],
  certifications: [],
};

describe('Ultra-compact Résumé Studio redesign, Encyclopedia & Token Saver', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    cleanup();
  });

  it('StudioDock exposes 7 tools including Encyclopedia and persists keyboard-resized width', () => {
    const onChange = vi.fn();
    const tabs = studioPanels({ readOnly: false, owned: true, showMatches: true });
    render(
      <StudioDock tabs={tabs} active="encyclopedia" onChange={onChange}>
        <div>Panel body</div>
      </StudioDock>,
    );

    expect(screen.getByRole('tab', { name: 'Encyclopedia' }).getAttribute('aria-selected')).toBe('true');
    const resizer = screen.getByRole('separator', { name: 'Resize studio panel' });
    fireEvent.keyDown(resizer, { key: 'ArrowLeft' });
    expect(Number(window.localStorage.getItem('jobs.resume.dockWidth.v1'))).toBe(344);
    fireEvent.doubleClick(resizer);
    expect(Number(window.localStorage.getItem('jobs.resume.dockWidth.v1'))).toBe(324);
  });

  it('EncyclopediaPanel audits skill proof, canonicalizes aliases, and opens rich detail tabs', async () => {
    const onChangeMapping = vi.fn();
    const onAddSkills = vi.fn();
    render(
      <ToastProvider>
        <EncyclopediaPanel
          mapping={SAMPLE}
          readOnly={false}
          missingTargetKeywords={[{ label: 'RabbitMQ', key: 'rabbitmq', weight: 2 }]}
          onChangeMapping={onChangeMapping}
          onAddSkills={onAddSkills}
        />
      </ToastProvider>,
    );

    await waitFor(() => expect(screen.getByText(/Skill proof audit/i)).toBeTruthy());
    expect(screen.getByText(/Transferable JD matches/i)).toBeTruthy();
    expect(screen.getByText('RabbitMQ')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Canonicalize/ }));
    expect(onChangeMapping).toHaveBeenCalledTimes(1);
    const updated = onChangeMapping.mock.calls[0]![0] as ResumeMapping;
    expect(updated.skills.some((s) => s.name === 'Kubernetes')).toBe(true);

    // Inspect a skill entry and switch between Vocabulary / Compare / Playbooks tabs.
    fireEvent.click(screen.getByRole('button', { name: 'RabbitMQ' }));
    expect(await screen.findByRole('button', { name: /Compare/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Playbooks' }));
  });

  it('BulletBoosterStrip surfaces 0-token Encyclopedia vocabulary chips and inserts into the selected bullet', async () => {
    const onApply = vi.fn();
    const onOpenSkill = vi.fn();
    const onAiRewrite = vi.fn();
    render(
      <ToastProvider>
        <BulletBoosterStrip
          mapping={SAMPLE}
          target={{ kind: 'bullet', section: 'experience', index: 0, bulletIndex: 0 }}
          onApply={onApply}
          onOpenEncyclopediaSkill={onOpenSkill}
          onAiRewriteBullet={onAiRewrite}
        />
      </ToastProvider>,
    );

    const booster = await screen.findByLabelText('Encyclopedia bullet booster');
    const buttons = booster.querySelectorAll('button');
    expect(buttons.length).toBeGreaterThanOrEqual(2);

    // Click first vocab chip (second button after skill badge) to append term at 0 AI tokens.
    fireEvent.click(buttons[1]!);
    expect(onApply).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /AI rewrite/ }));
    expect(onAiRewrite).toHaveBeenCalledWith(
      expect.objectContaining({ section: 'experience', index: 0, bulletIndex: 0 }),
    );
  });

  it('StudioStage shows similarity auto-reuse ribbon with Run fresh AI pass and per-bullet Revert picker', () => {
    const onDraftChange = vi.fn();
    const onRegenerateFresh = vi.fn();
    render(
      <ToastProvider>
        <StudioStage
          mapping={SAMPLE}
          title="Ada CV"
          readOnly={false}
          resetKey="r1"
          draft={{
            label: 'Staff Backend · Datadog',
            origin: 'ai',
            session: 1,
            cached: true,
            tokenSavings: {
              savedTokens: 1850,
              savedPercent: 100,
              totalChunks: 6,
              selectedChunks: 3,
              cacheHitKind: 'similar',
              similarityPercent: 91,
              matchedFromLabel: 'Stripe Backend',
            },
            mapping: {
              ...SAMPLE,
              skills: [...SAMPLE.skills].reverse(),
              experience: [
                {
                  ...SAMPLE.experience[0]!,
                  bullets: [
                    { text: 'Architected high-throughput Kafka and PostgreSQL services on K8s.', tags: [] },
                    SAMPLE.experience[0]!.bullets[1]!,
                  ],
                },
              ],
            },
          }}
          draftBusy={false}
          canSaveDraft
          keywords={['Kafka', 'Kubernetes']}
          onLensChange={vi.fn()}
          onChange={vi.fn()}
          onDraftChange={onDraftChange}
          onApplyDraft={vi.fn()}
          onSaveDraft={vi.fn()}
          onDiscardDraft={vi.fn()}
          onRegenerateFresh={onRegenerateFresh}
          onOpenPanel={vi.fn()}
          onOpenFind={vi.fn()}
          onSelectSection={vi.fn()}
          onPagesChange={vi.fn()}
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/reused 91% similar tailoring \(Stripe Backend\) · 0 tokens/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Run fresh AI pass/ }));
    expect(onRegenerateFresh).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Compare changes/ }));
    fireEvent.click(screen.getByRole('button', { name: /Revert skills/ }));
    expect(onDraftChange).toHaveBeenCalledTimes(1);
    expect((onDraftChange.mock.calls[0]![0] as ResumeMapping).skills).toEqual(SAMPLE.skills);

    fireEvent.click(screen.getByRole('button', { name: /Revert bullet in Staff Engineer/ }));
    expect(onDraftChange).toHaveBeenCalledTimes(2);
    const reverted = onDraftChange.mock.calls[1]![0] as ResumeMapping;
    expect(reverted.experience[0]!.bullets[0]!.text).toBe(SAMPLE.experience[0]!.bullets[0]!.text);
  });

  it('StudioStatusBar and TailorTokenHud render density presets and live token savings telemetry', () => {
    const onDensityChange = vi.fn();
    const onDepthChange = vi.fn();
    render(
      <>
        <StudioStatusBar
          stats={{ words: 320, bullets: 8, readSeconds: 45, roles: 2, certifications: 0 }}
          pages={1.0}
          pageTarget={1}
          vector={null}
          vectorSyncing={false}
          aiRoute={null}
          onConnectAi={vi.fn()}
          autosave
          saveState="saved"
          readOnly={false}
          density="balanced"
          onDensityChange={onDensityChange}
          savedTokensTotal={2400}
          lastCacheHit={false}
          onOpenTokenBreakdown={vi.fn()}
        />
        <TailorTokenHud
          depth="lean"
          onDepthChange={onDepthChange}
          ledger={{
            totalSaved: 2400,
            exactHits: 1,
            similarHits: 2,
            promptCachedTokens: 900,
            jdSavedTokens: 450,
            runs: 4,
          }}
          lastSavings={{
            savedTokens: 1200,
            savedPercent: 82,
            totalChunks: 6,
            selectedChunks: 3,
            jdSavedTokens: 210,
            promptCachedTokens: 640,
          }}
        />
      </>,
    );

    expect(screen.getByText('2.4k saved')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tight' }));
    expect(onDensityChange).toHaveBeenCalledWith('tight');

    expect(screen.getByText(/2\.4k tok saved · 3 free/)).toBeTruthy();
    expect(screen.getByText(/640 prefix-cached/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Instant 0-tok' }));
    expect(onDepthChange).toHaveBeenCalledWith('rules');
  });

  it('shows unbacked-skill badge with zero coach fixes, avoids duplicate score text, and captures [ shortcut', () => {
    const onOpenEncyclopedia = vi.fn();
    const onToggleLeft = vi.fn();
    const bubbleListener = vi.fn();
    window.addEventListener('keydown', bubbleListener);

    function Harness() {
      useResumeShortcuts({ toggleLeftRail: onToggleLeft });
      return (
        <>
          <StudioStrength mapping={SAMPLE} onOpen={vi.fn()} />
          <ResumeOutline
            formRef={{ current: null }}
            mapping={SAMPLE}
            onSelect={vi.fn()}
            rail
            coachFixes={0}
            unbackedSkillCount={3}
            onOpenEncyclopedia={onOpenEncyclopedia}
          />
        </>
      );
    }

    try {
      render(<Harness />);
      const unbackedBtn = screen.getByRole('button', { name: /3 unbacked skills/i });
      fireEvent.click(unbackedBtn);
      expect(onOpenEncyclopedia).toHaveBeenCalledTimes(1);

      const scoreBtn = screen.getByRole('button', { name: /Strength \d+ out of 100/i });
      expect(scoreBtn.textContent?.trim()).toMatch(/^\d{1,3}$/);

      fireEvent.keyDown(document.body, { key: '[' });
      expect(onToggleLeft).toHaveBeenCalledTimes(1);
      expect(bubbleListener).not.toHaveBeenCalled();

      expect(RESUME_SHORTCUTS.some((s) => s.keys.join('+') === 'Alt+1–7')).toBe(true);
      expect(RESUME_SHORTCUTS.some((s) => s.keys.join('+') === '[')).toBe(true);
      expect(RESUME_SHORTCUTS.some((s) => s.keys.join('+') === ']')).toBe(true);
    } finally {
      window.removeEventListener('keydown', bubbleListener);
    }
  });
});
