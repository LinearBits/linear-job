// Shared presentational bits for the intel popover cards.

import type { LucideIcon } from 'lucide-react';

export const intelCtaClass =
  'inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[length:var(--fs-xs)] font-medium text-ink2 underline decoration-[color-mix(in_oklab,var(--text-3)_50%,transparent)] underline-offset-2 transition-colors hover:text-ink hover:decoration-current';

export function IntelSectionLabel({ icon: Icon, title }: { icon: LucideIcon; title: string }) {
  return (
    <p className="flex items-center gap-1.5 text-[length:var(--fs-2xs)] font-medium text-ink3">
      <Icon className="h-3 w-3 shrink-0" aria-hidden />
      {title}
    </p>
  );
}
