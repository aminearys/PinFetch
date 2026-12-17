import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  source_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  source_name TEXT NOT NULL,
  query TEXT,
  status TEXT NOT NULL,
  images_found INTEGER NOT NULL DEFAULT 0,
  videos_found INTEGER NOT NULL DEFAULT 0,
  pages_processed INTEGER NOT NULL DEFAULT 0,
  duplicates_skipped INTEGER NOT NULL DEFAULT 0,
  filtered_out INTEGER NOT NULL DEFAULT 0,
  next_cursor TEXT,
  error TEXT,
  stop_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_scans_created_at ON scans(created_at DESC);

CREATE TABLE IF NOT EXISTS scan_images (
  id TEXT PRIMARY KEY,
  scan_id TEXT NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  discovery_index INTEGER NOT NULL,
  pin_id TEXT NOT NULL,
  pin_url TEXT NOT NULL,
  image_url TEXT NOT NULL,
  image_key TEXT NOT NULL,
  thumbnail_url TEXT,
  width INTEGER,
  height INTEGER,
  format TEXT NOT NULL,
  media_kind TEXT NOT NULL DEFAULT 'image',
  duration_seconds REAL,
  source_board TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  is_original INTEGER NOT NULL DEFAULT 0,
  quality TEXT NOT NULL,
  provider TEXT NOT NULL,
  discovered_at TEXT NOT NULL,
  download_status TEXT NOT NULL DEFAULT 'not_downloaded',
  downloaded_path TEXT,
  downloaded_size INTEGER,
  UNIQUE(scan_id, pin_id)
);

CREATE INDEX IF NOT EXISTS idx_scan_images_scan_index ON scan_images(scan_id, discovery_index);
CREATE INDEX IF NOT EXISTS idx_scan_images_scan_pin ON scan_images(scan_id, pin_id);
CREATE INDEX IF NOT EXISTS idx_scan_images_image_url ON scan_images(image_url);
CREATE INDEX IF NOT EXISTS idx_scan_images_image_key ON scan_images(scan_id, image_key);

CREATE TABLE IF NOT EXISTS download_jobs (
  id TEXT PRIMARY KEY,
  scan_id TEXT NOT NULL,
  scan_title TEXT NOT NULL,
  folder_name TEXT NOT NULL,
  archive_requested INTEGER NOT NULL DEFAULT 0,
  archive_path TEXT,
  archive_size INTEGER,
  archive_error TEXT,
  base_dir TEXT NOT NULL,
  dest_dir TEXT NOT NULL,
  status TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT 'downloading',
  concurrency INTEGER NOT NULL DEFAULT 4,
  auto_dedupe INTEGER NOT NULL DEFAULT 1,
  total_items INTEGER NOT NULL DEFAULT 0,
  completed_items INTEGER NOT NULL DEFAULT 0,
  failed_items INTEGER NOT NULL DEFAULT 0,
  skipped_items INTEGER NOT NULL DEFAULT 0,
  cancelled_items INTEGER NOT NULL DEFAULT 0,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_download_jobs_created_at ON download_jobs(created_at DESC);

CREATE TABLE IF NOT EXISTS download_items (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES download_jobs(id) ON DELETE CASCADE,
  image_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  pin_id TEXT NOT NULL,
  pin_url TEXT NOT NULL,
  image_url TEXT NOT NULL,
  final_url TEXT NOT NULL,
  source_board TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  width INTEGER,
  height INTEGER,
  format TEXT NOT NULL,
  media_kind TEXT NOT NULL DEFAULT 'image',
  duration_seconds REAL,
  filename TEXT NOT NULL,
  dest_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  bytes_downloaded INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  skip_reason TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_download_items_job_position ON download_items(job_id, position);
CREATE INDEX IF NOT EXISTS idx_download_items_job_status ON download_items(job_id, status);
CREATE INDEX IF NOT EXISTS idx_download_items_image_url ON download_items(image_url);
CREATE INDEX IF NOT EXISTS idx_download_items_image_id ON download_items(image_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export class Database {
  readonly raw: DatabaseSync;

  constructor(dataDir: string, fileName = 'pinfetch.db') {
    fs.mkdirSync(dataDir, { recursive: true });
    const file = path.join(dataDir, fileName);
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA synchronous = NORMAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
    this.raw.exec(SCHEMA);
    this.addColumnIfMissing('scans', 'videos_found', 'INTEGER NOT NULL DEFAULT 0');
    this.addColumnIfMissing('scan_images', 'media_kind', "TEXT NOT NULL DEFAULT 'image'");
    this.addColumnIfMissing('scan_images', 'duration_seconds', 'REAL');
    this.addColumnIfMissing('download_items', 'media_kind', "TEXT NOT NULL DEFAULT 'image'");
    this.addColumnIfMissing('download_items', 'duration_seconds', 'REAL');
    // Old rows from before video support are all images.
    this.raw.exec("UPDATE scan_images SET media_kind = 'image' WHERE media_kind IS NULL OR media_kind = ''");
    this.raw.exec("UPDATE download_items SET media_kind = 'image' WHERE media_kind IS NULL OR media_kind = ''");
  }

  private addColumnIfMissing(table: string, column: string, definition: string): void {
    const rows = this.raw.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!rows.some((row) => row.name === column)) {
      this.raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  get<T>(sql: string, ...params: unknown[]): T | undefined {
    return this.raw.prepare(sql).get(...(params as never[])) as unknown as T | undefined;
  }

  all<T>(sql: string, ...params: unknown[]): T[] {
    return this.raw.prepare(sql).all(...(params as never[])) as unknown as T[];
  }

  run(sql: string, ...params: unknown[]): RunResult {
    const result = this.raw.prepare(sql).run(...(params as never[]));
    return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
  }

  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.raw.exec('COMMIT');
      return value;
    } catch (error) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        // The transaction may already be rolled back by SQLite.
      }
      throw error;
    }
  }

  close(): void {
    this.raw.close();
  }
}
