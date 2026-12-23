import { useEffect, useRef, useState } from 'react';
import { SparklesIcon, ChevronDownIcon } from 'lucide-react';
import '../playCards.css';
import {
  InboxOfferIcon,
  InboxInterviewIcon,
  InboxRecruiterIcon,
  InboxAutoReplyIcon,
} from '@jobs/design/components/InboxIcons';

export interface QuickTemplate {
  id: string;
  category: 'follow_up' | 'interview' | 'offer' | 'outreach';
  title: string;
  subject?: string;
  body: string;
}

const INBOX_QUICK_TEMPLATES: readonly QuickTemplate[] = [
  {
    id: 'follow-up-checkin',
    category: 'follow_up',
    title: 'Application status follow-up',
    subject: 'Following up on my application',
    body: `Hi [Name],\n\nI hope you're having a great week. I wanted to follow up on my recent application and reaffirm my strong interest in the role. My experience lines up closely with what the team is looking for, and I'd love the chance to discuss how I can contribute.\n\nPlease let me know if there's any additional information or work samples I can provide.\n\nBest regards,\n[My Name]`,
  },
  {
    id: 'interview-confirm',
    category: 'interview',
    title: 'Confirm interview time',
    subject: 'Confirming interview schedule',
    body: `Hi [Name],\n\nThank you for reaching out! I am writing to confirm our scheduled interview on [Date & Time with Time Zone].\n\nLooking forward to speaking with the team. Please let me know if there is anything specific I should prepare in advance.\n\nThank you,\n[My Name]`,
  },
  {
    id: 'interview-thank-you',
    category: 'interview',
    title: 'Post-interview thank-you',
    subject: 'Thank you for our conversation today',
    body: `Hi [Name],\n\nThank you for taking the time to speak with me today. I really enjoyed learning more about the team's challenges and current priorities.\n\nOur conversation reinforced my enthusiasm for the position. I'm excited about the possibility of bringing my skills to the team.\n\nBest regards,\n[My Name]`,
  },
  {
    id: 'recruiter-outreach-reply',
    category: 'outreach',
    title: 'Reply to a recruiter',
    subject: 'Re: Opportunity discussion',
    body: `Hi [Name],\n\nThank you for reaching out! The opportunity sounds exciting and well-aligned with my experience. I would love to learn more about the team's roadmap and technical scope.\n\nI am available for a brief call on [Available Dates & Times]. Looking forward to connecting.\n\nBest,\n[My Name]`,
  },
  {
    id: 'offer-negotiate',
    category: 'offer',
    title: 'Questions about an offer',
    subject: 'Questions regarding the offer',
    body: `Hi [Name],\n\nThank you so much for extending the offer to join the team! I am thrilled about the opportunity and the team's mission.\n\nAfter reviewing the details, I have a few questions regarding the compensation structure and start date options. Would you have 10-15 minutes this week for a quick call?\n\nThank you again,\n[My Name]`,
  },
];

/**
 * The first name to greet, only when the sender looks like a person: the
 * name's first word appears in their address ("Priya Shah" <priya@…>), so a
 * "Hooli Assessments" <assess@…> mailbox never becomes "Hi Hooli".
 */
export function recipientFirstName(name: string | undefined, address: string | undefined): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  const local = (address ?? '').split('@')[0]?.toLowerCase() ?? '';
  const key = first.toLowerCase().replace(/[^a-z]/g, '');
  return key.length >= 2 && local.includes(key) ? first : '';
}

/** Fills [Name] and [My Name] when known; other placeholders stay for the writer. */
export function fillTemplate(body: string, names: { recipient?: string; sender?: string }): string {
  let out = body;
  const recipient = names.recipient?.trim();
  const sender = names.sender?.trim();
  if (recipient) out = out.replaceAll('[Name]', recipient);
  if (sender) out = out.replaceAll('[My Name]', sender);
  return out;
}

/** Template placeholders still in a draft, e.g. "[Date & Time with Time Zone]". */
export function unfilledPlaceholders(text: string): string[] {
  return [...new Set(text.match(/\[(?:Name|My Name|[A-Z][A-Za-z&]*(?: [A-Za-z&]+)*)\]/g) ?? [])];
}

export function TemplateInserter({
  onSelect,
  variant = 'button',
}: {
  onSelect: (template: QuickTemplate) => void;
  variant?: 'button' | 'toolbar';
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // A keyboard user lands on the first template, not back at the page's top.
  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [open]);

  if (variant === 'toolbar') {
    return (
      <div className="flex flex-wrap items-center gap-1.5 py-1">
        <span className="flex items-center gap-1 text-[length:var(--fs-xs)] text-ink3">
          <SparklesIcon className="h-3 w-3" />
          Quick templates:
        </span>
        {INBOX_QUICK_TEMPLATES.slice(0, 3).map((tpl) => (
          <button
            tabIndex={0}
            key={tpl.id}
            type="button"
            onClick={() => onSelect(tpl)}
            className="jobs-tag"
          >
            {tpl.title}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div
      className="relative inline-block text-left"
      onKeyDown={(event) => {
        // Handled here so the inbox (close conversation) and the compose dialog (close) leave Escape alone.
        if (!open || event.key !== 'Escape') return;
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <button
        tabIndex={0}
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="jobs-btn-soft"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="Insert template"
      >
        <SparklesIcon className="h-3.5 w-3.5 text-ink3" aria-hidden />
        <span aria-hidden>Template</span>
        <ChevronDownIcon className="h-3 w-3 text-ink3" aria-hidden />
      </button>

      {open ? (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="menu"
            aria-label="Quick templates"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                setOpen(false);
              }
            }}
            className="absolute bottom-full left-0 z-50 mb-1 w-72 max-w-[calc(100vw-2rem)] origin-bottom-left rounded-lg border border-[var(--jobs-hairline)] bg-panel shadow-theme-lg focus:outline-none"
          >
            <div className="border-b border-[var(--jobs-hairline)] px-3 py-2">
              <span className="text-[length:var(--fs-xs)] font-medium text-ink3">Templates</span>
            </div>
            <div ref={listRef} className="max-h-72 overflow-y-auto p-1">
              {INBOX_QUICK_TEMPLATES.map((tpl) => (
                <button
                  tabIndex={0}
                  key={tpl.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelect(tpl);
                    setOpen(false);
                  }}
                  className="flex w-full flex-col items-start gap-0.5 rounded-md p-2 text-left transition-colors hover:bg-[var(--jobs-muted-fill)]"
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
                      {tpl.category === 'offer' && (
                        <InboxOfferIcon className="h-3.5 w-3.5 text-good" />
                      )}
                      {tpl.category === 'interview' && (
                        <InboxInterviewIcon className="h-3.5 w-3.5 text-ink3" />
                      )}
                      {tpl.category === 'outreach' && (
                        <InboxRecruiterIcon className="h-3.5 w-3.5 text-ink3" />
                      )}
                      {tpl.category === 'follow_up' && (
                        <InboxAutoReplyIcon className="h-3.5 w-3.5 text-ink3" />
                      )}
                      {tpl.title}
                    </span>
                  </div>
                  {tpl.subject ? (
                    <span className="line-clamp-1 text-[length:var(--fs-xs)] text-ink3">
                      Subject: {tpl.subject}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
