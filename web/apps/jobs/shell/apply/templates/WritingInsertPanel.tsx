import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { BookmarkPlusIcon, LayoutTemplateIcon, StarIcon } from 'lucide-react';
import type { TemplateValues } from '@linearbits/shared/templates';
import type { WritingChannel, WritingPayload } from './jobTemplates';
import { menuTemplates, quickFill } from './quickFill';
import { SaveTemplateDialog } from './SaveTemplateDialog';
import { TEMPLATE_FAMILY_ICONS } from './templateFamilyIcons';
import { useWritingLibrary } from './useWritingLibrary';
import { WritingPickerDialog } from './WritingPickerDialog';

export type InsertRequest =
  | { readonly kind: 'menu' }
  | { readonly kind: 'browse' }
  /** One template, with facts only this request knows, such as how long ago they wrote. */
  | { readonly kind: 'fill'; readonly id: string; readonly known?: TemplateValues | undefined }
  | { readonly kind: 'save' };

export interface WritingInsertProps {
  readonly channel: WritingChannel;
  /** The application's stage: its templates come first. */
  readonly stage?: string | undefined;
  /** Who this is for and from: `role`, `company`, `contact`, `myName`. */
  readonly known: TemplateValues;
  /** Where those come from, such as "From this conversation". */
  readonly contextLabel: string;
  readonly withSubject?: boolean | undefined;
  /** What is written now, to keep as a template. */
  readonly current: () => WritingPayload;
  readonly onInsert: (text: WritingPayload) => void;
}

const ITEM =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-[var(--jobs-muted-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jh-glow)] pointer-coarse:min-h-11';

/** The menu, the full library and "Save as template" behind a composer's Templates button. */
export function WritingInsertPanel({
  request,
  onRequest,
  channel,
  stage,
  known,
  contextLabel,
  withSubject = false,
  current,
  onInsert,
}: WritingInsertProps & {
  readonly request: InsertRequest;
  readonly onRequest: (request: InsertRequest | null) => void;
}): ReactNode {
  const library = useWritingLibrary();
  const menuRef = useRef<HTMLDivElement>(null);
  const items = useMemo(() => menuTemplates(library, channel, stage), [channel, library, stage]);
  const isMenu = request.kind === 'menu';

  // A keyboard user lands on the first template, not back at the page's top.
  useEffect(() => {
    if (isMenu) menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [isMenu]);

  if (request.kind === 'save') {
    return (
      <SaveTemplateDialog
        library={library}
        onClose={() => onRequest(null)}
        seed={{
          family: channel === 'outreach' ? 'networking' : 'follow_up',
          payload: current(),
          known,
        }}
      />
    );
  }

  if (!isMenu) {
    return (
      <WritingPickerDialog
        channel={channel}
        stage={stage}
        known={request.kind === 'fill' ? { ...known, ...request.known } : known}
        contextLabel={contextLabel}
        withSubject={withSubject}
        library={library}
        initialId={request.kind === 'fill' ? request.id : null}
        onInsert={onInsert}
        onClose={() => onRequest(null)}
      />
    );
  }

  const written = current().body.trim() !== '';
  return (
    <>
      <div
        className="fixed inset-0 z-[var(--z-dropdown,60)]"
        onClick={() => onRequest(null)}
        aria-hidden="true"
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label="Templates"
        className="absolute bottom-full start-0 z-[var(--z-popover,400)] mb-1 flex max-h-[min(26rem,60dvh)] w-80 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto overscroll-contain rounded-lg border border-[var(--jobs-hairline)] bg-panel p-1 shadow-theme-lg focus:outline-none"
      >
        {items.map((template) => {
          const Icon = TEMPLATE_FAMILY_ICONS[template.family];
          return (
            <button
              key={template.id}
              type="button"
              tabIndex={0}
              role="menuitem"
              className={ITEM}
              onClick={() => {
                const { payload, complete } = quickFill(template, known);
                if (!complete) {
                  onRequest({ kind: 'fill', id: template.id });
                  return;
                }
                library.used(template);
                onInsert(payload);
                onRequest(null);
              }}
            >
              <Icon className="size-3.5 shrink-0 text-ink3" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px] font-medium text-ink">{template.title}</span>
                <span className="truncate text-[12px] text-ink3">
                  {template.own ? 'Yours' : template.description}
                </span>
              </span>
              {library.stars.has(template.id) ? (
                <StarIcon className="size-3 shrink-0 fill-current text-warn" aria-label="Starred" />
              ) : null}
            </button>
          );
        })}
        <div className="mt-1 border-t border-[var(--jobs-hairline)] pt-1">
          <button
            type="button"
            tabIndex={0}
            role="menuitem"
            className={ITEM}
            onClick={() => onRequest({ kind: 'browse' })}
          >
            <LayoutTemplateIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
            <span className="text-[13px] text-ink">All templates…</span>
          </button>
          {written ? (
            <button
              type="button"
              tabIndex={0}
              role="menuitem"
              className={ITEM}
              onClick={() => onRequest({ kind: 'save' })}
            >
              <BookmarkPlusIcon className="size-3.5 shrink-0 text-ink3" aria-hidden />
              <span className="text-[13px] text-ink">Save this message as a template</span>
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
