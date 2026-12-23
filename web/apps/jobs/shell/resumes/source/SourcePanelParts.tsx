import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangleIcon, CheckIcon, Loader2Icon, MinusIcon, RotateCcwIcon } from 'lucide-react';
import type { ResumeMapping, ResumeSourceLayout } from '../data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { sourceFontStack } from './originalTemplate';
import {
  SOURCE_ROLES,
  sourceSectionName,
  type ImportStep,
  type ImportStepState,
} from './sourceReport';
import { SourcePageXray } from './SourceXray';

const STEP_ICON: Record<ImportStepState, ReactNode> = {
  done: <CheckIcon className="h-3 w-3" aria-hidden />,
  active: <Loader2Icon className="h-3 w-3 animate-spin" aria-hidden />,
  warn: <AlertTriangleIcon className="h-3 w-3" aria-hidden />,
  skip: <MinusIcon className="h-3 w-3" aria-hidden />,
};

const STEP_STATE_TEXT: Record<ImportStepState, string> = {
  done: 'done',
  active: 'in progress',
  warn: 'needs a look',
  skip: 'skipped',
};

export function ImportSteps({ steps }: { steps: readonly ImportStep[] }) {
  const [open, setOpen] = useState<ImportStep['id'] | null>(null);
  return (
    <ol className="rsource-steps" aria-label="How we read your résumé">
      {steps.map((step, index) => {
        const details = (step.details ?? []).filter(Boolean);
        const expanded = open === step.id;
        return (
          <li key={step.id} className="rsource-step" data-state={step.state}>
            <span className="rsource-step__dot" aria-hidden>
              {STEP_ICON[step.state]}
            </span>
            <div className="min-w-0 flex-1">
              <p className="rsource-step__title">
                <span className="rsource-step__num" aria-hidden>
                  {index + 1}
                </span>
                {step.title}
                <span className="sr-only">, {STEP_STATE_TEXT[step.state]}</span>
              </p>
              <p className="rsource-step__summary">{step.summary}</p>
              {details.length > 0 ? (
                <>
                  <button
                    tabIndex={0}
                    type="button"
                    className="rstudio-link rsource-step__more"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : step.id)}
                  >
                    {expanded ? 'Hide details' : `Details (${details.length})`}
                  </button>
                  {expanded ? (
                    <ul className="rsource-step__details">
                      {details.map((detail) => (
                        <li key={detail}>{detail}</li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function RoleLegend({ layout }: { layout: ResumeSourceLayout }) {
  const counts = useMemo(() => {
    const tally = new Map<string, number>();
    for (const page of layout.pages)
      for (const line of page.lines) tally.set(line.role, (tally.get(line.role) ?? 0) + 1);
    return tally;
  }, [layout]);
  return (
    <ul className="rsource-legend" aria-label="What each tint means">
      {SOURCE_ROLES.filter((role) => counts.get(role.id)).map((role) => (
        <li key={role.id} data-role={role.id}>
          <span className="rsource-legend__swatch" aria-hidden />
          {role.label}
          <span className="tabular-nums text-ink3">{counts.get(role.id)}</span>
        </li>
      ))}
    </ul>
  );
}

export function PageTabs({
  count,
  page,
  onChange,
}: {
  count: number;
  page: number;
  onChange: (page: number) => void;
}) {
  if (count < 2) return null;
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Page">
      {Array.from({ length: count }, (_, index) => (
        <button
          tabIndex={0}
          key={index}
          type="button"
          className="resume-focus-chip"
          aria-pressed={page === index}
          onClick={() => onChange(index)}
        >
          Page {index + 1}
        </button>
      ))}
    </div>
  );
}

export function MeasuredStyle({ layout }: { layout: ResumeSourceLayout }) {
  const { style } = layout;
  const facts: [string, string][] = [
    [
      'Name',
      [
        style.nameFont,
        style.nameSize ? `${style.nameSize} pt` : '',
        style.nameCase === 'upper' ? 'capitals' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    [
      'Headings',
      [
        style.headingFont,
        style.headingSize ? `${style.headingSize} pt` : '',
        style.headingBold === false ? 'regular' : 'bold',
        style.headingCase === 'upper'
          ? 'capitals'
          : style.headingCase === 'title'
            ? 'title case'
            : '',
        style.headingRule ? 'ruled' : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    [
      'Text',
      [
        style.bodyFont,
        style.bodySize ? `${style.bodySize} pt` : '',
        style.lineSpacing ? `${style.lineSpacing}× line spacing` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ],
    ['Header', style.headerAlign ? `${style.headerAlign}-aligned` : ''],
    [
      'Dates',
      style.dateAlign === 'right'
        ? 'against the right margin'
        : style.dateAlign === 'inline'
          ? 'on the role line'
          : '',
    ],
    ['Bullets', style.bulletGlyph ? `“${style.bulletGlyph}”` : ''],
    ['Contact', style.contactSeparator ? `items split by “${style.contactSeparator}”` : ''],
    ['Margins', style.marginInches ? `${style.marginInches}″` : ''],
    [
      'Columns',
      style.columns === 2 ? 'two — read as one for ATS' : style.columns === 1 ? 'one' : '',
    ],
  ];
  return (
    <>
      {layout.fonts.length > 0 ? (
        <ul className="rsource-fonts" aria-label="Fonts in your file">
          {layout.fonts.slice(0, 5).map((font) => (
            <li key={font.name} className="rsource-font">
              <span
                className="rsource-font__sample"
                style={{ fontFamily: sourceFontStack(font.name, font.family) }}
                aria-hidden
              >
                Aa
              </span>
              <div className="min-w-0 flex-1">
                <p className="rsource-font__name">{font.name || font.family}</p>
                <p className="rsource-font__meta">
                  {[
                    font.roles
                      .slice(0, 3)
                      .map((role) => role.replace(/^entry$/, 'roles'))
                      .join(', '),
                    font.sizes.length ? `${font.sizes.slice(0, 3).join(' / ')} pt` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <span
                className="rsource-share"
                aria-label={`${Math.round(font.share * 100)}% of the text`}
              >
                <span style={{ width: `${Math.max(4, Math.round(font.share * 100))}%` }} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {layout.colors.length > 0 ? (
        <ul className="rsource-colors" aria-label="Colours in your file">
          {layout.colors.slice(0, 6).map((color) => (
            <li key={color.hex} title={`${color.hex} · ${color.roles.join(', ')}`}>
              <span
                className="rsource-colors__chip"
                style={{ backgroundColor: color.hex }}
                aria-hidden
              />
              <span className="font-mono">{color.hex}</span>
              <span className="text-ink3">{color.roles.slice(0, 2).join(', ')}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <dl className="rsource-facts">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
    </>
  );
}

/** Original and rebuilt page side by side; hovering one lights the section on the other. */
export function SourceCompareDialog({
  open,
  onClose,
  layout,
  mapping,
  onRestore,
}: {
  open: boolean;
  onClose: () => void;
  layout: ResumeSourceLayout;
  mapping: ResumeMapping;
  onRestore?: (() => void) | undefined;
}) {
  const titleId = useId();
  const [page, setPage] = useState(0);
  const [spot, setSpot] = useState<string | null>(null);
  const [showRoles, setShowRoles] = useState(true);
  const rebuiltRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rebuiltRef.current;
    if (!root) return;
    root
      .querySelectorAll('[data-rsource-lit]')
      .forEach((node) => node.removeAttribute('data-rsource-lit'));
    if (!spot) return;
    const target =
      spot === 'header'
        ? root.querySelector('.resume-template__header')
        : root.querySelector(`[data-resume-section-id="${spot}"]`);
    target?.setAttribute('data-rsource-lit', '');
    // Bring the matching section into view on the rebuilt side, if it is off it.
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [spot, open]);

  const [zoom, setZoom] = useState(0.62);
  useEffect(() => {
    const node = rebuiltRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (width > 0) setZoom(width / 816);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);

  const current = layout.pages[Math.min(page, layout.pages.length - 1)];
  // The dock is its own stacking context: the dialog goes to the app root so the
  // page's lens bar and the Jobs footer stay beneath it.
  const host =
    typeof document === 'undefined'
      ? null
      : (document.querySelector<HTMLElement>('.jobs-app') ?? document.body);
  const dialog = (
    <ResumeDialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      className="rsource-compare max-w-6xl"
    >
      <header className="resume-add-dialog__head">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[length:var(--fs-sm)] font-semibold text-ink">
            Your file and the rebuilt page
          </h2>
          <p className="text-[length:var(--fs-xs)] text-ink3">
            Point at a line on the left to find where it landed on the right.
          </p>
        </div>
        <label className="rsource-toggle">
          <input
            type="checkbox"
            checked={showRoles}
            onChange={(e) => setShowRoles(e.target.checked)}
          />
          Tint by role
        </label>
        {onRestore && mapping.templateId !== 'original' ? (
          <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={onRestore}>
            <RotateCcwIcon className="h-3.5 w-3.5" aria-hidden />
            Use original look
          </button>
        ) : null}
        <button tabIndex={0} type="button" className="jobs-btn-soft" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="rsource-compare__body">
        <section className="rsource-compare__col" aria-label="Your file">
          <div className="rsource-compare__label">
            <span>Your file</span>
            <PageTabs count={layout.pages.length} page={page} onChange={setPage} />
          </div>
          {current ? (
            <SourcePageXray
              page={current}
              style={layout.style}
              index={page}
              showRoles={showRoles}
              activeSection={spot}
              onHoverSection={setSpot}
              onSelectSection={setSpot}
              className="rsource-xray--large"
            />
          ) : null}
          {showRoles ? <RoleLegend layout={layout} /> : null}
        </section>
        <section className="rsource-compare__col" aria-label="Rebuilt page">
          <div className="rsource-compare__label">
            <span>
              Rebuilt —{' '}
              {mapping.templateId === 'original' ? 'your original look' : 'current template'}
            </span>
            {spot ? <span className="text-ink3">{sourceSectionName(spot)}</span> : null}
          </div>
          <div className="rsource-compare__rebuilt" ref={rebuiltRef}>
            <div className="rsource-compare__paper" style={{ zoom }}>
              <ResumeTemplate mapping={mapping} />
            </div>
          </div>
        </section>
      </div>
    </ResumeDialog>
  );
  return host ? createPortal(dialog, host) : dialog;
}
