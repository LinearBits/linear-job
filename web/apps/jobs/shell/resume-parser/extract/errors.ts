/** A file the browser could not turn into text; `code` feeds `extractionErrorCopy`. */
export class ExtractionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ExtractionError';
    this.code = code;
  }
}
