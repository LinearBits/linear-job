import { describe, expect, it } from 'vitest';
import {
  FALLBACK_RESUME_FORMATS,
  buildAcceptAttribute,
  findFileFormat,
  formatExtensionList,
  formatExtensionSentence,
  formatFileSize,
  normalizeExtension,
  validateIntakeFile,
  withPortableImports,
  type ResumeFileFormat,
} from './resumeFormats';

const WIDE_FORMATS: ResumeFileFormat[] = [
  {
    id: 'pdf',
    label: 'PDF',
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf'],
    maxBytes: 25 * 1024 * 1024,
  },
  {
    id: 'odt',
    label: 'OpenDocument text',
    extensions: ['.odt'],
    mimeTypes: ['application/vnd.oasis.opendocument.text'],
    maxBytes: 25 * 1024 * 1024,
  },
  {
    id: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown'],
    mimeTypes: ['text/markdown'],
    // Deliberately stricter than the global ceiling.
    maxBytes: 1024 * 1024,
  },
];

const TWENTY_FIVE_MB = 25 * 1024 * 1024;

function fileOfSize(name: string, size: number, type = ''): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe('normalizeExtension', () => {
  it('lowercases and ignores names without a usable extension', () => {
    expect(normalizeExtension('Resume.PDF')).toBe('.pdf');
    expect(normalizeExtension('resume')).toBe('');
    expect(normalizeExtension('.gitignore')).toBe('');
    expect(normalizeExtension('resume.')).toBe('');
  });
});

describe('findFileFormat', () => {
  it('prefers the extension over the browser-reported MIME type', () => {
    // Browsers frequently report octet-stream for .odt; the extension is truth.
    const match = findFileFormat(
      { name: 'cv.odt', type: 'application/octet-stream' },
      WIDE_FORMATS,
    );
    expect(match?.id).toBe('odt');
  });

  it('falls back to the MIME type when there is no extension', () => {
    expect(findFileFormat({ name: 'resume', type: 'application/pdf' }, WIDE_FORMATS)?.id).toBe(
      'pdf',
    );
  });

  it('returns null when neither signal matches', () => {
    expect(findFileFormat({ name: 'photo.png', type: 'image/png' }, WIDE_FORMATS)).toBeNull();
  });
});

describe('buildAcceptAttribute', () => {
  it('includes every extension and mime type once', () => {
    const accept = buildAcceptAttribute(WIDE_FORMATS).split(',');
    expect(accept).toContain('.md');
    expect(accept).toContain('.markdown');
    expect(accept).toContain('application/vnd.oasis.opendocument.text');
    expect(new Set(accept).size).toBe(accept.length);
  });
});

describe('extension lists', () => {
  it('renders a compact list for supporting text', () => {
    expect(formatExtensionList(FALLBACK_RESUME_FORMATS)).toBe('PDF, DOCX, TXT, Markdown');
  });

  it('renders a conjunction list for prose', () => {
    expect(formatExtensionSentence(FALLBACK_RESUME_FORMATS)).toBe('PDF, DOCX, TXT, or Markdown');
    // One name per format: ".md" and ".markdown" both read as Markdown.
    expect(formatExtensionSentence(WIDE_FORMATS)).toBe('PDF, ODT, or Markdown');
    expect(formatExtensionSentence(FALLBACK_RESUME_FORMATS.slice(0, 2))).toBe('PDF or DOCX');
    expect(formatExtensionSentence(FALLBACK_RESUME_FORMATS.slice(0, 1))).toBe('PDF');
  });
});

describe('withPortableImports', () => {
  it('adds the browser imports to the narrow catalog', () => {
    const accepted = withPortableImports(FALLBACK_RESUME_FORMATS);
    expect(formatExtensionSentence(accepted)).toBe('PDF, DOCX, TXT, Markdown, or JSON');
    expect(buildAcceptAttribute(accepted).split(',')).toEqual(
      expect.arrayContaining(['.md', '.markdown', '.json']),
    );
    expect(validateIntakeFile(fileOfSize('cv.md', 10), accepted, TWENTY_FIVE_MB)).toBeNull();
    expect(validateIntakeFile(fileOfSize('cv.json', 10), accepted, TWENTY_FIVE_MB)).toBeNull();
  });

  it('never lists a format twice when the reader already takes it', () => {
    const accepted = withPortableImports(WIDE_FORMATS);
    expect(formatExtensionSentence(accepted)).toBe('PDF, ODT, Markdown, or JSON');
    // The reader's own Markdown limit still applies.
    expect(
      validateIntakeFile(fileOfSize('cv.md', 2 * 1024 * 1024), accepted, TWENTY_FIVE_MB)?.code,
    ).toBe('file_too_large');
  });
});

describe('formatFileSize', () => {
  it('renders whole megabytes without a decimal', () => {
    expect(formatFileSize(TWENTY_FIVE_MB)).toBe('25MB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2MB');
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe('1.5MB');
    expect(formatFileSize(400 * 1024)).toBe('400KB');
  });
});

describe('validateIntakeFile', () => {
  it('accepts a supported file within the ceiling', () => {
    expect(validateIntakeFile(fileOfSize('cv.odt', 1024), WIDE_FORMATS, TWENTY_FIVE_MB)).toBeNull();
  });

  it('names the supported formats when the type is wrong', () => {
    const error = validateIntakeFile(
      fileOfSize('photo.png', 10, 'image/png'),
      WIDE_FORMATS,
      TWENTY_FIVE_MB,
    );
    expect(error?.code).toBe('unsupported_format');
    expect(error?.message).toContain('PDF, ODT, or Markdown');
  });

  it('rejects an empty file before it costs a round trip', () => {
    expect(validateIntakeFile(fileOfSize('cv.pdf', 0), WIDE_FORMATS, TWENTY_FIVE_MB)?.code).toBe(
      'empty_file',
    );
  });

  it('rejects a file over the global ceiling', () => {
    const error = validateIntakeFile(
      fileOfSize('cv.pdf', TWENTY_FIVE_MB + 1),
      WIDE_FORMATS,
      TWENTY_FIVE_MB,
    );
    expect(error?.code).toBe('file_too_large');
    expect(error?.message).toContain('25MB');
  });

  // A catalog may cap one format below the overall maximum, and the tighter of
  // the two has to win or the server rejects what the client waved through.
  it("honours a format's own stricter limit", () => {
    const error = validateIntakeFile(
      fileOfSize('cv.md', 2 * 1024 * 1024),
      WIDE_FORMATS,
      TWENTY_FIVE_MB,
    );
    expect(error?.code).toBe('file_too_large');
    expect(error?.message).toContain('1MB');
  });
});
