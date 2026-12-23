/**
 * Worker connection regressions. These start the real server.ts as a separate process, so route order, middleware
 * and restarts behave as deployed. The bridge tests run the shipped src/mcp-worker-bridge.js against that server.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { after, before, describe, it } from 'node:test';
import { createBridgeApp } from '../server.ts';
import type { HealthResponse, WorkerStatusResponse } from '../shared/types.ts';

const ADMIN = 'integration-admin-token-1234567890';
const PNG = `data:image/png;base64,${Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
).toString('base64')}`;

async function until<T>(what: string, check: () => T | Promise<T>, timeoutMs = 15_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await Promise.resolve(check()).catch(() => null);
    if (value) return value as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

class RealServer {
  public output = '';
  private child: ChildProcess | null = null;
  private constructor(
    public readonly port: number,
    public readonly dataDir: string,
    public readonly env: Record<string, string>,
  ) {}
  public get url() {
    return `http://127.0.0.1:${this.port}`;
  }
  public static async create(env: Record<string, string> = {}): Promise<RealServer> {
    const server = new RealServer(await freePort(), fs.mkdtempSync(path.join(os.tmpdir(), 'worker-conn-')), env);
    await server.start();
    return server;
  }
  public async start(): Promise<void> {
    this.child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'production',
        PORT: String(this.port),
        DATA_DIR: this.dataDir,
        MCP_AUTH_TOKEN: ADMIN,
        DEFAULT_EXECUTION_MODE: 'worker_relay',
        ...this.env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [this.child.stdout!, this.child.stderr!]) {
      stream.on('data', (chunk) => (this.output += String(chunk)));
    }
    await until('server start', async () => (await fetch(`${this.url}/health`)).ok);
  }
  /** Real process exit. wipeDisk reproduces a Render free instance, whose files vanish on every restart. */
  public async stop(opts?: { wipeDisk?: boolean }): Promise<void> {
    const child = this.child;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
      });
    }
    this.child = null;
    if (opts?.wipeDisk) fs.rmSync(this.dataDir, { recursive: true, force: true });
  }

  public request(pathname: string, opts: { method?: string; token?: string; cookie?: string; body?: unknown } = {}) {
    return fetch(`${this.url}${pathname}`, {
      method: opts.method || (opts.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(opts.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  }
  /** Signs in like the dashboard and returns only the cookie: all a refreshed page still has. */
  public async signIn(passcode = ADMIN): Promise<string> {
    const resp = await this.request('/api/auth/login', { body: { passcode } });
    assert.equal(resp.status, 200);
    return resp.headers.get('set-cookie')!.split(';')[0];
  }
  public async mintToken(cookie: string, label: string): Promise<{ rawToken: string; id: string }> {
    const resp = await this.request('/api/auth/worker-tokens', { cookie, body: { label } });
    assert.equal(resp.status, 201);
    const body = (await resp.json()) as { rawToken: string; key: { id: string } };
    return { rawToken: body.rawToken, id: body.key.id };
  }
  public async status(cookie: string): Promise<WorkerStatusResponse> {
    const resp = await this.request('/api/worker/status', { cookie });
    assert.equal(resp.status, 200, 'dashboard worker status must accept the dashboard session');
    return (await resp.json()) as WorkerStatusResponse;
  }
  public heartbeat(token: string, workerId: string, extra: Record<string, unknown> = {}) {
    return this.request('/api/worker/heartbeat', { token, body: { workerId, ...extra } });
  }
}

interface BridgeState {
  status: string;
  workerId: string;
  enabled: boolean;
  lastError: string | null;
}

/** Loads the shipped browser script with a minimal window. Network calls are real unless intercepted. */
function loadBridge(
  storage: Map<string, string>,
  intercept?: (url: string, init: RequestInit) => Promise<Response> | null,
) {
  const requests: string[] = [];
  const listeners = new Map<string, () => void>();
  const sandbox: Record<string, unknown> = {
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    navigator: { userAgent: 'BridgeIntegration/1.0' },
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    fetch: (url: string, init: RequestInit) => {
      requests.push(new URL(url).pathname);
      return intercept?.(url, init) || fetch(url, init);
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.resolve('src/mcp-worker-bridge.js'), 'utf8'), sandbox);
  const handle = sandbox.waMcpWorkerBridge as {
    getState: () => BridgeState;
    configure: (opts: { relayUrl?: string; deviceToken?: string }) => void;
    enable: () => void;
    disable: () => void;
  };
  return { ...handle, requests, fire: (name: string) => listeners.get(name)!() };
}

describe('Worker registration and dashboard visibility (real server process)', () => {
  let server: RealServer;
  let cookie: string;
  before(async () => {
    server = await RealServer.create();
    cookie = await server.signIn();
  });
  after(async () => server.stop({ wipeDisk: true }));

  it('ROOT CAUSE: the dashboard session sees the same worker the relay registered', async () => {
    const token = await server.mintToken(cookie, 'Phone');
    const hb = await server.heartbeat(token.rawToken, 'android_visible', { bridgeVersion: '1.1.0' });
    assert.equal(hb.status, 200);
    const status = await server.status(cookie);
    const mine = status.workers.filter((w) => w.workerId === 'android_visible');
    assert.equal(mine.length, 1);
    assert.equal(mine[0].online, true);
    assert.equal(mine[0].state, 'online');
    assert.equal(mine[0].bridgeVersion, '1.1.0');
    assert.equal(status.executionMode, 'worker_relay');
  });

  it('keeps the status route closed to anonymous callers and device tokens', async () => {
    const token = await server.mintToken(cookie, 'Not an admin');
    assert.equal((await server.request('/api/worker/status')).status, 401);
    assert.equal((await server.request('/api/worker/status', { token: token.rawToken })).status, 401);
    assert.equal((await server.request('/api/worker/heartbeat', { cookie, body: { workerId: 'x' } })).status, 401);
    assert.equal((await server.request('/api/worker/status', { cookie })).status, 200, 'a 401 must not end the session');
  });

  it('updates one worker on repeated heartbeats, keeps devices separate, and reports busy', async () => {
    const a = await server.mintToken(cookie, 'A');
    const b = await server.mintToken(cookie, 'B');
    for (let i = 0; i < 5; i++) assert.equal((await server.heartbeat(a.rawToken, 'android_a')).status, 200);
    assert.equal((await server.heartbeat(b.rawToken, 'android_b', { busy: true })).status, 200);
    const { workers } = await server.status(cookie);
    assert.equal(workers.filter((w) => w.workerId === 'android_a').length, 1);
    assert.equal(workers.find((w) => w.workerId === 'android_a')!.state, 'online');
    assert.equal(workers.find((w) => w.workerId === 'android_b')!.state, 'busy');
  });

  it('returns distinct codes for unknown, tampered, revoked and mismatched credentials', async () => {
    const owner = await server.mintToken(cookie, 'Owner');
    const other = await server.mintToken(cookie, 'Other');
    await server.heartbeat(owner.rawToken, 'android_owned');
    const codeOf = async (resp: Response) => [resp.status, ((await resp.json()) as { code: string }).code];

    assert.deepEqual(await codeOf(await server.heartbeat('pwk_not_a_real_token_value', 'w')), [401, 'WORKER_TOKEN_INVALID']);
    const last = owner.rawToken.at(-2) === 'A' ? 'B' : 'A';
    const tampered = `${owner.rawToken.slice(0, -2)}${last}${owner.rawToken.at(-1)}`;
    assert.deepEqual(await codeOf(await server.heartbeat(tampered, 'w')), [401, 'WORKER_TOKEN_INVALID']);
    assert.deepEqual(await codeOf(await server.heartbeat(other.rawToken, 'android_owned')), [403, 'WORKER_OWNERSHIP_DENIED']);
    assert.equal((await server.status(cookie)).lastAuthFailure?.code, 'WORKER_OWNERSHIP_DENIED');

    await server.request(`/api/auth/worker-tokens/${other.id}`, { method: 'DELETE', cookie });
    assert.deepEqual(await codeOf(await server.heartbeat(other.rawToken, 'android_other')), [401, 'WORKER_TOKEN_REVOKED']);
  });

  it('hides chat, character and device details from the public health page', async () => {
    const token = await server.mintToken(cookie, 'Private phone');
    await server.heartbeat(token.rawToken, 'android_private', {
      deviceLabel: 'Secret Label',
      characters: [{ id: 1, name: 'Secret Character' }],
      threads: [{ id: 2, title: 'Secret Thread' }],
    });
    const publicText = await (await server.request('/health')).text();
    assert.doesNotMatch(publicText, /Secret/);
    assert.ok((JSON.parse(publicText) as HealthResponse).workerRelay!.onlineWorkerCount > 0);
    assert.match(await (await server.request('/health', { cookie })).text(), /Secret Character/);
  });

  it('never writes device tokens, sessions or the admin token to logs', async () => {
    const token = await server.mintToken(cookie, 'Log check');
    await server.heartbeat(token.rawToken, 'android_logcheck');
    await until('registration log', () => server.output.includes('android_logcheck'));
    assert.ok(!server.output.includes(token.rawToken));
    assert.ok(!server.output.includes(ADMIN));
    assert.doesNotMatch(server.output, /psess_v2\./);
  });
});

describe('Restarts (real process exit)', () => {
  for (const wipeDisk of [false, true]) {
    it(`full flow survives a restart ${wipeDisk ? 'that wipes the disk (Render free plan)' : 'with a kept disk'}`, async () => {
      const server = await RealServer.create();
      try {
        const cookie = await server.signIn();
        const token = await server.mintToken(cookie, 'Phone');
        const intruder = await server.mintToken(cookie, 'Second phone');
        assert.equal((await server.heartbeat(token.rawToken, 'android_r')).status, 200);
        assert.equal((await server.status(cookie)).onlineWorkerCount, 1);

        await server.stop({ wipeDisk });
        await server.start();

        // Same cookie, no new login. Nothing is shown online until the phone itself reports in.
        const auth = (await (await server.request('/api/auth/status', { cookie })).json()) as { authenticated: boolean };
        assert.equal(auth.authenticated, true);
        assert.equal((await server.status(cookie)).onlineWorkerCount, 0);

        // An unregistered worker cannot poll, so it can neither look connected nor receive a job.
        const poll = await server.request('/api/worker/poll?workerId=android_r&waitMs=1000', { token: token.rawToken });
        assert.equal(poll.status, 409);
        assert.equal(((await poll.json()) as { code: string }).code, 'WORKER_NOT_REGISTERED');

        assert.equal((await server.heartbeat(token.rawToken, 'android_r')).status, 200);
        const status = await server.status(cookie);
        assert.deepEqual(status.workers.map((w) => [w.workerId, w.online]), [['android_r', true]]);
        assert.equal(status.executionMode, 'worker_relay');
        assert.equal((await server.heartbeat(intruder.rawToken, 'android_r')).status, 403);
      } finally {
        await server.stop({ wipeDisk: true });
      }
    });
  }

  it('changing the admin token ends old sessions; the environment list keeps a device revoked after a wipe', async () => {
    const server = await RealServer.create({ IMAGE_SIGNING_SECRET: 'signing-secret-for-tests' });
    try {
      const cookie = await server.signIn();
      const token = await server.mintToken(cookie, 'Lost phone');
      await server.stop({ wipeDisk: true });
      server.env.MCP_AUTH_TOKEN = 'a-different-admin-token-0987654321';
      server.env.REVOKED_WORKER_TOKEN_IDS = token.id;
      await server.start();
      assert.equal((await server.request('/api/worker/status', { cookie })).status, 401);
      assert.equal((await server.heartbeat(token.rawToken, 'android_lost')).status, 401);
    } finally {
      await server.stop({ wipeDisk: true });
    }
  });
});

describe('Shipped bridge script against the real server', () => {
  let server: RealServer;
  let cookie: string;
  before(async () => {
    server = await RealServer.create();
    cookie = await server.signIn();
  });
  after(async () => server.stop({ wipeDisk: true }));

  it('says Connected only once registered, then re-registers by itself after a disk-wiping restart and takes a job', async () => {
    const token = await server.mintToken(cookie, 'Phone');
    const bridge = loadBridge(new Map());
    try {
      bridge.configure({ relayUrl: server.url, deviceToken: token.rawToken });
      bridge.enable();
      assert.equal(bridge.getState().status, 'connecting');
      await until('connected', () => bridge.getState().status === 'connected');
      const { workerId } = bridge.getState();
      assert.ok((await server.status(cookie)).workers.some((w) => w.workerId === workerId && w.online));

      await server.stop({ wipeDisk: true });
      await until('bridge notices the outage', () => bridge.getState().status === 'offline');
      await server.start();
      await until('bridge reconnects', () => bridge.getState().status === 'connected', 30_000);
      const status = await server.status(cookie);
      assert.deepEqual(status.workers.map((w) => [w.workerId, w.online]), [[workerId, true]]);

      // The job reaches this tab. There is no Perchance page here, so it fails honestly, once.
      const resp = await server.request('/api/generate', { cookie, body: { prompt: 'test', waitForResult: true } });
      const job = (await resp.json()) as { status: string; attempts: number; error: string };
      assert.deepEqual([job.status, job.attempts], ['failed', 1]);
      assert.match(job.error, /waPreviewImageRequest/);
    } finally {
      bridge.disable();
    }
  });

  it('repairs a saved worker ID that belongs to an older token, without weakening ownership', async () => {
    const older = await server.mintToken(cookie, 'Older');
    const newer = await server.mintToken(cookie, 'Newer');
    await server.heartbeat(older.rawToken, 'android_mismatch');
    const saved = { enabled: false, relayUrl: server.url, deviceToken: newer.rawToken, workerId: 'android_mismatch' };
    const storage = new Map([['waMcpWorkerBridgeConfigV1', JSON.stringify(saved)]]);
    const bridge = loadBridge(storage);
    try {
      bridge.enable();
      await until('connected', () => bridge.getState().status === 'connected');
      const { workerId } = bridge.getState();
      assert.notEqual(workerId, 'android_mismatch');
      assert.equal(JSON.parse(storage.get('waMcpWorkerBridgeConfigV1')!).workerId, workerId);
      assert.equal((await server.heartbeat(newer.rawToken, 'android_mismatch')).status, 403);
    } finally {
      bridge.disable();
    }
  });

  it('reports a rejected token as an authentication failure, never Connected', async () => {
    const bridge = loadBridge(new Map());
    try {
      bridge.configure({ relayUrl: server.url, deviceToken: 'pwk_unknown_token_for_test' });
      bridge.enable();
      await until('auth error', () => bridge.getState().status === 'auth_error');
      assert.match(bridge.getState().lastError!, /401 WORKER_TOKEN_INVALID/);
    } finally {
      bridge.disable();
    }
  });

  it('does not treat a 200 reply that lacks this worker as Connected', async () => {
    const bridge = loadBridge(new Map(), async () => new Response('{"ok":true}', { status: 200 }));
    try {
      bridge.configure({ relayUrl: server.url, deviceToken: 'pwk_anything_at_all' });
      bridge.enable();
      await until('not confirmed', () => bridge.getState().status === 'offline');
      assert.match(bridge.getState().lastError!, /did not confirm/);
    } finally {
      bridge.disable();
    }
  });

  it('runs a single poll loop when resume events arrive while a retry is already scheduled', async () => {
    let failing = true;
    let openPolls = 0;
    let maxOpenPolls = 0;
    const bridge = loadBridge(new Map(), (url, init) => {
      if (failing) return Promise.reject(new Error('network down'));
      const workerId = bridge.getState().workerId;
      if (url.includes('/heartbeat')) {
        return Promise.resolve(new Response(JSON.stringify({ ok: true, worker: { workerId, online: true } })));
      }
      maxOpenPolls = Math.max(maxOpenPolls, ++openPolls);
      return new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => {
          openPolls--;
          reject(new Error('aborted'));
        });
      });
    });
    try {
      bridge.configure({ relayUrl: server.url, deviceToken: 'pwk_anything_at_all' });
      bridge.enable();
      await until('offline', () => bridge.getState().status === 'offline');
      failing = false;
      bridge.fire('online');
      bridge.fire('online');
      await until('connected', () => bridge.getState().status === 'connected');
      await new Promise((r) => setTimeout(r, 2_000)); // Past the 1.5s retry that was pending.
      assert.equal(maxOpenPolls, 1);
    } finally {
      bridge.disable();
    }
    await until('poll closed on disable', () => openPolls === 0);
  });
});

describe('Staleness and job dispatch', () => {
  it('moves online -> stale -> offline, revives on poll, and sends jobs only to registered workers', async () => {
    const savedAdmin = process.env.MCP_AUTH_TOKEN;
    delete process.env.MCP_AUTH_TOKEN;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-stale-'));
    const bridge = createBridgeApp({ dataDir, snapshotRoot: process.cwd() });
    try {
      const auth = { keyId: 'wrk_test', label: 'Phone' };
      const other = { keyId: 'wrk_other', label: 'Other' };
      const relay = bridge.workerRelay;
      relay.recordHeartbeat(auth, { workerId: 'w1' });
      // Backdate the last contact instead of sleeping for minutes.
      const internal = (relay as unknown as { workers: Map<string, { lastHeartbeatMs: number }> }).workers.get('w1')!;
      const silentFor = (ms: number) => (internal.lastHeartbeatMs = Date.now() - ms);
      const state = () => [relay.getSummary().workers[0].state, relay.getSummary().workers[0].online];

      silentFor(59_000);
      assert.deepEqual(state(), ['online', true]);
      silentFor(61_000);
      assert.deepEqual(state(), ['stale', false]);
      silentFor(301_000);
      assert.deepEqual(state(), ['offline', false]);
      assert.equal(relay.enqueueSingle({ prompt: 'nobody home' }).errorCode, 'WORKER_OFFLINE');

      const pending = relay.pollNextJob(auth, 'w1', 5_000);
      assert.deepEqual(state(), ['online', true]);
      await assert.rejects(relay.pollNextJob(other, 'ghost', 1_000), /not registered/);
      const job = relay.enqueueSingle({ prompt: 'for w1' });
      assert.equal((await pending)!.jobId, job.id);
      assert.throws(() => relay.completeJob(job.id, other, null, { imageDataUrl: PNG }), /does not own/);
      assert.equal(relay.completeJob(job.id, auth, 'w1', { imageDataUrl: PNG }).status, 'completed');
    } finally {
      await bridge.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      if (savedAdmin !== undefined) process.env.MCP_AUTH_TOKEN = savedAdmin;
    }
  });
});
