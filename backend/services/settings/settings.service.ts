import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../../config.js';
import type { Database } from '../../db/database.js';
import type {
  InternalSettings,
  MediaFilter,
  PreferredFormat,
  PublicSettings,
  SettingsUpdate,
  ThemeSetting,
  ZipMode,
} from '../../models/types.js';
import { ValidationError } from '../../utils/errors.js';

const SETTING_KEYS: (keyof InternalSettings)[] = [
  'downloadDir',
  'maxConcurrentDownloads',
  'maxImagesPerScan',
  'minImageWidth',
  'minImageHeight',
  'mediaFilter',
  'preferredFormat',
  'autoDedupe',
  'organizeFolders',
  'zipMode',
  'theme',
  'saveMetadataSidecar',
  'downloadDelayMs',
];

const FORMATS: PreferredFormat[] = ['any', 'jpg', 'jpeg', 'png', 'webp', 'mp4'];
const MEDIA_FILTERS: MediaFilter[] = ['all', 'images', 'videos'];
const THEMES: ThemeSetting[] = ['light', 'dark', 'system'];
const ZIP_MODES: ZipMode[] = ['manual', 'always'];

interface SettingRow {
  key: string;
  value: string;
}

export class SettingsService {
  constructor(
    private readonly db: Database,
    private readonly config: Pick<AppConfig, 'defaultDownloadDir'>,
  ) {}

  private defaults(): InternalSettings {
    return {
      downloadDir: this.config.defaultDownloadDir,
      maxConcurrentDownloads: 5,
      maxImagesPerScan: 100000,
      minImageWidth: 200,
      minImageHeight: 200,
      mediaFilter: 'all',
      preferredFormat: 'any',
      autoDedupe: true,
      organizeFolders: true,
      zipMode: 'manual',
      theme: 'system',
      saveMetadataSidecar: false,
      downloadDelayMs: 0,
    };
  }

  /** Settings as stored in SQLite, merged with defaults. */
  getStored(): InternalSettings {
    const settings = this.defaults();
    const rows = this.db.all<SettingRow>('SELECT key, value FROM settings');
    for (const row of rows) {
      if (!SETTING_KEYS.includes(row.key as keyof InternalSettings)) continue;
      try {
        (settings as unknown as Record<string, unknown>)[row.key] = JSON.parse(row.value);
      } catch {
        // Ignore a malformed row and keep the default for that key.
      }
    }
    return settings;
  }

  /** Effective settings used by the app. */
  getEffective(): InternalSettings {
    return this.getStored();
  }

  getPublic(): PublicSettings {
    const stored = this.getStored();
    return {
      downloadDir: stored.downloadDir,
      maxConcurrentDownloads: stored.maxConcurrentDownloads,
      maxImagesPerScan: stored.maxImagesPerScan,
      minImageWidth: stored.minImageWidth,
      minImageHeight: stored.minImageHeight,
      mediaFilter: stored.mediaFilter,
      preferredFormat: stored.preferredFormat,
      autoDedupe: stored.autoDedupe,
      organizeFolders: stored.organizeFolders,
      zipMode: stored.zipMode,
      theme: stored.theme,
      saveMetadataSidecar: stored.saveMetadataSidecar,
      downloadDelayMs: stored.downloadDelayMs,
    };
  }

  update(payload: SettingsUpdate): PublicSettings {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ValidationError('Settings payload must be an object.');
    }
    const stored = this.getStored();
    const next: InternalSettings = { ...stored };

    if (payload.downloadDir !== undefined) {
      if (typeof payload.downloadDir !== 'string') throw new ValidationError('Download folder must be text.');
      const value = payload.downloadDir.trim();
      if (!value) throw new ValidationError('Download folder cannot be empty.');
      if (value.length > 500 || value.includes('\0')) throw new ValidationError('Download folder is not valid.');
      const resolved = path.resolve(value);
      try {
        fs.mkdirSync(resolved, { recursive: true });
      } catch {
        throw new ValidationError('Download folder could not be created or is not writable.');
      }
      next.downloadDir = resolved;
    }

    if (payload.maxConcurrentDownloads !== undefined) {
      this.assertInt(payload.maxConcurrentDownloads, 1, 16, 'Maximum concurrent downloads');
      next.maxConcurrentDownloads = Math.trunc(payload.maxConcurrentDownloads);
    }

    if (payload.maxImagesPerScan !== undefined) {
      this.assertInt(payload.maxImagesPerScan, 1, 1_000_000, 'Maximum images per scan');
      next.maxImagesPerScan = Math.trunc(payload.maxImagesPerScan);
    }

    if (payload.minImageWidth !== undefined) {
      this.assertInt(payload.minImageWidth, 32, 10_000, 'Minimum image width');
      next.minImageWidth = Math.trunc(payload.minImageWidth);
    }

    if (payload.minImageHeight !== undefined) {
      this.assertInt(payload.minImageHeight, 32, 10_000, 'Minimum image height');
      next.minImageHeight = Math.trunc(payload.minImageHeight);
    }

    if (payload.mediaFilter !== undefined) {
      if (!MEDIA_FILTERS.includes(payload.mediaFilter)) throw new ValidationError('Choose a valid media filter.');
      next.mediaFilter = payload.mediaFilter;
    }

    if (payload.preferredFormat !== undefined) {
      if (!FORMATS.includes(payload.preferredFormat)) throw new ValidationError('Choose a valid preferred format.');
      next.preferredFormat = payload.preferredFormat;
    }

    if (payload.autoDedupe !== undefined) {
      if (typeof payload.autoDedupe !== 'boolean') {
        throw new ValidationError('Automatic duplicate detection must be true or false.');
      }
      next.autoDedupe = payload.autoDedupe;
    }

    if (payload.organizeFolders !== undefined) {
      if (typeof payload.organizeFolders !== 'boolean') {
        throw new ValidationError('Folder organization must be true or false.');
      }
      next.organizeFolders = payload.organizeFolders;
    }

    if (payload.zipMode !== undefined) {
      if (!ZIP_MODES.includes(payload.zipMode)) throw new ValidationError('Choose a valid ZIP preference.');
      next.zipMode = payload.zipMode;
    }

    if (payload.theme !== undefined) {
      if (!THEMES.includes(payload.theme)) throw new ValidationError('Choose a valid theme.');
      next.theme = payload.theme;
    }

    if (payload.saveMetadataSidecar !== undefined) {
      if (typeof payload.saveMetadataSidecar !== 'boolean') {
        throw new ValidationError('Metadata sidecar setting must be true or false.');
      }
      next.saveMetadataSidecar = payload.saveMetadataSidecar;
    }

    if (payload.downloadDelayMs !== undefined) {
      this.assertInt(payload.downloadDelayMs, 0, 5000, 'Download delay');
      next.downloadDelayMs = Math.trunc(payload.downloadDelayMs);
    }

    this.db.transaction(() => {
      for (const key of SETTING_KEYS) {
        if (next[key] !== stored[key]) {
          this.db.run(
            'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
            key,
            JSON.stringify(next[key]),
          );
        }
      }
    });

    return this.getPublic();
  }

  private assertInt(value: unknown, min: number, max: number, label: string): asserts value is number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      throw new ValidationError(`${label} must be a whole number from ${min} to ${max}.`);
    }
  }
}
