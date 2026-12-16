/**
 * User-facing copy for résumé intake failures.
 *
 * The server sends a stable machine-readable `code` alongside its message, and
 * this maps that code to guidance. Matching on the code rather than the prose is
 * load-bearing: a message like "resume python parser HTTP 500: unsupported"
 * would substring-match "unsupported" and tell someone to pick a different file
 * type when the real problem is that the reader is down.
 */

export interface IntakeErrorCopy {
  title: string;
  message: string;
  /** True when the same file is worth trying again unchanged. */
  canRetry: boolean;
}

const PDF_NO_TEXT_HINT =
  'This looks like a scanned PDF. Export a version with selectable text, or paste the text instead.';

export function showProviderSettings(code?: string): boolean {
  return (
    code === 'resume_ai_key_required' ||
    code === 'resume_ai_unavailable' ||
    code === 'resume_ai_parse_failed'
  );
}

export function extractionErrorCopy(
  code: string | undefined,
  fallbackMessage?: string,
  formatId?: string,
): IntakeErrorCopy {
  switch (code) {
    case 'resume_ai_key_required':
      return {
        title: 'Connect an AI key',
        message: fallbackMessage ?? 'Add an LLM API key in Settings → AI to import a résumé.',
        canRetry: false,
      };
    case 'resume_ai_parse_failed':
    case 'resume_ai_unavailable':
    case 'resume_ai_empty':
      return {
        title: 'AI couldn’t read this résumé',
        message: fallbackMessage ?? 'Check your provider in Settings → AI and try again.',
        canRetry: code !== 'resume_ai_empty',
      };
    case 'unsupported_format':
      return {
        title: 'That file type is not supported',
        message: fallbackMessage ?? 'Choose one of the supported résumé formats.',
        canRetry: false,
      };
    case 'spoofed_format':
      return {
        title: "The file contents don't match its name",
        message:
          'The extension says one format but the contents are another. Re-export the file and try again.',
        canRetry: false,
      };
    case 'encrypted_file':
      return {
        title: 'This file is password protected',
        message: 'Remove the password or export an unprotected copy, then upload it again.',
        canRetry: false,
      };
    case 'corrupt_file':
      return {
        title: "This file couldn't be opened",
        message:
          'It may be damaged or incomplete. Re-export it from the original app and try again.',
        canRetry: false,
      };
    case 'no_text':
      return {
        title: 'No readable text found',
        message:
          formatId === 'pdf'
            ? PDF_NO_TEXT_HINT
            : 'This file has no extractable text. Paste your résumé text instead.',
        canRetry: false,
      };
    case 'invalid_encoding':
      return {
        title: "The text couldn't be decoded",
        message: 'Save the file as UTF-8 and upload it again.',
        canRetry: false,
      };
    case 'file_too_large':
      return {
        title: 'This file is too large',
        message: fallbackMessage ?? 'Choose a smaller file.',
        canRetry: false,
      };
    case 'extracted_text_too_large':
      return {
        title: 'This document is too long',
        message:
          'It holds more text than the parser can read. Trim it to the most relevant pages and try again.',
        canRetry: false,
      };
    case 'empty_file':
      return {
        title: 'This file is empty',
        message: 'Choose a résumé with content.',
        canRetry: false,
      };
    case 'resume_upload_daily_limit':
      return {
        title: 'Daily processing limit reached',
        message:
          fallbackMessage ?? 'Try again tomorrow (UTC). Your saved résumés are still available.',
        canRetry: false,
      };
    case 'resume_storage_limit_reached':
    case 'resume_retained_limit_reached':
      return {
        title: 'Retained résumé limit reached',
        message: fallbackMessage ?? 'Files in trash count until their recovery period ends.',
        canRetry: false,
      };
    case 'invalid_upload':
      return {
        title: "The upload didn't go through",
        message: 'Choose the file again.',
        canRetry: true,
      };
    case 'extraction_timeout':
      return {
        title: 'Reading this file took too long',
        message: 'Try again, or paste your résumé text instead.',
        canRetry: true,
      };
    case 'extraction_busy':
    case 'extraction_unavailable':
      return {
        title: 'The document reader is busy',
        message: 'Give it a moment and try again. Your file was not changed.',
        canRetry: true,
      };
    default:
      return {
        title: "That upload didn't work",
        message: fallbackMessage ?? 'Something went wrong reading this file. Try again.',
        canRetry: true,
      };
  }
}
