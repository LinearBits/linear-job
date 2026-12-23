import type { RefObject } from 'react';
import { AlertTriangleIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { countLabel } from '@/lib/utils/plural';
import { hasLetterPlaceholders, letterPlaceholderFields } from './letterPlaceholders';

const LETTER_WORD_RANGE = { min: 250, max: 400 } as const;
const READING_WORDS_PER_MINUTE = 230;

export type LetterLengthBand = 'empty' | 'short' | 'good' | 'long';

function letterStats(text: string): {
  words: number;
  chars: number;
  readLabel: string;
  band: LetterLengthBand;
} {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const minutes = words / READING_WORDS_PER_MINUTE;
  return {
    words,
    chars: trimmed.length,
    readLabel: words === 0 ? '' : minutes < 1 ? '<1 min read' : `~${Math.round(minutes)} min read`,
    band:
      words === 0
        ? 'empty'
        : words < LETTER_WORD_RANGE.min
          ? 'short'
          : words > LETTER_WORD_RANGE.max
            ? 'long'
            : 'good',
  };
}

const RANGE_LABEL = `${LETTER_WORD_RANGE.min}–${LETTER_WORD_RANGE.max} words`;

const BAND_LABEL: Record<Exclude<LetterLengthBand, 'empty'>, string> = {
  short: `Short · aim for ${RANGE_LABEL}`,
  good: 'Good length',
  long: `Long · trim toward ${LETTER_WORD_RANGE.max} words`,
};

/** Word count, reading time, and where the letter sits against the usual length. */
export function LetterStats({ text, className }: { text: string; className?: string }) {
  const { words, chars, readLabel, band } = letterStats(text);
  return (
    <span
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 text-[length:var(--fs-2xs)] tabular-nums text-ink3',
        className,
      )}
    >
      <span>
        {band === 'empty'
          ? '0 words'
          : `${countLabel(words, 'word')} · ${readLabel} · ${chars.toLocaleString()} chars`}
      </span>
      {band === 'empty' ? null : (
        <span
          className={cn(
            'inline-flex items-center gap-1',
            band !== 'good' ? 'text-warn' : 'text-ink3',
          )}
          title={`Most hiring managers prefer ${RANGE_LABEL}.`}
        >
          {band !== 'good' ? <span aria-hidden className="jobs-dot jobs-dot--warn" /> : null}
          {BAND_LABEL[band]}
        </span>
      )}
    </span>
  );
}

/**
 * Lists every unfilled `[[placeholder]]`, `{{token}}` or `[Placeholder]` that
 * keeps a letter from saving (the server's rule); each one selects its first
 * occurrence in the textarea to type over.
 */
export function PlaceholderWarning({
  id,
  text,
  textareaRef,
  noun = 'letter',
}: {
  id: string;
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** What the textarea holds, for the prompts ("letter", "answer"). */
  noun?: string;
}) {
  if (!hasLetterPlaceholders(text)) return null;
  const fields = letterPlaceholderFields(text);

  const select = (field: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.value.indexOf(field);
    textarea.focus();
    if (start >= 0) textarea.setSelectionRange(start, start + field.length);
  };

  return (
    <div id={id} className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink2">
      <AlertTriangleIcon className="size-3.5 shrink-0 text-warn" aria-hidden />
      <span className="font-medium text-warn">
        {fields.length > 0
          ? `Fill ${countLabel(fields.length, 'placeholder')} before saving:`
          : `A stray [[, ]], {{ or }} marker blocks saving. Remove it from the ${noun}.`}
      </span>
      {fields.length > 0 ? (
        <ul aria-label="Unfilled placeholders" className="flex min-w-0 flex-wrap gap-1">
          {fields.map((field) => (
            <li key={field} className="min-w-0">
              <button
                tabIndex={0}
                type="button"
                onClick={() => select(field)}
                aria-label={`Select ${field} in the ${noun}`}
                className="max-w-full truncate rounded-md bg-[var(--jobs-muted-fill)] px-1.5 py-0.5 font-mono text-ink transition-colors hover:text-warn focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              >
                {field}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
