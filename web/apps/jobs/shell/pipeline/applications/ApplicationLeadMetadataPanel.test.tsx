/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasUnsavedEdits } from '@jobs/hooks/useUnsavedEdits';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { ApplicationLeadMetadataPanel } from './ApplicationLeadMetadataPanel';

const V1 = '2026-12-14T09:00:00.123456Z';

function row(over: Partial<Application> = {}): Application {
  return {
    id: 'a1',
    jobId: 'j1',
    status: 'applied',
    notes: '',
    resumeId: null,
    resumeVariantId: null,
    jobTitle: 'Engineer',
    jobCompany: 'Acme',
    job: { employmentType: 'full_time', workMode: 'remote' } as Application['job'],
    appliedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: V1,
    tags: ['remote'],
    nextFollowUpAt: '2026-12-20T09:00:00.000000Z',
    ...over,
  };
}

afterEach(cleanup);

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save lead details' }));

describe('ApplicationLeadMetadataPanel', () => {
  it('sends only the fields the member changed, never defaults or job-derived values', async () => {
    const onPatch = vi.fn().mockResolvedValue(true);
    render(<ApplicationLeadMetadataPanel app={row()} canWrite onPatch={onPatch} />);

    fireEvent.change(field('Next action'), { target: { value: '  DM the hiring manager ' } });
    save();

    await waitFor(() => expect(onPatch).toHaveBeenCalledOnce());
    expect(onPatch.mock.calls[0]?.[0]).toEqual({ nextAction: 'DM the hiring manager' });
  });

  it('saves a currency with pay on a row that has none, and leaves a stored one alone', async () => {
    const onPatch = vi.fn().mockResolvedValue(true);
    const view = render(<ApplicationLeadMetadataPanel app={row()} canWrite onPatch={onPatch} />);
    fireEvent.change(field('Rate / Comp min'), { target: { value: '120000' } });
    save();
    await waitFor(() => expect(onPatch).toHaveBeenCalledOnce());
    expect(onPatch.mock.calls[0]?.[0]).toEqual({ compMin: 120_000, compCurrency: 'USD' });
    view.unmount();

    render(
      <ApplicationLeadMetadataPanel
        app={row({ compCurrency: 'EUR' })}
        canWrite
        onPatch={onPatch}
      />,
    );
    fireEvent.change(field('Rate / Comp min'), { target: { value: '90000' } });
    save();
    await waitFor(() => expect(onPatch).toHaveBeenCalledTimes(2));
    expect(onPatch.mock.calls[1]?.[0]).toEqual({ compMin: 90_000 });
  });

  it('saves nothing when nothing changed', async () => {
    const onPatch = vi.fn().mockResolvedValue(true);
    render(<ApplicationLeadMetadataPanel app={row()} canWrite onPatch={onPatch} />);

    fireEvent.change(field('Next action'), { target: { value: 'x' } });
    expect(hasUnsavedEdits()).toBe(true);
    fireEvent.change(field('Next action'), { target: { value: '' } });
    expect(hasUnsavedEdits()).toBe(false);
    save();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('keeps what the member typed when the row changes elsewhere or the save is refused, and saves it over the row it started from', async () => {
    const onPatch = vi.fn().mockResolvedValue(false);
    const view = render(<ApplicationLeadMetadataPanel app={row()} canWrite onPatch={onPatch} />);
    fireEvent.change(field('Tags (comma separated)'), { target: { value: 'remote, referral' } });

    // The Companion saves other lead details meanwhile.
    const theirs = row({
      tags: ['remote', 'staffing'],
      nextAction: 'Companion follow-up',
      updatedAt: '2026-12-14T09:05:00Z',
    });
    view.rerender(<ApplicationLeadMetadataPanel app={theirs} canWrite onPatch={onPatch} />);
    expect(field('Tags (comma separated)').value).toBe('remote, referral');
    expect(field('Next action').value).toBe('Companion follow-up');

    save();
    await waitFor(() => expect(onPatch).toHaveBeenCalledOnce());
    expect(onPatch).toHaveBeenCalledWith(
      { tags: ['remote', 'referral'] },
      expect.objectContaining({ updatedAt: V1 }),
    );

    // Refused (Cancel on the conflict prompt): the row shows theirs, the edit stays.
    view.rerender(<ApplicationLeadMetadataPanel app={{ ...theirs }} canWrite onPatch={onPatch} />);
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Save lead details' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(field('Tags (comma separated)').value).toBe('remote, referral');
  });

  it('follows the stored row again once its edit is saved', async () => {
    const onPatch = vi.fn().mockResolvedValue(true);
    const view = render(<ApplicationLeadMetadataPanel app={row()} canWrite onPatch={onPatch} />);
    fireEvent.change(field('Tags (comma separated)'), { target: { value: 'remote,referral' } });
    save();
    await waitFor(() => expect(onPatch).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Save lead details' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );

    view.rerender(
      <ApplicationLeadMetadataPanel
        app={row({ tags: ['remote', 'referral', 'staffing'], updatedAt: '2026-12-14T09:06:00Z' })}
        canWrite
        onPatch={onPatch}
      />,
    );
    expect(field('Tags (comma separated)').value).toBe('remote, referral, staffing');
  });
});
