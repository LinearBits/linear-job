import { apiUrl } from '@linearbits/shared/api/request';
import { APPLY_EYEBROW } from '../applyUi';
import type { AIApplyScreenshot } from './aiApplyApi';
import { stepTime } from './aiApplyHelpers';

const SCREENSHOT_ROUTE = /^\/api\/jobs\/ai-apply\/runs\/[\w-]+\/screenshots\/[\w-]+$/;

const KIND_LABEL: Record<AIApplyScreenshot['kind'], string> = {
  review: 'Before Submit',
  confirmation: 'Confirmation',
};

/** Only captures served by the run's own session route are shown. */
export function screenshotSrc(shot: Pick<AIApplyScreenshot, 'url'>): string | null {
  return SCREENSHOT_ROUTE.test(shot.url) ? apiUrl(shot.url) : null;
}

/**
 * The pages the runner captured for a run: the filled form before Submit and
 * the employer's confirmation. Each opens full size in a new tab.
 */
export function AIApplyRunScreenshots({
  shots,
}: {
  shots: readonly AIApplyScreenshot[] | undefined;
}) {
  const shown = (shots ?? [])
    .map((shot) => ({ shot, src: screenshotSrc(shot) }))
    .filter((item): item is { shot: AIApplyScreenshot; src: string } => item.src !== null);
  if (shown.length === 0) return null;
  return (
    <section aria-label="Page captures" className="flex flex-col gap-2">
      <h4 className={APPLY_EYEBROW}>
        Page captures <span className="tabular-nums">· {shown.length}</span>
      </h4>
      <ul className="grid grid-cols-2 gap-2">
        {shown.map(({ shot, src }) => {
          const label = `${KIND_LABEL[shot.kind] ?? 'Page'} · ${stepTime(shot.capturedAt)}`;
          return (
            <li key={shot.id} className="min-w-0">
              <a
                href={src}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${label} full size`}
                className="group flex flex-col gap-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jh-glow)]"
              >
                <img
                  src={src}
                  alt={`${KIND_LABEL[shot.kind] ?? 'Page'} capture`}
                  loading="lazy"
                  className="aspect-[4/3] w-full rounded-lg border border-[var(--jobs-hairline)] bg-[var(--jobs-muted-fill)] object-cover object-top transition group-hover:border-edge2"
                />
                <span className="truncate text-[11px] text-ink3">{label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
