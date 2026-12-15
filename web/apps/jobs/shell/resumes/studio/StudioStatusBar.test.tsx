/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResumeVectorStatus } from '../data/resumesApi';
import { StudioStatusBar } from './StudioStatusBar';

const vector = (chunkCount: number): ResumeVectorStatus => ({
  resumeId: 'r1',
  chunkCount,
  embeddedCount: chunkCount,
  semanticReady: chunkCount > 0,
  embeddingModel: '',
  embeddingDimensions: 0,
  totalTokens: 0,
  estimatedFullCallTokens: 0,
  estimatedRagCallTokens: 0,
  estimatedSavingsPercent: 0,
  chunks: [],
});

function renderBar(status: ResumeVectorStatus, onReindex = vi.fn()) {
  render(
    <StudioStatusBar
      stats={{ words: 120, bullets: 5, readSeconds: 30, roles: 2, certifications: 0 }}
      pages={1}
      pageTarget={2}
      vector={status}
      vectorSyncing={false}
      onReindex={onReindex}
      aiRoute={null}
      onConnectAi={vi.fn()}
      autosave
      saveState="clean"
      readOnly={false}
    />,
  );
  return onReindex;
}

/** The index status lives in the settings popover, beside the AI key and toggles. */
function openSettings() {
  fireEvent.click(screen.getByRole('button', { name: /^Studio settings/ }));
}

describe('StudioStatusBar search index', () => {
  afterEach(cleanup);

  it('offers a refresh when the index was never built', () => {
    const onReindex = renderBar(vector(0));
    openSettings();
    expect(screen.getByText('Not indexed for matching yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Refresh this résumé.s search index/ }));
    expect(onReindex).toHaveBeenCalledTimes(1);
  });

  it('says it is ready for matching in plain words, without token counts', () => {
    renderBar(vector(7));
    openSettings();
    expect(screen.getByText('Ready for job matching')).toBeTruthy();
    expect(screen.queryByText(/chunks|tokens/i)).toBeNull();
  });
});

describe('StudioStatusBar', () => {
  afterEach(cleanup);

  it('keeps one slim line: words, pages, save state; the toggles wait in settings', () => {
    const onShrinkToFit = vi.fn();
    const onSpellcheckChange = vi.fn();
    render(
      <StudioStatusBar
        stats={{ words: 120, bullets: 5, readSeconds: 30, roles: 2, certifications: 0 }}
        pages={2.4}
        pageTarget={2}
        onShrinkToFit={onShrinkToFit}
        vector={null}
        vectorSyncing={false}
        aiRoute={{ available: false, source: 'none', provider: '' } as never}
        onConnectAi={vi.fn()}
        autosave={false}
        onAutosaveChange={vi.fn()}
        spellcheck
        onSpellcheckChange={onSpellcheckChange}
        saveState="dirty"
        readOnly={false}
      />,
    );
    const bar = screen.getByRole('contentinfo', { name: 'Résumé status' });
    expect(bar.textContent).toContain('120 words');
    expect(bar.textContent).toContain('2.4/2 pages');
    expect(bar.textContent).toContain('Unsaved changes');
    // Over the target: Shrink to fit sits right beside the page count.
    fireEvent.click(screen.getByRole('button', { name: /Shrink to fit/ }));
    expect(onShrinkToFit).toHaveBeenCalledTimes(1);
    // No toggles on the bar itself.
    expect(screen.queryByRole('switch')).toBeNull();
    openSettings();
    fireEvent.click(screen.getByRole('switch', { name: /^Spelling/ }));
    expect(onSpellcheckChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: 'Add an AI key' })).toBeTruthy();
  });
});
