import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDownIcon, ChevronUpIcon, ReplaceIcon, SearchIcon, XIcon } from 'lucide-react';
import type { ResumeMapping } from '../data/resumesApi';
import { findInResume, replaceInResume, type FindOptions } from './findReplace';

/**
 * Find & replace across the whole résumé — every section, hidden ones
 * included. ↵ / ⇧↵ step through hits (each jumps to its field in the form);
 * Replace swaps the current hit, Replace all swaps every one.
 */
export function FindReplaceBar({
  mapping,
  readOnly,
  onChange,
  onJump,
  onClose,
  onReplaced,
}: {
  mapping: ResumeMapping;
  readOnly: boolean;
  onChange: (next: ResumeMapping) => void;
  onJump: (fieldPath: string) => void;
  onClose: () => void;
  onReplaced: (count: number) => void;
}) {
  const findRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [options, setOptions] = useState<FindOptions>({ caseSensitive: false, wholeWord: false });
  const [index, setIndex] = useState(0);
  const hits = useMemo(() => {
    const all = findInResume(mapping, query, options);
    // Someone else's contact details are private; don't search them.
    return readOnly ? all.filter((hit) => !hit.fieldPath.startsWith('contact.')) : all;
  }, [mapping, options, query, readOnly]);
  const current = hits.length ? Math.min(index, hits.length - 1) : -1;

  useEffect(() => {
    findRef.current?.focus();
    findRef.current?.select();
  }, []);

  useEffect(() => setIndex(0), [query, options]);

  const step = (delta: number) => {
    if (!hits.length) return;
    const next = (current + delta + hits.length) % hits.length;
    setIndex(next);
    const hit = hits[next];
    if (hit) onJump(hit.fieldPath);
    window.requestAnimationFrame(() => findRef.current?.focus());
  };

  const replaceOne = () => {
    const hit = hits[current];
    if (!hit || readOnly) return;
    // Replace only the current occurrence inside its field.
    const before = hit.value.slice(0, hit.start);
    const after = hit.value.slice(hit.end);
    const fieldOnly = replaceInResume(
      mapping,
      hit.value,
      `${before}${replacement}${after}`,
      { caseSensitive: true },
      hit.fieldPath,
    );
    if (fieldOnly.count > 0) {
      onChange(fieldOnly.mapping);
      onReplaced(1);
    }
  };

  const replaceAll = () => {
    if (readOnly) return;
    const result = replaceInResume(mapping, query, replacement, options);
    if (result.count > 0) onChange(result.mapping);
    onReplaced(result.count);
  };

  const toggle = (key: keyof FindOptions) =>
    setOptions((value) => ({ ...value, [key]: !value[key] }));

  return (
    <div
      className="resume-find"
      role="search"
      aria-label="Find and replace in résumé"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <label className="resume-find__field">
        <SearchIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <input
          ref={findRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              step(event.shiftKey ? -1 : 1);
            }
          }}
          placeholder="Find in résumé"
          aria-label="Find"
        />
        <span className="resume-find__count" aria-live="polite">
          {query ? (hits.length ? `${current + 1} of ${hits.length}` : 'No results') : ''}
        </span>
      </label>
      <button
        tabIndex={0}
        type="button"
        className="resume-find__toggle"
        aria-pressed={!!options.caseSensitive}
        onClick={() => toggle('caseSensitive')}
        title="Match case"
      >
        Aa
      </button>
      <button
        tabIndex={0}
        type="button"
        className="resume-find__toggle"
        aria-pressed={!!options.wholeWord}
        onClick={() => toggle('wholeWord')}
        title="Whole word"
      >
        <span className="underline decoration-dotted underline-offset-2">ab</span>
      </button>
      <button
        tabIndex={!hits.length ? -1 : 0}
        type="button"
        className="resume-find__button"
        onClick={() => step(-1)}
        disabled={!hits.length}
        aria-label="Previous match"
      >
        <ChevronUpIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
      <button
        tabIndex={!hits.length ? -1 : 0}
        type="button"
        className="resume-find__button"
        onClick={() => step(1)}
        disabled={!hits.length}
        aria-label="Next match"
      >
        <ChevronDownIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
      {readOnly ? null : (
        <>
          <label className="resume-find__field">
            <ReplaceIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <input
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
              onKeyDown={(event) => {
                // Enter that commits an IME composition must not replace with half a word.
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (event.metaKey || event.ctrlKey) replaceAll();
                  else replaceOne();
                }
              }}
              placeholder="Replace with"
              aria-label="Replace with"
            />
          </label>
          <button
            tabIndex={!hits.length ? -1 : 0}
            type="button"
            className="resume-find__button"
            onClick={replaceOne}
            disabled={!hits.length}
          >
            Replace
          </button>
          <button
            tabIndex={!hits.length ? -1 : 0}
            type="button"
            className="resume-find__button resume-find__button--primary"
            onClick={replaceAll}
            disabled={!hits.length}
          >
            Replace all
          </button>
        </>
      )}
      <button
        tabIndex={0}
        type="button"
        className="resume-find__button"
        onClick={onClose}
        aria-label="Close find and replace"
      >
        <XIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}
