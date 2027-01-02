import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAppRuntime } from '@/lib/runtime/RuntimeContext';
import { isLocalId } from '@jobs/lib/persistence/localId';
import { useOnPageHidden } from '@/lib/utils/onPageHidden';
import {
  createResumeSnapshot,
  deleteResumeSnapshot,
  listResumeSnapshots,
  updateResumeSnapshotMeta,
  type Resume,
  type ResumeMapping,
  type ResumeSnapshotRecord,
} from '../data/resumesApi';
import {
  addSnapshot,
  clearDraft,
  deleteSnapshot,
  listSnapshots,
  mergeSnapshots,
  readDraft,
  renameSnapshot,
  stableMappingJson,
  writeDraft,
  type ResumeDraft,
  type ResumeSnapshot,
  type ResumeSnapshotKind,
} from './resumeHistory';

const DRAFT_WRITE_MS = 700;

/**
 * Every cloud snapshot has an on-device copy (the same content and kind); the
 * merged list hides it only while the cloud one matches, so deleting or pinning
 * the cloud record has to reach the copy too, or it resurfaces.
 */
function localTwinIds(resumeId: string, target: ResumeSnapshot): string[] {
  const json = stableMappingJson(target.mapping);
  return listSnapshots(resumeId)
    .filter(
      (s) =>
        s.kind === target.kind && s.title === target.title && stableMappingJson(s.mapping) === json,
    )
    .map((s) => s.id);
}

function recordToSnapshot(record: ResumeSnapshotRecord): ResumeSnapshot {
  return {
    id: record.id,
    label: record.label || 'Snapshot',
    kind: record.kind,
    note: record.note || undefined,
    source: 'cloud',
    createdAt: record.createdAt,
    title: record.title,
    mapping: record.mapping,
  };
}

/**
 * Wires the editor to cloud + on-device version history:
 * - Signed-in cloud résumés sync snapshots with `/api/resumes/:id/history`
 *   and keep localStorage drafts for crash-safe recovery.
 * - Guest résumés (or offline sessions) use on-device localStorage cleanly.
 */
export function useResumeHistory({
  resume,
  title,
  mapping,
  isPublic = resume.isPublic,
  isDirty,
  enabled,
  apply,
  onError,
}: {
  resume: Resume;
  title: string;
  mapping: ResumeMapping;
  isPublic?: boolean | undefined;
  isDirty: boolean;
  enabled: boolean;
  /** Puts a stored version into the editor (unsaved until the user saves). */
  apply: (next: { title: string; mapping: ResumeMapping; isPublic?: boolean | undefined }) => void;
  /** Says a change to the stored history did not go through. */
  onError?: ((message: string) => void) | undefined;
}) {
  const runtime = useAppRuntime();
  const resumeId = resume.id;
  const isCloud = enabled && !isLocalId(resumeId);
  const [cloudSnapshots, setCloudSnapshots] = useState<ResumeSnapshot[]>([]);
  const [localSnapshots, setLocalSnapshots] = useState<ResumeSnapshot[]>(() =>
    enabled ? listSnapshots(resumeId) : [],
  );

  const [pendingDraft, setPendingDraft] = useState<ResumeDraft | null>(() => {
    if (!enabled) return null;
    const draft = readDraft(resumeId);
    if (!draft) return null;
    const differs =
      draft.title !== resume.title ||
      stableMappingJson(draft.mapping) !== stableMappingJson(resume.mapping) ||
      (typeof draft.isPublic === 'boolean' && draft.isPublic !== resume.isPublic);
    if (!differs) {
      clearDraft(resumeId);
      return null;
    }
    return draft;
  });
  const pendingRef = useRef(pendingDraft);
  pendingRef.current = pendingDraft;
  const latestRef = useRef({ title, mapping, isPublic });
  latestRef.current = { title, mapping, isPublic };
  const cloudRef = useRef(cloudSnapshots);
  const updateCloudSnapshots = useCallback((next: ResumeSnapshot[]) => {
    cloudRef.current = next;
    setCloudSnapshots(next);
  }, []);
  // The stored version's "Saved" snapshot waits for the cloud list: taken
  // before it arrives, it can't be checked against the newest cloud snapshot,
  // and every open of the studio would add another identical one.
  const cloudLoadedRef = useRef(false);
  const pendingSaveRef = useRef<{ title: string; mapping: ResumeMapping } | null>(null);
  const persistRef = useRef<
    (input: { kind: ResumeSnapshotKind; title: string; mapping: ResumeMapping }) => void
  >(() => {});

  const cloudQuery = useQuery(
    {
      queryKey: ['resumes', 'history', resumeId],
      queryFn: () => listResumeSnapshots(resumeId),
      enabled: isCloud,
      staleTime: 0,
      gcTime: 0,
    },
    runtime.queryClient,
  );
  const syncing = isCloud && cloudQuery.isFetching;

  useEffect(() => {
    if (!isCloud) {
      cloudLoadedRef.current = false;
      updateCloudSnapshots([]);
      return;
    }
    if (!cloudQuery.isSuccess && !cloudQuery.isError) {
      cloudLoadedRef.current = false;
      return;
    }
    if (cloudQuery.data?.ok) {
      const loaded = new Map(
        cloudQuery.data.data.map(recordToSnapshot).map((item) => [item.id, item]),
      );
      for (const item of cloudRef.current) loaded.set(item.id, item);
      updateCloudSnapshots(
        [...loaded.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      );
    }
    cloudLoadedRef.current = true;
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) persistRef.current({ kind: 'save', ...pending });
  }, [
    isCloud,
    resumeId,
    cloudQuery.isSuccess,
    cloudQuery.isError,
    cloudQuery.data,
    updateCloudSnapshots,
  ]);

  const persistSnapshot = useCallback(
    (input: {
      label?: string;
      kind: ResumeSnapshotKind;
      note?: string;
      title: string;
      mapping: ResumeMapping;
    }) => {
      if (!enabled) return;
      const nextLocal = addSnapshot(resumeId, input);
      setLocalSnapshots(nextLocal);
      if (!isCloud) return;
      const latestCloud = cloudRef.current[0];
      if (
        input.kind !== 'manual' &&
        latestCloud &&
        latestCloud.title === input.title &&
        stableMappingJson(latestCloud.mapping) === stableMappingJson(input.mapping)
      ) {
        return;
      }
      const fallbackLabel =
        input.label?.trim() ||
        (input.kind === 'save'
          ? 'Saved'
          : input.kind === 'restore'
            ? 'Before restore'
            : input.kind === 'ai'
              ? 'Before AI edit'
              : input.kind === 'import'
                ? 'Before file import'
                : 'Snapshot');
      void createResumeSnapshot(resumeId, {
        title: input.title,
        label: fallbackLabel,
        kind: input.kind,
        ...(input.note ? { note: input.note } : {}),
        mapping: input.mapping,
      }).then((res) => {
        if (res.ok) {
          const created = recordToSnapshot(res.data);
          updateCloudSnapshots([created, ...cloudRef.current.filter((s) => s.id !== created.id)]);
        }
      });
    },
    [enabled, isCloud, resumeId, updateCloudSnapshots],
  );
  persistRef.current = persistSnapshot;

  useEffect(() => {
    if (!enabled) return;
    const stored = { title: resume.title, mapping: resume.mapping };
    if (isCloud && !cloudLoadedRef.current) pendingSaveRef.current = stored;
    else persistSnapshot({ kind: 'save', ...stored });
  }, [enabled, resumeId, resume.updatedAt]);

  // Edits made while the recovery banner is up are kept too; the banner's own
  // draft stays in memory until it is recovered or discarded.
  const saveRecoveryDraft = useCallback(() => {
    if (!enabled || !isDirty) return;
    writeDraft(resumeId, {
      savedAt: new Date().toISOString(),
      baseUpdatedAt: resume.updatedAt,
      ...latestRef.current,
    });
  }, [enabled, isDirty, resume.updatedAt, resumeId]);
  useOnPageHidden(saveRecoveryDraft);

  useEffect(() => {
    if (!enabled) return;
    if (!isDirty) {
      if (!pendingDraft) clearDraft(resumeId);
      return;
    }
    const timer = window.setTimeout(saveRecoveryDraft, DRAFT_WRITE_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, isDirty, isPublic, mapping, pendingDraft, resumeId, saveRecoveryDraft, title]);

  const takeSnapshot = useCallback(
    (label?: string, kind: ResumeSnapshotKind = 'manual', note?: string) => {
      persistSnapshot({
        kind,
        label: label ?? '',
        ...(note ? { note } : {}),
        title: latestRef.current.title,
        mapping: latestRef.current.mapping,
      });
    },
    [persistSnapshot],
  );

  const restore = useCallback(
    (snapshot: ResumeSnapshot) => {
      if (!enabled) return;
      persistSnapshot({
        kind: 'restore',
        label: 'Before restore',
        note: `Captured before restoring “${snapshot.label}”`,
        title: latestRef.current.title,
        mapping: latestRef.current.mapping,
      });
      apply({ title: snapshot.title, mapping: snapshot.mapping });
    },
    [apply, enabled, persistSnapshot],
  );

  const rename = useCallback(
    (id: string, label: string, note?: string, kind: ResumeSnapshotKind = 'manual') => {
      const targetCloud = cloudRef.current.find((s) => s.id === id);
      if (targetCloud && isCloud) {
        updateCloudSnapshots(
          cloudRef.current.map((s) =>
            s.id === id
              ? {
                  ...s,
                  label: label.trim() || s.label,
                  kind,
                  ...(note !== undefined ? { note } : {}),
                }
              : s,
          ),
        );
        const twins = localTwinIds(resumeId, targetCloud);
        const twinOriginals =
          twins.length > 0
            ? listSnapshots(resumeId).filter((s) => twins.includes(s.id))
            : [];
        if (twins.length > 0) {
          let next: ResumeSnapshot[] = [];
          for (const twin of twins) next = renameSnapshot(resumeId, twin, label, note, kind);
          setLocalSnapshots(next);
        }
        // The list changed first; a refused write (the pin cap's 409, a lost
        // connection) must not leave "Pinned" on a copy the server may prune.
        void updateResumeSnapshotMeta(resumeId, id, {
          label: label.trim() || targetCloud.label,
          kind,
          note: note ?? targetCloud.note ?? '',
        }).then((res) => {
          if (res.ok) return;
          updateCloudSnapshots(cloudRef.current.map((s) => (s.id === id ? targetCloud : s)));
          if (twinOriginals.length > 0) {
            let rolled: ResumeSnapshot[] = listSnapshots(resumeId);
            for (const orig of twinOriginals) {
              rolled = renameSnapshot(resumeId, orig.id, orig.label, orig.note, orig.kind);
            }
            setLocalSnapshots(rolled);
          }
        });
        return;
      }
      setLocalSnapshots(renameSnapshot(resumeId, id, label, note, kind));
    },
    [isCloud, resumeId, updateCloudSnapshots],
  );

  const remove = useCallback(
    (id: string) => {
      const targetCloud = cloudRef.current.find((s) => s.id === id);
      if (targetCloud && isCloud) {
        updateCloudSnapshots(cloudRef.current.filter((s) => s.id !== id));
        const twins = localTwinIds(resumeId, targetCloud);
        if (twins.length > 0) {
          let next: ResumeSnapshot[] = [];
          for (const twin of twins) next = deleteSnapshot(resumeId, twin);
          setLocalSnapshots(next);
        }
        void deleteResumeSnapshot(resumeId, id).then((deleted) => {
          if (deleted || cloudRef.current.some((s) => s.id === id)) return;
          updateCloudSnapshots(
            [...cloudRef.current, targetCloud].sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt),
            ),
          );
          if (twins.length > 0) {
            setLocalSnapshots(
              addSnapshot(resumeId, {
                kind: targetCloud.kind,
                label: targetCloud.label,
                ...(targetCloud.note ? { note: targetCloud.note } : {}),
                title: targetCloud.title,
                mapping: targetCloud.mapping,
              }),
            );
          }
          onError?.('Could not delete that version. It is back in your history.');
        });
        return;
      }
      setLocalSnapshots(deleteSnapshot(resumeId, id));
    },
    [isCloud, onError, resumeId, updateCloudSnapshots],
  );

  const recoverDraft = useCallback(() => {
    const draft = pendingRef.current;
    if (!draft) return;
    setPendingDraft(null);
    apply(draft);
  }, [apply]);

  const discardDraft = useCallback(() => {
    setPendingDraft(null);
    clearDraft(resumeId);
  }, [resumeId]);

  // The editor re-renders on every keystroke; merging stringifies every snapshot.
  const snapshots = useMemo(
    () => (isCloud ? mergeSnapshots(cloudSnapshots, localSnapshots) : localSnapshots),
    [cloudSnapshots, isCloud, localSnapshots],
  );

  return {
    snapshots,
    syncing,
    isCloud,
    takeSnapshot,
    restore,
    rename,
    remove,
    pendingDraft,
    draftIsStale: pendingDraft ? pendingDraft.baseUpdatedAt !== resume.updatedAt : false,
    recoverDraft,
    discardDraft,
  };
}

export type ResumeHistoryState = ReturnType<typeof useResumeHistory>;
