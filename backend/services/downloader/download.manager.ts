import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AppConfig } from '../../config.js';
import type {
  DownloadItemRecord,
  DownloadItemStatus,
  DownloadJobPhase,
  DownloadJobRecord,
  DownloadJobSnapshot,
  DownloadJobStatus,
  DownloadStats,
  ImageRecord,
  NormalizedImage,
} from '../../models/types.js';
import { formatError, isAbortError, sleep } from '../../utils/async.js';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js';
import { hasValidImageSignature, readImageDimensions } from '../../utils/image-validation.js';
import { buildImageFilename, sanitizeFolderName, uniqueFilePath } from '../../utils/sanitize.js';
import { createZipArchive } from '../../utils/zip.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { DownloadItemFilter, DownloadRepository } from '../storage/download.repository.js';
import type { ScanRepository } from '../storage/scan.repository.js';

type DownloaderConfig = Pick<AppConfig, 'downloadRetryBaseDelayMs' | 'downloadTimeoutMs' | 'minimumFreeSpaceBytes'>;
export type RefreshPinImages = (pinUrl: string, signal?: AbortSignal) => Promise<NormalizedImage[]>;

interface RuntimeProgress {
  bytesDownloaded: number;
  totalBytes: number | null;
}

interface JobRuntime {
  controller: AbortController;
  queue: string[];
  activeWorkers: number;
  concurrency: number;
  autoDedupe: boolean;
  pumping: boolean;
  paused: boolean;
  cancelled: boolean;
  finishing: boolean;
  finalized: boolean;
  phase: DownloadJobPhase;
  startedAtMs: number;
  pausedAtMs: number | null;
  pausedTotalMs: number;
  liveBytes: number;
  progress: Map<string, RuntimeProgress>;
}

type DownloadErrorKind = 'expired' | 'retryable' | 'non_retryable' | 'invalid_image' | 'cancelled';

function isVideoFormat(format: string): boolean {
  return format === 'mp4';
}

class DownloadError extends Error {
  constructor(
    public readonly kind: DownloadErrorKind,
    message: string,
    public readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'DownloadError';
  }
}

const TERMINAL_JOB_STATUSES: DownloadJobStatus[] = ['completed', 'failed', 'cancelled', 'interrupted'];

function isTerminalJob(status: DownloadJobStatus): boolean {
  return TERMINAL_JOB_STATUSES.includes(status);
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(30, Math.ceil(seconds));
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.min(30, Math.max(0, Math.ceil((date - Date.now()) / 1000)));
  return null;
}

function pickRefreshedImage(fresh: NormalizedImage[], item: DownloadItemRecord): NormalizedImage | null {
  const samePin = fresh.filter((image) => image.pinId === item.pinId);
  const candidates = samePin.length > 0 ? samePin : fresh;
  const sameFormat = candidates.filter((image) => image.format === item.format);
  if (sameFormat.length > 0) {
    return sameFormat.find((image) => image.isOriginal) ?? sameFormat[0];
  }
  return null;
}

export class DownloadManager {
  private readonly runtimes = new Map<string, JobRuntime>();

  constructor(
    private readonly repo: DownloadRepository,
    private readonly scanRepo: ScanRepository,
    private readonly settings: SettingsService,
    private readonly config: DownloaderConfig,
    private readonly refreshPinImages?: RefreshPinImages,
  ) {
    // Any job that was active when the server stopped is kept in history and can be retried.
    this.repo.markActiveJobsInterrupted('PinFetch closed before this download finished. Use Retry to continue.');
  }

  createJob(input: {
    scanId?: unknown;
    imageIds?: unknown;
    zip?: unknown;
    folderName?: unknown;
  }): DownloadJobRecord {
    const scanId = typeof input.scanId === 'string' ? input.scanId.trim() : '';
    if (!scanId) throw new ValidationError('scanId is required.');
    const scan = this.scanRepo.getScan(scanId);
    if (!scan) throw new NotFoundError('Scan not found.');

    let images: ImageRecord[];
    if (input.imageIds === undefined || input.imageIds === null) {
      images = this.scanRepo.getAllImages(scan.id);
    } else {
      if (!Array.isArray(input.imageIds)) throw new ValidationError('imageIds must be an array or null.');
      if (input.imageIds.length === 0) throw new ValidationError('Select at least one image to download.');
      const ids = input.imageIds.filter((id): id is string => typeof id === 'string');
      images = this.scanRepo.getImagesByIds(scan.id, ids);
      if (images.length === 0) throw new ValidationError('None of the selected images exist in this scan.');
    }

    if (images.length === 0) throw new ValidationError('This scan has no images to download.');

    const settings = this.settings.getEffective();
    const scanTitle = (typeof input.folderName === 'string' && input.folderName.trim()) || scan.sourceName || scan.kind;
    const folderName = sanitizeFolderName(scanTitle, 'pinfetch');
    const baseDir = path.resolve(settings.downloadDir);
    const destDir = settings.organizeFolders ? path.join(baseDir, folderName) : baseDir;
    try {
      fs.mkdirSync(baseDir, { recursive: true });
      const diskStats = fs.statfsSync(baseDir);
      const freeBytes = Number(diskStats.bavail) * Number(diskStats.bsize);
      if (!Number.isFinite(freeBytes) || freeBytes < this.config.minimumFreeSpaceBytes) {
        throw new ValidationError('Not enough free disk space in the download folder.');
      }
      fs.mkdirSync(destDir, { recursive: true });
    } catch (error) {
      if (error instanceof ValidationError) throw error;
      throw new ValidationError('Download folder could not be created or is not writable.');
    }

    const items = images.map((image, index) => {
      const filename = buildImageFilename(index, image.pinId, image.title, image.format);
      return {
        imageId: image.id,
        position: index,
        pinId: image.pinId,
        pinUrl: image.pinUrl,
        imageUrl: image.imageUrl,
        sourceBoard: image.sourceBoard,
        title: image.title,
        width: image.width,
        height: image.height,
        format: image.format,
        mediaKind: image.mediaKind,
        durationSeconds: image.durationSeconds,
        filename,
        destPath: path.join(destDir, filename),
      };
    });

    const job = this.repo.createJob({
      scanId: scan.id,
      scanTitle: scanTitle.slice(0, 160),
      folderName,
      archiveRequested: input.zip === true,
      baseDir,
      destDir,
      concurrency: settings.maxConcurrentDownloads,
      autoDedupe: settings.autoDedupe,
      items,
    });

    for (const image of images) {
      this.scanRepo.updateImageDownloadStatus(image.id, 'queued');
    }

    this.startJobRuntime(job.id);
    return this.getJob(job.id)!;
  }

  getJob(id: string): DownloadJobRecord | null {
    const job = this.repo.getJob(id);
    if (!job) return null;
    return this.overlayJob(job, this.runtimes.get(id));
  }

  deleteAllJobs(): void {
    this.repo.deleteAllJobs();
  }

  restoreJob(job: any, items: any[] = []): void {
    this.repo.restoreJob(job, items);
  }

  getJobOptions(jobId: string): { concurrency: number; autoDedupe: boolean } | null {
    return this.repo.getJobOptions(jobId);
  }

  listJobs(limit = 50, offset = 0): DownloadJobRecord[] {
    return this.repo.listJobs(limit, offset).map((job) => this.overlayJob(job, this.runtimes.get(job.id)));
  }

  getStats(): DownloadStats {
    const stats = this.repo.getStats();
    const jobs = this.listJobs(1000, 0);
    const active = jobs.filter((job) => job.status === 'running' || job.status === 'paused' || job.status === 'queued');
    const running = active.filter((job) => job.status === 'running');
    const etas = running.map((job) => job.etaSeconds).filter((value): value is number => value !== null);
    return {
      ...stats,
      activeJobs: active.length,
      speedBps: running.reduce((sum, job) => sum + (job.speedBps ?? 0), 0),
      etaSeconds: etas.length > 0 ? Math.max(...etas) : null,
    };
  }

  getJobItems(jobId: string, filter: DownloadItemFilter, limit: number, offset: number): DownloadJobSnapshot {
    const job = this.repo.getJob(jobId);
    if (!job) throw new NotFoundError('Download job not found.');
    const runtime = this.runtimes.get(jobId);
    const result = this.repo.listItems(jobId, filter, limit, offset);
    const items = result.items.map((item) => {
      if (!runtime || item.status !== 'downloading') return item;
      const progress = runtime.progress.get(item.id);
      if (!progress) return item;
      return { ...item, bytesDownloaded: progress.bytesDownloaded, totalBytes: progress.totalBytes };
    });
    return { job: this.overlayJob(job, runtime), items, itemTotal: result.total };
  }

  pauseJob(id: string): DownloadJobRecord {
    const job = this.repo.getJob(id);
    if (!job) throw new NotFoundError('Download job not found.');
    if (isTerminalJob(job.status)) throw new ConflictError('Only active downloads can be paused.', 'JOB_NOT_ACTIVE');
    const runtime = this.runtimes.get(id);
    if (!runtime) {
      throw new ConflictError('This download is not running in the current session. Use Retry to resume it.', 'JOB_NOT_ACTIVE');
    }
    if (runtime.phase !== 'downloading') {
      throw new ConflictError('The download is already creating its ZIP archive.', 'JOB_ARCHIVING');
    }
    if (!runtime.paused) {
      runtime.paused = true;
      runtime.pausedAtMs = Date.now();
      this.repo.setJobStatus(id, 'paused');
    }
    return this.getJob(id)!;
  }

  resumeJob(id: string): DownloadJobRecord {
    const job = this.repo.getJob(id);
    if (!job) throw new NotFoundError('Download job not found.');
    if (job.status !== 'paused') throw new ConflictError('This download is not paused.', 'JOB_NOT_PAUSED');
    const runtime = this.runtimes.get(id);
    if (!runtime) {
      throw new ConflictError('This download is not running in the current session. Use Retry to resume it.', 'JOB_NOT_ACTIVE');
    }
    runtime.paused = false;
    if (runtime.pausedAtMs !== null) {
      runtime.pausedTotalMs += Date.now() - runtime.pausedAtMs;
      runtime.pausedAtMs = null;
    }
    this.repo.setJobStatus(id, 'running');
    this.pump(id);
    return this.getJob(id)!;
  }

  cancelJob(id: string): DownloadJobRecord {
    const job = this.repo.getJob(id);
    if (!job) throw new NotFoundError('Download job not found.');
    if (isTerminalJob(job.status)) return this.getJob(id)!;

    const runtime = this.runtimes.get(id);
    if (!runtime) {
      const queuedBefore = this.repo.getQueuedItems(id);
      this.repo.cancelQueuedItems(id);
      for (const item of queuedBefore) this.setImageStatus(item.imageId, 'cancelled');
      this.repo.setJobCancelled(id);
      return this.getJob(id)!;
    }
    if (runtime.cancelled) return this.getJob(id)!;

    runtime.cancelled = true;
    runtime.queue = [];
    runtime.controller.abort();

    const queuedBefore = this.repo.getQueuedItems(id);
    this.repo.cancelQueuedItems(id);
    for (const item of queuedBefore) this.setImageStatus(item.imageId, 'cancelled');
    this.repo.setJobCancelled(id);

    if (runtime.activeWorkers === 0 && !runtime.finishing) {
      runtime.finishing = true;
      void this.finishCancelled(id, runtime);
    }
    return this.getJob(id)!;
  }

  retryJob(id: string): DownloadJobRecord {
    const job = this.repo.getJob(id);
    if (!job) throw new NotFoundError('Download job not found.');
    const runtime = this.runtimes.get(id);
    if (runtime && !runtime.finalized) {
      throw new ConflictError('This download is still active. Pause or cancel it before retrying.', 'JOB_ACTIVE');
    }
    const result = this.repo.resetForRetry(id);
    if (result.resetItems === 0 && !result.archiveOnly) {
      throw new ConflictError('There are no failed or cancelled downloads to retry.', 'NOTHING_TO_RETRY');
    }
    if (result.resetItems > 0) {
      for (const item of this.repo.getQueuedItems(id)) {
        this.setImageStatus(item.imageId, 'queued');
      }
    }
    this.startJobRuntime(id);
    return this.getJob(id)!;
  }

  /** Resume every interrupted job that still has queued items. */
  resumeInterruptedJobs(): DownloadJobRecord[] {
    const resumed: DownloadJobRecord[] = [];
    for (const job of this.repo.listJobs(1000, 0)) {
      if (job.status !== 'interrupted') continue;
      const result = this.repo.resetForRetry(job.id);
      if (result.resetItems === 0 && !result.archiveOnly) continue;
      this.repo.markJobRunning(job.id);
      this.startJobRuntime(job.id);
      const updated = this.getJob(job.id);
      if (updated) resumed.push(updated);
    }
    return resumed;
  }

  /** Called on graceful shutdown. Workers are aborted; the next startup marks jobs interrupted. */
  async shutdown(): Promise<void> {
    for (const [jobId, runtime] of Array.from(this.runtimes.entries())) {
      runtime.cancelled = true;
      runtime.queue = [];
      runtime.controller.abort();
      this.maybeFinalize(jobId);
    }
    const deadline = Date.now() + 1500;
    while (this.runtimes.size > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  private startJobRuntime(jobId: string): void {
    if (this.runtimes.has(jobId)) return;
    const options = this.repo.getJobOptions(jobId);
    if (!options) return;
    this.repo.markJobRunning(jobId);
    const job = this.repo.getJob(jobId);
    if (!job) return;

    const runtime: JobRuntime = {
      controller: new AbortController(),
      queue: this.repo.getQueuedItemIds(jobId),
      activeWorkers: 0,
      concurrency: Math.max(1, Math.min(16, options.concurrency)),
      autoDedupe: options.autoDedupe,
      pumping: false,
      paused: false,
      cancelled: false,
      finishing: false,
      finalized: false,
      phase: 'downloading',
      startedAtMs: Date.now(),
      pausedAtMs: null,
      pausedTotalMs: 0,
      liveBytes: job.downloadedBytes,
      progress: new Map(),
    };
    this.runtimes.set(jobId, runtime);
    this.pump(jobId);
  }

  private overlayJob(job: DownloadJobRecord, runtime: JobRuntime | undefined): DownloadJobRecord {
    if (!runtime || runtime.finalized) return { ...job, speedBps: null, etaSeconds: null };

    let speedBps: number | null = null;
    let etaSeconds: number | null = null;
    if ((job.status === 'running' || job.status === 'paused') && runtime.phase === 'downloading') {
      const now = Date.now();
      const activeMs = Math.max(
        0,
        now - runtime.startedAtMs - runtime.pausedTotalMs - (runtime.paused && runtime.pausedAtMs !== null ? now - runtime.pausedAtMs : 0),
      );
      const activeSeconds = activeMs / 1000;
      if (activeSeconds > 0.2) speedBps = Math.round(runtime.liveBytes / activeSeconds);
      const done = job.completedItems + job.failedItems + job.skippedItems + job.cancelledItems;
      const remaining = Math.max(0, job.totalItems - done);
      if (remaining === 0) {
        etaSeconds = 0;
      } else if (activeSeconds > 0.2 && job.completedItems > 0) {
        const itemsPerSecond = job.completedItems / activeSeconds;
        etaSeconds = Math.ceil(remaining / itemsPerSecond);
      }
    }
    return { ...job, phase: runtime.phase, speedBps, etaSeconds };
  }

  private pump(jobId: string): void {
    const runtime = this.runtimes.get(jobId);
    if (!runtime || runtime.finalized || runtime.finishing) return;
    if (runtime.pumping) return;

    runtime.pumping = true;
    try {
      while (
        !runtime.cancelled &&
        !runtime.paused &&
        runtime.activeWorkers < runtime.concurrency &&
        runtime.queue.length > 0
      ) {
        const itemId = runtime.queue.shift()!;
        const item = this.repo.getItem(itemId);
        if (!item || item.status !== 'queued') continue;
        runtime.activeWorkers += 1;
        void this.worker(jobId, runtime, itemId).finally(() => {
          runtime.activeWorkers -= 1;
          this.pump(jobId);
          this.maybeFinalize(jobId);
        });
      }
    } finally {
      runtime.pumping = false;
    }
    this.maybeFinalize(jobId);
  }

  private maybeFinalize(jobId: string): void {
    const runtime = this.runtimes.get(jobId);
    if (!runtime || runtime.finalized || runtime.finishing) return;
    if (runtime.activeWorkers > 0) return;
    if (runtime.cancelled) {
      runtime.finishing = true;
      void this.finishCancelled(jobId, runtime);
      return;
    }
    if (runtime.queue.length === 0) {
      runtime.finishing = true;
      void this.finishCompleted(jobId, runtime);
    }
  }

  private async finishCancelled(jobId: string, runtime: JobRuntime): Promise<void> {
    if (runtime.finalized) return;
    runtime.finalized = true;
    runtime.phase = 'done';
    runtime.progress.clear();
    this.runtimes.delete(jobId);
    const job = this.repo.getJob(jobId);
    if (job) {
      await fsp.rm(this.archivePathFor(job), { force: true }).catch(() => undefined);
    }
  }

  private async finishCompleted(jobId: string, runtime: JobRuntime): Promise<void> {
    try {
      let job = this.repo.getJob(jobId);
      if (!job) {
        runtime.finalized = true;
        this.runtimes.delete(jobId);
        return;
      }
      if (runtime.cancelled) {
        await this.finishCancelled(jobId, runtime);
        return;
      }

      let archivePath: string | null = job.archivePath;
      let archiveSize: number | null = job.archiveSize;
      let archiveError: string | null = null;

      if (job.archiveRequested && job.completedItems > 0) {
        runtime.phase = 'archiving';
        this.repo.setJobPhase(jobId, 'archiving');
        job = this.repo.getJob(jobId)!;
        const completed = this.repo.getCompletedItems(jobId).filter((item) => fs.existsSync(item.destPath));
        if (completed.length > 0) {
          const outputPath = this.archivePathFor(job);
          try {
            const result = await createZipArchive(
              outputPath,
              completed.map((item) => ({
                filePath: item.destPath,
                name: `${job!.folderName}/${item.filename}`,
              })),
              { signal: runtime.controller.signal },
            );
            if (runtime.cancelled) {
              await fsp.rm(outputPath, { force: true }).catch(() => undefined);
              await this.finishCancelled(jobId, runtime);
              return;
            }
            archivePath = outputPath;
            archiveSize = result.size;
          } catch (error) {
            await fsp.rm(outputPath, { force: true }).catch(() => undefined);
            if (runtime.cancelled) {
              await this.finishCancelled(jobId, runtime);
              return;
            }
            archivePath = null;
            archiveSize = null;
            archiveError = `ZIP export failed: ${formatError(error)}`;
          }
        } else {
          archivePath = null;
          archiveSize = null;
          archiveError = 'ZIP export skipped because no completed files were found.';
        }
      }

      if (runtime.cancelled) {
        await this.finishCancelled(jobId, runtime);
        return;
      }

      this.repo.markJobCompleted(jobId, { path: archivePath, size: archiveSize, error: archiveError });
      runtime.phase = 'done';
      runtime.finalized = true;
      runtime.progress.clear();
      this.runtimes.delete(jobId);
    } catch (error) {
      this.repo.markJobFailed(jobId, `Could not finish the download job: ${formatError(error)}`);
      runtime.phase = 'done';
      runtime.finalized = true;
      runtime.progress.clear();
      this.runtimes.delete(jobId);
    }
  }

  private archivePathFor(job: Pick<DownloadJobRecord, 'baseDir' | 'folderName' | 'id'>): string {
    return path.join(job.baseDir, `${job.folderName}-${job.id.slice(0, 6)}.zip`);
  }

  private setImageStatus(imageId: string, status: DownloadItemStatus, path?: string | null, size?: number | null): void {
    const image = this.scanRepo.getImage(imageId);
    if (!image) return;
    if (status === 'skipped' && image.downloadStatus === 'completed') return;
    this.scanRepo.updateImageDownloadStatus(imageId, status, { path, size });
  }

  private async worker(jobId: string, runtime: JobRuntime, itemId: string): Promise<void> {
    try {
      await this.processItem(jobId, runtime, itemId);
    } catch (error) {
      // Last-resort guard: a broken item must never crash the whole job.
      if (!runtime.cancelled) {
        const item = this.repo.getItem(itemId);
        if (item && item.status !== 'completed' && item.status !== 'skipped' && item.status !== 'failed') {
          this.repo.markItemFailed(itemId, jobId, {
            error: `Unexpected download error: ${formatError(error)}`,
            attempts: Math.max(1, item.attempts),
            finalUrl: item.finalUrl,
          });
          this.setImageStatus(item.imageId, 'failed');
        }
      } else {
        this.repo.markItemCancelled(itemId, jobId);
      }
    } finally {
      runtime.progress.delete(itemId);
    }
  }

  private async processItem(jobId: string, runtime: JobRuntime, itemId: string): Promise<void> {
    const item = this.repo.getItem(itemId);
    if (!item) return;

    const settings = this.settings.getEffective();
    if (settings.downloadDelayMs > 0) {
      try {
        await sleep(settings.downloadDelayMs, runtime.controller.signal);
      } catch {
        this.repo.markItemCancelled(itemId, jobId);
        this.setImageStatus(item.imageId, 'cancelled');
        return;
      }
      if (runtime.cancelled) {
        this.repo.markItemCancelled(itemId, jobId);
        this.setImageStatus(item.imageId, 'cancelled');
        return;
      }
    }

    if (runtime.cancelled) {
      this.repo.markItemCancelled(itemId, jobId);
      this.setImageStatus(item.imageId, 'cancelled');
      return;
    }

    // Skip an image that was already downloaded by an earlier job (when enabled).
    if (runtime.autoDedupe) {
      const existing = this.repo.findCompletedDownloadByImageUrl(item.imageUrl, jobId);
      if (existing && fs.existsSync(existing.destPath)) {
        this.repo.markItemSkipped(itemId, jobId, { reason: 'Already downloaded in an earlier job' });
        this.scanRepo.updateImageDownloadStatus(item.imageId, 'completed', {
          path: existing.destPath,
          size: existing.bytesDownloaded,
        });
        return;
      }
    }

    await fsp.mkdir(path.dirname(item.destPath), { recursive: true });

    let destPath = item.destPath;
    if (fs.existsSync(destPath)) {
      if (runtime.autoDedupe) {
        this.repo.markItemSkipped(itemId, jobId, { reason: 'File already exists at the destination', destPath });
        this.setImageStatus(item.imageId, 'skipped', destPath);
        return;
      }
      destPath = await uniqueFilePath(path.dirname(destPath), path.basename(destPath));
      if (destPath !== item.destPath) {
        this.repo.updateItemDestPath(itemId, destPath);
      }
    }

    this.scanRepo.updateImageDownloadStatus(item.imageId, 'downloading');
    let currentUrl = item.finalUrl;
    let attempts = 0;
    let refreshed = false;
    const maxAttempts = 3;

    while (true) {
      if (runtime.cancelled || runtime.controller.signal.aborted) {
        this.repo.markItemCancelled(itemId, jobId);
        this.setImageStatus(item.imageId, 'cancelled');
        return;
      }

      attempts += 1;
      this.repo.markItemDownloading(itemId, attempts);

      try {
        const result = await this.downloadOnce(runtime, itemId, currentUrl, item.format, destPath);
        if (result.width && result.height) {
          this.repo.updateItemDimensions(itemId, result.width, result.height);
          this.scanRepo.updateImageDimensions(item.imageId, result.width, result.height);
        }
        this.repo.markItemCompleted(itemId, jobId, { destPath, bytes: result.bytes });
        this.setImageStatus(item.imageId, 'completed', destPath, result.bytes);
        if (this.settings.getEffective().saveMetadataSidecar) {
          const sidecarPath = `${destPath}.json`;
          await fsp
            .writeFile(
              sidecarPath,
              JSON.stringify(
                {
                  pinId: item.pinId,
                  pinUrl: item.pinUrl,
                  imageUrl: item.imageUrl,
                  finalUrl: currentUrl,
                  title: item.title,
                  sourceBoard: item.sourceBoard,
                  width: result.width || item.width,
                  height: result.height || item.height,
                  format: item.format,
                  mediaKind: item.mediaKind,
                  durationSeconds: item.durationSeconds,
                  bytes: result.bytes,
                  downloadedAt: new Date().toISOString(),
                  destPath,
                },
                null,
                2,
              ),
            )
            .catch(() => undefined);
        }
        return;
      } catch (caught) {
        if (runtime.cancelled) {
          this.repo.markItemCancelled(itemId, jobId);
          this.setImageStatus(item.imageId, 'cancelled');
          return;
        }
        if (isAbortError(caught) || (caught instanceof DownloadError && caught.kind === 'cancelled')) {
          this.repo.markItemCancelled(itemId, jobId);
          this.setImageStatus(item.imageId, 'cancelled');
          return;
        }

        let downloadError =
          caught instanceof DownloadError
            ? caught
            : new DownloadError('retryable', `Network error while downloading: ${formatError(caught)}`);

        // Expired CDN URLs are refreshed once through a supplied refresh function, if available.
        if (downloadError.kind === 'expired' && !refreshed) {
          refreshed = true;
          if (this.refreshPinImages) {
            try {
              const fresh = await this.refreshPinImages(item.pinUrl, runtime.controller.signal);
              const picked = pickRefreshedImage(fresh, item);
              if (picked && picked.imageUrl !== currentUrl) {
                currentUrl = picked.imageUrl;
                this.repo.updateItemFinalUrl(itemId, currentUrl);
                attempts -= 1; // do not consume a normal retry for the URL refresh
                continue;
              }
              downloadError = new DownloadError(
                downloadError.kind,
                                `${downloadError.message} URL refresh did not return a different URL for this pin.`,
              );
            } catch (refreshError) {
              if (runtime.cancelled) {
                this.repo.markItemCancelled(itemId, jobId);
                this.setImageStatus(item.imageId, 'cancelled');
                return;
              }
              downloadError = new DownloadError(
                downloadError.kind,
                `${downloadError.message} URL refresh failed: ${formatError(refreshError)}`,
              );
            }
          } else {
            downloadError = new DownloadError(
              downloadError.kind,
                            `${downloadError.message} URL refresh is not available. Run the search again with the browser extension to collect a fresh URL.`,
            );
          }
        }

        if (downloadError.kind === 'retryable' && attempts < maxAttempts) {
          const delayMs = Math.min(
            30_000,
            this.config.downloadRetryBaseDelayMs * 2 ** (attempts - 1) +
              (downloadError.retryAfterSeconds !== null ? downloadError.retryAfterSeconds * 1000 : 0),
          );
          try {
            await sleep(delayMs, runtime.controller.signal);
          } catch {
            this.repo.markItemCancelled(itemId, jobId);
            this.setImageStatus(item.imageId, 'cancelled');
            return;
          }
          continue;
        }

        this.repo.markItemFailed(itemId, jobId, {
          error: downloadError.message,
          attempts,
          finalUrl: currentUrl,
        });
        this.setImageStatus(item.imageId, 'failed');
        return;
      }
    }
  }

  private async downloadHls(
    runtime: JobRuntime,
    itemId: string,
    url: string,
    destPath: string,
  ): Promise<{ bytes: number; width: number; height: number }> {
    const { spawn } = await import('node:child_process');
    await fsp.rm(destPath, { force: true }).catch(() => undefined);
    await fsp.rm(destPath + '.part', { force: true }).catch(() => undefined);
    await new Promise<void>((resolve, reject) => {
      const proc = spawn('ffmpeg', ['-y', '-i', url, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', destPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
        if (stderr.length > 4000) stderr = stderr.slice(-4000);
      });
      const onAbort = () => {
        try { proc.kill('SIGKILL'); } catch { /* ignore */ }
      };
      runtime.controller.signal.addEventListener('abort', onAbort, { once: true });
      proc.on('error', (error) => {
        runtime.controller.signal.removeEventListener('abort', onAbort);
        reject(new DownloadError('invalid_image', 'Could not start ffmpeg to convert this video. Make sure ffmpeg is installed.'));
      });
      proc.on('close', (code) => {
        runtime.controller.signal.removeEventListener('abort', onAbort);
        if (runtime.controller.signal.aborted) {
          reject(new DownloadError('cancelled', 'Cancelled by user'));
          return;
        }
        if (code === 0) resolve();
        else reject(new DownloadError('retryable', 'ffmpeg could not convert this video: ' + stderr.slice(-400)));
      });
    });
    const stat = await fsp.stat(destPath);
    if (stat.size <= 0) throw new DownloadError('invalid_image', 'The converted video file is empty.');
    const header = await (async () => {
      const handle = await fsp.open(destPath, 'r');
      const buffer = Buffer.alloc(Math.min(65536, stat.size));
      await handle.read(buffer, 0, buffer.length, 0);
      await handle.close();
      return buffer;
    })();
    if (!hasValidImageSignature('mp4', header)) {
      throw new DownloadError('invalid_image', 'The converted file is not a valid MP4 video.');
    }
    const dimensions = readImageDimensions('mp4', header);
    runtime.liveBytes += stat.size;
    return { bytes: stat.size, width: dimensions?.width ?? 0, height: dimensions?.height ?? 0 };
  }

  private async downloadOnce(
    runtime: JobRuntime,
    itemId: string,
    url: string,
    format: DownloadItemRecord['format'],
    destPath: string,
  ): Promise<{ bytes: number; width: number; height: number }> {
    if (isVideoFormat(format) && /\.m3u8(?:\?|$)/i.test(url)) {
      return this.downloadHls(runtime, itemId, url, destPath);
    }
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    runtime.controller.signal.addEventListener('abort', onAbort, { once: true });
    if (runtime.controller.signal.aborted) controller.abort();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.config.downloadTimeoutMs);

    const partPath = `${destPath}.part`;
    let handle: Awaited<ReturnType<typeof fsp.open>> | null = null;

    const reportProgress = (bytesDownloaded: number, totalBytes: number | null, lastDbWrite: number): number => {
      const previous = runtime.progress.get(itemId)?.bytesDownloaded ?? 0;
      runtime.liveBytes += bytesDownloaded - previous;
      runtime.progress.set(itemId, { bytesDownloaded, totalBytes });
      const now = Date.now();
      if (now - lastDbWrite > 500) {
        lastDbWrite = now;
        this.repo.updateItemProgress(itemId, bytesDownloaded, totalBytes);
      }
      return lastDbWrite;
    };

    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: 'GET',
          headers: {
            'User-Agent': 'PinFetch/1.0 (local personal downloader)',
            Accept: 'image/avif,image/webp,image/png,image/jpeg,video/mp4,*/*;q=0.8',
          },
          redirect: 'follow',
          signal: controller.signal,
        });
      } catch (error) {
        if (runtime.controller.signal.aborted) throw new DownloadError('cancelled', 'Cancelled by user');
        if (timedOut) {
          throw new DownloadError(
            'retryable',
            `The download timed out after ${Math.round(this.config.downloadTimeoutMs / 1000)} seconds.`,
          );
        }
        throw new DownloadError('retryable', `Network error while downloading: ${formatError(error)}`);
      }

      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {
          // Ignore body cancellation errors.
        }
        const status = response.status;
        if (status === 401 || status === 403 || status === 404 || status === 410) {
          throw new DownloadError('expired', `HTTP ${status}: the image URL is expired or access is denied.`);
        }
        if (status === 408 || status === 425 || status === 429 || status >= 500) {
          throw new DownloadError('retryable', `The image server returned a temporary error (HTTP ${status}).`, parseRetryAfter(response.headers.get('retry-after')));
        }
        throw new DownloadError('non_retryable', `The image server rejected the request (HTTP ${status}).`);
      }

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (
        contentType &&
        !contentType.startsWith('image/') &&
        !contentType.startsWith('video/') &&
        !contentType.startsWith('application/octet-stream') &&
        !contentType.startsWith('binary/octet-stream')
      ) {
        throw new DownloadError('invalid_image', `The server returned ${contentType.split(';')[0]} instead of ${isVideoFormat(format) ? 'a video' : 'an image'}.`);
      }

      const lengthHeader = response.headers.get('content-length');
      const totalBytes = lengthHeader && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : null;
      if (totalBytes !== null && totalBytes <= 0) {
        throw new DownloadError('invalid_image', 'The image server returned an empty file.');
      }
      if (!response.body) {
        throw new DownloadError('invalid_image', 'The image server returned an empty response.');
      }

      await fsp.rm(partPath, { force: true });
      handle = await fsp.open(partPath, 'w');

      let header = Buffer.alloc(0);
      let headerChecked = false;
      let bytesWritten = 0;
      let lastDbWrite = 0;
      let dimensionHeader = Buffer.alloc(0);

      // Reset per-attempt progress. This also removes bytes from a previous failed attempt.
      lastDbWrite = reportProgress(0, totalBytes, lastDbWrite);

      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array | Buffer>) {
        if (runtime.controller.signal.aborted) throw new DownloadError('cancelled', 'Cancelled by user');
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (dimensionHeader.length < 65536) {
          dimensionHeader = Buffer.concat([dimensionHeader, buffer.subarray(0, 65536 - dimensionHeader.length)]);
        }
        if (!headerChecked) {
          header = Buffer.concat([header, buffer]);
          if (header.length >= 12) {
            if (!hasValidImageSignature(format, header)) {
              throw new DownloadError('invalid_image', `The downloaded file is not a valid ${format.toUpperCase()} ${isVideoFormat(format) ? 'video' : 'image'}.`);
            }
            headerChecked = true;
            await handle.write(header);
            bytesWritten += header.length;
            lastDbWrite = reportProgress(bytesWritten, totalBytes, lastDbWrite);
          }
        } else {
          await handle.write(buffer);
          bytesWritten += buffer.length;
          lastDbWrite = reportProgress(bytesWritten, totalBytes, lastDbWrite);
        }
      }

      if (!headerChecked) {
        if (header.length === 0 || !hasValidImageSignature(format, header)) {
          throw new DownloadError('invalid_image', `The downloaded file is not a valid ${format.toUpperCase()} ${isVideoFormat(format) ? 'video' : 'image'}.`);
        }
        await handle.write(header);
        bytesWritten += header.length;
        lastDbWrite = reportProgress(bytesWritten, totalBytes, lastDbWrite);
      }

      await handle.close();
      handle = null;
      await fsp.rename(partPath, destPath);
      let dimensions: { width: number; height: number } | null = readImageDimensions(format, dimensionHeader);
      const size = dimensions ?? { width: 0, height: 0 };
      return { bytes: bytesWritten, width: size.width, height: size.height };
    } catch (error) {
      try {
        if (handle) await handle.close();
      } catch {
        // Ignore close errors on an aborted write.
      }
      await fsp.rm(partPath, { force: true }).catch(() => undefined);

      if (runtime.controller.signal.aborted) throw new DownloadError('cancelled', 'Cancelled by user');
      if (error instanceof DownloadError) throw error;
      if (timedOut) {
        throw new DownloadError(
          'retryable',
          `The download timed out after ${Math.round(this.config.downloadTimeoutMs / 1000)} seconds.`,
        );
      }
      if (isAbortError(error)) throw new DownloadError('retryable', 'The image download was interrupted.');
      throw new DownloadError('retryable', `Network error while downloading: ${formatError(error)}`);
    } finally {
      clearTimeout(timer);
      runtime.controller.signal.removeEventListener('abort', onAbort);
    }
  }
}
