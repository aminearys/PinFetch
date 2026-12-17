import type { DownloadItemStatus, MediaFormat, ScanKind } from '@/types';

export function formatBytes(bytes: number | null | undefined, decimals = 1): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const amount = value / 1024 ** exponent;
  const digits = exponent === 0 ? 0 : decimals;
  return `${amount.toFixed(digits)} ${units[exponent]}`;
}

export function formatSpeed(bytesPerSecond: number | null | undefined): string {
  if (!bytesPerSecond || bytesPerSecond <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSecond)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.ceil(seconds));
  if (total < 1) return '<1s';
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m ${total % 60}s`;
  return `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDateTime(iso);
}

export function formatResolution(width: number | null, height: number | null): string {
  if (width && height) return `${width} × ${height}`;
  if (width) return `${width} × ?`;
  if (height) return `? × ${height}`;
  return 'Size unknown';
}

export function formatPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

export function formatLabel(format: MediaFormat): string {
  return format === 'jpeg' ? 'JPEG' : format.toUpperCase();
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes <= 0) return `${rest}s`;
  if (minutes < 60) return `${minutes}:${String(rest).padStart(2, '0')}`;
  const hours = Math.floor(minutes / 60);
  return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

export function scanKindLabel(kind: ScanKind): string {
  switch (kind) {
    case 'pin':
      return 'Pin';
    case 'board':
      return 'Board';
    case 'profile':
      return 'Profile';
    case 'search':
      return 'Search';
  }
}

export interface DownloadStatusMeta {
  label: string;
  dotClass: string;
  textClass: string;
}

export function imageDownloadStatusMeta(status: DownloadItemStatus | 'not_downloaded'): DownloadStatusMeta | null {
  switch (status) {
    case 'queued':
      return { label: 'Queued', dotClass: 'bg-amber-500', textClass: 'text-amber-700 dark:text-amber-300' };
    case 'downloading':
      return { label: 'Downloading', dotClass: 'bg-brand-500', textClass: 'text-brand-700 dark:text-brand-300' };
    case 'completed':
      return { label: 'Saved', dotClass: 'bg-emerald-500', textClass: 'text-emerald-700 dark:text-emerald-300' };
    case 'failed':
      return { label: 'Failed', dotClass: 'bg-red-500', textClass: 'text-red-700 dark:text-red-300' };
    case 'skipped':
      return { label: 'Skipped', dotClass: 'bg-zinc-400', textClass: 'text-zinc-500 dark:text-zinc-400' };
    case 'cancelled':
      return { label: 'Cancelled', dotClass: 'bg-zinc-400', textClass: 'text-zinc-500 dark:text-zinc-400' };
    default:
      return null;
  }
}
