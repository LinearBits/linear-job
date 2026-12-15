import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { chromeText, cn, PageSection } from '@linearbits/sdk/ui';
import type { ParsedResume } from '../lib/types';

/**
 * One titled, foldable profile section. An empty one is left out unless the
 * viewer asked to see what the résumé is missing. The main sections are named
 * page regions; the small supporting cards are not. A section that failed to
 * draw tries again for the next résumé (`resume`).
 */
export function ProfileSection({
  icon,
  title,
  count,
  empty,
  showEmpty,
  resume,
  landmark = true,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly count?: number | undefined;
  readonly empty: boolean;
  readonly showEmpty: boolean;
  readonly resume: ParsedResume;
  readonly landmark?: boolean | undefined;
  readonly children: ReactNode;
}) {
  if (empty && !showEmpty) return null;
  return (
    <PageSection
      icon={icon}
      title={title}
      count={count}
      landmark={landmark}
      resetKeys={[resume]}
      padded
    >
      {empty ? (
        <p className={cn(chromeText.xs, 'text-ink3')}>
          Not found in this résumé. Add it with Edit details.
        </p>
      ) : (
        children
      )}
    </PageSection>
  );
}
