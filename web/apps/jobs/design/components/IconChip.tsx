import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { JobsHue } from '../jobsHue';

const ICON_SIZE = {
  xs: 'h-3 w-3',
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
  lg: 'h-5 w-5',
} as const;

/**
 * A rounded, hue-tinted tile around an icon: the marker beside card titles,
 * dialog headers, and stats. Inherits the surrounding hue unless given one.
 */
export function IconChip({
  icon: Icon,
  hue,
  size = 'sm',
  solid = false,
  className,
}: {
  icon: LucideIcon;
  hue?: JobsHue | undefined;
  size?: keyof typeof ICON_SIZE;
  solid?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-hue={hue}
      data-size={size}
      data-solid={solid || undefined}
      className={cn('jobs-icon-chip', className)}
    >
      <Icon className={ICON_SIZE[size]} strokeWidth={2.1} />
    </span>
  );
}
