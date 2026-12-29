import { createContext, useContext, type ReactNode } from 'react';
import { VOCABULARY_FINDER, type TermFinder } from './terms';
import { canonicalSkill, type EntityTextSpan } from './vocabulary';

/** The terms of the résumé being drawn. {@link ResumeInsightLayer} provides them. */
export const TermFinderContext = createContext<TermFinder>(VOCABULARY_FINDER);

/**
 * An inert mark over one explainable term. It carries no handlers: the layer
 * around the résumé listens for all of them and reads `data-entity-key`.
 */
function EntityMark({
  kind,
  entityKey,
  children,
}: {
  kind: EntityTextSpan['kind'];
  entityKey: string;
  children: ReactNode;
}) {
  return (
    <span
      data-entity={kind}
      data-entity-key={entityKey}
      tabIndex={0}
      role="button"
      aria-haspopup="dialog"
      aria-expanded={false}
      className="resume-entity"
    >
      {children}
    </span>
  );
}

/** A job title, marked only where the layer around the résumé explains titles. */
export function InsightTitle({ title }: { title: string }) {
  const { titles } = useContext(TermFinderContext);
  if (!titles) return <>{title}</>;
  return (
    <EntityMark kind="title" entityKey={title}>
      {title}
    </EntityMark>
  );
}

// "Go, Python", "AWS and GCP", "React/Redux": neighbors like these read as one
// cluster, while each skill stays its own target.
const CLUSTER_GAP_RE = /^(?:\s*,\s*|\s+(?:and|&|\+)\s+|\s*\/\s*|\s+)$/i;
const CLUSTER_GAP_MAX = 8;

function clusterSpans(text: string, spans: EntityTextSpan[]): EntityTextSpan[][] {
  const clusters: EntityTextSpan[][] = [];
  for (const span of spans) {
    const cluster = clusters.at(-1);
    const previous = cluster?.at(-1);
    if (
      cluster &&
      previous?.kind === 'skill' &&
      span.kind === 'skill' &&
      span.start - previous.end <= CLUSTER_GAP_MAX &&
      CLUSTER_GAP_RE.test(text.slice(previous.end, span.start))
    ) {
      cluster.push(span);
    } else {
      clusters.push([span]);
    }
  }
  return clusters;
}

/**
 * Résumé text with its explainable terms marked. `whole` is for a skills-list
 * entry: a name nothing recognizes is still one mark, because where the résumé
 * uses it is worth showing.
 */
export function InsightText({ text, whole = false }: { text: string; whole?: boolean }) {
  const finder = useContext(TermFinderContext);
  if (!text) return null;
  const spans = finder.find(text);
  if (spans.length === 0) {
    if (!whole) return <>{text}</>;
    return (
      <EntityMark kind="skill" entityKey={canonicalSkill(text) ?? text}>
        {text}
      </EntityMark>
    );
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const cluster of clusterSpans(text, spans)) {
    const start = cluster[0]!.start;
    if (start > cursor) parts.push(text.slice(cursor, start));
    cursor = start;
    const inner: ReactNode[] = [];
    for (const span of cluster) {
      if (span.start > cursor) inner.push(text.slice(cursor, span.start));
      inner.push(
        <EntityMark key={span.start} kind={span.kind} entityKey={span.key}>
          {text.slice(span.start, span.end)}
        </EntityMark>,
      );
      cursor = span.end;
    }
    if (cluster.length === 1) parts.push(...inner);
    else {
      parts.push(
        <span key={`cluster-${start}`} className="resume-entity-group">
          {inner}
        </span>,
      );
    }
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}
