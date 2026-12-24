/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentAppRuntime } from '@/lib/runtime/currentAppRuntime';
import { ApplyPreferencesPanel } from './ApplyPreferencesPanel';
import { getApplyPreferences, saveApplyPreferences } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import type { ApplyPreferences } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { getActiveRole, requestActiveRole, setActiveRole } from '@jobs/shell/roles/activeRole';
import { RoleSwitcher } from '@jobs/shell/roles/RoleSwitcher';
import { RolesDialog } from '@jobs/shell/roles/RolesDialog';

vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => ({
  getApplyPreferences: vi.fn(),
  saveApplyPreferences: vi.fn(),
}));

const rolesApi = vi.hoisted(() => ({
  listRoles: vi.fn(),
  createRole: vi.fn(),
  updateRole: vi.fn(),
  deleteRole: vi.fn(),
  ROLE_COPY_PARTS: [],
}));
vi.mock('@jobs/shell/roles/rolesApi', () => rolesApi);
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn(async () => ({ ok: true, data: [] })),
}));

vi.mock('@jobs/hooks/useSignedIn', () => ({
  useSignedIn: () => true,
}));

const PREFS: ApplyPreferences = {
  titles: [],
  locations: [],
  remotePref: 'any',
  matchFloor: 60,
  dailyCap: 12,
  sources: [],
  excludedCompanies: [],
  autopilotEnabled: false,
  experienceLevels: [],
  jobTypes: [],
  industries: [],
  locationPrefs: [],
  radiusKm: null,
  minSalary: null,
  salaryCurrency: 'USD',
};

const dailyCapInput = () => document.getElementById('apply-prefs-dailycap') as HTMLInputElement;

describe('ApplyPreferencesPanel', () => {
  beforeEach(() => {
    vi.mocked(getApplyPreferences).mockResolvedValue(PREFS);
    vi.mocked(saveApplyPreferences).mockImplementation(async (p) => p as ApplyPreferences);
  });

  it('falls back to the default cap when the daily review cap is left cleared', async () => {
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());

    fireEvent.change(dailyCapInput(), { target: { value: '' } });
    // Still editing: snapping to the fallback here would put a digit back under
    // the caret and the next keystroke would append to it instead of replacing it.
    expect(dailyCapInput().value).toBe('');

    fireEvent.blur(dailyCapInput());

    // Number('') is 0, so an unguarded clamp would silently persist a cap of zero
    // and starve the review queue.
    expect(dailyCapInput().value).toBe('5');
  });

  it('keeps a retyped daily review cap intact after clearing the field', async () => {
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());

    fireEvent.change(dailyCapInput(), { target: { value: '' } });
    fireEvent.change(dailyCapInput(), { target: { value: '8' } });
    fireEvent.blur(dailyCapInput());

    expect(dailyCapInput().value).toBe('8');
  });

  it('keeps Save off until saved preferences change', async () => {
    const save = () => screen.getByRole<HTMLButtonElement>('button', { name: /Save preferences/ });
    vi.mocked(getApplyPreferences).mockResolvedValue({
      ...PREFS,
      updatedAt: '2026-12-01T00:00:00Z',
    });
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());
    expect(save().disabled).toBe(true);
    fireEvent.change(dailyCapInput(), { target: { value: '9' } });
    expect(save().disabled).toBe(false);
  });

  it('lets preferences that were never saved be saved as they are', async () => {
    vi.mocked(getApplyPreferences).mockResolvedValue({
      ...PREFS,
      updatedAt: '0001-01-01T00:00:00Z',
    });
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: /Save preferences/ }).disabled,
    ).toBe(false);
  });

  it('drops the Saved marker once preferences are edited again', async () => {
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /Save preferences/ }));
    expect(await screen.findByText('Saved')).toBeTruthy();

    fireEvent.change(dailyCapInput(), { target: { value: '9' } });

    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull());
  });

  it('saves places, levels, job types and a pay floor', async () => {
    vi.mocked(getApplyPreferences).mockResolvedValue({
      ...PREFS,
      locations: ['Denver'],
      locationPrefs: [{ name: 'Denver', modes: [] }],
    });
    render(<ApplyPreferencesPanel />);
    expect(await screen.findByRole('group', { name: 'Work modes in Denver' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Senior' }));
    fireEvent.click(screen.getByRole('button', { name: 'Contract' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Work modes in Denver' })).getByRole('button', {
        name: 'Remote',
      }),
    );
    fireEvent.change(screen.getByLabelText('Minimum yearly salary'), {
      target: { value: '140000' },
    });
    fireEvent.change(screen.getByLabelText('Industries (comma separated)'), {
      target: { value: 'Fintech, Health' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save preferences/ }));

    await waitFor(() => expect(saveApplyPreferences).toHaveBeenCalled());
    const sent = vi.mocked(saveApplyPreferences).mock.calls.at(-1)![0];
    expect(sent).toMatchObject({
      experienceLevels: ['senior'],
      jobTypes: ['contract'],
      industries: ['Fintech', 'Health'],
      locationPrefs: [{ name: 'Denver', modes: ['remote'] }],
      locations: ['Denver'],
      minSalary: 140000,
      salaryCurrency: 'USD',
    });
  });

  it('offers no daily-matches switch: nothing fills a deck any more', async () => {
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());
    expect(screen.queryByRole('checkbox', { name: 'Daily matches' })).toBeNull();
  });
});

describe('ApplyPreferencesPanel role switch with unsaved edits', () => {
  const DATA_ROLE = { id: 'd1', name: 'Data engineer' };

  beforeEach(() => {
    setActiveRole(null);
    vi.mocked(getApplyPreferences).mockReset().mockResolvedValue(PREFS);
    vi.mocked(saveApplyPreferences)
      .mockReset()
      .mockImplementation(async (p) => p as ApplyPreferences);
  });
  afterEach(() => {
    cleanup();
    setActiveRole(null);
  });

  async function editCap(value: string) {
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());
    fireEvent.change(dailyCapInput(), { target: { value } });
    fireEvent.blur(dailyCapInput());
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  }

  const prompt = () =>
    screen.getByRole('alertdialog', {
      name: /^Save your changes to Main search before switching to Data engineer ?\?$/,
    });

  it('switches at once when nothing is unsaved', async () => {
    render(<ApplyPreferencesPanel />);
    await waitFor(() => expect(dailyCapInput()).toBeTruthy());
    let switched = false;
    act(() => {
      switched = requestActiveRole(DATA_ROLE);
    });
    expect(switched).toBe(true);
    expect(getActiveRole()).toEqual(DATA_ROLE);
    await waitFor(() => expect(getApplyPreferences).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks before the role menu switches away from unsaved edits, and Cancel keeps them', async () => {
    rolesApi.listRoles.mockResolvedValue({
      roles: [
        { id: 'm1', name: 'Main search', isDefault: true, paused: false, applicationCount: 0 },
        { ...DATA_ROLE, isDefault: false, paused: false, applicationCount: 0 },
      ],
      limit: 5,
    });
    await editCap('9');
    render(<RoleSwitcher />);
    fireEvent.click(screen.getByRole('button', { name: 'Role search: Main search' }));
    const list = await screen.findByRole('listbox', { name: 'Role searches' });
    fireEvent.click(within(list).getByRole('button', { name: /Data engineer/ }));

    expect(prompt()).toBeTruthy();
    // Held: the form was not reloaded under the other role.
    expect(getActiveRole()).toBeNull();
    expect(getApplyPreferences).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save and switch' })),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(getActiveRole()).toBeNull();
    expect(dailyCapInput().value).toBe('9');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('Escape cancels, and a rename of the active role never asks', async () => {
    setActiveRole(DATA_ROLE);
    await editCap('9');
    act(() => {
      requestActiveRole({ ...DATA_ROLE, name: 'Data platform' });
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act(() => {
      requestActiveRole(null);
    });
    const held = screen.getByRole('alertdialog', {
      name: /^Save your changes to Data platform before switching to Main search ?\?$/,
    });
    fireEvent.keyDown(held, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(getActiveRole()).toEqual({ ...DATA_ROLE, name: 'Data platform' });
  });

  it('Discard and switch drops the edits and loads the other role', async () => {
    await editCap('9');
    let switched = true;
    act(() => {
      switched = requestActiveRole(DATA_ROLE);
    });
    expect(switched).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Discard and switch' }));
    expect(getActiveRole()).toEqual(DATA_ROLE);
    await waitFor(() => expect(getApplyPreferences).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(dailyCapInput().value).toBe('12'));
    expect(saveApplyPreferences).not.toHaveBeenCalled();
  });

  it('Save and switch saves under the current role first, then switches', async () => {
    const savedUnder: (string | null)[] = [];
    vi.mocked(saveApplyPreferences).mockImplementation(async (p) => {
      savedUnder.push(getActiveRole()?.id ?? null);
      return p as ApplyPreferences;
    });
    await editCap('9');
    act(() => {
      requestActiveRole(DATA_ROLE);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and switch' }));
    await waitFor(() => expect(getActiveRole()).toEqual(DATA_ROLE));
    expect(savedUnder).toEqual([null]);
    expect(vi.mocked(saveApplyPreferences).mock.calls[0]![0]).toMatchObject({ dailyCap: 9 });
    await waitFor(() => expect(getApplyPreferences).toHaveBeenCalledTimes(2));
  });

  it('closes the roles dialog after adding a role so the question about edits shows', async () => {
    rolesApi.listRoles.mockResolvedValue({
      roles: [
        {
          id: 'm1',
          name: 'Main search',
          isDefault: true,
          paused: false,
          position: 0,
          targeting: { ...PREFS, titles: ['Backend Engineer'] },
          applicationCount: 0,
          createdAt: '',
        },
      ],
      limit: 5,
    });
    rolesApi.createRole.mockResolvedValue({ ...DATA_ROLE, isDefault: false });
    await editCap('9');
    const onClose = vi.fn();
    render(<RolesDialog onClose={onClose} startAdding />);
    // The default role named "Main search" no longer repeats it in its subtitle.
    await screen.findByText(/^Backend Engineer · 0 tracked/);
    fireEvent.change(screen.getByLabelText('Role name'), {
      target: { value: 'Data engineer' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add role' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getActiveRole()).toBeNull();
    expect(prompt()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save and switch' }));
    await waitFor(() => expect(getActiveRole()).toEqual(DATA_ROLE));
    expect(saveApplyPreferences).toHaveBeenCalledTimes(1);
  });

  it('stays on the role with the edits when the save fails', async () => {
    vi.mocked(saveApplyPreferences).mockRejectedValue(new Error('Could not save. Try again.'));
    await editCap('9');
    act(() => {
      requestActiveRole(DATA_ROLE);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save and switch' }));
    expect(await screen.findByText('Could not save. Try again.')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(getActiveRole()).toBeNull();
    expect(dailyCapInput().value).toBe('9');
  });
});

it('keeps unsaved edits when the session is refreshed', async () => {
  vi.mocked(getApplyPreferences).mockResolvedValue(PREFS);
  render(<ApplyPreferencesPanel />);
  await waitFor(() => expect(dailyCapInput()).toBeTruthy());
  fireEvent.change(dailyCapInput(), { target: { value: '7' } });
  fireEvent.blur(dailyCapInput());

  await act(async () => currentAppRuntime().refreshAccountState());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(dailyCapInput().value).toBe('7');
  cleanup();
});
