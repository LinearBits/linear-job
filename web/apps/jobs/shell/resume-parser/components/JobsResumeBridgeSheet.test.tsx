// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDate } from '@linearbits/sdk/ui';
import { parseResume } from '../engine';
import { SAMPLE_RESUME } from '../lib/resumeUtils';
import { JobsResumeBridgeSheet } from './JobsResumeBridgeSheet';

const list = vi.fn();
const save = vi.fn();
const load = vi.fn();
const onSaved = vi.fn();
const announce = vi.hoisted(() => vi.fn());

vi.mock('@linearbits/sdk/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@linearbits/sdk/ui')>()),
  announce,
}));
vi.mock('../lib/jobsResumeBridge', () => ({
  listJobsResumeLibrary: () => list() as Promise<unknown>,
  loadJobsResumeIntoParser: (id: string) => load(id) as Promise<unknown>,
  saveParsedResumeToJobsLibrary: (input: unknown) => save(input) as Promise<unknown>,
}));

const FAILURE = 'Could not load your Linear Jobs résumés. Sign in to Linear Jobs first.';
const resume = parseResume(SAMPLE_RESUME, 'unified-v1').resume;
const saved = {
  id: 'cv-1',
  title: 'Staff engineer CV',
  originalFilename: 'maya.pdf',
  updatedAt: '2026-11-20T10:00:00Z',
};

function sheet(open: boolean, onClose: () => void) {
  return (
    <JobsResumeBridgeSheet
      open={open}
      currentResume={resume}
      currentResumeText={SAMPLE_RESUME}
      currentLabel="Sample résumé"
      onLoadIntoParser={vi.fn()}
      onSaved={onSaved}
      onClose={onClose}
    />
  );
}

function renderSheet(onClose = vi.fn()) {
  render(sheet(true, onClose));
  return onClose;
}

beforeEach(() => {
  list.mockReset();
  save.mockReset();
  load.mockReset();
  onSaved.mockReset();
  announce.mockClear();
});
afterEach(cleanup);

describe('JobsResumeBridgeSheet', () => {
  it('offers a retry when the library does not load', async () => {
    list.mockRejectedValueOnce(new Error('Sign in to Linear Jobs first.'));
    list.mockResolvedValueOnce([saved]);
    renderSheet();

    const failure = (await screen.findByText(FAILURE)).closest('[role="status"]');
    expect(failure?.textContent).toContain(FAILURE);
    await waitFor(() => expect(announce).toHaveBeenCalledWith(FAILURE, 'polite', { merge: true }));
    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);

    expect(
      await screen.findByRole('button', { name: 'Load into parser: Staff engineer CV' }),
    ).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Your saved Linear Jobs résumés' }),
    );
  });

  it('asks before overwriting a saved résumé', async () => {
    list.mockResolvedValue([saved]);
    save.mockResolvedValue({ title: 'Staff engineer CV' });
    const onClose = renderSheet();

    const destination = await screen.findByLabelText(/^Destination/);
    fireEvent.change(destination, { target: { value: 'cv-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update in Linear Jobs' }));

    const confirm = await screen.findByRole('alertdialog', {
      name: 'Overwrite this Linear Jobs résumé?',
    });
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Overwrite' }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]?.[0]).toMatchObject({ existingResumeId: 'cv-1' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("shows each saved résumé's update day in the viewer's locale", async () => {
    list.mockResolvedValue([saved, { ...saved, id: 'cv-2', title: 'Draft', updatedAt: '' }]);
    renderSheet();

    expect(
      await screen.findByText(`maya.pdf · Updated ${formatDate(saved.updatedAt)}`),
    ).toBeTruthy();
    expect(screen.getAllByText('maya.pdf')).toHaveLength(1);
  });

  it('keeps the row name while a résumé loads, so the visible label stays in it', async () => {
    list.mockResolvedValue([saved]);
    load.mockReturnValue(new Promise(() => undefined));
    renderSheet();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Load into parser: Staff engineer CV' }),
    );

    expect(screen.getByRole('button', { name: 'Loading…: Staff engineer CV' })).toBeTruthy();
    expect(load).toHaveBeenCalledWith('cv-1');
  });

  it('saves as a new résumé when the chosen overwrite target is no longer listed', async () => {
    list.mockResolvedValueOnce([saved]);
    const onClose = vi.fn();
    const { rerender } = render(sheet(true, onClose));
    await screen.findByLabelText(/^Destination/);
    rerender(sheet(false, onClose));

    let failReload: (reason: Error) => void = () => undefined;
    list.mockReturnValueOnce(
      new Promise((_, reject) => {
        failReload = reject;
      }),
    );
    save.mockResolvedValue({ title: 'MAYA CHEN' });
    rerender(sheet(true, onClose));
    fireEvent.change(screen.getByLabelText(/^Destination/), { target: { value: 'cv-1' } });
    failReload(new Error('Sign in to Linear Jobs first.'));

    expect(await screen.findByText(/Sign in to Linear Jobs first\./)).toBeTruthy();
    expect(screen.queryByLabelText(/^Destination/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save to Linear Jobs' }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(save.mock.calls[0]?.[0]).not.toHaveProperty('existingResumeId');
  });

  it('leaves focus in the résumé title when the library does not load, and says why', async () => {
    let failLoad: (reason: Error) => void = () => undefined;
    list.mockReturnValueOnce(
      new Promise((_, reject) => {
        failLoad = reject;
      }),
    );
    renderSheet();
    const title = screen.getByLabelText(/^Résumé title/);
    title.focus();
    failLoad(new Error('Sign in to Linear Jobs first.'));

    expect(await screen.findByText(FAILURE)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(title);
    expect(announce).toHaveBeenCalledWith(FAILURE, 'polite', { merge: true });
  });

  it('lands on the list heading when a retry fails again, and says why again', async () => {
    list.mockRejectedValue(new Error('Sign in to Linear Jobs first.'));
    renderSheet();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);

    await waitFor(() => expect(announce).toHaveBeenCalledTimes(2));
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Try again' })).not.toBe(retry);
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { name: 'Your saved Linear Jobs résumés' }),
    );
  });

  it('keeps focus on the résumé that is loading', async () => {
    list.mockResolvedValue([saved]);
    load.mockReturnValue(new Promise(() => undefined));
    renderSheet();
    const button = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Load into parser: Staff engineer CV',
    });
    button.focus();
    fireEvent.click(button);

    expect(screen.getByRole('button', { name: 'Loading…: Staff engineer CV' })).toBe(button);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(load).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Save to Linear Jobs' }).disabled,
    ).toBe(true);
  });

  it('keeps focus on Save while the résumé saves', async () => {
    list.mockResolvedValue([saved]);
    save.mockReturnValue(new Promise(() => undefined));
    renderSheet();
    await screen.findByLabelText(/^Destination/);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Save to Linear Jobs' });
    button.focus();
    fireEvent.click(button);

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
