import { LockKeyholeIcon } from 'lucide-react';
import { EmptyStatePresentational } from '@linearbits/sdk/ui';

const CORRESPONDENCE_HINT =
  'Messages, interview requests, and booking links stay hidden while you view an account as its member.';

const SURFACES = {
  inbox: { title: 'This member’s inbox is private', hint: CORRESPONDENCE_HINT },
  interviews: { title: 'This member’s interview requests are private', hint: CORRESPONDENCE_HINT },
  scheduler: { title: 'This member’s scheduler is private', hint: CORRESPONDENCE_HINT },
  aiApply: {
    title: 'This member’s AI Apply is private',
    hint: 'Employer-site passwords, application runs, and actions that send applications or spend credits stay closed while you view an account as its member.',
  },
} as const;

export type PrivateSurface = keyof typeof SURFACES;

/** What an impersonating admin sees in place of a member's private surface. */
export function PrivateSurfaceNotice({ surface }: { surface: PrivateSurface }) {
  const { title, hint } = SURFACES[surface];
  return (
    <div className="grid flex-1 place-items-center p-6" role="status">
      <EmptyStatePresentational
        icon={<LockKeyholeIcon aria-hidden="true" />}
        title={title}
        description={hint}
        className="w-full max-w-lg"
      />
    </div>
  );
}
