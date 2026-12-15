import type { SVGProps } from 'react';

export interface ModeIconProps extends SVGProps<SVGSVGElement> {
  className?: string;
  size?: number | string;
}

/**
 * Editorial World-Class Iconography for AI Apply Modes:
 * - Hybrid Mode: Human review handoff with AI automated execution
 * - Automatic Mode: Full autonomous matching and application dispatch
 * - Manual Mode: Hand-selected candidate curated queue
 */

/** Interlocking human-AI symbiosis: Spark + Approval Shield */
export function HybridModeIcon({ className = 'h-5 w-5', size, ...props }: ModeIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3.5 18a5.5 5.5 0 0 1 11 0" />
      <path d="M17 12l2.5-4 2.5 4" strokeWidth={1.5} opacity={0.6} />
      <path d="M19.5 8v8" strokeWidth={1.5} />
      <circle cx="19.5" cy="18" r="2.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Autonomous turbo jet / velocity lightning spark */
export function AutomaticModeIcon({ className = 'h-5 w-5', size, ...props }: ModeIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}

/** Precision target with manual selection pointer */
export function ManualModeIcon({ className = 'h-5 w-5', size, ...props }: ModeIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3.5" />
      <line x1="12" y1="2" x2="12" y2="5" />
      <line x1="12" y1="19" x2="12" y2="22" />
      <line x1="2" y1="12" x2="5" y2="12" />
      <line x1="19" y1="12" x2="22" y2="12" />
    </svg>
  );
}
