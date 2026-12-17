# PinFetch — Pinterest Bulk Image & Video Downloader

By Med.amine Ansar.

PinFetch is a local-first web app for collecting and downloading Pinterest images and videos in bulk. Type what you want to find. PinFetch opens a new Pinterest tab, the free browser extension scrolls the tab, collects the pins, and stops when there are no more results. You then pick images and videos in PinFetch and download them to a folder on your computer.

There is no API key, no payment, and no PinFetch quota. All work happens on your computer: the app runs on `127.0.0.1`, the database stays local, and the extension only reads the Pinterest page open in your own browser.

> Respect Pinterest's terms and copyright. Only download images and videos you have the right to use. PinFetch does not bypass logins, CAPTCHAs, rate limits, or other access controls.

---

## How it works

1. **Search box (Home page).** You type a search, for example `home decor`.
2. **New tab.** PinFetch opens `https://www.pinterest.com/search/pins/?q=<your search>&pinfetch=1` in a new tab.
3. **Extension collects.** The PinFetch Browser Collector extension sees the `pinfetch=1` flag. It scrolls the Pinterest page to the bottom, reads the pin cards, sends new pins to the local PinFetch server (`POST /api/imports`) as batches appear, and stops when no new pins appear after several more scrolls.
4. **Pick and download.** Collected pins appear in PinFetch (Home recent sessions, Gallery). You select images and videos and download them with the bulk download engine.

The extension **button is still available on any Pinterest page**: open a search, board, or profile page yourself and click **Collect pins**. The panel has an optional **Max pins** field (blank means collect all). The value is saved in the extension, and the server also enforces the "Maximum images per scan" setting.

The server never crawls `pinterest.com`. The extension only reads the page in your browser, like you see it.

---

## Features

### Search and collect
- One search box. No paste-a-URL step.
- Auto-scroll collection until Pinterest stops returning new pins ("no more results"), stopped by the panel button, or stopped when the extension stops finding new pins after repeated scrolls.
- Per-extension pin limit, plus the server-side maximum images per scan setting.
- Duplicate pin IDs and image URLs are skipped. Repeated searches add only new pins to the same collection.
- Runs only on the pages you open, and respects logins and CAPTCHAs: if Pinterest asks you to log in, collection stops with a clear message.

### Smart media detection
- Prefers original-quality image URLs (`/originals/`) found on the page; falls back to the largest visible image variant.
- Detects video pins (MP4) and keeps the video file URL and its poster thumbnail.
- Supports JPG, JPEG, PNG, WebP, and MP4 video. The file extension in the URL decides the format.
- Ignores avatars (`_RS` variants, board thumbnails), tracking/UI assets, GIFs, unsupported formats, and images smaller than 32 px.
- Applies your minimum width and height settings to new collections, and reports filtered images in the scan stats.

### Gallery
- Responsive masonry-style grid with lazy-loaded thumbnails and incremental rendering (60 cards at a time, plus a "Show more" fallback).
- Selection checkboxes: pick individual images and videos, select all matching the current filters, deselect all, and invert selection.
- Filters: media type (All, Images, Videos), minimum width, minimum height, and format.
- Sorting: discovery order, highest resolution, or lowest resolution.
- Quality badge (`Original` or `Largest`), resolution, format, download status, and a link to the source pin.
- Larger preview modal with metadata, Escape/backdrop close, "Download this image" (or video preview with playback), and selection toggle.

### Bulk download engine
- Download selected images and videos or all collected items with one click.
- Runs asynchronously with a configurable concurrency from 1 to 16.
- Streams progress to disk and reports per-item and overall progress.
- Automatic retries (up to 3 attempts with backoff) for temporary network errors, HTTP 5xx, 408, and timeouts.
- Verifies downloaded files against their format signature before marking them complete.
- Failure isolation: broken files do not crash or stop the rest of the batch.
- Skips duplicate items already saved by earlier jobs (when automatic duplicate detection is on).
- Safe filenames and collision handling (adds `-2`, `-3`, ... instead of overwriting).
- Pause, resume, and cancel at any time. Retry failed, cancelled, or interrupted jobs later.
- Optional ZIP archive of the downloaded files for a job.
- Persistent history that survives restarts. Jobs that were running when the app closed are marked interrupted and can be retried.

### Download manager
- Overall stats: downloaded size, download speed, estimated remaining time, and items needing attention.
- Job history list with progress bars and status badges.
- Detail view with per-job stats, overall progress, archive status, and item list.
- Item filters: Active, All, Failed, Skipped, Completed.
- Clear per-item errors and skip reasons.
- Open the download folder in File Explorer.
- Open the source pin or view a larger preview from the gallery.

### Settings
- Download folder with an "Open folder" check.
- Maximum concurrent downloads (1–16).
- Maximum images per collection (1–1,000,000; default 100,000).
- Organize downloads into folders per job.
- ZIP archive preference (manual toggle by default, or always on for new jobs).
- Minimum image width and height (32–10,000 px).
- Preferred format filter for the gallery; automatic duplicate detection; theme (Light, Dark, System).

Settings are stored in the local SQLite database. There are no saved API keys.

---

## Requirements

- Windows 10 or 11 (the app also runs on macOS/Linux with Node.js, though the helper scripts are for Windows).
- **Node.js 22.5 or newer** (Node.js 24 LTS recommended). PinFetch uses the built-in `node:sqlite` module, which is available from Node 22.5.
- npm (included with Node.js).
- A browser that loads unpacked extensions: Opera, Chrome, or Edge.
- The extension: the `browser-extension` folder in this project.

> Node prints `ExperimentalWarning: SQLite is an experimental feature` on startup. This is harmless and comes from Node's built-in SQLite module.

---

## Quick start on Windows

1. Install Node.js 24 LTS from <https://nodejs.org/en/download> if it is not already installed.
2. Double-click **`setup-PinFetch.bat`**. It checks Node.js, runs `npm ci`, builds the frontend and backend, and copies `.env.example` to `.env` if needed.
3. Double-click **`launch-PinFetch.bat`**. It starts PinFetch and opens <http://127.0.0.1:8787> in your default browser. Keep the console window open while you use the app; press `Ctrl+C` (or close the window) to stop it.
4. Install the extension once (next section).
5. On the PinFetch **Home** page, type a search and press **Search & collect**. A Pinterest tab opens and the extension collects the pins. Pins appear in PinFetch as batches arrive.

The PowerShell scripts are run by the `.bat` files with a temporary execution-policy bypass, so you do not need to change system PowerShell settings.

`launch-PinFetch.ps1 -NoBrowser` starts the server without opening a browser.

### Easy package for other Windows users (no Node.js install)

On a Windows PC with Node.js and npm, run:

```bash
npm run package:windows
```

This builds PinFetch and creates `release\PinFetch-1.0.0-win-x64.zip` and the matching `release\PinFetch` folder. The package includes a Node.js runtime, the built app, production dependencies, and the `browser-extension` folder. To use it:

1. Unzip the package and keep the `PinFetch` folder.
2. Double-click **`Start PinFetch.bat`**. PinFetch starts and opens in the default browser. No Node.js install is needed.
3. Load the `browser-extension` folder once with **Load unpacked** (see the next section).
4. Read `START HERE.txt` inside the package for the short guide.

### Manual start (any OS)

```bash
npm install
npm run build
npm start
```

Then open <http://127.0.0.1:8787>.

### Development mode

```bash
npm run dev
```

- Backend: <http://127.0.0.1:8787> (Express API + built static files when available)
- Frontend dev server: <http://127.0.0.1:5173> with `/api` proxied to port 8787

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run dev:server` | Runs the backend with `tsx watch` on port 8787 |
| `npm run dev:web` | Runs the Vite dev server on port 5173 |
| `npm run typecheck` | Type-checks backend and frontend TypeScript |
| `npm run build` | Builds the frontend to `dist/web` and the server to `dist/backend/server.js` |
| `npm test` | Runs the automated test suite (local mocks only) |
| `npm run test:watch` | Runs tests in watch mode |

---

## Using PinFetch

1. **Search on Home.** Type what you want to find (up to 200 characters) and press **Search & collect**. A new Pinterest tab opens with that search.
2. **Watch it collect.** The extension scrolls the Pinterest tab and sends pins to PinFetch in batches. On the Pinterest tab, the panel shows the count and a link to the collection. On PinFetch, recent sessions appear on Home. Keep the Pinterest tab open while it collects.
3. **Choose images and videos in the gallery.** Use checkboxes, Select all, Invert selection, Deselect all, filters, and sort. Open the preview modal for a larger view.
4. **Download.** Press **Download selected** or **Download all**. Tick **ZIP archive** first if you also want a `.zip` of the completed files. PinFetch takes you to the Downloads page.
5. **Manage downloads.** Pause, resume, cancel, retry failed/cancelled jobs, inspect per-item errors, and open the destination folder. You can return to any job from the job history.

Stop collecting any time with the **Stop collecting** button in the extension panel. Search again any time to collect more pins for the same search; duplicates are skipped.

---

## Configuration

Copy `.env.example` to `.env` and edit it, or set environment variables. Settings changed in the UI are saved to SQLite.

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Local bind address. Keep `127.0.0.1` so only this computer can connect. |
| `PORT` | `8787` | Local server port. Invalid values fall back to `8787`. |
| `PINF_DATA_DIR` | `./data` | Folder for `pinfetch.db` (SQLite database). |
| `PINF_DOWNLOAD_DIR` | `%USERPROFILE%\Downloads\PinFetch` | Default download folder before the user changes it in Settings. |
| `PINF_WEB_DIR` | auto-detected | Folder with the built frontend (`dist/web`). |
| `PINF_RETRY_BASE_DELAY_MS` | `500` | Base delay for exponential backoff between retries in the download engine. |
| `PINF_DOWNLOAD_TIMEOUT_MS` | `120000` | Per-attempt download timeout in milliseconds. |
| `PINF_ALLOW_PRIVATE_IMAGE_HOSTS` | `0` | Set to `1` only for local testing to allow the media proxy to fetch private/localhost image or video URLs. Keep off in normal use. |

`PINF_DATA_DIR`, `PINF_DOWNLOAD_DIR`, and `PINF_ALLOW_PRIVATE_IMAGE_HOSTS` are useful for running a throwaway test instance without touching your real data.

---

## Free browser extension (no API key)

You do not need a paid API key. The `browser-extension` folder holds a small Chrome/Edge/Opera extension. It reads pins from Pinterest pages open in your own browser, scrolls a search tab automatically, and sends pins to PinFetch on this computer. The PinFetch server does not crawl pinterest.com.

### Install

1. Start PinFetch and keep it running.
2. Open `opera://extensions` (Opera), `chrome://extensions` (Chrome), or `edge://extensions` (Edge).
3. Turn on **Developer mode**.
4. Click **Load unpacked extension** (Chrome/Edge: **Load unpacked**) and select the `browser-extension` folder inside the PinFetch folder.
5. If the extension was already installed, click its **reload** icon after an update, then reload the Pinterest tab.

### Use, two ways

- **From PinFetch:** type a search on Home and press **Search & collect**. The new Pinterest tab auto-starts collection.
- **From any Pinterest page:** open a search, board, or profile page, then click the red **Collect pins** button at the bottom right. Set **Max pins** in the panel first if you want a limit (blank = all). The button becomes **Stop collecting** while it runs.

Pinterest sometimes loads roughly 36 pins at a time. The collector keeps scrolling until no new pins appear, so one search collects far more than the first screen.

Use it only for content you can access and have the right to download, and respect Pinterest's terms.

---

## Download behavior in detail

- **Job creation:** a job stores a snapshot of the selected image records. Later changes to the collection do not change an existing job.
- **Folders:** with "Organize downloads into folders" enabled (default), files go into `<download folder>/<sanitized scan title>/`. Jobs with the same title reuse that folder, and filename collision handling prevents overwrites. With the option off, files go directly into the download folder. ZIP files are written next to the folder as `<folder name>-<short job ID>.zip` (for example `Cozy Home Decor-191363.zip`).
- **Filenames:** `<position>_<pinId>_<slug>.<ext>` (for example `0001_123456789012345678_Warm-minimalist-living-room.png`). Names are sanitized for Windows. Existing files are never overwritten; `-2`, `-3`, ... is appended instead.
- **Quality:** PinFetch downloads the full-size `imageUrl` found on the page, not the thumbnail. If the page gave no original URL, the item is marked "Largest" instead of "Original".
- **Automatic retries:** temporary errors are tried up to 3 times total with exponential backoff (base delay from `PINF_RETRY_BASE_DELAY_MS`). `Retry-After` headers are respected for image requests.
- **Expired URLs:** if an image URL stops working (Pinterest CDN links can expire), run the search again with the extension to collect fresh URLs. The download fails with a clear message when a URL is expired.
- **Duplicates:** repeated pins or image URLs inside a collection are skipped. With automatic duplicate detection on, a download job skips items whose image URL was already downloaded by an earlier job, and says "Already downloaded in an earlier job". Within a job, repeated image URLs are also skipped.
- **Pause / resume / cancel:** pause stops new items from starting and marks the job paused; resume continues the remaining items; cancel aborts active streams and marks queued items cancelled. Cancelled jobs can be retried.
- **Archive:** when ZIP is requested, PinFetch creates the ZIP after downloads finish from the images that completed normally. Skipped and failed images are not included. If no image completed, the ZIP is skipped and a note is stored on the job. Archive errors are shown in the job without removing the downloaded files, and Retry can rebuild the archive.
- **Restart recovery:** on startup, jobs left queued/running/paused from a previous process are marked **Interrupted**. Their completed files are kept; Retry resumes the remaining items.

---

## Data and storage

- **Database:** SQLite file at `./data/pinfetch.db` by default (or `PINF_DATA_DIR`). Tables: `scans`, `scan_images`, `download_jobs`, `download_items`, `settings`. WAL mode and foreign keys are enabled. The database stores scans, image records, settings, and download history. There are no API keys to store.
- **Downloaded files:** `%USERPROFILE%\Downloads\PinFetch` on Windows by default, or the folder set in Settings. Files are written directly to disk, not kept in memory.
- **Backup:** stop PinFetch, then copy the data folder and your download folder.
- **Reset:** stop PinFetch, delete the database files (`pinfetch.db`, `pinfetch.db-wal`, `pinfetch.db-shm` if present) in the data folder. This clears scans, settings, and download history. It does not delete already downloaded image files.

Only one PinFetch server should use a given database at a time.

---

## Architecture

```text
frontend/                      React 19 + TypeScript + Tailwind CSS + Vite
  src/
    components/                Layout, badges, stat cards, gallery, preview modal, search box, etc.
    pages/                     Home, Scan, Gallery, Downloads, Settings
    context/                   App settings context and theme application
    hooks/                     Polling helper
    lib/                       API client, formatting helpers
    types.ts                   Public DTO types shared with the UI

backend/                       Node.js + TypeScript + Express 5
  api/routes.ts                REST API, media proxy, and video proxy
  app.ts / server.ts           App factory, wiring, startup, graceful shutdown
  config.ts                    Environment configuration
  db/database.ts               SQLite connection and schema
  models/types.ts              Domain types
  services/
    image_discovery/           Browser-import service (normalize, dedupe, filters)
    downloader/                Concurrent download engine, retries, pause/resume/cancel, ZIP
    storage/                   Scan and download repositories
    settings/                  Settings persistence and validation
  utils/                       URL validation, sanitizing, errors, zip, image signature, open-folder
  tests/                       Automated tests with local mock servers

browser-extension/             Chrome/Edge/Opera Manifest V3 extension
docs/TROUBLESHOOTING.md        Common problems and fixes
frontend/                      Vite root, Tailwind/PostCSS config
dist/                          Build output: dist/web (UI) and dist/backend/server.js
data/                          Local SQLite database (created at runtime, ignored by git)
.env.example                   Configuration example
setup-PinFetch.bat / .ps1      Windows setup script
launch-PinFetch.bat / .ps1     Windows launch script
scripts/package-windows.ps1    Builds the portable Windows package
packaging/                     Files used inside the portable package
```

Collection and downloading stay separate: the extension produces normalized image records, the server stores and dedupes them, and the download engine only consumes those records.

### REST API summary

All endpoints are under `/api` and bind to `127.0.0.1` by default.

- `GET /health`, `GET /settings`, `PUT /settings`
- `POST /imports` (extension batches), `GET /scans`, `GET /scans/:id`, `POST /scans/:id/stop`, `GET /scans/:id/images`
- `POST /downloads`, `GET /downloads`, `GET /downloads/:id`, `GET /downloads/:id/items`, `POST /downloads/:id/pause`, `/resume`, `/cancel`, `/retry`
- `POST /system/open-folder`
- `GET /image-proxy?url=...` — server-side preview fetcher with an HTTP(S) allowlist and private-address blocking (localhost/private addresses require `PINF_ALLOW_PRIVATE_IMAGE_HOSTS=1`, intended for local tests only)
- `GET /video-proxy?url=...` — server-side video preview fetcher; converts HLS or other input to MP4 with `ffmpeg` and caches it under `data/video-cache`

---

## Testing

```bash
npm test
```

The suite runs with Vitest against local mock servers and temporary folders. It does **not** call Pinterest or any external network service.

Covered areas:

| File | Focus |
| --- | --- |
| `backend/tests/url-validation.test.ts` | Pinterest URL validation and classification (pin, board, profile, search; rejection cases) |
| `backend/tests/image-normalization.test.ts` | Original vs largest selection, avatars/UI assets, tiny images, formats, item normalization |
| `backend/tests/browser-import.test.ts` | Browser batches append only new pins, dedupe, filters, bad input |
| `backend/tests/downloader.integration.test.ts` | Concurrency limit and progress, automatic retries, broken/missing files, manual retry, expired-URL refresh hook, pause/resume, cancel, ZIP creation, duplicate skipping and filename collisions |
| `backend/tests/persistence-and-custom.test.ts` | Settings validation; persistence across restarts and interrupted job recovery |

Type-check and production build:

```bash
npm run typecheck
npm run build
```

The extension was checked with `node --check`. It was not clicked through in a live browser during development; if the pin counts look wrong on a page, use the panel message and adjust the selectors in `browser-extension/content.js`.

---

## Packaging

`npm run package:windows` creates a portable Windows x64 ZIP in `release/`. The package contains:

- `Start PinFetch.bat` and `launch-PinFetch.ps1`: start PinFetch and open the browser.
- `START HERE.txt`: short setup guide for non-technical users.
- `runtime/node.exe`: bundled Node.js 24 runtime; users do not install Node.js.
- `dist/backend/server.js` and `dist/web`: built server and frontend.
- `node_modules`: production dependencies only.
- `browser-extension`: the extension folder to load once with **Load unpacked**.

Data and downloads stay outside the program files: the database is in `data` inside the `PinFetch` folder, and downloads go to the user's Downloads folder by default. A single-file `.exe` installer is not included. `release/` is ignored by git.

---

## Limitations and responsible use

- Collection depends on what Pinterest shows in your browser tab. PinFetch cannot return images the page does not load, and it will not bypass a Pinterest login, CAPTCHA, or rate limit.
- PinFetch is not affiliated with Pinterest.
- Pinterest page markup can change. If pins stop being found, the extension panel reports what it found; adjust the selectors in `browser-extension/content.js`.
- Images and videos belong to their respective owners. Check copyright and license terms before reusing downloaded files.
- Scans and downloads are intended for personal, local use on your own computer. Keep the server bound to `127.0.0.1`; the API has no remote authentication.
- Very large jobs are stored in SQLite and rendered in pages (gallery 60 cards at a time; download items up to 500 per view). The engine streams files to disk rather than holding them in memory.

For fixes to common problems, see [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md).
