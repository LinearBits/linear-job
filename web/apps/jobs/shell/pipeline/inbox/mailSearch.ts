import type { InboxFolderParam } from '@jobs/jobsPaths';
import { MAIL_LABEL_TEXT } from './mailActionsApi';

/**
 * Inbox search with a few Gmail-style operators:
 *   from:priya        sender name or address
 *   tag:interview     a category (label: and category: work too; the display
 *                     name's first word matches as well: tag:assessment)
 *   is:unread / is:starred / is:snoozed / is:waiting
 *   in:sent / in:archived / in:trash / in:inbox (is:sent and in:unread work too)
 * Quote a value with spaces: from:"priya shah". Everything else is free text.
 */
export interface ParsedMailSearch {
  text: string;
  from: string;
  label: string;
  folder: InboxFolderParam | null;
}

const IS_FOLDERS: Record<string, InboxFolderParam> = {
  unread: 'unread',
  starred: 'starred',
  snoozed: 'snoozed',
  waiting: 'awaiting',
  awaiting: 'awaiting',
  archived: 'archived',
  sent: 'sent',
  trash: 'trash',
  deleted: 'trash',
};

const IN_FOLDERS: Record<string, InboxFolderParam> = {
  inbox: 'inbox',
  unread: 'unread',
  sent: 'sent',
  archive: 'archived',
  archived: 'archived',
  trash: 'trash',
  snoozed: 'snoozed',
  starred: 'starred',
  waiting: 'awaiting',
  awaiting: 'awaiting',
};

function resolveLabel(value: string): string {
  const key = value.toLowerCase().replace(/[\s-]+/g, '_');
  if (key in MAIL_LABEL_TEXT) return key;
  for (const [label, text] of Object.entries(MAIL_LABEL_TEXT)) {
    const words = text.toLowerCase().split(/\s+/);
    if (words[0] === value.toLowerCase() || label.startsWith(key)) return label;
  }
  return '';
}

const TOKEN = /(\w+):(?:"([^"]*)"|(\S+))/g;

export function parseMailSearch(input: string): ParsedMailSearch {
  const out: ParsedMailSearch = { text: '', from: '', label: '', folder: null };
  const rest = input.replace(TOKEN, (whole, rawKey: string, quoted?: string, bare?: string) => {
    const key = rawKey.toLowerCase();
    const value = (quoted ?? bare ?? '').trim();
    if (!value) return whole;
    if (key === 'from') {
      out.from = value;
      return ' ';
    }
    if (key === 'tag' || key === 'label' || key === 'category') {
      const label = resolveLabel(value);
      if (!label) return whole;
      out.label = label;
      return ' ';
    }
    if (key === 'is' && IS_FOLDERS[value.toLowerCase()]) {
      out.folder = IS_FOLDERS[value.toLowerCase()] ?? null;
      return ' ';
    }
    if (key === 'in' && IN_FOLDERS[value.toLowerCase()]) {
      out.folder = IN_FOLDERS[value.toLowerCase()] ?? null;
      return ' ';
    }
    return whole;
  });
  out.text = rest.replace(/\s+/g, ' ').trim();
  return out;
}

/** True when the text uses at least one recognised operator. */
export function hasMailOperators(input: string): boolean {
  const parsed = parseMailSearch(input);
  return Boolean(parsed.from || parsed.label || parsed.folder);
}
