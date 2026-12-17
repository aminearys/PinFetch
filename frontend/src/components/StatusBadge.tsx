import { LoaderCircle } from 'lucide-react';
import type { DownloadJobRecord, DownloadJobStatus, ScanStatus } from '@/types';

interface ScanStatusMeta {
  label: string;
  className: string;
  spin?: boolean;
}

const scanMeta: Record<ScanStatus, ScanStatusMeta> = {
  queued: { label: 'Queued', className: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  running: {
    label: 'Scanning',
    className: 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300',
    spin: true,
  },
  paused: {
    label: 'Paused',
    className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  completed: {
    label: 'Completed',
    className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  stopped: { label: 'Stopped', className: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  restricted: {
    label: 'Access restricted',
    className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  failed: { label: 'Failed', className: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300' },
  interrupted: {
    label: 'Interrupted',
    className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
};

export function ScanStatusBadge({ status }: { status: ScanStatus }) {
  const meta = scanMeta[status];
  return (
    <span className={`badge ${meta.className}`}>
      {meta.spin ? (
        <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
      ) : (
        <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
      )}
      {meta.label}
    </span>
  );
}

const jobMeta: Record<DownloadJobStatus, { label: string; className: string }> = {
  queued: { label: 'Queued', className: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  running: {
    label: 'Downloading',
    className: 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300',
  },
  paused: { label: 'Paused', className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300' },
  completed: {
    label: 'Completed',
    className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  failed: { label: 'Failed', className: 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300' },
  cancelled: { label: 'Cancelled', className: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300' },
  interrupted: {
    label: 'Interrupted',
    className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
};

export function JobStatusBadge({ job }: { job: DownloadJobRecord }) {
  let meta = jobMeta[job.status];
  let spin = false;

  if (job.status === 'running' && job.phase === 'archiving') {
    meta = { label: 'Creating ZIP', className: jobMeta.running.className };
    spin = true;
  } else if (job.status === 'running') {
    spin = true;
  } else if (job.status === 'queued') {
    spin = true;
  } else if (job.status === 'completed' && job.failedItems > 0) {
    meta = {
      label: 'Completed with errors',
      className: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
    };
  }

  return (
    <span className={`badge ${meta.className}`}>
      {spin ? (
        <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
      ) : (
        <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
      )}
      {meta.label}
    </span>
  );
}
