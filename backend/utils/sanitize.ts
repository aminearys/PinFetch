import fs from 'node:fs/promises';
import path from 'node:path';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

interface SegmentOptions {
  fallback: string;
  maxLength: number;
  separator: ' ' | '-';
}

function sanitizeSegment(value: string, options: SegmentOptions): string {
  const { fallback, maxLength, separator } = options;
  let result = String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, separator);

  if (separator === '-') {
    result = result.replace(/[\s_-]+/g, '-');
  } else {
    result = result.replace(/\s+/g, ' ');
  }

  result = result.replace(new RegExp(`^[\\s.${separator === '-' ? '-' : ''}]+`), '');
  result = result.replace(new RegExp(`[\\s.${separator === '-' ? '-' : ''}]+$`), '');
  result = result.slice(0, maxLength).replace(new RegExp(`[\\s.${separator === '-' ? '-' : ''}]+$`), '');

  if (!result) result = fallback;
  if (WINDOWS_RESERVED.test(result)) result = `${result}${separator === '-' ? '-file' : '-files'}`;
  return result || fallback;
}

/** Safe folder name that cannot escape its parent directory. */
export function sanitizeFolderName(value: string, fallback = 'pinfetch'): string {
  return sanitizeSegment(value, { fallback, maxLength: 60, separator: ' ' });
}

/** Safe single filename part, using hyphens instead of spaces. */
export function sanitizeFilenamePart(value: string, fallback: string, maxLength = 50): string {
  const result = sanitizeSegment(value, { fallback, maxLength, separator: '-' });
  return result === fallback ? fallback : result;
}

export function buildImageFilename(position: number, pinId: string, title: string, format: string): string {
  const index = String(position + 1).padStart(4, '0');
  const idPart = sanitizeFilenamePart(pinId, 'pin', 28);
  const titlePart = title.trim() ? sanitizeFilenamePart(title, '', 48) : '';
  const base = titlePart && titlePart !== idPart ? `${index}_${idPart}_${titlePart}` : `${index}_${idPart}`;
  return `${base}.${format.toLowerCase()}`;
}

/** Find a non-existing path by adding -2, -3, ... before the extension. */
export async function uniqueFilePath(dir: string, filename: string): Promise<string> {
  const ext = path.extname(filename);
  const stem = ext ? filename.slice(0, -ext.length) : filename;
  for (let counter = 1; counter < 100_000; counter++) {
    const candidate = path.join(dir, counter === 1 ? filename : `${stem}-${counter}${ext}`);
    try {
      await fs.access(candidate);
    } catch {
      return candidate;
    }
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`);
}
