import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import express, { type NextFunction, type Request, type Response as ExpressResponse, type Router } from 'express';
import type { AppConfig } from '../config.js';
import type { DownloadItemFilter } from '../services/storage/download.repository.js';
import type { ScanRepository } from '../services/storage/scan.repository.js';
import type { DownloadManager } from '../services/downloader/download.manager.js';
import type { ScanService } from '../services/image_discovery/scan.service.js';
import type { SettingsService } from '../services/settings/settings.service.js';
import { imageUrlKey } from '../services/image_discovery/normalizer.js';
import { parsePositiveInt } from '../utils/async.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { openFolderInFileManager } from '../utils/open-folder.js';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export interface ApiContext {
  config: AppConfig;
  settings: SettingsService;
  scans: ScanService;
  downloads: DownloadManager;
  scanRepo: ScanRepository;
  onShutdownRequest?: () => void;
}

const ITEM_FILTERS: DownloadItemFilter[] = ['all', 'active', 'failed', 'skipped', 'completed'];
const EXTENSION_FRESH_MS = 90_000;

function readExpectedExtensionVersion(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'browser-extension', 'manifest.json'),
    path.resolve(process.cwd(), '..', 'browser-extension', 'manifest.json'),
  ];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
    } catch {
      // Try the next location.
    }
  }
  return null;
}

function requireScan(scanRepo: ScanRepository, id: string) {
  const scan = scanRepo.getScan(id);
  if (!scan) throw new NotFoundError('Scan not found.');
  return scan;
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host === '0:0:0:0:0:0:0:1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  return false;
}

function isPinimgHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'i.pinimg.com' || host === 'pinimg.com' || host.endsWith('.pinimg.com');
}

async function handleImageProxy(req: Request, res: ExpressResponse, ctx: ApiContext): Promise<void> {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) throw new ValidationError('The url query parameter is required.');

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError('The image URL is not valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Only http(s) image URLs can be proxied.');
  }
  if (parsed.username || parsed.password) {
    throw new ValidationError('Image URLs with embedded credentials are not supported.');
  }
  if (!ctx.config.allowPrivateImageHosts && isPrivateHostname(parsed.hostname)) {
    throw new ValidationError('The image proxy refuses local and private network addresses.');
  }

  // The proxy only serves Pinterest's image CDN or URLs that a stored scan already contains.
  const knownImage =
    ctx.scanRepo.hasImageUrl(rawUrl) || (parsed.href !== rawUrl && ctx.scanRepo.hasImageUrl(parsed.href));
  if (!isPinimgHost(parsed.hostname) && !knownImage) {
    throw new ValidationError('That image host is not allowed by the PinFetch image proxy.', 'IMAGE_HOST_NOT_ALLOWED');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  req.on('close', onClose);

  try {
    let response: Response;
    try {
      response = await fetch(parsed.href, {
        method: 'GET',
        headers: {
          'User-Agent': 'PinFetch/1.0 (local personal downloader)',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,video/mp4,video/*;q=0.8',
          // Forward Range so browsers can seek and play video previews.
          ...(req.get('range') ? { Range: req.get('range')! } : {}),
        },
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch {
      if (!res.headersSent) res.status(502).json({ error: { code: 'IMAGE_FETCH_FAILED', message: 'Could not load this image.' } });
      return;
    }

    if (response.url) {
      try {
        const finalUrl = new URL(response.url);
        if (!ctx.config.allowPrivateImageHosts && isPrivateHostname(finalUrl.hostname)) {
          res.status(502).json({ error: { code: 'IMAGE_HOST_NOT_ALLOWED', message: 'The image redirected to a private address.' } });
          return;
        }
      } catch {
        // Ignore malformed final URLs and continue with the response.
      }
    }

    if (!response.ok || !response.body) {
      res.status(response.status === 404 ? 404 : 502).json({ error: { code: 'IMAGE_UNAVAILABLE', message: 'The image is not available.' } });
      return;
    }

    const contentType = (response.headers.get('content-type') ?? 'application/octet-stream').toLowerCase();
    if (!contentType.startsWith('image/') && !contentType.startsWith('video/') && !contentType.startsWith('application/octet-stream')) {
      res.status(502).json({ error: { code: 'IMAGE_INVALID', message: 'The remote server did not return an image or video.' } });
      return;
    }

    res.setHeader('Content-Type', contentType);
    if (response.status === 206) res.status(206);
    const rangeHeader = req.get('range');
    if (rangeHeader) res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    const contentRange = response.headers.get('content-range');
    if (contentRange) res.setHeader('Content-Range', contentRange);
    const length = response.headers.get('content-length');
    if (length) res.setHeader('Content-Length', length);

    await pipeline(Readable.fromWeb(response.body as never), res);
  } finally {
    clearTimeout(timer);
    req.off('close', onClose);
  }
}


async function handleVideoProxy(req: Request, res: ExpressResponse, ctx: ApiContext): Promise<void> {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) throw new ValidationError('The url query parameter is required.');

  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { throw new ValidationError('The video URL is not valid.'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Only http(s) video URLs can be proxied.');
  }
  if (parsed.username || parsed.password) {
    throw new ValidationError('Video URLs with embedded credentials are not supported.');
  }
  if (!ctx.config.allowPrivateImageHosts && isPrivateHostname(parsed.hostname)) {
    throw new ValidationError('The video proxy refuses local and private network addresses.');
  }
  const known = ctx.scanRepo.hasImageUrl(rawUrl) || (parsed.href !== rawUrl && ctx.scanRepo.hasImageUrl(parsed.href));
  if (!isPinimgHost(parsed.hostname) && !known) {
    throw new ValidationError('That video host is not allowed by the PinFetch video proxy.', 'IMAGE_HOST_NOT_ALLOWED');
  }

  const cacheDir = path.join(process.cwd(), 'data', 'video-cache');
  await fsp.mkdir(cacheDir, { recursive: true });
  const hash = crypto.createHash('sha1').update(rawUrl).digest('hex');
  const cached = path.join(cacheDir, hash + '.mp4');

  if (!fs.existsSync(cached)) {
    // Convert HLS (or any input) to MP4 with ffmpeg.
    await new Promise<void>((resolve, reject) => {
      const proc = spawn('ffmpeg', ['-y', '-i', parsed.href, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', cached], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      proc.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); if (stderr.length > 4000) stderr = stderr.slice(-4000); });
      const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 120000);
      proc.on('error', (err) => { clearTimeout(timer); reject(new ValidationError('Could not start ffmpeg to convert this video.')); });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && fs.existsSync(cached)) resolve();
        else { try { fs.rmSync(cached, { force: true }); } catch {} reject(new ValidationError('Could not convert this video to MP4.')); }
      });
    });
  }

  const stat = await fsp.stat(cached);
  const range = req.get('range');
  let start = 0;
  let end = stat.size - 1;
  if (range) {
    const m = range.match(/bytes=(\d+)-(\d*)/);
    if (m) {
      start = Number(m[1]);
      if (m[2]) end = Number(m[2]);
    }
  }
  if (start > end || start >= stat.size) {
    res.status(416).setHeader('Content-Range', 'bytes */' + stat.size).end();
    return;
  }
  res.status(range ? 206 : 200);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Content-Length', String(end - start + 1));
  if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + stat.size);
  const stream = fs.createReadStream(cached, { start, end });
  stream.pipe(res);
  stream.on('error', () => { if (!res.writableEnded) res.end(); });
}


export function createApiRouter(ctx: ApiContext): Router {
  const router = express.Router();
  let extensionHeartbeat: { version: string; at: number } | null = null;

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      name: 'PinFetch',
      version: '1.0.0',
    });
  });

  router.post('/extension/heartbeat', (req, res) => {
    const body = req.body ?? {};
    const version = typeof body.version === 'string' ? body.version.trim().slice(0, 40) : '';
    if (!version) {
      throw new ValidationError('version is required.');
    }
    extensionHeartbeat = { version, at: Date.now() };
    res.json({ ok: true });
  });

  router.get('/extension/status', (_req, res) => {
    const now = Date.now();
    const expectedVersion = readExpectedExtensionVersion();
    let state: 'connected' | 'outdated' | 'stale' | 'missing' = 'missing';
    if (extensionHeartbeat) {
      if (now - extensionHeartbeat.at > EXTENSION_FRESH_MS) state = 'stale';
      else if (expectedVersion && extensionHeartbeat.version !== expectedVersion) state = 'outdated';
      else state = 'connected';
    }
    res.json({
      state,
      version: extensionHeartbeat ? extensionHeartbeat.version : null,
      expectedVersion,
      lastSeenAt: extensionHeartbeat ? new Date(extensionHeartbeat.at).toISOString() : null,
    });
  });

  // Local shutdown button. This app has no login. Localhost only.
  router.post('/system/shutdown', (req, res) => {
    const host = req.hostname || '';
    const local = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (!local || !ctx.onShutdownRequest) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Shutdown is only available on this computer.' } });
      return;
    }
    res.json({ shuttingDown: true });
    setTimeout(() => ctx.onShutdownRequest!(), 150);
  });

  router.get('/settings', (_req, res) => {
    res.json(ctx.settings.getPublic());
  });

  router.put('/settings', (req, res) => {
    res.json(ctx.settings.update(req.body ?? {}));
  });

  router.post('/imports', async (req, res) => {
    const body = req.body ?? {};
    if (typeof body.sourceUrl !== 'string' || !body.sourceUrl.trim()) {
      throw new ValidationError('sourceUrl is required.');
    }
    if (!Array.isArray(body.items)) {
      throw new ValidationError('items must be an array.');
    }
    const result = await ctx.scans.importFromBrowser(body.sourceUrl, body.items, body.sourceName, {
      scanId: typeof body.scanId === 'string' && body.scanId.trim() ? body.scanId.trim() : null,
      complete: body.complete === true,
    });
    res.status(201).json(result);
  });

  router.post('/searches', (req, res) => {
    const body = req.body ?? {};
    const scan = ctx.scans.createSearchScan(body.query);
    res.status(201).json(scan);
  });

  router.post('/boards', (req, res) => {
    const body = req.body ?? {};
    const scan = ctx.scans.createBoardScan(body.url);
    res.status(201).json(scan);
  });

  router.get('/searches/pending', (req, res) => {
    const limit = parsePositiveInt(req.query.limit, 5, 1, 20);
    res.json({ scans: ctx.scans.listPendingSearches(limit) });
  });

  router.post('/scans/:id/claim', (req, res) => {
    const result = ctx.scans.claimSearchScan(req.params.id);
    if (!result) throw new NotFoundError('Scan not found.');
    res.json(result);
  });

  router.post('/scans/:id/finish', (req, res) => {
    const body = req.body ?? {};
    const allowed = ['completed', 'stopped', 'restricted', 'failed'] as const;
    if (typeof body.status !== 'string' || !allowed.includes(body.status as (typeof allowed)[number])) {
      throw new ValidationError('status must be completed, stopped, restricted, or failed.');
    }
    const scan = ctx.scans.finishBrowserScan(
      req.params.id,
      body.status as (typeof allowed)[number],
      {
        error: typeof body.error === 'string' && body.error.trim() ? body.error.trim().slice(0, 500) : null,
        stopReason:
          typeof body.stopReason === 'string' && body.stopReason.trim()
            ? body.stopReason.trim().slice(0, 80)
            : undefined,
      },
    );
    if (!scan) throw new NotFoundError('Scan not found.');
    if (Array.isArray(body.debug)) {
      for (const line of body.debug.slice(-12)) {
        console.log('[ext-debug] ' + req.params.id.slice(0, 8) + ' ' + String(line).slice(0, 300));
      }
    }
    res.json(scan);
  });

  router.get('/scans', (req, res) => {
    const limit = parsePositiveInt(req.query.limit, 50, 1, 200);
    const offset = parsePositiveInt(req.query.offset, 0, 0, 1_000_000);
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const kind = typeof req.query.kind === 'string' ? req.query.kind : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    res.json({ scans: ctx.scanRepo.listScansFiltered({ limit, offset, query, kind, status }) });
  });

  router.get('/scans/:id', (req, res) => {
    res.json(requireScan(ctx.scanRepo, req.params.id));
  });

  router.post('/scans/:id/pause', (req, res) => {
    const scan = ctx.scans.pauseScan(req.params.id);
    if (!scan) throw new NotFoundError('Scan not found.');
    res.json(scan);
  });

  router.post('/scans/:id/resume', (req, res) => {
    const scan = ctx.scans.resumeScan(req.params.id);
    if (!scan) throw new NotFoundError('Scan not found.');
    res.json(scan);
  });

  router.post('/scans/:id/stop', (req, res) => {
    const scan = ctx.scans.stopScan(req.params.id);
    if (!scan) throw new NotFoundError('Scan not found.');
    res.json(scan);
  });

  router.delete('/scans/:id', (req, res) => {
    const scan = ctx.scans.deleteScan(req.params.id);
    if (!scan) throw new NotFoundError('Scan not found.');
    res.json({ deleted: true, scan });
  });

  router.get('/scans/:id/images', (req, res) => {
    requireScan(ctx.scanRepo, req.params.id);
    const from = parsePositiveInt(req.query.offset, 0, 0, 1_000_000);
    const limit = parsePositiveInt(req.query.limit, 250, 1, 1000);
    let afterIndex: number | null = null;
    if (req.query.afterIndex !== undefined && String(req.query.afterIndex) !== '') {
      const parsed = Number.parseInt(String(req.query.afterIndex), 10);
      if (!Number.isFinite(parsed)) throw new ValidationError('afterIndex must be a whole number.');
      afterIndex = parsed;
    }
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const result = ctx.scanRepo.listImages(req.params.id, { offset: from, limit, afterIndex, query });
    res.json({ scanId: req.params.id, total: result.total, images: result.images });
  });

  router.post('/downloads', (req, res) => {
    const body = req.body ?? {};
    const job = ctx.downloads.createJob({
      scanId: body.scanId,
      imageIds: body.imageIds,
      zip: body.zip,
      folderName: body.folderName,
    });
    res.status(201).json(job);
  });

  router.get('/downloads', (req, res) => {
    const limit = parsePositiveInt(req.query.limit, 50, 1, 200);
    const offset = parsePositiveInt(req.query.offset, 0, 0, 1_000_000);
    res.json({
      jobs: ctx.downloads.listJobs(limit, offset),
      stats: ctx.downloads.getStats(),
    });
  });

  router.get('/downloads/:id', (req, res) => {
    const job = ctx.downloads.getJob(req.params.id);
    if (!job) throw new NotFoundError('Download job not found.');
    res.json(job);
  });

  router.get('/downloads/:id/items', (req, res) => {
    const rawFilter = String(req.query.status ?? 'all');
    const filter: DownloadItemFilter = ITEM_FILTERS.includes(rawFilter as DownloadItemFilter)
      ? (rawFilter as DownloadItemFilter)
      : 'all';
    const limit = parsePositiveInt(req.query.limit, 50, 1, 500);
    const offset = parsePositiveInt(req.query.offset, 0, 0, 1_000_000);
    res.json(ctx.downloads.getJobItems(req.params.id, filter, limit, offset));
  });

  router.post('/downloads/:id/pause', (req, res) => {
    res.json(ctx.downloads.pauseJob(req.params.id));
  });

  router.post('/downloads/:id/resume', (req, res) => {
    res.json(ctx.downloads.resumeJob(req.params.id));
  });

  router.post('/downloads/:id/cancel', (req, res) => {
    res.json(ctx.downloads.cancelJob(req.params.id));
  });

  router.post('/downloads/:id/retry', (req, res) => {
    res.json(ctx.downloads.retryJob(req.params.id));
  });

  router.post('/downloads/resume-interrupted', (_req, res) => {
    res.json({ jobs: ctx.downloads.resumeInterruptedJobs() });
  });

  router.get('/system/backup', (_req, res) => {
    const scans = ctx.scanRepo.listScans(10_000, 0);
    const jobs = ctx.downloads.listJobs(10_000, 0).map((job) => {
      const options = ctx.downloads.getJobOptions(job.id);
      const { items } = ctx.downloads.getJobItems(job.id, 'all', 10_000, 0);
      return {
        ...job,
        concurrency: options?.concurrency ?? 4,
        autoDedupe: options?.autoDedupe ?? true,
        items,
      };
    });
    res.json({
      version: 1,
      createdAt: new Date().toISOString(),
      settings: ctx.settings.getPublic(),
      scans: scans.map((scan) => ({ ...scan, images: ctx.scanRepo.getAllImages(scan.id) })),
      downloads: jobs,
    });
  });

  router.post('/system/restore', (req, res) => {
    const body = req.body ?? {};
    if (body.confirm !== true) throw new ValidationError('confirm must be true to restore a backup.');
    const backup = body.backup ?? body;
    if (!backup || backup.version !== 1) throw new ValidationError('This backup file is not supported.');

    if (backup.settings && typeof backup.settings === 'object') {
      ctx.settings.update(backup.settings);
    }

    for (const scan of ctx.scanRepo.listScans(10_000, 0)) {
      ctx.scanRepo.deleteScan(scan.id);
    }
    ctx.downloads.deleteAllJobs();

    let restoredScans = 0;
    let restoredImages = 0;
    for (const item of Array.isArray(backup.scans) ? backup.scans : []) {
      const scan = ctx.scanRepo.createScan({
        id: typeof item.id === 'string' ? item.id : undefined,
        kind: item.kind,
        sourceUrl: item.sourceUrl,
        canonicalUrl: item.canonicalUrl,
        sourceName: item.sourceName,
        query: item.query ?? null,
        status: item.status ?? 'completed',
      });
      const images = Array.isArray(item.images) ? item.images : [];
      const newImages: any[] = images.map((image: any, index: number) => ({
        id: typeof image.id === 'string' && image.id ? image.id : crypto.randomUUID(),
        discoveryIndex: Number.isFinite(image.discoveryIndex) ? image.discoveryIndex : index,
        pinId: image.pinId,
        pinUrl: image.pinUrl,
        imageUrl: image.imageUrl,
        imageKey: imageUrlKey(image.imageUrl),
        thumbnailUrl: image.thumbnailUrl ?? image.imageUrl,
        width: image.width ?? null,
        height: image.height ?? null,
        format: image.format,
        mediaKind: image.mediaKind ?? 'image',
        durationSeconds: image.durationSeconds ?? null,
        sourceBoard: image.sourceBoard ?? item.sourceName,
        title: image.title ?? '',
        description: image.description ?? '',
        isOriginal: image.isOriginal !== false,
        quality: image.quality ?? 'original',
        provider: image.provider ?? 'backup',
        discoveredAt: image.discoveredAt ?? new Date().toISOString(),
      }));
      ctx.scanRepo.commitScanPage(scan.id, {
        newImages,
        pagesProcessed: item.pagesProcessed ?? 1,
        imagesFound: newImages.length,
        videosFound: newImages.filter((image) => image.mediaKind === 'video').length,
        duplicatesSkipped: item.duplicatesSkipped ?? 0,
        filteredOut: item.filteredOut ?? 0,
        nextCursor: item.nextCursor ?? null,
        sourceName: item.sourceName,
      });
      restoredScans += 1;
      restoredImages += newImages.length;
    }

    let restoredJobs = 0;
    let restoredDownloadItems = 0;
    if (Array.isArray(backup.downloads)) {
      for (const job of backup.downloads) {
        const items = Array.isArray(job?.items) ? job.items : [];
        ctx.downloads.restoreJob(job, items);
        restoredJobs += 1;
        restoredDownloadItems += items.length;
      }
    }

    res.json({ restoredScans, restoredImages, restoredJobs, restoredDownloadItems });
  });

  router.post('/system/open-folder', async (req, res) => {
    const body = req.body ?? {};
    let target = ctx.settings.getEffective().downloadDir;
    if (typeof body.jobId === 'string' && body.jobId.trim()) {
      const job = ctx.downloads.getJob(body.jobId.trim());
      if (!job) throw new NotFoundError('Download job not found.');
      target = job.archivePath ? path.dirname(job.archivePath) : job.destDir;
    }
    target = path.resolve(target);
    await fsp.mkdir(target, { recursive: true });
    if (!fs.existsSync(target)) throw new ValidationError('The download folder could not be created.');
    openFolderInFileManager(target);
    res.json({ opened: true, path: target });
  });

  router.get('/video-proxy', async (req: Request, res: ExpressResponse, next: NextFunction) => {
    try {
      await handleVideoProxy(req, res, ctx);
    } catch (error) {
      next(error);
    }
  });

  router.get('/image-proxy', async (req: Request, res: ExpressResponse, next: NextFunction) => {
    try {
      await handleImageProxy(req, res, ctx);
    } catch (error) {
      next(error);
    }
  });

  router.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'API route not found.' } });
  });

  return router;
}
