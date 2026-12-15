import type { ParserResult } from './types';
import { getResumeTemplate } from '../templates/catalog';
import { resumeTemplateEngine } from '../templates/templateEngine';
import type {
  ExpandedResumeTemplate,
  ResumeContentBlock,
  ResumeTemplate,
  ResumeWidget,
  ResumeWidgetId,
} from '../templates/types';
import { toDocx } from './exportDocx';
import { toHtml } from './exportHtml';
import { toPdf } from './exportPdf';
import { visibleWidgets } from './exportShared';

const EXPORT_FORMATS = ['pdf', 'docx', 'html', 'markdown', 'json', 'text'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ResumeExportArtifact {
  blob: Blob;
  filename: string;
  mediaType: string;
  format: ExportFormat;
}

export interface ResumeExportOptions {
  templateId: string;
  widgetIds: readonly ResumeWidgetId[];
  format: ExportFormat;
}

const FORMAT_METADATA: Record<
  ExportFormat,
  { extension: string; mediaType: string; label: string }
> = {
  pdf: { extension: 'pdf', mediaType: 'application/pdf', label: 'PDF' },
  docx: {
    extension: 'docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'Word',
  },
  html: {
    extension: 'html',
    mediaType: 'text/html;charset=utf-8',
    label: 'HTML',
  },
  markdown: {
    extension: 'md',
    mediaType: 'text/markdown;charset=utf-8',
    label: 'Markdown',
  },
  json: {
    extension: 'json',
    mediaType: 'application/json;charset=utf-8',
    label: 'JSON',
  },
  text: {
    extension: 'txt',
    mediaType: 'text/plain;charset=utf-8',
    label: 'Text',
  },
};

export const EXPORT_FORMAT_OPTIONS = EXPORT_FORMATS.map((id) => ({
  id,
  label: FORMAT_METADATA[id].label,
  extension: FORMAT_METADATA[id].extension,
}));

function slug(value: string): string {
  const normalized = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return normalized || 'candidate';
}

function createResumeExportFilename(
  result: ParserResult,
  template: ResumeTemplate,
  format: ExportFormat,
): string {
  return `${slug(result.resume.name)}-${slug(result.parser.id)}-${slug(template.id)}-resume.${FORMAT_METADATA[format].extension}`;
}

function entryLines(block: Extract<ResumeContentBlock, { kind: 'entries' }>): string[] {
  return block.entries.flatMap((entry) => [
    [entry.title, entry.meta].filter(Boolean).join(' — '),
    ...(entry.subtitle ? [entry.subtitle] : []),
    ...entry.details.map((detail) => `• ${detail}`),
  ]);
}

function blockLines(block: ResumeContentBlock): string[] {
  if (block.kind === 'paragraph') return [block.text];
  if (block.kind === 'list') return block.items;
  return entryLines(block);
}

function widgetLines(widget: ResumeWidget): string[] {
  return widget.blocks.flatMap(blockLines);
}

function toPlainText(document: ExpandedResumeTemplate): string {
  const sections = visibleWidgets(document).map(
    (widget) => `${widget.label.toUpperCase()}\n${widgetLines(widget).join('\n')}`,
  );
  return [document.resume.name, ...sections].filter(Boolean).join('\n\n');
}

function toMarkdown(document: ExpandedResumeTemplate): string {
  const sections = visibleWidgets(document).map((widget) => {
    const blocks = widget.blocks
      .map((block) => {
        if (block.kind === 'paragraph') return block.text;
        if (block.kind === 'list') return block.items.map((item) => `- ${item}`).join('\n');
        return block.entries
          .map((entry) => {
            const heading = `### ${entry.title}${entry.meta ? ` — ${entry.meta}` : ''}`;
            const details = entry.details.map((detail) => `- ${detail}`).join('\n');
            return [heading, entry.subtitle, details].filter(Boolean).join('\n');
          })
          .join('\n\n');
      })
      .join('\n\n');
    return `## ${widget.label}\n\n${blocks}`;
  });
  return [`# ${document.resume.name}`, ...sections].join('\n\n');
}

export async function createResumeExport(
  result: ParserResult,
  options: ResumeExportOptions,
): Promise<ResumeExportArtifact> {
  const template = getResumeTemplate(options.templateId);
  const document = resumeTemplateEngine.expand(result.resume, template, options.widgetIds);
  let blob: Blob;
  if (options.format === 'pdf') blob = await toPdf(document);
  else if (options.format === 'docx') blob = await toDocx(document);
  else if (options.format === 'html')
    blob = new Blob([toHtml(document)], {
      type: FORMAT_METADATA.html.mediaType,
    });
  else if (options.format === 'markdown')
    blob = new Blob([toMarkdown(document)], {
      type: FORMAT_METADATA.markdown.mediaType,
    });
  else if (options.format === 'text')
    blob = new Blob([toPlainText(document)], {
      type: FORMAT_METADATA.text.mediaType,
    });
  else {
    blob = new Blob(
      [
        JSON.stringify(
          {
            schemaVersion: 1,
            parser: result.parser,
            template: {
              id: template.id,
              name: template.name,
              layout: template.layout,
              theme: template.theme,
            },
            candidate: result.resume.name,
            widgets: document.widgets.filter((widget) => !widget.empty),
          },
          null,
          2,
        ),
      ],
      { type: FORMAT_METADATA.json.mediaType },
    );
  }
  const mediaType = FORMAT_METADATA[options.format].mediaType;
  const typedBlob = blob.type === mediaType ? blob : blob.slice(0, blob.size, mediaType);
  return {
    blob: typedBlob,
    filename: createResumeExportFilename(result, template, options.format),
    mediaType,
    format: options.format,
  };
}

export function downloadResumeArtifact(artifact: ResumeExportArtifact): void {
  const url = URL.createObjectURL(artifact.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = artifact.filename;
  anchor.rel = 'noopener';
  anchor.type = artifact.mediaType;
  anchor.hidden = true;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}
