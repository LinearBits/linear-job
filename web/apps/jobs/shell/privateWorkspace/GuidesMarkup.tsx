import { createElement, type ReactNode } from 'react';
import { ArrowUpRightIcon } from 'lucide-react';
import type { Guide, GuideDestination } from './GuidesData';

// Input is private document data, including arbitrary markup. Keep tag names,
// styling hooks, event handlers, URL policy and controls entirely app-owned.
const tags = new Set([
  'article',
  'aside',
  'b',
  'br',
  'div',
  'em',
  'footer',
  'h1',
  'h2',
  'h3',
  'header',
  'label',
  'li',
  'nav',
  'ol',
  'p',
  'section',
  'small',
  'span',
  'strong',
  'summary',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'ul',
]);
const styles = new Set([
  'actions',
  'bar',
  'bookmarks',
  'cap',
  'chunk',
  'dates',
  'day',
  'entry',
  'fast',
  'fine',
  'grid',
  'group',
  'hub',
  'intro',
  'item',
  'job-status',
  'job-top',
  'kicker',
  'links',
  'over',
  'role',
  'row',
  'sectionCount',
  'setchecks',
  'setlinks',
  'soloGrid',
  'sources',
  'strip',
  'tag',
  'terms',
  'three',
]);

export function GuideLink({
  destination,
  follow,
  children,
  className,
}: {
  destination: GuideDestination | undefined;
  follow: (item: GuideDestination) => void;
  children: ReactNode;
  className?: string | undefined;
}) {
  if (!destination) return <span title="Unavailable in this workspace">{children}</span>;
  if ('url' in destination) {
    return (
      <a
        className={className}
        href={destination.url}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
      >
        {children} <ArrowUpRightIcon aria-hidden size={13} />
      </a>
    );
  }
  return (
    <button tabIndex={0} type="button" className={className} onClick={() => follow(destination)}>
      {children}
    </button>
  );
}

interface MarkupProps {
  guide: Guide;
  panel: Element;
  hidden: Set<Element>;
  counts: Map<Element, number>;
  expanded: Set<Element>;
  toggle: (element: Element) => void;
  follow: (destination: GuideDestination) => void;
  reveal: Element | null;
}

export function GuideMarkup({
  guide,
  panel,
  hidden,
  counts,
  expanded,
  toggle,
  follow,
  reveal,
}: MarkupProps) {
  function render(node: Node, key: number, depth = 0): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE || depth > 40) return null;
    const el = node as Element;
    if (
      hidden.has(el) ||
      el.matches('.filters,[hidden]') ||
      (el.hasAttribute('data-view') && el !== panel)
    )
      return null;
    const tag = el.localName;
    const className =
      Array.from(el.classList)
        .filter((name) => styles.has(name))
        .map((name) => 'jg-' + name)
        .join(' ') || undefined;
    const focus = reveal === el ? { 'data-guide-focus': true, tabIndex: -1 } : {};
    if (tag === 'br') return <br key={key} />;
    if (tag === 'input' && el.getAttribute('type') === 'checkbox') {
      return (
        <input
          key={key}
          type="checkbox"
          autoComplete="off"
          defaultChecked={el.hasAttribute('checked')}
        />
      );
    }
    if (tag !== 'a' && tag !== 'details' && !tags.has(tag)) return null;
    const children = Array.from(el.childNodes, (child, i) => render(child, i, depth + 1));
    if (tag === 'a') {
      return (
        <GuideLink
          key={key}
          className={className}
          destination={guide.links.get(el)}
          follow={follow}
        >
          {children}
        </GuideLink>
      );
    }
    if (tag === 'details') {
      return (
        <details key={key} className={className} open={expanded.has(el)} {...focus}>
          {children}
        </details>
      );
    }
    if (tag === 'summary' && el.parentElement?.localName === 'details') {
      const details = el.parentElement;
      return (
        <summary
          key={key}
          onClick={(event) => {
            event.preventDefault();
            toggle(details);
          }}
        >
          {children}
        </summary>
      );
    }
    if (el.matches('.sectionCount')) {
      const group = el.closest('details');
      return (
        <span key={key} className="jg-sectionCount">
          {(group && counts.get(group)) ?? children}
        </span>
      );
    }
    if (tag === 'table') {
      return (
        <div key={key} className="jg-table">
          <table>{children}</table>
        </div>
      );
    }
    if (el.matches('.dates') && guide.sectionLabel) {
      return (
        <details key={key} className="jg-index" open>
          <summary>{guide.sectionLabel}</summary>
          <div className={className}>{children}</div>
        </details>
      );
    }
    // Keep document headings subordinate to the workspace heading and avoid
    // adding extra page-level landmarks to the host shell.
    const name = tag === 'h1' ? 'h2' : ['header', 'footer'].includes(tag) ? 'div' : tag;
    return createElement(name, { key, className, ...focus }, children);
  }
  return (
    <div className={guide.body.matches('.bookmarks') ? 'jg-bookmarks' : 'jg-content'}>
      {Array.from(guide.body.childNodes, (child, i) => render(child, i))}
    </div>
  );
}
