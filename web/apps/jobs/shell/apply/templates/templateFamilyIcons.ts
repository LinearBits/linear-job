import type { ReactNode } from 'react';
import {
  BriefcaseIcon,
  Building2Icon,
  FileTextIcon,
  ListChecksIcon,
  ScrollTextIcon,
} from 'lucide-react';
import {
  InboxAutoReplyIcon,
  InboxInterviewIcon,
  InboxOfferIcon,
  InboxRecruiterIcon,
} from '@jobs/design/components/InboxIcons';
import type { TemplateFamily } from './jobTemplates';

export type FamilyIcon = (props: { className?: string }) => ReactNode;

export const TEMPLATE_FAMILY_ICONS: Readonly<Record<TemplateFamily, FamilyIcon>> = {
  follow_up: InboxAutoReplyIcon,
  interview: InboxInterviewIcon,
  offer: InboxOfferIcon,
  networking: InboxRecruiterIcon,
  current_job: Building2Icon,
  cover_letter: FileTextIcon,
  answer: ListChecksIcon,
  resume: ScrollTextIcon,
  hiring: BriefcaseIcon,
};
