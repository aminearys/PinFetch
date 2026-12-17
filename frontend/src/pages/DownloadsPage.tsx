import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileArchive,
  FolderOpen,
  Gauge,
  HardDrive,
  Image as ImageIcon,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { StatCard } from '@/components/StatCard';
import { JobStatusBadge } from '@/components/StatusBadge';
import { usePolling } from '@/hooks/usePolling';
import { api } from '@/lib/api';
import {
  formatBytes,
  formatDateTime,
  formatEta,
  formatLabel,
  formatPercent,
  formatResolution,
  formatSpeed,
  imageDownloadStatusMeta,
  timeAgo,
} from '@/lib/format';
import type {
  DownloadItemFilter,
  DownloadItemRecord,
  DownloadJobRecord,
  DownloadJobSnapshot,
  DownloadStats,
} from '@/types';

const POLL_MS = 700;
const JOB_LIST_LIMIT = 50;
const ITEM_LIMIT = 500;

type JobAction = 'pause' | 'resume' | 'cancel' | 'retry';

const TABS: Array<{ id: DownloadItemFilter; label: string }> = [
  { id: 'active', label: 'Active' },
  { id: 'all', label: 'All' },
  { id: 'failed', label: 'Failed' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'completed', label: 'Completed' },
];

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function progressBarClass(job: DownloadJobRecord): string {
  if (job.status === 'completed') return job.failedItems > 0 ? 'bg-amber-500' : 'bg-emerald-500';
  if (job.status === 'failed') return 'bg-red-500';
  if (job.status === 'cancelled' || job.status === 'interrupted') return 'bg-zinc-400';
  return 'bg-brand-500';
}

function isJobActive(job: DownloadJobRecord | null): boolean {
  return job?.status === 'queued' || job?.status === 'running';
}

function processedCount(job: DownloadJobRecord): number {
  return job.completedItems + job.failedItems + job.skippedItems + job.cancelledItems;
}

function ItemThumb({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
        <ImageIcon className="h-4 w-4" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="block h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-100 dark:bg-zinc-800">
      <img
        src={api.imageProxyUrl(url)}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
    </span>
  );
}

function DownloadItemRow({ item }: { item: DownloadItemRecord }) {
  const meta = imageDownloadStatusMeta(item.status);
  const percent =
    item.totalBytes && item.totalBytes > 0 ? formatPercent(item.bytesDownloaded, item.totalBytes) : null;

  return (
    <li className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-zinc-50/70 dark:hover:bg-white/[0.03]">
      <ItemThumb url={item.imageUrl} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
          <p className="min-w-0 break-all text-xs font-medium text-zinc-800 dark:text-zinc-200">
            {item.title.trim() || item.filename}
          </p>
          {meta ? (
            <span className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${meta.textClass}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
              {meta.label}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400">
          {formatResolution(item.width, item.height)} · {formatLabel(item.format)}
          {item.sourceBoard ? ` · ${item.sourceBoard}` : ''}
        </p>

        {item.status === 'downloading' ? (
          <div className="mt-2">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              {percent !== null ? (
                <div
                  className="h-full rounded-full bg-brand-500 transition-[width] duration-300"
                  style={{ width: `${percent}%` }}
                />
              ) : (
                <div className="h-full w-1/3 animate-pulse rounded-full bg-brand-500" />
              )}
            </div>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              {percent !== null ? `${percent}% · ` : ''}
              {formatBytes(item.bytesDownloaded)}
              {item.totalBytes ? ` of ${formatBytes(item.totalBytes)}` : ''}
              {item.attempts > 1 ? ` · attempt ${item.attempts}` : ''}
            </p>
          </div>
        ) : null}

        {item.status === 'queued' ? (
          <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            Waiting for an available download slot.
          </p>
        ) : null}

        {item.status === 'failed' ? (
          <p className="mt-1.5 break-words text-[11px] leading-relaxed text-red-700 dark:text-red-300">
            {item.error || 'The download failed.'}
            {item.attempts > 1 ? ` (${item.attempts} attempts)` : ''}
          </p>
        ) : null}

        {item.status === 'skipped' ? (
          <p className="mt-1.5 break-words text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            {item.skipReason || 'Skipped.'}
          </p>
        ) : null}

        {item.status === 'cancelled' ? (
          <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            Cancelled before this image finished. Retry the job to download it again.
          </p>
        ) : null}

        {item.status === 'completed' ? (
          <p className="mt-1.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400" title={item.destPath}>
            {formatBytes(item.bytesDownloaded)} · {item.destPath}
          </p>
        ) : null}
      </div>
      <a
        href={item.pinUrl}
        target="_blank"
        rel="noreferrer"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        title="Open the source pin"
        aria-label="Open the source pin"
      >
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </li>
  );
}

export function DownloadsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const jobParam = searchParams.get('job');
  const lastJobParamRef = useRef<string | null>(jobParam);

  const [jobs, setJobs] = useState<DownloadJobRecord[]>([]);
  const [stats, setStats] = useState<DownloadStats | null>(null);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(jobParam);

  const [itemFilter, setItemFilter] = useState<DownloadItemFilter>('all');
  const [snapshot, setSnapshot] = useState<DownloadJobSnapshot | null>(null);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [itemActionError, setItemActionError] = useState<string | null>(null);
  const [folderNotice, setFolderNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<JobAction | null>(null);
  const [resumingInterrupted, setResumingInterrupted] = useState(false);
  const [resumeInterruptedMessage, setResumeInterruptedMessage] = useState<string | null>(null);

  const resumeInterrupted = async () => {
    if (resumingInterrupted) return;
    setResumingInterrupted(true);
    setResumeInterruptedMessage(null);
    try {
      const result = await api.resumeInterruptedDownloads();
      setResumeInterruptedMessage(
        result.jobs.length > 0
          ? `Resumed ${result.jobs.length} interrupted job(s).`
          : 'No interrupted jobs to resume.',
      );
      await loadJobs();
    } catch (error) {
      setResumeInterruptedMessage(errorMessage(error, 'Could not resume interrupted jobs.'));
    } finally {
      setResumingInterrupted(false);
    }
  };

  const filterInitializedRef = useRef(false);
  const snapshotRequestRef = useRef(0);
  const prevInFlightRef = useRef(false);

  const loadJobs = useCallback(async () => {
    try {
      const response = await api.listDownloads(JOB_LIST_LIMIT);
      setJobs(response.jobs);
      setStats(response.stats);
      setJobsError(null);
    } catch (error) {
      setJobsError(errorMessage(error, 'Could not load download jobs.'));
    } finally {
      setJobsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  // Sync a job id passed in the URL (for example, right after starting a download).
  useEffect(() => {
    if (jobParam && jobParam !== lastJobParamRef.current) {
      lastJobParamRef.current = jobParam;
      setSelectedJobId(jobParam);
    }
  }, [jobParam]);

  // If the selected job is not in the local list, choose the newest job.
  useEffect(() => {
    if (jobs.length === 0) {
      setSelectedJobId(null);
      return;
    }
    if (!selectedJobId || !jobs.some((job) => job.id === selectedJobId)) {
      setSelectedJobId(jobs[0].id);
    }
  }, [jobs, selectedJobId]);

  const selectedJob = jobs.find((job) => job.id === selectedJobId) ?? null;
  const jobId = selectedJob?.id ?? null;
  const jobInFlight = isJobActive(selectedJob);

  const anyJobRunning = jobs.some((job) => job.status === 'queued' || job.status === 'running');
  usePolling(loadJobs, POLL_MS, anyJobRunning);

  // Auto-select the Active item filter for an in-flight job on first load.
  useEffect(() => {
    filterInitializedRef.current = false;
  }, [jobId]);

  // Clear the item panel when the job or filter changes.
  useEffect(() => {
    setSnapshot(null);
    setItemsError(null);
    setItemsLoading(true);
    setItemActionError(null);
    setFolderNotice(null);
  }, [jobId, itemFilter]);

  const loadSnapshot = useCallback(async () => {
    if (!jobId) return;
    const requestId = snapshotRequestRef.current + 1;
    snapshotRequestRef.current = requestId;
    try {
      const next = await api.getDownloadItems(jobId, { status: itemFilter, limit: ITEM_LIMIT });
      if (requestId !== snapshotRequestRef.current) return;
      setSnapshot(next);
      setItemsError(null);
      if (!filterInitializedRef.current) {
        filterInitializedRef.current = true;
        if (next.job.status === 'queued' || next.job.status === 'running') {
          setItemFilter('active');
        }
      }
    } catch (error) {
      if (requestId === snapshotRequestRef.current) {
        setItemsError(errorMessage(error, 'Could not load the items for this job.'));
      }
    } finally {
      if (requestId === snapshotRequestRef.current) {
        setItemsLoading(false);
      }
    }
  }, [jobId, itemFilter]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  usePolling(loadSnapshot, POLL_MS, Boolean(jobId) && jobInFlight);

  // Fetch one final snapshot when a job leaves the active state.
  useEffect(() => {
    if (prevInFlightRef.current && !jobInFlight && jobId) {
      void loadSnapshot();
    }
    prevInFlightRef.current = jobInFlight;
  }, [jobInFlight, jobId, loadSnapshot]);

  // A terminal job has no active items, so show the full list instead.
  useEffect(() => {
    if (jobId && selectedJob && !jobInFlight && itemFilter === 'active') {
      setItemFilter('all');
    }
  }, [jobId, selectedJob, jobInFlight, itemFilter]);

  const selectJob = (id: string) => {
    if (id === selectedJobId) return;
    lastJobParamRef.current = id;
    setSelectedJobId(id);
    setItemFilter('all');
    filterInitializedRef.current = false;
    const next = new URLSearchParams(searchParams);
    next.set('job', id);
    setSearchParams(next, { replace: true });
  };

  const runAction = async (action: JobAction, id: string) => {
    if (busyAction) return;
    setBusyAction(action);
    setItemActionError(null);
    setFolderNotice(null);
    try {
      let updated: DownloadJobRecord;
      if (action === 'pause') updated = await api.pauseDownload(id);
      else if (action === 'resume') updated = await api.resumeDownload(id);
      else if (action === 'cancel') updated = await api.cancelDownload(id);
      else updated = await api.retryDownload(id);

      setJobs((previous) => previous.map((job) => (job.id === updated.id ? updated : job)));
      if (action === 'retry') {
        filterInitializedRef.current = true;
        setItemFilter('active');
      }
      await loadJobs();
      if (action !== 'retry') await loadSnapshot();
    } catch (error) {
      setItemActionError(errorMessage(error, 'The download action failed.'));
    } finally {
      setBusyAction(null);
    }
  };

  const openFolder = async (id?: string) => {
    setFolderNotice(null);
    try {
      const result = await api.openFolder(id ? { jobId: id } : {});
      setFolderNotice(result.opened ? `Opened folder: ${result.path}` : `Download folder: ${result.path}`);
    } catch (error) {
      setFolderNotice(errorMessage(error, 'Could not open the download folder.'));
    }
  };

  const snapshotMatches = Boolean(snapshot && jobId && snapshot.job.id === jobId);
  const job: DownloadJobRecord | null = selectedJob
    ? snapshotMatches && snapshot
      ? { ...snapshot.job, status: selectedJob.status, phase: selectedJob.phase }
      : selectedJob
    : null;
  const items = snapshotMatches && snapshot ? snapshot.items : [];
  const itemTotal = snapshotMatches && snapshot ? snapshot.itemTotal : 0;

  const tabs = job
    ? TABS.map((tab) => {
        let count: number;
        if (tab.id === 'all') count = job.totalItems;
        else if (tab.id === 'active') {
          count = Math.max(
            0,
            job.totalItems - job.completedItems - job.failedItems - job.skippedItems - job.cancelledItems,
          );
        } else if (tab.id === 'failed') count = job.failedItems;
        else if (tab.id === 'skipped') count = job.skippedItems;
        else count = job.completedItems;
        return { ...tab, count };
      })
    : [];

  const safeStats: DownloadStats = stats ?? {
    totalDownloadedBytes: 0,
    completedItems: 0,
    failedItems: 0,
    skippedItems: 0,
    activeJobs: 0,
    speedBps: 0,
    etaSeconds: null,
  };

  const needsAttention = safeStats.failedItems + safeStats.skippedItems;
  const canRetry = Boolean(
    job &&
      job.status !== 'running' &&
      job.status !== 'queued' &&
      job.status !== 'paused' &&
      (job.failedItems > 0 ||
        job.cancelledItems > 0 ||
        job.status === 'failed' ||
        job.status === 'cancelled' ||
        job.status === 'interrupted' ||
        (job.archiveRequested && job.completedItems > 0 && !job.archivePath)),
  );

  return (
    <div>
      <div className="mb-6">
        <h1 className="page-title">Downloads</h1>
        <p className="page-subtitle">
          Follow current downloads, review failed or skipped images, and open the folder where your files are saved.
        </p>
      </div>

      {jobsLoading && jobs.length === 0 ? (
        <div className="space-y-5" aria-busy="true">
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="h-28 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
            ))}
          </div>
          <div className="grid gap-5 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
            <div className="h-64 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
            <div className="h-96 animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-zinc-800/60" />
          </div>
        </div>
      ) : jobsError && jobs.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
          <p className="text-sm font-medium text-red-700 dark:text-red-300">{jobsError}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadJobs()}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Try again
          </button>
        </div>
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={Download}
          title="No downloads yet"
          action={
            <Link to="/" className="btn btn-primary">
              <ImageIcon className="h-4 w-4" aria-hidden="true" />
              Find images to download
            </Link>
          }
        >
          Start a scan, choose images in the gallery, and press Download. Each batch appears here and is saved in your
          local history.
        </EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Downloaded size"
              value={formatBytes(safeStats.totalDownloadedBytes)}
              hint={`${safeStats.completedItems.toLocaleString()} completed file${safeStats.completedItems === 1 ? '' : 's'}`}
              icon={HardDrive}
              tone="brand"
            />
            <StatCard
              label="Download speed"
              value={formatSpeed(safeStats.speedBps)}
              hint={safeStats.activeJobs > 0 ? `${safeStats.activeJobs} active job${safeStats.activeJobs === 1 ? '' : 's'}` : 'No active downloads'}
              icon={Gauge}
              tone={safeStats.speedBps > 0 ? 'emerald' : 'default'}
            />
            <StatCard
              label="Estimated remaining"
              value={formatEta(safeStats.etaSeconds)}
              hint={safeStats.etaSeconds === null ? 'Shown while downloads are active' : 'Across active jobs'}
              icon={Clock}
            />
            <StatCard
              label="Needs attention"
              value={needsAttention.toLocaleString()}
              hint={`${safeStats.failedItems.toLocaleString()} failed · ${safeStats.skippedItems.toLocaleString()} skipped`}
              icon={AlertTriangle}
              tone={safeStats.failedItems > 0 ? 'red' : needsAttention > 0 ? 'amber' : 'default'}
            />
          </div>

          {jobsError ? (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
            >
              Could not refresh the job list: {jobsError}
            </p>
          ) : null}

          {resumeInterruptedMessage ? (
            <p role="status" className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-300">
              {resumeInterruptedMessage}
            </p>
          ) : null}

          <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)] lg:items-start">
            <section aria-label="Download jobs" className="card overflow-hidden lg:sticky lg:top-6">
              <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Job history</h2>
                <div className="flex items-center gap-2">
                  {jobs.some((job) => job.status === 'interrupted') ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void resumeInterrupted()}
                      disabled={resumingInterrupted}
                    >
                      {resumingInterrupted ? 'Resuming…' : 'Resume interrupted'}
                    </button>
                  ) : null}
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {jobs.length} job{jobs.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <div className="scrollbar-thin max-h-[60vh] divide-y divide-zinc-100 overflow-y-auto lg:max-h-[70vh] dark:divide-zinc-800">
                {jobs.map((item) => {
                  const active = item.id === selectedJobId;
                  const percent = formatPercent(processedCount(item), item.totalItems);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectJob(item.id)}
                      aria-current={active ? 'true' : undefined}
                      className={`block w-full px-4 py-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500 ${
                        active
                          ? 'bg-gradient-to-r from-brand-50/90 via-brand-50/50 to-transparent dark:from-brand-950/40 dark:via-brand-950/20'
                          : 'hover:bg-zinc-50 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 dark:text-zinc-100"
                          title={item.scanTitle}
                        >
                          {item.scanTitle}
                        </p>
                        <JobStatusBadge job={item} />
                      </div>
                      <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                        {item.totalItems.toLocaleString()} image{item.totalItems === 1 ? '' : 's'} ·{' '}
                        {item.completedItems.toLocaleString()} completed
                        {item.failedItems > 0 ? ` · ${item.failedItems.toLocaleString()} failed` : ''}
                        {item.skippedItems > 0 ? ` · ${item.skippedItems.toLocaleString()} skipped` : ''}
                      </p>
                      <div className="mt-2.5 flex items-center gap-2.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                          <div
                            className={`h-full rounded-full transition-[width] duration-300 ${progressBarClass(item)}`}
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <span className="w-8 text-right text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          {percent}%
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                        {timeAgo(item.createdAt)}
                        {item.archiveRequested ? ' · ZIP' : ''}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>

            <section aria-label="Selected download job" className="min-w-0">
              {!job ? (
                <div className="card px-6 py-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  Select a job from the list to see its details.
                </div>
              ) : (
                <div className="card p-4 sm:p-5">
                  <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="break-words text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                          {job.scanTitle}
                        </h2>
                        <JobStatusBadge job={job} />
                      </div>
                      <p className="mt-1.5 break-all text-xs text-zinc-500 dark:text-zinc-400">
                        Saved to: {job.destDir}
                      </p>
                      <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                        Created {formatDateTime(job.createdAt)}
                        {job.startedAt ? ` · Started ${formatDateTime(job.startedAt)}` : ''}
                        {job.finishedAt ? ` · Finished ${formatDateTime(job.finishedAt)}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {job.status === 'running' && job.phase !== 'archiving' ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void runAction('pause', job.id)}
                          disabled={busyAction !== null}
                        >
                          {busyAction === 'pause' ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Pause
                        </button>
                      ) : null}
                      {job.status === 'queued' && job.phase !== 'archiving' ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void runAction('pause', job.id)}
                          disabled={busyAction !== null}
                        >
                          {busyAction === 'pause' ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Pause
                        </button>
                      ) : null}
                      {job.status === 'paused' ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void runAction('resume', job.id)}
                          disabled={busyAction !== null}
                        >
                          {busyAction === 'resume' ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Resume
                        </button>
                      ) : null}
                      {(job.status === 'running' || job.status === 'queued' || job.status === 'paused') &&
                      job.phase !== 'archiving' ? (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void runAction('cancel', job.id)}
                          disabled={busyAction !== null}
                        >
                          {busyAction === 'cancel' ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Cancel
                        </button>
                      ) : null}
                      {canRetry ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => void runAction('retry', job.id)}
                          disabled={busyAction !== null}
                        >
                          {busyAction === 'retry' ? (
                            <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {job.failedItems > 0
                            ? `Retry failed (${job.failedItems.toLocaleString()})`
                            : job.cancelledItems > 0
                              ? `Retry cancelled (${job.cancelledItems.toLocaleString()})`
                              : 'Retry'}
                        </button>
                      ) : null}
                      {job.startedAt ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void openFolder(job.id)}
                        >
                          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          Open folder
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {folderNotice ? (
                    <p
                      role="status"
                      className="mt-4 break-all rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-300"
                    >
                      {folderNotice}
                    </p>
                  ) : null}

                  {itemActionError ? (
                    <p
                      role="alert"
                      className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                    >
                      {itemActionError}
                    </p>
                  ) : null}

                  {job.error ? (
                    <div
                      role="alert"
                      className={`mt-4 rounded-xl border px-3.5 py-3 text-xs leading-relaxed ${
                        job.status === 'failed'
                          ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300'
                          : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300'
                      }`}
                    >
                      <span className="font-semibold">{job.status === 'failed' ? 'Job error: ' : 'Note: '}</span>
                      {job.error}
                    </div>
                  ) : null}

                  <div className="mt-5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <span className="font-medium text-zinc-700 dark:text-zinc-300">Overall progress</span>
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {formatPercent(processedCount(job), job.totalItems)}%
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${progressBarClass(job)}`}
                        style={{ width: `${formatPercent(processedCount(job), job.totalItems)}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
                      {processedCount(job).toLocaleString()} of {job.totalItems.toLocaleString()} items finished
                      {job.cancelledItems > 0 ? ` · ${job.cancelledItems.toLocaleString()} cancelled` : ''}
                      {jobInFlight ? ` · ${formatSpeed(job.speedBps)} · ETA ${formatEta(job.etaSeconds)}` : ''}
                    </p>
                  </div>

                  <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
                      <dt className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                        Successful
                      </dt>
                      <dd className="mt-1 text-lg font-semibold text-emerald-700 dark:text-emerald-300">
                        {job.completedItems.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
                      <dt className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                        Failed
                      </dt>
                      <dd
                        className={`mt-1 text-lg font-semibold ${
                          job.failedItems > 0
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        {job.failedItems.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
                      <dt className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                        Skipped
                      </dt>
                      <dd className="mt-1 text-lg font-semibold text-zinc-700 dark:text-zinc-300">
                        {job.skippedItems.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-950/40">
                      <dt className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                        Saved size
                      </dt>
                      <dd className="mt-1 text-lg font-semibold text-zinc-800 dark:text-zinc-100">
                        {formatBytes(job.downloadedBytes)}
                      </dd>
                    </div>
                  </dl>

                  {job.archiveRequested ? (
                    <div className="mt-5">
                      {job.archivePath ? (
                        <div className="flex items-start gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-3 dark:border-emerald-900/60 dark:bg-emerald-950/25">
                          <FileArchive className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                              ZIP archive saved{job.archiveSize ? ` (${formatBytes(job.archiveSize)})` : ''}
                            </p>
                            <p className="mt-1 break-all text-[11px] text-emerald-800/90 dark:text-emerald-300/80">
                              {job.archivePath}
                            </p>
                          </div>
                        </div>
                      ) : job.archiveError ? (
                        <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-3 dark:border-amber-900/60 dark:bg-amber-950/30" role="alert">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                              ZIP archive was not created
                            </p>
                            <p className="mt-1 break-words text-[11px] leading-relaxed text-amber-800 dark:text-amber-300/90">
                              {job.archiveError}
                            </p>
                            <p className="mt-1 text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-300/80">
                              The downloaded images are still saved in the folder above. Retry to try creating the ZIP
                              again.
                            </p>
                          </div>
                        </div>
                      ) : job.phase === 'archiving' ? (
                        <div className="flex items-start gap-3 rounded-xl border border-brand-200/80 bg-brand-50/70 px-3.5 py-3 dark:border-brand-900/60 dark:bg-brand-950/25">
                          <LoaderCircle className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-brand-600 dark:text-brand-300" aria-hidden="true" />
                          <div>
                            <p className="text-xs font-semibold text-brand-900 dark:text-brand-200">
                              Creating ZIP archive
                            </p>
                            <p className="mt-1 text-[11px] leading-relaxed text-brand-800/90 dark:text-brand-300/80">
                              PinFetch is packaging the downloaded images. This can take a moment for large batches.
                            </p>
                          </div>
                        </div>
                      ) : jobInFlight ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          A ZIP archive will be created automatically after the downloads finish.
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="mt-6 border-t border-zinc-100 pt-5 dark:border-zinc-800">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Download items</h3>
                        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                          {items.length.toLocaleString()} of {itemTotal.toLocaleString()} item
                          {itemTotal === 1 ? '' : 's'}
                          {itemTotal > items.length && items.length >= ITEM_LIMIT
                            ? ` shown (first ${ITEM_LIMIT})`
                            : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter download items">
                        {tabs.map((tab) => {
                          const active = itemFilter === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => setItemFilter(tab.id)}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                                active
                                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                                  : 'border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
                              }`}
                            >
                              {tab.label}
                              <span className={active ? 'text-white/70 dark:text-zinc-900/60' : 'text-zinc-500 dark:text-zinc-400'}>
                                {tab.count.toLocaleString()}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="mt-4">
                      {itemsError && !snapshot ? (
                        <div className="card flex flex-col items-center gap-3 border-red-200 px-6 py-10 text-center dark:border-red-900/60">
                          <p className="text-sm font-medium text-red-700 dark:text-red-300">{itemsError}</p>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadSnapshot()}>
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            Try again
                          </button>
                        </div>
                      ) : itemsLoading && !snapshot ? (
                        <div className="card divide-y divide-zinc-100 dark:divide-zinc-800" aria-busy="true">
                          {[0, 1, 2, 3].map((row) => (
                            <div key={row} className="flex items-center gap-3 px-4 py-3">
                              <div className="h-11 w-11 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800" />
                              <div className="flex-1 space-y-2">
                                <div className="h-3 w-1/2 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                                <div className="h-2.5 w-1/3 animate-pulse rounded bg-zinc-100 dark:bg-zinc-800" />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : items.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-zinc-200 px-6 py-10 text-center dark:border-zinc-800">
                          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                            No items in “{tabs.find((tab) => tab.id === itemFilter)?.label ?? itemFilter}”
                          </p>
                          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                            {itemFilter === 'active' && !jobInFlight
                              ? 'This job is not active. Choose “All” to see every item.'
                              : itemFilter === 'failed'
                                ? 'No images failed in this job.'
                                : itemFilter === 'skipped'
                                  ? 'No images were skipped in this job.'
                                  : itemFilter === 'completed'
                                    ? 'No images have completed yet.'
                                    : itemFilter === 'active'
                                      ? 'Nothing is queued or downloading right now.'
                                      : 'No download items to show.'}
                          </p>
                          {itemFilter !== 'all' && itemFilter !== 'active' ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm mt-4"
                              onClick={() => setItemFilter('all')}
                            >
                              Show all items
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <>
                          {itemsError ? (
                            <p
                              role="alert"
                              className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
                            >
                              Could not refresh the items: {itemsError}
                            </p>
                          ) : null}
                          <ul className="divide-y divide-zinc-100 overflow-hidden rounded-xl border border-zinc-200/80 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/40">
                            {items.map((item) => (
                              <DownloadItemRow key={item.id} item={item} />
                            ))}
                          </ul>
                          {itemTotal > items.length ? (
                            <p className="mt-3 text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                              Showing the first {items.length.toLocaleString()} of {itemTotal.toLocaleString()} items.
                              Use the filter tabs to focus on a group.
                            </p>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Download history is stored locally and survives app restarts.
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
