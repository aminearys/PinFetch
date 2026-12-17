import fs from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { DownloadJobRecord, DownloadJobSnapshot, ScanRecord } from '../models/types.js';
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

describe('scan and image search', () => {
  it('filters scans and images by text', async () => {
    const images = [
      makeNormalizedImage({ pinId: '70001', title: 'Alpha image', imageUrl: 'https://example.test/alpha.png' }),
      makeNormalizedImage({ pinId: '70002', title: 'Beta image', imageUrl: 'https://example.test/beta.png' }),
    ];
    const app = await startStaticApp({ images });
    try {
      const { scan } = await seedStaticScan(app, 'https://www.pinterest.com/tester/kitchen-ideas/');
      const scans = await api<{ scans: ScanRecord[] }>(app.baseUrl, '/api/scans?q=kitchen');
      expect(scans.status).toBe(200);
      expect(scans.body.scans.map((item) => item.id)).toContain(scan.id);

      const found = await api<{ total: number; images: { title: string }[] }>(
        app.baseUrl,
        `/api/scans/${scan.id}/images?q=Alpha`,
      );
      expect(found.status).toBe(200);
      expect(found.body.total).toBe(1);
      expect(found.body.images[0].title).toBe('Alpha image');

      const missing = await api<{ total: number; images: unknown[] }>(
        app.baseUrl,
        `/api/scans/${scan.id}/images?q=Nope`,
      );
      expect(missing.body.total).toBe(0);
      expect(missing.body.images).toHaveLength(0);
    } finally {
      await app.close();
    }
  });
});

describe('disk space checks', () => {
  it('rejects a download job when free space is below the configured limit', async () => {
    const images = [
      makeNormalizedImage({ pinId: '71001', imageUrl: 'https://example.test/disk.png' }),
    ];
    const app = await startStaticApp({
      images,
      config: { minimumFreeSpaceBytes: 10_000_000_000_000 },
    });
    try {
      const { scan } = await seedStaticScan(app);
      const response = await api<{ error: { message: string } }>(app.baseUrl, '/api/downloads', {
        method: 'POST',
        body: { scanId: scan.id },
      });
      expect(response.status).toBe(400);
      expect(response.body.error.message).toMatch(/not enough free disk space/i);
    } finally {
      await app.close();
    }
  });
});

describe('download pacing settings', () => {
  it('saves and validates the download delay', async () => {
    const app = await startStaticApp({ images: [] });
    try {
      const updated = await api<{ downloadDelayMs: number }>(app.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { downloadDelayMs: 125 },
      });
      expect(updated.status).toBe(200);
      expect(updated.body.downloadDelayMs).toBe(125);

      const invalid = await api<{ error: { message: string } }>(app.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { downloadDelayMs: 9000 },
      });
      expect(invalid.status).toBe(400);
    } finally {
      await app.close();
    }
  });
});

describe('interrupted job resume', () => {
  it('resumes interrupted jobs through the bulk endpoint', async () => {
    const dataDir = await makeTempDir('resume-data');
    const downloadDir = await makeTempDir('resume-downloads');
    const fileServer = await startTestImageServer({
      delays: { '/r1.png': 500 },
    });
    const images = [
      makeNormalizedImage({
        pinId: '72001',
        imageUrl: `${fileServer.url}/r1.png`,
        format: 'png',
        title: 'Resume image 1',
      }),
    ];

    let app: TestApp | null = await startStaticApp({ images, dataDir, downloadDir });
    let jobId = '';
    try {
      await api(app.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { maxConcurrentDownloads: 1 },
      });
      const { scan } = await seedStaticScan(app, 'https://www.pinterest.com/tester/resume-board/');
      const started = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
        method: 'POST',
        body: { scanId: scan.id },
      });
      jobId = started.body.id;

      await waitFor(async () => (fileServer.counts['/r1.png'] ?? 0) === 1);
      await sleep(10);
      await app.close();
      app = null;

      app = await startStaticApp({ images, dataDir, downloadDir });
      const restarted = app;
      const before = await api<{ jobs: DownloadJobRecord[] }>(restarted.baseUrl, '/api/downloads');
      const interrupted = before.body.jobs.find((job) => job.id === jobId);
      expect(interrupted?.status).toBe('interrupted');

      const resumed = await api<{ jobs: DownloadJobRecord[] }>(
        restarted.baseUrl,
        '/api/downloads/resume-interrupted',
        { method: 'POST' },
      );
      expect(resumed.status).toBe(200);
      expect(resumed.body.jobs.map((job) => job.id)).toContain(jobId);

      const finalJob = await waitFor(async () => {
        const current = await api<DownloadJobRecord>(restarted.baseUrl, `/api/downloads/${jobId}`);
        return current.body.status === 'completed' && current.body.completedItems === 1 ? current.body : null;
      });
      expect(finalJob.completedItems).toBe(1);
      expect(finalJob.failedItems).toBe(0);
    } finally {
      if (app) await app.close();
      await fileServer.close();
    }
  });
});

describe('backup and restore', () => {
  it('exports and restores scans and settings', async () => {
    const images = [
      makeNormalizedImage({ pinId: '73001', title: 'Backup image', imageUrl: 'https://example.test/backup.png' }),
    ];
    const first = await startStaticApp({ images });
    let backup: any;
    let scanId = '';
    try {
      await api(first.baseUrl, '/api/settings', {
        method: 'PUT',
        body: { maxImagesPerScan: 777 },
      });
      const { scan } = await seedStaticScan(first);
      scanId = scan.id;

      const started = await api<{ id: string }>(first.baseUrl, '/api/downloads', {
        method: 'POST',
        body: { scanId: scan.id },
      });
      await waitFor(async () => {
        const job = await api<{ status: string }>(first.baseUrl, `/api/downloads/${started.body.id}`);
        return job.body.status === 'completed' ? job.body : null;
      });

      const exported = await api<any>(first.baseUrl, '/api/system/backup');
      expect(exported.status).toBe(200);
      expect(exported.body.version).toBe(1);
      expect(exported.body.settings.maxImagesPerScan).toBe(777);
      expect(exported.body.scans.some((scan: any) => scan.id === scanId)).toBe(true);
      backup = exported.body;
    } finally {
      await first.close();
    }

    const second = await startStaticApp({ images: [] });
    try {
      const restored = await api<{
        restoredScans: number;
        restoredImages: number;
        restoredJobs: number;
        restoredDownloadItems: number;
      }>(second.baseUrl, '/api/system/restore', { method: 'POST', body: { backup, confirm: true } });
      expect(restored.status).toBe(200);
      expect(restored.body.restoredScans).toBe(1);
      expect(restored.body.restoredImages).toBe(1);
      expect(restored.body.restoredJobs).toBe(1);
      expect(restored.body.restoredDownloadItems).toBe(1);

      const jobsAfterRestore = await api<{ jobs: { id: string }[] }>(second.baseUrl, '/api/downloads');
      expect(jobsAfterRestore.body.jobs).toHaveLength(1);

      const restoredAgain = await api<{
        restoredScans: number;
        restoredImages: number;
        restoredJobs: number;
        restoredDownloadItems: number;
      }>(second.baseUrl, '/api/system/restore', { method: 'POST', body: { backup, confirm: true } });
      expect(restoredAgain.status).toBe(200);
      const jobsAfterSecondRestore = await api<{ jobs: { id: string }[] }>(second.baseUrl, '/api/downloads');
      expect(jobsAfterSecondRestore.body.jobs).toHaveLength(1);

      const settings = await api<{ maxImagesPerScan: number }>(second.baseUrl, '/api/settings');
      expect(settings.body.maxImagesPerScan).toBe(777);

      const scans = await api<{ scans: { id: string }[] }>(second.baseUrl, '/api/scans');
      expect(scans.body.scans.map((scan) => scan.id)).toContain(scanId);

      const restoreWithoutConfirm = await api<{ error: { message: string } }>(
        second.baseUrl,
        '/api/system/restore',
        { method: 'POST', body: { backup } },
      );
      expect(restoreWithoutConfirm.status).toBe(400);
    } finally {
      await second.close();
    }
  });
});