/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ROLE_BLUEPRINTS } from './roleBlueprints';
import { ResumeAddDialog } from './ResumeAddDialog';

vi.mock('./ResumeIntake', () => ({
  ResumeIntake: () => <div data-testid="resume-intake-stub">Drop zone</div>,
}));

afterEach(cleanup);

describe('ResumeAddDialog', () => {
  it('surfaces Blank résumé and role blueprints alongside file intake when not at limit', () => {
    const onStartBlank = vi.fn();
    render(
      <ResumeAddDialog
        mode="upload"
        onModeChange={vi.fn()}
        onClose={vi.fn()}
        onAdded={vi.fn()}
        onStartBlank={onStartBlank}
        onOpenSettings={vi.fn()}
        ensureSignedIn={async () => 'u1'}
        useLocal={false}
        atLimit={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Blank résumé' }));
    expect(onStartBlank).toHaveBeenCalledWith();

    fireEvent.click(screen.getByRole('button', { name: /Backend \/ Systems/ }));
    expect(onStartBlank).toHaveBeenLastCalledWith(ROLE_BLUEPRINTS[0]);
  });

  it('hides starter templates when at the source-résumé limit', () => {
    render(
      <ResumeAddDialog
        mode="upload"
        onModeChange={vi.fn()}
        onClose={vi.fn()}
        onAdded={vi.fn()}
        onStartBlank={vi.fn()}
        onOpenSettings={vi.fn()}
        ensureSignedIn={async () => 'u1'}
        useLocal={false}
        atLimit
      />,
    );

    expect(screen.queryByRole('button', { name: 'Blank résumé' })).toBeNull();
  });
});
