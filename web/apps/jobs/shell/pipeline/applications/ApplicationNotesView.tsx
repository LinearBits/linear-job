import { useId, useState, type ReactNode } from 'react';
import {
  ArrowUpRightIcon,
  BadgeCheckIcon,
  BriefcaseIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  GlobeIcon,
  MailIcon,
  PaperclipIcon,
  UserRoundIcon,
  VideoIcon,
  type LucideIcon,
} from 'lucide-react';
import { useToast } from '@linearbits/shared/ui/toast';
import {
  proseLength,
  type NoteBlock,
  type NoteLink,
  type NoteLinkKind,
  type NoteToken,
} from './applicationNotes';

const KIND_ICON: Record<NoteLinkKind, LucideIcon> = {
  posting: BriefcaseIcon,
  meeting: VideoIcon,
  credential: BadgeCheckIcon,
  document: FileTextIcon,
  profile: UserRoundIcon,
  link: GlobeIcon,
};

function readablePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** The links an application carries: the tracked listing first, then each one its notes mention. */
export function ApplicationLinkList({ links }: { links: readonly NoteLink[] }) {
  const { push } = useToast();
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (link: NoteLink) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(link.href);
      setCopied(link.href);
      push('Link copied.', 'good');
      window.setTimeout(() => setCopied((value) => (value === link.href ? null : value)), 1600);
    } catch {
      push('Could not copy the link.', 'bad');
    }
  };

  return (
    <ul className="ad-links">
      {links.map((link) => {
        const Icon = KIND_ICON[link.kind];
        return (
          <li key={link.href} className="ad-link">
            <a
              className="ad-link__main"
              href={link.href}
              target="_blank"
              rel="noreferrer noopener"
              title={link.href}
            >
              <span className="ad-link__icon" aria-hidden>
                <Icon />
              </span>
              <span className="ad-link__text">
                <span className="ad-link__label">
                  <span>{link.label}</span>
                  {link.listing ? <span className="jobs-tag">Tracked listing</span> : null}
                </span>
                <span className="ad-link__url">
                  <b>{link.host}</b>
                  {readablePath(link.path)}
                </span>
              </span>
              <ArrowUpRightIcon className="ml-auto size-3.5 shrink-0 text-ink3" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            <button
              tabIndex={0}
              type="button"
              className="ad-link__action"
              aria-label={`Copy link: ${link.label}`}
              title="Copy link"
              onClick={() => void copy(link)}
            >
              {copied === link.href ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Prose usually names the link right before it, so the chip says what it is instead. */
function chipText(link: NoteLink): string {
  if (link.siteLabel !== link.host) return link.siteLabel;
  const path = readablePath(link.path);
  return path.length > 28 ? `${link.host}${path.slice(0, 26)}…` : `${link.host}${path}`;
}

function renderToken(token: NoteToken, index: number): ReactNode {
  switch (token.type) {
    case 'text':
      return token.text;
    case 'label':
      return (
        <span key={index} className="ad-note-label">
          {token.text}:{' '}
        </span>
      );
    case 'link': {
      const Icon = KIND_ICON[token.link.kind];
      return (
        <a
          key={index}
          className="ad-chip"
          href={token.link.href}
          target="_blank"
          rel="noreferrer noopener"
          title={token.link.href}
        >
          <Icon aria-hidden />
          <span>{chipText(token.link)}</span>
        </a>
      );
    }
    case 'email':
      return (
        <a key={index} className="ad-chip" href={`mailto:${token.address}`}>
          <MailIcon aria-hidden />
          <span>{token.address}</span>
        </a>
      );
    case 'file':
      return (
        <span key={index} className="ad-chip" data-kind="file" title="File named in your notes">
          <PaperclipIcon aria-hidden />
          <span>{token.name}</span>
        </span>
      );
  }
}

function entryWhen(iso: string): string {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Saved notes as prose: links, e-mail addresses and file names become chips; long notes fold. */
export function NotesReader({ blocks }: { blocks: readonly NoteBlock[] }) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const size = proseLength(blocks);
  const long = size.chars > 640 || size.lines > 9;
  const folded = long && !expanded;

  return (
    <>
      <div id={id} className="ad-notes" data-folded={folded ? '' : undefined}>
        {blocks.map((block, blockIndex) => (
          <div key={blockIndex} className="ad-note-block" data-dated={block.at ? '' : undefined}>
            {block.at ? (
              <time dateTime={block.at} className="ad-note-block__when">
                {entryWhen(block.at)}
              </time>
            ) : null}
            {block.lines.map((line, lineIndex) => (
              <p
                key={lineIndex}
                className="ad-note-line"
                data-bullet={line.bullet ? '' : undefined}
              >
                {line.tokens.map(renderToken)}
              </p>
            ))}
          </div>
        ))}
      </div>
      {long ? (
        <button
          tabIndex={0}
          type="button"
          className="jobs-btn-soft justify-self-start text-xs"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? 'Show less' : 'Show all notes'}
        </button>
      ) : null}
    </>
  );
}
