import { useMemo, useState, type CSSProperties, type FocusEvent, type KeyboardEvent } from 'react';
import type { ResumeSourceStyle, SourceLayoutPage, SourceLine } from '../data/resumesApi';
import { sourceFontStack } from './originalTemplate';
import { SOURCE_ROLES, sourceSectionName } from './sourceReport';

/** Top of a line box to its baseline, as a share of the font size. */
const ASCENT = 0.8;
/** Line box height, as a share of the font size. */
const BOX = 1.18;

const ROLE_LABELS = new Map<string, string>(
  SOURCE_ROLES.map((role) => [role.id, role.label.toLowerCase()]),
);

function lineLabel(line: SourceLine): string {
  const where = sourceSectionName(line.section);
  return `${line.text} — ${ROLE_LABELS.get(line.role) ?? line.role} in ${where}`;
}

/** A line that opens a page section when chosen (unplaced lines open nothing). */
function selectable(line: SourceLine): boolean {
  return Boolean(line.section) && line.section !== 'other';
}

/** Lines of a flow (DOCX) page with positions laid out top to bottom. */
function flowGeometry(page: SourceLayoutPage, style: ResumeSourceStyle) {
  const margin = (style.marginInches ?? 0.75) * 72;
  const width = page.width - margin * 2;
  const spacing = style.lineSpacing ?? 1.25;
  let y = margin;
  const lines = page.lines.map((line) => {
    const size = line.size || style.bodySize || 10.5;
    if (line.role === 'heading') y += size * 0.6;
    // A rough wrap estimate so long paragraphs take the room they would.
    const capacity = Math.max(20, width / (size * 0.5));
    const rows = Math.max(1, Math.ceil(line.text.length / capacity));
    const placed = { ...line, x: margin, y, w: width, rows, size };
    y += size * spacing * rows;
    return placed;
  });
  return { lines, height: Math.max(page.height, y + margin) };
}

/**
 * One page of the uploaded file redrawn from what was read off it: every line at
 * its measured place, size, face and colour, each tinted by the role it played
 * (name, heading, bullet…). Lines are squeezed to their measured width, so a
 * missing font never reflows the page. Hover or focus a line to light up its
 * section; choose it to jump there in the studio.
 */
export function SourcePageXray({
  page,
  style,
  index,
  showRoles,
  activeSection,
  onHoverSection,
  onSelectSection,
  className,
}: {
  page: SourceLayoutPage;
  style: ResumeSourceStyle;
  index: number;
  showRoles: boolean;
  activeSection?: string | null | undefined;
  onHoverSection?: ((section: string | null) => void) | undefined;
  onSelectSection?: ((section: string) => void) | undefined;
  className?: string | undefined;
}) {
  const geometry = useMemo(
    () =>
      page.flow
        ? flowGeometry(page, style)
        : {
            lines: page.lines.map((line) => ({ ...line, rows: 1 })),
            height: page.height,
          },
    [page, style],
  );
  const width = page.width || 612;
  const height = geometry.height || 792;
  const interactive = Boolean(onSelectSection);
  // One tab stop for the page; arrow keys walk its lines (roving tabindex).
  const stops = useMemo(
    () => geometry.lines.flatMap((line, i) => (selectable(line) ? [i] : [])),
    [geometry.lines],
  );
  const [current, setCurrent] = useState(0);
  const focusStop = stops.includes(current) ? current : (stops[0] ?? -1);

  const onKeyDown = (event: KeyboardEvent<SVGGElement>, lineIndex: number, section?: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      if (!section) return;
      event.preventDefault();
      onSelectSection?.(section);
      return;
    }
    const at = stops.indexOf(lineIndex);
    const next =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? stops[Math.min(stops.length - 1, at + 1)]
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? stops[Math.max(0, at - 1)]
          : event.key === 'Home'
            ? stops[0]
            : event.key === 'End'
              ? stops.at(-1)
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setCurrent(next);
    const svg = event.currentTarget.ownerSVGElement;
    svg?.querySelector<SVGGElement>(`[data-line-index="${next}"]`)?.focus();
  };
  const onBlur = (event: FocusEvent<SVGSVGElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onHoverSection?.(null);
  };

  return (
    <svg
      className={`rsource-xray${className ? ` ${className}` : ''}`}
      viewBox={`0 0 ${width} ${height}`}
      role={interactive ? 'group' : 'img'}
      aria-label={`Page ${index + 1} of your file, as read${
        interactive && stops.length > 0 ? ' — use the arrow keys to move between lines' : ''
      }`}
      data-roles={showRoles ? '' : undefined}
      data-active={activeSection ? '' : undefined}
      onMouseLeave={() => onHoverSection?.(null)}
      onBlur={interactive ? onBlur : undefined}
    >
      <rect className="rsource-xray__paper" x={0} y={0} width={width} height={height} />
      {(page.rules ?? []).map((rule, ruleIndex) => (
        <rect
          key={`rule-${ruleIndex}`}
          className="rsource-xray__rule"
          x={rule.x}
          y={rule.y}
          width={rule.w}
          height={Math.max(0.5, rule.thickness)}
          fill={rule.color || '#111111'}
        />
      ))}
      {geometry.lines.map((line, lineIndex) => {
        const size = line.size || 10;
        const boxHeight = size * BOX * line.rows;
        const textWidth = Math.max(1, line.w);
        const inSection = Boolean(activeSection) && line.section === activeSection;
        const stop = interactive && selectable(line);
        const fontStyle: CSSProperties = {
          fontFamily: sourceFontStack(line.font, line.family) ?? 'sans-serif',
          fontWeight: line.bold ? 700 : 400,
          fontStyle: line.italic ? 'italic' : 'normal',
        };
        const anchor =
          page.flow && line.align === 'center'
            ? 'middle'
            : page.flow && line.align === 'right'
              ? 'end'
              : 'start';
        const textX =
          anchor === 'middle'
            ? line.x + textWidth / 2
            : anchor === 'end'
              ? line.x + textWidth
              : line.x;
        return (
          <g
            key={lineIndex}
            className="rsource-xray__line"
            data-role={line.role}
            data-section={line.section || undefined}
            data-lit={inSection ? '' : undefined}
            data-line-index={stop ? lineIndex : undefined}
            tabIndex={stop ? (lineIndex === focusStop ? 0 : -1) : undefined}
            role={stop ? 'button' : undefined}
            aria-label={stop ? lineLabel(line) : undefined}
            onMouseEnter={() => onHoverSection?.(line.section ?? null)}
            onFocus={() => {
              if (stop) setCurrent(lineIndex);
              onHoverSection?.(line.section ?? null);
            }}
            onClick={() => stop && line.section && onSelectSection?.(line.section)}
            onKeyDown={stop ? (event) => onKeyDown(event, lineIndex, line.section) : undefined}
          >
            <rect
              className="rsource-xray__box"
              x={line.x - 1.5}
              y={line.y - size * 0.12}
              width={textWidth + 3}
              height={boxHeight}
              rx={1.5}
            />
            {page.flow && line.rows > 1 ? (
              <foreignObject x={line.x} y={line.y} width={textWidth} height={boxHeight}>
                <div
                  className="rsource-xray__flow"
                  style={{
                    ...fontStyle,
                    fontSize: size,
                    lineHeight: `${size * (style.lineSpacing ?? 1.25)}px`,
                    color: line.color || '#111111',
                    textAlign: line.align ?? 'left',
                  }}
                >
                  {line.text}
                </div>
              </foreignObject>
            ) : (
              <text
                x={textX}
                y={line.y + size * ASCENT}
                fontSize={size}
                fill={line.color || '#111111'}
                textAnchor={anchor}
                style={fontStyle}
                {...(!page.flow && line.w > 0
                  ? { textLength: textWidth, lengthAdjust: 'spacingAndGlyphs' }
                  : {})}
              >
                {line.text}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
