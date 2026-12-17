import { randomUUID } from 'node:crypto';
import type { Database } from '../../db/database.js';
import type {
  DownloadItemRecord,
  DownloadItemStatus,
  DownloadJobPhase,
  DownloadJobRecord,
  DownloadJobStatus,
  DownloadStats,
  MediaFormat,
  MediaKind,
} from '../../models/types.js';

interface JobRow {
  id: string;
  scan_id: string;
  scan_title: string;
  folder_name: string;
  archive_requested: number;
  archive_path: string | null;
  archive_size: number | null;
  archive_error: string | null;
  base_dir: string;
  dest_dir: string;
  status: DownloadJobStatus;
  phase: DownloadJobPhase;
  concurrency: number;
  auto_dedupe: number;
  total_items: number;
  completed_items: number;
  failed_items: number;
  skipped_items: number;
  cancelled_items: number;
  downloaded_bytes: number;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

interface ItemRow {
  id: string;
  job_id: string;
  image_id: string;
  position: number;
  pin_id: string;
  pin_url: string;
  image_url: string;
  final_url: string;
  source_board: string;
  title: string;
  width: number | null;
  height: number | null;
  format: MediaFormat;
  media_kind: MediaKind;
  duration_seconds: number | null;
  filename: string;
  dest_path: string;
  status: DownloadItemStatus;
  bytes_downloaded: number;
  total_bytes: number | null;
  attempts: number;
  error: string | null;
  skip_reason: string | null;
  updated_at: string;
}

export interface NewDownloadItem {
  imageId: string;
  position: number;
  pinId: string;
  pinUrl: string;
  imageUrl: string;
  sourceBoard: string;
  title: string;
  width: number | null;
  height: number | null;
  format: MediaFormat;
  mediaKind: MediaKind;
  durationSeconds: number | null;
  filename: string;
  destPath: string;
}

export type DownloadItemFilter = 'all' | 'active' | 'failed' | 'skipped' | 'completed';

function mapJob(row: JobRow): DownloadJobRecord {
  return {
    id: row.id,
    scanId: row.scan_id,
    scanTitle: row.scan_title,
    folderName: row.folder_name,
    archiveRequested: row.archive_requested === 1,
    archivePath: row.archive_path,
    archiveSize: row.archive_size,
    archiveError: row.archive_error,
    baseDir: row.base_dir,
    destDir: row.dest_dir,
    status: row.status,
    phase: row.phase,
    totalItems: row.total_items,
    completedItems: row.completed_items,
    failedItems: row.failed_items,
    skippedItems: row.skipped_items,
    cancelledItems: row.cancelled_items,
    downloadedBytes: row.downloaded_bytes,
    error: row.error,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    speedBps: null,
    etaSeconds: null,
  };
}

function mapItem(row: ItemRow): DownloadItemRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    imageId: row.image_id,
    position: row.position,
    pinId: row.pin_id,
    pinUrl: row.pin_url,
    imageUrl: row.image_url,
    finalUrl: row.final_url,
    sourceBoard: row.source_board,
    title: row.title,
    width: row.width,
    height: row.height,
    format: row.format,
    mediaKind: row.media_kind ?? 'image',
    durationSeconds: row.duration_seconds ?? null,
    filename: row.filename,
    destPath: row.dest_path,
    status: row.status,
    bytesDownloaded: row.bytes_downloaded,
    totalBytes: row.total_bytes,
    attempts: row.attempts,
    error: row.error,
    skipReason: row.skip_reason,
    updatedAt: row.updated_at,
  };
}

export class DownloadRepository {
  constructor(private readonly db: Database) {}

  createJob(input: {
    scanId: string;
    scanTitle: string;
    folderName: string;
    archiveRequested: boolean;
    baseDir: string;
    destDir: string;
    concurrency: number;
    autoDedupe: boolean;
    items: NewDownloadItem[];
  }): DownloadJobRecord {
    const now = new Date().toISOString();
    const jobId = randomUUID();
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO download_jobs (
          id, scan_id, scan_title, folder_name, archive_requested, base_dir, dest_dir, status, phase,
          concurrency, auto_dedupe, total_items, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 'downloading', ?, ?, ?, ?)`,
        jobId,
        input.scanId,
        input.scanTitle,
        input.folderName,
        input.archiveRequested ? 1 : 0,
        input.baseDir,
        input.destDir,
        input.concurrency,
        input.autoDedupe ? 1 : 0,
        input.items.length,
        now,
      );
      const insert = this.db.raw.prepare(
                `INSERT INTO download_items (
          id, job_id, image_id, position, pin_id, pin_url, image_url, final_url, source_board,
          title, width, height, format, media_kind, duration_seconds, filename, dest_path, status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
      );
      for (const item of input.items) {
        insert.run(
          randomUUID(),
          jobId,
          item.imageId,
          item.position,
          item.pinId,
          item.pinUrl,
          item.imageUrl,
          item.imageUrl,
          item.sourceBoard,
          item.title,
          item.width,
          item.height,
          item.format,
          item.mediaKind,
          item.durationSeconds,
          item.filename,
          item.destPath,
          now,
        );
      }
    });
    return this.getJob(jobId)!;
  }

  getJob(id: string): DownloadJobRecord | null {
    const row = this.db.get<JobRow>('SELECT * FROM download_jobs WHERE id = ?', id);
    return row ? mapJob(row) : null;
  }

  /** Internal job metadata that the downloader needs in addition to the public record. */
  getJobOptions(id: string): { concurrency: number; autoDedupe: boolean } | null {
    const row = this.db.get<Pick<JobRow, 'concurrency' | 'auto_dedupe'>>(
      'SELECT concurrency, auto_dedupe FROM download_jobs WHERE id = ?',
      id,
    );
    return row ? { concurrency: row.concurrency, autoDedupe: row.auto_dedupe === 1 } : null;
  }

  listJobs(limit = 50, offset = 0): DownloadJobRecord[] {
    return this.db
      .all<JobRow>('SELECT * FROM download_jobs ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?', limit, offset)
      .map(mapJob);
  }

  getItem(id: string): DownloadItemRecord | null {
    const row = this.db.get<ItemRow>('SELECT * FROM download_items WHERE id = ?', id);
    return row ? mapItem(row) : null;
  }

  getQueuedItemIds(jobId: string): string[] {
    return this.db
      .all<{ id: string }>(
        `SELECT id FROM download_items WHERE job_id = ? AND status = 'queued' ORDER BY position ASC`,
        jobId,
      )
      .map((row) => row.id);
  }

  getQueuedItems(jobId: string): DownloadItemRecord[] {
    return this.db
      .all<ItemRow>(
        `SELECT * FROM download_items WHERE job_id = ? AND status = 'queued' ORDER BY position ASC`,
        jobId,
      )
      .map(mapItem);
  }

  getCompletedItems(jobId: string): DownloadItemRecord[] {
    return this.db
      .all<ItemRow>(
        `SELECT * FROM download_items WHERE job_id = ? AND status = 'completed' ORDER BY position ASC`,
        jobId,
      )
      .map(mapItem);
  }

  listItems(
    jobId: string,
    filter: DownloadItemFilter = 'all',
    limit = 50,
    offset = 0,
  ): { items: DownloadItemRecord[]; total: number } {
    const safeLimit = Math.min(500, Math.max(1, Math.trunc(limit)));
    const safeOffset = Math.max(0, Math.trunc(offset));
    let where = 'job_id = ?';
    let order = 'position ASC';
    if (filter === 'active') {
      where += ` AND status IN ('downloading', 'queued')`;
      order = `CASE status WHEN 'downloading' THEN 0 ELSE 1 END, position ASC`;
    } else if (filter === 'failed') {
      where += ` AND status = 'failed'`;
    } else if (filter === 'skipped') {
      where += ` AND status = 'skipped'`;
    } else if (filter === 'completed') {
      where += ` AND status = 'completed'`;
    }

    const total =
      this.db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM download_items WHERE ${where}`, jobId)?.count ?? 0;
    const items = this.db
      .all<ItemRow>(
        `SELECT * FROM download_items WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
        jobId,
        safeLimit,
        safeOffset,
      )
      .map(mapItem);
    return { items, total: Number(total) };
  }

  markJobRunning(id: string): void {
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE download_jobs
       SET status = 'running', error = NULL, finished_at = NULL,
           started_at = COALESCE(started_at, ?), phase = 'downloading'
       WHERE id = ?`,
      now,
      id,
    );
  }

  setJobStatus(id: string, status: DownloadJobStatus): void {
    this.db.run('UPDATE download_jobs SET status = ? WHERE id = ?', status, id);
  }

  setJobPhase(id: string, phase: DownloadJobPhase): void {
    this.db.run('UPDATE download_jobs SET phase = ? WHERE id = ?', phase, id);
  }

  markItemDownloading(itemId: string, attempt: number): void {
    this.db.run(
      `UPDATE download_items SET status = 'downloading', attempts = ?, error = NULL, updated_at = ? WHERE id = ?`,
      attempt,
      new Date().toISOString(),
      itemId,
    );
  }

  updateItemDimensions(itemId: string, width: number, height: number): void {
    this.db.run(
      'UPDATE download_items SET width = ?, height = ?, updated_at = ? WHERE id = ?',
      width,
      height,
      new Date().toISOString(),
      itemId,
    );
  }

  updateItemFinalUrl(itemId: string, finalUrl: string): void {
    this.db.run('UPDATE download_items SET final_url = ?, updated_at = ? WHERE id = ?', finalUrl, new Date().toISOString(), itemId);
  }

  updateItemDestPath(itemId: string, destPath: string): void {
    this.db.run(
      'UPDATE download_items SET dest_path = ?, filename = ?, updated_at = ? WHERE id = ?',
      destPath,
      destPath.split(/[\\/]/).pop() ?? destPath,
      new Date().toISOString(),
      itemId,
    );
  }

  updateItemProgress(itemId: string, bytesDownloaded: number, totalBytes: number | null): void {
    this.db.run(
      'UPDATE download_items SET bytes_downloaded = ?, total_bytes = ? WHERE id = ?',
      bytesDownloaded,
      totalBytes,
      itemId,
    );
  }

  markItemCompleted(itemId: string, jobId: string, input: { destPath: string; bytes: number }): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(
        `UPDATE download_items
         SET status = 'completed', dest_path = ?, bytes_downloaded = ?, total_bytes = ?,
             error = NULL, skip_reason = NULL, updated_at = ?
         WHERE id = ?`,
        input.destPath,
        input.bytes,
        input.bytes,
        now,
        itemId,
      );
      this.db.run(
        `UPDATE download_jobs
         SET completed_items = completed_items + 1, downloaded_bytes = downloaded_bytes + ?
         WHERE id = ?`,
        input.bytes,
        jobId,
      );
    });
  }

  markItemFailed(
    itemId: string,
    jobId: string,
    input: { error: string; attempts: number; finalUrl: string },
  ): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(
        `UPDATE download_items
         SET status = 'failed', error = ?, attempts = ?, final_url = ?, bytes_downloaded = 0,
             total_bytes = NULL, skip_reason = NULL, updated_at = ?
         WHERE id = ?`,
        input.error,
        input.attempts,
        input.finalUrl,
        now,
        itemId,
      );
      this.db.run('UPDATE download_jobs SET failed_items = failed_items + 1 WHERE id = ?', jobId);
    });
  }

  markItemSkipped(itemId: string, jobId: string, input: { reason: string; destPath?: string }): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(
        `UPDATE download_items
         SET status = 'skipped', skip_reason = ?, error = NULL, bytes_downloaded = 0, total_bytes = NULL,
             dest_path = COALESCE(?, dest_path), updated_at = ?
         WHERE id = ?`,
        input.reason,
        input.destPath ?? null,
        now,
        itemId,
      );
      this.db.run('UPDATE download_jobs SET skipped_items = skipped_items + 1 WHERE id = ?', jobId);
    });
  }

  markItemCancelled(itemId: string, jobId: string, error = 'Cancelled by user'): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      const result = this.db.run(
        `UPDATE download_items
         SET status = 'cancelled', error = ?, bytes_downloaded = 0, total_bytes = NULL, updated_at = ?
         WHERE id = ? AND status IN ('queued', 'downloading')`,
        error,
        now,
        itemId,
      );
      if (result.changes > 0) {
        this.db.run('UPDATE download_jobs SET cancelled_items = cancelled_items + ? WHERE id = ?', result.changes, jobId);
      }
    });
  }

  cancelQueuedItems(jobId: string): number {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const result = this.db.run(
        `UPDATE download_items SET status = 'cancelled', error = 'Cancelled by user', updated_at = ?
         WHERE job_id = ? AND status = 'queued'`,
        now,
        jobId,
      );
      if (result.changes > 0) {
        this.db.run('UPDATE download_jobs SET cancelled_items = cancelled_items + ? WHERE id = ?', result.changes, jobId);
      }
      return result.changes;
    });
  }

  setJobCancelled(jobId: string, error = 'Cancelled by user'): void {
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE download_jobs SET status = 'cancelled', error = ?, finished_at = ?, phase = 'done' WHERE id = ?`,
      error,
      now,
      jobId,
    );
  }

  markJobCompleted(
    jobId: string,
    archive: { path: string | null; size: number | null; error: string | null },
  ): void {
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE download_jobs
       SET status = 'completed', phase = 'done', archive_path = ?, archive_size = ?, archive_error = ?,
           error = NULL, finished_at = ?
       WHERE id = ?`,
      archive.path,
      archive.size,
      archive.error,
      now,
      jobId,
    );
  }

  markJobFailed(jobId: string, error: string): void {
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE download_jobs SET status = 'failed', phase = 'done', error = ?, finished_at = ? WHERE id = ?`,
      error,
      now,
      jobId,
    );
  }

  markActiveJobsInterrupted(message: string): number {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      this.db.run(
        `UPDATE download_items SET status = 'queued', bytes_downloaded = 0, total_bytes = NULL, updated_at = ?
         WHERE status = 'downloading'
           AND job_id IN (SELECT id FROM download_jobs WHERE status IN ('queued', 'running', 'paused'))`,
        now,
      );
      return this.db.run(
        `UPDATE download_jobs SET status = 'interrupted', phase = 'done', error = ?, finished_at = ?
         WHERE status IN ('queued', 'running', 'paused')`,
        message,
        now,
      ).changes;
    });
  }

  /**
   * Reset failed, cancelled, downloading, and queued items so the job can run again.
   * Returns the number of reset items, or 0 when there is nothing to retry.
   */
  resetForRetry(jobId: string): { resetItems: number; archiveOnly: boolean } {
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      const job = this.getJob(jobId);
      if (!job) return { resetItems: 0, archiveOnly: false };

      const result = this.db.run(
        `UPDATE download_items
         SET status = 'queued', error = NULL, attempts = 0, bytes_downloaded = 0, total_bytes = NULL,
             skip_reason = NULL, final_url = image_url, updated_at = ?
         WHERE job_id = ? AND status IN ('failed', 'cancelled', 'downloading', 'queued')`,
        now,
        jobId,
      );
      const resetItems = result.changes;
      const archiveOnly =
        resetItems === 0 && job.archiveRequested && job.completedItems > 0 && job.archivePath === null;

      if (resetItems === 0 && !archiveOnly) return { resetItems: 0, archiveOnly: false };

      this.db.run(
        `UPDATE download_jobs
         SET status = 'queued', phase = 'downloading', error = NULL, finished_at = NULL,
             failed_items = 0, cancelled_items = 0,
             downloaded_bytes = (SELECT COALESCE(SUM(bytes_downloaded), 0) FROM download_items
                                 WHERE job_id = ? AND status = 'completed'),
             archive_path = NULL, archive_size = NULL, archive_error = NULL
         WHERE id = ?`,
        jobId,
        jobId,
      );
      return { resetItems, archiveOnly };
    });
  }

  deleteAllJobs(): void {
    this.db.run('DELETE FROM download_jobs');
  }

  restoreJob(job: any, items: any[] = []): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO download_jobs (
          id, scan_id, scan_title, folder_name, archive_requested, archive_path, archive_size, archive_error,
          base_dir, dest_dir, status, phase, concurrency, auto_dedupe, total_items, completed_items,
          failed_items, skipped_items, cancelled_items, downloaded_bytes, error, created_at, started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          scan_id = excluded.scan_id,
          scan_title = excluded.scan_title,
          folder_name = excluded.folder_name,
          archive_requested = excluded.archive_requested,
          archive_path = excluded.archive_path,
          archive_size = excluded.archive_size,
          archive_error = excluded.archive_error,
          base_dir = excluded.base_dir,
          dest_dir = excluded.dest_dir,
          status = excluded.status,
          phase = excluded.phase,
          concurrency = excluded.concurrency,
          auto_dedupe = excluded.auto_dedupe,
          total_items = excluded.total_items,
          completed_items = excluded.completed_items,
          failed_items = excluded.failed_items,
          skipped_items = excluded.skipped_items,
          cancelled_items = excluded.cancelled_items,
          downloaded_bytes = excluded.downloaded_bytes,
          error = excluded.error,
          created_at = excluded.created_at,
          started_at = excluded.started_at,
          finished_at = excluded.finished_at`,
        job.id,
        job.scanId ?? job.scan_id,
        job.scanTitle ?? job.scan_title,
        job.folderName ?? job.folder_name,
        (job.archiveRequested ?? job.archive_requested) ? 1 : 0,
        job.archivePath ?? job.archive_path ?? null,
        job.archiveSize ?? job.archive_size ?? null,
        job.archiveError ?? job.archive_error ?? null,
        job.baseDir ?? job.base_dir,
        job.destDir ?? job.dest_dir,
        job.status ?? 'completed',
        job.phase ?? 'done',
        Number.isFinite(job.concurrency) ? job.concurrency : 4,
        (job.autoDedupe ?? job.auto_dedupe) === false ? 0 : 1,
        job.totalItems ?? job.total_items ?? items.length,
        job.completedItems ?? job.completed_items ?? 0,
        job.failedItems ?? job.failed_items ?? 0,
        job.skippedItems ?? job.skipped_items ?? 0,
        job.cancelledItems ?? job.cancelled_items ?? 0,
        job.downloadedBytes ?? job.downloaded_bytes ?? 0,
        job.error ?? null,
        job.createdAt ?? job.created_at ?? now,
        job.startedAt ?? job.started_at ?? null,
        job.finishedAt ?? job.finished_at ?? null,
      );

      for (const item of items) {
        this.db.run(
          `INSERT INTO download_items (
            id, job_id, image_id, position, pin_id, pin_url, image_url, final_url, source_board,
            title, width, height, format, media_kind, duration_seconds, filename, dest_path, status,
            bytes_downloaded, total_bytes, attempts, error, skip_reason, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            job_id = excluded.job_id,
            image_id = excluded.image_id,
            position = excluded.position,
            pin_id = excluded.pin_id,
            pin_url = excluded.pin_url,
            image_url = excluded.image_url,
            final_url = excluded.final_url,
            source_board = excluded.source_board,
            title = excluded.title,
            width = excluded.width,
            height = excluded.height,
            format = excluded.format,
            media_kind = excluded.media_kind,
            duration_seconds = excluded.duration_seconds,
            filename = excluded.filename,
            dest_path = excluded.dest_path,
            status = excluded.status,
            bytes_downloaded = excluded.bytes_downloaded,
            total_bytes = excluded.total_bytes,
            attempts = excluded.attempts,
            error = excluded.error,
            skip_reason = excluded.skip_reason,
            updated_at = excluded.updated_at`,
          item.id,
          item.jobId ?? item.job_id ?? job.id,
          item.imageId ?? item.image_id,
          item.position ?? 0,
          item.pinId ?? item.pin_id,
          item.pinUrl ?? item.pin_url,
          item.imageUrl ?? item.image_url,
          item.finalUrl ?? item.final_url ?? item.imageUrl ?? item.image_url,
          item.sourceBoard ?? item.source_board ?? '',
          item.title ?? '',
          item.width ?? null,
          item.height ?? null,
          item.format,
          item.mediaKind ?? item.media_kind ?? 'image',
          item.durationSeconds ?? item.duration_seconds ?? null,
          item.filename,
          item.destPath ?? item.dest_path,
          item.status ?? 'completed',
          item.bytesDownloaded ?? item.bytes_downloaded ?? 0,
          item.totalBytes ?? item.total_bytes ?? null,
          item.attempts ?? 0,
          item.error ?? null,
          item.skipReason ?? item.skip_reason ?? null,
          item.updatedAt ?? item.updated_at ?? now,
        );
      }
    });
  }

  findCompletedDownloadByImageUrl(imageUrl: string, excludeJobId: string): DownloadItemRecord | null {
    const row = this.db.get<ItemRow>(
      `SELECT * FROM download_items
       WHERE image_url = ? AND status = 'completed' AND job_id <> ?
       ORDER BY updated_at DESC LIMIT 1`,
      imageUrl,
      excludeJobId,
    );
    return row ? mapItem(row) : null;
  }

  getStats(): DownloadStats {
    const itemStats = this.db.get<{
      completed: number;
      failed: number;
      skipped: number;
      bytes: number;
    }>(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
         COALESCE(SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END), 0) AS skipped,
         COALESCE(SUM(CASE WHEN status = 'completed' THEN bytes_downloaded ELSE 0 END), 0) AS bytes
       FROM download_items`,
    );
    const activeJobs =
      this.db.get<{ count: number }>(`SELECT COUNT(*) AS count FROM download_jobs WHERE status = 'running'`)?.count ?? 0;
    return {
      totalDownloadedBytes: Number(itemStats?.bytes ?? 0),
      completedItems: Number(itemStats?.completed ?? 0),
      failedItems: Number(itemStats?.failed ?? 0),
      skippedItems: Number(itemStats?.skipped ?? 0),
      activeJobs: Number(activeJobs),
      speedBps: 0,
      etaSeconds: null,
    };
  }
}
