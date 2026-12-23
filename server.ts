import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type {
  AuthStatusResponse,
  BridgeSettings,
  HealthResponse,
  WorkerRelaySummary,
  WorkerStatusResponse,
} from './shared/types.ts';
import { createMcpHttpHandler } from './server/mcp.ts';
import { PerchanceEngine } from './server/perchanceEngine.ts';
import {
  SecurityManager,
  isValidSafeFilename,
  isValidSafeId,
  resolveSafeChildPath,
  validatePerchanceUrl,
  type AuthContext,
} from './server/security.ts';
import { BridgeStore } from './server/store.ts';
import {
  assembleWaifappRequest,
  exportWaifappTemplateV2,
  parseWaifappTemplateV2,
} from './server/waifappAssembler.ts';
import { loadWaifappSnapshot } from './server/waifappLoader.ts';
import { WorkerAuthError, WorkerRelay } from './server/workerRelay.ts';

const BRIDGE_VERSION = '1.0.0';
const STARTED_AT = Date.now();
const PERCHANCE_ORIGIN_PATTERN = /^https:\/\/([a-z0-9-]+\.)*perchance\.org$/i;

export interface BridgeAppInstance {
  app: express.Express;
  store: BridgeStore;
  security: SecurityManager;
  engine: PerchanceEngine;
  workerRelay: WorkerRelay;
  snapshot: ReturnType<typeof loadWaifappSnapshot>;
  close: () => Promise<void>;
}

const critiqueSchema = z.object({
  author: z.string().max(64).default('Web Console Reviewer'),
  poseNotes: z.string().max(2000).default(''),
  anatomyNotes: z.string().max(2000).default(''),
  perspectiveNotes: z.string().max(2000).default(''),
  framingNotes: z.string().max(2000).default(''),
  handFootNotes: z.string().max(2000).default(''),
  verdict: z.enum(['pass', 'needs_adjustment', 'fail']),
  nextAdjustment: z.string().max(2000).default(''),
  poisonedWordSuspects: z.array(z.string().max(80)).max(20).optional().default([]),
});

const generateBodySchema = z.object({
  prompt: z.string().min(1).max(6000),
  experimentTag: z.string().max(100).optional(),
  poseId: z.string().max(32).optional(),
  style: z.string().max(500).optional(),
  imageStyleId: z.string().max(64).optional(),
  prefix: z.string().max(1500).optional(),
  suffix: z.string().max(1500).optional(),
  negativePrompt: z.string().max(2000).optional(),
  seed: z.number().int().min(-1).max(4294967295).optional(),
  guidanceScale: z.number().int().min(1).max(30).optional(),
  orientation: z.enum(['auto', 'portrait-default', 'portrait', 'landscape']).optional(),
  resolution: z.string().max(32).optional(),
  enhancement: z.enum(['none', 'hdr', 'soft', 'sharp', 'bokeh', 'glow', 'contrast', 'vibrant', 'grain', 'detailed']).optional(),
  upscale: z.union([z.literal(1), z.literal(2)]).optional(),
  removeBackground: z.boolean().optional(),
  anatomyGuard: z.boolean().optional(),
  handFixWording: z.boolean().optional(),
  poseRefText: z.string().max(1000).optional(),
  moodLabel: z.string().max(64).optional(),
  moodIntensity: z.number().int().min(1).max(5).optional(),
  baseAppearance: z.string().max(3000).optional(),
  activeOutfit: z.string().max(1500).optional(),
  triggers: z.string().max(4000).optional(),
  characterId: z.union([z.number().int(), z.string().max(64)]).optional(),
  characterName: z.string().max(80).optional(),
  threadId: z.union([z.number().int(), z.string().max(64)]).optional(),
  idempotencyKey: z.string().max(100).optional(),
  waitForResult: z.boolean().optional(),
});

const variationsBodySchema = z.object({
  prompt: z.string().min(1).max(6000),
  count: z.number().int().min(1).max(8).default(3),
  strategy: z.enum(['seed_sweep', 'guidance_sweep', 'preset_compare', 'prompt_variants', 'resolution_compare']).default('seed_sweep'),
  seeds: z.array(z.number().int().min(0).max(4294967295)).max(8).optional(),
  guidanceValues: z.array(z.number().int().min(1).max(30)).max(8).optional(),
  styles: z.array(z.string().max(200)).max(8).optional(),
  promptVariants: z.array(z.string().max(6000)).max(8).optional(),
  resolutions: z.array(z.enum(['512x768', '768x512'])).max(8).optional(),
  experimentTag: z.string().max(100).optional(),
  poseId: z.string().max(32).optional(),
  baseSeed: z.number().int().min(0).max(4294967295).optional(),
  guidanceScale: z.number().int().min(1).max(30).optional(),
  style: z.string().max(500).optional(),
  handFixWording: z.boolean().optional(),
  anatomyGuard: z.boolean().optional(),
  upscale: z.union([z.literal(1), z.literal(2)]).optional(),
  characterId: z.union([z.number().int(), z.string().max(64)]).optional(),
  characterName: z.string().max(80).optional(),
  threadId: z.union([z.number().int(), z.string().max(64)]).optional(),
  waitForResult: z.boolean().optional(),
});

const workerHeartbeatSchema = z.object({
  workerId: z.string().min(1).max(64),
  deviceLabel: z.string().max(64).optional(),
  busy: z.boolean().optional(),
  currentJobId: z.string().max(64).nullable().optional(),
  previewReady: z.boolean().optional(),
  pluginReady: z.boolean().optional(),
  upscaleReady: z.boolean().optional(),
  activeThreadId: z.union([z.number().int(), z.string().max(64)]).nullable().optional(),
  threads: z
    .array(
      z.object({
        id: z.union([z.number().int(), z.string().max(64)]),
        title: z.string().max(120).optional().default(''),
        characterId: z.union([z.number().int(), z.string().max(64)]).nullable().optional().default(null),
        characterName: z.string().max(80).optional().default(''),
      }),
    )
    .max(100)
    .optional(),
  characters: z
    .array(
      z.object({
        id: z.union([z.number().int(), z.string().max(64)]),
        name: z.string().max(80).optional().default(''),
      }),
    )
    .max(150)
    .optional(),
  lastError: z.string().max(300).nullable().optional(),
  userAgent: z.string().max(180).nullable().optional(),
  bridgeVersion: z.string().max(32).nullable().optional(),
  reconnectAttempts: z.number().int().min(0).max(1_000_000).optional(),
});

const workerResultSchema = z.object({
  workerId: z.string().min(1).max(64).optional(),
  imageDataUrl: z.string().min(32),
  constructedPrompt: z.string().max(10000).optional(),
  negativePrompt: z.string().max(4000).optional(),
  seed: z.union([z.number(), z.string().max(32)]).nullable().optional(),
  guidanceScale: z.number().finite().nullable().optional(),
  resolution: z.string().max(32).nullable().optional(),
  width: z.number().int().positive().max(8192).nullable().optional(),
  height: z.number().int().positive().max(8192).nullable().optional(),
  upscale: z.union([z.literal(1), z.literal(2)]).nullable().optional(),
  removeBackground: z.boolean().nullable().optional(),
  warnings: z.array(z.string().max(500)).max(30).optional(),
  durationMs: z.number().finite().nonnegative().nullable().optional(),
});

const workerErrorSchema = z.object({
  workerId: z.string().min(1).max(64).optional(),
  errorCode: z.string().max(64).optional().default('WORKER_GENERATION_FAILED'),
  error: z.string().max(1000).optional().default('Worker reported an unspecified error.'),
});

export function createBridgeApp(opts?: {
  dataDir?: string;
  snapshotRoot?: string;
  publicBaseUrl?: string;
}): BridgeAppInstance {
  const snapshot = loadWaifappSnapshot(opts?.snapshotRoot);
  const store = new BridgeStore(opts?.dataDir, snapshot.manifest.detectedGeneratorUrl);
  const security = new SecurityManager(store.dataDir);
  security.logger = (level, message, details, logOpts) => {
    if (logOpts?.traceOnly) store.trace(level, 'worker-auth', message, details);
    else store.log(level, 'worker-auth', message, details);
  };
  const port = Number(process.env.PORT || '3000');

  let lastPublicBaseUrl =
    opts?.publicBaseUrl?.trim() ||
    process.env.APP_URL?.trim() ||
    `http://127.0.0.1:${port}`;

  const getPublicBaseUrl = () => lastPublicBaseUrl.replace(/\/+$/, '');
  const signImageUrl = (imageId: string, baseUrl: string) =>
    security.signImageUrl(imageId, baseUrl);

  const engine = new PerchanceEngine({
    store,
    snapshot,
    getPublicBaseUrl,
    signImageUrl,
  });

  const workerRelay = new WorkerRelay({
    store,
    snapshot,
    getPublicBaseUrl,
    signImageUrl,
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (preserve iframe embedding for AI Studio preview).
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Explicit CORS allowlist (never wildcard on authenticated routes).
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  // Dedicated Bearer-only CORS for Perchance browser-worker endpoints (no credentials/cookies).
  app.use('/api/worker', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (PERCHANCE_ORIGIN_PATTERN.test(origin) || allowedOrigins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, Mcp-Session-Id');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Larger JSON limit strictly for worker image upload results (must precede default 4mb parser).
  app.use('/api/worker/jobs/:id/result', express.json({ limit: '20mb' }));
  app.use(express.json({ limit: '4mb' }));

  // Capture runtime public base URL from incoming requests when APP_URL is unset.
  app.use((req, _res, next) => {
    if (!opts?.publicBaseUrl && !process.env.APP_URL?.trim() && req.headers.host) {
      const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
      lastPublicBaseUrl = `${proto}://${req.headers.host}`;
    }
    next();
  });

  /** /health is public: report counts and connection state, never chat, character or device details. */
  const publicWorkerSummary = (summary: WorkerRelaySummary): WorkerRelaySummary => ({
    ...summary,
    workers: summary.workers.map((w) => ({
      ...w,
      deviceLabel: '',
      activeThreadId: null,
      threads: [],
      characters: [],
      userAgent: null,
      lastError: null,
    })),
  });

  const enrichJob = (job: ReturnType<BridgeStore['getJob']>) => {
    if (!job) return null;
    if (job.imageId) {
      job.signedImageUrl = security.signImageUrl(job.imageId, getPublicBaseUrl());
    }
    return job;
  };

  // --- PUBLIC ROUTES ---

  // Serve the standalone additive Perchance browser-worker script (contains zero secrets).
  app.get('/mcp-worker-bridge.js', (_req: Request, res: Response) => {
    const scriptPath = path.resolve(process.cwd(), 'src', 'mcp-worker-bridge.js');
    if (!fs.existsSync(scriptPath)) {
      res.status(404).send('// mcp-worker-bridge.js not found');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(scriptPath);
  });

  app.get('/health', async (req: Request, res: Response) => {
    const browser = await engine.checkBrowserHealth();
    const authenticated =
      security.authenticateToken(security.extractBearerToken(req)) || security.authenticateSessionCookie(req);
    const workerSummary = workerRelay.getSummary();
    const payload: HealthResponse = {
      ok: true,
      service: 'perchance-waifapp-mcp-bridge',
      version: BRIDGE_VERSION,
      uptimeSeconds: Math.floor((Date.now() - STARTED_AT) / 1000),
      timestamp: new Date().toISOString(),
      mcpEndpoint: `${getPublicBaseUrl()}/mcp`,
      perchanceUrl: store.getSettings().perchanceUrl,
      snapshotLoaded: snapshot.manifest.foundBackupIndex || snapshot.manifest.foundImageConfig,
      legacyStyleCount: snapshot.manifest.legacyStyleCount,
      poseCount: snapshot.manifest.poseCount,
      browser,
      workerRelay: authenticated ? workerSummary : publicWorkerSummary(workerSummary),
      storage: store.getStorageStats(),
      auth: {
        envTokenConfigured: security.isEnvTokenConfigured(),
        adminClaimed: security.isAdminClaimed(),
        activeApiKeys: security.getActiveApiKeyCount(),
        activeWorkerTokens: security.getActiveWorkerTokenCount(),
      },
    };
    res.json(payload);
  });

  app.get('/api/auth/status', (req: Request, res: Response) => {
    const authCtx =
      security.authenticateToken(security.extractBearerToken(req)) ||
      security.authenticateSessionCookie(req);
    const status: AuthStatusResponse = {
      setupRequired: security.isSetupRequired(),
      envTokenConfigured: security.isEnvTokenConfigured(),
      adminClaimed: security.isAdminClaimed(),
      authenticated: Boolean(authCtx),
      authMethod: authCtx ? authCtx.method : 'none',
    };
    res.json(status);
  });

  app.post('/api/auth/setup', (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    try {
      const { sessionToken } = security.claimAdminPasscode(passcode);
      security.setSessionCookie(req, res, sessionToken);
      store.log('info', 'auth', 'Initial admin passcode claimed.');
      res.status(201).json({ sessionToken, authMethod: 'session' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Setup failed.' });
    }
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const result = security.loginWithPasscode(passcode);
    if (!result) {
      res.status(401).json({ error: 'Invalid passcode or token.' });
      return;
    }
    security.setSessionCookie(req, res, result.sessionToken);
    res.json({ sessionToken: result.sessionToken, authMethod: 'session' });
  });

  // Image retrieval accepts Bearer auth OR valid HMAC-signed ?exp=&sig=.
  app.get('/api/images/:id', (req: Request, res: Response) => {
    const imageId = req.params.id;
    if (!isValidSafeId(imageId)) {
      res.status(400).json({ error: 'Invalid image ID.' });
      return;
    }
    const bearer = security.authenticateToken(security.extractBearerToken(req));
    const signedOk = security.verifyImageSignature(imageId, req.query.exp, req.query.sig);
    if (!bearer && !signedOk) {
      res.status(401).json({ error: 'Valid Bearer token or unexpired signed URL required.' });
      return;
    }
    const file = store.readImage(imageId);
    if (!file) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(file.buffer);
  });

  // Dashboard view of the relay. It shares the /api/worker prefix with the device endpoints below, so it must be
  // registered first: workerRouter answers every other /api/worker path with 401 unless a pwk_ token is sent.
  app.get(
    '/api/worker/status',
    (req: Request, res: Response, next: NextFunction) => {
      res.on('finish', () => {
        if (res.statusCode === 401) {
          store.trace('warn', 'dashboard', 'Worker status request rejected: not signed in', {
            sessionCookieSent: Boolean(security.extractSessionCookie(req)),
          });
        }
      });
      next();
    },
    security.requireConsoleAuth(allowedOrigins),
    (_req: Request, res: Response) => {
      const payload: WorkerStatusResponse = {
        executionMode: store.getSettings().executionMode,
        ...workerRelay.getSummary(),
        serverStartedAt: new Date(STARTED_AT).toISOString(),
        storageTemporary: store.isStorageTemporary(),
        durableSigningSecret: security.hasDurableSigningSecret(),
        lastAuthFailure: security.getLastWorkerAuthFailure(),
      };
      store.trace('info', 'dashboard', 'Worker status summary served', {
        online: payload.onlineWorkerCount,
        known: payload.workers.length,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(payload);
    },
  );

  // --- BROWSER WORKER RELAY ENDPOINTS (strictly pwk_... device tokens) ---
  const workerRouter = express.Router();
  workerRouter.use(security.requireWorkerAuth);

  workerRouter.post('/heartbeat', (req: Request, res: Response) => {
    const parsed = workerHeartbeatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid worker heartbeat payload.', details: parsed.error.flatten() });
      return;
    }
    const workerAuth = (req as Request & { workerAuth?: { keyId: string; label: string } }).workerAuth!;
    const bound = security.verifyAndBindWorkerId(workerAuth.keyId, parsed.data.workerId);
    if (!bound.ok) {
      res.status(403).json({ error: bound.error, code: 'WORKER_OWNERSHIP_DENIED' });
      return;
    }
    try {
      const status = workerRelay.recordHeartbeat(
        workerAuth,
        { ...parsed.data, workerId: bound.workerId },
        { knownBeforeRestart: security.wasWorkerKnownAtBoot(bound.workerId) },
      );
      res.json({ ok: true, worker: status });
    } catch (err) {
      if (err instanceof WorkerAuthError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Heartbeat rejected.' });
    }
  });

  workerRouter.get('/poll', async (req: Request, res: Response) => {
    const workerAuth = (req as Request & { workerAuth?: { keyId: string; label: string } }).workerAuth!;
    const rawWorkerId = typeof req.query.workerId === 'string' ? req.query.workerId.trim() : '';
    const bound = security.verifyAndBindWorkerId(workerAuth.keyId, rawWorkerId || null);
    if (!bound.ok) {
      res.status(403).json({ error: bound.error, code: 'WORKER_OWNERSHIP_DENIED' });
      return;
    }
    const waitMs = Math.min(30_000, Math.max(1_000, Number(req.query.waitMs || 20_000) || 20_000));

    store.trace('info', 'worker', 'Worker poll received', { workerId: bound.workerId, keyId: workerAuth.keyId });

    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    res.on('close', onClose);

    try {
      const job = await workerRelay.pollNextJob(workerAuth, bound.workerId, waitMs, ac.signal);
      if (ac.signal.aborted || res.writableEnded) return;
      if (!job) {
        res.status(204).end();
        return;
      }
      res.json({ job });
    } catch (err) {
      if (err instanceof WorkerAuthError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: 'Worker poll error.' });
    } finally {
      res.off('close', onClose);
    }
  });

  workerRouter.post('/jobs/:id/result', (req: Request, res: Response) => {
    const jobId = req.params.id;
    if (!isValidSafeId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const parsed = workerResultSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid worker result payload.', details: parsed.error.flatten() });
      return;
    }
    const workerAuth = (req as Request & { workerAuth?: { keyId: string; label: string } }).workerAuth!;
    const suppliedWorkerId = parsed.data.workerId?.trim() || null;
    if (suppliedWorkerId) {
      const bound = security.verifyAndBindWorkerId(workerAuth.keyId, suppliedWorkerId);
      if (!bound.ok) {
        res.status(403).json({ error: bound.error, code: 'WORKER_OWNERSHIP_DENIED' });
        return;
      }
    }
    try {
      const job = workerRelay.completeJob(jobId, workerAuth, suppliedWorkerId, parsed.data);
      res.json({ ok: true, jobId: job.id, status: job.status, imageId: job.imageId });
    } catch (err) {
      if (err instanceof WorkerAuthError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      const message = err instanceof Error ? err.message : 'Could not record worker result.';
      res.status(message === 'Job not found.' ? 404 : 400).json({ error: message });
    }
  });

  workerRouter.post('/jobs/:id/error', (req: Request, res: Response) => {
    const jobId = req.params.id;
    if (!isValidSafeId(jobId)) {
      res.status(400).json({ error: 'Invalid job ID.' });
      return;
    }
    const parsed = workerErrorSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid worker error payload.', details: parsed.error.flatten() });
      return;
    }
    const workerAuth = (req as Request & { workerAuth?: { keyId: string; label: string } }).workerAuth!;
    const suppliedWorkerId = parsed.data.workerId?.trim() || null;
    if (suppliedWorkerId) {
      const bound = security.verifyAndBindWorkerId(workerAuth.keyId, suppliedWorkerId);
      if (!bound.ok) {
        res.status(403).json({ error: bound.error, code: 'WORKER_OWNERSHIP_DENIED' });
        return;
      }
    }
    try {
      const job = workerRelay.failJob(
        jobId,
        workerAuth,
        suppliedWorkerId,
        parsed.data.errorCode,
        parsed.data.error,
      );
      res.json({ ok: true, jobId: job.id, status: job.status });
    } catch (err) {
      if (err instanceof WorkerAuthError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      const message = err instanceof Error ? err.message : 'Could not record worker error.';
      res.status(message === 'Job not found.' ? 404 : 400).json({ error: message });
    }
  });

  app.use('/api/worker', workerRouter);

  // --- AUTHENTICATED MCP ENDPOINT ---
  const mcpHandler = createMcpHttpHandler({
    store,
    snapshot,
    engine,
    workerRelay,
    signImageUrl,
    getPublicBaseUrl,
  });
  app.all('/mcp', security.requireAuth, (req: Request, res: Response) => {
    void mcpHandler(req, res);
  });

  // --- AUTHENTICATED REST API ---
  const api = express.Router();
  api.use(security.requireConsoleAuth(allowedOrigins));

  api.post('/mcp/test', (req: Request, res: Response) => {
    void mcpHandler(req, res);
  });

  api.post('/auth/logout', (req: Request, res: Response) => {
    const bearerToken = security.extractBearerToken(req);
    const cookieToken = security.extractSessionCookie(req);
    if (bearerToken) security.revokeSession(bearerToken);
    if (cookieToken) security.revokeSession(cookieToken);
    security.clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  api.post('/auth/rotate-passcode', (req: Request, res: Response) => {
    const currentPasscode = typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode : '';
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode : '';
    try {
      security.rotateAdminPasscode(currentPasscode, newPasscode);
      const nextSession = security.loginWithPasscode(newPasscode);
      if (nextSession?.sessionToken) {
        security.setSessionCookie(req, res, nextSession.sessionToken);
      } else {
        security.clearSessionCookie(req, res);
      }
      store.log('warn', 'auth', 'Admin passcode rotated; prior sessions cleared.');
      res.json({ ok: true, sessionToken: nextSession?.sessionToken || null });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not rotate passcode.' });
    }
  });

  api.get('/auth/keys', (_req: Request, res: Response) => {
    res.json({ keys: security.listApiKeys() });
  });

  api.post('/auth/keys', (req: Request, res: Response) => {
    const label = typeof req.body?.label === 'string' ? req.body.label : 'ChatGPT MCP Client';
    const created = security.createApiKey(label);
    store.log('info', 'auth', `Created API key "${created.key.label}"`, { keyId: created.key.id });
    res.status(201).json(created);
  });

  api.delete('/auth/keys/:id', (req: Request, res: Response) => {
    const ok = security.revokeApiKey(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'API key not found or already revoked.' });
      return;
    }
    store.log('warn', 'auth', `Revoked API key ${req.params.id}`);
    res.json({ ok: true });
  });

  api.get('/auth/worker-tokens', (_req: Request, res: Response) => {
    res.json({ tokens: security.listWorkerTokens() });
  });

  api.post('/auth/worker-tokens', (req: Request, res: Response) => {
    const label = typeof req.body?.label === 'string' ? req.body.label : 'Android Perchance Worker';
    const created = security.createWorkerToken(label);
    store.log('info', 'auth', `Created worker device token "${created.key.label}"`, { keyId: created.key.id });
    res.status(201).json(created);
  });

  api.delete('/auth/worker-tokens/:id', (req: Request, res: Response) => {
    const ok = security.revokeWorkerToken(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Worker token not found or already revoked.' });
      return;
    }
    store.log('warn', 'auth', `Revoked worker token ${req.params.id}`);
    res.json({ ok: true });
  });

  api.get('/snapshot', (_req: Request, res: Response) => {
    res.json({
      manifest: snapshot.manifest,
      legacyStyles: snapshot.legacyStyles,
      picModes: snapshot.picModes,
      imageStyles: snapshot.imageStyles,
      enhancements: snapshot.enhancements,
      bodyProfiles: snapshot.bodyProfiles,
    });
  });

  api.get('/poses', (req: Request, res: Response) => {
    const family = String(req.query.family || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim().toLowerCase();
    const q = String(req.query.query || '').trim().toLowerCase();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));

    let items = snapshot.poseRegistry;
    if (family) items = items.filter((p) => p.family.toLowerCase().includes(family));
    if (status) items = items.filter((p) => p.status.toLowerCase().includes(status));
    if (q) {
      items = items.filter(
        (p) =>
          p.id.toLowerCase().includes(q) ||
          p.mechanic.toLowerCase().includes(q) ||
          p.family.toLowerCase().includes(q) ||
          p.framing.toLowerCase().includes(q),
      );
    }
    res.json({
      total: items.length,
      poses: items.slice(offset, offset + limit),
      families: [...new Set(snapshot.poseRegistry.map((p) => p.family))].sort(),
    });
  });

  api.get('/style-refs/:preset', (req: Request, res: Response) => {
    const preset = req.params.preset.replace(/^@/, '').trim();
    if (!isValidSafeFilename(preset)) {
      res.status(400).json({ error: 'Invalid preset folder.' });
      return;
    }
    const baseRefsDir = path.join(snapshot.manifest.snapshotRoot, 'src', 'refs', 'styles');
    try {
      const targetDir = resolveSafeChildPath(baseRefsDir, preset);
      if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
        res.status(404).json({ error: 'Preset style reference folder not found.' });
        return;
      }
      const files = fs
        .readdirSync(targetDir)
        .filter((f) => /\.(jpe?g|png|webp)$/i.test(f) && isValidSafeFilename(f))
        .sort();
      res.json({ preset, files });
    } catch {
      res.status(400).json({ error: 'Invalid path.' });
    }
  });

  api.get('/style-refs/:preset/:file', (req: Request, res: Response) => {
    const preset = req.params.preset.replace(/^@/, '').trim();
    const file = req.params.file.trim();
    if (!isValidSafeFilename(preset) || !isValidSafeFilename(file)) {
      res.status(400).json({ error: 'Invalid path segment.' });
      return;
    }
    const baseRefsDir = path.join(snapshot.manifest.snapshotRoot, 'src', 'refs', 'styles');
    try {
      const targetDir = resolveSafeChildPath(baseRefsDir, preset);
      const targetFile = resolveSafeChildPath(targetDir, file);
      if (!fs.existsSync(targetFile)) {
        res.status(404).json({ error: 'Reference image not found.' });
        return;
      }
      const ext = path.extname(targetFile).toLowerCase();
      res.setHeader(
        'Content-Type',
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg',
      );
      res.send(fs.readFileSync(targetFile));
    } catch {
      res.status(400).json({ error: 'Invalid path.' });
    }
  });

  api.get('/settings', (_req: Request, res: Response) => {
    res.json(store.getSettings());
  });

  api.patch('/settings', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<BridgeSettings>;
    if (body.perchanceUrl !== undefined) {
      try {
        body.perchanceUrl = validatePerchanceUrl(String(body.perchanceUrl)).toString();
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Perchance URL.' });
        return;
      }
    }
    const updated = store.updateSettings(body);
    store.log('info', 'settings', 'Updated bridge settings via console.', {
      authMethod: (req as Request & { authContext?: AuthContext }).authContext?.method,
    });
    res.json(updated);
  });

  api.get('/template/export', (_req: Request, res: Response) => {
    res.json(exportWaifappTemplateV2(store.getSettings()));
  });

  api.post('/template/import', (req: Request, res: Response) => {
    try {
      const { patch, notes } = parseWaifappTemplateV2(req.body);
      const current = store.getSettings();
      if (patch.character) {
        patch.character = {
          ...current.character,
          ...patch.character,
          baseAppearance: current.character.baseAppearance,
          activeOutfit: current.character.activeOutfit,
          appearanceNotes: current.character.appearanceNotes,
        };
      }
      const updated = store.updateSettings(patch);
      store.log('info', 'settings', 'Imported WaifApp v2 template via console.', { notes });
      res.json({ notes, settings: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid template.' });
    }
  });

  api.post('/prompt/preview', (req: Request, res: Response) => {
    const parsed = generateBodySchema.safeParse({
      prompt: req.body?.prompt || 'preview scene',
      ...req.body,
    });
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid preview request.', details: parsed.error.flatten() });
      return;
    }
    const result = assembleWaifappRequest(parsed.data, store.getSettings(), snapshot);
    res.json(result);
  });

  api.post('/generate', async (req: Request, res: Response) => {
    const parsed = generateBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid generation request.', details: parsed.error.flatten() });
      return;
    }
    const { waitForResult, ...input } = parsed.data;
    const useWorkerRelay = store.getSettings().executionMode === 'worker_relay';
    const job = useWorkerRelay
      ? waitForResult
        ? await workerRelay.generateSingleAndWait(input, 'console')
        : workerRelay.enqueueSingle(input, 'console')
      : waitForResult
        ? await engine.generateSingleAndWait(input, 'console')
        : engine.enqueueSingle(input, 'console');
    res.status(waitForResult ? (job.status === 'failed' ? 502 : 200) : 202).json(enrichJob(job));
  });

  api.post('/variations', async (req: Request, res: Response) => {
    const parsed = variationsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid variation batch request.', details: parsed.error.flatten() });
      return;
    }
    const { waitForResult, ...input } = parsed.data;
    const useWorkerRelay = store.getSettings().executionMode === 'worker_relay';
    const result = useWorkerRelay
      ? waitForResult
        ? await workerRelay.generateBatchAndWait(input, 'console')
        : workerRelay.enqueueBatch(input, 'console')
      : waitForResult
        ? await engine.generateBatchAndWait(input, 'console')
        : engine.enqueueBatch(input, 'console');
    res.status(waitForResult ? 200 : 202).json({
      batchId: result.batchId,
      jobs: result.jobs.map((j) => enrichJob(j)),
    });
  });

  api.get('/jobs', (req: Request, res: Response) => {
    const result = store.listJobs({
      status: req.query.status ? String(req.query.status) : undefined,
      experimentTag: req.query.experimentTag ? String(req.query.experimentTag) : undefined,
      batchId: req.query.batchId ? String(req.query.batchId) : undefined,
      poseId: req.query.poseId ? String(req.query.poseId) : undefined,
      query: req.query.query ? String(req.query.query) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 50,
      offset: req.query.offset ? Number(req.query.offset) : 0,
    });
    res.json({
      total: result.total,
      jobs: result.jobs.map((j) => enrichJob(j)),
    });
  });

  api.get('/jobs/:id', (req: Request, res: Response) => {
    const job = store.getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json(enrichJob(job));
  });

  api.post('/jobs/:id/cancel', (req: Request, res: Response) => {
    const existing = store.getJob(req.params.id);
    const result = existing?.engineUsed.startsWith('worker_relay')
      ? workerRelay.cancelJob(req.params.id)
      : engine.cancelJob(req.params.id);
    if (!result.job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json({ cancelled: result.cancelled, job: enrichJob(result.job) });
  });

  api.delete('/jobs/:id', (req: Request, res: Response) => {
    const ok = store.deleteJob(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json({ ok: true });
  });

  api.put('/jobs/:id/critique', (req: Request, res: Response) => {
    const parsed = critiqueSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid critique payload.', details: parsed.error.flatten() });
      return;
    }
    const updated = store.saveCritique(req.params.id, {
      ...parsed.data,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    store.log('info', 'critique', `Updated visual critique for ${req.params.id}`, {
      verdict: parsed.data.verdict,
      author: parsed.data.author,
    });
    res.json(enrichJob(updated));
  });

  api.get('/browser/health', async (_req: Request, res: Response) => {
    res.json(await engine.checkBrowserHealth());
  });

  api.post('/browser/check', async (_req: Request, res: Response) => {
    res.json(await engine.checkBrowserHealth());
  });

  api.post('/browser/reset', async (_req: Request, res: Response) => {
    res.json(await engine.resetSession());
  });

  api.get('/logs', (req: Request, res: Response) => {
    const limit = Number(req.query.limit || 100);
    res.json({ logs: store.getLogs(limit) });
  });

  app.use('/api', api);

  // Error boundary for malformed JSON or unexpected route errors.
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    store.log('error', 'http', err.message || 'Unhandled HTTP error');
    res.status(500).json({ error: 'Internal server error.' });
  });

  return {
    app,
    store,
    security,
    engine,
    workerRelay,
    snapshot,
    close: async () => {
      workerRelay.close();
      await engine.close();
    },
  };
}

async function startServer(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT || '3000');
  const instance = createBridgeApp();
  const { app, store, security, snapshot, close } = instance;

  store.log('info', 'boot', 'Loaded WaifApp Perchance snapshot', {
    legacyStyles: snapshot.manifest.legacyStyleCount,
    picModes: snapshot.manifest.picModeCount,
    imageStyles: snapshot.manifest.imageStyleCount,
    poses: snapshot.manifest.poseCount,
    detectedGeneratorUrl: snapshot.manifest.detectedGeneratorUrl,
  });

  store.log('info', 'boot', 'Worker registrations start empty; devices re-register on their next heartbeat', {
    activeDeviceTokens: security.getActiveWorkerTokenCount(),
    storageTemporary: store.isStorageTemporary(),
    durableSigningSecret: security.hasDurableSigningSecret(),
    executionMode: store.getSettings().executionMode,
  });

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/mcp') || req.path === '/health') {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  httpServer.listen(port, '0.0.0.0', () => {
    store.log('info', 'boot', `Perchance MCP Bridge listening on http://0.0.0.0:${port}`);
  });

  const shutdown = async () => {
    store.log('info', 'boot', 'Shutting down Perchance MCP Bridge...');
    await close();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFile)) {
  void startServer();
}
