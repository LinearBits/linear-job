import { Suspense, useEffect, type ComponentProps } from 'react';
import { Loader2Icon } from 'lucide-react';
import { afterRoutePaint } from '@/lib/runtime/afterRoutePaint';
import { preloadableLazy } from '@/shell/preloadableLazy';
import type { ResumeEditor } from './ResumeEditor';

const LazyEditor = preloadableLazy<ComponentProps<typeof ResumeEditor>>(() =>
  import('./ResumeEditor').then((m) => m.ResumeEditor),
);

export function preloadResumeEditor(): void {
  void LazyEditor.preload();
}

/** Fetch the editor at once when a résumé is being opened, else once the library is idle. */
export function useResumeEditorPreload(opening: boolean): void {
  useEffect(() => {
    if (opening) {
      preloadResumeEditor();
      return;
    }
    return afterRoutePaint(preloadResumeEditor);
  }, [opening]);
}

export function ResumeStudioLoader({
  label,
  headingLevel = 'p',
}: {
  label: string;
  headingLevel?: 'h1' | 'p';
}) {
  const Heading = headingLevel;
  return (
    <div
      className="flex flex-1 flex-col items-center justify-center gap-3 text-center"
      role="status"
    >
      <div className="resume-loader">
        <Loader2Icon className="h-6 w-6 animate-spin" aria-hidden />
      </div>
      <Heading className="text-sm font-medium text-ink2">{label}</Heading>
    </div>
  );
}

/** The résumé studio's editor. Its code loads apart from the library's. */
export function ResumeEditorPanel(props: ComponentProps<typeof ResumeEditor>) {
  return (
    <Suspense fallback={<ResumeStudioLoader headingLevel="h1" label="Opening résumé…" />}>
      <LazyEditor {...props} />
    </Suspense>
  );
}
