import type { ReactNode } from 'react';
import { FileText, LockKeyhole, Sparkles } from 'lucide-react';
import { chromeText, cn, PageStack } from '@linearbits/sdk/ui';

const note = cn(chromeText.xs, 'flex items-center justify-center gap-1.5 text-center text-ink3');

/** The first screen: a short promise, the intake (children), the model choice, and privacy notes. */
export function ParserLanding({
  modelPicker,
  children,
}: {
  readonly modelPicker: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <PageStack className="mx-auto w-full max-w-3xl">
      <div className="pt-2 text-center">
        <span
          className={cn(
            chromeText.xs,
            'inline-flex items-center gap-1 rounded-full bg-[var(--eh-soft-2)] px-2 py-0.5 font-semibold text-[var(--eh-ink)]',
          )}
        >
          <Sparkles aria-hidden="true" className="size-3.5" />
          In-browser analysis
        </span>
        <h2 className="erp-hero__title mt-2 text-[1.5rem] leading-tight font-semibold">
          See what the parser finds in your résumé
        </h2>
        <p className={cn(chromeText.sm, 'mt-1 text-ink2')}>
          Choose a file or paste your text to review your experience, education, and skills.
        </p>
      </div>
      {children}
      <div className="flex justify-center">{modelPicker}</div>
      <PageStack tight>
        <p className={note}>
          <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0" />
          Your file stays in this browser tab during analysis.
        </p>
        <p className={note}>
          <FileText aria-hidden="true" className="size-3.5 shrink-0" />
          Use a PDF with selectable text. Convert .doc files to .docx first.
        </p>
      </PageStack>
    </PageStack>
  );
}
