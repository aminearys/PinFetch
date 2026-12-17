import { Link } from 'react-router-dom';
import { LoaderCircle, Puzzle, RefreshCw } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { extensionDisplayState, type ExtensionDisplayState } from '@/lib/extension';
import { timeAgo } from '@/lib/format';

interface ExtensionStatusCardProps {
  showSetupLink?: boolean;
}

const STATUS_META: Record<ExtensionDisplayState, { label: string; badge: string; tile: string }> = {
  checking: {
    label: 'Checking…',
    badge: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300',
    tile: 'bg-zinc-100 text-zinc-500 ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700',
  },
  connected: {
    label: 'Connected',
    badge: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
    tile: 'bg-emerald-50 text-emerald-600 ring-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-900/60',
  },
  outdated: {
    label: 'Update needed',
    badge: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
    tile: 'bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900/60',
  },
  stale: {
    label: 'Not responding',
    badge: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
    tile: 'bg-amber-50 text-amber-600 ring-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:ring-amber-900/60',
  },
  missing: {
    label: 'Not connected',
    badge: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300',
    tile: 'bg-red-50 text-red-600 ring-red-100 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900/60',
  },
  error: {
    label: 'Check failed',
    badge: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300',
    tile: 'bg-red-50 text-red-600 ring-red-100 dark:bg-red-950/50 dark:text-red-300 dark:ring-red-900/60',
  },
};

export function ExtensionStatusCard({ showSetupLink = true }: ExtensionStatusCardProps) {
  const { extensionStatus, extensionChecking, extensionError, checkExtension } = useApp();
  const state = extensionDisplayState(extensionStatus, extensionChecking, extensionError);
  const meta = STATUS_META[state];

  let detail = 'Load the extension from the browser-extension folder, or reload it on the browser extensions page. Then check again.';
  if (state === 'connected') {
    detail = `Version ${extensionStatus?.version ?? 'unknown'} is connected to PinFetch. Search and collect will open a Pinterest tab.`;
  } else if (state === 'outdated') {
    detail = `The loaded extension is version ${extensionStatus?.version ?? 'unknown'}, but PinFetch needs version ${extensionStatus?.expectedVersion ?? 'the latest version'}. Reload it on the browser extensions page, then check again.`;
  } else if (state === 'stale') {
    const lastSeen = extensionStatus?.lastSeenAt ? timeAgo(extensionStatus.lastSeenAt) : 'earlier';
    detail = `The extension last responded ${lastSeen}. Reload it on the browser extensions page, then check again.`;
  } else if (state === 'checking') {
    detail = 'PinFetch is checking the browser extension.';
  } else if (state === 'error') {
    detail = extensionError || 'Could not check the browser extension. Make sure PinFetch is running.';
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200/80 bg-white/85 p-4 shadow-sm backdrop-blur-sm sm:flex-row sm:items-center dark:border-white/10 dark:bg-white/[0.04]">
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${meta.tile}`}
        aria-hidden="true"
      >
        <Puzzle className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Browser collector</p>
          <span className={`badge ${meta.badge}`}>{meta.label}</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400" aria-live="polite">
          {detail}
        </p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void checkExtension()}
          disabled={extensionChecking}
        >
          {extensionChecking ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {extensionChecking ? 'Checking…' : 'Check extension'}
        </button>
        {showSetupLink && state !== 'connected' ? (
          <Link to="/settings" className="btn btn-ghost btn-sm">
            Setup steps
          </Link>
        ) : null}
      </div>
    </div>
  );
}
