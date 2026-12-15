/** Why a role was muted. Besides hiding it, each softly ranks similar roles lower. */
export type DismissReasonCode = 'not_interested' | 'seniority' | 'location' | 'pay' | 'role';

export const DISMISS_REASONS: { code: DismissReasonCode; label: string; hint: string }[] = [
  { code: 'not_interested', label: 'Mute role', hint: 'Skip it in future searches' },
  { code: 'seniority', label: 'Wrong level', hint: 'Rank roles at this level lower' },
  { code: 'location', label: 'Wrong location', hint: 'Rank roles in this place lower' },
  { code: 'pay', label: 'Pay too low', hint: 'Rank roles paying this or less lower' },
  { code: 'role', label: 'Not my kind of role', hint: 'Rank this role type lower' },
];
