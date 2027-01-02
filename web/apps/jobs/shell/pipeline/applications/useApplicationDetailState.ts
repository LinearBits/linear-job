import { useEffect, useRef, useState } from 'react';
import type { Credential } from '@linearbits/shared/api/credentialsApi';
import { useToast } from '@linearbits/shared/ui/toast';
import { useUpgradeCheckout } from '@jobs/hooks/useUpgradeCheckout';
import {
  dispatchAIApply,
  formatDispatchToast,
  isAIApplyUpgradeError,
} from '@jobs/shell/apply/ai-apply/aiApplyActions';
import { queueSkipReason } from '@jobs/shell/apply/ai-apply/aiApplyReasonCopy';
import type { useCompanionBridge } from '@jobs/shell/hub/shared/useCompanionBridge';
import { notifyCreditsChanged } from '@jobs/shell/hub/shared/creditsSignal';
import type { Application } from '@jobs/shell/jobs/data/jobsApi';
import { useUnsavedGuard } from '@jobs/hooks/useUnsavedGuard';
import { useScrollRow } from '@jobs/lib/dom/useScrollRow';
import { isTypingTarget } from '@jobs/lib/dom/typingTarget';
import { useEditBase } from './useEditBase';
import { credentialNoteLine } from './CredentialPicker';
import { scrollParent } from './applicationDetailParts';
import { isPlainKey, openModalCount } from './trackerKeys';
import type { PipelineMutationResult } from './usePipelineApplications';

export function useApplicationDetailNotes({
  app,
  canWrite,
  reviewDirty,
  onSaveNotes,
}: {
  app: Application;
  canWrite: boolean;
  reviewDirty: boolean;
  onSaveNotes: (notes: string, base?: Application) => Promise<PipelineMutationResult>;
}) {
  const { push } = useToast();
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const [notes, setNotes] = useState(app.notes);
  const notesDraftRef = useRef(notes);
  notesDraftRef.current = notes;
  // Saved notes read as prose; the raw text is one click away. Empty notes open ready to type.
  const [editingNotes, setEditingNotes] = useState(!app.notes.trim());
  const [savingNotes, setSavingNotes] = useState(false);

  // A save from elsewhere (an attached credential, another tab's edit) must not
  // wipe what the reader is typing; only a clean draft follows the stored notes.
  const synced = useRef({ id: app.id, notes: app.notes });
  // Set by a failed notes save: the rollback render must restore this draft,
  // not read it as unedited and replace it with the rolled-back notes.
  const keepDraftRef = useRef<string | null>(null);
  const pendingNotes = useRef<{ draft: string; promise: Promise<void> } | null>(null);

  useEffect(() => {
    const previous = synced.current;
    synced.current = { id: app.id, notes: app.notes };
    if (previous.id !== app.id) keepDraftRef.current = null;
    if (keepDraftRef.current !== null) {
      const draft = keepDraftRef.current;
      keepDraftRef.current = null;
      notesDraftRef.current = draft;
      setNotes(draft);
      return;
    }
    if (previous.id !== app.id) {
      pendingNotes.current = null;
      setSavingNotes(false);
      setEditingNotes(!app.notes.trim());
    }
    setNotes((draft) => {
      const next =
        previous.id !== app.id || draft.trim() === previous.notes.trim() ? app.notes : draft;
      notesDraftRef.current = next;
      return next;
    });
  }, [app.id, app.notes]);

  const notesDirty = notes.trim() !== app.notes.trim();
  const notesBase = useEditBase(app, notesDirty || savingNotes);
  const unsavedNotes = canWrite && (notesDirty || reviewDirty);
  useUnsavedGuard(unsavedNotes);

  const hasNotes = app.notes.trim().length > 0;
  const showEditor = canWrite && (editingNotes || !hasNotes || notesDirty);

  const handleNotesChange = (draft: string) => {
    keepDraftRef.current = null;
    notesDraftRef.current = draft;
    if (pendingNotes.current) pendingNotes.current.draft = draft;
    setNotes(draft);
  };

  const saveNotes = async (next: string) => {
    if (pendingNotes.current) return;
    const appId = app.id;
    let resolvePending!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolvePending = resolve;
    });
    const pending = { draft: next, promise };
    pendingNotes.current = pending;
    keepDraftRef.current = null;
    setSavingNotes(true);
    try {
      const result = await onSaveNotes(next.trim(), notesBase.get());
      const stillEditing = pendingNotes.current === pending && synced.current.id === appId;
      if (stillEditing) {
        pendingNotes.current = null;
        setSavingNotes(false);
      }
      if (result.ok) {
        if (synced.current.id === appId) notesBase.rebase(result.application);
        push(
          result.resolution === 'theirs' ? 'Kept the notes saved elsewhere.' : 'Notes saved.',
          'good',
        );
        if (stillEditing && pending.draft === next && next.trim()) setEditingNotes(false);
      } else {
        if (stillEditing) {
          keepDraftRef.current = pending.draft;
          notesDraftRef.current = pending.draft;
          setNotes(pending.draft);
        }
        push(result.error, 'bad');
      }
    } finally {
      if (pendingNotes.current === pending) {
        pendingNotes.current = null;
        if (synced.current.id === appId) setSavingNotes(false);
      }
      resolvePending();
    }
  };

  const startEditing = (append?: string) => {
    setEditingNotes(true);
    if (append !== undefined) {
      const draft = `${notesDraftRef.current.trimEnd()}${notesDraftRef.current.trim() ? '\n\n' : ''}${append}`;
      notesDraftRef.current = draft;
      if (pendingNotes.current) pendingNotes.current.draft = draft;
      setNotes(draft);
    }
    requestAnimationFrame(() => {
      const field = notesRef.current;
      if (!field) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
    });
  };

  const discardNotes = () => {
    notesDraftRef.current = app.notes;
    if (pendingNotes.current) pendingNotes.current.draft = app.notes;
    setNotes(app.notes);
    if (hasNotes) setEditingNotes(false);
  };

  const attachCredential = async (credential: Credential) => {
    const appId = app.id;
    // Serialize behind any in-flight save or prior attach so concurrent edits are preserved.
    while (pendingNotes.current && synced.current.id === appId) {
      await pendingNotes.current.promise;
    }
    if (synced.current.id !== appId) return;
    const line = credentialNoteLine(credential);
    const beforeDraft = notesDraftRef.current;
    const draft = beforeDraft.trim();
    const next = draft ? `${draft}\n${line}` : line;
    let resolvePending!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolvePending = resolve;
    });
    const pending = { draft: next, promise };
    pendingNotes.current = pending;
    setSavingNotes(true);
    try {
      const result = await onSaveNotes(next, notesBase.get());
      if (result.ok) {
        // Stepped to another role meanwhile: this role's notes are not that editor's draft.
        if (synced.current.id === appId) {
          notesBase.rebase(result.application);
          if (notesDraftRef.current === beforeDraft) {
            notesDraftRef.current = next;
            setNotes(next);
          } else if (!notesDraftRef.current.includes(line)) {
            const merged = notesDraftRef.current.trim()
              ? `${notesDraftRef.current.trimEnd()}\n${line}`
              : line;
            notesDraftRef.current = merged;
            pending.draft = merged;
            setNotes(merged);
          }
        }
        push('Credential attached. Its verify link is under Links.', 'good');
      } else push(result.error, 'bad');
    } finally {
      if (pendingNotes.current === pending) {
        pendingNotes.current = null;
        if (synced.current.id === appId) setSavingNotes(false);
      }
      resolvePending();
    }
  };

  return {
    notesRef,
    synced,
    notes,
    hasNotes,
    showEditor,
    notesDirty,
    unsavedNotes,
    savingNotes,
    setEditingNotes,
    handleNotesChange,
    saveNotes,
    startEditing,
    discardNotes,
    attachCredential,
  };
}

export function useApplicationDetailAIApply({
  appId,
  hasAutoApply,
  companion,
  synced,
  onQueued,
}: {
  appId: string;
  hasAutoApply: boolean;
  companion: ReturnType<typeof useCompanionBridge>;
  synced: React.RefObject<{ id: string; notes: string }>;
  onQueued: () => void;
}) {
  const { push } = useToast();
  const { startUpgrade: startAIApplyUpgrade, available: aiApplyUpgradeAvailable } =
    useUpgradeCheckout('auto_apply', 'application-detail');
  const [queuingAI, setQueuingAI] = useState(false);
  const [aiQueued, setAiQueued] = useState(false);

  const prevAppIdRef = useRef(appId);
  useEffect(() => {
    if (prevAppIdRef.current === appId) return;
    prevAppIdRef.current = appId;
    setAiQueued(false);
    setQueuingAI(false);
  }, [appId]);

  const sendWithAIApply = async () => {
    if (queuingAI) return;
    if (!hasAutoApply) {
      if (aiApplyUpgradeAvailable) startAIApplyUpgrade();
      else push('AI Apply is a Pro feature. Upgrade to Pro to automate applications.', 'info');
      return;
    }
    setQueuingAI(true);
    // j/k can step to another role while this queues; its result is this role's.
    const targetAppId = appId;
    const stillThisRole = () => synced.current.id === targetAppId;
    try {
      const res = await dispatchAIApply({
        applicationIds: [targetAppId],
        autoEnableIfPaused: true,
        bridge: companion,
      });
      if (res.canceled) return;
      const skip = res.skipped[0];
      const run = res.queued[0];
      if (!run) {
        push(
          skip
            ? `AI Apply skipped this role: ${queueSkipReason(skip.reason)}.`
            : 'AI Apply could not queue this role.',
          'bad',
        );
        return;
      }
      notifyCreditsChanged();
      if (stillThisRole()) {
        setAiQueued(true);
        onQueued();
      }
      const toast = formatDispatchToast(res);
      push(toast.text, toast.tone === 'bad' ? 'bad' : 'good');
    } catch (err) {
      if (isAIApplyUpgradeError(err) && aiApplyUpgradeAvailable) {
        startAIApplyUpgrade();
      } else {
        push(err instanceof Error ? err.message : 'AI Apply could not queue this role.', 'bad');
      }
    } finally {
      if (stillThisRole()) setQueuingAI(false);
    }
  };

  return { queuingAI, aiQueued, sendWithAIApply };
}

export function useApplicationDetailNavigation({
  hasNav,
  embedded = false,
  onStep,
}: {
  hasNav: boolean;
  embedded?: boolean;
  onStep: (direction: -1 | 1) => void;
}) {
  const stepRef = useRef(onStep);
  stepRef.current = onStep;
  useEffect(() => {
    if (!hasNav) return;
    const modalLimit = embedded ? 0 : 1;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'j' && event.key !== 'k') return;
      if (!isPlainKey(event) || isTypingTarget(event.target) || openModalCount() > modalLimit)
        return;
      event.preventDefault();
      stepRef.current(event.key === 'j' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasNav, embedded]);
}

export function useApplicationSectionSpy({
  appId,
  sections,
  contentRef,
  tabsRef,
}: {
  appId: string;
  sections: string[];
  contentRef: React.RefObject<HTMLDivElement | null>;
  tabsRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [activeSection, setActiveSection] = useState('Overview');
  const jumpedRef = useRef<{ name: string; until: number } | null>(null);
  const sectionsKey = sections.join('|');

  const jumpToSection = (name: string) => {
    const section = contentRef.current?.querySelector<HTMLElement>(
      `[data-application-section="${name}"]`,
    );
    setActiveSection(name);
    // The tab clicked stays lit while the smooth scroll runs, even when the
    // section sits too low to reach the top of the sheet.
    jumpedRef.current = { name, until: Date.now() + 900 };
    // Scroll the sheet body only: scrollIntoView would also shift the
    // overflow-hidden sheet itself and push its header off screen.
    const scroller = scrollParent(contentRef.current);
    if (section && scroller) {
      const bar =
        contentRef.current?.querySelector('.ad-tabs')?.getBoundingClientRect().height ?? 0;
      const top =
        name === sections[0]
          ? 0
          : scroller.scrollTop +
            section.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top -
            bar -
            8;
      scroller.scrollTo?.({ top: Math.max(0, top), behavior: 'smooth' });
    }
    section?.focus({ preventScroll: true });
  };

  // Light the tab of the last section whose top has passed under the tab bar.
  useEffect(() => {
    const root = contentRef.current;
    const scroller = scrollParent(root);
    if (!root || !scroller) return;
    const names = sectionsKey.split('|');
    let frame = 0;
    const update = () => {
      frame = 0;
      const jumped = jumpedRef.current;
      if (jumped && Date.now() < jumped.until) return;
      jumpedRef.current = null;
      const bar = root.querySelector('.ad-tabs')?.getBoundingClientRect().bottom ?? 0;
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      let current = names[0]!;
      for (const name of names) {
        const node = root.querySelector<HTMLElement>(`[data-application-section="${name}"]`);
        if (!node) continue;
        const { top, bottom } = node.getBoundingClientRect();
        if (top <= bar + 24 || (atEnd && bottom <= scroller.getBoundingClientRect().bottom)) {
          current = name;
          if (atEnd && top > bar + 24) break;
        }
      }
      setActiveSection(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [appId, sectionsKey, contentRef]);

  // The tabs scroll sideways when the sections outgrow the sheet: fade the edge
  // that hides tabs, and keep the lit tab in view as the reader scrolls.
  useScrollRow(tabsRef, { selector: '.ad-tab[aria-current="true"]', key: activeSection });

  return { activeSection, jumpToSection };
}
