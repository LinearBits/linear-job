/**
 * @vitest-environment happy-dom
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listRoles: vi.fn(),
  createRole: vi.fn(),
  updateRole: vi.fn(),
  deleteRole: vi.fn(),
  ROLE_COPY_PARTS: [
    { id: 'places', label: 'Places and work modes' },
    { id: 'pay', label: 'Minimum salary' },
  ],
}));
vi.mock('./rolesApi', () => api);
vi.mock('@jobs/shell/resumes/data/resumesApi', () => ({
  listResumesResult: vi.fn(async () => ({ ok: true, data: [{ id: 'r1', title: 'Main résumé' }] })),
}));

import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import { getActiveRole, setActiveRole, withRoleQuery } from './activeRole';
import { RoleSwitcher } from './RoleSwitcher';
import { RolesDialog } from './RolesDialog';

const targeting = {
  titles: [],
  locations: [],
  remotePref: 'any',
  matchFloor: 60,
  experienceLevels: [],
  jobTypes: [],
  industries: [],
  locationPrefs: [],
  radiusKm: null,
  minSalary: null,
  salaryCurrency: 'USD',
};
const MAIN = {
  id: 'm1',
  name: 'Main search',
  isDefault: true,
  paused: false,
  position: 0,
  targeting: { ...targeting, titles: ['Backend Engineer'] },
  applicationCount: 4,
  createdAt: '',
};
const DATA = {
  id: 'd1',
  name: 'Data engineer',
  isDefault: false,
  paused: false,
  position: 1,
  targeting: { ...targeting, titles: ['Data Engineer'] },
  applicationCount: 1,
  createdAt: '',
};

describe('role searches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setActiveRole(null);
    api.listRoles.mockResolvedValue({ roles: [MAIN, DATA], limit: 5 });
  });
  afterEach(() => cleanup());

  it('scopes API paths to the active role', () => {
    expect(withRoleQuery('/api/jobs/apply-preferences')).toBe('/api/jobs/apply-preferences');
    setActiveRole({ id: 'd1', name: 'Data engineer' });
    expect(withRoleQuery('/api/jobs/review?limit=5')).toBe('/api/jobs/review?limit=5&roleId=d1');
    setActiveRole(null);
    expect(getActiveRole()).toBeNull();
  });

  it('switches roles from the sidebar without loading anything until opened', async () => {
    render(<RoleSwitcher />);
    expect(api.listRoles).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Role search: Main search' }));
    const list = await screen.findByRole('listbox', { name: 'Role searches' });
    fireEvent.click(within(list).getByRole('button', { name: /Data engineer/ }));
    expect(getActiveRole()).toEqual({ id: 'd1', name: 'Data engineer' });
    expect(screen.getByRole('button', { name: 'Role search: Data engineer' })).toBeTruthy();
  });

  it('forgets a role that was removed elsewhere', async () => {
    setActiveRole({ id: 'gone', name: 'Old role' });
    render(<RoleSwitcher />);
    fireEvent.click(screen.getByRole('button', { name: 'Role search: Old role' }));
    await screen.findByRole('listbox', { name: 'Role searches' });
    await waitFor(() => expect(getActiveRole()).toBeNull());
  });

  it('adds a role that copies parts of another, then makes it active', async () => {
    api.createRole.mockResolvedValue({ ...DATA, id: 'p1', name: 'Platform' });
    render(<RolesDialog onClose={vi.fn()} startAdding />);
    await screen.findByText('Backend Engineer · 4 tracked');
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: 'Platform' } });
    fireEvent.change(screen.getByLabelText('Target titles (comma separated)'), {
      target: { value: 'Platform Engineer, SRE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Minimum salary' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add role' }));
    await waitFor(() =>
      expect(api.createRole).toHaveBeenCalledWith({
        name: 'Platform',
        titles: ['Platform Engineer', 'SRE'],
        copyFrom: 'm1',
        copy: ['places', 'types'],
      }),
    );
    expect(getActiveRole()).toEqual({ id: 'p1', name: 'Platform' });
  });

  it.each([
    ['a preset', () => fireEvent.click(screen.getByRole('button', { name: 'Full-Time Core' }))],
    [
      'a résumé',
      () => fireEvent.change(screen.getByLabelText('Résumé'), { target: { value: 'r1' } }),
    ],
    [
      'where it copies from',
      () => fireEvent.change(screen.getByLabelText('Copy from'), { target: { value: 'd1' } }),
    ],
  ])('counts %s as unsaved until Cancel clears the form', async (_name, change) => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    render(<RolesDialog onClose={vi.fn()} startAdding />);
    await screen.findByText('Backend Engineer · 4 tracked');
    await screen.findAllByRole('option', { name: 'Main résumé' });
    expect(hasUnsavedEdits()).toBe(false);
    change();
    expect(hasUnsavedEdits()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add a role search' }));
    expect(hasUnsavedEdits()).toBe(false);
    vi.unstubAllGlobals();
  });

  it('counts job types from a preset whose other values were cleared', async () => {
    render(<RolesDialog onClose={vi.fn()} startAdding />);
    fireEvent.click(screen.getByRole('button', { name: 'Full-Time Core' }));
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: '' } });
    expect(hasUnsavedEdits()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(hasUnsavedEdits()).toBe(false);
  });

  it('stays open while a role is being added', async () => {
    let finish: (role: unknown) => void = () => {};
    api.createRole.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const onClose = vi.fn();
    render(<RolesDialog onClose={onClose} startAdding />);
    await screen.findByText('Backend Engineer · 4 tracked');
    fireEvent.change(screen.getByLabelText('Role name'), { target: { value: 'Platform' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add role' }));
    await act(async () => void fireEvent.keyDown(document, { key: 'Escape' }));
    expect(confirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    vi.unstubAllGlobals();

    await act(async () => finish({ ...DATA, id: 'p1', name: 'Platform' }));
    await act(async () => void fireEvent.keyDown(document, { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pauses and removes a role, but never the main search', async () => {
    api.updateRole.mockResolvedValue(DATA);
    api.deleteRole.mockResolvedValue(undefined);
    setActiveRole({ id: 'd1', name: 'Data engineer' });
    render(<RolesDialog onClose={vi.fn()} />);
    await screen.findByText('Backend Engineer · 4 tracked');
    expect(screen.queryByRole('button', { name: 'Remove Main search' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pause Data engineer' }));
    await waitFor(() => expect(api.updateRole).toHaveBeenCalledWith('d1', { paused: true }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Remove Data engineer' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove Data engineer' }));
    // The first click only asks; Keep backs out without removing anything.
    const ask = screen.getByRole('group', { name: 'Remove Data engineer?' });
    expect(document.activeElement).toBe(within(ask).getByRole('button', { name: 'Keep' }));
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep' }));
    expect(api.deleteRole).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Remove Data engineer' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove Data engineer' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Remove Data engineer?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    await waitFor(() => expect(api.deleteRole).toHaveBeenCalledWith('d1'));
    expect(getActiveRole()).toBeNull();
  });

  it('renames on Enter and reverts on Escape', async () => {
    api.updateRole.mockResolvedValue({ ...DATA, name: 'Data platform' });
    render(<RolesDialog onClose={vi.fn()} />);
    const name = (await screen.findByRole('textbox', {
      name: 'Name of Data engineer',
    })) as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Oops' } });
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(name.value).toBe('Data engineer');
    name.focus();
    fireEvent.change(name, { target: { value: 'Data platform' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() =>
      expect(api.updateRole).toHaveBeenCalledWith('d1', { name: 'Data platform' }),
    );
  });

  it('puts the standing name back when a rename is refused or cleared', async () => {
    api.updateRole.mockRejectedValue(new Error('You already have a role search with that name.'));
    render(<RolesDialog onClose={vi.fn()} />);
    const name = (await screen.findByRole('textbox', {
      name: 'Name of Data engineer',
    })) as HTMLInputElement;
    name.focus();
    fireEvent.change(name, { target: { value: 'Main search' } });
    fireEvent.blur(name);
    expect(await screen.findByText('You already have a role search with that name.')).toBeTruthy();
    await waitFor(() => expect(name.value).toBe('Data engineer'));

    fireEvent.change(name, { target: { value: '   ' } });
    fireEvent.blur(name);
    expect(name.value).toBe('Data engineer');
    expect(api.updateRole).toHaveBeenCalledTimes(1);
  });

  it('says what the count beside each role means', async () => {
    render(<RoleSwitcher />);
    fireEvent.click(screen.getByRole('button', { name: 'Role search: Main search' }));
    const list = await screen.findByRole('listbox', { name: 'Role searches' });
    expect(within(list).getByRole('button', { name: /Main search\s*4 tracked/ })).toBeTruthy();
  });
});

it('keeps this tab in its role when another tab switches', () => {
  setActiveRole({ id: 'd1', name: 'Data engineer' });
  const other = JSON.stringify({ id: 'm9', name: 'Other tab' });
  window.localStorage.setItem('jobs.activeRole', other);
  window.dispatchEvent(new StorageEvent('storage', { key: 'jobs.activeRole', newValue: other }));
  expect(getActiveRole()?.id).toBe('d1');
  setActiveRole(null);
});
