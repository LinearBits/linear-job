import {
  inspectZipArchive,
  ZipInspectionError,
  type ZipDirectory,
  type ZipLimits,
} from '@linearbits/shared/zipInspect';
import { ExtractionError } from './errors';

export type { ZipDirectory, ZipLimits };

/** Throws an ExtractionError when the archive is corrupt or would cost too much to open. */
export function inspectZip(buffer: ArrayBuffer, limits: ZipLimits): ZipDirectory {
  try {
    return inspectZipArchive(buffer, limits, {
      requireNonEmpty: false,
      checkEncryption: false,
      checkMethod: false,
    });
  } catch (err) {
    if (err instanceof ZipInspectionError) {
      if (
        err.code === 'TOO_MANY_ENTRIES' ||
        err.code === 'ENTRY_TOO_LARGE' ||
        err.code === 'TOTAL_TOO_LARGE' ||
        err.code === 'RATIO_EXCEEDED'
      ) {
        throw new ExtractionError(
          'FILE_TOO_LARGE',
          'The document expands beyond the safe size limit.',
        );
      }
      throw new ExtractionError('CORRUPT_DOCUMENT', 'The document archive is corrupt.');
    }
    throw err;
  }
}
