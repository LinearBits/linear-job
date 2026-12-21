import { describe, expect, it } from 'vitest';
import type { FileFormatDescriptor } from './types';
import { SUPPORTED_FORMATS, findFileFormat } from './fileIntake';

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
  it('matches case-insensitive extensions before MIME types', () => {
    expect(findFileFormat({ name: 'Resume.PDF', type: '' }, formats)?.id).toBe('pdf');
    expect(findFileFormat({ name: 'resume', type: 'text/html' }, formats)?.id).toBe('html');
  });

  it('uses the txt id for plain text in the supported formats', () => {
    expect(SUPPORTED_FORMATS.find((format) => format.extensions.includes('txt'))?.id).toBe('txt');
  });
});
