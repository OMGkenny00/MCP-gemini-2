import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import type { ApiKeySummary } from '../shared/types.ts';

interface StoredApiKey {
  id: string;
  label: string;
  prefix: string;
  sha256Hash: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface PersistedAuthFile {
  adminPasscodeHash: string | null;
  adminClaimedAt: string | null;
  apiKeys: StoredApiKey[];
  workerTokens: StoredApiKey[];
  workerBindings: Record<string, string>; // workerId -> owning token keyId
  revokedSessions: Record<string, number>; // sha256(session token) -> expiry (ms)
  serverSecret: string | null; // Signing fallback used only when no secret is set in the environment
}

export type WorkerAuthFailureCode =
  | 'WORKER_TOKEN_MISSING'
  | 'WORKER_TOKEN_INVALID'
  | 'WORKER_TOKEN_REVOKED'
  | 'WORKER_OWNERSHIP_DENIED';

export interface WorkerAuthFailure {
  code: WorkerAuthFailureCode;
  at: string;
  count: number;
}

export type SecurityLogger = (
  level: 'info' | 'warn',
  message: string,
  details: Record<string, unknown>,
  opts?: { traceOnly?: boolean },
) => void;

function emptyAuthFile(): PersistedAuthFile {
  return {
    adminPasscodeHash: null,
    adminClaimedAt: null,
    apiKeys: [],
    workerTokens: [],
    workerBindings: {},
    revokedSessions: {},
    serverSecret: null,
  };
}

function plainRecord<T>(value: unknown): Record<string, T> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {};
}

export interface AuthContext {
  method: 'env_token' | 'session' | 'api_key';
  keyId?: string;
  label?: string;
}

export const SESSION_COOKIE_NAME = 'pmcp_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const SAFE_FILENAME_PATTERN = /^[a-zA-Z0-9._-]{1,80}$/;
const SIGNED_URL_TTL_SECONDS = 3600;
const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export class SecurityManager {
  private readonly authFilePath: string;
  private readonly signingSecret: string;
  private persisted: PersistedAuthFile;
  private readonly workerIdsKnownAtBoot: Set<string>;
  private derivedKeyCache: { source: string; key: Buffer } | null = null;
  private lastWorkerAuthFailure: WorkerAuthFailure | null = null;
  private readonly failureLoggedAt = new Map<string, number>();
  /** Set by the HTTP app. Receives token key IDs and worker IDs only, never raw tokens. */
  public logger: SecurityLogger = () => {};

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.authFilePath = path.join(dataDir, 'auth.json');
    this.signingSecret =
      process.env.IMAGE_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
    this.persisted = this.loadAuthFile();
    this.workerIdsKnownAtBoot = new Set(Object.keys(this.persisted.workerBindings));
  }

  /** True when a secret from the environment lets logins and device tokens outlive a wiped disk. */
  public hasDurableSigningSecret(): boolean {
    return Boolean(process.env.IMAGE_SIGNING_SECRET?.trim() || process.env.MCP_AUTH_TOKEN?.trim());
  }

  /** Root key for signed sessions and device tokens. scrypt slows guessing if the env value is a weak passphrase. */
  private signingRootKey(): Buffer {
    let source = process.env.IMAGE_SIGNING_SECRET?.trim() || process.env.MCP_AUTH_TOKEN?.trim() || '';
    if (!source) {
      if (!this.persisted.serverSecret) {
        this.persisted.serverSecret = crypto.randomBytes(32).toString('hex');
        this.saveAuthFile();
      }
      source = this.persisted.serverSecret;
    }
    if (this.derivedKeyCache?.source !== source) {
      this.derivedKeyCache = { source, key: crypto.scryptSync(source, 'perchance-mcp-bridge/signing/v1', 32) };
    }
    return this.derivedKeyCache.key;
  }

  private sign(purpose: 'session' | 'worker-token', value: string): string {
    return crypto.createHmac('sha256', this.signingRootKey()).update(`${purpose}\n${value}`).digest('base64url');
  }

  /** Ties sessions to the current admin credential, so changing it signs every browser out. */
  private adminCredentialFingerprint(): string {
    const envToken = process.env.MCP_AUTH_TOKEN?.trim();
    return this.sha256(envToken ? `env:${envToken}` : `passcode:${this.persisted.adminPasscodeHash || ''}`);
  }

  private loadAuthFile(): PersistedAuthFile {
    if (!fs.existsSync(this.authFilePath)) return emptyAuthFile();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.authFilePath, 'utf8')) as Partial<PersistedAuthFile>;
      return {
        adminPasscodeHash: typeof parsed.adminPasscodeHash === 'string' ? parsed.adminPasscodeHash : null,
        adminClaimedAt: typeof parsed.adminClaimedAt === 'string' ? parsed.adminClaimedAt : null,
        apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
        workerTokens: Array.isArray(parsed.workerTokens) ? parsed.workerTokens : [],
        workerBindings: plainRecord<string>(parsed.workerBindings),
        revokedSessions: plainRecord<number>(parsed.revokedSessions),
        serverSecret: typeof parsed.serverSecret === 'string' ? parsed.serverSecret : null,
      };
    } catch {
      return emptyAuthFile();
    }
  }

  private saveAuthFile(): void {
    const dir = path.dirname(this.authFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.authFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.persisted, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.authFilePath);
  }

  public isEnvTokenConfigured(): boolean {
    return Boolean(process.env.MCP_AUTH_TOKEN?.trim());
  }

  public isAdminClaimed(): boolean {
    return Boolean(this.persisted.adminPasscodeHash);
  }

  public isSetupRequired(): boolean {
    return !this.isEnvTokenConfigured() && !this.isAdminClaimed();
  }

  public getActiveApiKeyCount(): number {
    return this.persisted.apiKeys.filter((k) => !k.revokedAt).length;
  }

  public getActiveWorkerTokenCount(): number {
    return this.persisted.workerTokens.filter((k) => !k.revokedAt).length;
  }

  public hashPasscode(passcode: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  public verifyPasscode(passcode: string, storedHash: string): boolean {
    const [salt, hexHash] = storedHash.split(':');
    if (!salt || !hexHash) return false;
    try {
      const derived = crypto.scryptSync(passcode, salt, 64);
      const expected = Buffer.from(hexHash, 'hex');
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  public constantTimeEquals(a: string, b: string): boolean {
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  private sha256(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
  }

  /** One-time first-run claim when MCP_AUTH_TOKEN is unset. */
  public claimAdminPasscode(passcode: string): { sessionToken: string } {
    if (this.isEnvTokenConfigured()) {
      throw new Error('Admin access is controlled by MCP_AUTH_TOKEN.');
    }
    if (this.isAdminClaimed()) {
      throw new Error('Admin passcode has already been claimed.');
    }
    if (passcode.trim().length < 8) {
      throw new Error('Passcode must be at least 8 characters long.');
    }
    this.persisted.adminPasscodeHash = this.hashPasscode(passcode);
    this.persisted.adminClaimedAt = new Date().toISOString();
    this.saveAuthFile();
    return { sessionToken: this.issueSession() };
  }

  public loginWithPasscode(passcode: string): { sessionToken: string } | null {
    const envToken = process.env.MCP_AUTH_TOKEN?.trim();
    if (envToken && this.constantTimeEquals(passcode, envToken)) {
      return { sessionToken: this.issueSession() };
    }
    if (!this.persisted.adminPasscodeHash) return null;
    if (!this.verifyPasscode(passcode, this.persisted.adminPasscodeHash)) return null;
    return { sessionToken: this.issueSession() };
  }

  public rotateAdminPasscode(currentPasscode: string, newPasscode: string): void {
    if (this.isEnvTokenConfigured()) {
      throw new Error('Rotate MCP_AUTH_TOKEN in your environment secrets.');
    }
    if (
      !this.persisted.adminPasscodeHash ||
      !this.verifyPasscode(currentPasscode, this.persisted.adminPasscodeHash)
    ) {
      throw new Error('Current passcode is incorrect.');
    }
    if (newPasscode.trim().length < 8) {
      throw new Error('New passcode must be at least 8 characters long.');
    }
    // Sessions are signed over the passcode hash, so every earlier session stops verifying here.
    this.persisted.adminPasscodeHash = this.hashPasscode(newPasscode);
    this.saveAuthFile();
  }

  /** Signed session, verifiable after a restart without any server-side session table. */
  public issueSession(): string {
    const body = `v2.${Date.now() + SESSION_TTL_MS}.${crypto.randomBytes(24).toString('base64url')}`;
    return `psess_${body}.${this.sign('session', `${body}\n${this.adminCredentialFingerprint()}`)}`;
  }

  private verifySession(rawToken: string): boolean {
    const match = /^psess_(v2\.(\d{13,16})\.[A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/.exec(rawToken);
    if (!match) return false;
    const [, body, expiresAt, signature] = match;
    if (Number(expiresAt) <= Date.now()) return false;
    const expected = this.sign('session', `${body}\n${this.adminCredentialFingerprint()}`);
    if (!this.constantTimeEquals(signature, expected)) return false;
    return !Object.hasOwn(this.persisted.revokedSessions, this.sha256(rawToken));
  }

  public revokeSession(rawToken: string): void {
    if (!this.verifySession(rawToken)) return;
    const now = Date.now();
    for (const [hash, expiresAt] of Object.entries(this.persisted.revokedSessions)) {
      if (expiresAt <= now) delete this.persisted.revokedSessions[hash];
    }
    this.persisted.revokedSessions[this.sha256(rawToken)] = now + SESSION_TTL_MS;
    this.saveAuthFile();
  }

  public createApiKey(label: string): { key: ApiKeySummary; rawToken: string } {
    const cleanLabel = label.trim().slice(0, 64) || 'ChatGPT MCP Client';
    const rawToken = `pmcp_${crypto.randomBytes(24).toString('base64url')}`;
    const record: StoredApiKey = {
      id: `key_${crypto.randomUUID().slice(0, 12)}`,
      label: cleanLabel,
      prefix: `${rawToken.slice(0, 11)}…`,
      sha256Hash: this.sha256(rawToken),
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    };
    this.persisted.apiKeys.unshift(record);
    this.saveAuthFile();
    return {
      key: {
        id: record.id,
        label: record.label,
        prefix: record.prefix,
        createdAt: record.createdAt,
        lastUsedAt: record.lastUsedAt,
        revokedAt: record.revokedAt,
      },
      rawToken,
    };
  }

  public listApiKeys(): ApiKeySummary[] {
    return this.persisted.apiKeys.map((k) => ({
      id: k.id,
      label: k.label,
      prefix: k.prefix,
      createdAt: k.createdAt,
      lastUsedAt: k.lastUsedAt,
      revokedAt: k.revokedAt,
    }));
  }

  public revokeApiKey(id: string): boolean {
    const found = this.persisted.apiKeys.find((k) => k.id === id && !k.revokedAt);
    if (!found) return false;
    found.revokedAt = new Date().toISOString();
    this.saveAuthFile();
    return true;
  }

  public createWorkerToken(label: string): { key: ApiKeySummary; rawToken: string } {
    const cleanLabel = label.trim().slice(0, 64) || 'Android Perchance Worker';
    const idPart = crypto.randomUUID().slice(0, 12);
    const body = `v2.${idPart}.${crypto.randomBytes(24).toString('base64url')}`;
    const rawToken = `pwk_${body}.${this.sign('worker-token', body)}`;
    const record: StoredApiKey = {
      id: `wrk_${idPart}`,
      label: cleanLabel,
      prefix: this.workerTokenPrefix(rawToken),
      sha256Hash: this.sha256(rawToken),
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    };
    this.persisted.workerTokens.unshift(record);
    this.saveAuthFile();
    return {
      key: {
        id: record.id,
        label: record.label,
        prefix: record.prefix,
        createdAt: record.createdAt,
        lastUsedAt: record.lastUsedAt,
        revokedAt: record.revokedAt,
      },
      rawToken,
    };
  }

  public listWorkerTokens(): ApiKeySummary[] {
    return this.persisted.workerTokens.map((k) => ({
      id: k.id,
      label: k.label,
      prefix: k.prefix,
      createdAt: k.createdAt,
      lastUsedAt: k.lastUsedAt,
      revokedAt: k.revokedAt,
    }));
  }

  public revokeWorkerToken(id: string): boolean {
    const found = this.persisted.workerTokens.find((k) => k.id === id && !k.revokedAt);
    if (!found) return false;
    found.revokedAt = new Date().toISOString();
    this.saveAuthFile();
    return true;
  }

  public authenticateWorkerToken(rawToken: string | null | undefined): { keyId: string; label: string } | null {
    const result = this.checkWorkerToken(rawToken);
    return result.ok ? { keyId: result.keyId, label: result.label } : null;
  }

  private checkWorkerToken(
    rawToken: string | null | undefined,
  ): { ok: true; keyId: string; label: string } | { ok: false; code: WorkerAuthFailureCode; keyId?: string } {
    if (!rawToken) return { ok: false, code: 'WORKER_TOKEN_MISSING' };
    if (rawToken.length < 12 || !rawToken.startsWith('pwk_')) return { ok: false, code: 'WORKER_TOKEN_INVALID' };
    const tokenHash = this.sha256(rawToken);
    let key = this.persisted.workerTokens.find((k) => this.constantTimeEquals(tokenHash, k.sha256Hash));
    const keyId = key?.id || this.verifySignedWorkerToken(rawToken);
    if (!keyId) return { ok: false, code: 'WORKER_TOKEN_INVALID' };
    // Revocations saved on a temporary disk are lost with it; this list keeps them in force.
    const revokedIds = (process.env.REVOKED_WORKER_TOKEN_IDS || '').split(',').map((id) => id.trim());
    if (key?.revokedAt || revokedIds.includes(keyId)) return { ok: false, code: 'WORKER_TOKEN_REVOKED', keyId };
    if (!key) {
      // Genuine token whose record was lost with a temporary disk. Restore it so it can be listed and revoked.
      key = {
        id: keyId,
        label: 'Android Perchance Worker (restored)',
        prefix: this.workerTokenPrefix(rawToken),
        sha256Hash: tokenHash,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      };
      this.persisted.workerTokens.unshift(key);
      this.logger('warn', 'Restored a device token record that was missing from storage', { keyId });
    }
    key.lastUsedAt = new Date().toISOString();
    this.saveAuthFile();
    return { ok: true, keyId: key.id, label: key.label };
  }

  /** Returns the key ID when this server's secret signed the token, else null. */
  private verifySignedWorkerToken(rawToken: string): string | null {
    const match = /^pwk_(v2\.([a-f0-9-]{12})\.[A-Za-z0-9_-]{32})\.([A-Za-z0-9_-]{43})$/.exec(rawToken);
    if (!match) return null;
    const [, body, idPart, signature] = match;
    return this.constantTimeEquals(signature, this.sign('worker-token', body)) ? `wrk_${idPart}` : null;
  }

  private workerTokenPrefix(rawToken: string): string {
    return `${rawToken.slice(0, 12)}…`;
  }

  public getLastWorkerAuthFailure(): WorkerAuthFailure | null {
    return this.lastWorkerAuthFailure ? { ...this.lastWorkerAuthFailure } : null;
  }

  /** A binding loaded from disk at startup means this worker was registered with an earlier process. */
  public wasWorkerKnownAtBoot(workerId: string): boolean {
    return this.workerIdsKnownAtBoot.has(workerId);
  }

  private noteWorkerAuthFailure(code: WorkerAuthFailureCode, details: Record<string, unknown>): void {
    const now = Date.now();
    if (code !== 'WORKER_TOKEN_MISSING') {
      const prev = this.lastWorkerAuthFailure;
      this.lastWorkerAuthFailure = {
        code,
        at: new Date(now).toISOString(),
        count: prev?.code === code ? prev.count + 1 : 1,
      };
    }
    // A phone holding a dead token retries every 30s; keep one saved entry per 5 minutes per code.
    const recentlySaved = now - (this.failureLoggedAt.get(code) || 0) < 5 * 60_000;
    if (!recentlySaved) this.failureLoggedAt.set(code, now);
    this.logger('warn', 'Worker request rejected', { code, ...details }, { traceOnly: recentlySaved });
  }

  /** Verify and persistently bind a workerId to its owning pwk_ token keyId.
   * Rejects attempts by one pwk_ token to use a workerId owned by another token or spoof another keyId.
   */
  public verifyAndBindWorkerId(
    keyId: string,
    suppliedWorkerId?: string | null,
  ): { ok: true; workerId: string } | { ok: false; error: string } {
    const trimmed = typeof suppliedWorkerId === 'string' ? suppliedWorkerId.trim() : '';
    if (!trimmed) {
      return { ok: true, workerId: keyId };
    }
    if (!/^[a-zA-Z0-9._:-]{1,64}$/.test(trimmed)) {
      return { ok: false, error: 'Invalid workerId format.' };
    }
    if (trimmed.startsWith('wrk_') && trimmed !== keyId) {
      this.noteWorkerAuthFailure('WORKER_OWNERSHIP_DENIED', { keyId, workerId: trimmed });
      return { ok: false, error: 'Supplied workerId does not belong to this device token.' };
    }
    const existingOwner = Object.hasOwn(this.persisted.workerBindings, trimmed)
      ? this.persisted.workerBindings[trimmed]
      : undefined;
    if (existingOwner && existingOwner !== keyId) {
      this.noteWorkerAuthFailure('WORKER_OWNERSHIP_DENIED', { keyId, workerId: trimmed });
      return { ok: false, error: 'This workerId is already bound to a different device token.' };
    }
    if (!existingOwner) {
      this.persisted.workerBindings[trimmed] = keyId;
      this.saveAuthFile();
    }
    return { ok: true, workerId: trimmed };
  }

  public requireWorkerAuth = (req: Request, res: Response, next: NextFunction): void => {
    const result = this.checkWorkerToken(this.extractBearerToken(req));
    if (!result.ok) {
      this.noteWorkerAuthFailure(result.code, { path: req.path, ...(result.keyId ? { keyId: result.keyId } : {}) });
      res.status(401).json({
        error: 'Valid device worker Bearer token (pwk_...) required.',
        code: result.code,
      });
      return;
    }
    (req as Request & { workerAuth?: { keyId: string; label: string } }).workerAuth = {
      keyId: result.keyId,
      label: result.label,
    };
    next();
  };

  public authenticateToken(rawToken: string | null | undefined): AuthContext | null {
    if (!rawToken || rawToken.length < 8) return null;
    const envToken = process.env.MCP_AUTH_TOKEN?.trim();
    if (envToken && this.constantTimeEquals(rawToken, envToken)) {
      return { method: 'env_token', label: 'MCP_AUTH_TOKEN' };
    }
    const tokenHash = this.sha256(rawToken);
    if (this.verifySession(rawToken)) {
      return { method: 'session', label: 'Web Console Session' };
    }
    for (const key of this.persisted.apiKeys) {
      if (key.revokedAt) continue;
      if (this.constantTimeEquals(tokenHash, key.sha256Hash)) {
        key.lastUsedAt = new Date().toISOString();
        this.saveAuthFile();
        return { method: 'api_key', keyId: key.id, label: key.label };
      }
    }
    return null;
  }

  private isSecureRequest(req: Request): boolean {
    if (req.secure) return true;
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return forwardedProto === 'https';
  }

  public parseCookie(req: Request, name: string): string | null {
    const rawHeader = req.headers.cookie;
    if (!rawHeader || typeof rawHeader !== 'string') return null;
    for (const part of rawHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const key = part.slice(0, idx).trim();
      if (key !== name) continue;
      const val = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return null;
      }
    }
    return null;
  }

  public extractSessionCookie(req: Request): string | null {
    const val = this.parseCookie(req, SESSION_COOKIE_NAME);
    if (!val || !val.startsWith('psess_')) return null;
    return val;
  }

  public authenticateSessionCookie(req: Request): AuthContext | null {
    const rawToken = this.extractSessionCookie(req);
    if (!rawToken) return null;
    if (this.verifySession(rawToken)) {
      return { method: 'session', label: 'Web Console Session' };
    }
    return null;
  }

  public setSessionCookie(req: Request, res: Response, sessionToken: string): void {
    const parts = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionToken)}`,
      'HttpOnly',
      'Path=/',
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
      'SameSite=Lax',
    ];
    if (this.isSecureRequest(req)) {
      parts.push('Secure');
    }
    res.append('Set-Cookie', parts.join('; '));
  }

  public clearSessionCookie(req: Request, res: Response): void {
    const parts = [
      `${SESSION_COOKIE_NAME}=`,
      'HttpOnly',
      'Path=/',
      'Max-Age=0',
      'SameSite=Lax',
    ];
    if (this.isSecureRequest(req)) {
      parts.push('Secure');
    }
    res.append('Set-Cookie', parts.join('; '));
  }

  private isSameOriginCookieRequest(req: Request, allowedOrigins: string[] = []): boolean {
    if (SAFE_HTTP_METHODS.has(req.method.toUpperCase())) return true;
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') return false;
    const reqHost = String(req.headers.host || '').trim().toLowerCase();
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
    const candidate = originHeader || refererHeader;
    if (!candidate) return true;
    try {
      const parsed = new URL(candidate);
      if (allowedOrigins.includes(parsed.origin)) return true;
      return Boolean(reqHost) && parsed.host.toLowerCase() === reqHost;
    } catch {
      return false;
    }
  }

  public extractBearerToken(req: Request): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.slice(7).trim();
    }
    const xApiKey = req.headers['x-api-key'];
    if (typeof xApiKey === 'string' && xApiKey.trim()) {
      return xApiKey.trim();
    }
    return null;
  }

  public requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    const context = this.authenticateToken(this.extractBearerToken(req));
    if (!context) {
      res.status(401).json({
        error: 'Authentication required. Provide a valid Authorization: Bearer token.',
        setupRequired: this.isSetupRequired(),
      });
      return;
    }
    (req as Request & { authContext?: AuthContext }).authContext = context;
    next();
  };

  /** Console REST auth: accepts Bearer/X-API-Key OR HttpOnly psess_ session cookie (with CSRF origin check on mutations). */
  public requireConsoleAuth = (allowedOrigins: string[] = []) => {
    return (req: Request, res: Response, next: NextFunction): void => {
      const bearerContext = this.authenticateToken(this.extractBearerToken(req));
      if (bearerContext) {
        (req as Request & { authContext?: AuthContext }).authContext = bearerContext;
        next();
        return;
      }
      const cookieContext = this.authenticateSessionCookie(req);
      if (cookieContext) {
        if (!this.isSameOriginCookieRequest(req, allowedOrigins)) {
          res.status(403).json({
            error: 'Cross-origin session request rejected.',
            code: 'CSRF_ORIGIN_MISMATCH',
          });
          return;
        }
        (req as Request & { authContext?: AuthContext }).authContext = cookieContext;
        next();
        return;
      }
      res.status(401).json({
        error: 'Authentication required. Sign in or provide a valid Authorization: Bearer token.',
        setupRequired: this.isSetupRequired(),
      });
    };
  };

  public signImageUrl(imageId: string, baseUrl: string, ttlSeconds = SIGNED_URL_TTL_SECONDS): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const sig = this.computeImageSignature(imageId, exp);
    const cleanBase = baseUrl.replace(/\/+$/, '');
    return `${cleanBase}/api/images/${encodeURIComponent(imageId)}?exp=${exp}&sig=${encodeURIComponent(sig)}`;
  }

  private computeImageSignature(imageId: string, exp: number): string {
    return crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${imageId}:${exp}`)
      .digest('base64url');
  }

  public verifyImageSignature(imageId: string, expRaw: unknown, sigRaw: unknown): boolean {
    if (!SAFE_ID_PATTERN.test(imageId)) return false;
    const exp = Number(expRaw);
    if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
    if (typeof sigRaw !== 'string' || !sigRaw) return false;
    const expected = this.computeImageSignature(imageId, exp);
    return this.constantTimeEquals(sigRaw, expected);
  }
}

export function isValidSafeId(id: string): boolean {
  return SAFE_ID_PATTERN.test(id);
}

export function isValidSafeFilename(name: string): boolean {
  return SAFE_FILENAME_PATTERN.test(name) && !name.includes('..');
}

export function resolveSafeChildPath(baseDir: string, filename: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, filename);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Resolved path escapes permitted directory.');
  }
  return resolvedTarget;
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '::1' || lower === '[::1]' || lower === '0.0.0.0') {
    return true;
  }
  if (lower.endsWith('.local') || lower.endsWith('.internal')) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

/** Strict SSRF allowlist validator for Perchance generator URLs. */
export function validatePerchanceUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error('Perchance generator URL is empty.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Perchance generator URL is not a valid URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only https:// Perchance generator URLs are permitted.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(hostname)) {
    throw new Error('Private, loopback, or metadata hosts are not permitted.');
  }
  const extraHosts = (process.env.ALLOWED_PERCHANCE_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const isPerchance =
    hostname === 'perchance.org' ||
    hostname.endsWith('.perchance.org') ||
    hostname.endsWith('.user.perchance.org');
  if (!isPerchance && !extraHosts.includes(hostname)) {
    throw new Error(
      `Host "${hostname}" is not allowlisted. Use perchance.org (or configure ALLOWED_PERCHANCE_HOSTS).`,
    );
  }
  return parsed;
}
