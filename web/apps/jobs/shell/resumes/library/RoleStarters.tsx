import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon, EyeIcon } from 'lucide-react';
import { JobsDialogHeader } from '@jobs/design/components/JobsDialogHeader';
import { RESUME_TEMPLATES, ResumeTemplate } from '../ResumeTemplate';
import { ResumeDialog } from '../workspace/ResumeWorkspaceUi';
import { ROLE_BLUEPRINTS, type RoleBlueprint } from './roleBlueprints';
import { STARTER_ICONS, StarterCover, StarterMark } from './StarterArt';
import './roleStarters.css';

/** Two rows of cards on a wide page. The rest wait behind a button. */
const FIRST_SHOWN = 8;

export function RoleStarters({
  onPreview,
  onStart,
  disabled,
  compact,
  shortcuts,
}: {
  onPreview: (index: number) => void;
  onStart: (role: RoleBlueprint) => void;
  disabled: boolean;
  compact: boolean;
  shortcuts: boolean;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? ROLE_BLUEPRINTS : ROLE_BLUEPRINTS.slice(0, FIRST_SHOWN);
  const more = (
    <button
      tabIndex={0}
      type="button"
      className="jobs-btn-soft justify-self-start"
      aria-expanded={all}
      onClick={() => setAll((open) => !open)}
    >
      {all ? 'Show fewer' : `Show all ${ROLE_BLUEPRINTS.length} starters`}
    </button>
  );
  if (shortcuts) {
    return (
      <div className="grid gap-3">
        <div className="resume-starters resume-starters--shortcuts">
          {shown.map((role, index) => (
            <button
              tabIndex={0}
              key={role.id}
              type="button"
              className="resume-starter-link"
              onClick={() => onPreview(index)}
              aria-haspopup="dialog"
              aria-label={`Preview ${role.label}`}
            >
              <StarterMark role={role} />
              <span>{role.label}</span>
              <EyeIcon size={15} aria-hidden />
            </button>
          ))}
        </div>
        {more}
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <div className="resume-starters" data-compact={compact || undefined}>
        {shown.map((role, index) => {
          const Icon = STARTER_ICONS[role.id];
          return (
            <div key={role.id} className="resume-starter" data-role={role.id}>
              <button
                tabIndex={0}
                type="button"
                className="resume-starter__preview"
                onClick={() => onPreview(index)}
                aria-label={`Preview ${role.label}`}
                aria-haspopup="dialog"
              >
                <span className="resume-starter__art">
                  <StarterCover role={role} />
                </span>
                <span className="resume-starter__details">
                  <span className="resume-starter__name">
                    <Icon size={17} aria-hidden />
                    {role.label}
                  </span>
                  <span className="resume-starter__blurb">{role.blurb}</span>
                </span>
                <span className="resume-starter__peek">
                  <EyeIcon size={15} aria-hidden />
                  Preview
                </span>
              </button>
              <button
                tabIndex={disabled ? -1 : 0}
                type="button"
                className="resume-starter__use"
                disabled={disabled}
                onClick={() => onStart(role)}
                aria-label={`Use starter for ${role.label}`}
              >
                <span>Use starter</span>
                <ArrowRightIcon size={15} aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      {more}
    </div>
  );
}

/** Fit the same letter-width page the editor uses without creating a résumé or a history entry. */
export function RolePreview({
  index,
  onChange,
  onClose,
  onStart,
  disabled,
}: {
  index: number;
  onChange: (index: number) => void;
  onClose: () => void;
  onStart: (role: RoleBlueprint) => void;
  disabled: boolean;
}) {
  const titleId = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const role = ROLE_BLUEPRINTS[index]!;
  const count = ROLE_BLUEPRINTS.length;
  const template = RESUME_TEMPLATES.find((t) => t.id === role.mapping.templateId);
  const step = (delta: number) => onChange((index + count + delta) % count);

  useLayoutEffect(() => {
    const container = sheet.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const fit = () => container.style.setProperty('--fit', String(container.clientWidth / 816));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <ResumeDialog open onClose={onClose} labelledBy={titleId} className="resume-sample max-w-3xl">
      <div
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            step(event.key === 'ArrowLeft' ? -1 : 1);
          }
        }}
      >
        <JobsDialogHeader
          titleId={titleId}
          title={<span aria-live="polite">{role.label}</span>}
          description={template?.label}
          leading={<StarterMark role={role} className="resume-sample__art" />}
          onClose={onClose}
          actions={
            <>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                data-icon-only
                aria-label="Previous starter"
                onClick={() => step(-1)}
              >
                <ChevronLeftIcon size={16} aria-hidden />
              </button>
              <span className="resume-sample__position">
                {index + 1} / {count}
              </span>
              <button
                tabIndex={0}
                type="button"
                className="jobs-btn-soft"
                data-icon-only
                aria-label="Next starter"
                onClick={() => step(1)}
              >
                <ChevronRightIcon size={16} aria-hidden />
              </button>
            </>
          }
        />
        <div className="resume-sample__body">
          <div ref={sheet} className="resume-sample__sheet">
            <div className="resume-sample__page" key={role.id}>
              <ResumeTemplate mapping={role.mapping} />
            </div>
          </div>
        </div>
        <div className="jobs-dialog__foot">
          <p className="me-auto text-xs text-ink2">
            Replace the parts in brackets with your own. Export lists any that are left.
          </p>
          <button
            tabIndex={disabled ? -1 : 0}
            type="button"
            className="jobs-btn-hue"
            disabled={disabled}
            onClick={() => onStart(role)}
          >
            Use starter <ArrowRightIcon size={15} aria-hidden />
          </button>
        </div>
      </div>
    </ResumeDialog>
  );
}
