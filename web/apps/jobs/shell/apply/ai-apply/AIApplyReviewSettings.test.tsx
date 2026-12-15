/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AIApplySettings } from './aiApplyApi';
import {
  AIApplyReviewSettings,
  consentRecordText,
  reviewBeforeSubmitOn,
} from './AIApplyReviewSettings';

const base: AIApplySettings = { enabled: true, mode: 'manual', acceptRequiredConsents: false };

afterEach(() => cleanup());

describe('review before Submit setting', () => {
  it('reads a missing value as on, the default', () => {
    expect(reviewBeforeSubmitOn({})).toBe(true);
    expect(reviewBeforeSubmitOn({ reviewBeforeSubmit: true })).toBe(true);
    expect(reviewBeforeSubmitOn({ reviewBeforeSubmit: false })).toBe(false);
  });

  it('turns review off and on through the settings save', () => {
    const onSettings = vi.fn();
    const { rerender } = render(
      <AIApplyReviewSettings settings={base} disabled={false} onSettings={onSettings} />,
    );
    const toggle = screen.getByRole('switch', { name: 'Review answers before Submit' });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/On \(recommended, and the default\)/)).toBeTruthy();

    fireEvent.click(toggle);
    expect(onSettings).toHaveBeenLastCalledWith({ reviewBeforeSubmit: false });

    rerender(
      <AIApplyReviewSettings
        settings={{ ...base, reviewBeforeSubmit: false }}
        disabled={false}
        onSettings={onSettings}
      />,
    );
    expect(screen.getByText(/submitted without asking you first/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Review answers before Submit' }));
    expect(onSettings).toHaveBeenLastCalledWith({ reviewBeforeSubmit: true });
  });
});

describe('consent record', () => {
  it('says when, under which terms and by whom AI Apply was turned on', () => {
    render(
      <AIApplyReviewSettings
        settings={{
          ...base,
          consent: { at: '2026-12-14T10:30:00Z', version: 'ai-apply-terms-2026-12', actor: 'self' },
        }}
        disabled={false}
        onSettings={vi.fn()}
      />,
    );
    const record = screen.getByText(/^Turned on .* by you, /);
    expect(record.textContent).toMatch(/under terms ai-apply-terms-2026-12\.$/);
    expect(screen.getByText('Your consent record')).toBeTruthy();
  });

  it('names an admin who turned it on for the member', () => {
    expect(
      consentRecordText({
        enabled: true,
        consent: { at: '2026-12-14T10:30:00Z', version: 'ai-apply-terms-2026-12', actor: 'admin' },
      }),
    ).toMatch(/^Turned on .* by an admin on your behalf, under terms ai-apply-terms-2026-12\.$/);
  });

  it('explains a missing record', () => {
    expect(consentRecordText({ enabled: false, consent: null })).toBe(
      'Recorded when you turn AI Apply on.',
    );
    expect(consentRecordText({ enabled: true })).toBe(
      'Not recorded yet. Saving any AI Apply setting records it.',
    );
  });
});
