import type { ReactNode, RefObject } from 'react';
import { Loader2Icon } from 'lucide-react';
import {
  DataInput,
  FormCard,
  PageSectionContent,
  PageSectionAside,
  PageSectionDescription,
  PageSectionMeta,
  PageSectionSummary,
  PageSectionTitle,
} from '@linearbits/sdk/ui';
import { useToast } from '@linearbits/shared/ui/toast';

/**
 * One compact settings section: a small icon and title, an optional one-line
 * note, and the section's own quiet actions on the right.
 */
export function SettingsCard({
  id,
  icon,
  sectionRef,
  title,
  lede,
  action,
  children,
}: {
  id: string;
  sectionRef?: RefObject<HTMLElement | null>;
  icon: ReactNode;
  title: string;
  lede?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      ref={sectionRef}
      id={id}
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      className="min-w-0 scroll-mt-3 rounded-[var(--radius)] outline-offset-4 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <FormCard className="flex flex-col gap-3 rounded-[var(--jobs-radius-card,var(--card-radius,var(--radius)))] border-border-default bg-surface-100 p-4">
        <PageSectionMeta>
          <div className="flex min-w-0 items-start gap-2">
            <span aria-hidden className="mt-0.5 shrink-0 text-ink3 [&_svg]:size-3.5">
              {icon}
            </span>
            <PageSectionSummary>
              <PageSectionTitle id={`${id}-title`} className="text-[length:var(--fs-sm)] leading-5">
                {title}
              </PageSectionTitle>
              {lede && (
                <PageSectionDescription className="leading-snug">{lede}</PageSectionDescription>
              )}
            </PageSectionSummary>
          </div>
          {action && <PageSectionAside className="max-w-full">{action}</PageSectionAside>}
        </PageSectionMeta>
        {children && (
          <PageSectionContent className="flex flex-col gap-3">{children}</PageSectionContent>
        )}
      </FormCard>
    </section>
  );
}

/** A card's own loading line: a small spinner and what is loading, announced politely. */
export function LoadingLine({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="inline-flex items-center gap-2 text-[length:var(--fs-xs)] text-ink3"
    >
      <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      {children}
    </p>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const { push: toast } = useToast();
  return (
    <DataInput
      readOnly
      mono
      copy
      aria-label={label}
      value={value}
      onCopied={() => toast(`${label} copied.`, 'info')}
    />
  );
}
