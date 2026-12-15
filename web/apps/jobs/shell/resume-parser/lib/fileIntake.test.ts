import { describe, expect, it } from 'vitest';
import type { FileFormatDescriptor } from './types';
import {
  SUPPORTED_FORMATS,
  buildAcceptAttribute,
  extractionErrorCopy,
  findFileFormat,
  formatExtensionList,
  formatExtractionMetric,
  formatFileSize,
  preferredExtractionMetrics,
  validateIntakeFile,
} from './fileIntake';

const formats: FileFormatDescriptor[] = [
  {
    id: 'pdf',
    label: 'PDF',
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf'],
    maxBytes: 5_000,
    description: 'PDF document',
    limitations: [],
  },
  {
    id: 'html',
    label: 'HTML',
    extensions: ['html', 'htm'],
    mimeTypes: ['text/html'],
    maxBytes: 3_000,
    description: 'Web document',
    limitations: [],
  },
];

describe('file intake helpers', () => {
  it('builds the picker accept value from the live catalog', () => {
    expect(buildAcceptAttribute(formats)).toBe('.pdf,application/pdf,.html,.htm,text/html');
  });

  it('lists the accepted extensions, as alternatives in the refusal', () => {
    expect(formatExtensionList(formats)).toBe('PDF, HTML, HTM');
    expect(
      validateIntakeFile({ name: 'photo.png', size: 10 }, formats, 10_000).error,
    ).toMatchObject({ title: 'Unsupported file type', message: 'Choose PDF, HTML, or HTM.' });
  });

  it('matches case-insensitive extensions before MIME types', () => {
    expect(findFileFormat({ name: 'Resume.PDF', type: '' }, formats)?.id).toBe('pdf');
    expect(findFileFormat({ name: 'resume', type: 'text/html' }, formats)?.id).toBe('html');
  });

  it('applies the stricter global or format size limit', () => {
    const result = validateIntakeFile({ name: 'resume.html', size: 3_001 }, formats, 10_000);
    expect(result.error?.code).toBe('FILE_TOO_LARGE');
    expect(result.error?.message).toContain('2.9 KB');
    expect(validateIntakeFile({ name: 'resume.pdf', size: 1 }, formats, 0).error?.code).toBe(
      'FILE_TOO_LARGE',
    );
  });

  it('turns extraction failure codes into actionable copy', () => {
    const neutralNoText = extractionErrorCopy({ code: 'NO_TEXT' });
    expect(neutralNoText.title).toBe('No readable text found');
    expect(neutralNoText.message).not.toContain('PDF');
    expect(extractionErrorCopy({ code: 'NO_TEXT', formatId: 'pdf' }).message).toContain('PDF');
    expect(extractionErrorCopy({ code: 'DOCUMENT_ENCRYPTED' }).canRetry).toBe(false);
    expect(extractionErrorCopy({ code: 'CORRUPT_FILE' }).canRetry).toBe(false);
    expect(extractionErrorCopy({ code: 'SPOOFED_FORMAT' }).canRetry).toBe(false);
    expect(extractionErrorCopy({ code: 'INVALID_ENCODING' }).canRetry).toBe(false);
  });

  it('uses the txt id for plain text in the supported formats', () => {
    expect(SUPPORTED_FORMATS.find((format) => format.extensions.includes('txt'))?.id).toBe('txt');
  });

  it('formats file size and prioritizes useful extraction metrics', () => {
    expect(formatFileSize(1_500_000)).toBe('1.4 MB');
    expect(formatFileSize(5_000)).toBe('4.9 KB');
    expect(formatFileSize(512)).toBe('512 B');
    expect(preferredExtractionMetrics({ links: 2, words: 614, pages: 2 })).toEqual([
      ['pages', 2],
      ['words', 614],
      ['links', 2],
    ]);
  });

  it('names extraction metrics with count-aware nouns', () => {
    expect(formatExtractionMetric('pages', 1)).toBe('1 page');
    expect(formatExtractionMetric('words', 1_614)).toBe('1,614 words');
    expect(formatExtractionMetric('tables', 2)).toBe('2 tables');
    expect(formatExtractionMetric('imageCount', 3)).toBe('3 image count');
  });
});
