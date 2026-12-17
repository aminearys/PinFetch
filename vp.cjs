const fs=require('fs');
const p='backend/api/routes.ts';
let s=fs.readFileSync(p,'utf8');

// Add imports after existing imports
s=s.replace(
"import { openFolderInFileManager } from '../utils/open-folder.js';",
"import { openFolderInFileManager } from '../utils/open-folder.js';\nimport crypto from 'node:crypto';\nimport { spawn } from 'node:child_process';");

// Insert handleVideoProxy before createApiRouter export
const func = `
async function handleVideoProxy(req: Request, res: ExpressResponse, ctx: ApiContext): Promise<void> {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) throw new ValidationError('The url query parameter is required.');

  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { throw new ValidationError('The video URL is not valid.'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Only http(s) video URLs can be proxied.');
  }
  if (parsed.username || parsed.password) {
    throw new ValidationError('Video URLs with embedded credentials are not supported.');
  }
  if (!ctx.config.allowPrivateImageHosts && isPrivateHostname(parsed.hostname)) {
    throw new ValidationError('The video proxy refuses local and private network addresses.');
  }
  const known = ctx.scanRepo.hasImageUrl(rawUrl) || (parsed.href !== rawUrl && ctx.scanRepo.hasImageUrl(parsed.href));
  if (!isPinimgHost(parsed.hostname) && !known) {
    throw new ValidationError('That video host is not allowed by the PinFetch video proxy.', 'IMAGE_HOST_NOT_ALLOWED');
  }

  const cacheDir = path.join(process.cwd(), 'data', 'video-cache');
  await fsp.mkdir(cacheDir, { recursive: true });
  const hash = crypto.createHash('sha1').update(rawUrl).digest('hex');
  const cached = path.join(cacheDir, hash + '.mp4');

  if (!fs.existsSync(cached)) {
    // Convert HLS (or any input) to MP4 with ffmpeg.
    await new Promise<void>((resolve, reject) => {
      const proc = spawn('ffmpeg', ['-y', '-i', parsed.href, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', cached], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      proc.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); if (stderr.length > 4000) stderr = stderr.slice(-4000); });
      const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 120000);
      proc.on('error', (err) => { clearTimeout(timer); reject(new ValidationError('Could not start ffmpeg to convert this video.')); });
      proc.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && fs.existsSync(cached)) resolve();
        else { try { fs.rmSync(cached, { force: true }); } catch {} reject(new ValidationError('Could not convert this video to MP4.')); }
      });
    });
  }

  const stat = await fsp.stat(cached);
  const range = req.get('range');
  let start = 0;
  let end = stat.size - 1;
  if (range) {
    const m = range.match(/bytes=(\\d+)-(\\d*)/);
    if (m) {
      start = Number(m[1]);
      if (m[2]) end = Number(m[2]);
    }
  }
  if (start > end || start >= stat.size) {
    res.status(416).setHeader('Content-Range', 'bytes */' + stat.size).end();
    return;
  }
  res.status(range ? 206 : 200);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Content-Length', String(end - start + 1));
  if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + stat.size);
  const stream = fs.createReadStream(cached, { start, end });
  stream.pipe(res);
  stream.on('error', () => { if (!res.writableEnded) res.end(); });
}

`;

s=s.replace("export function createApiRouter(ctx: ApiContext): Router {", func + "\nexport function createApiRouter(ctx: ApiContext): Router {");

// Add route before image-proxy route
s=s.replace(
"  router.get('/image-proxy', async (req: Request, res: ExpressResponse, next: NextFunction) => {",
"  router.get('/video-proxy', async (req: Request, res: ExpressResponse, next: NextFunction) => {\n    try {\n      await handleVideoProxy(req, res, ctx);\n    } catch (error) {\n      next(error);\n    }\n  });\n\n  router.get('/image-proxy', async (req: Request, res: ExpressResponse, next: NextFunction) => {");

fs.writeFileSync(p,s);
console.log('done');
JS