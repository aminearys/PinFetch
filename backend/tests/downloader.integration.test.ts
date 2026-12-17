import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  DownloadItemRecord,
  DownloadJobRecord,
  DownloadJobSnapshot,
  DownloadStats,
  ImageRecord,
} from '../models/types.js';
import {
  api,
  makeNormalizedImage,
  seedStaticScan,
  sleep,
  startStaticApp,
  startTestImageServer,
  TINY_PNG,
  waitFor,
  type TestImageServer,
} from './helpers.js';
import type { NormalizedImage } from '../models/types.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function getJob(baseUrl: string, jobId: string): Promise<DownloadJobRecord> {
  const response = await api<DownloadJobRecord>(baseUrl, `/api/downloads/${jobId}`);
  if (response.status !== 200) throw new Error(`GET job failed: ${JSON.stringify(response.body)}`);
  return response.body;
}

async function waitForJob(
  baseUrl: string,
  jobId: string,
  predicate: (job: DownloadJobRecord) => boolean = (job) =>
    ['completed', 'failed', 'cancelled', 'interrupted'].includes(job.status),
): Promise<DownloadJobRecord> {
  return waitFor(async () => {
    const job = await getJob(baseUrl, jobId);
    return predicate(job) ? job : null;
  });
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
}

function pngImages(server: TestImageServer, pinIds: string[], paths?: string[]): NormalizedImage[] {
  return pinIds.map((pinId, index) =>
    makeNormalizedImage({
      pinId,
      imageUrl: `${server.url}${paths?.[index] ?? `/image-${pinId}.png`}`,
      format: 'png',
      width: 1080,
      height: 1350,
      title: `Modern / Kitchen: Idea ${pinId}?`,
      sourceBoard: 'Kitchen',
    }),
  );
}

describe('download engine integration', () => {
  it('downloads concurrently within the configured limit, writes safe files, and reports progress', async () => {
    const server = await startTestImageServer({
      delays: { '/one.png': 180, '/two.png': 180, '/three.png': 180, '/four.png': 180 },
    });
    cleanups.push(() => server.close());

    const images = pngImages(server, ['1001', '1002', '1003', '1004'], ['/one.png', '/two.png', '/three.png', '/four.png']);
    const app = await startStaticApp({ images, settings: { maxConcurrentDownloads: 3 } });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);
    const created = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
      method: 'POST',
      body: { scanId: scan.id },
    });
    expect(created.status).toBe(201);
    expect(created.body.folderName).toBe('tester-kitchen-ideas');
    expect(created.body.archiveRequested).toBe(false);
    expect(created.body.totalItems).toBe(4);

    // Observe live speed and ETA while the job is running.
    const running = await waitFor(async () => {
      const job = await getJob(app.baseUrl, created.body.id);
      return job.status === 'running' && job.completedItems >= 1 && (job.speedBps ?? 0) > 0 ? job : null;
    });
    expect(running.speedBps).toBeGreaterThan(0);
    expect(running.etaSeconds).not.toBeNull();
    expect(running.etaSeconds).toBeGreaterThanOrEqual(0);

    const job = await waitForJob(app.baseUrl, created.body.id);
    expect(job.status).toBe('completed');
    expect(job.phase).toBe('done');
    expect(job.completedItems).toBe(4);
    expect(job.failedItems).toBe(0);
    expect(job.skippedItems).toBe(0);
    expect(job.cancelledItems).toBe(0);
    expect(job.downloadedBytes).toBe(TINY_PNG.length * 4);
    expect(job.archivePath).toBeNull();
    expect(job.folderName).toBe('tester-kitchen-ideas');

    // Concurrency is bounded and actually parallel.
    expect(server.getMaxActive()).toBeGreaterThanOrEqual(2);
    expect(server.getMaxActive()).toBeLessThanOrEqual(3);
    for (const route of ['/one.png', '/two.png', '/three.png', '/four.png']) {
      expect(server.counts[route]).toBe(1);
    }

    // Files are organized in a per-scan folder with safe, ordered names.
    const files = await listFiles(job.destDir);
    expect(files).toHaveLength(4);
    expect(files.every((name) => name.endsWith('.png'))).toBe(true);
    expect(files.every((name) => !/[<>:"/\\|?*]/.test(name))).toBe(true);
    expect(files.every((name) => !name.includes('..'))).toBe(true);
    expect(files.join('|')).not.toMatch(/Bad|Kitchen:/); // illegal punctuation was removed
    for (const name of files) {
      const content = await fs.readFile(path.join(job.destDir, name));
      expect(content.equals(TINY_PNG)).toBe(true);
    }
    expect(files.some((name) => name.endsWith('.part'))).toBe(false);

    const scanImages = await api<{ images: ImageRecord[] }>(app.baseUrl, `/api/scans/${scan.id}/images`);
    expect(scanImages.body.images.every((image) => image.downloadStatus === 'completed')).toBe(true);
    expect(scanImages.body.images.every((image) => image.downloadedSize === TINY_PNG.length)).toBe(true);
    expect(scanImages.body.images.every((image) => image.downloadedPath && files.includes(path.basename(image.downloadedPath)))).toBe(true);

    const jobs = await api<{ jobs: DownloadJobRecord[]; stats: DownloadStats }>(app.baseUrl, '/api/downloads');
    expect(jobs.body.jobs[0].id).toBe(job.id);
    expect(jobs.body.stats.totalDownloadedBytes).toBe(TINY_PNG.length * 4);
    expect(jobs.body.stats.completedItems).toBe(4);
    expect(jobs.body.stats.failedItems).toBe(0);
    expect(jobs.body.stats.activeJobs).toBe(0);

    // The proxy serves images stored by a scan and refuses unknown hosts.
    const proxy = await fetch(`${app.baseUrl}/api/image-proxy?url=${encodeURIComponent(images[0].imageUrl)}`);
    expect(proxy.status).toBe(200);
    expect(proxy.headers.get('content-type')).toContain('image/png');
    expect(Buffer.from(await proxy.arrayBuffer()).equals(TINY_PNG)).toBe(true);

    const blocked = await api<{ error: { code: string } }>(
      app.baseUrl,
      `/api/image-proxy?url=${encodeURIComponent(`${server.url}/unknown.png`)}`,
    );
    expect(blocked.status).toBe(400);
    expect(blocked.body.error.code).toBe('IMAGE_HOST_NOT_ALLOWED');
  });

  it('retries temporary failures, validates file content, and isolates broken or missing images', async () => {
    const server = await startTestImageServer({
      failures: { '/retry.png': [503, 503], '/missing.png': [404] },
      bodies: { '/bad.html': '<html><body>Not an image</body></html>' },
    });
    cleanups.push(() => server.close());

    const images = [
      makeNormalizedImage({ pinId: '2001', imageUrl: `${server.url}/retry.png`, format: 'png', title: 'Retry works' }),
      makeNormalizedImage({ pinId: '2002', imageUrl: `${server.url}/bad.html`, format: 'png', title: 'Broken image' }),
      makeNormalizedImage({ pinId: '2003', imageUrl: `${server.url}/missing.png`, format: 'png', title: 'Missing image' }),
      makeNormalizedImage({ pinId: '2004', imageUrl: `${server.url}/ok.png`, format: 'png', title: 'Healthy image' }),
    ];
    const app = await startStaticApp({ images, settings: { maxConcurrentDownloads: 2 } });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);
    const created = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
      method: 'POST',
      body: { scanId: scan.id },
    });
    const job = await waitForJob(app.baseUrl, created.body.id);

    expect(job.status).toBe('completed');
    expect(job.completedItems).toBe(2);
    expect(job.failedItems).toBe(2);
    expect(job.skippedItems).toBe(0);
    expect(job.cancelledItems).toBe(0);

    expect(server.counts['/retry.png']).toBe(3);
    expect(server.counts['/bad.html']).toBe(1);
    expect(server.counts['/missing.png']).toBe(1);
    expect(server.counts['/ok.png']).toBe(1);

    const failed = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${job.id}/items?status=failed&limit=20`);
    expect(failed.body.itemTotal).toBe(2);
    const broken = failed.body.items.find((item) => item.pinId === '2002');
    const missing = failed.body.items.find((item) => item.pinId === '2003');
    expect(broken?.error).toMatch(/text\/html instead of an image/i);
    expect(broken?.attempts).toBe(1);
    expect(missing?.error).toMatch(/HTTP 404/);
    expect(missing?.error).toMatch(/URL refresh|did not return a different URL/i);

    const completed = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${job.id}/items?status=completed`);
    expect(completed.body.itemTotal).toBe(2);
    const retryItem = completed.body.items.find((item) => item.pinId === '2001');
    expect(retryItem?.attempts).toBe(3);
    expect(retryItem?.bytesDownloaded).toBe(TINY_PNG.length);
    expect(retryItem?.destPath && path.basename(retryItem.destPath)).toContain('Retry-works');

    const files = await listFiles(job.destDir);
    expect(files).toHaveLength(2);
    expect(files.some((name) => name.includes('Retry-works'))).toBe(true);
    expect(files.some((name) => name.includes('Healthy-image'))).toBe(true);
    expect(files.some((name) => name.endsWith('.part'))).toBe(false);

    const scanImages = await api<{ images: ImageRecord[] }>(app.baseUrl, `/api/scans/${scan.id}/images`);
    expect(scanImages.body.images.find((image) => image.pinId === '2001')?.downloadStatus).toBe('completed');
    expect(scanImages.body.images.find((image) => image.pinId === '2002')?.downloadStatus).toBe('failed');
    expect(scanImages.body.images.find((image) => image.pinId === '2003')?.downloadStatus).toBe('failed');
    expect(scanImages.body.images.find((image) => image.pinId === '2004')?.downloadStatus).toBe('completed');
  });

  it('retries failed downloads through the API after all automatic attempts fail', async () => {
    const server = await startTestImageServer({ failures: { '/flaky.png': [503, 503, 503] } });
    cleanups.push(() => server.close());
    const images = [makeNormalizedImage({ pinId: '3001', imageUrl: `${server.url}/flaky.png`, format: 'png', title: 'Flaky' })];
    const app = await startStaticApp({ images, settings: { maxConcurrentDownloads: 2 } });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);
    const created = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
      method: 'POST',
      body: { scanId: scan.id },
    });
    const firstRun = await waitForJob(app.baseUrl, created.body.id);
    expect(firstRun.status).toBe('completed');
    expect(firstRun.failedItems).toBe(1);
    expect(firstRun.completedItems).toBe(0);
    expect(server.counts['/flaky.png']).toBe(3);

    const failedItems = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${firstRun.id}/items?status=failed`);
    expect(failedItems.body.items[0].attempts).toBe(3);
    expect(failedItems.body.items[0].error).toContain('HTTP 503');

    const retried = await api<DownloadJobRecord>(app.baseUrl, `/api/downloads/${firstRun.id}/retry`, { method: 'POST' });
    expect(retried.status).toBe(200);
    expect(retried.body.status === 'running' || retried.body.status === 'completed').toBe(true);

    const secondRun = await waitForJob(app.baseUrl, firstRun.id, (job) => job.status === 'completed' && job.finishedAt !== null && job.completedItems === 1);
    expect(secondRun.failedItems).toBe(0);
    expect(secondRun.completedItems).toBe(1);
    expect(secondRun.downloadedBytes).toBe(TINY_PNG.length);
    expect(server.counts['/flaky.png']).toBe(4);

    const completedItems = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${firstRun.id}/items?status=completed`);
    expect(completedItems.body.items[0].attempts).toBe(1);
    expect(await listFiles(secondRun.destDir)).toHaveLength(1);
  });

  it('refreshes an expired image URL once through the authorized provider', async () => {
    const server = await startTestImageServer({ failures: { '/expired.png': [404] } });
    cleanups.push(() => server.close());
    const images = [
      makeNormalizedImage({
        pinId: '4001',
        imageUrl: `${server.url}/expired.png`,
        format: 'png',
        title: 'Expired pin',
      }),
    ];
    const app = await startStaticApp({
      images,
      settings: { maxConcurrentDownloads: 2 },
      refreshImages: (pinUrl) => {
        expect(pinUrl).toBe('https://www.pinterest.com/pin/4001/');
        return [
          makeNormalizedImage({
            pinId: '4001',
            imageUrl: `${server.url}/fresh.png`,
            format: 'png',
            title: 'Expired pin',
            width: 1080,
            height: 1350,
          }),
        ];
      },
    });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);
    const created = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
      method: 'POST',
      body: { scanId: scan.id },
    });
    const job = await waitForJob(app.baseUrl, created.body.id);

    expect(job.status).toBe('completed');
    expect(job.completedItems).toBe(1);
    expect(job.failedItems).toBe(0);
    expect(server.counts['/expired.png']).toBe(1);
    expect(server.counts['/fresh.png']).toBe(1);

    const items = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${job.id}/items`);
    expect(items.body.items[0]).toMatchObject({
      status: 'completed',
      attempts: 1,
      pinId: '4001',
      finalUrl: `${server.url}/fresh.png`,
      bytesDownloaded: TINY_PNG.length,
    });
    expect(path.basename(items.body.items[0].destPath)).toBe('0001_4001_Expired-pin.png');
    expect((await fs.readFile(items.body.items[0].destPath)).equals(TINY_PNG)).toBe(true);
  });

  it('pauses in-flight downloads, resumes them, and does not start new items while paused', async () => {
    const server = await startTestImageServer({
      delays: { '/slow1.png': 220, '/slow2.png': 220, '/slow3.png': 220 },
    });
    cleanups.push(() => server.close());
    const images = pngImages(server, ['5001', '5002', '5003'], ['/slow1.png', '/slow2.png', '/slow3.png']);
    const app = await startStaticApp({ images, settings: { maxConcurrentDownloads: 1 } });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);
    const created = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
      method: 'POST',
      body: { scanId: scan.id },
    });

    const paused = await api<DownloadJobRecord>(app.baseUrl, `/api/downloads/${created.body.id}/pause`, { method: 'POST' });
    expect(paused.status).toBe(200);
    expect(paused.body.status).toBe('paused');

    await waitFor(async () => server.counts['/slow1.png'] === 1);
    await sleep(320);

    const whilePaused = await getJob(app.baseUrl, created.body.id);
    expect(whilePaused.status).toBe('paused');
    expect(whilePaused.completedItems).toBe(1);
    expect(whilePaused.cancelledItems).toBe(0);
    expect(server.counts['/slow1.png']).toBe(1);
    expect(server.counts['/slow2.png'] ?? 0).toBe(0);
    expect(server.counts['/slow3.png'] ?? 0).toBe(0);

    const resumed = await api<DownloadJobRecord>(app.baseUrl, `/api/downloads/${created.body.id}/resume`, { method: 'POST' });
    expect(resumed.status).toBe(200);
    expect(resumed.body.status === 'running' || resumed.body.status === 'completed').toBe(true);

    const finished = await waitForJob(app.baseUrl, created.body.id);
    expect(finished.status).toBe('completed');
    expect(finished.completedItems).toBe(3);
    expect(finished.failedItems).toBe(0);
    expect(finished.cancelledItems).toBe(0);
    expect(server.counts['/slow2.png']).toBe(1);
    expect(server.counts['/slow3.png']).toBe(1);
    expect(await listFiles(finished.destDir)).toHaveLength(3);
  });

  it('cancels active and queued downloads, aborts in-flight requests, and removes partial files', async () => {
    const server = await startTestImageServer({
      delays: { '/slow1.png': 260, '/slow2.png': 260, '/slow3.png': 260 },
    });
    cleanups.push(() => server.close());
    const images = pngImages(server, ['5101', '5102', '5103'], ['/slow1.png', '/slow2.png', '/slow3.png']);
    const app = await startStaticApp({ images, settings: { maxConcurrentDownloads: 1 } });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);
    const created = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
      method: 'POST',
      body: { scanId: scan.id },
    });
    await waitFor(async () => (server.counts['/slow1.png'] ?? 0) === 1);

    const cancelled = await api<DownloadJobRecord>(app.baseUrl, `/api/downloads/${created.body.id}/cancel`, { method: 'POST' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');

    const final = await waitForJob(
      app.baseUrl,
      created.body.id,
      (job) => job.status === 'cancelled' && job.cancelledItems === 3,
    );
    expect(final.completedItems).toBe(0);
    expect(final.failedItems).toBe(0);
    expect(final.cancelledItems).toBe(3);
    expect(final.phase).toBe('done');
    expect(server.counts['/slow2.png'] ?? 0).toBe(0);
    expect(server.counts['/slow3.png'] ?? 0).toBe(0);

    await sleep(80);
    expect(await listFiles(final.destDir)).toEqual([]);

    const activeItems = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${final.id}/items?status=active`);
    expect(activeItems.body.itemTotal).toBe(0);

    const scanImages = await api<{ images: ImageRecord[] }>(app.baseUrl, `/api/scans/${scan.id}/images`);
    expect(scanImages.body.images.every((image) => image.downloadStatus === 'cancelled')).toBe(true);
    expect(scanImages.body.images.some((image) => image.downloadedPath !== null)).toBe(false);
  });

  it('creates a ZIP archive for bulk collections and keeps the downloaded files', async () => {
    const server = await startTestImageServer({});
    cleanups.push(() => server.close());
    const images = pngImages(server, ['6001', '6002', '6003']);
    const app = await startStaticApp({ images, settings: { maxConcurrentDownloads: 3 } });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);
    const created = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', {
      method: 'POST',
      body: { scanId: scan.id, zip: true },
    });
    expect(created.body.archiveRequested).toBe(true);

    const job = await waitForJob(app.baseUrl, created.body.id);
    expect(job.status).toBe('completed');
    expect(job.completedItems).toBe(3);
    expect(job.archiveError).toBeNull();
    expect(job.archivePath).toBeTruthy();
    expect(job.archivePath!.endsWith('.zip')).toBe(true);
    expect(job.archiveSize).toBeGreaterThan(0);
    expect((await fs.stat(job.archivePath!)).size).toBe(job.archiveSize);

    const zip = new AdmZip(job.archivePath!);
    const entries = zip.getEntries().filter((entry) => !entry.isDirectory);
    expect(entries).toHaveLength(3);
    expect(entries.every((entry) => entry.entryName.startsWith(`${job.folderName}/`))).toBe(true);
    expect(entries.every((entry) => entry.entryName.endsWith('.png'))).toBe(true);
    for (const entry of entries) {
      expect(entry.getData().equals(TINY_PNG)).toBe(true);
    }
    expect(await listFiles(job.destDir)).toHaveLength(3);
  });

  it('skips duplicates across jobs, avoids filename collisions when dedupe is off, and reports skipped counts', async () => {
    const server = await startTestImageServer({});
    cleanups.push(() => server.close());
    const images = pngImages(server, ['7001', '7002'], ['/dup-a.png', '/dup-b.png']);
    const app = await startStaticApp({ images, settings: { maxConcurrentDownloads: 2 } });
    cleanups.push(() => app.close());

    const { scan } = await seedStaticScan(app);

    const first = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', { method: 'POST', body: { scanId: scan.id } });
    const firstDone = await waitForJob(app.baseUrl, first.body.id);
    expect(firstDone.completedItems).toBe(2);
    const firstFiles = await listFiles(firstDone.destDir);
    expect(firstFiles).toHaveLength(2);

    // Turn dedupe off: the same destination filenames must get a -2 suffix, not overwrite.
    const settingsOff = await api(app.baseUrl, '/api/settings', { method: 'PUT', body: { autoDedupe: false } });
    expect(settingsOff.status).toBe(200);

    const second = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', { method: 'POST', body: { scanId: scan.id } });
    const secondDone = await waitForJob(app.baseUrl, second.body.id);
    expect(secondDone.status).toBe('completed');
    expect(secondDone.completedItems).toBe(2);
    expect(secondDone.skippedItems).toBe(0);

    const secondFiles = await listFiles(secondDone.destDir);
    expect(secondFiles).toHaveLength(4);
    expect(secondFiles.filter((name) => name.includes('-2.png'))).toHaveLength(2);

    const secondItems = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${secondDone.id}/items?status=completed`);
    expect(secondItems.body.items.every((item) => item.destPath.includes('-2.png'))).toBe(true);

    // Turn dedupe back on: all images were already downloaded, so nothing is fetched again.
    const settingsOn = await api(app.baseUrl, '/api/settings', { method: 'PUT', body: { autoDedupe: true } });
    expect(settingsOn.status).toBe(200);

    const third = await api<DownloadJobRecord>(app.baseUrl, '/api/downloads', { method: 'POST', body: { scanId: scan.id } });
    const thirdDone = await waitForJob(app.baseUrl, third.body.id);
    expect(thirdDone.status).toBe('completed');
    expect(thirdDone.completedItems).toBe(0);
    expect(thirdDone.skippedItems).toBe(2);
    expect(thirdDone.failedItems).toBe(0);
    expect(server.counts['/dup-a.png']).toBe(2);
    expect(server.counts['/dup-b.png']).toBe(2);

    const skipped = await api<DownloadJobSnapshot>(app.baseUrl, `/api/downloads/${thirdDone.id}/items?status=skipped`);
    expect(skipped.body.itemTotal).toBe(2);
    expect(skipped.body.items.every((item) => item.skipReason === 'Already downloaded in an earlier job')).toBe(true);

    const scanImages = await api<{ images: ImageRecord[] }>(app.baseUrl, `/api/scans/${scan.id}/images`);
    expect(scanImages.body.images.every((image) => image.downloadStatus === 'completed')).toBe(true);

    // Nothing is left to retry on a fully skipped job.
    const retry = await api<{ error: { code: string } }>(app.baseUrl, `/api/downloads/${thirdDone.id}/retry`, {
      method: 'POST',
    });
    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe('NOTHING_TO_RETRY');
  });
});
