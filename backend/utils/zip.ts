import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ZipArchive } from 'archiver';

export interface ZipEntry {
  filePath: string;
  name: string;
}

export interface ZipResult {
  size: number;
}

/** Stream files into a ZIP archive. The archive is written to a temp file, then renamed. */
export async function createZipArchive(
  outputPath: string,
  entries: ZipEntry[],
  options: { signal?: AbortSignal } = {},
): Promise<ZipResult> {
  await fsp.mkdir(path.dirname(outputPath), { recursive: true });
  const tempPath = `${outputPath}.part`;
  await fsp.rm(tempPath, { force: true });

  try {
    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(tempPath);
      const archive = new ZipArchive({ zlib: { level: 6 } });
      let settled = false;

      const cleanup = () => {
        options.signal?.removeEventListener('abort', onAbort);
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          archive.abort();
        } catch {
          // The archiver may already be closed.
        }
        try {
          output.destroy();
        } catch {
          // The stream may already be closed.
        }
        reject(error instanceof Error ? error : new Error(String(error)));
      };
      const onAbort = () => fail(new Error('Archive cancelled'));

      if (options.signal?.aborted) {
        fail(new Error('Archive cancelled'));
        return;
      }
      options.signal?.addEventListener('abort', onAbort, { once: true });

      output.on('close', () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      });
      output.on('error', fail);
      archive.on('error', fail);
      archive.on('warning', (error) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') fail(error);
      });

      archive.pipe(output);
      for (const entry of entries) {
        archive.file(entry.filePath, { name: entry.name });
      }
      archive.finalize().catch(fail);
    });

    await fsp.rm(outputPath, { force: true });
    await fsp.rename(tempPath, outputPath);
    const stat = await fsp.stat(outputPath);
    return { size: stat.size };
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
