import type { SVGProps } from 'react';

export interface InboxIconProps extends SVGProps<SVGSVGElement> {
  className?: string;
  size?: number | string;
}

/**
 * Editorial World-Class Iconography for LinearBits Inbox & AI Apply.
 * Designed with precise geometric lines, balanced visual weights, and dual-tone accents.
 */

/** Golden/emerald offer seal with laurel crest */
export function InboxOfferIcon({ className = 'h-4 w-4', size, ...props }: InboxIconProps) {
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
      <path d="M12 2l2.4 4.8 5.3.8-3.8 3.7.9 5.3-4.8-2.5-4.8 2.5.9-5.3-3.8-3.7 5.3-.8L12 2z" />
      <path d="M8.2 16.5L7 22l5-3 5 3-1.2-5.5" strokeWidth={1.5} opacity={0.7} />
      <circle cx="12" cy="10" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Precision calendar clock with active interview pulse */
export function InboxInterviewIcon({ className = 'h-4 w-4', size, ...props }: InboxIconProps) {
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
      <rect x="3" y="4" width="18" height="17" rx="3" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" opacity={0.6} />
      <circle cx="12" cy="15.5" r="2.5" />
      <polyline points="12 14.5 12 15.5 13.5 15.5" />
    </svg>
  );
}

/** Recruiter radar badge with direct human connection arc */
export function InboxRecruiterIcon({ className = 'h-4 w-4', size, ...props }: InboxIconProps) {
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
      <circle cx="10" cy="7" r="4" />
      <path d="M3 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" />
      <path d="M17 8a4 4 0 0 1 4 4v1" opacity={0.6} />
      <path d="M19 5a7 7 0 0 1 3 6" opacity={0.4} />
    </svg>
  );
}

/** Smooth automated system reply envelope with sync feedback loop */
export function InboxAutoReplyIcon({ className = 'h-4 w-4', size, ...props }: InboxIconProps) {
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
      <rect x="2" y="5" width="20" height="14" rx="2.5" />
      <polyline points="2.5 6 12 13 21.5 6" opacity={0.7} />
      <path d="M8 12.5l-3 3m14-3l-3 3" opacity={0.4} />
      <circle cx="12" cy="14" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Direct candidate message feather airplane with ascent trail */
export function InboxDirectIcon({ className = 'h-4 w-4', size, ...props }: InboxIconProps) {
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
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  );
}

/** Precision compose feather pen over stationery */
export function InboxComposeIcon({ className = 'h-4 w-4', size, ...props }: InboxIconProps) {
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
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}
