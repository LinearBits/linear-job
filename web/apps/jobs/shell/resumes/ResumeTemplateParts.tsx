import {
  Children,
  isValidElement,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  canonicalSkill,
  findEntitySpans,
  findSkillSpans,
  type EntityTextSpan,
} from '@jobs/shell/jobs/data/skillSpans';
import { tidyResumeText } from '@/platform/api/resumesApi';
import type { ResumeMapping, ResumeSectionId } from './data/resumesApi';
import {
  resumeTargetKey,
  type ResumeEditTarget,
  type ResumeFieldPath,
  type ResumeTemplateEditor,
} from './customize/editorModel';
import { catalogTemplate } from './templates/templateCatalog';
import {
  catalogTemplateLook,
  originalPageLook,
  type TemplatePageLook,
} from './templates/templateLook';

/**
 * Every template draws through the same neutral markup; faces, sizes, colours
 * and structure come from its look (`--rs-*` / `--rt-*` and data-rt-*).
 * Colours are plain hex so html2canvas-style captures keep them.
 */
export const BASE_THEME = {
  root: 'text-[10.5pt] leading-snug',
  header: 'pb-1 mb-3',
  name: 'font-bold leading-tight',
  headline: 'mt-1 font-semibold',
  tagline: 'mt-0.5',
  contact: 'mt-1',
  links: '',
  sectionMb: 'mb-3',
  sectionTitle: 'leading-tight pb-0.5 mb-1',
  role: 'font-bold',
  company: '',
  dates: '',
} as const;

/** The look one template gives one résumé. */
export function resumeTemplateLook(
  templateId: string,
  presentation: ResumeMapping['presentation'],
): TemplatePageLook {
  const spec = templateId === 'original' ? undefined : catalogTemplate(templateId);
  return spec ? catalogTemplateLook(spec, presentation) : originalPageLook(presentation);
}

function targetSelected(
  editor: ResumeTemplateEditor | undefined,
  target: ResumeEditTarget,
): boolean {
  return Boolean(
    editor?.selection && resumeTargetKey(editor.selection.target) === resumeTargetKey(target),
  );
}

export function targetClass(
  editor: ResumeTemplateEditor | undefined,
  target: ResumeEditTarget,
): string {
  return targetSelected(editor, target) ? ' resume-template__editable-target--selected' : '';
}

function selectTarget(
  event: MouseEvent<HTMLElement>,
  editor: ResumeTemplateEditor | undefined,
  target: ResumeEditTarget,
  label: string,
): void {
  if (!editor || (event.target as HTMLElement).closest('[data-resume-field]')) return;
  event.stopPropagation();
  editor.onSelect({ target, label });
}

export function editableTargetProps(
  editor: ResumeTemplateEditor | undefined,
  target: ResumeEditTarget,
  label: string,
): HTMLAttributes<HTMLElement> & { 'data-resume-target'?: string } {
  if (!editor) return {};
  const locked = editor.isLocked?.(target) ?? false;
  return {
    tabIndex: 0,
    'data-resume-target': resumeTargetKey(target),
    'aria-label': label,
    'aria-disabled': locked || undefined,
    draggable: !locked && target.kind !== 'header' && Boolean(editor.onDragStart),
    onDragStart: locked
      ? undefined
      : (event) => {
          event.stopPropagation();
          editor.onDragStart?.(target);
        },
    onDragOver: locked
      ? undefined
      : (event) => {
          if (!editor.onDrop) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        },
    onDrop: locked
      ? undefined
      : (event) => {
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          const after =
            target.kind === 'item' && target.section === 'skills'
              ? event.clientX > rect.left + rect.width / 2
              : event.clientY > rect.top + rect.height / 2;
          editor.onDrop?.(target, after ? 'after' : 'before');
        },
    onClick: (event) => selectTarget(event, editor, target, label),
    onFocus: (event) => {
      if (event.currentTarget === event.target) editor.onSelect({ target, label });
    },
  };
}

function sectionIdOf(node: ReactNode): ResumeSectionId | undefined {
  return isValidElement(node)
    ? (node.props as { 'data-resume-section-id'?: ResumeSectionId })['data-resume-section-id']
    : undefined;
}

function OrderedResumeSections({
  order,
  include,
  children,
}: {
  order: ResumeSectionId[];
  /** Only these sections (a side panel or the column beside it). */
  include?: ((section: ResumeSectionId) => boolean) | undefined;
  children: ReactNode;
}) {
  const rank = new Map(order.map((section, index) => [section, index]));
  return (
    <>
      {Children.toArray(children)
        .filter((node) => !include || include(sectionIdOf(node) ?? 'summary'))
        .sort(
          (left, right) =>
            (rank.get(sectionIdOf(left) ?? 'summary') ?? 0) -
            (rank.get(sectionIdOf(right) ?? 'summary') ?? 0),
        )}
    </>
  );
}

/**
 * The sections in their order — in one column, or split between the story and
 * a side panel. The story comes first in the markup, so a parser reading the
 * page reads it first wherever the panel is drawn.
 */
export function ResumeSections({
  order,
  layout,
  sidebar,
  children,
}: {
  order: ResumeSectionId[];
  layout: TemplatePageLook['layout'];
  sidebar: readonly ResumeSectionId[];
  children: ReactNode;
}) {
  const side = new Set(sidebar);
  const inPanel = (section: ResumeSectionId) => side.has(section);
  const sided =
    (layout === 'sidebar-left' || layout === 'sidebar-right') &&
    Children.toArray(children).some((node) => {
      const id = sectionIdOf(node);
      return id !== undefined && inPanel(id);
    });
  if (!sided) return <OrderedResumeSections order={order}>{children}</OrderedResumeSections>;
  return (
    <div
      className="resume-template__columns"
      data-side={layout === 'sidebar-left' ? 'left' : 'right'}
    >
      <div className="resume-template__main">
        <OrderedResumeSections order={order} include={(section) => !inPanel(section)}>
          {children}
        </OrderedResumeSections>
      </div>
      <aside className="resume-template__sidebar">
        <OrderedResumeSections order={order} include={inPanel}>
          {children}
        </OrderedResumeSections>
      </aside>
    </div>
  );
}

/**
 * Inert markup for one detected entity. All interaction is delegated: the
 * wrapper around an interactive template listens on the container and reads
 * data-entity/data-entity-key, so this span carries no handlers of its own.
 */
export function EntitySpan({
  kind,
  entityKey,
  children,
}: {
  kind: 'skill' | 'title';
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

// List separators between adjacent skill mentions ("Go, Python", "AWS and
// GCP", "React/Redux") — such runs render inside one .resume-entity-group so
// they read as a single cluster while each skill stays individually hoverable.
const GROUP_GAP_RE = /^(?:\s*,\s*|\s+(?:and|&|\+)\s+|\s*\/\s*|\s+)$/i;
const GROUP_GAP_MAX = 8;

/** Splice EntitySpans over detected skill/title mentions; plain text when not interactive. */
function renderEntityText(text: string, interactive: boolean): ReactNode {
  if (!interactive || !text) return text;
  const spans = findEntitySpans(text);
  if (spans.length === 0) return text;

  const clusters: EntityTextSpan[][] = [];
  for (const s of spans) {
    const last = clusters[clusters.length - 1];
    const prev = last?.[last.length - 1];
    if (
      prev &&
      last &&
      s.kind === 'skill' &&
      prev.kind === 'skill' &&
      s.start - prev.end <= GROUP_GAP_MAX &&
      GROUP_GAP_RE.test(text.slice(prev.end, s.start))
    ) {
      last.push(s);
    } else {
      clusters.push([s]);
    }
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  clusters.forEach((cluster) => {
    const first = cluster[0]!;
    const lastSpan = cluster[cluster.length - 1]!;
    if (first.start > cursor) parts.push(text.slice(cursor, first.start));
    const inner: ReactNode[] = [];
    let c = first.start;
    cluster.forEach((s) => {
      if (s.start > c) inner.push(text.slice(c, s.start));
      inner.push(
        <EntitySpan key={s.start} kind={s.kind} entityKey={s.key}>
          {text.slice(s.start, s.end)}
        </EntitySpan>,
      );
      c = s.end;
    });
    if (cluster.length > 1) {
      parts.push(
        <span key={`group-${first.start}`} className="resume-entity-group">
          {inner}
        </span>,
      );
    } else {
      parts.push(...inner);
    }
    cursor = lastSpan.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

/**
 * Skills-section entry name. Names sometimes hold several skills in one entry
 * ("React, Node.js") — decorate each mention; unknown names stay one span.
 */
export function renderSkillName(name: string): ReactNode {
  if (findSkillSpans(name).length > 0) return renderEntityText(name, true);
  return (
    <EntitySpan kind="skill" entityKey={canonicalSkill(name) ?? name}>
      {name}
    </EntitySpan>
  );
}

const XRAY_METRIC_RE =
  /(?:\$[\d,.]+(?:\s*(?:k|m|b|bn|million|billion))?|\b\d+(?:\.\d+)?\s*(?:%|x|ms|s|sec|mins?|hrs?|days?|k|m|b|tb|gb|mb|qps|rps|\+)(?=\b|\s|$)|\b\d{2,}(?:,\d{3})+\b)/gi;
const XRAY_WEAK_RE =
  /\b(?:responsible for|duties included|tasked with|in charge of|worked on|helped(?:\s+to)?|assisted\s+(?:with|in)|participated in|involved in|was part of|utilized|various)\b/gi;
const XRAY_BUZZWORD_RE =
  /\b(?:synergy|team player|hard-working|hardworking|go-getter|self-starter|rockstar|rock star|ninja|guru|think outside the box|results-driven|detail-oriented|passionate|dynamic|fast learner)\b/gi;

interface XrayTextDiagnostics {
  metrics: string[];
  weakPhrases: string[];
  buzzwords: string[];
  skills: string[];
}

function analyzeTextXray(text: string): XrayTextDiagnostics {
  if (!text) return { metrics: [], weakPhrases: [], buzzwords: [], skills: [] };
  const metrics = Array.from(new Set(text.match(XRAY_METRIC_RE) ?? []));
  const weakPhrases = Array.from(
    new Set((text.match(XRAY_WEAK_RE) ?? []).map((m) => m.toLowerCase())),
  );
  const buzzwords = Array.from(
    new Set((text.match(XRAY_BUZZWORD_RE) ?? []).map((m) => m.toLowerCase())),
  );
  const skills = Array.from(new Set(findSkillSpans(text).map((s) => s.skill)));
  return { metrics, weakPhrases, buzzwords, skills };
}

export function renderRichText(text: string, interactive: boolean, xrayMode: boolean): ReactNode {
  if (!xrayMode) return renderEntityText(text, interactive);
  if (!text) return text;
  const diag = analyzeTextXray(text);
  const base = renderEntityText(text, interactive);
  if (diag.metrics.length === 0 && diag.weakPhrases.length === 0 && diag.buzzwords.length === 0) {
    return base;
  }
  return (
    <>
      {base}
      <span
        className="resume-xray-badges ml-1.5 inline-flex flex-wrap items-center gap-1 align-middle"
        data-xray-diagnostics="true"
      >
        {diag.metrics.map((m) => (
          <mark
            key={`m-${m}`}
            data-xray="metric"
            className="resume-xray resume-xray--metric rounded bg-emerald-100 px-1 py-0.2 text-[10px] font-semibold text-emerald-900"
            title="Quantified metric"
          >
            ✓ {m}
          </mark>
        ))}
        {diag.weakPhrases.map((w) => (
          <mark
            key={`w-${w}`}
            data-xray="weak"
            className="resume-xray resume-xray--weak rounded bg-amber-100 px-1 py-0.2 text-[10px] font-semibold text-amber-900"
            title="Weak phrasing — replace with a direct action verb"
          >
            ⚠ {w}
          </mark>
        ))}
        {diag.buzzwords.map((b) => (
          <mark
            key={`b-${b}`}
            data-xray="buzzword"
            className="resume-xray resume-xray--buzzword rounded bg-rose-100 px-1 py-0.2 text-[10px] font-semibold text-rose-900"
            title="Unverified buzzword — show concrete evidence instead"
          >
            ✕ {b}
          </mark>
        ))}
      </span>
    </>
  );
}

export function renderEditableXrayBadges(
  text: string,
  xrayMode: boolean,
  interactive: boolean,
): ReactNode {
  if (!xrayMode || !text) return null;
  const diag = analyzeTextXray(text);
  if (
    diag.metrics.length === 0 &&
    diag.weakPhrases.length === 0 &&
    diag.buzzwords.length === 0 &&
    diag.skills.length === 0
  ) {
    return null;
  }
  return (
    <span
      contentEditable={false}
      data-xray-diagnostics="true"
      className="resume-xray-badges mt-0.5 flex flex-wrap items-center gap-1 select-none"
    >
      {diag.metrics.map((m) => (
        <mark
          key={`m-${m}`}
          data-xray="metric"
          className="resume-xray resume-xray--metric rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900"
        >
          ✓ {m}
        </mark>
      ))}
      {diag.weakPhrases.map((w) => (
        <mark
          key={`w-${w}`}
          data-xray="weak"
          className="resume-xray resume-xray--weak rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
        >
          ⚠ {w}
        </mark>
      ))}
      {diag.buzzwords.map((b) => (
        <mark
          key={`b-${b}`}
          data-xray="buzzword"
          className="resume-xray resume-xray--buzzword rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-900"
        >
          ✕ {b}
        </mark>
      ))}
      {interactive &&
        diag.skills.map((skill) => (
          <span
            key={`s-${skill}`}
            data-entity="skill"
            data-entity-key={skill}
            className="resume-entity rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 cursor-pointer"
          >
            {skill}
          </span>
        ))}
    </span>
  );
}

export function matchesFocus(tags: string[] | undefined, text: string, focus?: string): boolean {
  if (!focus) return false;
  const f = focus.toLowerCase().trim();
  if (!f) return false;
  if (text.toLowerCase().includes(f)) return true;
  return (tags ?? []).some((t) => t.toLowerCase().includes(f));
}

/** Parser-internal labels — not useful on the printed résumé. */
export function isInternalSkillCategory(category: string | undefined): boolean {
  const c = (category ?? '').trim().toLowerCase();
  return c === 'parsed' || c === 'general';
}

export interface HeaderItem {
  key: string;
  node: ReactNode;
}

export function joinHeaderItems(items: HeaderItem[], separator: string): ReactNode {
  return items.map((item, index) => (
    <span key={item.key}>
      {index > 0 ? <span className="resume-template__sep">{separator}</span> : null}
      {item.node}
    </span>
  ));
}

interface SkillLine<T> {
  category: string;
  entries: { item: T; index: number }[];
}

/** "Category: a, b, c" lines in first-seen order; uncategorised skills share one plain line. */
export function groupSkillsByCategory<T extends { category?: string | undefined }>(
  entries: { item: T; index: number }[],
): SkillLine<T>[] {
  const lines: SkillLine<T>[] = [];
  const byKey = new Map<string, SkillLine<T>>();
  for (const entry of entries) {
    const raw = tidyResumeText(entry.item.category);
    const category = isInternalSkillCategory(raw) ? '' : raw;
    const key = category.toLowerCase();
    let line = byKey.get(key);
    if (!line) {
      line = { category, entries: [] };
      byKey.set(key, line);
      lines.push(line);
    }
    line.entries.push(entry);
  }
  return lines;
}

/** One inline field that writes the same value to several paths (a shared skill category). */
export function fanOutEditor(
  editor: ResumeTemplateEditor,
  paths: readonly ResumeFieldPath[],
): ResumeTemplateEditor {
  return {
    ...editor,
    onCommit: (_path, value) => {
      if (editor.onCommitMany) editor.onCommitMany(paths.map((path) => ({ path, value })));
      else if (paths[0]) editor.onCommit(paths[0], value);
    },
  };
}
