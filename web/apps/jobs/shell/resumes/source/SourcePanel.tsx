import { isPlaceholderSource } from '../library/resumeSummary';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  CircleDashed,
  Columns2,
  Download,
  FileText,
  FileUp,
  Loader2,
  Minus,
  RotateCcw,
  ScanEye,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  getResumeSourceLayout,
  type Resume,
  type ResumeMapping,
  type ResumeSourceLayout,
  type ResumeVectorStatus,
} from '../data/resumesApi';
import { ResumeTemplate } from '../ResumeTemplate';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { sourceFontStack } from './originalTemplate';
import {
  SOURCE_ROLES,
  buildImportSteps,
  hasDesignSource,
  sourceSectionName,
  type ImportStep,
  type ImportStepState,
  type SourceLayoutState,
} from './sourceReport';
import { SourcePageXray } from './SourceXray';
import './source.css';

/** Loads the stored original's layout once per résumé and parse. */
// Readings already fetched this visit: reopening the File panel shows them at
// once. Keyed by résumé, parse time and file hash, so a new file reads again.
const layoutCache = new Map<string, ResumeSourceLayout | null>();
const LAYOUT_CACHE_LIMIT = 12;

export function useSourceLayout(resume: Resume): {
  layout: ResumeSourceLayout | null;
  state: SourceLayoutState;
  retry: () => void;
} {
  const [result, setResult] = useState<{
    key: string;
    layout: ResumeSourceLayout | null;
    state: SourceLayoutState;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${resume.id}:${resume.parsedAt ?? ''}:${resume.fileSha256 ?? ''}`;
  const wanted = hasDesignSource(resume);
  const cached = layoutCache.get(key);

  useEffect(() => {
    if (!wanted || layoutCache.has(key)) return;
    let live = true;
    void getResumeSourceLayout(resume.id).then((res) => {
      const state: SourceLayoutState =
        res.ok && res.data
          ? 'ready'
          : res.ok || /not found|404|no layout/i.test(res.error)
            ? 'none'
            : 'error';
      const layout = res.ok ? res.data : null;
      if (state !== 'error') {
        if (layoutCache.size >= LAYOUT_CACHE_LIMIT) {
          layoutCache.delete(layoutCache.keys().next().value as string);
        }
        layoutCache.set(key, layout);
      }
      if (live) setResult({ key, layout, state });
    });
    return () => {
      live = false;
    };
  }, [attempt, key, resume.id, wanted]);

  const retry = () => {
    setResult(null);
    setAttempt((n) => n + 1);
  };
  if (!wanted) return { layout: null, state: 'none', retry };
  if (cached !== undefined) return { layout: cached, state: cached ? 'ready' : 'none', retry };
  if (!result || result.key !== key) return { layout: null, state: 'loading', retry };
  return { layout: result.layout, state: result.state, retry };
}

const STEP_ICON: Record<ImportStepState, ReactNode> = {
  done: <Check className="h-3 w-3" aria-hidden />,
  active: <Loader2 className="h-3 w-3 animate-spin" aria-hidden />,
  warn: <AlertTriangle className="h-3 w-3" aria-hidden />,
  skip: <Minus className="h-3 w-3" aria-hidden />,
};

const STEP_STATE_TEXT: Record<ImportStepState, string> = {
  done: 'done',
  active: 'in progress',
  warn: 'needs a look',
  skip: 'skipped',
};

function ImportSteps({ steps }: { steps: readonly ImportStep[] }) {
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

function RoleLegend({ layout }: { layout: ResumeSourceLayout }) {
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

function PageTabs({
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

function MeasuredStyle({ layout }: { layout: ResumeSourceLayout }) {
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
function SourceCompareDialog({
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
          <button type="button" className="jobs-btn-soft" onClick={onRestore}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            Use original look
          </button>
        ) : null}
        <button type="button" className="jobs-btn-soft" onClick={onClose}>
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

/**
 * The File panel: how the upload was read, step by step, the page as it was
 * read (every line tinted by what it became), the design that was measured,
 * and the one-click way back to that look.
 */
export function SourcePanel({
  resume,
  mapping,
  isGuest,
  readOnly,
  vector,
  parseNotice,
  onRestoreOriginal,
  onHoverSection,
  onSelectSection,
  onDownloadOriginal,
  onUpdateFromFile,
  updateFromFileBlocked,
}: {
  resume: Resume;
  mapping: ResumeMapping;
  isGuest: boolean;
  readOnly: boolean;
  vector?: ResumeVectorStatus | null | undefined;
  /** The draft-status notice (what to check, read again), shown above the steps. */
  parseNotice?: ReactNode;
  onRestoreOriginal?: ((layout: ResumeSourceLayout | null) => void) | undefined;
  onHoverSection?: ((section: string | null) => void) | undefined;
  onSelectSection?: ((section: string) => void) | undefined;
  onDownloadOriginal?: (() => void) | undefined;
  onUpdateFromFile?: (() => void) | undefined;
  /** Why Update from file is off (a tailored draft is on the page). */
  updateFromFileBlocked?: string | undefined;
}) {
  const { layout, state, retry } = useSourceLayout(resume);
  const [page, setPage] = useState(0);
  const [showRoles, setShowRoles] = useState(true);
  const [compareOpen, setCompareOpen] = useState(false);
  const [spot, setSpot] = useState<string | null>(null);
  const steps = useMemo(
    () => buildImportSteps({ resume, mapping, layout, layoutState: state, vector, isGuest }),
    [isGuest, layout, mapping, resume, state, vector],
  );
  const hover = (section: string | null) => {
    setSpot(section);
    onHoverSection?.(section);
  };
  useEffect(() => () => onHoverSection?.(null), [onHoverSection]);

  const fromFile = !isPlaceholderSource(resume);
  const usingOriginal = mapping.templateId === 'original';
  const canRestore = !readOnly && Boolean(onRestoreOriginal) && Boolean(layout?.style);
  const current = layout?.pages[Math.min(page, (layout?.pages.length ?? 1) - 1)];

  return (
    <div className="resume-studio-panel rsource">
      {fromFile ? (
        <div className="rsource-file">
          <FileText className="h-4 w-4 shrink-0 text-ink3" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="rsource-file__name" title={resume.originalFilename}>
              {resume.originalFilename}
            </p>
            <p className="rsource-file__meta">{steps[0]?.summary}</p>
          </div>
          {onDownloadOriginal && !isGuest ? (
            <button
              type="button"
              className="jobs-btn-soft"
              data-icon-only
              onClick={onDownloadOriginal}
              aria-label="Download your original file"
              title="Download your original file"
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
          {onUpdateFromFile && !readOnly ? (
            <button
              type="button"
              className="jobs-btn-soft"
              data-icon-only
              onClick={onUpdateFromFile}
              disabled={Boolean(updateFromFileBlocked)}
              aria-label="Update from a newer file"
              title={updateFromFileBlocked ?? 'Update from a newer file'}
            >
              <FileUp className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}

      {parseNotice}

      <StudioCard title="How we read it">
        <ImportSteps steps={steps} />
      </StudioCard>

      {state === 'loading' ? (
        <p className="resume-panel__hint flex items-center gap-1.5" role="status">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Measuring your file’s design…
        </p>
      ) : state === 'error' ? (
        <p className="resume-panel__hint flex items-center gap-1.5" role="alert">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          Couldn’t read your file’s layout.
          <button type="button" className="jobs-btn-soft rstudio-mini ml-auto" onClick={retry}>
            <RotateCcw className="h-3 w-3" aria-hidden />
            Try again
          </button>
        </p>
      ) : null}

      {layout && current ? (
        <StudioCard
          title="Your file, as read"
          aside={
            <button
              type="button"
              className="jobs-btn-soft rstudio-mini"
              onClick={() => setCompareOpen(true)}
            >
              <Columns2 className="h-3 w-3" aria-hidden />
              Side by side
            </button>
          }
        >
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <label className="rsource-toggle">
              <input
                type="checkbox"
                checked={showRoles}
                onChange={(e) => setShowRoles(e.target.checked)}
              />
              <ScanEye className="h-3 w-3" aria-hidden />
              Tint by role
            </label>
            <PageTabs count={layout.pages.length} page={page} onChange={setPage} />
          </div>
          <div className="rsource-thumb">
            <SourcePageXray
              page={current}
              style={layout.style}
              index={page}
              showRoles={showRoles}
              activeSection={spot}
              onHoverSection={hover}
              onSelectSection={onSelectSection}
            />
          </div>
          {showRoles ? <RoleLegend layout={layout} /> : null}
          <p className="resume-panel__hint">
            Point at a line to light up its section on your page; choose it to edit there.
          </p>
        </StudioCard>
      ) : null}

      {layout ? (
        <StudioCard
          title="What we measured"
          aside={
            usingOriginal ? (
              <span className="resume-studio-card__count">
                <Check className="mr-0.5 inline h-3 w-3" aria-hidden />
                In use
              </span>
            ) : null
          }
        >
          <MeasuredStyle layout={layout} />
          {canRestore ? (
            <button
              type="button"
              className={cn(
                usingOriginal ? 'jobs-btn-soft' : 'jobs-btn-hue',
                'mt-2 w-full justify-center',
              )}
              onClick={() => onRestoreOriginal?.(layout)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              {usingOriginal ? 'Undo my design changes' : 'Use original look'}
            </button>
          ) : null}
          {layout.notes.length > 0 ? (
            <ul className="rsource-notes">
              {layout.notes.map((note) => (
                <li key={note}>
                  <CircleDashed className="h-3 w-3 shrink-0" aria-hidden />
                  {note}
                </li>
              ))}
            </ul>
          ) : null}
        </StudioCard>
      ) : null}

      {layout && compareOpen ? (
        <SourceCompareDialog
          open={compareOpen}
          onClose={() => setCompareOpen(false)}
          layout={layout}
          mapping={mapping}
          onRestore={canRestore ? () => onRestoreOriginal?.(layout) : undefined}
        />
      ) : null}
    </div>
  );
}
