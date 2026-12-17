export type ScanKind = 'pin' | 'board' | 'profile' | 'search';

export type ScanStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'restricted'
  | 'failed'
  | 'interrupted';

export type ImageFormat = 'jpg' | 'jpeg' | 'png' | 'webp';

export type VideoFormat = 'mp4';

export type MediaFormat = ImageFormat | VideoFormat;

export type MediaKind = 'image' | 'video';

export type ImageQuality = 'original' | 'largest-available';

export type ImageDownloadStatus =
  | 'not_downloaded'
  | 'queued'
  | 'downloading'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface ScanRecord {
  id: string;
  kind: ScanKind;
  sourceUrl: string;
  canonicalUrl: string;
  sourceName: string;
  query: string | null;
  status: ScanStatus;
  imagesFound: number;
  videosFound: number;
  pagesProcessed: number;
  duplicatesSkipped: number;
  filteredOut: number;
  nextCursor: string | null;
  error: string | null;
  stopReason: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface ImageRecord {
  id: string;
  scanId: string;
  discoveryIndex: number;
  pinId: string;
  pinUrl: string;
  imageUrl: string;
  thumbnailUrl: string;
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
  downloadStatus: ImageDownloadStatus;
  downloadedPath: string | null;
  downloadedSize: number | null;
}

export type PreferredFormat = 'any' | MediaFormat;
export type MediaFilter = 'all' | 'images' | 'videos';
export type ThemeSetting = 'light' | 'dark' | 'system';
export type ZipMode = 'manual' | 'always';

export interface PublicSettings {
  downloadDir: string;
  maxConcurrentDownloads: number;
  maxImagesPerScan: number;
  minImageWidth: number;
  minImageHeight: number;
  mediaFilter: MediaFilter;
  preferredFormat: PreferredFormat;
  autoDedupe: boolean;
  organizeFolders: boolean;
  zipMode: ZipMode;
  theme: ThemeSetting;
  saveMetadataSidecar: boolean;
  downloadDelayMs: number;
}

export interface SettingsUpdatePayload {
  downloadDir?: string;
  maxConcurrentDownloads?: number;
  maxImagesPerScan?: number;
  minImageWidth?: number;
  minImageHeight?: number;
  mediaFilter?: MediaFilter;
  preferredFormat?: PreferredFormat;
  autoDedupe?: boolean;
  organizeFolders?: boolean;
  zipMode?: ZipMode;
  theme?: ThemeSetting;
  saveMetadataSidecar?: boolean;
  downloadDelayMs?: number;
}

export type DownloadJobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export type DownloadItemStatus = 'queued' | 'downloading' | 'completed' | 'failed' | 'skipped' | 'cancelled';

export type DownloadJobPhase = 'downloading' | 'archiving' | 'done';

export interface DownloadJobRecord {
  id: string;
  scanId: string;
  scanTitle: string;
  folderName: string;
  archiveRequested: boolean;
  archivePath: string | null;
  archiveSize: number | null;
  archiveError: string | null;
  baseDir: string;
  destDir: string;
  status: DownloadJobStatus;
  phase: DownloadJobPhase;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  skippedItems: number;
  cancelledItems: number;
  downloadedBytes: number;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  speedBps: number | null;
  etaSeconds: number | null;
}

export interface DownloadItemRecord {
  id: string;
  jobId: string;
  imageId: string;
  position: number;
  pinId: string;
  pinUrl: string;
  imageUrl: string;
  finalUrl: string;
  sourceBoard: string;
  title: string;
  width: number | null;
  height: number | null;
  format: MediaFormat;
  mediaKind: MediaKind;
  durationSeconds: number | null;
  filename: string;
  destPath: string;
  status: DownloadItemStatus;
  bytesDownloaded: number;
  totalBytes: number | null;
  attempts: number;
  error: string | null;
  skipReason: string | null;
  updatedAt: string;
}

export interface DownloadStats {
  totalDownloadedBytes: number;
  completedItems: number;
  failedItems: number;
  skippedItems: number;
  activeJobs: number;
  speedBps: number;
  etaSeconds: number | null;
}

export type DownloadItemFilter = 'all' | 'active' | 'failed' | 'skipped' | 'completed';

export interface DownloadJobSnapshot {
  job: DownloadJobRecord;
  items: DownloadItemRecord[];
  itemTotal: number;
}

export interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
  };
}

export interface HealthInfo {
  ok: boolean;
  name: string;
  version: string;
}

export type ExtensionConnectionState = 'connected' | 'outdated' | 'stale' | 'missing';

export interface ExtensionStatus {
  state: ExtensionConnectionState;
  version: string | null;
  expectedVersion: string | null;
  lastSeenAt: string | null;
}
