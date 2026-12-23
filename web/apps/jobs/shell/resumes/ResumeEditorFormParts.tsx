import { useState, type InputHTMLAttributes } from 'react';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import type { ResumeEditorState } from './useResumeEditorState';
import { cn } from '@/lib/utils/cn';
import { chromeText } from '@/shell/chromeUi';
import { RESUME_EDITOR_INPUT_CLS as inputCls, strToTags, tagsToStr } from './resumeEditorHelpers';

/**
 * A comma-separated list typed as text: the field keeps what was typed (a
 * trailing comma, the space in "machine learning") while the tags follow it,
 * and shows a change made from outside (undo, an AI edit, a row removed above).
 */
export function TagListInput({
  tags,
  displayValue,
  onTagsChange,
  parse = strToTags,
  ...inputProps
}: {
  tags: string[] | null | undefined;
  /** What to show for `tags` when it is not what the reader typed (defaults to the list). */
  displayValue?: string;
  onTagsChange: (tags: string[]) => void;
  /** Text to list; tags are trimmed and lower-cased by default. */
  parse?: (text: string) => string[];
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const key = tagsToStr(tags);
  const shown = displayValue ?? key;
  const [typed, setTyped] = useState({ key, shown, text: shown });
  let text = typed.text;
  if (typed.key !== key || typed.shown !== shown) {
    if (typed.key !== key) text = tagsToStr(parse(typed.text)) === key ? typed.text : shown;
    else if (typed.text === typed.shown) text = shown;
    setTyped({ key, shown, text });
  }
  return (
    <input
      {...inputProps}
      value={text}
      onChange={(event) => {
        const next = parse(event.target.value);
        setTyped({ key: tagsToStr(next), shown, text: event.target.value });
        onTagsChange(next);
      }}
    />
  );
}

const linkList = (text: string) =>
  text
    .split(',')
    .map((link) => link.trim())
    .filter(Boolean);

const CONTACT_FIELDS = [
  { field: 'name', label: 'Name', placeholder: 'Full name' },
  { field: 'headline', label: 'Headline', placeholder: 'Title under your name' },
  { field: 'tagline', label: 'Tagline', placeholder: 'Focus line, e.g. React | AWS' },
  { field: 'email', label: 'Email', placeholder: 'you@example.com' },
  { field: 'phone', label: 'Phone', placeholder: 'Phone' },
  { field: 'location', label: 'Location', placeholder: 'City, region' },
] as const;

export function ContactFields({
  mapping,
  setMapping,
}: Pick<ResumeEditorState, 'mapping' | 'setMapping'>) {
  return (
    <>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {CONTACT_FIELDS.map(({ field, label, placeholder }) => (
          <label key={field} className="grid min-w-0 gap-1 text-xs text-ink2">
            {label}
            <input
              data-resume-field={`contact.${field}`}
              inputMode={field === 'phone' ? 'tel' : field === 'email' ? 'email' : 'text'}
              value={mapping.contact?.[field] ?? ''}
              onChange={(e) =>
                setMapping({
                  ...mapping,
                  contact: { ...mapping.contact, [field]: e.target.value },
                })
              }
              placeholder={placeholder}
              className={cn(inputCls, chromeText.base)}
            />
          </label>
        ))}
      </div>
      <label className="mt-1.5 grid min-w-0 gap-1 text-xs text-ink2">
        Links (comma separated)
        <TagListInput
          data-resume-field="contact.links"
          tags={mapping.contact?.links ?? []}
          parse={linkList}
          onTagsChange={(links) =>
            setMapping({ ...mapping, contact: { ...mapping.contact, links } })
          }
          placeholder="Links, comma separated (LinkedIn, GitHub, portfolio)"
          className={cn(inputCls, chromeText.base)}
        />
      </label>
    </>
  );
}

export function SectionHead({
  title,
  count,
  onAdd,
  addLabel = 'Add',
  readOnly,
}: {
  title: string;
  count?: number;
  onAdd?: () => void;
  addLabel?: string;
  readOnly?: boolean | undefined;
}) {
  return (
    <div className="resume-editor-section__head flex items-center justify-between">
      <h3 className="resume-editor-section__title text-ink">
        {title}
        {count !== undefined ? ` (${count})` : ''}
      </h3>
      {!readOnly && onAdd && (
        <button
          tabIndex={0}
          type="button"
          onClick={onAdd}
          className="resume-editor-add inline-flex items-center gap-1 rounded-md border border-edge bg-panel px-1.5 py-0.5 text-[11px] text-ink2 transition-colors hover:border-[color-mix(in_oklab,var(--text)_18%,var(--border))] hover:bg-[var(--jobs-muted-fill)] hover:text-ink"
        >
          <PlusIcon className="h-3 w-3" aria-hidden /> {addLabel}
        </button>
      )}
    </div>
  );
}

export function StringListSection({
  title,
  items,
  onChange,
  readOnly,
  placeholder,
}: {
  title: string;
  items: string[];
  onChange: (next: string[]) => void;
  readOnly?: boolean;
  placeholder: string;
}) {
  return (
    <section className="resume-editor-section rounded-lg border border-edge bg-panel p-2.5">
      <SectionHead
        title={title}
        count={items.length}
        onAdd={() => onChange([...items, ''])}
        addLabel={`Add ${title.toLowerCase().replace(/s$/, '')}`}
        readOnly={readOnly}
      />
      <div className="flex flex-col gap-1.5">
        {items.map((value, i) => (
          <div key={i} className="resume-editor-skill-row flex items-center gap-1.5">
            <input
              value={value}
              onChange={(e) => onChange(items.map((v, idx) => (idx === i ? e.target.value : v)))}
              disabled={readOnly}
              placeholder={placeholder}
              aria-label={`${title} ${i + 1}`}
              className={cn('flex-1', inputCls, chromeText.sm)}
            />
            {!readOnly && (
              <button
                tabIndex={0}
                type="button"
                onClick={() => onChange(items.filter((_, idx) => idx !== i))}
                className="resume-editor-remove rounded-md border border-edge bg-panel2 px-1.5 py-1.5 text-ink3 hover:text-bad hover:border-bad/40"
                aria-label={`Remove ${title} ${i + 1}`}
              >
                <Trash2Icon className="h-3 w-3" aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      {items.length === 0 && (
        <p className={cn('text-ink3', chromeText.sm)}>No {title.toLowerCase()} yet.</p>
      )}
    </section>
  );
}
