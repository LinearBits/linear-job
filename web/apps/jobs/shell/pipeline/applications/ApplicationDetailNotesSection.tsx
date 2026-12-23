import { useId } from 'react';
import { CalendarPlusIcon, NotebookPenIcon, PencilIcon, SparklesIcon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { NotesReader } from './ApplicationNotesView';
import type { ParsedNotes } from './applicationNotes';
import { Section } from './applicationDetailParts';

const MOD_KEY =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl';

export function ApplicationDetailNotesSection({
  appId,
  notes,
  notesRef,
  parsed,
  canWrite,
  hasNotes,
  showEditor,
  notesDirty,
  savingNotes,
  onNotesChange,
  onSaveNotes,
  onDiscardNotes,
  onDoneEditing,
  onStartEditing,
}: {
  appId: string;
  notes: string;
  notesRef: React.RefObject<HTMLTextAreaElement | null>;
  parsed: ParsedNotes;
  canWrite: boolean;
  hasNotes: boolean;
  showEditor: boolean;
  notesDirty: boolean;
  savingNotes: boolean;
  onNotesChange: (draft: string) => void;
  onSaveNotes: (next: string) => void;
  onDiscardNotes: () => void;
  onDoneEditing: () => void;
  onStartEditing: (append?: string) => void;
}) {
  const notesId = useId();
  const liftedSomething =
    parsed.liftedLines > 0 || parsed.facts.length > 0 || parsed.links.some((link) => !link.listing);

  return (
    <Section
      title="Notes"
      icon={NotebookPenIcon}
      actions={
        canWrite ? (
          <>
            <Button
              variant="quiet"
              size="xs"
              disabled={savingNotes}
              onClick={() =>
                onStartEditing(
                  `${new Intl.DateTimeFormat(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }).format(new Date())} — `,
                )
              }
            >
              <CalendarPlusIcon className="h-3.5 w-3.5" aria-hidden />
              Add dated note
            </Button>
            {!showEditor ? (
              <Button variant="quiet" size="xs" onClick={() => onStartEditing()}>
                <PencilIcon className="h-3.5 w-3.5" aria-hidden />
                Edit
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {showEditor ? (
        <>
          <label htmlFor={notesId} className="sr-only">
            Notes
          </label>
          <textarea
            ref={notesRef}
            id={notesId}
            value={notes}
            onChange={(event) => onNotesChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              if (canWrite && notesDirty && !savingNotes) onSaveNotes(notes);
            }}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            rows={Math.min(16, Math.max(5, notes.split('\n').length + 1))}
            placeholder="Next steps, pay range, who you spoke to… Paste links freely — they show up under Links."
            className="w-full resize-y rounded-[calc(var(--radius)+0.25rem)] border border-edge bg-panel px-3 py-2.5 text-[length:var(--fs-sm)] leading-relaxed text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[length:var(--fs-2xs)] text-ink3">
              {notesDirty ? 'Unsaved changes' : 'Saved'} · {notes.length.toLocaleString()}{' '}
              characters · <kbd className="jobs-kbd">{MOD_KEY}</kbd>
              <kbd className="jobs-kbd">↵</kbd> to save
            </span>
            <div className="flex flex-wrap justify-end gap-2">
              {notesDirty ? (
                <Button variant="quiet" size="xs" onClick={onDiscardNotes}>
                  Discard
                </Button>
              ) : hasNotes ? (
                <Button variant="quiet" size="xs" onClick={onDoneEditing}>
                  Done
                </Button>
              ) : null}
              <Button
                variant="primary"
                size="xs"
                disabled={!notesDirty}
                loading={savingNotes}
                title="Save notes (⌘/Ctrl+Enter)"
                onClick={() => onSaveNotes(notes)}
              >
                Save notes
              </Button>
            </div>
          </div>
        </>
      ) : hasNotes ? (
        <>
          {parsed.blocks.length > 0 ? (
            <NotesReader key={appId} blocks={parsed.blocks} />
          ) : (
            <p className="ad-notes-empty">
              Everything in these notes is shown above, under Overview and Links.
            </p>
          )}
          {liftedSomething && parsed.blocks.length > 0 ? (
            <p className="ad-notes-foot">
              <span className="ad-notes-foot__hint">
                <SparklesIcon aria-hidden />
                Links and details found in these notes are shown above.
              </span>
            </p>
          ) : null}
        </>
      ) : (
        <p className="ad-notes-empty">No notes yet.</p>
      )}
    </Section>
  );
}
