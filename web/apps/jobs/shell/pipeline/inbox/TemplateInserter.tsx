import { Suspense, lazy, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { ChevronDownIcon, LayoutTemplateIcon } from 'lucide-react';
import type {
  InsertRequest,
  WritingInsertProps,
} from '@jobs/shell/apply/templates/WritingInsertPanel';
import '../playCards.css';

export type { InsertRequest };

// The library holds a few hundred texts; reading mail should not wait for them.
const WritingInsertPanel = lazy(() =>
  import('@jobs/shell/apply/templates/WritingInsertPanel').then((module) => ({
    default: module.WritingInsertPanel,
  })),
);

/**
 * The first name to greet, only when the sender looks like a person: the
 * name's first word appears in their address ("Priya Shah" <priya@…>), so a
 * "Hooli Assessments" <assess@…> mailbox never becomes "Hi Hooli".
 */
export function recipientFirstName(name: string | undefined, address: string | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  const local = (address ?? '').split('@')[0]?.toLowerCase() ?? '';
  const key = first.toLowerCase().replace(/[^a-z]/g, '');
  return key.length >= 2 && local.includes(key) ? first : '';
}

/**
 * The Templates button of a composer, with the shared writing library behind it.
 * The composer holds `request`, so its own shortcuts can open one template.
 */
export function TemplateInserter({
  request,
  onRequest,
  ...insert
}: WritingInsertProps & {
  readonly request: InsertRequest | null;
  readonly onRequest: Dispatch<SetStateAction<InsertRequest | null>>;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuOpen = request?.kind === 'menu';
  const wasOpen = useRef(false);

  // The menu item that opened a dialog is gone when it closes; do not lose the keyboard's place.
  useEffect(() => {
    if (request) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const { activeElement } = document;
    if (!activeElement || activeElement === document.body) triggerRef.current?.focus();
  }, [request]);
  return (
    <div
      className="relative inline-block text-start"
      onKeyDown={(event) => {
        // Handled here so the inbox (close conversation) and the compose dialog (close) leave Escape alone.
        if (!menuOpen || event.key !== 'Escape') return;
        event.preventDefault();
        onRequest(null);
        triggerRef.current?.focus();
      }}
    >
      <button
        tabIndex={0}
        ref={triggerRef}
        type="button"
        onClick={() => onRequest(menuOpen ? null : { kind: 'menu' })}
        className="jobs-btn-soft"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label="Insert template"
      >
        <LayoutTemplateIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
        <span aria-hidden>Templates</span>
        <ChevronDownIcon className="h-3 w-3 text-ink3" aria-hidden />
      </button>
      {request ? (
        <Suspense
          fallback={
            <span role="status" className="text-[12px] text-ink3">
              Loading templates…
            </span>
          }
        >
          <WritingInsertPanel request={request} onRequest={onRequest} {...insert} />
        </Suspense>
      ) : null}
    </div>
  );
}
