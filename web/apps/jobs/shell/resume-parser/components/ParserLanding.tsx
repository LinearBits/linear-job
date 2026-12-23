import type { ReactNode } from 'react';
import { FileTextIcon, LockKeyholeIcon, SparklesIcon } from 'lucide-react';
import { chromeText, cn, PageStack } from '@linearbits/sdk/ui';

const note = cn(chromeText.xs, 'flex items-center justify-center gap-1.5 text-center text-ink3');

/** The first screen: a short promise, the intake (children), and where the file goes. */
export function ParserLanding({ children }: { readonly children: ReactNode }) {
  return (
    <PageStack className="mx-auto w-full max-w-3xl">
      <div className="pt-2 text-center">
        <span
          className={cn(
            chromeText.xs,
            'inline-flex items-center gap-1 rounded-full bg-[var(--eh-soft-2)] px-2 py-0.5 font-semibold text-[var(--eh-ink)]',
          )}
        >
          <SparklesIcon aria-hidden="true" className="size-3.5" />
          Read by AI
        </span>
        <h2 className="erp-hero__title mt-2 text-[1.5rem] leading-tight font-semibold">
          Turn a résumé into something you can explore
        </h2>
        <p className={cn(chromeText.sm, 'mt-1 text-ink2')}>
          Choose a file or paste the text, then hover over any skill to see what it is and what you
          may be asked.
        </p>
      </div>
      {children}
      <PageStack tight>
        <p className={note}>
          <LockKeyholeIcon aria-hidden="true" className="size-3.5 shrink-0" />
          Your connected AI provider reads the text once. Nothing is saved until you save it.
        </p>
        <p className={note}>
          <FileTextIcon aria-hidden="true" className="size-3.5 shrink-0" />
          Use a PDF with selectable text. Convert .doc files to .docx first.
        </p>
      </PageStack>
    </PageStack>
  );
}
