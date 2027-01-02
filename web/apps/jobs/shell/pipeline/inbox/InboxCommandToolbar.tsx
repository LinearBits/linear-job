import type { ReactNode, RefObject } from 'react';
import {
  AtSignIcon,
  CalendarClockIcon,
  CheckCheckIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  KeyboardIcon,
  SearchIcon,
  SparklesIcon,
} from 'lucide-react';
import { apiUrl } from '@linearbits/shared/api/request';
import { JobsCommandRow } from '@jobs/design/components/JobsCommandRow';
import { InboxComposeIcon } from '@jobs/design/components/InboxIcons';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { MenuItem, MenuLabel, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { openJobsTool } from '@jobs/shell/tools/jobsToolsStore';
import type { MailCounts } from './mailActionsApi';
import { MailSettingsMenu } from './MailSettingsMenu';

export function InboxCommandToolbar({
  activeId,
  genuinelyEmpty,
  initialLoading,
  totalUnread,
  counts,
  setupPill,
  searchRef,
  q,
  onSearchChange,
  onSignatureSaved,
  onReadAll,
  onOpenShortcuts,
  applyAddress,
  onCopyAddress,
  onOpenInterviews,
  onOpenCompose,
}: {
  activeId: string | null;
  genuinelyEmpty: boolean;
  initialLoading: boolean;
  totalUnread: number;
  counts: MailCounts;
  setupPill: ReactNode;
  searchRef: RefObject<HTMLInputElement | null>;
  q: string;
  onSearchChange: (next: string) => void;
  onSignatureSaved: (value: string) => void;
  onReadAll: () => void;
  onOpenShortcuts: () => void;
  applyAddress: string;
  onCopyAddress: () => void;
  onOpenInterviews?: (() => void) | undefined;
  onOpenCompose: () => void;
}) {
  return (
    <div className="mx-cmd" data-narrow-hidden={activeId ? '' : undefined}>
      <JobsCommandRow
        title="Inbox"
        hue="sky"
        subtitle={
          genuinelyEmpty || initialLoading
            ? 'Employer messages, replies, and application updates'
            : [
                totalUnread > 0 ? `${totalUnread} unread` : 'All caught up',
                counts.awaiting > 0
                  ? `waiting on ${counts.awaiting} repl${counts.awaiting === 1 ? 'y' : 'ies'}`
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')
        }
        actions={
          <>
            {setupPill}
            {genuinelyEmpty ? null : (
              <label className="relative block min-w-0 max-sm:order-last max-sm:basis-full sm:w-52 2xl:w-64">
                <span id="inbox-search-hint" className="sr-only">
                  Narrow with from:name, tag:interview, is:unread, is:waiting, or in:sent.
                </span>
                <SearchIcon
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
                  aria-hidden
                />
                <input
                  ref={searchRef}
                  id="inbox-search-input"
                  name="inboxSearch"
                  type="search"
                  value={q}
                  onChange={(e) => onSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      if (q) onSearchChange('');
                      else e.currentTarget.blur();
                    }
                  }}
                  placeholder="Search inbox"
                  aria-label="Search inbox"
                  aria-describedby="inbox-search-hint"
                  title="Search mail. Try from:priya, tag:interview, is:unread, is:waiting, in:sent"
                  className="h-8 w-full rounded-[0.625rem] border border-edge bg-panel pl-8 pr-2 text-[length:var(--fs-xs)] text-ink outline-none transition placeholder:text-ink3 focus:border-edge2 focus:ring-2 focus:ring-[var(--jh-glow)]"
                />
              </label>
            )}
            {genuinelyEmpty ? null : <MailSettingsMenu onSignatureSaved={onSignatureSaved} />}
            <MoreMenu className="jobs-cmd-phone-icon">
              {(close) => (
                <>
                  {totalUnread > 0 ? (
                    <MenuItem
                      icon={CheckCheckIcon}
                      label={`Mark all read (${totalUnread})`}
                      hint="Mail, employer messages, and updates"
                      close={close}
                      onClick={onReadAll}
                    />
                  ) : null}
                  <MenuItem
                    icon={SparklesIcon}
                    label="Recruiter SLA insights"
                    hint="Reply debt, urgent interview/offer threads, and response speed"
                    close={close}
                    opensDialog
                    onClick={() => openJobsTool('inbox-sla')}
                  />
                  <MenuItem
                    icon={KeyboardIcon}
                    label="Keyboard shortcuts"
                    hint="Press ? anywhere in the inbox"
                    close={close}
                    opensDialog
                    onClick={onOpenShortcuts}
                  />
                  <MenuLabel>Set up</MenuLabel>
                  {applyAddress ? (
                    <MenuItem
                      icon={CopyIcon}
                      label="Copy apply address"
                      hint={applyAddress}
                      close={close}
                      onClick={onCopyAddress}
                    />
                  ) : null}
                  {setupPill ? null : (
                    <MenuItem
                      icon={AtSignIcon}
                      label="Apply address"
                      hint="Where outside employers’ replies arrive"
                      to={JOBS_PATHS.applyProfile}
                      close={close}
                    />
                  )}
                  <MenuItem
                    icon={FileTextIcon}
                    label="Message templates"
                    hint="Follow-ups, thank-yous, and replies"
                    to={JOBS_PATHS.applyTemplates}
                    close={close}
                  />
                  {onOpenInterviews ? (
                    <MenuItem
                      icon={CalendarClockIcon}
                      label="Interview requests"
                      hint="Found in your mail"
                      close={close}
                      onClick={onOpenInterviews}
                    />
                  ) : null}
                  <MenuItem
                    icon={DownloadIcon}
                    label="Export mail"
                    hint="Every conversation as CSV"
                    href={apiUrl('/api/jobs/mail/export')}
                    download="apply-inbox.csv"
                    close={close}
                  />
                </>
              )}
            </MoreMenu>
            <button
              tabIndex={0}
              type="button"
              onClick={onOpenCompose}
              className="jobs-btn-hue"
              title="Compose (C)"
            >
              <InboxComposeIcon className="h-3.5 w-3.5" />
              <span className="max-sm:sr-only">Compose</span>
            </button>
          </>
        }
      />
    </div>
  );
}
