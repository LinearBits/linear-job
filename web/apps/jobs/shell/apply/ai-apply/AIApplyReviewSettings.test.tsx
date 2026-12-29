/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AIApplySettings } from './aiApplyApi';
import {
  AIApplyReviewSettings,
  consentRecordText,
} from './AIApplyReviewSettings';

const base: AIApplySettings = { enabled: true, mode: 'manual', acceptRequiredConsents: false };

afterEach(() => cleanup());

it('explains mandatory review even for accounts with the old setting off', () => {
  render(<AIApplyReviewSettings settings={{ ...base, reviewBeforeSubmit: false }} />);
  expect(screen.getByText(/pauses for new or changed drafts/)).toBeTruthy();
  expect(screen.queryByRole('switch')).toBeNull();
});

describe('consent record', () => {
  it('says when, under which terms and by whom AI Apply was turned on', () => {
    render(
      <AIApplyReviewSettings
        settings={{
          ...base,
          consent: { at: '2026-12-14T10:30:00Z', version: 'ai-apply-terms-2026-12', actor: 'self' },
        }}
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
