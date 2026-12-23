import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BridgeSettings,
  BridgeState,
  GenerationJob,
  LogEntry,
  VisualCritique,
} from '../shared/types.ts';
import { isValidSafeId, resolveSafeChildPath } from './security.ts';

const MAX_LOGS = 300;
const MAX_JOBS = 1000;

/** Settings reset with a temporary disk, so relay deployments can pin the starting mode in the environment. */
function defaultExecutionMode(): BridgeSettings['executionMode'] {
  const raw = process.env.DEFAULT_EXECUTION_MODE?.trim();
  return raw === 'worker_relay' || raw === 'dom_fallback' ? raw : 'plugin_call';
}

export function createDefaultSettings(detectedGeneratorUrl?: string): BridgeSettings {
  const url =
    process.env.PERCHANCE_GENERATOR_URL?.trim() ||
    detectedGeneratorUrl ||
    'https://perchance.org/ai-character-chat';

  return {
    profileName: 'WaifApp (AiChat WhatsApp Theme v41)',
    perchanceUrl: url,
    executionMode: defaultExecutionMode(),
    // Exact WaifApp default: -1 random until first photo pins chat seed (waChatStartSeed).
    imageSeed: -1,
    seedPolicy: 'fixed_chat',
    pinFirstSeed: true,
    // Exact WaifApp snapshot fallback (index.html line 10790).
    defaultLegacyStyleId: '@dollTuned',
    // Preserved for snapshot compatibility (FLUX backend ignores negativePrompt per PRESETS.md).
    sendNegativePrompt: true,
    maxPromptChars: 4000,
    render: {
      orientation: 'auto',
      enhancement: 'none',
      upscale: 1,
      removeBackground: false,
      guidanceScale: null,
    },
    policy: {
      baseAppearanceLock: true,
      baseAppearanceCloseUp: true,
      // Exact WaifApp snapshot default: opt-in (false).
      anatomyGuard: false,
      handFixWording: false,
      dollLookModeration: true,
      poseReference: true,
      moodInImages: true,
      hideNameInImages: false,
      composition: 'standard',
      povShowBody: true,
      povKeepNude: false,
    },
    character: {
      name: 'character',
      imagePromptPrefix: '@dollTuned',
      imagePromptSuffix: '@dollTuned',
      imagePromptSufNeg: '',
      imagePromptTriggers: '',
      imagePromptGuidance: '',
      imagePromptOptions: '',
      imageStyleId: '',
      baseAppearance: '',
      activeOutfit: '',
      appearanceNotes: '',
    },
    retries: 1,
    retryBackoffMs: 2500,
    requestTimeoutMs: 120000,
    navigationTimeoutMs: 60000,
    defaultPoseRefText: '',
    defaultMoodLabel: '',
    defaultMoodIntensity: 3,
    selectors: {
      generatorIframe: 'iframe#outputIframeEl, iframe[src*="perchance.org"]',
      pluginIframe: 'iframe[src*="text-to-image"], iframe[src*="image-generation"]',
      promptInput: 'textarea[data-name="prompt"], textarea[placeholder*="prompt" i], textarea',
      negativePromptInput:
        'textarea[data-name="negativePrompt"], input[data-name="negativePrompt"], textarea[placeholder*="negative" i]',
      seedInput: 'input[data-name="seed"], input[placeholder*="seed" i]',
      guidanceInput: 'input[data-name="guidanceScale"], input[name*="guidance" i]',
      shapeSelect: 'select[data-name="shape"], select[name*="shape" i], select[name*="resolution" i]',
      generateButton: 'button#generateButtonEl, button:has-text("generate")',
      imageOutput: 'img[src^="data:image/"], img[src^="blob:"], img.wa-generated-image, #outputEl img',
      errorOutput: '.error, [data-role="error"]',
    },
    customPluginOptions: {},
    presetOverrides: {},
    updatedAt: new Date().toISOString(),
  };
}

export class BridgeStore {
  public readonly dataDir: string;
  public readonly imagesDir: string;
  private readonly statePath: string;
  private readonly detectedGeneratorUrl?: string;
  private state: BridgeState;

  constructor(dataDir?: string, detectedGeneratorUrl?: string) {
    this.dataDir = path.resolve(dataDir || process.env.DATA_DIR || './data');
    this.imagesDir = path.join(this.dataDir, 'images');
    this.statePath = path.join(this.dataDir, 'bridge-state.json');
    this.detectedGeneratorUrl = detectedGeneratorUrl;
    fs.mkdirSync(this.imagesDir, { recursive: true });
    this.state = this.loadState();
  }

  private loadState(): BridgeState {
    const defaults = createDefaultSettings(this.detectedGeneratorUrl);
    if (!fs.existsSync(this.statePath)) {
      return {
        version: 1,
        settings: defaults,
        jobs: [],
        logs: [],
      };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as Partial<BridgeState>;
      return {
        version: 1,
        settings: {
          ...defaults,
          ...(parsed.settings || {}),
          render: { ...defaults.render, ...(parsed.settings?.render || {}) },
          policy: { ...defaults.policy, ...(parsed.settings?.policy || {}) },
          character: { ...defaults.character, ...(parsed.settings?.character || {}) },
          selectors: { ...defaults.selectors, ...(parsed.settings?.selectors || {}) },
          customPluginOptions: parsed.settings?.customPluginOptions || {},
          presetOverrides: parsed.settings?.presetOverrides || {},
        },
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      };
    } catch {
      return {
        version: 1,
        settings: defaults,
        jobs: [],
        logs: [],
      };
    }
  }

  private persist(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.statePath);
  }

  public getSettings(): BridgeSettings {
    return structuredClone(this.state.settings);
  }

  public updateSettings(patch: Partial<BridgeSettings>): BridgeSettings {
    const cur = this.state.settings;
    const next: BridgeSettings = {
      ...cur,
      ...patch,
      render: { ...cur.render, ...(patch.render || {}) },
      policy: { ...cur.policy, ...(patch.policy || {}) },
      character: { ...cur.character, ...(patch.character || {}) },
      selectors: { ...cur.selectors, ...(patch.selectors || {}) },
      customPluginOptions:
        patch.customPluginOptions !== undefined ? patch.customPluginOptions : cur.customPluginOptions,
      presetOverrides:
        patch.presetOverrides !== undefined ? patch.presetOverrides : cur.presetOverrides,
      updatedAt: new Date().toISOString(),
    };
    this.state.settings = next;
    this.persist();
    return this.getSettings();
  }

  public pinSeedIfUnset(seed: number): boolean {
    if (!this.state.settings.pinFirstSeed) return false;
    if (this.state.settings.imageSeed >= 0) return false;
    if (!Number.isSafeInteger(seed) || seed < 0) return false;
    this.state.settings.imageSeed = seed;
    this.state.settings.updatedAt = new Date().toISOString();
    this.persist();
    return true;
  }

  public addJob(job: GenerationJob): GenerationJob {
    this.state.jobs.unshift(job);
    if (this.state.jobs.length > MAX_JOBS) {
      this.state.jobs = this.state.jobs.slice(0, MAX_JOBS);
    }
    this.persist();
    return structuredClone(job);
  }

  public updateJob(jobId: string, patch: Partial<GenerationJob>): GenerationJob | null {
    const idx = this.state.jobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return null;
    const updated: GenerationJob = { ...this.state.jobs[idx], ...patch };
    this.state.jobs[idx] = updated;
    this.persist();
    return structuredClone(updated);
  }

  public getJob(jobId: string): GenerationJob | null {
    const found = this.state.jobs.find((j) => j.id === jobId);
    return found ? structuredClone(found) : null;
  }

  public getJobByImageId(imageId: string): GenerationJob | null {
    const found = this.state.jobs.find((j) => j.imageId === imageId);
    return found ? structuredClone(found) : null;
  }

  public listJobs(filters?: {
    status?: string;
    experimentTag?: string;
    batchId?: string;
    poseId?: string;
    query?: string;
    limit?: number;
    offset?: number;
  }): { jobs: GenerationJob[]; total: number } {
    let items = this.state.jobs;
    if (filters?.status && filters.status !== 'all') {
      items = items.filter((j) => j.status === filters.status);
    }
    if (filters?.experimentTag) {
      const tag = filters.experimentTag.toLowerCase();
      items = items.filter((j) => j.experimentTag.toLowerCase().includes(tag));
    }
    if (filters?.batchId) {
      items = items.filter((j) => j.batchId === filters.batchId);
    }
    if (filters?.poseId) {
      const pid = filters.poseId.toLowerCase();
      items = items.filter((j) => (j.poseId || '').toLowerCase() === pid);
    }
    if (filters?.query) {
      const q = filters.query.toLowerCase();
      items = items.filter(
        (j) =>
          j.requestedPrompt.toLowerCase().includes(q) ||
          j.constructedPrompt.toLowerCase().includes(q) ||
          j.experimentTag.toLowerCase().includes(q) ||
          (j.poseId || '').toLowerCase().includes(q) ||
          (j.resolvedStyleId || '').toLowerCase().includes(q) ||
          j.id.toLowerCase().includes(q) ||
          String(j.seed).includes(q),
      );
    }
    const total = items.length;
    const offset = Math.max(0, filters?.offset ?? 0);
    const limit = Math.min(200, Math.max(1, filters?.limit ?? 50));
    return {
      jobs: structuredClone(items.slice(offset, offset + limit)),
      total,
    };
  }

  public saveCritique(jobId: string, critique: VisualCritique): GenerationJob | null {
    return this.updateJob(jobId, { critique });
  }

  public deleteJob(jobId: string): boolean {
    const idx = this.state.jobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return false;
    const [removed] = this.state.jobs.splice(idx, 1);
    if (removed?.imageId && isValidSafeId(removed.imageId)) {
      this.deleteImageFiles(removed.imageId);
    }
    this.persist();
    return true;
  }

  public saveImage(imageId: string, buffer: Buffer, mimeType: string): { path: string; sizeBytes: number } {
    if (!isValidSafeId(imageId)) throw new Error('Invalid image ID format.');
    const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png';
    const targetPath = resolveSafeChildPath(this.imagesDir, `${imageId}.${ext}`);
    fs.mkdirSync(this.imagesDir, { recursive: true });
    fs.writeFileSync(targetPath, buffer);
    return { path: targetPath, sizeBytes: buffer.byteLength };
  }

  public readImage(imageId: string): { buffer: Buffer; mimeType: string; filePath: string } | null {
    if (!isValidSafeId(imageId)) return null;
    for (const [ext, mime] of [
      ['jpg', 'image/jpeg'],
      ['png', 'image/png'],
      ['webp', 'image/webp'],
    ] as const) {
      const target = resolveSafeChildPath(this.imagesDir, `${imageId}.${ext}`);
      if (fs.existsSync(target)) {
        return { buffer: fs.readFileSync(target), mimeType: mime, filePath: target };
      }
    }
    return null;
  }

  private deleteImageFiles(imageId: string): void {
    for (const ext of ['png', 'jpg', 'webp']) {
      try {
        const target = resolveSafeChildPath(this.imagesDir, `${imageId}.${ext}`);
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {
        // Ignore cleanup errors.
      }
    }
  }

  public log(
    level: 'info' | 'warn' | 'error',
    scope: string,
    message: string,
    details?: Record<string, unknown>,
  ): LogEntry {
    const entry: LogEntry = {
      id: `log_${crypto.randomUUID().slice(0, 10)}`,
      timestamp: new Date().toISOString(),
      level,
      scope,
      message,
      details,
    };
    this.state.logs.unshift(entry);
    if (this.state.logs.length > MAX_LOGS) {
      this.state.logs = this.state.logs.slice(0, MAX_LOGS);
    }
    this.persist();
    console.log(JSON.stringify({ level, scope, message, details, ts: entry.timestamp }));
    return entry;
  }

  /** Console-only structured log for frequent events, so they never push out saved log entries. */
  public trace(level: 'info' | 'warn', scope: string, message: string, details?: Record<string, unknown>): void {
    console.log(JSON.stringify({ level, scope, message, details, ts: new Date().toISOString() }));
  }

  /** True on a Render instance with no disk mounted at the data directory: files vanish on every restart. */
  public isStorageTemporary(): boolean {
    if (!process.env.RENDER) return false;
    try {
      return fs.statSync(this.dataDir).dev === fs.statSync(process.cwd()).dev;
    } catch {
      return false;
    }
  }

  public getLogs(limit = 100): LogEntry[] {
    return structuredClone(this.state.logs.slice(0, Math.min(MAX_LOGS, Math.max(1, limit))));
  }

  public getStorageStats() {
    let totalImages = 0;
    try {
      totalImages = fs.readdirSync(this.imagesDir).filter((f) => /\.(png|jpg|webp)$/i.test(f)).length;
    } catch {
      totalImages = 0;
    }
    return {
      dataDir: this.dataDir,
      totalJobs: this.state.jobs.length,
      completedJobs: this.state.jobs.filter((j) => j.status === 'completed').length,
      failedJobs: this.state.jobs.filter((j) => j.status === 'failed').length,
      cancelledJobs: this.state.jobs.filter((j) => j.status === 'cancelled').length,
      totalImages,
    };
  }
}
