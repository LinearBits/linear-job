import { useId } from 'react';
import { CalendarPlusIcon, NotebookPenIcon, PencilIcon, SparklesIcon } from 'lucide-react';
import type { TemplateValues } from '@linearbits/shared/templates';
import { Button } from '@linearbits/shared/ui/formControls';
import { TextTemplateTools } from '@jobs/shell/hub/templates/TextTemplateTools';
import { NotesReader } from './ApplicationNotesView';
import {
  APPLICATION_NOTE_CATEGORIES,
  APPLICATION_NOTE_TEMPLATES,
} from './applicationNoteTemplates';
import type { ParsedNotes } from './applicationNotes';
import { Section } from './applicationDetailParts';

const MOD_KEY =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl';

/** The server cuts notes past this length without saying so. */
const NOTES_MAX_LENGTH = 20_000;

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
  templateContext,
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
  /** What a note template can fill by itself: the company and the role. */
  templateContext: TemplateValues;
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
            name="notes"
            value={notes}
            onChange={(event) => onNotesChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              if (canWrite && notesDirty && !savingNotes) onSaveNotes(notes);
            }}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            rows={Math.min(16, Math.max(5, notes.split('\n').length + 1))}
            placeholder={
              'Recruiter: Mona Adel\nPay: $110,000 to $130,000\nNext: send two project links. Pasted links show up under Links.'
            }
            className="w-full resize-y rounded-[calc(var(--radius)+0.25rem)] border border-edge bg-panel px-3 py-2.5 text-[length:var(--fs-sm)] leading-relaxed text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
          />
          <TextTemplateTools
            surface="application-notes"
            templates={APPLICATION_NOTE_TEMPLATES}
            categories={APPLICATION_NOTE_CATEGORIES}
            context={templateContext}
            noun="notes"
            value={notes}
            onChange={onNotesChange}
            maxLength={NOTES_MAX_LENGTH}
            disabled={savingNotes}
            label="Note templates"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-ink3">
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
