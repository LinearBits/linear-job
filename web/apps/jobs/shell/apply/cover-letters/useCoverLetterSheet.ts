import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  createCoverLetter,
  deleteCoverLetter,
  updateCoverLetter,
  type CoverLetter,
} from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { LETTER_MAX_CHARS, overLimitMessage } from '../applyLimits';
import { hasLetterPlaceholders } from './letterPlaceholders';
import { letterTitle } from './coverLetterHelpers';

/** Side-sheet state and CRUD handlers for inspecting, editing, duplicating, and deleting saved letters. */
export function useCoverLetterSheet({
  letters,
  setLetters,
  refresh,
}: {
  letters: CoverLetter[];
  setLetters: Dispatch<SetStateAction<CoverLetter[]>>;
  refresh: () => Promise<void>;
}) {
  const { push: toast } = useToast();
  const editTitleRef = useRef<HTMLInputElement>(null);
  const [openLetterId, setOpenLetterId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ title: string; message: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const deletingRef = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editRevision = useRef(0);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editTone, setEditTone] = useState('professional');
  const [savingEdit, setSavingEdit] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const revealLetterId = useRef<string | null>(null);

  // A duplicate opens in the sheet with its title selected, ready to rename.
  useEffect(() => {
    if (!editingId || revealLetterId.current !== editingId) return;
    revealLetterId.current = null;
    editTitleRef.current?.focus();
    editTitleRef.current?.select();
  }, [editingId]);

  const editingLetter = editingId ? letters.find((letter) => letter.id === editingId) : undefined;
  const editDirty =
    editingLetter !== undefined &&
    (editTitle !== editingLetter.title ||
      editBody !== editingLetter.body ||
      editTone !== editingLetter.tone);
  const editTooLong = overLimitMessage(editBody, LETTER_MAX_CHARS, 'letter');
  const openLetter = openLetterId ? letters.find((l) => l.id === openLetterId) : undefined;

  const reportActionError = (title: string, err: unknown, fallback: string) =>
    setActionError({ title, message: err instanceof Error ? err.message : fallback });

  const selectLetter = (id: string) => {
    setConfirmDeleteId(null);
    setActionError(null);
    setOpenLetterId(id);
  };

  const startEdit = (letter: CoverLetter) => {
    editRevision.current += 1;
    setEditingId(letter.id);
    setEditTitle(letter.title);
    setEditBody(letter.body);
    setEditTone(letter.tone);
  };

  const cancelEdit = () => {
    editRevision.current += 1;
    setEditingId(null);
  };

  const onEditTitleChange = (value: string) => {
    editRevision.current += 1;
    setEditTitle(value);
  };

  const onEditToneChange = (value: string) => {
    editRevision.current += 1;
    setEditTone(value);
  };

  const onEditBodyChange = (value: string) => {
    editRevision.current += 1;
    setEditBody(value);
  };

  const handleEditSave = async (id: string) => {
    if (savingEdit || !editBody.trim() || editTooLong) return;
    if (hasLetterPlaceholders(editBody)) {
      setActionError({
        title: 'Finish the letter first',
        message: 'Finish all template fields before saving.',
      });
      return;
    }
    setSavingEdit(true);
    setActionError(null);
    const version = editRevision.current;
    try {
      await updateCoverLetter(id, {
        title: editTitle.trim(),
        body: editBody.trim(),
        tone: editTone,
      });
      if (version === editRevision.current) setEditingId(null);
      toast('Cover letter updated.', 'good');
      await refresh();
    } catch (err) {
      if (version === editRevision.current)
        reportActionError('Could not save your changes', err, 'Update failed');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDuplicate = async (letter: CoverLetter) => {
    if (duplicatingId) return;
    setDuplicatingId(letter.id);
    setActionError(null);
    try {
      const copy = await createCoverLetter({
        ...(letter.jobId ? { jobId: letter.jobId } : {}),
        ...(letter.jobTitle ? { jobTitle: letter.jobTitle } : {}),
        ...(letter.jobCompany ? { jobCompany: letter.jobCompany } : {}),
        title: `${letterTitle(letter)} (copy)`,
        body: letter.body,
        tone: letter.tone,
      });
      revealLetterId.current = copy.id;
      setLetters((prev) => [copy, ...prev.filter((l) => l.id !== copy.id)]);
      setOpenLetterId(copy.id);
      startEdit(copy);
      toast('Letter duplicated. Rename it and make your changes.', 'good');
      await refresh();
    } catch (err) {
      reportActionError('Could not duplicate the cover letter', err, 'Duplicate failed');
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeletingId(id);
    setActionError(null);
    try {
      await deleteCoverLetter(id);
      setLetters((prev) => prev.filter((l) => l.id !== id));
      setConfirmDeleteId(null);
      setOpenLetterId((current) => (current === id ? null : current));
      await refresh();
    } catch (err) {
      reportActionError('Could not delete the cover letter', err, 'Delete failed');
    } finally {
      deletingRef.current = false;
      setDeletingId(null);
    }
  };

  const closeLetter = async () => {
    if (
      editDirty &&
      !(await requestConfirm({
        title: 'Discard changes?',
        body: 'Discard your changes to this letter?',
        confirmLabel: 'Discard',
      }))
    )
      return;
    editRevision.current += 1;
    setEditingId(null);
    setConfirmDeleteId(null);
    setActionError(null);
    setOpenLetterId(null);
  };

  return {
    openLetterId,
    openLetter,
    editingId,
    editTitle,
    editBody,
    editTone,
    editDirty,
    editTooLong,
    savingEdit,
    confirmDeleteId,
    setConfirmDeleteId,
    deletingId,
    duplicatingId,
    actionError,
    editTitleRef,
    selectLetter,
    startEdit,
    cancelEdit,
    onEditTitleChange,
    onEditToneChange,
    onEditBodyChange,
    handleEditSave,
    handleDuplicate,
    handleDelete,
    closeLetter,
  };
}
