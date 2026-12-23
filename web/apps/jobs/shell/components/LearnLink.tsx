import type { AnchorHTMLAttributes, MouseEvent } from 'react';
import { useOptionalWorkspaceNavigation } from '@/shell/jobsHostSeam';

type LearnLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

function opensElsewhere(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/**
 * A link out of the Jobs router to another Learn page. A plain click navigates
 * in place through Learn's own URL state; modified clicks keep the real href so
 * a new tab or window still works. Outside Learn's shell it is a plain link.
 */
export function LearnLink({ href, onClick, target, ...rest }: LearnLinkProps) {
  const navigation = useOptionalWorkspaceNavigation();
  return (
    <a
      {...rest}
      href={href}
      target={target}
      onClick={(event) => {
        onClick?.(event);
        if (!navigation || event.defaultPrevented || target || opensElsewhere(event)) return;
        event.preventDefault();
        navigation.navigateToAppUrl(href);
      }}
    />
  );
}
