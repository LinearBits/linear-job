import { Loader2Icon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import type { NetworkContacts } from './useNetworkContacts';

/** How much of the list is on screen, and the next page. */
export function NetworkPager({ network }: { network: NetworkContacts }) {
  const { contacts, summary, hasMore, loadingMore, resetting, loadMore } = network;
  if (!contacts || !summary || contacts.length === 0) return null;
  if (!hasMore && !summary.truncated) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--jobs-hairline)] px-3 py-2 text-[length:var(--fs-xs)] text-ink3">
      <span role="status" className="tabular-nums">
        Showing {contacts.length} of {summary.total}
        {summary.truncated ? ' · Only your 10,000 newest contacts are ranked here.' : ''}
      </span>
      {hasMore ? (
        <Button size="xs" variant="quiet" disabled={loadingMore || resetting} onClick={loadMore}>
          {loadingMore ? <Loader2Icon className="size-3 animate-spin" aria-hidden /> : null}
          Load more
        </Button>
      ) : null}
    </div>
  );
}
