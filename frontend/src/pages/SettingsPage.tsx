import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Check,
  Download,
  Filter as FilterIcon,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  Monitor,
  Moon,
  Puzzle,
  RotateCcw,
  ShieldCheck,
  Sun,
  Upload,
} from 'lucide-react';
import { ExtensionStatusCard } from '@/components/ExtensionStatusCard';
import { Toggle } from '@/components/Toggle';
import { useApp } from '@/context/AppContext';
import { api } from '@/lib/api';
import type { MediaFilter, PreferredFormat, PublicSettings, SettingsUpdatePayload, ThemeSetting, ZipMode } from '@/types';

interface FormState {
  downloadDir: string;
  maxConcurrentDownloads: string;
  maxImagesPerScan: string;
  minImageWidth: string;
  minImageHeight: string;
  mediaFilter: MediaFilter;
  preferredFormat: PreferredFormat;
  autoDedupe: boolean;
  organizeFolders: boolean;
  zipMode: ZipMode;
  theme: ThemeSetting;
  saveMetadataSidecar: boolean;
  downloadDelayMs: string;
}

function formFromSettings(settings: PublicSettings): FormState {
  return {
    downloadDir: settings.downloadDir,
    maxConcurrentDownloads: String(settings.maxConcurrentDownloads),
    maxImagesPerScan: String(settings.maxImagesPerScan),
    minImageWidth: String(settings.minImageWidth),
    minImageHeight: String(settings.minImageHeight),
    mediaFilter: settings.mediaFilter,
    preferredFormat: settings.preferredFormat,
    autoDedupe: settings.autoDedupe,
    organizeFolders: settings.organizeFolders,
    zipMode: settings.zipMode,
    theme: settings.theme,
    saveMetadataSidecar: settings.saveMetadataSidecar,
    downloadDelayMs: String(settings.downloadDelayMs),
  };
}

interface SectionProps {
  icon: typeof HardDrive;
  title: string;
  description: string;
  children: ReactNode;
}

function SettingsSection({ icon: Icon, title, description, children }: SectionProps) {
  return (
    <section className="card p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">{description}</p>
        </div>
      </div>
      <div className="mt-5 space-y-5">{children}</div>
    </section>
  );
}

interface ToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function ToggleRow({ label, description, checked, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-zinc-200/80 px-4 py-3.5 dark:border-zinc-800">
      <div className="min-w-0">
        <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{label}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">{description}</p>
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

const THEME_OPTIONS: Array<{ id: ThemeSetting; label: string; icon: typeof Sun }> = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
];

function parseInteger(value: string): number {
  if (!/^\d+$/.test(value.trim())) return Number.NaN;
  return Number.parseInt(value, 10);
}

export function SettingsPage() {
  const { settings, settingsLoading, settingsError, refreshSettings, applySettings } = useApp();
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const onBackup = async () => {
    setBackupMessage(null);
    setBackupError(null);
    try {
      const response = await api.downloadBackup();
      if (!response.ok) throw new Error('Could not create the backup.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'pinfetch-backup.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setBackupMessage('Backup downloaded.');
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Could not create the backup.');
    }
  };

  const onRestoreFile = async (file: File) => {
    setBackupMessage(null);
    setBackupError(null);
    try {
      const text = await file.text();
      const backup = JSON.parse(text);
      const result = await api.restoreBackup(backup, true);
      setBackupMessage(
        `Restored ${result.restoredScans} scan(s), ${result.restoredImages} image(s), ${result.restoredJobs} download job(s), and ${result.restoredDownloadItems} download item(s).`,
      );
      void refreshSettings();
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Could not restore the backup.');
    }
  };

  useEffect(() => {
    if (settings) setForm(formFromSettings(settings));
  }, [settings]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((previous) => (previous ? { ...previous, [key]: value } : previous));
    setSavedMessage(null);
    setErrorMessage(null);
  };

  if (!form && settingsLoading) {
    return (
      <div className="space-y-5" aria-busy="true">
        <div className="h-10 w-48 animate-pulse rounded-lg bg-zinc-200/70 dark:bg-zinc-800" />
        {[0, 1, 2].map((item) => (
          <div key={item} className="h-56 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
        ))}
      </div>
    );
  }

  if (!form) {
    return (
      <div className="card flex flex-col items-center px-6 py-12 text-center">
        <p className="text-sm font-medium text-red-700 dark:text-red-300">
          {settingsError || 'Could not load settings.'}
        </p>
        <button type="button" className="btn btn-secondary btn-sm mt-4" onClick={() => void refreshSettings()}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Try again
        </button>
      </div>
    );
  }

  const current = form;

  const onOpenFolder = async () => {
    setFolderNotice(null);
    try {
      const result = await api.openFolder({});
      setFolderNotice(result.opened ? `Opened folder: ${result.path}` : `Download folder: ${result.path}`);
    } catch (error) {
      setFolderNotice(error instanceof Error ? error.message : 'Could not open the download folder.');
    }
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setSavedMessage(null);
    setErrorMessage(null);

    const concurrency = parseInteger(current.maxConcurrentDownloads);
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16) {
      setErrorMessage('Maximum concurrent downloads must be a whole number from 1 to 16.');
      return;
    }
    const maxImages = parseInteger(current.maxImagesPerScan);
    if (!Number.isInteger(maxImages) || maxImages < 1 || maxImages > 1000000) {
      setErrorMessage('Maximum images per scan must be a whole number from 1 to 1,000,000.');
      return;
    }
    const minWidth = parseInteger(current.minImageWidth);
    if (!Number.isInteger(minWidth) || minWidth < 32 || minWidth > 10000) {
      setErrorMessage('Minimum image width must be a whole number from 32 to 10000.');
      return;
    }
    const minHeight = parseInteger(current.minImageHeight);
    if (!Number.isInteger(minHeight) || minHeight < 32 || minHeight > 10000) {
      setErrorMessage('Minimum image height must be a whole number from 32 to 10000.');
      return;
    }
    const downloadDelay = parseInteger(current.downloadDelayMs);
    if (!Number.isInteger(downloadDelay) || downloadDelay < 0 || downloadDelay > 5000) {
      setErrorMessage('Download delay must be a whole number from 0 to 5000 milliseconds.');
      return;
    }
    if (!current.downloadDir.trim()) {
      setErrorMessage('Download folder cannot be empty.');
      return;
    }

    const payload: SettingsUpdatePayload = {
      downloadDir: current.downloadDir.trim(),
      maxConcurrentDownloads: concurrency,
      maxImagesPerScan: maxImages,
      minImageWidth: minWidth,
      minImageHeight: minHeight,
      mediaFilter: current.mediaFilter,
      preferredFormat: current.preferredFormat,
      autoDedupe: current.autoDedupe,
      organizeFolders: current.organizeFolders,
      zipMode: current.zipMode,
      theme: current.theme,
      saveMetadataSidecar: current.saveMetadataSidecar,
      downloadDelayMs: parseInteger(current.downloadDelayMs),
    };

    setSaving(true);
    setFolderNotice(null);
    try {
      const updated = await api.updateSettings(payload);
      applySettings(updated);
      setForm(formFromSettings(updated));
      setSavedMessage('Settings saved.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    if (settings) setForm(formFromSettings(settings));
    setSavedMessage(null);
    setErrorMessage(null);
    setFolderNotice(null);
  };

  return (
    <form onSubmit={onSubmit} noValidate className="mx-auto max-w-5xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">
            Choose how PinFetch discovers images and how it saves them. Everything is stored locally on this computer.
          </p>
        </div>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Check className="h-4 w-4" aria-hidden="true" />
          )}
          {saving ? 'Saving…' : 'Save settings'}
        </button>
      </div>

      {savedMessage ? (
        <p
          role="status"
          className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          {savedMessage}
        </p>
      ) : null}
      {errorMessage ? (
        <p
          role="alert"
          className="mb-5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          {errorMessage}
        </p>
      ) : null}

      <div className="space-y-5">
        <SettingsSection
          icon={Puzzle}
          title="Browser extension"
          description="PinFetch collects pins with a free browser extension. No API key and no payment are needed."
        >
          <ExtensionStatusCard showSetupLink={false} />
          <ol className="grid gap-2.5">
            {[
              { text: 'Keep PinFetch running on this computer.' },
              {
                text: (
                  <>
                    In Opera open <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">opera://extensions</code>. For Chrome use{' '}
                    <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">chrome://extensions</code>. For Edge use{' '}
                    <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">edge://extensions</code>.
                  </>
                ),
              },
              {
                text: (
                  <>
                    Turn on <strong className="font-semibold text-zinc-800 dark:text-zinc-200">Developer mode</strong>, click{' '}
                    <strong className="font-semibold text-zinc-800 dark:text-zinc-200">Load unpacked extension</strong> (or{' '}
                    <strong className="font-semibold text-zinc-800 dark:text-zinc-200">Load unpacked</strong>), and select the{' '}
                    <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">browser-extension</code> folder inside the PinFetch folder.
                  </>
                ),
              },
              { text: 'Go to Home in PinFetch. Type a search in the search box and press Search & collect.' },
              {
                text: 'A new Pinterest tab opens. The extension scrolls it, collects pins, and stops when there are no more results. Pins appear in PinFetch automatically.',
              },
            ].map((step, index) => (
              <li
                key={index}
                className="flex items-start gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/50 px-3.5 py-3 text-xs leading-relaxed text-zinc-600 dark:border-white/10 dark:bg-white/[0.03] dark:text-zinc-400"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[10px] font-bold text-white shadow-sm">
                  {index + 1}
                </span>
                <span className="min-w-0">{step.text}</span>
              </li>
            ))}
          </ol>
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200/70 bg-emerald-50/60 px-3.5 py-3 text-xs leading-relaxed text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/25 dark:text-emerald-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>
              The extension reads only the Pinterest page you opened in your browser. It does not bypass logins,
              CAPTCHAs, or rate limits. Download only images you have the right to use, and respect Pinterest&apos;s
              terms.
            </p>
          </div>
        </SettingsSection>

        <SettingsSection
          icon={HardDrive}
          title="Downloads"
          description="Control where files go, how many download at once, and how folders and ZIP archives are created."
        >
          <div>
            <label htmlFor="download-dir" className="label">
              Download folder
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="download-dir"
                type="text"
                value={current.downloadDir}
                onChange={(event) => update('downloadDir', event.target.value)}
                placeholder="C:\Users\you\Downloads\PinFetch"
                spellCheck={false}
                autoComplete="off"
                className="input flex-1 font-mono text-xs sm:text-sm"
              />
              <button type="button" className="btn btn-secondary shrink-0" onClick={() => void onOpenFolder()}>
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                Open folder
              </button>
            </div>
            <p className="hint">
              Full path to the folder where downloads are saved. PinFetch creates it if it does not exist. Use Open
              folder to check the current saved location; save first if you just changed the path.
            </p>
            {folderNotice ? (
              <p
                role="status"
                className="mt-2 break-all rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-300"
              >
                {folderNotice}
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="concurrency" className="label">
                Maximum concurrent downloads
              </label>
              <input
                id="concurrency"
                type="number"
                min={1}
                max={16}
                step={1}
                value={current.maxConcurrentDownloads}
                onChange={(event) => update('maxConcurrentDownloads', event.target.value)}
                className="input-sm w-28"
              />
              <p className="hint">
                From 1 to 16 parallel image downloads per job. Applies to new download jobs.
              </p>
            </div>
            <div>
              <label htmlFor="zip-mode" className="label">
                ZIP archive preference
              </label>
              <select
                id="zip-mode"
                value={current.zipMode}
                onChange={(event) => update('zipMode', event.target.value as ZipMode)}
                className="select w-full max-w-xs text-xs py-2"
              >
                <option value="manual">Ask me in the gallery (ZIP toggle off by default)</option>
                <option value="always">Always create a ZIP archive for new jobs</option>
              </select>
              <p className="hint">
                You can still change the ZIP toggle each time you start a download from the gallery.
              </p>
            </div>
          </div>

          <div className="grid gap-3">
            <ToggleRow
              label="Organize downloads into folders"
              description="Save each download job into its own folder, named after the source board, profile, search, or pin. When off, images go directly into the download folder."
              checked={current.organizeFolders}
              onChange={(checked) => update('organizeFolders', checked)}
            />
            <ToggleRow
              label="Save a metadata file with each download"
              description="Write a small JSON file beside each downloaded image or video with its pin link, title, size, and source board."
              checked={current.saveMetadataSidecar}
              onChange={(checked) => update('saveMetadataSidecar', checked)}
            />
            <div>
              <label htmlFor="download-delay" className="label">
                Delay between downloads (milliseconds)
              </label>
              <input
                id="download-delay"
                type="number"
                min={0}
                max={5000}
                step={50}
                value={current.downloadDelayMs}
                onChange={(event) => update('downloadDelayMs', event.target.value)}
                className="input-sm w-32"
              />
              <p className="hint">From 0 to 5000. A short delay can reduce the chance of rate limits.</p>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection
          icon={FilterIcon}
          title="Collection filters"
          description="Choose what new collections save, skip small images, and choose helpful defaults for the gallery."
        >
          <div>
            <label htmlFor="max-images" className="label">
              Maximum images per scan
            </label>
            <input
              id="max-images"
              type="number"
              min={1}
              max={1000000}
              step={1}
              value={current.maxImagesPerScan}
              onChange={(event) => update('maxImagesPerScan', event.target.value)}
              className="input-sm w-40"
            />
            <p className="hint">
              Stop each collection after this many images. From 1 to 1,000,000. The default is 100,000. Applies to new collections.
            </p>
          </div>

          <div>
            <label htmlFor="media-filter" className="label">
              Media type to collect
            </label>
            <select
              id="media-filter"
              value={current.mediaFilter}
              onChange={(event) => update('mediaFilter', event.target.value as MediaFilter)}
              className="select w-full max-w-xs text-xs py-2"
            >
              <option value="all">Images and videos</option>
              <option value="images">Images only</option>
              <option value="videos">Videos only</option>
            </select>
            <p className="hint">
              Pins of the other type are not saved. This also sets the default type filter in the gallery. Applies to new collections.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="min-width" className="label">
                Minimum image width (px)
              </label>
              <input
                id="min-width"
                type="number"
                min={32}
                max={10000}
                step={1}
                value={current.minImageWidth}
                onChange={(event) => update('minImageWidth', event.target.value)}
                className="input-sm w-32"
              />
            </div>
            <div>
              <label htmlFor="min-height" className="label">
                Minimum image height (px)
              </label>
              <input
                id="min-height"
                type="number"
                min={32}
                max={10000}
                step={1}
                value={current.minImageHeight}
                onChange={(event) => update('minImageHeight', event.target.value)}
                className="input-sm w-32"
              />
            </div>
          </div>
          <p className="-mt-2 hint">
            From 32 to 10000 pixels. Images smaller than this are skipped in new collections and hidden in the gallery.
            Avatars, tracking pixels, GIFs, and unsupported formats are always ignored.
          </p>

          <div>
            <label htmlFor="preferred-format" className="label">
              Preferred image format in the gallery
            </label>
            <select
              id="preferred-format"
              value={current.preferredFormat}
              onChange={(event) => update('preferredFormat', event.target.value as PreferredFormat)}
              className="select w-full max-w-xs text-xs py-2"
            >
              <option value="any">Any format</option>
              <option value="jpg">JPG</option>
              <option value="jpeg">JPEG</option>
              <option value="png">PNG</option>
              <option value="webp">WebP</option>
              <option value="mp4">MP4 videos</option>
            </select>
            <p className="hint">
              Sets the default format filter when you open a gallery. Scans still save JPG, JPEG, PNG, and WebP images;
              you can change the filter at any time.
            </p>
          </div>

          <ToggleRow
            label="Automatic duplicate detection"
            description="Skips pins or image URLs that repeat inside a scan or across different searches. When downloading, also skips images that are already saved by an earlier job and avoids filename collisions."
            checked={current.autoDedupe}
            onChange={(checked) => update('autoDedupe', checked)}
          />
        </SettingsSection>

        <SettingsSection
          icon={Sun}
          title="Appearance"
          description="Pick a theme for the interface. Changes apply after you save."
        >
          <div className="grid max-w-md grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
            {THEME_OPTIONS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={current.theme === id}
                onClick={() => update('theme', id)}
                className={`flex flex-col items-center gap-2 rounded-xl border px-3 py-3.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  current.theme === id
                    ? 'border-brand-500 bg-brand-50/70 text-brand-700 dark:border-brand-500 dark:bg-brand-950/30 dark:text-brand-300'
                    : 'border-zinc-200 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/50'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <p className="hint">System follows your Windows light or dark mode setting automatically.</p>
        </SettingsSection>

        <SettingsSection
          icon={HardDrive}
          title="Backup and restore"
          description="Save all scans and settings to a file, or restore them later."
        >
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => void onBackup()}>
              <Download className="h-4 w-4" aria-hidden="true" />
              Download backup
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => restoreInputRef.current?.click()}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Restore from file
            </button>
            <input
              ref={restoreInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onRestoreFile(file);
                event.target.value = '';
              }}
            />
          </div>
          {backupMessage ? (
            <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{backupMessage}</p>
          ) : null}
          {backupError ? (
            <p role="alert" className="text-xs text-red-700 dark:text-red-300">{backupError}</p>
          ) : null}
        </SettingsSection>
      </div>

      <div className="sticky bottom-24 z-10 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white/90 p-3 shadow-lift backdrop-blur md:bottom-4 dark:border-white/10 dark:bg-zinc-900/90">
        <p className="px-1 text-xs text-zinc-500 dark:text-zinc-400">
          Settings are stored only on this computer. PinFetch by Med.amine Ansar.
        </p>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn btn-ghost btn-sm sm:px-4 sm:py-2.5 sm:text-sm" onClick={resetForm} disabled={saving}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Reset changes
          </button>
          <button type="submit" className="btn btn-primary btn-sm sm:px-4 sm:py-2.5 sm:text-sm" disabled={saving}>
            {saving ? (
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </div>
    </form>
  );
}

