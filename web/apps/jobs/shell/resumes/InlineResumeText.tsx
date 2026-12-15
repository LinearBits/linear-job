import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { ResumeEditTarget, ResumeFieldPath } from './customize/editorModel';
import type { ResumeTemplateEditor } from './customize/editorModel';

/** A list marker copied from Word, a PDF or Markdown at the start of a line. */
const PASTED_BULLET = /^[ \t]*(?:[•●▪◦‣∙⁃]|[-*–—](?=\s))[ \t]*/gm;

function insertPlainText(event: ClipboardEvent<HTMLElement>, multiline: boolean): void {
  event.preventDefault();
  const rawText = event.clipboardData
    .getData('text/plain')
    .replace(/\r\n?/g, '\n')
    .replace(PASTED_BULLET, '');
  const text = multiline ? rawText : rawText.replace(/\s+/g, ' ');
  // An image or an empty clipboard must not delete the selected text.
  if (!text.trim()) return;
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  selection.deleteFromDocument();
  const range = selection.getRangeAt(0);
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function InlineResumeText({
  value,
  path,
  target,
  label,
  editor,
  placeholder = 'Click to edit',
  multiline = false,
  className = '',
}: {
  value: string;
  path: ResumeFieldPath;
  target: ResumeEditTarget;
  label: string;
  editor?: ResumeTemplateEditor;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
}) {
  const fieldRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = fieldRef.current;
    if (!element || document.activeElement === element) return;
    element.textContent = value || '';
  }, [value]);

  if (!editor) return <>{value}</>;
  if (editor.isLocked?.(target)) return <>{value}</>;

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    // Enter / Escape while an IME is composing commit or cancel the composition, not the edit.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.currentTarget.dataset.cancelEdit = 'true';
      event.currentTarget.textContent = value;
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Enter' && (!multiline || !event.shiftKey)) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  return (
    <span
      ref={fieldRef}
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={`Edit ${label}`}
      aria-multiline={multiline}
      data-resume-field={path.join('.')}
      data-placeholder={placeholder}
      className={`resume-template__inline-field ${className}`}
      onClick={(event) => event.stopPropagation()}
      onFocus={(event) => {
        delete event.currentTarget.dataset.cancelEdit;
        editor.onSelect({ target, fieldPath: path, label });
      }}
      onBlur={(event) => {
        if (event.currentTarget.dataset.cancelEdit === 'true') return;
        const rawValue = (
          multiline
            ? event.currentTarget.innerText || event.currentTarget.textContent || ''
            : event.currentTarget.textContent || event.currentTarget.innerText || ''
        )
          .replace(/\u00a0/g, ' ')
          .replace(/\r\n?/g, '\n');
        const next = (multiline ? rawValue : rawValue.replace(/\s+/g, ' ')).trim();
        if (next !== value) editor.onCommit(path, next);
      }}
      onKeyDown={handleKeyDown}
      onPaste={(event) => insertPlainText(event, multiline)}
    >
      {value || ''}
    </span>
  );
}
