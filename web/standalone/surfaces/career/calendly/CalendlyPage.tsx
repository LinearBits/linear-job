import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarIcon, CopyIcon, ExternalLinkIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@linearbits/shared/ui/formControls';
import { createEventType, deleteEventType, listEventTypes } from '@/platform/api/calendlyApi';
import { publicBookingUrl, durationLabel } from './calendlyUi';
import { useKeyedCopyFeedback } from '../../../hooks/useCopyFeedback';

export function CalendlyPage({ embedded = false }: { embedded?: boolean }) {
  const { copiedKey, copy } = useKeyedCopyFeedback<string>();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('30-Minute Screening Call');
  const query = useQuery({
    queryKey: ['calendly', 'event-types'],
    queryFn: () => listEventTypes(),
  });

  const handleCreate = async () => {
    setCreating(true);
    await createEventType({
      title: title.trim() || '30-Minute Call',
      durationMinutes: 30,
      kind: 'interview',
    }).catch(() => null);
    setCreating(false);
    void query.refetch();
  };

  const handleDelete = async (id: string) => {
    await deleteEventType(id);
    void query.refetch();
  };

  const items = query.data ?? [];

  return (
    <div className={embedded ? 'space-y-4' : 'mx-auto max-w-4xl space-y-5 p-6'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarIcon className="size-4 text-accent" />
          <h2 className="text-base font-semibold text-foreground">Scheduling links</h2>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            aria-label="New link title"
            className="h-8 rounded-md border border-border-default bg-surface-200 px-2.5 text-xs text-foreground"
          />
          <Button type="button" size="sm" disabled={creating} onClick={() => void handleCreate()}>
            <PlusIcon className="mr-1.5 size-3.5" />
            Create link
          </Button>
        </div>
      </div>

      {query.isLoading ? (
        <p className="text-xs text-foreground-light">Loading booking links…</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-border-default bg-surface-100 p-4 text-xs text-foreground-light">
          No scheduling links yet. Create one above to share availability with candidates or
          recruiters.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((item) => {
            const url = publicBookingUrl(item.publicToken);
            return (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-3 rounded-lg border border-border-default bg-surface-100 p-4"
              >
                <div>
                  <div className="font-semibold text-sm text-foreground">{item.title}</div>
                  <div className="text-xs text-foreground-light">
                    {durationLabel(item.durationMinutes)}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void copy(item.id, url)}
                    >
                      <CopyIcon className="mr-1 size-3" />
                      {copiedKey === item.id ? 'Copied' : 'Copy link'}
                    </Button>
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center rounded-md border border-border-default px-2 text-xs text-foreground-light hover:text-foreground"
                      title="Open booking page"
                    >
                      <ExternalLinkIcon className="size-3.5" />
                    </a>
                  </div>
                  <button
                    tabIndex={0}
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    className="rounded p-1.5 text-foreground-light hover:bg-surface-200 hover:text-bad"
                    aria-label={`Delete ${item.title}`}
                  >
                    <Trash2Icon className="size-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
