import type {
  ApiErrorBody,
  DownloadItemFilter,
  DownloadJobRecord,
  DownloadJobSnapshot,
  DownloadStats,
  ExtensionStatus,
  HealthInfo,
  ImageRecord,
  PublicSettings,
  ScanRecord,
  SettingsUpdatePayload,
} from '@/types';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status = 0,
    public readonly code = 'REQUEST_FAILED',
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError('Cannot reach the PinFetch server. Make sure it is running, then try again.', 0, 'NETWORK_ERROR');
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const error = (data as ApiErrorBody | null)?.error;
    throw new ApiError(
      error?.message || `The request failed (HTTP ${response.status}).`,
      response.status,
      error?.code || 'REQUEST_FAILED',
    );
  }

  return data as T;
}

function queryString(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const api = {
  getHealth: () => request<HealthInfo>('/health'),
  getExtensionStatus: () => request<ExtensionStatus>('/extension/status'),

  getSettings: () => request<PublicSettings>('/settings'),
  updateSettings: (payload: SettingsUpdatePayload) =>
    request<PublicSettings>('/settings', { method: 'PUT', body: payload }),

  createSearch: (query: string) => request<ScanRecord>('/searches', { method: 'POST', body: { query } }),
  createBoard: (url: string) => request<ScanRecord>('/boards', { method: 'POST', body: { url } }),
  finishScan: (
    id: string,
    input: { status: 'completed' | 'stopped' | 'restricted' | 'failed'; error?: string | null; stopReason?: string },
  ) => request<ScanRecord>(`/scans/${encodeURIComponent(id)}/finish`, { method: 'POST', body: input }),
  listScans: (
    limit = 50,
    offset = 0,
    filters: { q?: string; kind?: string; status?: string } = {},
  ) =>
    request<{ scans: ScanRecord[] }>(
      `/scans${queryString({ limit, offset, q: filters.q, kind: filters.kind, status: filters.status })}`,
    ),
  getScan: (id: string) => request<ScanRecord>(`/scans/${encodeURIComponent(id)}`),
  pauseScan: (id: string) => request<ScanRecord>(`/scans/${encodeURIComponent(id)}/pause`, { method: 'POST' }),
  resumeScan: (id: string) => request<ScanRecord>(`/scans/${encodeURIComponent(id)}/resume`, { method: 'POST' }),
  stopScan: (id: string) => request<ScanRecord>(`/scans/${encodeURIComponent(id)}/stop`, { method: 'POST' }),
  deleteScan: (id: string) => request<{ deleted: boolean; scan: ScanRecord }>(`/scans/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listScanImages: (
    scanId: string,
    options: { offset?: number; limit?: number; afterIndex?: number | null; q?: string } = {},
  ) =>
    request<{ scanId: string; total: number; images: ImageRecord[] }>(
      `/scans/${encodeURIComponent(scanId)}/images${queryString({
        offset: options.offset,
        limit: options.limit,
        afterIndex: options.afterIndex,
        q: options.q,
      })}`,
    ),

  createDownloadJob: (input: { scanId: string; imageIds?: string[] | null; zip?: boolean; folderName?: string }) =>
    request<DownloadJobRecord>('/downloads', { method: 'POST', body: input }),
  listDownloads: (limit = 50) =>
    request<{ jobs: DownloadJobRecord[]; stats: DownloadStats }>(`/downloads${queryString({ limit })}`),
  getDownloadJob: (id: string) => request<DownloadJobRecord>(`/downloads/${encodeURIComponent(id)}`),
  getDownloadItems: (
    jobId: string,
    options: { status?: DownloadItemFilter; limit?: number; offset?: number } = {},
  ) =>
    request<DownloadJobSnapshot>(
      `/downloads/${encodeURIComponent(jobId)}/items${queryString({
        status: options.status,
        limit: options.limit,
        offset: options.offset,
      })}`,
    ),
  pauseDownload: (id: string) =>
    request<DownloadJobRecord>(`/downloads/${encodeURIComponent(id)}/pause`, { method: 'POST' }),
  resumeDownload: (id: string) =>
    request<DownloadJobRecord>(`/downloads/${encodeURIComponent(id)}/resume`, { method: 'POST' }),
  cancelDownload: (id: string) =>
    request<DownloadJobRecord>(`/downloads/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  retryDownload: (id: string) =>
    request<DownloadJobRecord>(`/downloads/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
  resumeInterruptedDownloads: () =>
    request<{ jobs: DownloadJobRecord[] }>('/downloads/resume-interrupted', { method: 'POST' }),

  openFolder: (input: { jobId?: string } = {}) =>
    request<{ opened: boolean; path: string }>('/system/open-folder', { method: 'POST', body: input }),
  downloadBackup: () => fetch('/api/system/backup'),
  restoreBackup: (backup: unknown, confirm = true) =>
    request<{ restoredScans: number; restoredImages: number; restoredJobs: number; restoredDownloadItems: number }>('/system/restore', {
      method: 'POST',
      body: { backup, confirm },
    }),
  shutdown: () => request<{ shuttingDown: boolean }>('/system/shutdown', { method: 'POST' }),

  imageProxyUrl: (url: string) => `/api/image-proxy?url=${encodeURIComponent(url)}`,
  videoProxyUrl: (url: string) => `/api/video-proxy?url=${encodeURIComponent(url)}`,
};
