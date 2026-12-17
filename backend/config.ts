import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  defaultDownloadDir: string;
  webDir: string;
  downloadRetryBaseDelayMs: number;
  downloadTimeoutMs: number;
  allowPrivateImageHosts: boolean;
  minimumFreeSpaceBytes: number;
}

function intFromEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = value === undefined ? NaN : Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function resolveWebDir(envValue: string | undefined): string {
  if (envValue && envValue.trim()) return path.resolve(envValue.trim());

  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '..', 'web'),
    path.resolve(here, '..', 'dist', 'web'),
    path.resolve(process.cwd(), 'dist', 'web'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) return candidate;
  }
  return candidates[0];
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const env = process.env;
  const cwd = process.cwd();
  const defaultDownloadDir = path.resolve(
    env.PINF_DOWNLOAD_DIR?.trim() || path.join(os.homedir(), 'Downloads', 'PinFetch'),
  );

  const rawPort = env.PORT === undefined || !env.PORT.trim() ? NaN : Number.parseInt(env.PORT, 10);
  const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 8787;

  const config: AppConfig = {
    host: env.HOST?.trim() || '127.0.0.1',
    port,
    dataDir: path.resolve(env.PINF_DATA_DIR?.trim() || path.join(cwd, 'data')),
    defaultDownloadDir,
    webDir: resolveWebDir(env.PINF_WEB_DIR),
    downloadRetryBaseDelayMs: intFromEnv(env.PINF_RETRY_BASE_DELAY_MS, 500, 0, 60_000),
    downloadTimeoutMs: intFromEnv(env.PINF_DOWNLOAD_TIMEOUT_MS, 120_000, 1_000, 3_600_000),
    allowPrivateImageHosts: env.PINF_ALLOW_PRIVATE_IMAGE_HOSTS === '1',
    minimumFreeSpaceBytes: intFromEnv(env.PINF_MIN_FREE_SPACE_BYTES, 100 * 1024 * 1024, 0, 1_000_000_000_000),
  };

  return { ...config, ...overrides };
}
