import fs from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type {
  DownloadJobRecord,
  DownloadJobSnapshot,
  ImageRecord,
  PublicSettings,
  ScanRecord,
} from '../models/types.js';
import {
  api,
  makeNormalizedImage,
  makeTempDir,
  seedStaticScan,
  sleep,
  startStaticApp,
  startTestImageServer,
  waitFor,
  type TestApp,
} from './helpers.js';

describe('settings validation', () => {
  it('rejects invalid settings and keeps secrets out of the public payload', async () => {
    const app = await startStaticApp({ images: [] });
    try {
      const initial = await api<PublicSettings>(app.baseUrl, '/api/settings');
      expect(initial.status).toBe(200);
      expect(JSON.stringify(initial.body)).not.toMatch(/apiKey|provider/i);

      const invalid = await api<{ error: { message: string } }>(app.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { maxConcurrentDownloads: 99 },
      });
      expect(invalid.status).toBe(400);

      const updated = await api<PublicSettings>(app.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { maxImagesPerScan: 12000, autoDedupe: false },
      });
      expect(updated.status).toBe(200);
      expect(updated.body.maxImagesPerScan).toBe(12000);
      expect(updated.body.autoDedupe).toBe(false);
    } finally {
      await app.close();
    }
  });
});

describe('persistence across application restarts', () => {
  it('keeps scans, images, settings, and download history; marks in-progress jobs interrupted and allows retry', async () => {
    const dataDir = await makeTempDir('persist-data');
    const downloadDir = await makeTempDir('persist-downloads');
    const fileServer = await startTestImageServer({
      delays: { '/p1.png': 160, '/p2.png': 160, '/p3.png': 160 },
    });
    const images = ['81001', '81002', '81003'].map((pinId, index) =>
      makeNormalizedImage({
        pinId,
        imageUrl: `${fileServer.url}/p${index + 1}.png`,
        format: 'png',
        title: `Persisted image ${index + 1}`,
        sourceBoard: 'Persist board',
      }),
    );

    let app: TestApp | null = await startStaticApp({ images, dataDir, downloadDir });
    let jobId = '';
    let scanId = '';
    let firstJobFinishedAt: string | null = null;
    let finalJob: DownloadJobRecord | null = null;

    try {
      const settings = await api<PublicSettings>(app.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { maxConcurrentDownloads: 1, zipMode: 'always', theme: 'dark' },
      });
      expect(settings.status).toBe(200);

      const { scan } = await seedStaticScan(app, 'https://www.pinterest.com/tester/persist-board/');
      expect(scan.status).toBe('completed');
      scanId = scan.id;

      const started = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
        method: 'POST',
        body: { scanId: scan.id },
      });
      jobId = started.body.id;

      // Let the first file start downloading, then close the app mid-job.
      await waitFor(async () => (fileServer.counts['/p1.png'] ?? 0) === 1);
      await sleep(25);
      await app.close();
      app = null;

      // Restart with the same data directory and download directory.
      app = await startStaticApp({ images, dataDir, downloadDir });
      const restartedApp = app;

      const scans = await api<{ scans: ScanRecord[] }>(restartedApp.baseUrl, '/api/scans');
      expect(scans.body.scans.map((item) => item.id)).toContain(scanId);
      const scanAfterRestart = await api<ScanRecord>(restartedApp.baseUrl, `/api/scans/${scanId}`);
      expect(scanAfterRestart.body.status).toBe('completed');
      expect(scanAfterRestart.body.imagesFound).toBe(3);
      const persistedImages = await api<{ total: number; images: ImageRecord[] }>(
        restartedApp.baseUrl,
        `/api/scans/${scanId}/images`,
      );
      expect(persistedImages.body.total).toBe(3);
      expect(persistedImages.body.images.every((image) => image.downloadStatus !== 'downloading')).toBe(true);

      const persistedSettings = await api<PublicSettings>(restartedApp.baseUrl, '/api/settings');
      expect(persistedSettings.body).toMatchObject({
        maxConcurrentDownloads: 1,
        zipMode: 'always',
        theme: 'dark',
        autoDedupe: true,
      });

      const afterRestart = await api<{ jobs: DownloadJobRecord[] }>(restartedApp.baseUrl, '/api/downloads');
      const interrupted = afterRestart.body.jobs.find((job) => job.id === jobId);
      expect(interrupted).toBeDefined();
      expect(interrupted!.status).toBe('interrupted');
      expect(interrupted!.error).toMatch(/closed before this download finished/i);
      expect(interrupted!.phase).toBe('done');
      firstJobFinishedAt = interrupted!.finishedAt;
      expect(firstJobFinishedAt).toBeTruthy();

      const interruptedItems = await api<DownloadJobSnapshot>(
        restartedApp.baseUrl,
        `/api/downloads/${jobId}/items?status=all`,
      );
      expect(interruptedItems.body.items.every((item) => item.status !== 'downloading')).toBe(true);

      // Retry continues the interrupted job and finishes all three files.
      const retry = await api<DownloadJobRecord>(restartedApp.baseUrl, `/api/downloads/${jobId}/retry`, {
        method: 'POST',
      });
      expect(retry.status).toBe(200);
      expect(['running', 'queued', 'completed']).toContain(retry.body.status);

      finalJob = await waitFor(async () => {
        const current = await api<DownloadJobRecord>(restartedApp.baseUrl, `/api/downloads/${jobId}`);
        return current.body.status === 'completed' && current.body.completedItems === 3 ? current.body : null;
      });
      expect(finalJob.failedItems).toBe(0);
      expect(finalJob.cancelledItems).toBe(0);
      expect(finalJob.downloadedBytes).toBeGreaterThan(0);
      expect(finalJob.archiveRequested).toBe(false);
      const files = await fs.readdir(finalJob.destDir);
      expect(files.filter((name) => name.endsWith('.png'))).toHaveLength(3);

      // Restart once more: completed history, stats, settings, and scan data remain.
      await restartedApp.close();
      app = await startStaticApp({ images, dataDir, downloadDir });
      const third = app;

      const history = await api<{ jobs: DownloadJobRecord[]; stats: { completedItems: number; failedItems: number; totalDownloadedBytes: number } }>(
        third.baseUrl,
        '/api/downloads',
      );
      const historyJob = history.body.jobs.find((job) => job.id === jobId);
      expect(historyJob?.status).toBe('completed');
      expect(historyJob?.completedItems).toBe(3);
      expect(historyJob?.archiveRequested).toBe(false);
      expect(historyJob?.finishedAt).not.toBe(firstJobFinishedAt);
      expect(history.body.stats.completedItems).toBe(3);
      expect(history.body.stats.failedItems).toBe(0);
      expect(history.body.stats.totalDownloadedBytes).toBe(finalJob.downloadedBytes);

      const savedScan = await api<{ total: number; images: ImageRecord[] }>(
        third.baseUrl,
        `/api/scans/${scanId}/images`,
      );
      expect(savedScan.body.total).toBe(3);
      expect(savedScan.body.images.every((image) => image.downloadStatus === 'completed')).toBe(true);

      const connection = await fetch(`${third.baseUrl}/api/image-proxy?url=${encodeURIComponent(images[0].imageUrl)}`);
      expect(connection.status).toBe(200);
      expect((await connection.arrayBuffer()).byteLength).toBeGreaterThan(0);
    } finally {
      if (app) await app.close();
      await fileServer.close();
    }
  });
});
