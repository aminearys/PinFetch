import { randomUUID } from 'node:crypto';
import type { Database } from '../../db/database.js';
import type {
  ImageDownloadStatus,
  ImageFormat,
  ImageQuality,
  ImageRecord,
  MediaFormat,
  MediaKind,
  ScanKind,
  ScanRecord,
  ScanStatus,
} from '../../models/types.js';

interface ScanRow {
  id: string;
  kind: ScanKind;
  source_url: string;
  canonical_url: string;
  source_name: string;
  query: string | null;
  status: ScanStatus;
  images_found: number;
  videos_found: number;
  pages_processed: number;
  duplicates_skipped: number;
  filtered_out: number;
  next_cursor: string | null;
  error: string | null;
  stop_reason: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

interface ImageRow {
  id: string;
  scan_id: string;
  discovery_index: number;
  pin_id: string;
  pin_url: string;
  image_url: string;
  thumbnail_url: string | null;
  width: number | null;
  height: number | null;
  format: MediaFormat;
  media_kind: MediaKind;
  duration_seconds: number | null;
  source_board: string;
  title: string;
  description: string;
  is_original: number;
  quality: ImageQuality;
  provider: string;
  discovered_at: string;
  download_status: ImageDownloadStatus;
  downloaded_path: string | null;
  downloaded_size: number | null;
}

export interface NewScanImage {
  id: string;
  discoveryIndex: number;
  pinId: string;
  pinUrl: string;
  imageUrl: string;
  imageKey: string;
  thumbnailUrl: string | null;
  width: number | null;
  height: number | null;
  format: MediaFormat;
  mediaKind: MediaKind;
  durationSeconds: number | null;
  sourceBoard: string;
  title: string;
  description: string;
  isOriginal: boolean;
  quality: ImageQuality;
  provider: string;
  discoveredAt: string;
}

export interface CommitScanPageInput {
  newImages: NewScanImage[];
  pagesProcessed: number;
  imagesFound: number;
  videosFound: number;
  duplicatesSkipped: number;
  filteredOut: number;
  nextCursor: string | null;
  sourceName?: string;
}

export interface ScanImageQuery {
  offset?: number;
  limit?: number;
  afterIndex?: number | null;
  query?: string;
}

function mapScan(row: ScanRow): ScanRecord {
  return {
    id: row.id,
    kind: row.kind,
    sourceUrl: row.source_url,
    canonicalUrl: row.canonical_url,
    sourceName: row.source_name,
    query: row.query,
    status: row.status,
    imagesFound: row.images_found,
    videosFound: row.videos_found ?? 0,
    pagesProcessed: row.pages_processed,
    duplicatesSkipped: row.duplicates_skipped,
    filteredOut: row.filtered_out,
    nextCursor: row.next_cursor,
    error: row.error,
    stopReason: row.stop_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

function mapImage(row: ImageRow): ImageRecord {
  return {
    id: row.id,
    scanId: row.scan_id,
    discoveryIndex: row.discovery_index,
    pinId: row.pin_id,
    pinUrl: row.pin_url,
    imageUrl: row.image_url,
    thumbnailUrl: row.thumbnail_url ?? row.image_url,
    width: row.width,
    height: row.height,
    format: row.format,
    mediaKind: row.media_kind ?? 'image',
    durationSeconds: row.duration_seconds ?? null,
    sourceBoard: row.source_board,
    title: row.title,
    description: row.description,
    isOriginal: row.is_original === 1,
    quality: row.quality,
    provider: row.provider,
    discoveredAt: row.discovered_at,
    downloadStatus: row.download_status,
    downloadedPath: row.downloaded_path,
    downloadedSize: row.downloaded_size,
  };
}

export class ScanRepository {
  constructor(private readonly db: Database) {}

  createScan(input: {
    id?: string;
    kind: ScanKind;
    sourceUrl: string;
    canonicalUrl: string;
    sourceName: string;
    query?: string | null;
    status?: ScanStatus;
  }): ScanRecord {
    const now = new Date().toISOString();
    const id = input.id && input.id.trim() ? input.id.trim() : randomUUID();
    this.db.run(
      `INSERT INTO scans (id, kind, source_url, canonical_url, source_name, query, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.kind,
      input.sourceUrl,
      input.canonicalUrl,
      input.sourceName,
      input.query ?? null,
      input.status ?? 'queued',
      now,
      now,
    );
    return this.getScan(id)!;
  }

  getScan(id: string): ScanRecord | null {
    const row = this.db.get<ScanRow>('SELECT * FROM scans WHERE id = ?', id);
    return row ? mapScan(row) : null;
  }

  /** Latest scan collected by the browser extension for this Pinterest URL. */
  findBrowserScan(canonicalUrl: string): ScanRecord | null {
    const row = this.db.get<ScanRow>(
      `SELECT * FROM scans
       WHERE canonical_url = ?
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      canonicalUrl,
    );
    return row ? mapScan(row) : null;
  }

  reopenScan(id: string): ScanRecord | null {
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE scans SET status = 'running', error = NULL, stop_reason = NULL, finished_at = NULL, updated_at = ? WHERE id = ?`,
      now,
      id,
    );
    return this.getScan(id);
  }

  listScans(limit = 50, offset = 0): ScanRecord[] {
    return this.listScansFiltered({ limit, offset });
  }

  listScansFiltered(options: {
    limit?: number;
    offset?: number;
    query?: string;
    kind?: string;
    status?: string;
  } = {}): ScanRecord[] {
    const limit = Math.min(200, Math.max(1, Math.trunc(options.limit ?? 50)));
    const offset = Math.max(0, Math.trunc(options.offset ?? 0));
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (options.query?.trim()) {
      conditions.push('(source_name LIKE ? OR query LIKE ? OR canonical_url LIKE ?)');
      const term = `%${options.query.trim()}%`;
      params.push(term, term, term);
    }
    if (options.kind && ['pin', 'board', 'profile', 'search'].includes(options.kind)) {
      conditions.push('kind = ?');
      params.push(options.kind);
    }
    if (options.status && ['queued', 'running', 'paused', 'completed', 'stopped', 'restricted', 'failed', 'interrupted'].includes(options.status)) {
      conditions.push('status = ?');
      params.push(options.status);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db.all<ScanRow>(
      `SELECT * FROM scans ${where} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset,
    );
    return rows.map(mapScan);
  }

  /** Oldest queued scans first. The extension polls this as a backup path. */
  listQueuedScans(limit = 5): ScanRecord[] {
    const rows = this.db.all<ScanRow>(
      `SELECT * FROM scans WHERE status = 'queued' ORDER BY created_at ASC, rowid ASC LIMIT ?`,
      limit,
    );
    return rows.map(mapScan);
  }

  setRunning(id: string): ScanRecord | null {
    const now = new Date().toISOString();
    this.db.run(`UPDATE scans SET status = 'running', updated_at = ? WHERE id = ?`, now, id);
    return this.getScan(id);
  }

  /** Hold a running scan. The extension tab stays open and waits. */
  pauseScan(id: string): ScanRecord | null {
    const now = new Date().toISOString();
    this.db.run(`UPDATE scans SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'running'`, now, id);
    return this.getScan(id);
  }

  /** Continue a paused scan without starting a new one. */
  resumeScan(id: string): ScanRecord | null {
    const now = new Date().toISOString();
    this.db.run(`UPDATE scans SET status = 'running', updated_at = ? WHERE id = ? AND status = 'paused'`, now, id);
    return this.getScan(id);
  }

  commitScanPage(id: string, input: CommitScanPageInput): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      const insert = this.db.raw.prepare(
        `INSERT INTO scan_images (
          id, scan_id, discovery_index, pin_id, pin_url, image_url, image_key, thumbnail_url,
          width, height, format, media_kind, duration_seconds, source_board, title, description, is_original, quality,
          provider, discovered_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const image of input.newImages) {
        insert.run(
          image.id,
          id,
          image.discoveryIndex,
          image.pinId,
          image.pinUrl,
          image.imageUrl,
          image.imageKey,
          image.thumbnailUrl,
          image.width,
          image.height,
          image.format,
          image.mediaKind,
          image.durationSeconds,
          image.sourceBoard,
          image.title,
          image.description,
          image.isOriginal ? 1 : 0,
          image.quality,
          image.provider,
          image.discoveredAt,
        );
      }
      this.db.run(
        `UPDATE scans
         SET images_found = ?, videos_found = ?, pages_processed = ?, duplicates_skipped = ?, filtered_out = ?,
             next_cursor = ?, source_name = COALESCE(?, source_name), updated_at = ?
         WHERE id = ?`,
        input.imagesFound,
        input.videosFound,
        input.pagesProcessed,
        input.duplicatesSkipped,
        input.filteredOut,
        input.nextCursor,
        input.sourceName ?? null,
        now,
        id,
      );
    });
  }

  finishScan(
    id: string,
    status: Extract<ScanStatus, 'completed' | 'stopped' | 'restricted' | 'failed' | 'interrupted'>,
    input: { error?: string | null; stopReason?: string | null } = {},
  ): void {
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE scans SET status = ?, error = ?, stop_reason = ?, updated_at = ?, finished_at = ? WHERE id = ?`,
      status,
      input.error ?? null,
      input.stopReason ?? null,
      now,
      now,
      id,
    );
  }

  markActiveInterrupted(message: string): number {
    const now = new Date().toISOString();
    return this.db.run(
      `UPDATE scans
       SET status = 'interrupted', error = ?, stop_reason = 'server_restart', updated_at = ?, finished_at = ?
       WHERE status IN ('queued', 'running', 'paused')`,
      message,
      now,
      now,
    ).changes;
  }

  countImages(scanId: string): number {
    const row = this.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM scan_images WHERE scan_id = ?', scanId);
    return Number(row?.count ?? 0);
  }

  countVideos(scanId: string): number {
    const row = this.db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM scan_images WHERE scan_id = ? AND media_kind = 'video'",
      scanId,
    );
    return Number(row?.count ?? 0);
  }

  listImages(scanId: string, query: ScanImageQuery = {}): { images: ImageRecord[]; total: number } {
    const limit = Math.min(1000, Math.max(1, Math.trunc(query.limit ?? 250)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const term = query.query?.trim();
    const like = term ? `%${term}%` : null;
    const imageWhere = like
      ? `scan_id = ? AND (title LIKE ? OR pin_id LIKE ? OR image_url LIKE ?)`
      : 'scan_id = ?';
    const imageParams = like ? [scanId, like, like, like] : [scanId];

    const totalRow = this.db.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM scan_images WHERE ${imageWhere}`,
      ...imageParams,
    );
    const total = Number(totalRow?.count ?? 0);

    let rows: ImageRow[];
    if (query.afterIndex !== undefined && query.afterIndex !== null) {
      const afterWhere = like
        ? `scan_id = ? AND discovery_index > ? AND (title LIKE ? OR pin_id LIKE ? OR image_url LIKE ?)`
        : 'scan_id = ? AND discovery_index > ?';
      const afterParams = like
        ? [scanId, query.afterIndex, like, like, like, limit]
        : [scanId, query.afterIndex, limit];
      rows = this.db.all<ImageRow>(
        `SELECT * FROM scan_images WHERE ${afterWhere} ORDER BY discovery_index ASC LIMIT ?`,
        ...afterParams,
      );
    } else {
      rows = this.db.all<ImageRow>(
        `SELECT * FROM scan_images WHERE ${imageWhere} ORDER BY discovery_index ASC LIMIT ? OFFSET ?`,
        ...imageParams,
        limit,
        offset,
      );
    }
    return { images: rows.map(mapImage), total };
  }

  getAllImages(scanId: string): ImageRecord[] {
    return this.db
      .all<ImageRow>('SELECT * FROM scan_images WHERE scan_id = ? ORDER BY discovery_index ASC', scanId)
      .map(mapImage);
  }

  getImage(id: string): ImageRecord | null {
    const row = this.db.get<ImageRow>('SELECT * FROM scan_images WHERE id = ?', id);
    return row ? mapImage(row) : null;
  }

  getImagesByIds(scanId: string, ids: string[]): ImageRecord[] {
    if (ids.length === 0) return [];
    const unique = Array.from(new Set(ids));
    const found: ImageRecord[] = [];
    for (let i = 0; i < unique.length; i += 400) {
      const chunk = unique.slice(i, i + 400);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = this.db.all<ImageRow>(
        `SELECT * FROM scan_images WHERE scan_id = ? AND id IN (${placeholders})`,
        scanId,
        ...chunk,
      );
      found.push(...rows.map(mapImage));
    }
    return found.sort((a, b) => a.discoveryIndex - b.discoveryIndex);
  }

  updateImageDownloadStatus(
    id: string,
    status: ImageDownloadStatus,
    input: { path?: string | null; size?: number | null } = {},
  ): void {
    const row = this.getImage(id);
    if (!row) return;
    const nextPath = input.path === undefined ? row.downloadedPath : input.path;
    const nextSize = input.size === undefined ? row.downloadedSize : input.size;
    this.db.run(
      'UPDATE scan_images SET download_status = ?, downloaded_path = ?, downloaded_size = ? WHERE id = ?',
      status,
      nextPath,
      nextSize,
      id,
    );
  }

  updateImageDimensions(id: string, width: number, height: number): void {
    this.db.run(
      'UPDATE scan_images SET width = ?, height = ? WHERE id = ?',
      width,
      height,
      id,
    );
  }

  /** Upgrade a saved picture pin to its video file, in place. */
  updateImageToVideo(
    id: string,
    input: { videoUrl: string; width: number | null; height: number | null; durationSeconds: number | null },
  ): void {
    this.db.run(
      `UPDATE scan_images
       SET image_url = ?, width = COALESCE(?, width), height = COALESCE(?, height),
           format = 'mp4', media_kind = 'video', duration_seconds = COALESCE(?, duration_seconds),
           is_original = 1, quality = 'original'
       WHERE id = ?`,
      input.videoUrl,
      input.width,
      input.height,
      input.durationSeconds,
      id,
    );
  }

  deleteScan(id: string): boolean {
    // scan_images rows cascade. Download jobs keep their own copies.
    return this.db.run('DELETE FROM scans WHERE id = ?', id).changes > 0;
  }

  /** True when another scan already holds this pin or image URL. */
  hasDuplicateInOtherScans(pinId: string, imageKey: string, excludeScanId: string | null): boolean {
    const row = this.db.get<{ found: number }>(
      'SELECT 1 AS found FROM scan_images WHERE scan_id != ? AND (pin_id = ? OR image_key = ?) LIMIT 1',
      excludeScanId ?? '',
      pinId,
      imageKey,
    );
    return Boolean(row?.found);
  }

  /** Remove one image from a scan and move it from the saved count to filtered out. */
  removeImageAsFiltered(scanId: string, imageId: string): boolean {
    return this.db.transaction(() => {
      const deleted = this.db.run('DELETE FROM scan_images WHERE id = ? AND scan_id = ?', imageId, scanId).changes > 0;
      if (!deleted) return false;
      const now = new Date().toISOString();
      this.db.run(
        `UPDATE scans
         SET images_found = (SELECT COUNT(*) FROM scan_images WHERE scan_id = ?),
             videos_found = (SELECT COUNT(*) FROM scan_images WHERE scan_id = ? AND media_kind = 'video'),
             filtered_out = filtered_out + 1,
             updated_at = ?
         WHERE id = ?`,
        scanId,
        scanId,
        now,
        scanId,
      );
      return true;
    });
  }

  hasImageUrl(url: string): boolean {
    const row = this.db.get<{ found: number }>(
      'SELECT 1 AS found FROM scan_images WHERE image_url = ? OR thumbnail_url = ? LIMIT 1',
      url,
      url,
    );
    return Boolean(row?.found);
  }
}
