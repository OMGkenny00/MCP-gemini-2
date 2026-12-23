import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BridgeSettings,
  BrowserHealthStatus,
  GenerateRequestInput,
  GenerationJob,
  JobSource,
  VariationBatchInput,
} from '../shared/types.ts';
import { assembleWaifappRequest } from './waifappAssembler.ts';
import type { LoadedWaifappSnapshot } from './waifappLoader.ts';
import { validatePerchanceUrl } from './security.ts';
import type { BridgeStore } from './store.ts';

interface PlaywrightModule {
  chromium: {
    executablePath?: () => string;
    launchPersistentContext: (userDataDir: string, options: Record<string, unknown>) => Promise<BrowserContextLike>;
  };
}

interface BrowserContextLike {
  pages: () => PageLike[];
  newPage: () => Promise<PageLike>;
  close: () => Promise<void>;
  on: (event: string, listener: () => void) => void;
}

interface FrameLike {
  url: () => string;
  evaluate: <T = unknown, A = unknown>(fn: (arg: A) => T | Promise<T>, arg?: A) => Promise<T>;
  locator: (selector: string) => LocatorLike;
}

interface LocatorLike {
  first: () => LocatorLike;
  count: () => Promise<number>;
  fill: (val: string, opts?: { timeout?: number }) => Promise<void>;
  click: (opts?: { timeout?: number }) => Promise<void>;
  selectOption: (val: string, opts?: { timeout?: number }) => Promise<string[]>;
  getAttribute: (name: string) => Promise<string | null>;
  innerText: () => Promise<string>;
}

interface PageLike {
  url: () => string;
  isClosed: () => boolean;
  goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<unknown>;
  frames: () => FrameLike[];
  mainFrame: () => FrameLike;
  waitForTimeout: (ms: number) => Promise<void>;
  close: () => Promise<void>;
}

interface EngineExecutionResult {
  buffer: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
  engineUsed: string;
}

export class EngineError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(code: string, message: string, retryable = false) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.retryable = retryable;
  }
}

interface QueueEntry {
  jobId: string;
  execute: () => Promise<void>;
}

function findSystemChromium(): string | null {
  const candidates: string[] = [];
  if (process.env.CHROMIUM_EXECUTABLE_PATH?.trim()) {
    candidates.push(process.env.CHROMIUM_EXECUTABLE_PATH.trim());
  }
  if (process.env.CHROME_PATH?.trim()) {
    candidates.push(process.env.CHROME_PATH.trim());
  }
  candidates.push(
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/snap/bin/chromium',
  );

  // Check standard Playwright browser cache directories.
  const cacheRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    '/ms-playwright',
    '/root/.cache/ms-playwright',
  ].filter((p): p is string => Boolean(p && p !== '0'));

  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      const dirs = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && (d.name.startsWith('chromium-') || d.name.startsWith('chromium_headless_shell-')))
        .map((d) => d.name)
        .sort()
        .reverse();
      for (const dir of dirs) {
        candidates.push(
          path.join(root, dir, 'chrome-linux', 'chrome'),
          path.join(root, dir, 'chrome-linux64', 'chrome'),
          path.join(root, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(root, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        );
      }
    } catch {
      // Ignore unreadable cache dirs.
    }
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // Ignore stat errors.
    }
  }
  return null;
}

function parseDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string } {
  const match = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/s.exec(dataUrl.trim());
  if (!match) {
    throw new EngineError('INVALID_IMAGE_DATA', 'Perchance did not return a valid base64 image data URL.');
  }
  const mimeType = match[1].toLowerCase().trim() || 'image/jpeg';
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength < 64) {
    throw new EngineError('EMPTY_IMAGE_DATA', 'Perchance returned an unexpectedly small/empty image payload.');
  }
  return { buffer, mimeType };
}

function readImageDimensionsFromBuffer(buf: Buffer, mimeType: string): { width: number | null; height: number | null } {
  try {
    if (mimeType.includes('png') && buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (mimeType.includes('jpeg') || mimeType.includes('jpg')) {
      let i = 2;
      while (i + 9 < buf.length && buf[i] === 0xff) {
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xc3) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch {
    // Ignore parse errors.
  }
  return { width: null, height: null };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new EngineError('JOB_CANCELLED', 'Generation job was cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new EngineError('JOB_CANCELLED', 'Generation job was cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class PerchanceEngine {
  private readonly store: BridgeStore;
  private readonly snapshot: LoadedWaifappSnapshot;
  private readonly profileDir: string;
  private readonly headless: boolean;
  private readonly maxConcurrency: number;
  private readonly getPublicBaseUrl: () => string;
  private readonly signImageUrl: (imageId: string, baseUrl: string) => string;

  private context: BrowserContextLike | null = null;
  private page: PageLike | null = null;
  private currentPageUrl: string | null = null;
  private pluginDetected = false;
  private lastError: string | null = null;
  private lastCheckedAt: string = new Date().toISOString();
  private contextInitPromise: Promise<PageLike> | null = null;

  private readonly queue: QueueEntry[] = [];
  private activeCount = 0;
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly cancelledIds = new Set<string>();
  private readonly jobWaiters = new Map<string, Array<(job: GenerationJob) => void>>();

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
    this.profileDir = path.resolve(process.env.BROWSER_PROFILE_DIR || path.join(this.store.dataDir, 'browser-profile'));
    this.headless = String(process.env.BROWSER_HEADLESS ?? 'true').toLowerCase() !== 'false';
    const rawConc = Number(process.env.MAX_CONCURRENCY || '1');
    this.maxConcurrency = Number.isFinite(rawConc) ? Math.min(4, Math.max(1, Math.floor(rawConc))) : 1;
  }

  private async loadPlaywright(): Promise<PlaywrightModule | null> {
    try {
      const mod = (await import('playwright-core')) as unknown as PlaywrightModule;
      return mod?.chromium ? mod : null;
    } catch {
      return null;
    }
  }

  private async detectChromium(): Promise<{
    playwright: PlaywrightModule | null;
    executablePath: string | null;
  }> {
    const playwright = await this.loadPlaywright();
    let executablePath = findSystemChromium();
    if (!executablePath && playwright?.chromium?.executablePath) {
      try {
        const candidate = playwright.chromium.executablePath();
        if (candidate && fs.existsSync(candidate)) {
          executablePath = candidate;
        }
      } catch {
        // Ignore.
      }
    }
    return { playwright, executablePath };
  }

  public async checkBrowserHealth(): Promise<BrowserHealthStatus> {
    const { playwright, executablePath } = await this.detectChromium();
    this.lastCheckedAt = new Date().toISOString();

    if (!playwright) {
      this.lastError = 'playwright-core package is not installed or failed to import.';
    } else if (!executablePath) {
      this.lastError =
        'Chromium executable not found in this runtime. Deploy with the provided Dockerfile (Playwright image) or run "npx playwright-core install chromium" and set CHROMIUM_EXECUTABLE_PATH.';
    } else if (this.lastError?.includes('Chromium executable not found')) {
      this.lastError = null;
    }

    return {
      playwrightPackageAvailable: Boolean(playwright),
      chromiumAvailable: Boolean(executablePath),
      chromiumExecutablePath: executablePath,
      sessionActive: Boolean(this.context && this.page && !this.page.isClosed()),
      currentPageUrl: this.currentPageUrl,
      pluginDetected: this.pluginDetected,
      profileDir: this.profileDir,
      headless: this.headless,
      activeJobCount: this.activeCount,
      queuedJobCount: this.queue.length,
      lastError: this.lastError,
      lastCheckedAt: this.lastCheckedAt,
    };
  }

  public async resetSession(): Promise<BrowserHealthStatus> {
    this.store.log('info', 'browser', 'Resetting persistent Chromium browser session.');
    await this.close();
    this.lastError = null;
    this.pluginDetected = false;
    this.currentPageUrl = null;
    return this.checkBrowserHealth();
  }

  public async close(): Promise<void> {
    for (const [id, ctrl] of this.abortControllers.entries()) {
      ctrl.abort();
      this.cancelledIds.add(id);
    }
    this.abortControllers.clear();
    if (this.context) {
      try {
        await this.context.close();
      } catch {
        // Ignore close errors.
      }
    }
    this.context = null;
    this.page = null;
    this.contextInitPromise = null;
  }

  private async ensurePage(settings: BridgeSettings, signal: AbortSignal): Promise<PageLike> {
    if (signal.aborted) {
      throw new EngineError('JOB_CANCELLED', 'Generation job was cancelled.');
    }

    const validatedUrl = validatePerchanceUrl(settings.perchanceUrl).toString();

    if (this.context && this.page && !this.page.isClosed()) {
      if (this.currentPageUrl !== validatedUrl) {
        this.store.log('info', 'browser', `Navigating session to ${validatedUrl}`);
        await this.page.goto(validatedUrl, { waitUntil: 'domcontentloaded', timeout: settings.navigationTimeoutMs });
        this.currentPageUrl = validatedUrl;
        this.pluginDetected = false;
      }
      return this.page;
    }

    if (this.contextInitPromise) {
      return this.contextInitPromise;
    }

    this.contextInitPromise = (async () => {
      const { playwright, executablePath } = await this.detectChromium();
      if (!playwright || !executablePath) {
        const msg = !playwright
          ? 'playwright-core is unavailable in this environment.'
          : 'Chromium browser binary is not installed in this runtime. Deploy using the provided Dockerfile or install Chromium locally (npx playwright-core install chromium).';
        this.lastError = msg;
        throw new EngineError('BROWSER_UNAVAILABLE', msg, false);
      }

      fs.mkdirSync(this.profileDir, { recursive: true });
      this.store.log('info', 'browser', `Launching persistent Chromium context`, {
        executablePath,
        profileDir: this.profileDir,
        headless: this.headless,
      });

      const ctx = await playwright.chromium.launchPersistentContext(this.profileDir, {
        executablePath,
        headless: this.headless,
        viewport: { width: 1280, height: 900 },
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu-sandbox',
        ],
      });

      ctx.on('close', () => {
        this.context = null;
        this.page = null;
        this.pluginDetected = false;
        this.currentPageUrl = null;
      });

      const existing = ctx.pages();
      const page = existing[0] || (await ctx.newPage());
      this.context = ctx;
      this.page = page;

      await page.goto(validatedUrl, { waitUntil: 'domcontentloaded', timeout: settings.navigationTimeoutMs });
      this.currentPageUrl = validatedUrl;
      this.lastError = null;
      return page;
    })();

    try {
      return await this.contextInitPromise;
    } finally {
      this.contextInitPromise = null;
    }
  }

  private async findPluginFrame(page: PageLike, timeoutMs: number, signal: AbortSignal): Promise<FrameLike | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (signal.aborted) {
        throw new EngineError('JOB_CANCELLED', 'Generation job was cancelled.');
      }
      for (const frame of page.frames()) {
        try {
          const hasPlugin = await frame.evaluate(() => {
            const w = window as unknown as {
              root?: { textToImagePlugin?: unknown };
              textToImagePlugin?: unknown;
              waImageConfig?: unknown;
            };
            return (
              typeof w.root?.textToImagePlugin === 'function' ||
              typeof w.textToImagePlugin === 'function'
            );
          });
          if (hasPlugin) {
            this.pluginDetected = true;
            return frame;
          }
        } catch {
          // Cross-origin or detached frame — continue scanning.
        }
      }
      await sleep(500, signal);
    }
    return null;
  }

  private async executePluginCall(
    page: PageLike,
    options: Record<string, unknown>,
    upscale: 1 | 2,
    settings: BridgeSettings,
    signal: AbortSignal,
  ): Promise<EngineExecutionResult> {
    const pluginFrame = await this.findPluginFrame(page, Math.min(25000, settings.navigationTimeoutMs), signal);
    if (!pluginFrame) {
      throw new EngineError(
        'PLUGIN_NOT_FOUND',
        `Could not locate window.root.textToImagePlugin on ${settings.perchanceUrl}. Perchance layout may have changed, or the page requires verification/CAPTCHA in a headed session. Switch executionMode to "dom_fallback" or configure selectors.`,
        false,
      );
    }

    const abortErrorPromise = new Promise<never>((_, reject) => {
      if (signal.aborted) {
        reject(new EngineError('JOB_CANCELLED', 'Generation job was cancelled.'));
        return;
      }
      signal.addEventListener('abort', () => reject(new EngineError('JOB_CANCELLED', 'Generation job was cancelled.')), {
        once: true,
      });
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      const t = setTimeout(
        () => reject(new EngineError('GENERATION_TIMEOUT', `Perchance generation exceeded ${settings.requestTimeoutMs}ms.`, true)),
        settings.requestTimeoutMs,
      );
      signal.addEventListener('abort', () => clearTimeout(t), { once: true });
    });

    const callPromise = pluginFrame.evaluate(
      async (payload: { options: Record<string, unknown>; upscale: number }) => {
        const w = window as unknown as {
          root?: { textToImagePlugin?: (opts: Record<string, unknown>) => Promise<unknown> };
          textToImagePlugin?: (opts: Record<string, unknown>) => Promise<unknown>;
        };
        const fn = w.root?.textToImagePlugin || w.textToImagePlugin;
        if (typeof fn !== 'function') {
          throw new Error('textToImagePlugin disappeared before invocation.');
        }

        const rawResult = await fn(payload.options);
        const resultObj =
          rawResult && typeof rawResult === 'object' ? (rawResult as Record<string, unknown>) : null;
        let dataUrl =
          typeof rawResult === 'string'
            ? rawResult
            : typeof resultObj?.dataUrl === 'string'
              ? resultObj.dataUrl
              : typeof resultObj?.url === 'string'
                ? resultObj.url
                : typeof resultObj?.imageUrl === 'string'
                  ? resultObj.imageUrl
                  : '';

        if (!dataUrl && rawResult instanceof HTMLImageElement) {
          dataUrl = rawResult.src;
        }
        if (!dataUrl) {
          throw new Error('textToImagePlugin resolved without an image dataUrl.');
        }

        // Convert blob/http URL inside browser frame if needed.
        if (!dataUrl.startsWith('data:image/')) {
          const resp = await fetch(dataUrl);
          const blob = await resp.blob();
          dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error('Failed to read image blob.'));
            reader.readAsDataURL(blob);
          });
        }

        // Optional WaifApp 2x canvas upscale post-render.
        let width: number | null = null;
        let height: number | null = null;
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Failed to decode generated image in browser.'));
          el.src = dataUrl;
        });
        width = img.naturalWidth || null;
        height = img.naturalHeight || null;

        if (payload.upscale === 2 && img.naturalWidth > 0 && img.naturalHeight > 0) {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth * 2;
          canvas.height = img.naturalHeight * 2;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            dataUrl = canvas.toDataURL('image/png');
            width = canvas.width;
            height = canvas.height;
          }
        }

        return { dataUrl, width, height };
      },
      { options, upscale },
    );

    const outcome = await Promise.race([callPromise, abortErrorPromise, timeoutPromise]);
    const parsed = parseDataUrl(outcome.dataUrl);
    const dims =
      outcome.width && outcome.height
        ? { width: outcome.width, height: outcome.height }
        : readImageDimensionsFromBuffer(parsed.buffer, parsed.mimeType);

    return {
      buffer: parsed.buffer,
      mimeType: parsed.mimeType,
      width: dims.width,
      height: dims.height,
      engineUsed: 'playwright:plugin_call',
    };
  }

  private async executeDomFallback(
    page: PageLike,
    options: Record<string, unknown>,
    upscale: 1 | 2,
    settings: BridgeSettings,
    signal: AbortSignal,
  ): Promise<EngineExecutionResult> {
    const sel = settings.selectors;
    const frames = [page.mainFrame(), ...page.frames()];
    let targetFrame: FrameLike | null = null;
    for (const frame of frames) {
      try {
        if ((await frame.locator(sel.promptInput).count()) > 0) {
          targetFrame = frame;
          break;
        }
      } catch {
        // Skip unreachable frames.
      }
    }
    if (!targetFrame) {
      throw new EngineError(
        'DOM_SELECTOR_MISSING',
        `Could not find prompt input matching "${sel.promptInput}" on ${settings.perchanceUrl}. Update selectors in settings.`,
        false,
      );
    }

    const previousSrcs = new Set<string>();
    const existingImgs = await targetFrame.locator(sel.imageOutput).count();
    for (let i = 0; i < existingImgs; i++) {
      try {
        const src = await targetFrame.evaluate(
          (args: { selector: string; index: number }) => {
            const list = document.querySelectorAll<HTMLImageElement>(args.selector);
            return list[args.index]?.src || '';
          },
          { selector: sel.imageOutput, index: i },
        );
        if (src) previousSrcs.add(src);
      } catch {
        // Ignore.
      }
    }

    await targetFrame.locator(sel.promptInput).first().fill(String(options.prompt || ''), { timeout: 10000 });
    if (options.negativePrompt && (await targetFrame.locator(sel.negativePromptInput).count()) > 0) {
      await targetFrame.locator(sel.negativePromptInput).first().fill(String(options.negativePrompt), { timeout: 5000 });
    }
    if ((await targetFrame.locator(sel.seedInput).count()) > 0) {
      await targetFrame.locator(sel.seedInput).first().fill(String(options.seed ?? ''), { timeout: 5000 });
    }
    if ((await targetFrame.locator(sel.guidanceInput).count()) > 0) {
      await targetFrame.locator(sel.guidanceInput).first().fill(String(options.guidanceScale ?? 7), { timeout: 5000 });
    }
    if ((await targetFrame.locator(sel.shapeSelect).count()) > 0) {
      const targetShape = options.resolution === '768x512' ? 'landscape' : 'portrait';
      await targetFrame.locator(sel.shapeSelect).first().selectOption(targetShape, { timeout: 5000 }).catch(() => {});
    }

    if ((await targetFrame.locator(sel.generateButton).count()) === 0) {
      throw new EngineError(
        'DOM_SELECTOR_MISSING',
        `Could not find generate button matching "${sel.generateButton}". Update selectors in settings.`,
        false,
      );
    }
    await targetFrame.locator(sel.generateButton).first().click({ timeout: 10000 });

    const deadline = Date.now() + settings.requestTimeoutMs;
    while (Date.now() < deadline) {
      if (signal.aborted) {
        throw new EngineError('JOB_CANCELLED', 'Generation job was cancelled.');
      }
      const errCount = await targetFrame.locator(sel.errorOutput).count().catch(() => 0);
      if (errCount > 0) {
        const errText = (await targetFrame.locator(sel.errorOutput).first().innerText().catch(() => '')).trim();
        if (errText) {
          throw new EngineError('PERCHANCE_UI_ERROR', `Perchance reported: ${errText}`, true);
        }
      }

      const imgs = await targetFrame.evaluate(
        (selector: string) => {
          return Array.from(document.querySelectorAll<HTMLImageElement>(selector))
            .filter((el) => el.complete && el.naturalWidth > 0 && el.src)
            .map((el) => el.src);
        },
        sel.imageOutput,
      );
      const newSrc = imgs.find((src) => !previousSrcs.has(src));
      if (newSrc) {
        const converted = await targetFrame.evaluate(
          async (args: { src: string; upscale: number }) => {
            let dataUrl = args.src;
            if (!dataUrl.startsWith('data:image/')) {
              const res = await fetch(dataUrl);
              const blob = await res.blob();
              dataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(new Error('Failed to read blob.'));
                reader.readAsDataURL(blob);
              });
            }
            const img = await new Promise<HTMLImageElement>((resolve, reject) => {
              const el = new Image();
              el.onload = () => resolve(el);
              el.onerror = () => reject(new Error('Failed to decode output image.'));
              el.src = dataUrl;
            });
            let width = img.naturalWidth;
            let height = img.naturalHeight;
            if (args.upscale === 2 && width > 0 && height > 0) {
              const canvas = document.createElement('canvas');
              canvas.width = width * 2;
              canvas.height = height * 2;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                dataUrl = canvas.toDataURL('image/png');
                width = canvas.width;
                height = canvas.height;
              }
            }
            return { dataUrl, width, height };
          },
          { src: newSrc, upscale },
        );
        const parsed = parseDataUrl(converted.dataUrl);
        return {
          buffer: parsed.buffer,
          mimeType: parsed.mimeType,
          width: converted.width,
          height: converted.height,
          engineUsed: 'playwright:dom_fallback',
        };
      }
      await sleep(750, signal);
    }

    throw new EngineError('GENERATION_TIMEOUT', `Timed out waiting for generated image after ${settings.requestTimeoutMs}ms.`, true);
  }

  private pumpQueue(): void {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (this.cancelledIds.has(next.jobId)) {
        this.cancelledIds.delete(next.jobId);
        continue;
      }
      this.activeCount++;
      next
        .execute()
        .catch(() => {
          // Handled inside execute().
        })
        .finally(() => {
          this.activeCount--;
          this.pumpQueue();
        });
    }
  }

  private notifyWaiters(job: GenerationJob): void {
    const waiters = this.jobWaiters.get(job.id);
    if (!waiters?.length) return;
    this.jobWaiters.delete(job.id);
    for (const resolve of waiters) resolve(job);
  }

  public waitForJob(jobId: string): Promise<GenerationJob> {
    const current = this.store.getJob(jobId);
    if (current && ['completed', 'failed', 'cancelled'].includes(current.status)) {
      return Promise.resolve(current);
    }
    return new Promise((resolve) => {
      const list = this.jobWaiters.get(jobId) || [];
      list.push(resolve);
      this.jobWaiters.set(jobId, list);
    });
  }

  public cancelJob(jobId: string): { cancelled: boolean; job: GenerationJob | null } {
    const job = this.store.getJob(jobId);
    if (!job) return { cancelled: false, job: null };
    if (['completed', 'failed', 'cancelled'].includes(job.status)) {
      return { cancelled: false, job };
    }

    this.cancelledIds.add(jobId);
    const ctrl = this.abortControllers.get(jobId);
    if (ctrl) ctrl.abort();

    const updated = this.store.updateJob(jobId, {
      status: 'cancelled',
      completedAt: new Date().toISOString(),
      error: 'Cancelled by caller.',
      errorCode: 'JOB_CANCELLED',
    });
    if (updated) {
      this.store.log('warn', 'job', `Cancelled job ${jobId}`);
      this.notifyWaiters(updated);
    }
    return { cancelled: true, job: updated };
  }

  public cancelBatch(batchId: string): { cancelledCount: number; jobs: GenerationJob[] } {
    const { jobs } = this.store.listJobs({ batchId, limit: 200 });
    let cancelledCount = 0;
    const updated: GenerationJob[] = [];
    for (const j of jobs) {
      const res = this.cancelJob(j.id);
      if (res.cancelled) cancelledCount++;
      if (res.job) updated.push(res.job);
    }
    return { cancelledCount, jobs: updated };
  }

  public enqueueSingle(input: GenerateRequestInput, source: JobSource = 'mcp'): GenerationJob {
    const settings = this.store.getSettings();
    const assembled = assembleWaifappRequest(input, settings, this.snapshot);

    // Match WaifApp waChatStartSeed: pin first generated seed when imageSeed < 0.
    if (assembled.resolvedSeedNumeric >= 0) {
      this.store.pinSeedIfUnset(assembled.resolvedSeedNumeric);
    }

    const jobId = `job_${crypto.randomUUID().slice(0, 12)}`;
    const maxAttempts = Math.max(1, Math.min(5, (settings.retries ?? 1) + 1));
    const job: GenerationJob = {
      id: jobId,
      batchId: input.batchId || null,
      status: 'queued',
      source: input.source || source,
      experimentTag: input.experimentTag?.trim() || 'default',
      poseId: input.poseId?.trim() || null,
      requestedPrompt: input.prompt,
      constructedPrompt: assembled.options.prompt,
      negativePrompt: assembled.options.negativePrompt,
      seed: assembled.resolvedSeedNumeric,
      seedPayload: assembled.options.seed,
      seedWasRandom: assembled.seedWasRandom,
      resolution: assembled.options.resolution,
      nativeSize: assembled.nativeSize,
      outputSize: assembled.outputSize,
      upscale: assembled.upscale,
      guidanceScale: assembled.options.guidanceScale,
      removeBackground: assembled.options.removeBackground,
      resolvedStyleId: assembled.resolvedStyleId,
      enhancement: assembled.enhancement,
      handFixWording: assembled.handFixApplied,
      anatomyGuard: assembled.anatomyGuardApplied,
      closeUpActive: assembled.closeUpActive,
      variationLabel: input.variationLabel || null,
      warnings: assembled.warnings,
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
      error: null,
      errorCode: null,
      attempts: 0,
      maxAttempts,
      engineUsed: `playwright:${settings.executionMode}`,
      durationMs: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      critique: null,
    };

    const stored = this.store.addJob(job);
    this.store.log('info', 'job', `Queued job ${jobId}`, {
      source: stored.source,
      experimentTag: stored.experimentTag,
      poseId: stored.poseId,
      seed: stored.seedPayload,
      resolution: stored.resolution,
      guidanceScale: stored.guidanceScale,
      style: stored.resolvedStyleId,
    });

    this.queue.push({
      jobId,
      execute: async () => {
        if (this.cancelledIds.has(jobId)) {
          this.cancelledIds.delete(jobId);
          return;
        }
        const controller = new AbortController();
        this.abortControllers.set(jobId, controller);
        const startTime = Date.now();
        this.store.updateJob(jobId, { status: 'running', startedAt: new Date().toISOString() });

        try {
          const liveSettings = this.store.getSettings();
          let lastErr: unknown = null;

          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (controller.signal.aborted) {
              throw new EngineError('JOB_CANCELLED', 'Generation job was cancelled.');
            }
            this.store.updateJob(jobId, { attempts: attempt });
            try {
              const page = await this.ensurePage(liveSettings, controller.signal);
              const result =
                liveSettings.executionMode === 'dom_fallback'
                  ? await this.executeDomFallback(page, assembled.options, assembled.upscale, liveSettings, controller.signal)
                  : await this.executePluginCall(page, assembled.options, assembled.upscale, liveSettings, controller.signal);

              const imageId = `img_${crypto.randomUUID().slice(0, 12)}`;
              const saved = this.store.saveImage(imageId, result.buffer, result.mimeType);
              const baseUrl = this.getPublicBaseUrl();
              const imageUrl = `/api/images/${imageId}`;
              const signedImageUrl = this.signImageUrl(imageId, baseUrl);
              const finished = this.store.updateJob(jobId, {
                status: 'completed',
                imageId,
                imageMimeType: result.mimeType,
                imageSizeBytes: saved.sizeBytes,
                imageWidth: result.width,
                imageHeight: result.height,
                imageUrl,
                signedImageUrl,
                engineUsed: result.engineUsed,
                durationMs: Date.now() - startTime,
                completedAt: new Date().toISOString(),
                error: null,
                errorCode: null,
              });
              this.store.log('info', 'job', `Completed job ${jobId}`, {
                imageId,
                sizeBytes: saved.sizeBytes,
                dimensions: `${result.width ?? '?'}x${result.height ?? '?'}`,
                durationMs: Date.now() - startTime,
              });
              if (finished) this.notifyWaiters(finished);
              return;
            } catch (err) {
              lastErr = err;
              const code = err instanceof EngineError ? err.code : 'GENERATION_ERROR';
              const retryable = err instanceof EngineError ? err.retryable : true;
              if (!retryable || code === 'JOB_CANCELLED' || code === 'BROWSER_UNAVAILABLE' || attempt >= maxAttempts) {
                throw err;
              }
              const backoff = Math.max(500, (liveSettings.retryBackoffMs || 2500) * attempt);
              this.store.log('warn', 'job', `Retrying job ${jobId} in ${backoff}ms (attempt ${attempt}/${maxAttempts})`, {
                error: err instanceof Error ? err.message : String(err),
              });
              await sleep(backoff, controller.signal);
            }
          }
          throw lastErr;
        } catch (err) {
          const isCancel =
            controller.signal.aborted || (err instanceof EngineError && err.code === 'JOB_CANCELLED');
          const code = isCancel ? 'JOB_CANCELLED' : err instanceof EngineError ? err.code : 'GENERATION_ERROR';
          const message = err instanceof Error ? err.message : String(err);
          this.lastError = isCancel ? this.lastError : message;
          const failed = this.store.updateJob(jobId, {
            status: isCancel ? 'cancelled' : 'failed',
            error: message,
            errorCode: code,
            durationMs: Date.now() - startTime,
            completedAt: new Date().toISOString(),
          });
          this.store.log(isCancel ? 'warn' : 'error', 'job', `Job ${jobId} ${isCancel ? 'cancelled' : 'failed'}`, {
            code,
            message,
          });
          if (failed) this.notifyWaiters(failed);
        } finally {
          this.abortControllers.delete(jobId);
          this.cancelledIds.delete(jobId);
        }
      },
    });

    this.pumpQueue();
    return stored;
  }

  public async generateSingleAndWait(input: GenerateRequestInput, source: JobSource = 'mcp'): Promise<GenerationJob> {
    const job = this.enqueueSingle(input, source);
    return this.waitForJob(job.id);
  }

  public enqueueBatch(input: VariationBatchInput, source: JobSource = 'mcp'): { batchId: string; jobs: GenerationJob[] } {
    const batchId = `batch_${crypto.randomUUID().slice(0, 10)}`;
    const count = Math.min(8, Math.max(1, Math.floor(input.count || 3)));
    const settings = this.store.getSettings();
    const baseSeed =
      typeof input.baseSeed === 'number' && input.baseSeed >= 0
        ? input.baseSeed
        : settings.imageSeed >= 0
          ? settings.imageSeed
          : Math.floor(Math.random() * 2147483647);

    const requests: GenerateRequestInput[] = [];
    for (let i = 0; i < count; i++) {
      const common: GenerateRequestInput = {
        prompt: input.prompt,
        experimentTag: input.experimentTag || `batch:${input.strategy}`,
        poseId: input.poseId,
        style: input.style,
        guidanceScale: input.guidanceScale,
        handFixWording: input.handFixWording,
        anatomyGuard: input.anatomyGuard,
        upscale: input.upscale,
        batchId,
        source,
      };

      if (input.strategy === 'seed_sweep') {
        const seed = input.seeds?.[i] ?? (baseSeed + i * 1013);
        requests.push({ ...common, seed, variationLabel: `seed:${seed}` });
      } else if (input.strategy === 'guidance_sweep') {
        const defaults = [5, 7, 10, 12, 15, 18, 22, 25];
        const gs = input.guidanceValues?.[i] ?? defaults[i % defaults.length];
        requests.push({ ...common, seed: baseSeed, guidanceScale: gs, variationLabel: `guidance:${gs}` });
      } else if (input.strategy === 'preset_compare') {
        const defaults = ['@dollTuned', '@doll', '@casualPhoto2026', '@anime', '@photorealistic', '@painting'];
        const styleId = input.styles?.[i] ?? defaults[i % defaults.length];
        requests.push({ ...common, seed: baseSeed, style: styleId, variationLabel: `style:${styleId}` });
      } else if (input.strategy === 'resolution_compare') {
        const res = input.resolutions?.[i] ?? (i % 2 === 0 ? '512x768' : '768x512');
        requests.push({ ...common, seed: baseSeed, resolution: res, variationLabel: `res:${res}` });
      } else {
        const variantPrompt = input.promptVariants?.[i] ?? input.prompt;
        requests.push({ ...common, seed: baseSeed, prompt: variantPrompt, variationLabel: `variant:${i + 1}` });
      }
    }

    const jobs = requests.map((req) => this.enqueueSingle(req, source));
    return { batchId, jobs };
  }

  public async generateBatchAndWait(
    input: VariationBatchInput,
    source: JobSource = 'mcp',
  ): Promise<{ batchId: string; jobs: GenerationJob[] }> {
    const { batchId, jobs } = this.enqueueBatch(input, source);
    const finished = await Promise.all(jobs.map((j) => this.waitForJob(j.id)));
    return { batchId, jobs: finished };
  }
}
