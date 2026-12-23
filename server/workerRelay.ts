import crypto from 'node:crypto';
import type {
  GenerateRequestInput,
  GenerationJob,
  JobSource,
  VariationBatchInput,
  WorkerCharacterSummary,
  WorkerConnectionState,
  WorkerDeviceStatus,
  WorkerDispatchJob,
  WorkerRelaySummary,
  WorkerThreadSummary,
} from '../shared/types.ts';
import type { BridgeStore } from './store.ts';
import { assembleWaifappRequest } from './waifappAssembler.ts';
import type { LoadedWaifappSnapshot } from './waifappLoader.ts';

const WORKER_STALE_MS = 60_000; // Consider offline if no heartbeat/poll in 60s
const WORKER_OFFLINE_MS = 5 * 60_000; // Silent this long: offline rather than stale
const STALE_SWEEP_MS = 15_000;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB decoded image cap
const DEFAULT_LONG_POLL_MS = 20_000;

interface RegisteredWorker {
  workerId: string;
  deviceLabel: string;
  keyId: string;
  busy: boolean;
  currentJobId: string | null;
  previewReady: boolean;
  pluginReady: boolean;
  upscaleReady: boolean;
  activeThreadId: number | string | null;
  threads: WorkerThreadSummary[];
  characters: WorkerCharacterSummary[];
  lastHeartbeatMs: number;
  userAgent: string | null;
  lastError: string | null;
  completedCount: number;
  failedCount: number;
  bridgeVersion: string | null;
  lastLoggedState: WorkerConnectionState;
}

export class WorkerAuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 403,
    public readonly code: string = 'WORKER_OWNERSHIP_DENIED',
  ) {
    super(message);
    this.name = 'WorkerAuthError';
  }
}

interface PendingPollWaiter {
  workerId: string;
  keyId: string;
  resolve: (job: WorkerDispatchJob | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ActiveWorkerJob {
  jobId: string;
  dispatch: WorkerDispatchJob;
  workerId: string;
  keyId: string;
  timeoutTimer: ReturnType<typeof setTimeout>;
}

export interface WorkerResultPayload {
  imageDataUrl: string;
  constructedPrompt?: string;
  negativePrompt?: string;
  seed?: number | string | null;
  guidanceScale?: number | null;
  resolution?: string | null;
  width?: number | null;
  height?: number | null;
  upscale?: 1 | 2 | null;
  removeBackground?: boolean | null;
  warnings?: string[];
  durationMs?: number | null;
}

function parseImageDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string } {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Result imageDataUrl must be a base64-encoded PNG, JPEG, or WEBP data URL.');
  }
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.byteLength < 64) {
    throw new Error('Uploaded image payload is too small to be a valid generated image.');
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error(`Uploaded image exceeds ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB limit.`);
  }
  return { buffer, mimeType };
}

function normalizeResolution(raw: unknown): '512x768' | '768x512' {
  const s = String(raw || '').toLowerCase();
  if (s === '768x512') return '768x512';
  const m = /^(\d+)x(\d+)$/.exec(s);
  if (m && Number(m[1]) > Number(m[2])) return '768x512';
  return '512x768';
}

export class WorkerRelay {
  private readonly store: BridgeStore;
  private readonly snapshot: LoadedWaifappSnapshot;
  private readonly getPublicBaseUrl: () => string;
  private readonly signImageUrl: (imageId: string, baseUrl: string) => string;

  private readonly workers = new Map<string, RegisteredWorker>();
  private readonly pendingQueue: WorkerDispatchJob[] = [];
  private readonly activeJobs = new Map<string, ActiveWorkerJob>();
  private readonly jobOwners = new Map<string, { keyId: string; workerId: string }>(); // jobId -> owning token & workerId
  private readonly pollWaiters: PendingPollWaiter[] = [];
  private readonly jobWaiters = new Map<string, Array<(job: GenerationJob) => void>>();
  private readonly idempotencyMap = new Map<string, string>(); // idempotencyKey -> jobId
  private readonly staleSweep: ReturnType<typeof setInterval>;

  constructor(opts: {
    store: BridgeStore;
    snapshot: LoadedWaifappSnapshot;
    getPublicBaseUrl: () => string;
    signImageUrl: (imageId: string, baseUrl: string) => string;
  }) {
    this.store = opts.store;
    this.snapshot = opts.snapshot;
    this.getPublicBaseUrl = opts.getPublicBaseUrl;
    this.signImageUrl = opts.signImageUrl;
    this.staleSweep = setInterval(() => this.logStateChanges(), STALE_SWEEP_MS);
    this.staleSweep.unref();
  }

  private connectionState(w: RegisteredWorker, now = Date.now()): WorkerConnectionState {
    const silentMs = now - w.lastHeartbeatMs;
    if (silentMs < WORKER_STALE_MS) return w.busy ? 'busy' : 'online';
    return silentMs < WORKER_OFFLINE_MS ? 'stale' : 'offline';
  }

  /** Saves a log entry only when a worker goes stale or offline, not on every check. */
  private logStateChanges(): void {
    for (const w of this.workers.values()) {
      const state = this.connectionState(w);
      if (state === w.lastLoggedState) continue;
      w.lastLoggedState = state;
      if (state !== 'stale' && state !== 'offline') continue;
      this.store.log('warn', 'worker', `Worker marked ${state}`, {
        workerId: w.workerId,
        keyId: w.keyId,
        lastSeenAt: new Date(w.lastHeartbeatMs).toISOString(),
      });
    }
  }

  public getSummary(): WorkerRelaySummary {
    const now = Date.now();
    const list: WorkerDeviceStatus[] = [];
    let onlineCount = 0;
    let busyCount = 0;

    for (const w of this.workers.values()) {
      const state = this.connectionState(w, now);
      const online = state === 'online' || state === 'busy';
      if (online) onlineCount++;
      if (online && w.busy) busyCount++;
      list.push({
        workerId: w.workerId,
        deviceLabel: w.deviceLabel,
        online,
        state,
        bridgeVersion: w.bridgeVersion,
        busy: w.busy,
        currentJobId: w.currentJobId,
        previewReady: w.previewReady,
        pluginReady: w.pluginReady,
        upscaleReady: w.upscaleReady,
        activeThreadId: w.activeThreadId,
        threads: w.threads,
        characters: w.characters,
        lastHeartbeatAt: new Date(w.lastHeartbeatMs).toISOString(),
        userAgent: w.userAgent,
        lastError: w.lastError,
        completedCount: w.completedCount,
        failedCount: w.failedCount,
      });
    }

    list.sort((a, b) => Number(b.online) - Number(a.online) || b.lastHeartbeatAt.localeCompare(a.lastHeartbeatAt));
    return {
      onlineWorkerCount: onlineCount,
      busyWorkerCount: busyCount,
      queuedJobCount: this.pendingQueue.length,
      activeJobCount: this.activeJobs.size,
      workers: list,
    };
  }

  public hasOnlineWorker(): boolean {
    const now = Date.now();
    for (const w of this.workers.values()) {
      if (now - w.lastHeartbeatMs < WORKER_STALE_MS) return true;
    }
    return false;
  }

  public recordHeartbeat(
    auth: { keyId: string; label: string },
    payload: {
      workerId: string;
      deviceLabel?: string;
      busy?: boolean;
      currentJobId?: string | null;
      previewReady?: boolean;
      pluginReady?: boolean;
      upscaleReady?: boolean;
      activeThreadId?: number | string | null;
      threads?: WorkerThreadSummary[];
      characters?: WorkerCharacterSummary[];
      lastError?: string | null;
      userAgent?: string | null;
      bridgeVersion?: string | null;
      reconnectAttempts?: number;
    },
    opts?: { knownBeforeRestart?: boolean },
  ): WorkerDeviceStatus {
    const workerId = String(payload.workerId || auth.keyId).slice(0, 64);
    const existing = this.workers.get(workerId);
    if (existing && existing.keyId !== auth.keyId) {
      throw new WorkerAuthError('Worker ID is already registered to a different device token.');
    }
    const previousState = existing ? this.connectionState(existing) : null;
    const worker: RegisteredWorker = existing || {
      workerId,
      deviceLabel: payload.deviceLabel?.trim().slice(0, 64) || auth.label,
      keyId: auth.keyId,
      busy: false,
      currentJobId: null,
      previewReady: false,
      pluginReady: false,
      upscaleReady: false,
      activeThreadId: null,
      threads: [],
      characters: [],
      lastHeartbeatMs: Date.now(),
      userAgent: null,
      lastError: null,
      completedCount: 0,
      failedCount: 0,
      bridgeVersion: null,
      lastLoggedState: 'online',
    };

    worker.deviceLabel = payload.deviceLabel?.trim().slice(0, 64) || worker.deviceLabel || auth.label;
    worker.lastHeartbeatMs = Date.now();
    if (typeof payload.busy === 'boolean') worker.busy = payload.busy;
    if (payload.currentJobId !== undefined) worker.currentJobId = payload.currentJobId;
    if (typeof payload.previewReady === 'boolean') worker.previewReady = payload.previewReady;
    if (typeof payload.pluginReady === 'boolean') worker.pluginReady = payload.pluginReady;
    if (typeof payload.upscaleReady === 'boolean') worker.upscaleReady = payload.upscaleReady;
    if (payload.activeThreadId !== undefined) worker.activeThreadId = payload.activeThreadId;
    if (Array.isArray(payload.threads)) {
      worker.threads = payload.threads.slice(0, 100).map((t) => ({
        id: t.id,
        title: String(t.title || '').slice(0, 120),
        characterId: t.characterId ?? null,
        characterName: String(t.characterName || '').slice(0, 80),
      }));
    }
    if (Array.isArray(payload.characters)) {
      worker.characters = payload.characters.slice(0, 150).map((c) => ({
        id: c.id,
        name: String(c.name || '').slice(0, 80),
      }));
    }
    if (payload.lastError !== undefined) worker.lastError = payload.lastError ? String(payload.lastError).slice(0, 300) : null;
    if (payload.userAgent !== undefined) worker.userAgent = payload.userAgent ? String(payload.userAgent).slice(0, 180) : null;

    // Sent on every heartbeat by current scripts, so its absence identifies an outdated one.
    worker.bridgeVersion = payload.bridgeVersion?.slice(0, 32) || null;

    this.workers.set(workerId, worker);
    worker.lastLoggedState = this.connectionState(worker);
    const details = {
      workerId,
      keyId: auth.keyId,
      bridgeVersion: worker.bridgeVersion,
      reconnectAttempts: payload.reconnectAttempts ?? 0,
    };
    if (!existing) {
      this.store.log(
        'info',
        'worker',
        opts?.knownBeforeRestart
          ? 'Worker re-registered after a server restart cleared its registration'
          : 'Worker registered',
        details,
      );
    } else if (previousState === 'stale' || previousState === 'offline') {
      this.store.log('info', 'worker', `Worker back online (was ${previousState})`, details);
    } else {
      this.store.trace('info', 'worker', 'Worker heartbeat updated registration', details);
    }
    return this.getSummary().workers.find((w) => w.workerId === workerId)!;
  }

  /** Serial long-poll: wakes immediately if a job arrives, or returns null after waitMs. */
  public pollNextJob(
    auth: { keyId: string; label: string },
    workerId: string,
    waitMs = DEFAULT_LONG_POLL_MS,
    signal?: AbortSignal,
  ): Promise<WorkerDispatchJob | null> {
    const worker = this.workers.get(workerId);
    if (worker && worker.keyId !== auth.keyId) {
      return Promise.reject(new WorkerAuthError('Authenticated device token does not own this workerId.'));
    }
    if (!worker) {
      // Registrations live in memory. After a restart the bridge must send a fresh heartbeat before it can take jobs.
      return Promise.reject(
        new WorkerAuthError('Worker is not registered. Send a heartbeat first.', 409, 'WORKER_NOT_REGISTERED'),
      );
    }
    worker.lastHeartbeatMs = Date.now();

    // Never dispatch a second concurrent job to the same worker tab (serial queue).
    const alreadyActive = [...this.activeJobs.values()].some((aj) => aj.workerId === workerId);
    if (!alreadyActive && this.pendingQueue.length > 0 && !worker.busy) {
      const job = this.pendingQueue.shift()!;
      this.markDispatched(job, workerId, auth.keyId);
      return Promise.resolve(job);
    }

    const boundedWait = Math.min(30_000, Math.max(1_000, Math.floor(waitMs)));
    return new Promise((resolve) => {
      const waiter: PendingPollWaiter = {
        workerId,
        keyId: auth.keyId,
        resolve,
        timer: setTimeout(() => {
          this.removeWaiter(waiter);
          resolve(null);
        }, boundedWait),
      };

      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(waiter.timer);
            this.removeWaiter(waiter);
            resolve(null);
          },
          { once: true },
        );
      }

      this.pollWaiters.push(waiter);
    });
  }

  private removeWaiter(target: PendingPollWaiter): void {
    const idx = this.pollWaiters.indexOf(target);
    if (idx !== -1) this.pollWaiters.splice(idx, 1);
  }

  private markDispatched(dispatch: WorkerDispatchJob, workerId: string, keyId: string): void {
    const worker = this.workers.get(workerId);
    if (worker) {
      worker.busy = true;
      worker.currentJobId = dispatch.jobId;
      worker.lastHeartbeatMs = Date.now();
    }

    const timeoutTimer = setTimeout(() => {
      const active = this.activeJobs.get(dispatch.jobId);
      if (!active) return;
      this.activeJobs.delete(dispatch.jobId);
      if (worker && worker.currentJobId === dispatch.jobId) {
        worker.busy = false;
        worker.currentJobId = null;
        worker.failedCount++;
        worker.lastError = `Timed out waiting for worker response after ${dispatch.timeoutMs}ms.`;
      }
      const failed = this.store.updateJob(dispatch.jobId, {
        status: 'failed',
        errorCode: 'WORKER_TIMEOUT',
        error: `Worker "${worker?.deviceLabel || workerId}" did not finish within ${dispatch.timeoutMs}ms. No automatic retry was sent to protect Perchance quota.`,
        completedAt: new Date().toISOString(),
      });
      this.store.log('error', 'worker', `Worker job ${dispatch.jobId} timed out (no auto-retry).`, { workerId });
      if (failed) this.notifyWaiters(failed);
      this.dispatchIfReady();
    }, dispatch.timeoutMs);

    this.activeJobs.set(dispatch.jobId, { jobId: dispatch.jobId, dispatch, workerId, keyId, timeoutTimer });
    this.jobOwners.set(dispatch.jobId, { keyId, workerId });
    this.store.updateJob(dispatch.jobId, {
      status: 'running',
      startedAt: new Date().toISOString(),
      attempts: 1,
      engineUsed: `worker_relay:${worker?.deviceLabel || workerId}`,
    });
    this.store.log('info', 'worker', `Dispatched job ${dispatch.jobId} to worker ${workerId}`, { keyId });
  }

  private dispatchIfReady(): void {
    if (this.pendingQueue.length === 0 || this.pollWaiters.length === 0) return;
    for (let i = 0; i < this.pollWaiters.length && this.pendingQueue.length > 0; i++) {
      const waiter = this.pollWaiters[i];
      const alreadyActive = [...this.activeJobs.values()].some((aj) => aj.workerId === waiter.workerId);
      const worker = this.workers.get(waiter.workerId);
      if (alreadyActive || worker?.busy) continue;

      this.pollWaiters.splice(i, 1);
      clearTimeout(waiter.timer);
      const job = this.pendingQueue.shift()!;
      this.markDispatched(job, waiter.workerId, waiter.keyId);
      waiter.resolve(job);
      i--;
    }
  }

  private notifyWaiters(job: GenerationJob): void {
    const list = this.jobWaiters.get(job.id);
    if (!list?.length) return;
    this.jobWaiters.delete(job.id);
    for (const resolve of list) resolve(job);
  }

  public waitForJob(jobId: string): Promise<GenerationJob> {
    const cur = this.store.getJob(jobId);
    if (cur && ['completed', 'failed', 'cancelled'].includes(cur.status)) {
      return Promise.resolve(cur);
    }
    return new Promise((resolve) => {
      const list = this.jobWaiters.get(jobId) || [];
      list.push(resolve);
      this.jobWaiters.set(jobId, list);
    });
  }

  public enqueueSingle(input: GenerateRequestInput, source: JobSource = 'mcp'): GenerationJob {
    // Duplicate-request idempotency protection (never double-spend Perchance quota).
    const idemKey = input.idempotencyKey?.trim() || null;
    if (idemKey) {
      const existingJobId = this.idempotencyMap.get(idemKey);
      if (existingJobId) {
        const existing = this.store.getJob(existingJobId);
        if (existing) {
          this.store.log('info', 'worker', `Deduplicated repeat request for idempotencyKey "${idemKey}" -> ${existing.id}`);
          return existing;
        }
      }
    }

    const settings = this.store.getSettings();
    const assembled = assembleWaifappRequest(input, settings, this.snapshot);
    const jobId = `job_${crypto.randomUUID().slice(0, 12)}`;
    const hasWorker = this.hasOnlineWorker();
    const timeoutMs = Math.max(30_000, Math.min(300_000, settings.requestTimeoutMs || 150_000));

    // Note: maxAttempts is strictly 1 in worker_relay mode — NEVER silently retry Perchance quota.
    const job: GenerationJob = {
      id: jobId,
      batchId: input.batchId || null,
      status: hasWorker ? 'queued' : 'failed',
      source: input.source || source,
      experimentTag: input.experimentTag?.trim() || 'worker-relay',
      poseId: input.poseId?.trim() || null,
      requestedPrompt: input.prompt,
      constructedPrompt: assembled.options.prompt,
      negativePrompt: assembled.options.negativePrompt,
      seed: assembled.resolvedSeedNumeric,
      seedPayload: input.seed !== undefined ? (input.seed === 0 ? '0' : input.seed) : assembled.options.seed,
      seedWasRandom: input.seed === undefined ? assembled.seedWasRandom : input.seed === -1,
      resolution: assembled.options.resolution,
      nativeSize: assembled.nativeSize,
      outputSize: assembled.outputSize,
      upscale: input.upscale ?? settings.render.upscale,
      guidanceScale: input.guidanceScale ?? assembled.options.guidanceScale,
      removeBackground: input.removeBackground ?? assembled.options.removeBackground,
      resolvedStyleId: assembled.resolvedStyleId,
      enhancement: assembled.enhancement,
      handFixWording: assembled.handFixApplied,
      anatomyGuard: assembled.anatomyGuardApplied,
      closeUpActive: assembled.closeUpActive,
      variationLabel: input.variationLabel || null,
      warnings: hasWorker
        ? ['Queued for open Perchance browser worker. Seed, guidance, resolution, and removeBackground tokens are advisory where chat settings take precedence; actual applied values and warnings are returned on completion.']
        : assembled.warnings,
      assemblyDetails: {
        prefixUsed: assembled.prefixUsed,
        suffixUsed: assembled.suffixUsed,
        triggersMatched: assembled.triggersMatched,
        moodClause: assembled.moodClause,
        poseRefClause: assembled.poseRefClause,
        appearanceAffixes: assembled.appearanceAffixes,
        charCount: assembled.charCount,
        wasMiddleTrimmed: assembled.wasMiddleTrimmed,
        dollModerationApplied: assembled.dollModerationApplied,
        lowerWaistCloseUp: assembled.lowerWaistCloseUp,
      },
      imageId: null,
      imageMimeType: null,
      imageSizeBytes: null,
      imageWidth: null,
      imageHeight: null,
      imageUrl: null,
      signedImageUrl: null,
      error: hasWorker
        ? null
        : 'No Perchance browser worker is currently online. Open your Perchance generator on Android, enable the MCP Bridge toggle, and confirm it shows Connected.',
      errorCode: hasWorker ? null : 'WORKER_OFFLINE',
      attempts: 0,
      maxAttempts: 1, // Strict no-silent-retry policy to protect Perchance quota.
      engineUsed: 'worker_relay:pending',
      durationMs: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: hasWorker ? null : new Date().toISOString(),
      critique: null,
    };

    const stored = this.store.addJob(job);
    if (idemKey) {
      this.idempotencyMap.set(idemKey, jobId);
    }

    if (!hasWorker) {
      this.store.log('warn', 'worker', `Rejected job ${jobId}: no online Perchance browser worker.`);
      return stored;
    }

    const dispatch: WorkerDispatchJob = {
      jobId,
      idempotencyKey: idemKey,
      prompt: input.prompt,
      characterId: input.characterId ?? null,
      characterName: input.characterName ?? null,
      threadId: input.threadId ?? null,
      seed: input.seed !== undefined ? input.seed : null,
      guidanceScale: input.guidanceScale !== undefined ? input.guidanceScale : null,
      resolution: input.resolution ?? null,
      orientation: input.orientation ?? null,
      upscale: input.upscale ?? null,
      removeBackground: input.removeBackground ?? null,
      timeoutMs,
      createdAt: stored.createdAt,
    };

    this.pendingQueue.push(dispatch);
    this.store.log('info', 'worker', `Queued worker job ${jobId}`, {
      source: stored.source,
      characterId: dispatch.characterId,
      threadId: dispatch.threadId,
      seed: dispatch.seed,
      idempotencyKey: idemKey,
    });
    this.dispatchIfReady();
    return this.store.getJob(jobId) || stored;
  }

  public async generateSingleAndWait(input: GenerateRequestInput, source: JobSource = 'mcp'): Promise<GenerationJob> {
    const job = this.enqueueSingle(input, source);
    if (['completed', 'failed', 'cancelled'].includes(job.status)) return job;
    return this.waitForJob(job.id);
  }

  public enqueueBatch(input: VariationBatchInput, source: JobSource = 'mcp'): { batchId: string; jobs: GenerationJob[] } {
    const batchId = `batch_${crypto.randomUUID().slice(0, 10)}`;
    const count = Math.min(6, Math.max(1, Math.floor(input.count || 2)));
    const jobs: GenerationJob[] = [];
    const baseSeed = typeof input.baseSeed === 'number' && input.baseSeed >= 0 ? input.baseSeed : 295839067;

    for (let i = 0; i < count; i++) {
      const common: GenerateRequestInput = {
        prompt: input.prompt,
        experimentTag: input.experimentTag || `worker:${input.strategy}`,
        poseId: input.poseId,
        characterId: input.characterId,
        characterName: input.characterName,
        threadId: input.threadId,
        upscale: input.upscale,
        batchId,
        source,
      };
      if (input.strategy === 'seed_sweep') {
        const seed = input.seeds?.[i] ?? baseSeed + i * 1013;
        jobs.push(this.enqueueSingle({ ...common, seed, variationLabel: `seed:${seed}` }, source));
      } else if (input.strategy === 'guidance_sweep') {
        const gs = input.guidanceValues?.[i] ?? [5, 7, 10, 12, 15, 18][i % 6];
        jobs.push(this.enqueueSingle({ ...common, seed: baseSeed, guidanceScale: gs, variationLabel: `guidance:${gs}` }, source));
      } else if (input.strategy === 'resolution_compare') {
        const res = input.resolutions?.[i] ?? (i % 2 === 0 ? '512x768' : '768x512');
        jobs.push(this.enqueueSingle({ ...common, seed: baseSeed, resolution: res, variationLabel: `res:${res}` }, source));
      } else {
        const variantPrompt = input.promptVariants?.[i] ?? input.prompt;
        jobs.push(this.enqueueSingle({ ...common, seed: baseSeed, prompt: variantPrompt, variationLabel: `variant:${i + 1}` }, source));
      }
    }
    return { batchId, jobs };
  }

  public async generateBatchAndWait(input: VariationBatchInput, source: JobSource = 'mcp'): Promise<{ batchId: string; jobs: GenerationJob[] }> {
    const { batchId, jobs } = this.enqueueBatch(input, source);
    const finished = await Promise.all(jobs.map((j) => this.waitForJob(j.id)));
    return { batchId, jobs: finished };
  }

  public completeJob(
    jobId: string,
    auth: { keyId: string; label: string },
    suppliedWorkerId: string | null | undefined,
    payload: WorkerResultPayload,
  ): GenerationJob {
    const existing = this.store.getJob(jobId);
    if (!existing) throw new Error('Job not found.');

    const owner = this.activeJobs.get(jobId) || this.jobOwners.get(jobId);
    if (!owner) {
      throw new WorkerAuthError('Job is not assigned to this device token.');
    }
    if (owner.keyId !== auth.keyId) {
      throw new WorkerAuthError('Authenticated device token does not own this job.');
    }
    if (suppliedWorkerId && suppliedWorkerId !== owner.workerId) {
      throw new WorkerAuthError('Supplied workerId does not match the worker assigned to this job.');
    }
    const workerId = owner.workerId;

    if (existing.status === 'cancelled') {
      throw new Error('Job was already cancelled.');
    }
    if (existing.status === 'completed') {
      return existing; // Idempotent upload protection.
    }

    const { buffer, mimeType } = parseImageDataUrl(payload.imageDataUrl);
    const imageId = `img_${crypto.randomUUID().slice(0, 12)}`;
    const saved = this.store.saveImage(imageId, buffer, mimeType);
    const baseUrl = this.getPublicBaseUrl();
    const signedImageUrl = this.signImageUrl(imageId, baseUrl);

    const active = this.activeJobs.get(jobId);
    if (active) {
      clearTimeout(active.timeoutTimer);
      this.activeJobs.delete(jobId);
    }

    const worker = this.workers.get(workerId);
    if (worker) {
      if (worker.currentJobId === jobId) {
        worker.busy = false;
        worker.currentJobId = null;
      }
      worker.completedCount++;
      worker.lastError = null;
      worker.lastHeartbeatMs = Date.now();
    }

    const actualSeedRaw = payload.seed;
    const actualSeedNum =
      actualSeedRaw !== null && actualSeedRaw !== undefined && /^\d+$/.test(String(actualSeedRaw))
        ? Number(actualSeedRaw)
        : existing.seed;
    const actualSeedPayload =
      actualSeedRaw === 0 || actualSeedRaw === '0' ? '0' : actualSeedRaw ?? existing.seedPayload;
    const actualRes = normalizeResolution(payload.resolution || existing.resolution);
    const actualUpscale: 1 | 2 = payload.upscale === 2 ? 2 : existing.upscale;
    const [nw, nh] = actualRes.split('x').map(Number) as [number, number];

    const updated = this.store.updateJob(jobId, {
      status: 'completed',
      constructedPrompt:
        typeof payload.constructedPrompt === 'string' && payload.constructedPrompt.trim()
          ? payload.constructedPrompt
          : existing.constructedPrompt,
      negativePrompt:
        typeof payload.negativePrompt === 'string' ? payload.negativePrompt : existing.negativePrompt,
      seed: actualSeedNum,
      seedPayload: actualSeedPayload,
      guidanceScale:
        typeof payload.guidanceScale === 'number' && Number.isFinite(payload.guidanceScale)
          ? payload.guidanceScale
          : existing.guidanceScale,
      resolution: actualRes,
      nativeSize: [nw, nh],
      outputSize: [payload.width || nw * actualUpscale, payload.height || nh * actualUpscale],
      upscale: actualUpscale,
      removeBackground:
        typeof payload.removeBackground === 'boolean' ? payload.removeBackground : existing.removeBackground,
      warnings: Array.isArray(payload.warnings) ? payload.warnings.map(String) : existing.warnings,
      imageId,
      imageMimeType: mimeType,
      imageSizeBytes: saved.sizeBytes,
      imageWidth: payload.width ?? null,
      imageHeight: payload.height ?? null,
      imageUrl: `/api/images/${imageId}`,
      signedImageUrl,
      engineUsed: `worker_relay:${worker?.deviceLabel || workerId}`,
      durationMs:
        typeof payload.durationMs === 'number' && Number.isFinite(payload.durationMs)
          ? payload.durationMs
          : existing.startedAt
            ? Date.now() - Date.parse(existing.startedAt)
            : null,
      completedAt: new Date().toISOString(),
      error: null,
      errorCode: null,
    })!;

    this.store.log('info', 'worker', `Completed worker job ${jobId}`, {
      workerId,
      imageId,
      sizeBytes: saved.sizeBytes,
      dimensions: `${payload.width ?? '?'}x${payload.height ?? '?'}`,
      seed: actualSeedPayload,
    });
    this.notifyWaiters(updated);
    this.dispatchIfReady();
    return updated;
  }

  public failJob(
    jobId: string,
    auth: { keyId: string; label: string },
    suppliedWorkerId: string | null | undefined,
    errorCode: string,
    errorMessage: string,
  ): GenerationJob {
    const existing = this.store.getJob(jobId);
    if (!existing) throw new Error('Job not found.');

    const owner = this.activeJobs.get(jobId) || this.jobOwners.get(jobId);
    if (!owner) {
      throw new WorkerAuthError('Job is not assigned to this device token.');
    }
    if (owner.keyId !== auth.keyId) {
      throw new WorkerAuthError('Authenticated device token does not own this job.');
    }
    if (suppliedWorkerId && suppliedWorkerId !== owner.workerId) {
      throw new WorkerAuthError('Supplied workerId does not match the worker assigned to this job.');
    }
    const workerId = owner.workerId;

    if (['completed', 'cancelled'].includes(existing.status)) return existing;

    const active = this.activeJobs.get(jobId);
    if (active) {
      clearTimeout(active.timeoutTimer);
      this.activeJobs.delete(jobId);
    }

    const worker = this.workers.get(workerId);
    if (worker) {
      if (worker.currentJobId === jobId) {
        worker.busy = false;
        worker.currentJobId = null;
      }
      worker.failedCount++;
      worker.lastError = String(errorMessage || errorCode).slice(0, 300);
      worker.lastHeartbeatMs = Date.now();
    }

    const updated = this.store.updateJob(jobId, {
      status: 'failed',
      errorCode: String(errorCode || 'WORKER_ERROR').slice(0, 64),
      error: String(errorMessage || 'Worker reported a generation error.').slice(0, 1000),
      completedAt: new Date().toISOString(),
    })!;

    this.store.log('error', 'worker', `Worker job ${jobId} failed (no auto-retry).`, {
      workerId,
      errorCode: updated.errorCode,
      error: updated.error,
    });
    this.notifyWaiters(updated);
    this.dispatchIfReady();
    return updated;
  }

  public cancelJob(jobId: string): { cancelled: boolean; job: GenerationJob | null } {
    const qIdx = this.pendingQueue.findIndex((j) => j.jobId === jobId);
    if (qIdx !== -1) {
      this.pendingQueue.splice(qIdx, 1);
    }
    const active = this.activeJobs.get(jobId);
    if (active) {
      clearTimeout(active.timeoutTimer);
      this.activeJobs.delete(jobId);
      const worker = this.workers.get(active.workerId);
      if (worker && worker.currentJobId === jobId) {
        worker.busy = false;
        worker.currentJobId = null;
      }
    }
    const existing = this.store.getJob(jobId);
    if (!existing || ['completed', 'failed', 'cancelled'].includes(existing.status)) {
      return { cancelled: false, job: existing };
    }
    const updated = this.store.updateJob(jobId, {
      status: 'cancelled',
      errorCode: 'JOB_CANCELLED',
      error: 'Cancelled by caller.',
      completedAt: new Date().toISOString(),
    });
    if (updated) {
      this.store.log('warn', 'worker', `Cancelled worker job ${jobId}`);
      this.notifyWaiters(updated);
    }
    this.dispatchIfReady();
    return { cancelled: true, job: updated };
  }

  public close(): void {
    clearInterval(this.staleSweep);
    for (const w of this.pollWaiters.splice(0)) {
      clearTimeout(w.timer);
      w.resolve(null);
    }
    for (const active of this.activeJobs.values()) {
      clearTimeout(active.timeoutTimer);
    }
    this.activeJobs.clear();
  }
}
