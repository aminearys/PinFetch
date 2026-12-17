import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { loadConfig, type AppConfig } from './config.js';
import { Database } from './db/database.js';
import { createApiRouter } from './api/routes.js';
import { DownloadManager, type RefreshPinImages } from './services/downloader/download.manager.js';
import { createDimensionProbe } from './services/image_discovery/probe-dimensions.js';
import { ScanService } from './services/image_discovery/scan.service.js';
import { SettingsService } from './services/settings/settings.service.js';
import { DownloadRepository } from './services/storage/download.repository.js';
import { ScanRepository } from './services/storage/scan.repository.js';
import { AppError } from './utils/errors.js';

export interface CreateAppOptions extends Partial<AppConfig> {
  dbFileName?: string;
  refreshPinImages?: RefreshPinImages;
  onShutdownRequest?: () => void;
}

export interface AppServices {
  settings: SettingsService;
  scans: ScanService;
  downloads: DownloadManager;
  scanRepo: ScanRepository;
  downloadRepo: DownloadRepository;
}

export interface AppInstance {
  app: Express;
  config: AppConfig;
  db: Database;
  services: AppServices;
  close: () => Promise<void>;
}

export function createApp(options: CreateAppOptions = {}): AppInstance {
  const { dbFileName, refreshPinImages, onShutdownRequest, ...configOverrides } = options;
  const config = loadConfig(configOverrides);
  const db = new Database(config.dataDir, dbFileName ?? 'pinfetch.db');
  const settings = new SettingsService(db, config);
  const scanRepo = new ScanRepository(db);
  const downloadRepo = new DownloadRepository(db);

  // A previous process may have stopped while scans or downloads were active.
  scanRepo.markActiveInterrupted('PinFetch closed before this scan finished.');

  const scans = new ScanService({ repo: scanRepo, settings, probeDimensions: createDimensionProbe() });
  const downloads = new DownloadManager(downloadRepo, scanRepo, settings, config, refreshPinImages);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/api',
    createApiRouter({
      config,
      settings,
      scans,
      downloads,
      scanRepo,
      onShutdownRequest,
    }),
  );

  const indexFile = path.join(config.webDir, 'index.html');
  const hasWebBuild = fs.existsSync(indexFile);
  if (hasWebBuild) {
    app.use(express.static(config.webDir, { index: false, maxAge: '1h' }));
  }

  // SPA fallback for client-side routes such as /gallery or /settings.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    if (!hasWebBuild) {
      return res
        .status(503)
        .type('text/plain')
        .send('PinFetch frontend is not built yet. Run "npm run build" and restart the server.');
    }
    if (!req.accepts('html')) return next();
    return res.sendFile(indexFile);
  });

  app.use((req: Request, res: Response) => {
    res.status(404).type('text/plain').send('Not found');
  });

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof AppError) {
      return res.status(error.status).json({ error: { code: error.code, message: error.message } });
    }
    if (error instanceof SyntaxError && 'body' in error) {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
    }
    console.error('[pinfetch] Unhandled request error:', error);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected server error occurred. Check the server log.' },
    });
  });

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await downloads.shutdown();
    await scans.shutdown();
    db.close();
  };

  return { app, config, db, services: { settings, scans, downloads, scanRepo, downloadRepo }, close };
}
