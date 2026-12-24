import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { ArrowUpIcon, CornerDownRightIcon, SearchIcon } from 'lucide-react';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { JobsEmptyState } from '@jobs/design/components/JobsEmptyState';
import {
  filterGuide,
  guideItems,
  guideText,
  matchText,
  readGuide,
  type Guide,
  type GuideDestination,
} from './GuidesData';
import { GuideLink, GuideMarkup } from './GuidesMarkup';
import type { WorkspaceFile, WorkspaceProps } from './workspaceTypes';
import './Guides.css';

type GuideProps = WorkspaceProps & { file: WorkspaceFile };

export function Guides(props: GuideProps) {
  return <LoadGuide key={props.file.id + props.file.sha256} {...props} />;
}

function LoadGuide({ files, file, readText, anchor, openFile }: GuideProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: Infinity, gcTime: 0 },
        },
      }),
  );
  const guideQuery = useQuery(
    {
      queryKey: ['private', 'guide', file.id, file.sha256],
      queryFn: async ({ signal }) => readGuide(await readText(file, signal), files, file),
    },
    queryClient,
  );
  const guide = guideQuery.data ?? null;
  const failed = guideQuery.isError;

  if (failed) {
    return (
      <JobsEmptyState
        art="lock"
        role="alert"
        title="Couldn’t open this guide"
        hint="Your original file is unchanged."
        actions={
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft"
            onClick={() => {
              void guideQuery.refetch();
            }}
          >
            Retry
          </button>
        }
      />
    );
  }
  if (!guide) return <p role="status">Opening guide…</p>;
  if (!guide.body.textContent?.trim())
    return <p role="status">This guide has no readable entries.</p>;
  return <Reader guide={guide} file={file} anchor={anchor ?? ''} openFile={openFile} />;
}

interface Selection {
  query: string;
  values: Record<string, string>;
  expanded?: Set<Element>;
}

const clear: Selection = { query: '', values: {} };

function Reader({
  guide,
  file,
  anchor,
  openFile,
}: Pick<GuideProps, 'file' | 'openFile'> & { guide: Guide; anchor: string }) {
  const { body, panels, shortcuts } = guide;
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [picker, setPicker] = useState<'jump' | WorkspaceFile[] | null>(null);
  const [panel, setPanel] = useState(panels[0] ?? body);
  const [perPanel, setPerPanel] = useState(new Map<Element, Selection>());
  const [open, setOpen] = useState(() => new Set(body.querySelectorAll<Element>('details[open]')));
  const [target, setTarget] = useState<{ element: Element } | null>(null);
  const index = useMemo(() => guideItems(panel), [panel]);
  const selection = perPanel.get(panel) ?? clear;
  const { query, values } = selection;
  const filtered = Boolean(query.trim() || Object.values(values).some(Boolean));
  const { hidden, counts, visible } = filterGuide(index, query, values);
  const folds = [...panel.querySelectorAll('details')].filter((el) => {
    for (let current: Element | null = el; current; current = current.parentElement) {
      if (hidden.has(current)) return false;
    }
    return true;
  });
  const expanded = filtered ? (selection.expanded ?? new Set([...open, ...index.groups])) : open;
  const allOpen = folds.every((el) => expanded.has(el));

  function select(value: Selection) {
    setPerPanel(new Map(perPanel).set(panel, value));
  }

  function toggle(elements: Element[], close: boolean) {
    const next = new Set(expanded);
    for (const el of elements) {
      if (close) next.delete(el);
      else next.add(el);
    }
    if (filtered) select({ ...selection, expanded: next });
    else setOpen(next);
  }

  const reveal = useCallback(
    (id: string) => {
      const element = [...body.querySelectorAll('[id]')].find((el) => el.id === id) ?? body;
      const active = element.closest('[data-view]') ?? panels[0] ?? body;
      setPanel(active);
      setPerPanel((previous) => new Map(previous).set(active, clear));
      setOpen((previous) => {
        const next = new Set(previous);
        for (let current: Element | null = element; current; current = current.parentElement) {
          if (current.localName === 'details') next.add(current);
        }
        return next;
      });
      setTarget({ element });
    },
    [body, panels],
  );

  useEffect(() => {
    if (anchor) reveal(anchor);
    else if (document.activeElement === document.body) root.current?.focus({ preventScroll: true });
  }, [anchor, reveal]);

  useLayoutEffect(() => {
    if (!target) return;
    const node = root.current?.querySelector<HTMLElement>('[data-guide-focus]') ?? root.current;
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: 'start' });
  }, [target]);

  function follow(item: GuideDestination) {
    setPicker(null);
    if ('folder' in item) setPicker(item.folder);
    if ('file' in item) {
      if (item.file.id === file.id) reveal(item.anchor ?? '');
      else openFile(item.file, item.anchor);
    }
  }

  return (
    <div
      className="jobs-guide ph-no-capture"
      ref={root}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.altKey || event.nativeEvent.isComposing) return;
        if (
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === 'k' &&
          shortcuts.length
        ) {
          event.preventDefault();
          setPicker(picker ? null : 'jump');
        } else if (
          !picker &&
          !event.metaKey &&
          !event.ctrlKey &&
          event.key === '/' &&
          !(event.target as Element).closest('input,select,textarea,[contenteditable]')
        ) {
          event.preventDefault();
          if (input.current) {
            input.current.focus();
            input.current.select();
          } else if (shortcuts.length) setPicker('jump');
        }
      }}
    >
      <div className="jg-tools">
        {panels.map((view, i) => (
          <button
            tabIndex={0}
            key={i}
            type="button"
            className="jobs-btn-soft"
            aria-pressed={view === panel}
            onClick={() => setPanel(view)}
          >
            {guide.labels[i] || 'View ' + (i + 1)}
          </button>
        ))}
        {shortcuts.length > 0 && (
          <button
            tabIndex={0}
            type="button"
            className="jobs-btn-soft jg-jump"
            onClick={() => setPicker('jump')}
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+K Meta+K"
            title="Jump to a page (Ctrl or Command + K)"
          >
            <CornerDownRightIcon size={14} aria-hidden /> Jump to…
          </button>
        )}
      </div>
      {index.items.length > 0 && (
        <div className="jg-tools">
          <label className="jg-find">
            <SearchIcon size={15} aria-hidden />
            <input
              ref={input}
              type="search"
              autoComplete="off"
              aria-label="Search this guide"
              placeholder="Search this guide"
              value={query}
              onChange={(event) => select({ query: event.target.value, values })}
            />
            <kbd>/</kbd>
          </label>
          {index.fields.map(({ key, label, options }) => (
            <select
              key={key}
              aria-label={label}
              value={values[key] ?? ''}
              onChange={(event) =>
                select({ query, values: { ...values, [key]: event.target.value } })
              }
            >
              {options.map(({ value, label }, i) => (
                <option key={i} value={value}>
                  {label}
                </option>
              ))}
            </select>
          ))}
          <span role="status">
            {visible} of {index.items.length}
          </span>
          {(filtered || query) && (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => {
                select(clear);
                input.current?.focus();
              }}
            >
              Clear filters
            </button>
          )}
          {visible > 0 && folds.length > 0 && (
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => toggle(folds, allOpen)}
            >
              {allOpen ? 'Collapse all' : 'Expand all'}
            </button>
          )}
        </div>
      )}
      {index.items.length > 0 && !visible ? (
        <JobsEmptyState
          compact
          art="search"
          role="status"
          title="No matching entries"
          hint="Try fewer words, or clear the filters."
          actions={
            <button
              tabIndex={0}
              type="button"
              className="jobs-btn-soft"
              onClick={() => {
                select(clear);
                input.current?.focus();
              }}
            >
              Show all entries
            </button>
          }
        />
      ) : (
        <GuideMarkup
          guide={guide}
          panel={panel}
          hidden={hidden}
          counts={counts}
          expanded={expanded}
          toggle={(el) => toggle([el], expanded.has(el))}
          follow={follow}
          reveal={target?.element ?? null}
        />
      )}
      <button
        tabIndex={0}
        type="button"
        className="jobs-btn-soft"
        onClick={() => setTarget({ element: body })}
      >
        <ArrowUpIcon size={14} aria-hidden /> Back to top
      </button>
      {picker && (
        <GuidePicker guide={guide} picker={picker} follow={follow} close={() => setPicker(null)} />
      )}
    </div>
  );
}

function GuidePicker({
  guide,
  picker,
  follow,
  close,
}: {
  guide: Guide;
  picker: 'jump' | WorkspaceFile[];
  follow: (item: GuideDestination) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const match = matchText(query);
  const choices =
    picker === 'jump'
      ? guide.shortcuts.map((el) => ({
          label: guideText(el),
          hint: el.getAttribute('data-hint') ?? '',
          destination: guide.links.get(el),
        }))
      : picker.map((file) => ({ label: file.path, hint: '', destination: { file } }));
  const results = choices.filter((item) => match(item.label + ' ' + item.hint));

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector('input')?.focus();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className="jobs-dialog jg-picker"
      aria-labelledby={title}
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget || (event.target as Element).closest('a')) close();
      }}
      onKeyDown={(event) => {
        const nodes = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>('input,.jg-choices :is(a,button)'),
        );
        const current = nodes.indexOf(event.target as HTMLElement);
        if (current < 0) return;
        if (event.key === 'Enter' && current === 0) {
          event.preventDefault();
          nodes[1]?.click();
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          nodes.at((current + delta) % nodes.length)?.focus();
        }
      }}
    >
      <JobsDialogHeader
        titleId={title}
        title={picker === 'jump' ? 'Jump to' : 'Folder files'}
        onClose={close}
      />
      <div className="jobs-dialog__body">
        <label className="jg-find">
          <SearchIcon size={15} aria-hidden />
          <input
            type="search"
            autoComplete="off"
            aria-label="Search links"
            placeholder="Search links"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="jg-choices">
          {results.map(({ label, destination }, i) => (
            <GuideLink key={i} destination={destination} follow={follow}>
              {label}
            </GuideLink>
          ))}
          {!results.length && <p role="status">No matching links</p>}
        </div>
      </div>
    </dialog>
  );
}
