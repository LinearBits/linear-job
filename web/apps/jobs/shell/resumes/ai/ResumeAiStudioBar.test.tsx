/**
 * @vitest-environment happy-dom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResumeAiStudioBar } from './ResumeAiStudioBar';
import * as api from '../data/resumesApi';

const BYOK: api.ResumeAiRoute = {
  available: true,
  source: 'byok',
  provider: 'anthropic',
  model: 'claude-sonnet-4-6',
  staff: false,
};

describe('ResumeAiStudioBar', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('polishes and hands the diff back', async () => {
    const onDiffReady = vi.fn();
    vi.spyOn(api, 'polishResume').mockResolvedValue({
      ok: true,
      data: {
        resumeId: 'r1',
        original: { summary: 'Old' } as never,
        mapping: { summary: 'Polished' } as never,
        changes: [],
        hasPlaceholders: false,
      },
    });

    render(
      <ResumeAiStudioBar
        resumeId="r1"
        readOnly={false}
        route={BYOK}
        onDiffReady={onDiffReady}
        onAiNotConfigured={vi.fn()}
        onError={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Polish with AI/i }));

    await waitFor(() => {
      expect(api.polishResume).toHaveBeenCalledWith('r1', '');
      expect(onDiffReady).toHaveBeenCalledTimes(1);
    });
  });

  it('aims every call at the target job', async () => {
    vi.spyOn(api, 'polishResume').mockResolvedValue({ ok: false, error: 'boom' });
    const onError = vi.fn();
    render(
      <ResumeAiStudioBar
        resumeId="r1"
        readOnly={false}
        route={BYOK}
        targetRole="Staff Engineer"
        jobDescription="Kafka and Go"
        onDiffReady={vi.fn()}
        onAiNotConfigured={vi.fn()}
        onError={onError}
      />,
    );
    expect(screen.getByText(/Aimed at/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Polish with AI/i }));
    await waitFor(() =>
      expect(api.polishResume).toHaveBeenCalledWith(
        'r1',
        expect.objectContaining({ targetRole: 'Staff Engineer', jobDescription: 'Kafka and Go' }),
      ),
    );
    expect(onError).toHaveBeenCalledWith('boom');
  });

  it('routes a missing-key error to onAiNotConfigured', async () => {
    const onAiNotConfigured = vi.fn();
    const onError = vi.fn();
    vi.spyOn(api, 'polishResume').mockResolvedValue({
      ok: false,
      error: 'AI is not configured. Add your own AI provider key in Settings → AI.',
    });

    render(
      <ResumeAiStudioBar
        resumeId="r1"
        readOnly={false}
        route={BYOK}
        onDiffReady={vi.fn()}
        onAiNotConfigured={onAiNotConfigured}
        onError={onError}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Polish with AI/i }));

    await waitFor(() => {
      expect(onAiNotConfigured).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });
  });

  it('without a key it is one "add your key" action', () => {
    const onAiNotConfigured = vi.fn();
    render(
      <ResumeAiStudioBar
        resumeId="r1"
        readOnly={false}
        route={{ ...BYOK, available: false, source: 'none', provider: '', model: '' }}
        onDiffReady={vi.fn()}
        onAiNotConfigured={onAiNotConfigured}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Add AI key/i }));
    expect(onAiNotConfigured).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('radio', { name: /Polish/ })).toBeNull();
  });

  it('redesigns with the advanced scope', async () => {
    const onDiffReady = vi.fn();
    vi.spyOn(api, 'redesignResume').mockResolvedValue({
      ok: true,
      data: {
        resumeId: 'r1',
        original: { summary: 'Old' } as never,
        mapping: { summary: 'Redesigned' } as never,
        changes: [],
        hasPlaceholders: false,
        design: { templateId: 'faang', skillLayout: 'chips', rationale: 'Dense.' },
      },
    });

    render(
      <ResumeAiStudioBar
        resumeId="r1"
        readOnly={false}
        route={BYOK}
        onDiffReady={onDiffReady}
        onAiNotConfigured={vi.fn()}
        onError={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('radio', { name: /Redesign/i }));
    fireEvent.click(screen.getByRole('button', { name: /Advanced/i }));
    fireEvent.change(screen.getByLabelText('Vector scope'), { target: { value: 'section' } });
    fireEvent.click(screen.getByRole('button', { name: /Redesign content & layout/i }));

    await waitFor(() => {
      expect(api.redesignResume).toHaveBeenCalledWith(
        'r1',
        expect.objectContaining({ goal: 'faang', scope: 'section', section: 'experience' }),
      );
      expect(onDiffReady).toHaveBeenCalledTimes(1);
    });
  });

  it('sends an instruction on Enter, but not on the Enter that ends an IME composition', async () => {
    const edit = vi.spyOn(api, 'editResume').mockResolvedValue({ ok: false, error: 'boom' });
    render(
      <ResumeAiStudioBar
        resumeId="r1"
        readOnly={false}
        route={BYOK}
        onDiffReady={vi.fn()}
        onAiNotConfigured={vi.fn()}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Ask' }));
    const instruction = screen.getByLabelText('Instruction');
    fireEvent.change(instruction, { target: { value: '経歴を短く' } });

    fireEvent.keyDown(instruction, { key: 'Enter', isComposing: true });
    expect(edit).not.toHaveBeenCalled();

    fireEvent.keyDown(instruction, { key: 'Enter' });
    await waitFor(() => expect(edit).toHaveBeenCalledWith('r1', '経歴を短く'));
  });
});
