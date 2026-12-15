/**
 * @vitest-environment happy-dom
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ReviewCard } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { ReviewDeckGameCard } from './ReviewDeckGameCard';

function card(skipReason?: string): ReviewCard & { skipReason?: string } {
  return {
    job: {
      id: 'j1',
      companyId: 'c1',
      companyName: 'Acme',
      companySlug: 'acme',
      source: 'greenhouse',
      title: 'Backend Engineer',
      location: 'Remote - Canada',
      country: 'Canada',
      remote: true,
      applyUrl: 'https://example.com/apply',
      status: 'active',
      ghostScore: 0,
    },
    match: { score: 82, matchedSkills: ['go'], missingSkills: [] },
    ...(skipReason ? { skipReason } : {}),
  } as unknown as ReviewCard & { skipReason?: string };
}

function renderCard(value: ReturnType<typeof card>) {
  return render(
    <ReviewDeckGameCard
      card={value}
      cardRef={{ current: null }}
      handlers={{} as never}
      fly={null}
      approveStamp="Approve"
      onOpen={() => {}}
    />,
  );
}

describe('ReviewDeckGameCard skip reason', () => {
  it('shows no skip note on a card AI Apply may take', () => {
    renderCard(card());
    expect(screen.queryByTestId('deck-skip-reason')).toBeNull();
  });

  it.each([
    ['not-authorized-country', 'based in Canada you have not listed'],
    ['no-sponsorship', 'does not sponsor visas'],
    ['clearance-required', 'security clearance you said you do not hold'],
    ['citizenship-required', 'open only to citizens or permanent residents'],
    ['something-new', 'work eligibility rules it out'],
  ])('explains %s', (reason, text) => {
    renderCard(card(reason));
    const note = screen.getByTestId('deck-skip-reason');
    expect(note.getAttribute('data-reason')).toBe(reason);
    expect(note.textContent).toContain('AI Apply will skip this one.');
    expect(note.textContent).toContain(text);
    expect(note.textContent).toContain('Approving saves it to your tracker.');
  });
});
