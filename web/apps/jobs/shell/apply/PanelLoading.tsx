import { Skeleton } from '@linearbits/design/components';

/** First-load placeholder shared by the Auto-apply panels. */
export function PanelLoading({ label }: { label: string }) {
  return (
    <div className="grid w-full gap-3" role="status" aria-label={label}>
      <Skeleton className="h-6 w-1/3" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
