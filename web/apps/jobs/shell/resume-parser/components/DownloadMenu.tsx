import { useMemo, useState } from 'react';
import { DownloadIcon, Loader2Icon } from 'lucide-react';
import {
  announce,
  chromeText,
  cn,
  focusRing,
  formatCount,
  PopupMenu,
  RADIUS_CTRL,
} from '@linearbits/sdk/ui';
import {
  createResumeExport,
  downloadResumeArtifact,
  EXPORT_FORMAT_OPTIONS,
  type ExportFormat,
} from '../lib/resumeExport';
import type { ParserResult } from '../lib/types';
import { getResumeTemplate } from '../templates/catalog';
import { DEFAULT_EXPORT_PREFERENCES } from '../templates/preferences';
import { resumeTemplateEngine } from '../templates/templateEngine';
import { RESUME_WIDGET_IDS, type ResumeWidgetId } from '../templates/types';
import { useExportPreferences } from '../templates/useExportPreferences';

const FORMAT_TONE: Readonly<Record<ExportFormat, string>> = {
  pdf: 'bg-badbg text-bad',
  docx: 'bg-accentbg text-accent',
  html: 'bg-warnbg text-warn',
  markdown: 'bg-panel2 text-ink2',
  json: 'bg-goodbg text-good',
  text: 'bg-panel2 text-ink3',
};

/**
 * Downloads the result in the active template as PDF, Word, HTML, Markdown,
 * JSON, or text, and says which file it saved once the menu closes. Focus
 * goes back to the Download button, as it does when Escape closes the menu.
 */
export function DownloadMenu({
  result,
  disabled = false,
}: {
  readonly result: ParserResult;
  readonly disabled?: boolean;
}) {
  const [preferences, setPreferences] = useExportPreferences();
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const template = getResumeTemplate(preferences.templateId);
  const widgets = useMemo(
    () => resumeTemplateEngine.expand(result.resume, template).widgets,
    [result.resume, template],
  );
  const selected = new Set(preferences.widgetIds);
  const selectedCount = preferences.widgetIds.length;
  const selectedContentCount = widgets.filter(
    (widget) => selected.has(widget.id) && !widget.empty,
  ).length;
  const formatsDisabled = disabled || exporting !== null || selectedContentCount === 0;

  const toggleWidget = (id: ResumeWidgetId) => {
    const widgetIds = selected.has(id)
      ? preferences.widgetIds.filter((candidate) => candidate !== id)
      : RESUME_WIDGET_IDS.filter(
          (candidate) => candidate === id || preferences.widgetIds.includes(candidate),
        );
    setPreferences({ ...preferences, widgetIds });
  };

  const download = async (format: ExportFormat, close: () => void) => {
    if (selectedCount === 0) return;
    setExporting(format);
    setError(null);
    try {
      const artifact = await createResumeExport(result, {
        templateId: preferences.templateId,
        widgetIds: preferences.widgetIds,
        format,
      });
      downloadResumeArtifact(artifact);
      close();
      announce(`Downloaded ${artifact.filename}.`);
    } catch {
      setError('This download could not be created. Please try again.');
    } finally {
      setExporting(null);
    }
  };

  return (
    <PopupMenu
      label="Download the résumé"
      icon={<DownloadIcon className="size-3.5" />}
      text="Download"
    >
      {(close) => (
        <div className="flex w-64 flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2 px-1 pb-1">
            <span className={cn(chromeText.xs, 'font-semibold text-ink')}>Download as</span>
            <small className={cn(chromeText.tight, 'truncate text-ink3')}>
              {template.name} template
            </small>
          </div>
          <div aria-busy={exporting !== null} className="grid grid-cols-2 gap-1">
            {EXPORT_FORMAT_OPTIONS.map((format) => (
              <button
                tabIndex={formatsDisabled ? -1 : 0}
                key={format.id}
                type="button"
                disabled={formatsDisabled}
                onClick={() => void download(format.id, close)}
                className={cn(
                  focusRing,
                  RADIUS_CTRL,
                  'flex items-center gap-1.5 border border-edge px-1.5 py-1 text-start hover:border-[var(--eh-line)] hover:bg-[var(--eh-soft)] disabled:opacity-50',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    chromeText['2xs'],
                    'grid h-6 w-8 shrink-0 place-items-center rounded font-bold tracking-wide',
                    FORMAT_TONE[format.id],
                  )}
                >
                  {format.extension.toUpperCase().slice(0, 4)}
                </span>
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <strong className={cn(chromeText.xs, 'font-semibold text-ink')}>
                    {format.label}
                  </strong>
                  <small className={cn(chromeText.tight, 'text-ink3')}>.{format.extension}</small>
                </span>
                {exporting === format.id && (
                  <Loader2Icon
                    aria-hidden="true"
                    className="size-3.5 animate-spin motion-reduce:animate-none"
                  />
                )}
              </button>
            ))}
          </div>
          <fieldset className="mt-1 flex flex-col gap-1 border-t border-edge px-1 pt-2">
            <legend className="sr-only">Sections to include</legend>
            <div className="flex items-center justify-between gap-2">
              <span className={cn(chromeText.xs, 'font-semibold text-ink')}>
                Sections{' '}
                <small className={cn(chromeText.tight, 'font-normal text-ink3 tabular-nums')}>
                  {formatCount(selectedCount)} selected
                </small>
              </span>
              <span className="flex gap-1">
                <button
                  tabIndex={selectedCount === RESUME_WIDGET_IDS.length ? -1 : 0}
                  type="button"
                  disabled={selectedCount === RESUME_WIDGET_IDS.length}
                  onClick={() =>
                    setPreferences({ ...preferences, widgetIds: [...RESUME_WIDGET_IDS] })
                  }
                  className={cn(
                    focusRing,
                    RADIUS_CTRL,
                    chromeText.tight,
                    'px-1.5 py-0.5 text-ink2 hover:bg-[var(--eh-soft)] disabled:opacity-50',
                  )}
                >
                  Select all
                </button>
                <button
                  tabIndex={0}
                  type="button"
                  onClick={() =>
                    setPreferences({
                      ...preferences,
                      widgetIds: [...DEFAULT_EXPORT_PREFERENCES.widgetIds],
                    })
                  }
                  className={cn(
                    focusRing,
                    RADIUS_CTRL,
                    chromeText.tight,
                    'px-1.5 py-0.5 text-ink2 hover:bg-[var(--eh-soft)]',
                  )}
                >
                  Reset
                </button>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
              {widgets.map((widget) => (
                <label
                  key={widget.id}
                  className={cn(
                    chromeText.xs,
                    'flex min-w-0 items-center gap-1.5 py-0.5',
                    widget.empty ? 'text-ink3' : 'text-ink',
                  )}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(widget.id)}
                    onChange={() => toggleWidget(widget.id)}
                    className="size-3.5 shrink-0 accent-[var(--eh)]"
                  />
                  <span className="truncate">{widget.label}</span>
                  {widget.empty && (
                    <small className={cn(chromeText['2xs'], 'ms-auto shrink-0 text-ink3')}>
                      Empty
                    </small>
                  )}
                </label>
              ))}
            </div>
          </fieldset>
          {selectedCount === 0 && (
            <p role="status" className={cn(chromeText.xs, 'px-1 text-warn')}>
              Select at least one section to export.
            </p>
          )}
          {selectedCount > 0 && selectedContentCount === 0 && (
            <p role="status" className={cn(chromeText.xs, 'px-1 text-warn')}>
              The selected sections are empty in this résumé.
            </p>
          )}
          {error && (
            <p role="alert" className={cn(chromeText.xs, 'px-1 pt-1 text-bad')}>
              {error}
            </p>
          )}
        </div>
      )}
    </PopupMenu>
  );
}
