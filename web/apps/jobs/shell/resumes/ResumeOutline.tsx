import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlignLeftIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  AwardIcon,
  BriefcaseIcon,
  ChevronRightIcon,
  ContactIcon,
  CopyIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  FolderGit2Icon,
  GraduationCapIcon,
  PinIcon,
  PinOffIcon,
  WrenchIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import type { ResumeMapping, ResumeSectionId } from './data/resumesApi';
import { resolveSectionOrder } from './customize/editorModel';
import {
  computeOutlineSectionInfo,
  type OutlineSectionId,
  type OutlineSectionStatus,
} from './outlineInfo';
export type { OutlineSectionId };

const OUTLINE_SECTIONS = [
  { id: 'summary', label: 'Summary', icon: AlignLeftIcon },
  { id: 'contact', label: 'Contact', icon: ContactIcon },
  { id: 'experience', label: 'Experience', icon: BriefcaseIcon },
  { id: 'skills', label: 'Skills', icon: WrenchIcon },
  { id: 'projects', label: 'Projects', icon: FolderGit2Icon },
  { id: 'education', label: 'Education', icon: GraduationCapIcon },
  { id: 'certifications', label: 'Certifications', icon: AwardIcon },
  { id: 'more', label: 'More', icon: EllipsisIcon },
] as const satisfies readonly { id: string; label: string; icon: unknown }[];

type OutlineSection = (typeof OUTLINE_SECTIONS)[number];

export function ResumeSectionJump({ onSelect }: { onSelect: (id: OutlineSectionId) => void }) {
  return (
    <select
      className="rstudio-dock__jump"
      aria-label="Jump to section"
      value=""
      onChange={(event) => onSelect(event.target.value as OutlineSectionId)}
    >
      <option value="" disabled>
        Jump to…
      </option>
      {OUTLINE_SECTIONS.map(({ id, label }) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  );
}

/** Outline rows that are one page section, so they can be hidden or moved. */
const HIDEABLE: Partial<Record<OutlineSectionId, ResumeSectionId>> = {
  summary: 'summary',
  experience: 'experience',
  skills: 'skills',
  projects: 'projects',
  education: 'education',
  certifications: 'certifications',
};

/** The page sections an outline row stands for (what "Copy" copies). */
export function outlinePageSections(id: OutlineSectionId): readonly ResumeSectionId[] | 'contact' {
  if (id === 'contact') return 'contact';
  if (id === 'more') return ['awards', 'publications', 'languages'];
  return [id];
}

const STATUS_LABEL: Record<OutlineSectionStatus, string> = {
  empty: 'empty',
  partial: 'needs work',
  done: 'complete',
};

const SECTION_IDS = new Set<string>(OUTLINE_SECTIONS.map((section) => section.id));
const BY_ID = new Map<OutlineSectionId, OutlineSection>(
  OUTLINE_SECTIONS.map((section) => [section.id, section]),
);
const MORE_IDS = new Set<ResumeSectionId>(['awards', 'publications', 'languages']);

const PIN_KEY = 'jobs.resume.outline.pinned.v1';

function readPinned(): boolean {
  try {
    return window.localStorage.getItem(PIN_KEY) === '1';
  } catch {
    return false;
  }
}

/** The outline section a coach finding's field path belongs to. */
export function outlineSectionOf(fieldPath: string | undefined): OutlineSectionId | null {
  const head = fieldPath?.split('.', 1)[0] ?? '';
  if (!head) return null;
  return SECTION_IDS.has(head) ? (head as OutlineSectionId) : 'more';
}

/** Rows in the page's own order: contact first, the extras where awards sit. */
function rowsInPageOrder(mapping: ResumeMapping): OutlineSection[] {
  const ids: OutlineSectionId[] = ['contact'];
  for (const section of resolveSectionOrder(mapping.presentation?.sectionOrder)) {
    const id: OutlineSectionId = MORE_IDS.has(section) ? 'more' : (section as OutlineSectionId);
    if (!ids.includes(id)) ids.push(id);
  }
  return ids.map((id) => BY_ID.get(id)!).filter(Boolean);
}

function sectionNode(root: HTMLElement | null, id: OutlineSectionId): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-rail-section="${id}"]`) ?? null;
}

/**
 * The studio's left rail: every section with a completeness dot and the
 * coach's open notes. Picking one scrolls the page there and opens its fields
 * in the dock. As the studio rail (`rail`) it is a slim strip of icons that
 * opens over the page on hover or focus — labels, counts, move / copy / hide —
 * and can be pinned open. Below 1024px it folds into one horizontal row.
 */
export function ResumeOutline({
  formRef,
  spyKey,
  mapping,
  current: currentProp = null,
  onSelect,
  onToggleHidden,
  issues,
  coachFixes = 0,
  onOpenCoach,
  rail = false,
  onMove,
  canMove,
  onCopy,
  onShowAll,
  onNextFix,
  pinToggleNonce = 0,
  spaceBudget,
  unbackedSkillCount = 0,
  onOpenEncyclopedia,
}: {
  /** The dock's form, scroll-spied while it is open. */
  formRef: RefObject<HTMLElement | null>;
  /** Changes when the form mounts or unmounts, so the scroll-spy re-attaches. */
  spyKey?: unknown;
  mapping: ResumeMapping;
  /** The section selected on the page, when there is one. */
  current?: OutlineSectionId | null | undefined;
  onSelect: (id: OutlineSectionId) => void;
  /** Omitted on a read-only résumé. */
  onToggleHidden?: ((section: ResumeSectionId, hidden: boolean) => void) | undefined;
  /** Open coach notes per outline section. */
  issues?: Readonly<Partial<Record<string, number>>> | undefined;
  coachFixes?: number;
  onOpenCoach?: (() => void) | undefined;
  /** The studio rail: collapsed to icons, open on hover or focus, pinnable. */
  rail?: boolean;
  /** Moves a page section up (-1) or down (1); omitted on a read-only résumé. */
  onMove?: ((section: ResumeSectionId, direction: -1 | 1) => void) | undefined;
  canMove?: ((section: ResumeSectionId, direction: -1 | 1) => boolean) | undefined;
  onCopy?: ((id: OutlineSectionId) => void) | undefined;
  /** Shows every hidden section again. */
  onShowAll?: (() => void) | undefined;
  /** Steps to the next coach fix on the page. */
  onNextFix?: (() => void) | undefined;
  /** Incremented by the `[` shortcut to toggle pinned state. */
  pinToggleNonce?: number | undefined;
  /** Per-section estimated page-share percentages (0-100). */
  spaceBudget?: Readonly<Record<OutlineSectionId, { percent: number; weight: number }>> | undefined;
  /** Skills listed in Skills with zero bullet proof (from Encyclopedia audit). */
  unbackedSkillCount?: number | undefined;
  onOpenEncyclopedia?: (() => void) | undefined;
}) {
  const [spied, setSpied] = useState<OutlineSectionId>('summary');
  const info = useMemo(() => computeOutlineSectionInfo(mapping), [mapping]);
  const rows = useMemo(() => rowsInPageOrder(mapping), [mapping]);
  const hidden = new Set(mapping.presentation?.hiddenSections ?? []);
  const hiddenCount = OUTLINE_SECTIONS.filter((section) => {
    const page = HIDEABLE[section.id];
    return page ? hidden.has(page) : false;
  }).length;
  const done = OUTLINE_SECTIONS.filter((section) => info[section.id].status === 'done').length;
  const current = currentProp ?? spied;

  const navRef = useRef<HTMLElement>(null);
  const [pinned, setPinnedState] = useState(() => rail && readPinned());
  const [open, setOpen] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  const expanded = !rail || pinned || open;

  const setPinned = useCallback((next: boolean) => {
    setPinnedState(next);
    try {
      window.localStorage.setItem(PIN_KEY, next ? '1' : '0');
    } catch {
      // Pinned for this visit only.
    }
  }, []);

  const lastPinNonce = useRef(pinToggleNonce);
  useEffect(() => {
    if (!rail || pinToggleNonce === lastPinNonce.current) return;
    lastPinNonce.current = pinToggleNonce;
    setPinned(!pinned);
  }, [pinToggleNonce, pinned, rail, setPinned]);

  // Hover intent: open after a short rest, close a beat after leaving, so
  // passing the pointer across the rail on the way to the page does nothing.
  const schedule = useCallback((next: boolean, delay: number) => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setOpen(next), delay);
  }, []);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  useEffect(() => {
    const root = formRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const visible = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.railSection;
          if (id) visible.set(id, entry.isIntersecting);
        }
        const first = OUTLINE_SECTIONS.find((section) => visible.get(section.id));
        if (first) setSpied(first.id);
      },
      { rootMargin: '-15% 0px -60% 0px' },
    );
    for (const section of OUTLINE_SECTIONS) {
      const node = sectionNode(root, section.id);
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, [formRef, spyKey]);

  const links = () =>
    Array.from(navRef.current?.querySelectorAll<HTMLButtonElement>('.resume-outline__link') ?? []);

  const [announcement, setAnnouncement] = useState('');
  /** Moves a section and says so; a move button that just went disabled hands focus to its row. */
  const move = (id: OutlineSectionId, page: ResumeSectionId, direction: -1 | 1) => {
    if (!onMove) return;
    onMove(page, direction);
    setAnnouncement(`${BY_ID.get(id)?.label ?? 'Section'} moved ${direction < 0 ? 'up' : 'down'}`);
    window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement && !active.disabled) return;
      if (active && active !== document.body && navRef.current?.contains(active)) return;
      navRef.current
        ?.querySelector<HTMLButtonElement>(`.resume-outline__link[data-outline-id="${id}"]`)
        ?.focus();
    });
  };

  /** ↑/↓/Home/End walk the rows; ⌥↑/⌥↓ move the focused section on the page. */
  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('resume-outline__link')) return;
    const all = links();
    const index = all.indexOf(target as HTMLButtonElement);
    if (index < 0) return;
    const id = target.dataset.outlineId as OutlineSectionId | undefined;
    const page = id ? HIDEABLE[id] : undefined;
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      if (id && page && onMove && (canMove?.(page, direction) ?? true)) {
        event.preventDefault();
        move(id, page, direction);
      }
      return;
    }
    const next =
      event.key === 'ArrowDown'
        ? all[Math.min(index + 1, all.length - 1)]
        : event.key === 'ArrowUp'
          ? all[Math.max(index - 1, 0)]
          : event.key === 'Home'
            ? all[0]
            : event.key === 'End'
              ? all[all.length - 1]
              : null;
    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  return (
    <nav
      ref={navRef}
      className="resume-outline"
      aria-label="Résumé sections"
      data-rail={rail || undefined}
      data-expanded={rail && expanded ? '' : undefined}
      data-pinned={rail && pinned ? '' : undefined}
      onMouseEnter={rail ? () => schedule(true, 140) : undefined}
      onMouseLeave={rail ? () => schedule(false, 260) : undefined}
      onFocus={rail ? () => schedule(true, 0) : undefined}
      onBlur={
        rail
          ? (event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                schedule(false, 0);
              }
            }
          : undefined
      }
      onKeyDown={
        rail
          ? (event) => {
              if (event.key !== 'Escape' || pinned) return;
              setOpen(false);
              (document.activeElement as HTMLElement | null)?.blur();
            }
          : undefined
      }
    >
      <div className="resume-outline__summary">
        <p className="resume-outline__eyebrow">
          <span>Outline</span>
          <span className="tabular-nums">
            {done}/{OUTLINE_SECTIONS.length}
            <span className="sr-only"> sections complete</span>
          </span>
          {rail ? (
            <button
              tabIndex={0}
              type="button"
              className="resume-outline__pin"
              aria-pressed={pinned}
              aria-label={pinned ? 'Unpin the outline' : 'Pin the outline open'}
              title={pinned ? 'Unpin: open on hover only ([)' : 'Pin open ([)'}
              onClick={() => setPinned(!pinned)}
            >
              {pinned ? (
                <PinOffIcon className="h-3 w-3" aria-hidden />
              ) : (
                <PinIcon className="h-3 w-3" aria-hidden />
              )}
            </button>
          ) : null}
        </p>
        {(coachFixes > 0 && (onOpenCoach || onNextFix)) ||
        (hiddenCount > 0 && onShowAll) ||
        (unbackedSkillCount > 0 && onOpenEncyclopedia) ? (
          <div className="resume-outline__chips">
            {coachFixes > 0 && onOpenCoach ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onOpenCoach}
                className="resume-outline__coach"
              >
                <span className="jobs-dot jobs-dot--warn" aria-hidden />
                {coachFixes} {coachFixes === 1 ? 'fix' : 'fixes'} to review
              </button>
            ) : null}
            {coachFixes > 0 && onNextFix ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onNextFix}
                className="resume-outline__next"
                title="Go to the next fix on the page"
              >
                Next fix
                <ChevronRightIcon className="h-3 w-3" aria-hidden />
              </button>
            ) : null}
            {hiddenCount > 0 && onShowAll ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onShowAll}
                className="resume-outline__showall"
                title="Show every hidden section on the page"
              >
                <EyeIcon className="h-3 w-3" aria-hidden />
                Show {hiddenCount} hidden
              </button>
            ) : null}
            {unbackedSkillCount > 0 && onOpenEncyclopedia ? (
              <button
                tabIndex={0}
                type="button"
                onClick={onOpenEncyclopedia}
                className="resume-outline__coach"
                title="Skills listed without bullet proof — inspect in Encyclopedia"
              >
                <span className="jobs-dot jobs-dot--warn" aria-hidden />
                {unbackedSkillCount} unbacked {unbackedSkillCount === 1 ? 'skill' : 'skills'}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {rail ? (
        <span
          className="resume-outline__ring"
          style={{ ['--done' as string]: `${(done / OUTLINE_SECTIONS.length) * 100}%` }}
          aria-hidden
        >
          {done}
        </span>
      ) : null}

      <ul className="resume-outline__list" onKeyDown={onListKeyDown}>
        {rows.map((section) => {
          const isCurrent = current === section.id;
          const count = issues?.[section.id] ?? 0;
          const pageSection = HIDEABLE[section.id];
          const isHidden = pageSection ? hidden.has(pageSection) : false;
          const row = info[section.id];
          const share = spaceBudget?.[section.id]?.percent ?? 0;
          const movable = pageSection && onMove && !isHidden;
          return (
            <li
              key={section.id}
              className="resume-outline__row"
              data-hidden={isHidden || undefined}
            >
              <button
                tabIndex={0}
                type="button"
                onClick={() => onSelect(section.id)}
                aria-current={isCurrent ? 'true' : undefined}
                aria-keyshortcuts={movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                data-outline-id={section.id}
                title={`${section.label} — ${row.detail}${share > 0 ? ` · ~${share}% of page` : ''}`}
                className={cn('resume-outline__link', isCurrent && 'is-current')}
              >
                <section.icon className="resume-outline__icon" strokeWidth={1.75} aria-hidden />
                <span className="resume-outline__label">{section.label}</span>
                {row.stat ? (
                  <span className="resume-outline__stat" aria-hidden>
                    {row.stat}
                  </span>
                ) : null}
                {count > 0 ? (
                  <span className="resume-outline__count" aria-hidden>
                    {count}
                  </span>
                ) : null}
                <span className="resume-outline__dot" data-status={row.status} aria-hidden />
                {share > 0 && !isHidden ? (
                  <span className="resume-outline__meter" aria-hidden>
                    <span style={{ width: `${Math.min(100, Math.max(6, share))}%` }} />
                  </span>
                ) : null}
                <span className="sr-only">
                  , {STATUS_LABEL[row.status]}, {row.detail}
                  {isHidden ? ', hidden from the page' : ''}
                  {count > 0 ? `, ${count} coach ${count === 1 ? 'note' : 'notes'}` : ''}
                </span>
              </button>
              {/* Always in the DOM; the collapsed rail hides them until it opens. */}
              {movable || onCopy || (pageSection && onToggleHidden) ? (
                <span className="resume-outline__actions">
                  {movable ? (
                    <>
                      <button
                        tabIndex={0}
                        type="button"
                        className="resume-outline__act"
                        aria-label={`Move ${section.label} up on the page`}
                        title="Move up (⌥↑)"
                        disabled={!(canMove?.(pageSection, -1) ?? true)}
                        onClick={() => move(section.id, pageSection, -1)}
                      >
                        <ArrowUpIcon className="h-3 w-3" aria-hidden />
                      </button>
                      <button
                        tabIndex={0}
                        type="button"
                        className="resume-outline__act"
                        aria-label={`Move ${section.label} down on the page`}
                        title="Move down (⌥↓)"
                        disabled={!(canMove?.(pageSection, 1) ?? true)}
                        onClick={() => move(section.id, pageSection, 1)}
                      >
                        <ArrowDownIcon className="h-3 w-3" aria-hidden />
                      </button>
                    </>
                  ) : null}
                  {onCopy && row.status !== 'empty' ? (
                    <button
                      tabIndex={0}
                      type="button"
                      className="resume-outline__act"
                      aria-label={`Copy ${section.label} as plain text`}
                      title="Copy as plain text"
                      onClick={() => onCopy(section.id)}
                    >
                      <CopyIcon className="h-3 w-3" aria-hidden />
                    </button>
                  ) : null}
                  {pageSection && onToggleHidden ? (
                    <button
                      tabIndex={0}
                      type="button"
                      className="resume-outline__act resume-outline__eye"
                      aria-label={`${isHidden ? 'Show' : 'Hide'} ${section.label} on the page`}
                      title={isHidden ? 'Hidden from the page — show it' : 'Hide from the page'}
                      onClick={() => onToggleHidden(pageSection, !isHidden)}
                    >
                      {isHidden ? (
                        <EyeOffIcon className="h-3 w-3" aria-hidden />
                      ) : (
                        <EyeIcon className="h-3 w-3" aria-hidden />
                      )}
                    </button>
                  ) : null}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </nav>
  );
}
