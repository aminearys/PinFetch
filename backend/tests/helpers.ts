import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp, type AppInstance, type CreateAppOptions } from '../app.js';
import type { ImageRecord, NormalizedImage, ScanRecord, SettingsUpdate } from '../models/types.js';

/** A real 1x1 transparent PNG. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

export async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), `pinfetch-${prefix}-`));
}

export interface TestServer {
  url: string;
  server: http.Server;
  close: () => Promise<void>;
}

export async function startHttpServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>,
): Promise<TestServer> {
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(error) }));
      } else {
        res.end();
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not get a port.');
  return {
    url: `http://127.0.0.1:${address.port}`,
    server,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

export interface ApiResponse<T> {
  status: number;
  body: T;
}

export async function api<T = any>(
  baseUrl: string,
  route: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
    body = typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
  }
  const response = await fetch(`${baseUrl}${route}`, { method: init.method ?? 'GET', headers, body });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Keep text responses as-is.
  }
  return { status: response.status, body: parsed as T };
}

export async function waitFor<T>(
  check: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  timeoutMs = 10_000,
  intervalMs = 20,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs} ms`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function makeNormalizedImage(overrides: Partial<NormalizedImage> & { pinId: string; imageUrl: string }): NormalizedImage {
  return {
    pinId: overrides.pinId,
    pinUrl: overrides.pinUrl ?? `https://www.pinterest.com/pin/${overrides.pinId}/`,
    imageUrl: overrides.imageUrl,
    thumbnailUrl: overrides.thumbnailUrl ?? null,
    width: overrides.width ?? 1080,
    height: overrides.height ?? 1350,
    format: overrides.format ?? 'png',
    mediaKind: overrides.mediaKind ?? (overrides.format === 'mp4' ? 'video' : 'image'),
    durationSeconds: overrides.durationSeconds ?? null,
    sourceBoard: overrides.sourceBoard ?? 'Test board',
    title: overrides.title ?? `Image ${overrides.pinId}`,
    description: overrides.description ?? '',
    isOriginal: overrides.isOriginal ?? true,
    quality: overrides.quality ?? 'original',
    provider: overrides.provider ?? 'browser',
    discoveredAt: overrides.discoveredAt ?? new Date().toISOString(),
  };
}

export interface TestApp {
  instance: AppInstance;
  baseUrl: string;
  dataDir: string;
  downloadDir: string;
  close: () => Promise<void>;
}

export async function listenApp(
  instance: AppInstance,
  dirs: { dataDir: string; downloadDir: string },
): Promise<TestApp> {
  const server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('App server did not get a port.');
  return {
    instance,
    baseUrl: `http://127.0.0.1:${address.port}`,
    dataDir: dirs.dataDir,
    downloadDir: dirs.downloadDir,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await instance.close();
    },
  };
}

export interface StaticAppOptions {
  images: NormalizedImage[];
  dataDir?: string;
  downloadDir?: string;
  settings?: SettingsUpdate;
  refreshImages?: (pinUrl: string) => NormalizedImage[] | Promise<NormalizedImage[]>;
  config?: Partial<CreateAppOptions>;
}

const seedImagesByApp = new WeakMap<TestApp, NormalizedImage[]>();

export async function startStaticApp(options: StaticAppOptions): Promise<TestApp> {
  const dataDir = options.dataDir ?? (await makeTempDir('data'));
  const downloadDir = options.downloadDir ?? (await makeTempDir('downloads'));
  const refresh = options.refreshImages
    ? async (pinUrl: string) => options.refreshImages!(pinUrl)
    : undefined;
  const instance = createApp({
    dataDir,
    defaultDownloadDir: downloadDir,
    webDir: path.join(dataDir, 'no-web-build'),
    downloadRetryBaseDelayMs: 5,
    downloadTimeoutMs: 5000,
    allowPrivateImageHosts: true,
    refreshPinImages: refresh,
    ...options.config,
  });
  const testApp = await listenApp(instance, { dataDir, downloadDir });
  seedImagesByApp.set(testApp, options.images);
  if (options.settings) {
    const response = await api(testApp.baseUrl, '/api/settings', { method: 'PUT', body: options.settings });
    if (response.status !== 200) throw new Error(`Could not apply test settings: ${JSON.stringify(response.body)}`);
  }
  return testApp;
}

export async function seedStaticScan(
  testApp: TestApp,
  url = 'https://www.pinterest.com/tester/kitchen-ideas/',
): Promise<{ scan: ScanRecord; images: ImageRecord[] }> {
  const imagesToImport = seedImagesByApp.get(testApp) ?? [];
  const items = imagesToImport.map((image) => ({
    pinId: image.pinId,
    pinUrl: image.pinUrl,
    imageUrl: image.imageUrl,
    thumbnailUrl: image.thumbnailUrl,
    width: image.width,
    height: image.height,
    format: image.format,
    mediaKind: image.mediaKind,
    durationSeconds: image.durationSeconds,
    title: image.title,
    description: image.description,
    sourceBoard: image.sourceBoard,
    isOriginal: image.isOriginal,
  }));
  const imported = await api<{ scan: ScanRecord }>(testApp.baseUrl, '/api/imports', {
    method: 'POST',
    body: { sourceUrl: url, items, complete: true },
  });
  if (imported.status !== 201) throw new Error(`Scan import failed: ${JSON.stringify(imported.body)}`);
  const scan = imported.body.scan;
  const images = await api<{ images: ImageRecord[] }>(testApp.baseUrl, `/api/scans/${scan.id}/images?limit=1000`);
  return { scan, images: images.body.images };
}

export interface TestImageServerOptions {
  delays?: Record<string, number>;
  /** Status codes returned for successive requests to a path before falling through to a normal image. */
  failures?: Record<string, number[]>;
  /** Fixed bodies by path. Content type is inferred from the path extension; .html returns text/html. */
  bodies?: Record<string, Buffer | string>;
}

export interface TestImageServer extends TestServer {
  counts: Record<string, number>;
  getActive: () => number;
  getMaxActive: () => number;
}

export async function startTestImageServer(options: TestImageServerOptions = {}): Promise<TestImageServer> {
  const counts: Record<string, number> = {};
  const failures: Record<string, number[]> = {};
  for (const [key, value] of Object.entries(options.failures ?? {})) failures[key] = [...value];
  const delays = options.delays ?? {};
  let active = 0;
  let maxActive = 0;

  const base = await startHttpServer(async (req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    counts[pathname] = (counts[pathname] ?? 0) + 1;
    active += 1;
    maxActive = Math.max(maxActive, active);
    let closed = false;
    res.on('close', () => {
      if (!closed) {
        closed = true;
        active -= 1;
      }
    });

    const delay = delays[pathname] ?? 0;
    if (delay > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        req.on('close', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (req.destroyed || res.destroyed || req.aborted) return;

    const queue = failures[pathname];
    const failureStatus = queue && queue.length > 0 ? queue.shift() : undefined;
    if (failureStatus !== undefined) {
      res.writeHead(failureStatus, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `test failure ${failureStatus}` }));
      return;
    }

    const bodyValue = options.bodies?.[pathname];
    const body = bodyValue === undefined ? TINY_PNG : Buffer.isBuffer(bodyValue) ? bodyValue : Buffer.from(bodyValue);
    const isHtml = pathname.endsWith('.html') || pathname.endsWith('.txt');
    res.writeHead(200, {
      'Content-Type': isHtml ? 'text/html; charset=utf-8' : 'image/png',
      'Content-Length': String(body.length),
    });
    res.end(body);
  });

  return {
    ...base,
    counts,
    getActive: () => active,
    getMaxActive: () => maxActive,
  };
}
