import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ParserResult } from './types';
import {
  createResumeExport,
  downloadResumeArtifact,
  EXPORT_FORMAT_OPTIONS,
  type ResumeExportArtifact,
} from './resumeExport';

const result: ParserResult = {
  parser: {
    id: 'spark-nlp-v1',
    name: 'Spark NLP',
    version: '1.0.0',
    kind: 'nlp',
    description: 'Pipeline',
    capabilities: ['structure'],
  },
  resume: {
    name: 'Zoë Rivera',
    headline: 'Platform Engineer',
    email: 'zoe@example.com',
    phone: '',
    location: 'Chicago, IL',
    links: ['zoe.dev'],
    summary: '<Builds> dependable systems.',
    skills: ['Python', 'Spark'],
    experience: [],
    education: [],
    projects: [],
    certifications: [],
    languages: ['English'],
  },
  diagnostics: {
    confidence: 0.9,
    recognizedSections: ['summary', 'skills'],
    missingFields: [],
    warnings: [],
    metrics: {},
  },
  durationMs: 12,
};

describe('resume export payloads', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uses deterministic accessible filenames and selected widgets only', async () => {
    const artifact = await createResumeExport(result, {
      templateId: 'editorial',
      widgetIds: ['summary'],
      format: 'json',
    });
    const payload = JSON.parse(await artifact.blob.text());

    expect(artifact.filename).toBe('zoe-rivera-spark-nlp-v1-editorial-resume.json');
    expect(payload.widgets.map((widget: { id: string }) => widget.id)).toEqual(['summary']);
    expect(JSON.stringify(payload)).not.toContain('zoe@example.com');
  });

  it('escapes HTML and produces real PDF and DOCX binaries', async () => {
    const html = await createResumeExport(result, {
      templateId: 'signal',
      widgetIds: ['summary', 'skills'],
      format: 'html',
    });
    const htmlText = await html.blob.text();
    expect(htmlText).toContain('&lt;Builds&gt;');
    expect(htmlText).toContain('class="resume resume--split resume--balanced"');
    expect(htmlText).toContain('data-template="signal"');
    expect(htmlText).toContain('--accent: #5d7cff');
    expect(htmlText).toContain('class="chips"');
    expect(htmlText).toContain('Platform Engineer');
    expect(html.blob.type).toBe(html.mediaType);

    const pdf = await createResumeExport(result, {
      templateId: 'signal',
      widgetIds: ['summary', 'skills'],
      format: 'pdf',
    });
    const pdfHeader = new TextDecoder().decode(
      new Uint8Array(await pdf.blob.arrayBuffer()).slice(0, 5),
    );
    expect(pdfHeader).toBe('%PDF-');
    expect(pdf.blob.type).toBe('application/pdf');

    const docx = await createResumeExport(result, {
      templateId: 'signal',
      widgetIds: ['summary', 'skills'],
      format: 'docx',
    });
    expect([...new Uint8Array(await docx.blob.arrayBuffer()).slice(0, 2)]).toEqual([80, 75]);
    expect(docx.blob.type).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('keeps skill chips flowing down the next page after a page break', async () => {
    const many: ParserResult = {
      ...result,
      resume: {
        ...result.resume,
        skills: Array.from({ length: 400 }, (_, index) => `Skill ${index}`),
      },
    };
    const pdf = await createResumeExport(many, {
      templateId: 'signal',
      widgetIds: ['skills'],
      format: 'pdf',
    });
    const text = new TextDecoder('latin1').decode(new Uint8Array(await pdf.blob.arrayBuffer()));
    const pages = text.match(/\/Type\s*\/Page\b(?!s)/g)?.length ?? 0;
    expect(pages).toBeGreaterThan(1);
    expect(pages).toBeLessThan(8);
  });

  it('builds readable Markdown and text payloads from the same widget selection', async () => {
    const markdown = await createResumeExport(result, {
      templateId: 'one-page',
      widgetIds: ['skills'],
      format: 'markdown',
    });
    expect(await markdown.blob.text()).toContain('## Skills\n\n- Python\n- Spark');
    expect(markdown.mediaType).toBe('text/markdown;charset=utf-8');

    const text = await createResumeExport(result, {
      templateId: 'one-page',
      widgetIds: ['languages'],
      format: 'text',
    });
    expect(await text.blob.text()).toBe('Zoë Rivera\n\nLANGUAGES\nEnglish');
    expect(await text.blob.text()).not.toContain('zoe@example.com');
  });

  it('keeps every exposed format extension and Blob media type aligned', async () => {
    for (const format of EXPORT_FORMAT_OPTIONS) {
      const artifact = await createResumeExport(result, {
        templateId: 'one-page',
        widgetIds: ['summary'],
        format: format.id,
      });

      expect(artifact.filename).toMatch(new RegExp(`\\.${format.extension}$`));
      expect(artifact.blob.type).toBe(artifact.mediaType);
      expect(artifact.blob.size).toBeGreaterThan(0);
    }
  });

  it('mounts the download link and revokes its URL after the browser reads it', () => {
    vi.useFakeTimers();
    const click = vi.fn();
    const remove = vi.fn();
    const append = vi.fn();
    const anchor = {
      href: '',
      download: '',
      rel: '',
      type: '',
      hidden: false,
      click,
      remove,
    };
    const createObjectURL = vi.fn(() => 'blob:resume-export');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { append },
    });
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const artifact: ResumeExportArtifact = {
      blob: new Blob(['resume'], { type: 'text/plain;charset=utf-8' }),
      filename: 'candidate-resume.txt',
      mediaType: 'text/plain;charset=utf-8',
      format: 'text',
    };

    downloadResumeArtifact(artifact);

    expect(createObjectURL).toHaveBeenCalledWith(artifact.blob);
    expect(anchor).toMatchObject({
      href: 'blob:resume-export',
      download: artifact.filename,
      rel: 'noopener',
      type: artifact.mediaType,
      hidden: true,
    });
    expect(append).toHaveBeenCalledWith(anchor);
    expect(click).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:resume-export');
  });
});
