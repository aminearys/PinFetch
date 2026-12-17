import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Image as ImageIcon, Images, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { DeleteScanDialog } from '@/components/DeleteScanDialog';
import { EmptyState } from '@/components/EmptyState';
import { GalleryPanel } from '@/components/GalleryPanel';
import { ScanStatusBadge } from '@/components/StatusBadge';
import { usePolling } from '@/hooks/usePolling';
import { api } from '@/lib/api';
import { scanKindLabel } from '@/lib/format';
import type { ScanRecord } from '@/types';

function isActive(scan: ScanRecord | null): boolean {
  return scan?.status === 'queued' || scan?.status === 'running' || scan?.status === 'paused';
}

export function GalleryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScanRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadScans = useCallback(async () => {
    try {
      const response = await api.listScans(100);
      setScans(response.scans);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load your scans.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadScans();
  }, [loadScans]);

  const scanParam = searchParams.get('scan');
  const selected = useMemo(
    () => scans.find((scan) => scan.id === scanParam) ?? scans.find((scan) => scan.imagesFound > 0) ?? scans[0] ?? null,
    [scans, scanParam],
  );
  const selectedActive = isActive(selected);
  usePolling(loadScans, 2000, selectedActive);

  const onDeleteConfirmed = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.deleteScan(deleteTarget.id);
      const deletedId = deleteTarget.id;
      setDeleteTarget(null);
      setScans((current) => current.filter((scan) => scan.id !== deletedId));
      if (scanParam === deletedId) {
        const next = new URLSearchParams(searchParams);
        next.delete('scan');
        setSearchParams(next, { replace: true });
      }
      void loadScans();
    } catch (caught) {
      setDeleteError(caught instanceof Error ? caught.message : 'Could not delete this session.');
    } finally {
      setDeleting(false);
    }
  };

  const onSelect = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('scan', id);
    setSearchParams(next, { replace: true });
  };

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">Gallery</h1>
          <p className="page-subtitle">
            Browse the images from a scan, filter by size or format, and select what to download.
          </p>
        </div>
        <Link to="/" className="btn btn-primary">
          <Plus className="h-4 w-4" aria-hidden="true" />
          New scan
        </Link>
      </div>

      {loading && scans.length === 0 ? (
        <div className="space-y-5" aria-busy="true">
          <div className="card h-20 animate-pulse bg-zinc-100/70 dark:bg-zinc-900/50" />
          <div className="card h-28 animate-pulse bg-zinc-100/70 dark:bg-zinc-900/50" />
          <div className="columns-2 gap-4 md:columns-3 xl:columns-4 2xl:columns-5">
            {[220, 320, 260, 360, 280, 200].map((height, index) => (
              <div
                key={index}
                className="mb-4 break-inside-avoid overflow-hidden rounded-2xl border border-zinc-200/70 bg-white dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="animate-pulse bg-zinc-100 dark:bg-zinc-800" style={{ height }} />
              </div>
            ))}
          </div>
        </div>
      ) : error && scans.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
          <p className="text-sm font-medium text-red-700 dark:text-red-300">{error}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadScans()}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Try again
          </button>
        </div>
      ) : scans.length === 0 ? (
        <EmptyState
          icon={Images}
          title="Nothing to browse yet"
          action={
            <Link to="/" className="btn btn-primary">
              <ImageIcon className="h-4 w-4" aria-hidden="true" />
              Start a scan
            </Link>
          }
        >
          Run a scan from the Home page. Discovered images appear here, saved locally for later.
        </EmptyState>
      ) : selected ? (
        <>
          <div className="card mb-5 flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <label
                htmlFor="gallery-scan-select"
                className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500 dark:text-zinc-400"
              >
                Scan session
              </label>
              <select
                id="gallery-scan-select"
                value={selected.id}
                onChange={(event) => onSelect(event.target.value)}
                className="select min-w-0 max-w-full sm:max-w-xl"
              >
                {scans.map((scan) => (
                  <option key={scan.id} value={scan.id}>
                    {scanKindLabel(scan.kind)} · {scan.sourceName} · {scan.imagesFound.toLocaleString()} image
                    {scan.imagesFound === 1 ? '' : 's'}
                    {scan.status !== 'completed' ? ` · ${scan.status}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <ScanStatusBadge status={selected.status} />
              {!selectedActive ? (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    setDeleteError(null);
                    setDeleteTarget(selected);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete
                </button>
              ) : null}
              <Link to={`/scan/${selected.id}`} className="btn btn-secondary btn-sm">
                Open scan
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>

          <GalleryPanel scanId={selected.id} scanStatus={selected.status} live={selectedActive} />
        </>
      ) : null}

      <DeleteScanDialog
        scan={deleteTarget}
        deleting={deleting}
        error={deleteError}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void onDeleteConfirmed()}
      />
    </div>
  );
}
