import { describe, expect, it } from 'vitest';
import { extractionErrorCopy } from './resumeIntakeErrors';

describe('extractionErrorCopy', () => {
  it.each([
    'resume_upload_daily_limit',
    'resume_storage_limit_reached',
    'resume_retained_limit_reached',
  ])('preserves quota guidance without offering an immediate retry for %s', (code) => {
    const copy = extractionErrorCopy(code, 'Wait until the limit resets.');
    expect(copy.message).toBe('Wait until the limit resets.');
    expect(copy.canRetry).toBe(false);
  });

  it('explains a password-protected file and does not offer a retry', () => {
    const copy = extractionErrorCopy('encrypted_file');
    expect(copy.title).toMatch(/password protected/i);
    expect(copy.canRetry).toBe(false);
  });

  it('explains a spoofed extension', () => {
    expect(extractionErrorCopy('spoofed_format').message).toMatch(/re-export/i);
  });

  // The scanned-PDF case is the single most common intake failure, and generic
  // "no text found" copy leaves people with no idea what to do next.
  it('gives PDF-specific guidance when a PDF has no text layer', () => {
    const pdf = extractionErrorCopy('no_text', undefined, 'pdf');
    expect(pdf.message).toMatch(/selectable text/i);

    const other = extractionErrorCopy('no_text', undefined, 'docx');
    expect(other.message).not.toMatch(/selectable text/i);
    expect(other.message).toMatch(/paste/i);
  });

  it('marks only transient failures as retryable', () => {
    for (const code of ['extraction_busy', 'extraction_unavailable', 'extraction_timeout']) {
      expect(extractionErrorCopy(code).canRetry, code).toBe(true);
    }
    for (const code of [
      'unsupported_format',
      'spoofed_format',
      'encrypted_file',
      'corrupt_file',
      'no_text',
      'invalid_encoding',
      'file_too_large',
      'extracted_text_too_large',
    ]) {
      expect(extractionErrorCopy(code).canRetry, code).toBe(false);
    }
  });

  it('prefers the server message for the size and format families', () => {
    expect(
      extractionErrorCopy('file_too_large', 'resume files must be 25MB or smaller').message,
    ).toBe('resume files must be 25MB or smaller');
  });

  // Substring-matching prose is exactly the bug this module exists to prevent:
  // a message like "HTTP 500: unsupported" must not be read as a bad file type.
  it('treats an unknown code as transient regardless of the message text', () => {
    const copy = extractionErrorCopy(undefined, 'resume python parser HTTP 500: unsupported');
    expect(copy.canRetry).toBe(true);
    expect(copy.title).not.toMatch(/not supported/i);
  });
});
