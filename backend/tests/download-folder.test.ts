import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { api, makeNormalizedImage, makeTempDir, seedStaticScan, startStaticApp } from './helpers.js';

describe('download folder checks', () => {
  it('rejects an invalid download folder when saving settings', async () => {
    const tempDir = await makeTempDir('folder-settings');
    const blockerFile = path.join(tempDir, 'not-a-folder');
    await fs.writeFile(blockerFile, 'x');

    const app = await startStaticApp({ images: [] });
    try {
      const response = await api<{ error: { message: string } }>(app.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { downloadDir: blockerFile },
      });

      expect(response.status).toBe(400);
      expect(response.body.error.message).toMatch(/could not be created or is not writable/i);
    } finally {
      await app.close();
    }
  });

  it('rejects download job creation when the configured download folder is invalid', async () => {
    const tempDir = await makeTempDir('folder-job');
    const blockerFile = path.join(tempDir, 'not-a-folder');
    await fs.writeFile(blockerFile, 'x');

    const images = [
      makeNormalizedImage({
        pinId: '53001',
        imageUrl: 'https://i.pinimg.com/originals/aa/bb/53001.png',
        format: 'png',
        title: 'Folder check image',
      }),
    ];
    const app = await startStaticApp({ images, downloadDir: blockerFile });
    try {
      const { scan } = await seedStaticScan(app);
      const response = await api<{ error: { message: string } }>(app.baseUrl, '/api/downloads', {
        method: 'POST',
        body: { scanId: scan.id },
      });

      expect(response.status).toBe(400);
      expect(response.body.error.message).toMatch(/could not be created or is not writable/i);
    } finally {
      await app.close();
    }
  });
});