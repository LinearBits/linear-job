/** @vitest-environment happy-dom */
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StateSummaryCard, weeklyTarget } from './StateSummaryCard';
import { stateSpec, WORK_SEARCH_STATES } from './stateRegistry';

describe('StateSummaryCard', () => {
  it('shows the state, its weekly rule and form, and opens the full rules', () => {
    const onInspectRules = vi.fn();
    render(<StateSummaryCard spec={WORK_SEARCH_STATES.IL} onInspectRules={onInspectRules} />);

    expect(screen.getByRole('heading', { name: 'Illinois work search record' })).toBeTruthy();
    expect(screen.getByText('We fill in the state’s form')).toBeTruthy();
    expect(screen.getByRole('link', { name: /ides\.illinois\.gov/ })).toBeTruthy();
    // One "Log activity" lives in the page's command row, not here as well.
    expect(screen.queryByRole('button', { name: /Log activity/ })).toBeNull();
    // Facts come from the registry: no invented certification schedule.
    expect(screen.queryByText(/Certifications open/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Illinois rules' }));
    expect(onInspectRules).toHaveBeenCalled();
  });

  it('starts a lower-case registry rule with a capital', () => {
    expect(weeklyTarget(stateSpec('CA'))).toMatch(/^No fixed statewide number/);
    expect(weeklyTarget(stateSpec('AL'))).toBe('3 activities a week');
  });
});
