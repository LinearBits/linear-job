/**
 * @vitest-environment happy-dom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resume, ResumeMapping } from '../data/resumesApi';
import { listSnapshots, type ResumeSnapshot } from './resumeHistory';
import { ResumeHistoryPanel } from './ResumeHistoryPanel';
import { useResumeHistory, type ResumeHistoryState } from './useResumeHistory';

const api = vi.hoisted(() => ({
  listResumeSnapshots: vi.fn(),
  createResumeSnapshot: vi.fn(),
  updateResumeSnapshotMeta: vi.fn(async () => ({ ok: true })),
  deleteResumeSnapshot: vi.fn(async () => true),
}));
vi.mock('../data/resumesApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/resumesApi')>()),
  ...api,
}));
vi.mock('./ResumeSnapshotDiffDialog', () => ({ ResumeSnapshotDiffDialog: () => null }));

const mapping: ResumeMapping = {
  contact: { name: 'Ada', email: '', phone: '', location: '', links: [] },
  summary: 'Builds things.',
  skills: [],
  experience: [],
  projects: [],
  education: [],
  certifications: [],
};

function snapshot(id: string, kind: ResumeSnapshot['kind'], label: string): ResumeSnapshot {
  return {
    id,
    kind,
    label,
    createdAt: `2026-11-1${id.length}T10:00:00.000Z`,
    title: 'Old title',
    mapping: { ...mapping, summary: `Version ${id}` },
  };
}

function historyState(snapshots: ResumeSnapshot[]): ResumeHistoryState {
  return {
    snapshots,
    syncing: false,
    isCloud: false,
    takeSnapshot: vi.fn(),
    restore: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    pendingDraft: null,
    draftIsStale: false,
    recoverDraft: vi.fn(),
    discardDraft: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});
afterEach(() => cleanup());

describe('ResumeHistoryPanel', () => {
  it('says how to start a history when there is none', () => {
    render(
      <ResumeHistoryPanel
        history={historyState([])}
        title="T"
        mapping={mapping}
        readOnly={false}
      />,
    );
    expect(screen.getByText(/No versions yet\. Save, or take a checkpoint/)).toBeTruthy();
  });

  it('counts each filter and offers the way back from an empty one', () => {
    render(
      <ResumeHistoryPanel
        history={historyState([snapshot('a', 'save', 'Saved')])}
        title="T"
        mapping={mapping}
        readOnly={false}
      />,
    );
    const pinned = screen.getByRole('button', { name: 'Pinned 0' });
    fireEvent.click(pinned);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 1' }));
    expect(screen.getByRole('button', { name: 'All 1' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('asks before deleting a version, and Cancel keeps it', () => {
    const history = historyState([snapshot('a', 'manual', 'Baseline')]);
    render(<ResumeHistoryPanel history={history} title="T" mapping={mapping} readOnly={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete snapshot Baseline' }));
    expect(screen.getByText(/Delete “Baseline”\? This can’t be undone\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(history.remove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete snapshot Baseline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(history.remove).toHaveBeenCalledWith('a');
  });

  it('trims the checkpoint name and note', () => {
    const history = historyState([]);
    render(<ResumeHistoryPanel history={history} title="T" mapping={mapping} readOnly={false} />);
    fireEvent.change(screen.getByLabelText('Snapshot name'), { target: { value: '   ' } });
    fireEvent.change(screen.getByLabelText('Snapshot note'), { target: { value: ' why ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save snapshot' }));
    expect(history.takeSnapshot).toHaveBeenCalledWith('Snapshot', 'manual', 'why');
  });
});

describe('useResumeHistory cloud snapshots', () => {
  const resume: Resume = {
    id: 'cloud-1',
    ownerProfileId: 'me',
    title: 'Mine',
    originalFilename: 'a.pdf',
    contentType: 'application/pdf',
    mapping,
    isPublic: false,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
  };

  it('deletes and pins the on-device copy along with the cloud record', async () => {
    api.listResumeSnapshots.mockResolvedValue({ ok: true, data: [] });
    api.createResumeSnapshot.mockImplementation(
      async (
        _id: string,
        body: { title: string; label: string; kind: string; mapping: ResumeMapping },
      ) => ({
        ok: true,
        data: { id: 'srv-1', createdAt: '2026-11-03T00:00:00.000Z', ...body },
      }),
    );
    const { result } = renderHook(() =>
      useResumeHistory({
        resume,
        title: resume.title,
        mapping,
        isDirty: false,
        enabled: true,
        apply: vi.fn(),
      }),
    );
    await waitFor(() => expect(result.current.snapshots.some((s) => s.id === 'srv-1')).toBe(true));
    expect(result.current.snapshots).toHaveLength(1);

    act(() => result.current.rename('srv-1', 'Keeper', undefined, 'manual'));
    expect(result.current.snapshots).toHaveLength(1);
    expect(listSnapshots(resume.id)[0]?.kind).toBe('manual');

    act(() => result.current.remove('srv-1'));
    expect(api.deleteResumeSnapshot).toHaveBeenCalledWith('cloud-1', 'srv-1');
    expect(result.current.snapshots).toHaveLength(0);
  });

  it('does not add a "Saved" snapshot on open when the newest cloud one already holds it', async () => {
    window.localStorage.clear();
    api.createResumeSnapshot.mockClear();
    let resolveList: (value: unknown) => void = () => {};
    api.listResumeSnapshots.mockReturnValue(new Promise((resolve) => (resolveList = resolve)));
    const { result } = renderHook(() =>
      useResumeHistory({
        resume,
        title: resume.title,
        mapping,
        isDirty: false,
        enabled: true,
        apply: vi.fn(),
      }),
    );
    // Nothing is sent before the cloud list says what the newest version is.
    expect(api.createResumeSnapshot).not.toHaveBeenCalled();
    await act(async () => {
      resolveList({
        ok: true,
        data: [
          {
            id: 'srv-9',
            resumeId: resume.id,
            ownerProfileId: 'me',
            title: resume.title,
            label: 'Saved',
            kind: 'save',
            note: '',
            mapping,
            createdAt: '2026-11-02T00:00:00.000Z',
          },
        ],
      });
    });
    await waitFor(() => expect(result.current.syncing).toBe(false));
    expect(api.createResumeSnapshot).not.toHaveBeenCalled();
  });

  it('saves the stored version once the cloud list shows it is new', async () => {
    window.localStorage.clear();
    api.createResumeSnapshot.mockClear();
    api.listResumeSnapshots.mockResolvedValue({ ok: true, data: [] });
    renderHook(() =>
      useResumeHistory({
        resume,
        title: resume.title,
        mapping,
        isDirty: false,
        enabled: true,
        apply: vi.fn(),
      }),
    );
    await waitFor(() => expect(api.createResumeSnapshot).toHaveBeenCalledTimes(1));
    expect(api.createResumeSnapshot.mock.calls[0]?.[1]).toMatchObject({ kind: 'save' });
  });
});
