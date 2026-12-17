# PinFetch Troubleshooting

PinFetch runs locally at `http://127.0.0.1:8787` and stores its database in `./data/pinfetch.db` by default. There is no API key and no provider. The browser extension reads Pinterest pages from your browser and sends pins to PinFetch.

## Quick checks

```bash
node --version          # must be 22.5 or newer; Node 24 LTS recommended
npm --version
curl http://127.0.0.1:8787/api/health
```

A healthy server returns:

```json
{"ok":true,"name":"PinFetch","version":"1.0.0"}
```

If `curl` is not available, open <http://127.0.0.1:8787/api/health> in a browser.

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `launch-windows.bat` closes immediately | App is not built, or Node.js is missing/too old | Run `setup-windows.bat`, then launch again. |
| Browser shows "can't reach this page" | Server stopped or using another port | Keep the launch window open. Check `PORT` in `.env`. |
| `Port 8787 is already in use` | Another PinFetch or app is using the port | Close the other process, or set `PORT=8788` in `.env` and run `launch-windows.bat` again. |
| No Pinterest tab opens after search | Browser blocked the pop-up | Allow pop-ups for `127.0.0.1`, then search again. Or open Pinterest yourself and click **Collect pins**. |
| Pinterest tab opens but nothing collects | Extension is not installed or not reloaded | Install it (below), click its reload icon in `opera://extensions`, then reload the Pinterest tab. |
| Panel says "Could not send pins to PinFetch" | Server is stopped | Start PinFetch with `launch-windows.bat`, then reload the Pinterest tab. |
| Panel says "Log in required" | Pinterest asked for login or verification | Log in in that tab, then run the search again. PinFetch does not bypass logins or CAPTCHAs. |
| `Cannot find module ...` | Dependencies missing or old build | Run `npm ci` then `npm run build` (or `setup-windows.bat`). |
| `ExperimentalWarning: SQLite is an experimental feature` | Node's built-in SQLite module warning | Harmless. Ignore it. |

---

## Extension problems

### Install the extension (Opera)

1. Open `opera://extensions`. For Chrome use `chrome://extensions`; for Edge use `edge://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked extension** (Chrome/Edge: **Load unpacked**).
4. Select the `browser-extension` folder inside the PinFetch folder.
5. After any extension update, click the **reload** icon on the extension, then reload the Pinterest tab.

### No red button on the Pinterest page

- The extension is not loaded, or the page was opened before it was installed. Reload the Pinterest tab.
- You are on a non-Pinterest tab. The extension only runs on Pinterest domains.
- Check `opera://extensions` (or the Chrome/Edge equivalent). The extension should be listed and enabled.

### Search opens a tab but collection does not start

- Make sure the extension is installed and reloaded (above).
- Pinterest may show a login page first. Log in, then search again from PinFetch or click **Collect pins**.
- If the tab is blank or slow, wait a few seconds, reload the tab, and click **Collect pins**.

### It stops early

The collector scrolls until no new pins appear after several more scrolls, then stops and saves what it found. This is the normal "no more results" end.

- **Max pins reached:** the panel limit (or the server setting) stopped it. Raise the limit and search again; new pins are added to the same collection.
- **You pressed Stop:** use the search again any time to collect more.
- **Login/CAPTCHA:** Pinterest interrupted the scroll. Log in and search again.

If it stops early and you do not know why, read the debug log (next section). The log tells you if the cause was slow loading, no new pins, or a page error.

### Debug log in the extension panel

The panel on the Pinterest tab has a small debug log under the status text. It adds one line for each scroll round. The log resets at the start of each run. It shows the last 8 lines. You can scroll inside the log box.

Each line looks like this:

```text
Round 12: EMPTY — wait 6.3s, page pins 240, new 0, quiet 2/4; quiet at bottom=no growth
```

- `Round 12` is the scroll round number.
- `wait 6.3s` is how long the collector waited after the scroll.
- `page pins 240` is the total number of pin cards on the page.
- `new 0` is the number of new pins in this round.
- `quiet 2/4` is the count of quiet rounds at the bottom in a row. It resets to 0 when a round grows, loads slowly, or was not at the bottom. The collector stops after 4 quiet rounds at the bottom in a row.
- The text after the last semicolon lists the reasons for the result.

#### Verdicts and reasons

| Text in the log | Meaning | What it tells you |
| --- | --- | --- |
| `GROWING` with `+N new pins` | The round found new pins. | Loading works. The empty count resets to 0. |
| `GROWING` with `page grew` | The page height grew after the scroll. More content loaded below. | Loading works, even if `new 0`. |
| `GROWING` with `page pins grew` | More pin cards appeared on the page, but none were new yet. | Loading works. The next round collects them. |
| `EMPTY (slow load)` with `slow load hit max wait` | The round waited the full 45 seconds. The page did not settle in time. | Slow loading. This can happen in a hidden tab, on a slow connection, or when Pinterest is slow. |
| `EMPTY` with `quiet at bottom=no growth` | The page settled at the bottom and nothing grew. | The page likely has no more results. This is a true end, not a slow load. |
| `EMPTY` with `not at bottom, keep scrolling` | The last scroll was not at the bottom of the page. | The loader was asleep, not finished. The next scroll wakes it. This round never counts toward the end. |
| `STALLED in background tab` | A round in a hidden tab found nothing new. Opera pauses loading in hidden tabs. The extension opens the Pinterest tab itself so loading can continue. | The tab opens on its own. This is on purpose. Switch back to PinFetch if you want. |
| `tab hidden` | The Pinterest tab was hidden during this round. | Opera paused loading in that tab. Open the Pinterest tab until the search ends, or let the extension open it. |
| `tab switch failed` | The extension tried to open the Pinterest tab, but Opera did not allow it. | Open the Pinterest tab yourself and keep it visible. If this repeats, reload the extension at `opera://extensions` and check its version. |
| `EMPTY` with `error banner` and `blocked` | Pinterest showed error text such as “try again”, “something went wrong”, or “couldn’t load”. | A page error blocked loading. Look for the error text on the Pinterest tab. |
| `loading trace stayed` | A loading sign stayed on screen, such as a spinner or a skeleton list. | Pinterest was still loading at the end of the round. |
| `blocked` alone | An error banner or a loading sign blocked the round. | The round did not settle cleanly. Read the other reasons on the same line. |

Notes:

- A line can show more than one reason. Read all of them.
- An `EMPTY (slow load)` line can also show `error banner`, `loading trace stayed`, or `blocked`. The max wait is the main cause in that case.
- A `GROWING` line can also show `slow load hit max wait`. Slow loading still found new pins, so the run continues.
- Four `quiet at bottom` lines in a row stop the run. `not at bottom` lines never count. Check the reasons before you report the problem.

#### What to send when fetching stops early

Send these items so the cause is clear:

1. The last lines of the debug log. Send at least the last 6 lines. Send the full visible log if you can.
2. The search words.
3. The count in the status text above the log, such as “Collected 240 pins”.
4. Whether the Pinterest tab stayed in the background or you opened it.
5. Whether you saw error text, a spinner, or a login request on the Pinterest page.
6. A screenshot of the panel with the log, if you can take one. Do not send private links you do not want to share.

Examples:

- Four lines with `quiet at bottom=no growth` and a stable `page pins` count: the page ended. Pinterest sent no more pins.
- Lines with `not at bottom, keep scrolling`: the scroll did not reach the bottom. The collector keeps scrolling now. Send the lines if it still stops.
- Lines with `EMPTY (slow load)` and `slow load hit max wait`: loading was too slow. Send the lines with the search words and the wait times.
- Lines with `error banner`: Pinterest showed an error. Send the lines and say what error text you saw.

### It found 0 pins

- The search may have no results, or Pinterest may still be loading. Wait, then try again.
- Browser blockers or a broken page can prevent pin cards from loading. Reload the tab.
- The panel message shows how many pin links and images it could see. If both are 0, the page did not load pins yet.

---

## Collection problems

### Pins do not appear in PinFetch

- Keep the Pinterest tab open. Pins are sent as batches while it scrolls.
- Check the panel count. If the count rises but PinFetch stays empty, the server may be stopped. Restart PinFetch and search again.
- Open the collection from the panel link ("Open in PinFetch") to confirm the scan id.

### Fewer images than pins

- **Filtered out:** pins rejected as unsupported, avatars/UI assets, or too small to read (under 32 px). The minimum width and height in Settings now only hide pins in the gallery; they never remove pins from a session. Supported formats are JPG, JPEG, PNG, WebP, and MP4 video; GIFs are ignored.
- **Duplicates skipped:** repeated pin IDs or image URLs are stored once.
- **Server limit reached:** Settings → Maximum images per collection. Raise it and search again.
- **Extension limit reached:** the **Max pins** field in the panel. Raise it (or leave blank) and search again.

### Same search again

Searching the same words again adds only new pins to the same collection. Old pins stay in the gallery.

---

## Gallery problems

### Images do not match my filters

The gallery starts with the default filters from Settings (minimum width, minimum height, preferred format). Use the gallery's own filter fields and **Clear filters** to show everything in that collection.

### I only see some of the images

The gallery renders 60 cards at a time. Scroll near the bottom, or press **Show more images**, to load the next batch. Thumbnails are lazy-loaded; cards show a placeholder until the thumbnail loads. If a card says "Preview unavailable", the thumbnail URL may have expired; you can still try to download the image.

### Preview images are broken

Gallery previews go through PinFetch's `/api/image-proxy`. The proxy blocks private/local addresses by default and only allows HTTP(S) image URLs. If your browser can load the image but the server cannot (proxy, firewall, authentication), previews may fail. For local mock testing only, set `PINF_ALLOW_PRIVATE_IMAGE_HOSTS=1`; never enable it for normal use.

### Download selected is disabled

Select at least one image (checkbox on a card or in the preview modal), or use **Download all**. **Select all** selects images that match the current gallery filters only.

---

## Download problems

### Some images failed

Open **Downloads** and select the job. Switch to the **Failed** tab to see each error.

- **HTTP 404 / 410 / expired:** the image URL expired. Search again with the extension to collect fresh URLs, then download again.
- **Temporary server error / network error:** PinFetch already retried up to 3 times with backoff. Check your connection and press **Retry failed**.
- **Invalid image data:** the server returned non-image data or an HTML error page. The URL may point to a blocked/expired resource.
- **Rate limited (HTTP 429):** PinFetch respects the retry delay and retries; if it still fails, wait and retry.

Failed items never stop the rest of the job. **Retry failed** resets only failed/cancelled/queued items and keeps completed and skipped files.

### Many items show "Skipped — Already downloaded in an earlier job"

Automatic duplicate detection is on and the image URL was already saved by an earlier job. This is expected. To download duplicates again, turn off **Automatic duplicate detection** in Settings before creating the job, or download a different selection.

### Job was interrupted after closing PinFetch

Jobs that were running, queued, or paused when the server stopped are marked **Interrupted** on the next start. Completed files are kept. Select the job and press **Retry** (or **Retry failed**) to download the remaining items. The job also tries to rebuild its ZIP if one was requested and images completed.

### Pause or Cancel is missing or disabled

- Pause is only available while a job is running its download phase. While the job is creating a ZIP archive, controls are hidden and the badge shows **Creating ZIP**. Wait for archiving to finish.
- Cancel is available while the job is queued, running downloads, or paused. Queued entries become **cancelled** and can be retried.
- If a paused job's server was restarted, the job becomes **Interrupted**; retry it instead of resuming.

### ZIP archive was not created

- **"ZIP export skipped because no completed files were found"** — the job had no completed images. The ZIP only packages completed downloads.
- **"ZIP export failed: ..."** — usually a disk permission, free space, or file lock problem. The downloaded images are still in the job folder. Fix the issue, then press **Retry**.
- ZIP files are written as `<folder name>-<short job ID>.zip`.
- If you forgot to tick **ZIP archive**, start a new job with the toggle on, or set ZIP preference to always on in Settings.

### Download folder cannot be opened

**Open folder** asks Windows Explorer to open the folder. If nothing happens, the folder may not exist yet, your session may not allow launching Explorer, or the path is invalid. Open the path manually, or change the download folder in Settings and save.

### Files have `-2`, `-3` in their names

PinFetch never overwrites existing files. If the target filename already exists, a numeric suffix is added before the extension. To get a clean folder, change the download folder in Settings or remove/move old files yourself.

### Downloads are slow

- Adjust **Maximum concurrent downloads** in Settings (1–16; default 5). Higher concurrency can be faster but uses more bandwidth and may hit image-host rate limits.
- The UI polls status every ~0.7 seconds and renders items in pages, so large jobs do not put the whole job in the browser at once.
- Large ZIP creation can take a moment; the job badge shows **Creating ZIP**.

### Files are saved in an unexpected place

Check **Settings → Download folder**. The job detail panel shows the exact **Saved to** path and zip path. With **Organize downloads into folders** on, files go inside a subfolder named after the collection title; with it off, they go directly in the download folder. The folder path is fixed when the job is created; changing Settings later affects new jobs only.

---

## Setup and server problems

### Node.js is missing or too old

PinFetch needs **Node.js 22.5 or newer** because it uses the built-in `node:sqlite` module. Node.js 24 LTS is recommended.

1. Install Node.js from <https://nodejs.org/en/download>.
2. Close and reopen the setup window so `PATH` refreshes.
3. Run `setup-windows.bat` again.

### PowerShell blocks scripts

Use the `.bat` launchers (`setup-windows.bat`, `launch-windows.bat`). They start PowerShell with `-NoProfile -ExecutionPolicy Bypass` for that one run only. To run the `.ps1` files directly:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\setup-windows.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\launch-windows.ps1
```

### `npm ci` or `npm install` fails

- Check your internet connection and proxy settings.
- Make sure you are in the project folder (the one containing `package.json`).
- If a previous install was interrupted, delete `node_modules` and run `npm ci` again.
- On Windows, avoid running the setup from a network drive or a folder synced by OneDrive if file locks cause errors. Move the folder to a local disk such as `C:\PinFetch` and rerun `setup-windows.bat`.

### `npm run build` fails

Run the commands separately to see the first real error:

```bash
npm run typecheck
npm run build
```

Use the project's scripts rather than calling `tsup` manually. The included `tsup.config.ts` keeps `node:` prefixes so `node:sqlite` works in `dist/backend/server.js`.

### Windows SmartScreen or antivirus warning

The `.bat` files contain only text commands that run PowerShell and npm; they are not signed. If Windows shows a warning, choose **More info → Run anyway** only if you trust the project source. You can also run the steps manually:

```powershell
npm ci
npm run build
npm start
```

### Standalone `.exe`

A single-file executable is not included. PinFetch uses the installed Node.js runtime. Use `setup-windows.bat` and `launch-windows.bat`, or run `npm start`.

### Port already in use

The default port is `8787`. If another program uses it, the server prints:

```text
Port 8787 is already in use. Close the other PinFetch process or set PORT in .env.
```

Options:

1. Close the other PinFetch window or process.
2. Change the port in `.env`:

```dotenv
PORT=8788
```

Then run `launch-windows.bat` again. The launch script reads `PORT` from `.env` and opens the correct URL. If you start the server manually with `npm start`, open `http://127.0.0.1:8788` yourself.

To find what is using the port on Windows:

```powershell
netstat -ano | findstr :8787
tasklist /FI "PID eq <PID>"
```

Stop only the process you recognize. A normal production run uses one Node process.

### The server starts on another unexpected port

PinFetch reads the `PORT` environment variable. Invalid values such as `0` fall back to `8787`. If a valid `PORT` is set globally on your computer (for example `PORT=3000`), it can override the value in `.env`. Check it with:

```powershell
echo $env:PORT
```

Run `launch-windows.bat` (it synchronizes the server port with `.env` / the environment), or start with an explicit port:

```powershell
$env:PORT = "8787"; npm start
```

### `HOST` changed and the browser cannot connect

Keep `HOST=127.0.0.1` in `.env`. PinFetch has no remote authentication and is meant for local use only. If you changed the host, restore `127.0.0.1` and restart.

### Server stops when the console closes

That is expected. `launch-windows.bat` keeps the server in its console window. Closing the window or pressing `Ctrl+C` stops PinFetch. To start it again, run `launch-windows.bat`. Downloads interrupted by closing the app are marked **Interrupted** and can be retried where supported.

---

## Storage and reset

### Where is my data?

- Database: `data/pinfetch.db` in the project folder, unless `PINF_DATA_DIR` is set. SQLite may also create `pinfetch.db-wal` and `pinfetch.db-shm` next to it.
- Downloads: `C:\Users\<you>\Downloads\PinFetch` by default, or the folder in Settings / `PINF_DOWNLOAD_DIR`.
- Settings set in the UI are stored in the database. There are no API keys.

Back up the database while PinFetch is stopped by copying the data folder.

### Reset PinFetch completely

1. Stop PinFetch (close the launch window or press `Ctrl+C`).
2. Delete `data\pinfetch.db`, `data\pinfetch.db-wal`, and `data\pinfetch.db-shm` if they exist.
3. Optional: delete or move the download folder if you also want to remove downloaded images.
4. Start PinFetch again. Settings return to defaults.

You do not need to delete `node_modules` or rebuild for a data reset.

### Database is locked or corrupted

- Make sure only one PinFetch server is running against the same data folder.
- Do not edit the SQLite file while the server is running.
- If the database is corrupted, stop PinFetch, back up the data folder, delete `pinfetch.db` (and WAL/SHM files), and restart. Settings and history will be reset; downloaded files are not affected.

---

## Tests and verification

```bash
npm test
npm run typecheck
npm run build
```

Tests use local mock servers and temporary folders. They never call Pinterest or any external network service. If a test fails, run the single file to iterate faster:

```bash
npx vitest run backend/tests/browser-import.test.ts
npx vitest run backend/tests/downloader.integration.test.ts
```

When reporting a problem, include:

- What you did (search words are fine; do not paste private links if you do not want to share them).
- The exact panel or UI message.
- If fetching stopped early: the last lines of the extension panel debug log (see “Debug log in the extension panel” above). Send at least the last 6 lines.
- Your Node.js version (`node --version`), OS, and browser.
- Whether the extension is installed and reloaded.

---

## Limits and legal notes

- PinFetch adds no download cap, quota, or paid tier. Pinterest or image hosts may rate-limit or restrict access.
- PinFetch does not bypass authentication, CAPTCHAs, paywalls, or rate limits. It only reads the Pinterest page open in your browser. If Pinterest asks you to log in, collection stops and tells you why.
- Only download images you are allowed to use. Respect copyright and Pinterest's terms.
- PinFetch is not affiliated with Pinterest.
