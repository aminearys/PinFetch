import { describe, expect, it } from 'vitest';
import type { ImageRecord, ScanRecord } from '../models/types.js';
import { api, makeNormalizedImage, seedStaticScan, startStaticApp } from './helpers.js';

describe('scan management', () => {
  it('lists and fetches scans, and returns 404 for a missing scan', async () => {
    const images = [1, 2, 3].map((n) =>
      makeNormalizedImage({
        pinId: `5000${n}`,
        imageUrl: `https://i.pinimg.com/originals/aa/bb/${n}.png`,
        format: 'png',
        title: `Scan image ${n}`,
      }),
    );
    const app = await startStaticApp({ images });
    try {
      const { scan } = await seedStaticScan(app);

      const list = await api<{ scans: ScanRecord[] }>(app.baseUrl, '/api/scans');
      expect(list.status).toBe(200);
      expect(list.body.scans.map((item) => item.id)).toContain(scan.id);

      const fetched = await api<ScanRecord>(app.baseUrl, `/api/scans/${scan.id}`);
      expect(fetched.status).toBe(200);
      expect(fetched.body.id).toBe(scan.id);
      expect(fetched.body.imagesFound).toBe(3);

      const missing = await api<{ error: { code: string } }>(app.baseUrl, '/api/scans/does-not-exist');
      expect(missing.status).toBe(404);
    } finally {
      await app.close();
    }
  });

  it('paginates scan images by offset and by afterIndex', async () => {
    const images = [1, 2, 3].map((n) =>
      makeNormalizedImage({
        pinId: `5100${n}`,
        imageUrl: `https://i.pinimg.com/originals/cc/dd/${n}.png`,
        format: 'png',
        title: `Paged image ${n}`,
      }),
    );
    const app = await startStaticApp({ images });
    try {
      const { scan } = await seedStaticScan(app);

      const firstPage = await api<{ total: number; images: ImageRecord[] }>(
        app.baseUrl,
        `/api/scans/${scan.id}/images?limit=2&offset=0`,
      );
      expect(firstPage.body.total).toBe(3);
      expect(firstPage.body.images.map((image) => image.pinId)).toEqual(['51001', '51002']);

      const secondPage = await api<{ total: number; images: ImageRecord[] }>(
        app.baseUrl,
        `/api/scans/${scan.id}/images?limit=2&offset=2`,
      );
      expect(secondPage.body.total).toBe(3);
      expect(secondPage.body.images.map((image) => image.pinId)).toEqual(['51003']);

      const afterFirst = await api<{ total: number; images: ImageRecord[] }>(
        app.baseUrl,
        `/api/scans/${scan.id}/images?limit=2&afterIndex=0`,
      );
      expect(afterFirst.body.images.map((image) => image.pinId)).toEqual(['51002', '51003']);
    } finally {
      await app.close();
    }
  });

  it('deletes a finished scan and its images, but refuses to delete a running scan', async () => {
    const images = [1, 2].map((n) =>
      makeNormalizedImage({
        pinId: `5200${n}`,
        imageUrl: `https://i.pinimg.com/originals/ee/ff/${n}.png`,
        format: 'png',
        title: `Delete image ${n}`,
      }),
    );
    const app = await startStaticApp({ images });
    try {
      const { scan } = await seedStaticScan(app);

      const queued = await api<{ id: string }>(app.baseUrl, '/api/searches', {
        method: 'POST',
        body: { query: 'do not delete while running' },
      });
      const refused = await api<{ error: { message: string } }>(app.baseUrl, `/api/scans/${queued.body.id}`, {
        method: 'DELETE',
      });
      expect(refused.status).toBe(400);

      const deleted = await api<{ deleted: boolean }>(app.baseUrl, `/api/scans/${scan.id}`, {
        method: 'DELETE',
      });
      expect(deleted.status).toBe(200);
      expect(deleted.body.deleted).toBe(true);

      const gone = await api<{ error: { code: string } }>(app.baseUrl, `/api/scans/${scan.id}`);
      expect(gone.status).toBe(404);

      const imagesGone = await api<{ error: { code: string } }>(app.baseUrl, `/api/scans/${scan.id}/images`);
      expect(imagesGone.status).toBe(404);

      const missing = await api<{ error: { code: string } }>(app.baseUrl, '/api/scans/does-not-exist', {
        method: 'DELETE',
      });
      expect(missing.status).toBe(404);
    } finally {
      await app.close();
    }
  });
});