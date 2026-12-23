import type {
  ApiKeySummary,
  AssembledPromptResult,
  AuthStatusResponse,
  BridgeSettings,
  BrowserHealthStatus,
  EnhancementDef,
  EnhancementId,
  GenerateRequestInput,
  GenerationJob,
  HealthResponse,
  ImageStyleDef,
  LegacyStyleDef,
  LogEntry,
  PicModeDef,
  PoseRegistryEntry,
  SnapshotManifest,
  VariationBatchInput,
  VisualCritique,
  WorkerRelaySummary,
} from '../../shared/types.ts';

export interface SnapshotPayload {
  manifest: SnapshotManifest;
  legacyStyles: Record<string, LegacyStyleDef>;
  picModes: PicModeDef[];
  imageStyles: ImageStyleDef[];
  enhancements: Record<EnhancementId, EnhancementDef>;
  bodyProfiles: Record<string, unknown>;
}

// Keep optional Bearer token strictly in JS memory (never localStorage/sessionStorage);
// normal page refreshes stay signed in via the server-set HttpOnly session cookie.
let memoryToken: string | null = null;

export function setMemoryAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getMemoryAuthToken(): string | null {
  return memoryToken;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {});
  if (!headers.has('Content-Type') && init?.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const resp = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  const text = await resp.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || `HTTP ${resp.status}` };
  }
  if (!resp.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${resp.status})`;
    const err = new Error(errMsg) as Error & { status?: number; payload?: unknown };
    err.status = resp.status;
    err.payload = data;
    throw err;
  }
  return data as T;
}

export const api = {
  getHealth: () => request<HealthResponse>('/health'),
  getAuthStatus: () => request<AuthStatusResponse>('/api/auth/status'),
  setupAdmin: (passcode: string) =>
    request<{ sessionToken: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  login: (passcode: string) =>
    request<{ sessionToken: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  rotatePasscode: (currentPasscode: string, newPasscode: string) =>
    request<{ ok: boolean; sessionToken: string | null }>('/api/auth/rotate-passcode', {
      method: 'POST',
      body: JSON.stringify({ currentPasscode, newPasscode }),
    }),
  listApiKeys: () => request<{ keys: ApiKeySummary[] }>('/api/auth/keys'),
  createApiKey: (label: string) =>
    request<{ key: ApiKeySummary; rawToken: string }>('/api/auth/keys', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  revokeApiKey: (id: string) =>
    request<{ ok: boolean }>(`/api/auth/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listWorkerTokens: () => request<{ tokens: ApiKeySummary[] }>('/api/auth/worker-tokens'),
  createWorkerToken: (label: string) =>
    request<{ key: ApiKeySummary; rawToken: string }>('/api/auth/worker-tokens', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  revokeWorkerToken: (id: string) =>
    request<{ ok: boolean }>(`/api/auth/worker-tokens/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getWorkerStatus: () => request<WorkerRelaySummary & { executionMode: BridgeSettings['executionMode'] }>('/api/worker/status'),

  getSnapshot: () => request<SnapshotPayload>('/api/snapshot'),
  listPoses: (params?: { family?: string; status?: string; query?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.family) qs.set('family', params.family);
    if (params?.status) qs.set('status', params.status);
    if (params?.query) qs.set('query', params.query);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    return request<{ total: number; poses: PoseRegistryEntry[]; families: string[] }>(
      `/api/poses?${qs.toString()}`,
    );
  },

  getSettings: () => request<BridgeSettings>('/api/settings'),
  updateSettings: (patch: Partial<BridgeSettings>) =>
    request<BridgeSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  exportTemplate: () => request<Record<string, unknown>>('/api/template/export'),
  importTemplate: (template: Record<string, unknown>) =>
    request<{ notes: string[]; settings: BridgeSettings }>('/api/template/import', {
      method: 'POST',
      body: JSON.stringify(template),
    }),

  previewPrompt: (input: Partial<GenerateRequestInput> & { prompt: string }) =>
    request<AssembledPromptResult>('/api/prompt/preview', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  generateSingle: (input: GenerateRequestInput & { waitForResult?: boolean }) =>
    request<GenerationJob>('/api/generate', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  generateVariations: (input: VariationBatchInput & { waitForResult?: boolean }) =>
    request<{ batchId: string; jobs: GenerationJob[] }>('/api/variations', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listJobs: (params?: {
    status?: string;
    experimentTag?: string;
    batchId?: string;
    poseId?: string;
    query?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.experimentTag) qs.set('experimentTag', params.experimentTag);
    if (params?.batchId) qs.set('batchId', params.batchId);
    if (params?.poseId) qs.set('poseId', params.poseId);
    if (params?.query) qs.set('query', params.query);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    return request<{ total: number; jobs: GenerationJob[] }>(`/api/jobs?${qs.toString()}`);
  },

  cancelJob: (id: string) =>
    request<{ cancelled: boolean; job: GenerationJob }>(`/api/jobs/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    }),

  deleteJob: (id: string) =>
    request<{ ok: boolean }>(`/api/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  saveCritique: (id: string, critique: Omit<VisualCritique, 'updatedAt'>) =>
    request<GenerationJob>(`/api/jobs/${encodeURIComponent(id)}/critique`, {
      method: 'PUT',
      body: JSON.stringify(critique),
    }),

  checkBrowser: () => request<BrowserHealthStatus>('/api/browser/check', { method: 'POST' }),
  resetBrowser: () => request<BrowserHealthStatus>('/api/browser/reset', { method: 'POST' }),
  getLogs: (limit = 100) => request<{ logs: LogEntry[] }>(`/api/logs?limit=${limit}`),

  callMcpRpc: async (method: string, params?: Record<string, unknown>) => {
    const resp = await fetch('/api/mcp/test', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(memoryToken ? { Authorization: `Bearer ${memoryToken}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        ...(params ? { params } : {}),
      }),
    });
    const text = await resp.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
    return { status: resp.status, ok: resp.ok, body: parsed };
  },
};
