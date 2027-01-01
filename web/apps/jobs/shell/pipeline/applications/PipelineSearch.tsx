import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { SearchIcon } from 'lucide-react';

const URL_WRITE_DELAY_MS = 250;

export interface PipelineSearchState {
  /** The text the rows are filtered by. */
  query: string;
  /** Goes up when something other than typing sets the text: Back, a link, Clear. */
  revision: number;
}

/**
 * The tracker's text filter. Typing filters the rows at low priority, so a key
 * press never waits for them, and the URL follows once typing pauses.
 */
export function usePipelineSearch({
  urlQuery,
  paged,
  onWrite,
}: {
  urlQuery: string;
  /** A later page is open: write at once, because the write also returns to page one. */
  paged: boolean;
  onWrite: (query: string) => void;
}) {
  const [search, setSearch] = useState<PipelineSearchState>({ query: urlQuery, revision: 0 });
  const written = useRef(urlQuery);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ paged, onWrite });
  useLayoutEffect(() => {
    latest.current = { paged, onWrite };
  });

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = null;
    if (next === null || next === written.current) return;
    written.current = next;
    latest.current.onWrite(next);
  }, []);

  const type = useCallback(
    (text: string) => {
      const query = text.trim() ? text : '';
      startTransition(() => setSearch((before) => ({ ...before, query })));
      pending.current = query;
      clearTimeout(timer.current);
      if (latest.current.paged) flush();
      else timer.current = setTimeout(flush, URL_WRITE_DELAY_MS);
    },
    [flush],
  );

  const reset = useCallback((query: string) => {
    clearTimeout(timer.current);
    pending.current = null;
    written.current = query;
    setSearch((before) => ({ query, revision: before.revision + 1 }));
  }, []);

  useLayoutEffect(() => {
    if (urlQuery !== written.current) reset(urlQuery);
  }, [urlQuery, reset]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return { search, type, flush, reset };
}

/** Holds the text as typed, so a key press draws this box and nothing else. */
export function PipelineSearchBox({
  search,
  inputRef,
  onType,
  onLeave,
}: {
  search: PipelineSearchState;
  inputRef: RefObject<HTMLInputElement | null>;
  onType: (text: string) => void;
  onLeave: () => void;
}) {
  const [text, setText] = useState(search.query);
  const [revision, setRevision] = useState(search.revision);
  if (revision !== search.revision) {
    setRevision(search.revision);
    setText(search.query);
  }

  return (
    <label className="relative block min-w-0 max-sm:basis-full sm:w-56">
      <SearchIcon
        className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
        aria-hidden
      />
      <input
        id="pipeline-search-applications"
        name="pipeline-search"
        ref={inputRef}
        type="search"
        aria-keyshortcuts="/"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onType(event.target.value);
        }}
        onBlur={onLeave}
        placeholder="Filter roles, companies…"
        aria-label="Filter applications"
        className="h-8 w-full rounded-[0.625rem] border border-edge bg-panel pl-8 pr-7 text-[length:var(--fs-xs)] text-ink placeholder:text-ink3 focus:border-edge2 focus:outline-none focus:ring-2 focus:ring-[var(--jh-glow)]"
      />
      {text ? null : (
        <kbd
          aria-hidden
          className="jobs-kbd pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
        >
          /
        </kbd>
      )}
    </label>
  );
}
