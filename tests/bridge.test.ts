import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { after, before, describe, it } from 'node:test';
import { createBridgeApp } from '../server.ts';
import {
  combinePrompt,
  dollModerateLookText,
  exportWaifappTemplateV2,
  fitMiddle,
  isExtremeCloseUpShot,
  isLowerWaistCloseUpShot,
  parseWaifappTemplateV2,
  assembleWaifappRequest,
} from '../server/waifappAssembler.ts';
import { loadWaifappSnapshot } from '../server/waifappLoader.ts';
import {
  resolveSafeChildPath,
  validatePerchanceUrl,
} from '../server/security.ts';
import { createDefaultSettings } from '../server/store.ts';

function jsonFetch(
  url: string,
  opts?: { method?: string; headers?: Record<string, string>; body?: unknown },
) {
  return fetch(url, {
    method: opts?.method || 'GET',
    headers: {
      ...(opts?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts?.headers || {}),
    },
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

describe('WaifApp Snapshot Loader & Assembler', () => {
  const snapshot = loadWaifappSnapshot(process.cwd());
  const settings = createDefaultSettings(snapshot.manifest.detectedGeneratorUrl);

  it('loads real WaifApp snapshot assets accurately', () => {
    assert.equal(snapshot.manifest.foundBackupIndex, true);
    assert.equal(snapshot.manifest.foundMainPjs, true);
    assert.equal(snapshot.manifest.foundImageConfig, true);
    assert.equal(snapshot.manifest.foundImageStyles, true);
    assert.equal(snapshot.manifest.foundPoseRegistry, true);
    assert.equal(snapshot.manifest.detectedGeneratorUrl, 'https://perchance.org/ai-character-chat');
    assert.ok(snapshot.manifest.legacyStyleCount >= 30, `expected >=30 legacy styles, got ${snapshot.manifest.legacyStyleCount}`);
    assert.ok(snapshot.manifest.picModeCount >= 10, `expected >=10 picModes, got ${snapshot.manifest.picModeCount}`);
    assert.ok(snapshot.manifest.imageStyleCount >= 10, `expected >=10 imageStyles, got ${snapshot.manifest.imageStyleCount}`);
    assert.ok(snapshot.manifest.poseCount >= 500, `expected >=500 poses, got ${snapshot.manifest.poseCount}`);
  });

  it('deduplicates plain terms while preserving weighted groups in combinePrompt()', () => {
    const out = combinePrompt([
      'sharp focus, sunlight, (warm tone:1.2)',
      'sunlight, soft shadow, (warm tone:1.2)',
    ]);
    assert.equal(out.match(/sunlight/g)?.length, 1);
    assert.equal(out.match(/\(warm tone:1\.2\)/g)?.length, 2);
  });

  it('truncates long prompts using fitMiddle() preserving head and locked tail', () => {
    const long = `HEAD_MARKER. ${'middle filler sentence. '.repeat(200)}TAIL_MARKER_LOCKED.`;
    const out = fitMiddle(long, 600);
    assert.ok(out.length <= 600);
    assert.ok(out.startsWith('HEAD_MARKER.'));
    assert.ok(out.endsWith('TAIL_MARKER_LOCKED.'));
  });

  it('coerces seed 0 to string "0" and normalizes square resolutions to 512x768', () => {
    const res = assembleWaifappRequest(
      { prompt: 'standing in studio', seed: 0, resolution: '512x512' },
      settings,
      snapshot,
    );
    assert.equal(res.options.seed, '0');
    assert.equal(res.options.resolution, '512x768');
    assert.ok(res.warnings.some((w) => /square/i.test(w)));
  });

  it('enforces implicit guidance floors (12 anatomyGuard, 15 extreme close-up)', () => {
    const base = assembleWaifappRequest({ prompt: 'portrait outdoors', seed: 123 }, settings, snapshot);
    assert.equal(base.options.guidanceScale, 7);

    const anat = assembleWaifappRequest(
      { prompt: 'portrait outdoors', seed: 123, anatomyGuard: true },
      settings,
      snapshot,
    );
    assert.equal(anat.options.guidanceScale, 12);

    const closeUp = assembleWaifappRequest(
      { prompt: 'extreme close-up of her thighs in sunlight', seed: 123 },
      settings,
      snapshot,
    );
    assert.equal(closeUp.options.guidanceScale, 15);
    assert.equal(closeUp.closeUpActive, true);
    assert.equal(closeUp.lowerWaistCloseUp, true);
    assert.match(closeUp.options.prompt, /no hair anywhere/i);
  });

  it('applies dollModerateLookText() without deleting eye color', () => {
    const out = dollModerateLookText('glowing anime girl with cute big emerald-green eyes', '@dollTuned');
    assert.doesNotMatch(out, /\bglowing\b/i);
    assert.doesNotMatch(out, /\banime\b/i);
    assert.match(out, /emerald-green eyes/i);
  });

  it('detects close-up vs lower-waist close-up accurately', () => {
    assert.equal(isExtremeCloseUpShot('close-up on her feet'), true);
    assert.equal(isLowerWaistCloseUpShot('close-up on her feet'), true);
    assert.equal(isLowerWaistCloseUpShot('close-up of her face'), false);
  });

  it('round-trips WaifApp v2 config templates', () => {
    const custom = createDefaultSettings();
    custom.imageSeed = 295839067;
    custom.render.upscale = 2;
    custom.policy.anatomyGuard = true;
    const tpl = exportWaifappTemplateV2(custom);
    const { patch } = parseWaifappTemplateV2(tpl);
    assert.equal(patch.imageSeed, 295839067);
    assert.equal(patch.render?.upscale, 2);
    assert.equal(patch.policy?.anatomyGuard, true);
  });
});

describe('Security Guards', () => {
  it('blocks SSRF / non-perchance hosts and non-HTTPS schemes', () => {
    assert.ok(validatePerchanceUrl('https://perchance.org/ai-character-chat'));
    assert.throws(() => validatePerchanceUrl('http://perchance.org/ai-character-chat'));
    assert.throws(() => validatePerchanceUrl('https://127.0.0.1:3000/secret'));
    assert.throws(() => validatePerchanceUrl('https://169.254.169.254/latest/meta-data'));
    assert.throws(() => validatePerchanceUrl('https://evil.example.com/generator'));
  });

  it('blocks path traversal via resolveSafeChildPath', () => {
    const base = path.resolve('/tmp/perchance-safe-base');
    assert.throws(() => resolveSafeChildPath(base, '../../etc/passwd'));
    assert.ok(resolveSafeChildPath(base, 'img_123.png').startsWith(base + path.sep));
  });
});

describe('HTTP + Streamable HTTP MCP End-to-End Integration', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let sessionToken: string;
  let apiKeyToken: string;
  let bridge: ReturnType<typeof createBridgeApp>;

  before(async () => {
    delete process.env.MCP_AUTH_TOKEN;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perchance-mcp-test-'));
    bridge = createBridgeApp({ dataDir: tmpDir, snapshotRoot: process.cwd() });
    server = http.createServer(bridge.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await bridge.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves /health publicly and rejects unauthenticated /mcp & /api/settings', async () => {
    const healthResp = await jsonFetch(`${baseUrl}/health`);
    assert.equal(healthResp.status, 200);
    const health = (await healthResp.json()) as { ok: boolean; legacyStyleCount: number; poseCount: number };
    assert.equal(health.ok, true);
    assert.ok(health.legacyStyleCount >= 30);
    assert.ok(health.poseCount >= 500);

    const mcpUnauth = await jsonFetch(`${baseUrl}/mcp`, {
      method: 'POST',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assert.equal(mcpUnauth.status, 401);

    const settingsUnauth = await jsonFetch(`${baseUrl}/api/settings`);
    assert.equal(settingsUnauth.status, 401);
  });

  it('claims one-time admin passcode, rejects second claim, and mints a revocable API key', async () => {
    const setup = await jsonFetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      body: { passcode: 'StrongPasscode!99' },
    });
    assert.equal(setup.status, 201);
    const setupBody = (await setup.json()) as { sessionToken: string };
    sessionToken = setupBody.sessionToken;
    assert.ok(sessionToken.startsWith('psess_'));

    const secondSetup = await jsonFetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      body: { passcode: 'AnotherPasscode!99' },
    });
    assert.equal(secondSetup.status, 400);

    const keyResp = await jsonFetch(`${baseUrl}/api/auth/keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { label: 'Automated Test Client' },
    });
    assert.equal(keyResp.status, 201);
    const keyBody = (await keyResp.json()) as { rawToken: string };
    apiKeyToken = keyBody.rawToken;
    assert.ok(apiKeyToken.startsWith('pmcp_'));
  });

  it('exposes all 14 tools via remote Streamable HTTP POST /mcp and executes tool calls', async () => {
    const mcpCall = async (method: string, params?: Record<string, unknown>) => {
      const resp = await jsonFetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKeyToken}`,
          Accept: 'application/json, text/event-stream',
        },
        body: { jsonrpc: '2.0', id: Date.now(), method, ...(params ? { params } : {}) },
      });
      assert.equal(resp.status, 200);
      return (await resp.json()) as { result?: { tools?: Array<{ name: string }>; content?: Array<{ type: string; text?: string; data?: string }> }; error?: unknown };
    };

    const list = await mcpCall('tools/list');
    const names = (list.result?.tools || []).map((t) => t.name);
    for (const required of [
      'generate_image',
      'generate_variations',
      'get_generated_image',
      'get_generation_history',
      'get_generation_settings',
      'update_generation_settings',
      'check_generation_status',
      'cancel_generation_job',
      'preview_assembled_prompt',
      'record_visual_critique',
      'list_pose_registry',
      'get_style_reference_images',
      'export_waifapp_template',
      'import_waifapp_template',
      'list_connected_workers',
    ]) {
      assert.ok(names.includes(required), `Missing MCP tool: ${required}`);
    }

    // preview_assembled_prompt
    const preview = await mcpCall('tools/call', {
      name: 'preview_assembled_prompt',
      arguments: { prompt: 'standing pose outdoors', seed: 0, hand_fix_wording: true },
    });
    const previewJson = JSON.parse(preview.result!.content![0].text!) as {
      options: { seed: string | number; prompt: string };
      handFixApplied: boolean;
    };
    assert.equal(previewJson.options.seed, '0');
    assert.equal(previewJson.handFixApplied, true);
    assert.match(previewJson.options.prompt, /five fingers/i);

    // list_pose_registry
    const poses = await mcpCall('tools/call', {
      name: 'list_pose_registry',
      arguments: { limit: 5 },
    });
    const posesJson = JSON.parse(poses.result!.content![0].text!) as { total: number; poses: unknown[] };
    assert.ok(posesJson.total >= 500);
    assert.equal(posesJson.poses.length, 5);

    // get_style_reference_images returns real JPEG base64 blocks from src/refs/styles/anime
    const refs = await mcpCall('tools/call', {
      name: 'get_style_reference_images',
      arguments: { preset: 'anime' },
    });
    assert.ok(refs.result!.content!.some((c) => c.type === 'image' && Boolean(c.data)));

    // update_generation_settings rejects SSRF URL
    const badSettings = await jsonFetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${apiKeyToken}` },
      body: { perchanceUrl: 'https://169.254.169.254/latest/meta-data' },
    });
    assert.equal(badSettings.status, 400);

    // Signed URL verification works for stored images without Bearer header
    bridge.store.saveImage('img_signedtest', Buffer.from('fake-png-bytes-for-signing-test-only-0123456789012345678901234567890123456789'), 'image/png');
    const signedUrl = bridge.security.signImageUrl('img_signedtest', baseUrl, 60);
    const imgUnauth = await fetch(`${baseUrl}/api/images/img_signedtest`);
    assert.equal(imgUnauth.status, 401);
    const imgSigned = await fetch(signedUrl);
    assert.equal(imgSigned.status, 200);
    const imgTampered = await fetch(`${signedUrl}x`);
    assert.equal(imgTampered.status, 401);

    // Honest generation test when Chromium is absent in container
    const health = (await (await fetch(`${baseUrl}/health`)).json()) as {
      browser: { chromiumAvailable: boolean };
    };
    if (!health.browser.chromiumAvailable) {
      const gen = await mcpCall('tools/call', {
        name: 'generate_image',
        arguments: { prompt: 'standing pose test', wait_for_result: true },
      });
      const genJson = JSON.parse(gen.result!.content![0].text!) as {
        id: string;
        status: string;
        errorCode: string;
      };
      assert.equal(genJson.status, 'failed');
      assert.equal(genJson.errorCode, 'BROWSER_UNAVAILABLE');

      // Record visual critique on the job via MCP
      const crit = await mcpCall('tools/call', {
        name: 'record_visual_critique',
        arguments: {
          job_id: genJson.id,
          author: 'ChatGPT-Test',
          verdict: 'needs_adjustment',
          pose_notes: 'Not generated due to missing Chromium in test container.',
        },
      });
      const critJson = JSON.parse(crit.result!.content![0].text!) as {
        critique: { author: string; verdict: string };
      };
      assert.equal(critJson.critique.author, 'ChatGPT-Test');
      assert.equal(critJson.critique.verdict, 'needs_adjustment');
    }
  });
});

// Minimal valid 67+ byte 1x1 PNG (padded in tEXt chunk? No, valid PNG header + IHDR + tEXt + IDAT + IEND)
const TEST_PNG_BYTES = Buffer.concat([
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
]);
const TEST_PNG_DATA_URL = `data:image/png;base64,${TEST_PNG_BYTES.toString('base64')}`;

describe('T0: Phase 1 Browser-as-Worker Relay & Token Separation', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let sessionToken: string;
  let mcpKey: string;
  let workerToken: string;
  let workerTokenId: string;
  let bridge: ReturnType<typeof createBridgeApp>;

  before(async () => {
    delete process.env.MCP_AUTH_TOKEN;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perchance-worker-t0-'));
    bridge = createBridgeApp({ dataDir: tmpDir, snapshotRoot: process.cwd() });
    server = http.createServer(bridge.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const setup = await jsonFetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      body: { passcode: 'RelayTestPass!42' },
    });
    sessionToken = ((await setup.json()) as { sessionToken: string }).sessionToken;

    const kResp = await jsonFetch(`${baseUrl}/api/auth/keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { label: 'ChatGPT T0' },
    });
    mcpKey = ((await kResp.json()) as { rawToken: string }).rawToken;

    const wResp = await jsonFetch(`${baseUrl}/api/auth/worker-tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { label: 'Android T0' },
    });
    assert.equal(wResp.status, 201);
    const wBody = (await wResp.json()) as { rawToken: string; key: { id: string } };
    workerToken = wBody.rawToken;
    workerTokenId = wBody.key.id;
    assert.ok(workerToken.startsWith('pwk_'));

    // Switch to worker_relay mode.
    const patch = await jsonFetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { executionMode: 'worker_relay' },
    });
    assert.equal(patch.status, 200);
  });

  after(async () => {
    await bridge.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function mcpCall(method: string, params?: Record<string, unknown>) {
    const resp = await jsonFetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mcpKey}`,
        Accept: 'application/json, text/event-stream',
      },
      body: { jsonrpc: '2.0', id: Date.now(), method, ...(params ? { params } : {}) },
    });
    assert.equal(resp.status, 200);
    return (await resp.json()) as {
      result?: {
        isError?: boolean;
        content?: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      };
    };
  }

  it('enforces strict pwk_ vs pmcp_ separation and Perchance-only CORS on /api/worker/*', async () => {
    // pwk_ cannot access /mcp or admin /api/settings
    const mcpWithWorker = await jsonFetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assert.equal(mcpWithWorker.status, 401);

    const adminWithWorker = await jsonFetch(`${baseUrl}/api/settings`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(adminWithWorker.status, 401);

    // pmcp_ cannot access /api/worker/poll
    const pollWithMcp = await fetch(`${baseUrl}/api/worker/poll?workerId=bad&waitMs=1000`, {
      headers: { Authorization: `Bearer ${mcpKey}` },
    });
    assert.equal(pollWithMcp.status, 401);

    // CORS allows perchance.org and blocks unrelated origins
    const okCors = await fetch(`${baseUrl}/api/worker/heartbeat`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://perchance.org' },
    });
    assert.equal(okCors.status, 204);
    assert.equal(okCors.headers.get('access-control-allow-origin'), 'https://perchance.org');

    const badCors = await fetch(`${baseUrl}/api/worker/heartbeat`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);

    // Serves /mcp-worker-bridge.js publicly
    const scriptResp = await fetch(`${baseUrl}/mcp-worker-bridge.js`);
    assert.equal(scriptResp.status, 200);
    assert.match(scriptResp.headers.get('content-type') || '', /javascript/i);
  });

  it('returns clear WORKER_OFFLINE when no browser worker tab is online', async () => {
    const res = await mcpCall('tools/call', {
      name: 'generate_image',
      arguments: { prompt: 'standing pose', wait_for_result: true },
    });
    assert.equal(res.result?.isError, true);
    const body = JSON.parse(res.result!.content![0].text!) as { status: string; errorCode: string; maxAttempts: number };
    assert.equal(body.status, 'failed');
    assert.equal(body.errorCode, 'WORKER_OFFLINE');
    assert.equal(body.maxAttempts, 1);
  });

  it('syncs heartbeat threads/characters, deduplicates idempotency_key, returns ImageContent, and never silently retries errors', async () => {
    // 1. Worker heartbeat
    const hb = await jsonFetch(`${baseUrl}/api/worker/heartbeat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: {
        workerId: 'android_test_1',
        deviceLabel: 'Pixel Test Tab',
        previewReady: true,
        pluginReady: true,
        upscaleReady: true,
        activeThreadId: 7,
        characters: [{ id: 10, name: 'Elena' }],
        threads: [{ id: 7, title: 'Beach Walk', characterId: 10, characterName: 'Elena' }],
      },
    });
    assert.equal(hb.status, 200);

    // 2. list_connected_workers via MCP
    const listWorkers = await mcpCall('tools/call', { name: 'list_connected_workers', arguments: {} });
    const lwJson = JSON.parse(listWorkers.result!.content![0].text!) as {
      onlineWorkerCount: number;
      workers: Array<{ deviceLabel: string; characters: Array<{ name: string }> }>;
    };
    assert.equal(lwJson.onlineWorkerCount, 1);
    assert.equal(lwJson.workers[0].deviceLabel, 'Pixel Test Tab');
    assert.equal(lwJson.workers[0].characters[0].name, 'Elena');

    // 3. Idempotency dedupe (never enqueue twice for same idempotency_key)
    const j1 = await mcpCall('tools/call', {
      name: 'generate_image',
      arguments: { prompt: 'seated by window', character_name: 'Elena', idempotency_key: 'idem_abc_1', wait_for_result: false },
    });
    const j2 = await mcpCall('tools/call', {
      name: 'generate_image',
      arguments: { prompt: 'seated by window', character_name: 'Elena', idempotency_key: 'idem_abc_1', wait_for_result: false },
    });
    const j1Json = JSON.parse(j1.result!.content![0].text!) as { id: string; maxAttempts: number };
    const j2Json = JSON.parse(j2.result!.content![0].text!) as { id: string };
    assert.equal(j1Json.id, j2Json.id);
    assert.equal(j1Json.maxAttempts, 1);

    // Worker polls and gets j1
    const poll1 = await fetch(`${baseUrl}/api/worker/poll?workerId=android_test_1&waitMs=2000`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(poll1.status, 200);
    const poll1Body = (await poll1.json()) as { job: { jobId: string; characterName: string } };
    assert.equal(poll1Body.job.jobId, j1Json.id);
    assert.equal(poll1Body.job.characterName, 'Elena');

    // Upload real PNG bytes + actual metadata (seed "0", guidance 12, 512x768)
    const upload = await jsonFetch(`${baseUrl}/api/worker/jobs/${poll1Body.job.jobId}/result`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: {
        workerId: 'android_test_1',
        imageDataUrl: TEST_PNG_DATA_URL,
        constructedPrompt: 'ASSEMBLED_BY_WAIFAPP: seated by window',
        seed: '0',
        guidanceScale: 12,
        resolution: '512x768',
        width: 512,
        height: 768,
        upscale: 1,
        warnings: ['negativePrompt ignored by FLUX'],
      },
    });
    assert.equal(upload.status, 200);

    // Fetch via MCP get_generated_image and verify base64 ImageContent + actual metadata
    const got = await mcpCall('tools/call', {
      name: 'get_generated_image',
      arguments: { job_id: j1Json.id, include_base64: true },
    });
    const imgBlock = got.result!.content!.find((c) => c.type === 'image');
    const txtBlock = got.result!.content!.find((c) => c.type === 'text');
    assert.ok(imgBlock && imgBlock.data === TEST_PNG_BYTES.toString('base64'));
    assert.equal(imgBlock?.mimeType, 'image/png');
    const meta = JSON.parse(txtBlock!.text!) as {
      constructedPrompt: string;
      seedPayload: string;
      guidanceScale: number;
      warnings: string[];
    };
    assert.equal(meta.constructedPrompt, 'ASSEMBLED_BY_WAIFAPP: seated by window');
    assert.equal(meta.seedPayload, '0');
    assert.equal(meta.guidanceScale, 12);
    assert.deepEqual(meta.warnings, ['negativePrompt ignored by FLUX']);

    // 4. Zero silent retry when worker reports error
    const errWait = mcpCall('tools/call', {
      name: 'generate_image',
      arguments: { prompt: 'fail me once', wait_for_result: true },
    });
    const poll2 = await fetch(`${baseUrl}/api/worker/poll?workerId=android_test_1&waitMs=3000`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(poll2.status, 200);
    const poll2Body = (await poll2.json()) as { job: { jobId: string } };
    const failPost = await jsonFetch(`${baseUrl}/api/worker/jobs/${poll2Body.job.jobId}/error`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: { workerId: 'android_test_1', errorCode: 'PLUGIN_FAIL', error: 'Turnstile expired' },
    });
    assert.equal(failPost.status, 200);

    const errResult = await errWait;
    assert.equal(errResult.result?.isError, true);
    const errMeta = JSON.parse(errResult.result!.content![0].text!) as {
      status: string;
      attempts: number;
      maxAttempts: number;
      error: string;
    };
    assert.equal(errMeta.status, 'failed');
    assert.equal(errMeta.attempts, 1);
    assert.equal(errMeta.maxAttempts, 1);
    assert.match(errMeta.error, /Turnstile expired/);

    // Verify queue is empty (no silent retry enqueued)
    const pollEmpty = await fetch(`${baseUrl}/api/worker/poll?workerId=android_test_1&waitMs=1000`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(pollEmpty.status, 204);

    // Worker-token ownership enforcement: mint a second pwk_ token and verify it cannot hijack
    // Token 1's workerId or submit results/errors for Token 1's dispatched jobs.
    const w2Resp = await jsonFetch(`${baseUrl}/api/auth/worker-tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { label: 'Android Attacker T0' },
    });
    assert.equal(w2Resp.status, 201);
    const w2Body = (await w2Resp.json()) as { rawToken: string; key: { id: string } };
    const attackerToken = w2Body.rawToken;
    const attackerKeyId = w2Body.key.id;

    // Cross-token heartbeat with victim workerId -> 403
    const hijackHb = await jsonFetch(`${baseUrl}/api/worker/heartbeat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attackerToken}` },
      body: { workerId: 'android_test_1' },
    });
    assert.equal(hijackHb.status, 403);

    // Cross-token poll with victim workerId -> 403
    const hijackPoll = await fetch(`${baseUrl}/api/worker/poll?workerId=android_test_1&waitMs=1000`, {
      headers: { Authorization: `Bearer ${attackerToken}` },
    });
    assert.equal(hijackPoll.status, 403);

    // Spoofing another token's wrk_ keyId as workerId -> 403
    const spoofKeyId = await jsonFetch(`${baseUrl}/api/worker/heartbeat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: { workerId: attackerKeyId },
    });
    assert.equal(spoofKeyId.status, 403);

    // Dispatch a legitimate job to Token 1 (android_test_1)
    const ownedJobResp = await mcpCall('tools/call', {
      name: 'generate_image',
      arguments: { prompt: 'ownership check job', wait_for_result: false },
    });
    const ownedJobId = (JSON.parse(ownedJobResp.result!.content![0].text!) as { id: string }).id;
    const ownedPoll = await fetch(`${baseUrl}/api/worker/poll?workerId=android_test_1&waitMs=2000`, {
      headers: { Authorization: `Bearer ${workerToken}` },
    });
    assert.equal(ownedPoll.status, 200);

    // Attacker tries result upload with victim workerId -> 403
    const hijackResultSpoof = await jsonFetch(`${baseUrl}/api/worker/jobs/${ownedJobId}/result`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attackerToken}` },
      body: { workerId: 'android_test_1', imageDataUrl: TEST_PNG_DATA_URL },
    });
    assert.equal(hijackResultSpoof.status, 403);

    // Attacker tries result upload omitting workerId -> 403
    const hijackResultNoId = await jsonFetch(`${baseUrl}/api/worker/jobs/${ownedJobId}/result`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attackerToken}` },
      body: { imageDataUrl: TEST_PNG_DATA_URL },
    });
    assert.equal(hijackResultNoId.status, 403);

    // Attacker tries result upload with its own workerId -> 403
    const hijackResultOwnId = await jsonFetch(`${baseUrl}/api/worker/jobs/${ownedJobId}/result`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attackerToken}` },
      body: { workerId: 'android_attacker_1', imageDataUrl: TEST_PNG_DATA_URL },
    });
    assert.equal(hijackResultOwnId.status, 403);

    // Attacker tries error report on Token 1's job -> 403
    const hijackError = await jsonFetch(`${baseUrl}/api/worker/jobs/${ownedJobId}/error`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${attackerToken}` },
      body: { workerId: 'android_attacker_1', errorCode: 'SPOOF', error: 'nope' },
    });
    assert.equal(hijackError.status, 403);

    // Legitimate owner Token 1 can still complete the job -> 200
    const legitComplete = await jsonFetch(`${baseUrl}/api/worker/jobs/${ownedJobId}/result`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: { workerId: 'android_test_1', imageDataUrl: TEST_PNG_DATA_URL, seed: '123', resolution: '512x768' },
    });
    assert.equal(legitComplete.status, 200);

    // Revoking worker token blocks further heartbeats
    const rev = await jsonFetch(`${baseUrl}/api/auth/worker-tokens/${workerTokenId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    assert.equal(rev.status, 200);
    const afterRev = await jsonFetch(`${baseUrl}/api/worker/heartbeat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerToken}` },
      body: { workerId: 'android_test_1' },
    });
    assert.equal(afterRev.status, 401);
  });
});

describe('T1: Standalone Browser Bridge Script Contract Simulation (NOT a real Perchance image)', () => {
  it('passes node --check syntax validation and rejects off-screen -9999px positioning', () => {
    const scriptPath = path.resolve(process.cwd(), 'src', 'mcp-worker-bridge.js');
    execFileSync(process.execPath, ['--check', scriptPath], { stdio: 'pipe' });
    const raw = fs.readFileSync(scriptPath, 'utf8');
    assert.doesNotMatch(raw, /left\s*:\s*-9999px/i, 'iframeHost must not be positioned off-screen at left:-9999px');
    assert.match(
      raw,
      /position:fixed;left:0;top:0;width:360px;height:540px;opacity:0\.01;pointer-events:none;overflow:hidden;/,
      'iframeHost must keep exact in-viewport positioning for Perchance IntersectionObserver',
    );
  });

  it('calls __waWaitForImageSlot(20000), waPreviewImageRequest, mounts iframeHtml inside viewport, enforces strict thread selection, respects explicit upscale=1, shows privacy disclosure, deduplicates jobId, and never retries on error', async () => {
    const scriptPath = path.resolve(process.cwd(), 'src', 'mcp-worker-bridge.js');
    const code = fs.readFileSync(scriptPath, 'utf8');

    const storage = new Map<string, string>();
    const elements: Array<{
      tag: string;
      id: string;
      textContent: string;
      innerHTML: string;
      style: Record<string, string>;
      children: unknown[];
      appendChild: (c: unknown) => unknown;
    }> = [];
    const makeEl = (tag: string) => {
      const el = {
        tag,
        id: '',
        type: '',
        placeholder: '',
        value: '',
        textContent: '',
        innerHTML: '',
        dataset: {} as Record<string, string>,
        style: { cssText: '', display: '' },
        children: [] as unknown[],
        onclick: null as null | (() => void),
        appendChild(c: unknown) {
          this.children.push(c);
          return c;
        },
      };
      elements.push(el);
      return el;
    };

    const postedUrls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const callOrder: string[] = [];
    let waitSlotArg: number | null = null;
    let pluginCallCount = 0;
    let previewCallCount = 0;
    let lastPreviewAuthorId: number | null = null;
    let upscaleFactor: number | null = null;
    let chatDefaultUpscale: 1 | 2 = 1;
    let shouldFailPlugin = false;

    const sandbox: Record<string, unknown> = {
      URL,
      console,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      AbortController,
      navigator: { userAgent: 'MockAndroidChrome/1.0' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
      document: {
        readyState: 'complete',
        hidden: false,
        body: makeEl('body'),
        createElement: makeEl,
        addEventListener: () => {},
      },
      addEventListener: () => {},
      activeThreadId: 7,
      db: {
        characters: {
          toArray: async () => [
            { id: 10, name: 'Elena' },
            { id: 20, name: 'Mira' },
          ],
        },
        threads: {
          get: async (id: number | string) => {
            if (String(id) === '7') return { id: 7, characterId: 10, name: 'Main Chat' };
            if (String(id) === '8') return { id: 8, characterId: 20, name: 'Mira Chat' };
            return undefined;
          },
          toArray: async () => [
            { id: 7, characterId: 10, name: 'Main Chat' },
            { id: 8, characterId: 20, name: 'Mira Chat' },
          ],
        },
      },
      __waWaitForImageSlot: async (maxWaitMs: number) => {
        waitSlotArg = maxWaitMs;
        callOrder.push('waitSlot');
      },
      waPreviewImageRequest: async (thread: { id: number }, corePrompt: string, authorId: number) => {
        previewCallCount++;
        lastPreviewAuthorId = authorId;
        callOrder.push('preview');
        return {
          options: {
            prompt: `LOCKED_PREFIX ${corePrompt}`,
            negativePrompt: 'compat-neg',
            seed: '0',
            guidanceScale: 12,
            resolution: '512x768',
            removeBackground: false,
          },
          upscale: chatDefaultUpscale,
          warnings: ['simulated-warning'],
          _meta: { threadId: thread.id, authorId },
        };
      },
      root: {
        textToImagePlugin: (opts: Record<string, unknown>) => {
          pluginCallCount++;
          callOrder.push('plugin');
          if (shouldFailPlugin) {
            return {
              iframeHtml: '<iframe data-fail="1"></iframe>',
              onFinishPromise: Promise.reject(new Error('Simulated Perchance error')),
            };
          }
          assert.equal(opts.hideGalleryButtons, true);
          return {
            iframeHtml: '<iframe id="mock-perchance-plugin"></iframe>',
            onFinishPromise: Promise.resolve({
              canvas: { width: 512, height: 768, toDataURL: () => TEST_PNG_DATA_URL },
              inputs: opts,
            }),
          };
        },
      },
      waImageConfig: {
        upscale: (canvas: { width: number; height: number; toDataURL: () => string }, factor: number) => {
          upscaleFactor = factor;
          return { width: canvas.width * factor, height: canvas.height * factor, toDataURL: canvas.toDataURL };
        },
        readInputs: (inputs: Record<string, unknown>) => ({
          prompt: inputs.prompt,
          seed: inputs.seed,
          guidanceScale: inputs.guidanceScale,
          resolution: inputs.resolution,
        }),
      },
      fetch: async (url: string, init?: { body?: string }) => {
        const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
        postedUrls.push({ url, body });
        return { ok: true, status: 200, text: async () => '{}' };
      },
    };
    sandbox.window = sandbox;

    vm.runInNewContext(code, sandbox);

    const handle = sandbox.waMcpWorkerBridge as {
      configure: (opts: { relayUrl: string; deviceToken: string }) => void;
      executeJobForTest: (job: Record<string, unknown>) => Promise<void>;
      resolveThreadAndCharacter: (job: Record<string, unknown>) => Promise<{ thread: { id: number; characterId: number }; authorId: number }>;
    };
    handle.configure({ relayUrl: 'https://relay.example.com', deviceToken: 'pwk_test_only_token' });

    // Confirm config stored only in localStorage
    const savedRaw = storage.get('waMcpWorkerBridgeConfigV1') || '';
    assert.match(savedRaw, /https:\/\/relay\.example\.com/);
    assert.match(savedRaw, /pwk_test_only_token/);

    // Confirm visible privacy disclosure in worker panel
    const privacyEl = elements.find((e) => e.id === 'waMcpPrivacyNotice');
    assert.ok(privacyEl, 'Expected visible privacy disclosure element');
    assert.equal(
      privacyEl!.textContent,
      'Prompts, generated images, and thread/character names are sent to your relay URL. Token stays in this browser.',
    );

    // Confirm iframeHost is positioned inside viewport (never left:-9999px)
    const iframeHost = elements.find(
      (e) =>
        e.style.cssText.includes('position:fixed;') &&
        e.style.cssText.includes('left:0;') &&
        e.style.cssText.includes('opacity:0.01;') &&
        e.style.cssText.includes('pointer-events:none;'),
    );
    assert.ok(iframeHost, 'Expected in-viewport iframeHost container');
    assert.equal(iframeHost!.style.cssText.includes('-9999'), false);

    // Strict thread selection regression tests (no silent fallback to db.threads.toArray()[0])
    await assert.rejects(
      () => handle.resolveThreadAndCharacter({ threadId: 999 }),
      /not found/i,
    );
    await assert.rejects(
      () => handle.resolveThreadAndCharacter({ characterName: 'NonExistent' }),
      /not found/i,
    );
    await assert.rejects(
      () => handle.resolveThreadAndCharacter({ threadId: 7, characterId: 20 }),
      /belongs to characterId/i,
    );
    await assert.rejects(
      () => handle.resolveThreadAndCharacter({ threadId: 7, characterName: 'Mira' }),
      /does not match characterName/i,
    );
    const resolvedMira = await handle.resolveThreadAndCharacter({ characterName: 'Mira' });
    assert.equal(resolvedMira.thread.id, 8);
    assert.equal(resolvedMira.authorId, 20);

    // No explicit thread and no activeThreadId must throw instead of silently grabbing threads[0]
    sandbox.activeThreadId = null;
    await assert.rejects(
      () => handle.resolveThreadAndCharacter({ prompt: 'missing context' }),
      /No explicit threadId\/character/i,
    );
    sandbox.activeThreadId = 7;

    // 1. Execute successful job with explicit upscale: 2 & verify __waWaitForImageSlot(20000) order
    await handle.executeJobForTest({
      jobId: 'job_sim_1',
      prompt: 'standing pose',
      characterName: 'Elena',
      seed: 0,
      guidanceScale: 12,
      resolution: '512x768',
      upscale: 2,
      timeoutMs: 30000,
    });

    assert.equal(waitSlotArg, 20000);
    assert.deepEqual(callOrder, ['preview', 'waitSlot', 'plugin']);
    assert.equal(lastPreviewAuthorId, 10);
    assert.equal(previewCallCount, 1);
    assert.equal(pluginCallCount, 1);
    assert.equal(upscaleFactor, 2);
    const resultPost = postedUrls.find((p) => p.url.endsWith('/api/worker/jobs/job_sim_1/result'));
    assert.ok(resultPost, 'Expected result upload POST');
    assert.equal(resultPost!.body.width, 1024);
    assert.equal(resultPost!.body.height, 1536);
    assert.equal(resultPost!.body.seed, '0');
    assert.equal(resultPost!.body.upscale, 2);
    assert.equal(iframeHost!.innerHTML, '', 'Expected iframeHost cleared after completion');

    // 2. Explicit upscale: 1 MUST override chat's configured upscale: 2
    chatDefaultUpscale = 2;
    await handle.executeJobForTest({
      jobId: 'job_sim_upscale1',
      prompt: 'native 1x request',
      characterName: 'Elena',
      upscale: 1,
      timeoutMs: 30000,
    });
    assert.equal(upscaleFactor, 1);
    const up1Post = postedUrls.find((p) => p.url.endsWith('/api/worker/jobs/job_sim_upscale1/result'));
    assert.ok(up1Post, 'Expected upscale=1 result upload POST');
    assert.equal(up1Post!.body.width, 512);
    assert.equal(up1Post!.body.height, 768);
    assert.equal(up1Post!.body.upscale, 1);

    // 3. Omitting upscale falls back to chat's configured upscale: 2
    await handle.executeJobForTest({
      jobId: 'job_sim_upscale_default',
      prompt: 'fallback upscale request',
      characterName: 'Elena',
      timeoutMs: 30000,
    });
    assert.equal(upscaleFactor, 2);

    // Duplicate jobId is ignored without calling plugin again
    const callsBeforeDup = pluginCallCount;
    await handle.executeJobForTest({ jobId: 'job_sim_1', prompt: 'duplicate' });
    assert.equal(pluginCallCount, callsBeforeDup);

    // Failed generation reports error once and performs ZERO retries
    shouldFailPlugin = true;
    await handle.executeJobForTest({ jobId: 'job_sim_fail', prompt: 'will fail' });
    assert.equal(pluginCallCount, callsBeforeDup + 1);
    const errPost = postedUrls.find((p) => p.url.endsWith('/api/worker/jobs/job_sim_fail/error'));
    assert.ok(errPost, 'Expected error report POST');
    assert.match(String(errPost!.body.error), /Simulated Perchance error/);
  });
});

describe('Worker identity rotation & Clear reset regression', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let sessionToken: string;
  let tokenA: string;
  let tokenB: string;
  let bridge: ReturnType<typeof createBridgeApp>;

  before(async () => {
    delete process.env.MCP_AUTH_TOKEN;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perchance-worker-rot-'));
    bridge = createBridgeApp({ dataDir: tmpDir, snapshotRoot: process.cwd() });
    server = http.createServer(bridge.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const setup = await jsonFetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      body: { passcode: 'RotateTestPass!11' },
    });
    sessionToken = ((await setup.json()) as { sessionToken: string }).sessionToken;

    const wA = await jsonFetch(`${baseUrl}/api/auth/worker-tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { label: 'Token A' },
    });
    tokenA = ((await wA.json()) as { rawToken: string }).rawToken;

    const wB = await jsonFetch(`${baseUrl}/api/auth/worker-tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: { label: 'Token B' },
    });
    tokenB = ((await wB.json()) as { rawToken: string }).rawToken;
  });

  after(async () => {
    await bridge.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rotates workerId on token change, keeps it when unchanged, resets it on Clear, persists before first heartbeat, and succeeds against real server ownership checks', async () => {
    const scriptPath = path.resolve(process.cwd(), 'src', 'mcp-worker-bridge.js');
    const code = fs.readFileSync(scriptPath, 'utf8');

    const storage = new Map<string, string>();
    const elements: Array<{
      tag: string;
      id: string;
      type: string;
      placeholder: string;
      value: string;
      textContent: string;
      innerHTML: string;
      dataset: Record<string, string>;
      style: { cssText: string; display: string };
      children: unknown[];
      onclick: null | (() => void);
      appendChild: (c: unknown) => unknown;
    }> = [];
    const makeEl = (tag: string) => {
      const el = {
        tag,
        id: '',
        type: '',
        placeholder: '',
        value: '',
        textContent: '',
        innerHTML: '',
        dataset: {} as Record<string, string>,
        style: { cssText: '', display: '' },
        children: [] as unknown[],
        onclick: null as null | (() => void),
        appendChild(c: unknown) {
          this.children.push(c);
          return c;
        },
      };
      elements.push(el);
      return el;
    };

    const heartbeats: Array<{
      workerIdInBody: string;
      workerIdInStorageAtSend: string;
      tokenUsed: string;
      status: number;
    }> = [];

    const sandbox: Record<string, unknown> = {
      URL,
      console,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      AbortController,
      navigator: { userAgent: 'RotationRegressionMock/1.0' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
      },
      document: {
        readyState: 'complete',
        hidden: false,
        body: makeEl('body'),
        createElement: makeEl,
        addEventListener: () => {},
      },
      addEventListener: () => {},
      fetch: async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => {
        if (url.endsWith('/api/worker/heartbeat')) {
          const body = JSON.parse(init?.body || '{}') as { workerId: string };
          const saved = JSON.parse(storage.get('waMcpWorkerBridgeConfigV1') || '{}') as { workerId?: string };
          const resp = await fetch(url, init);
          heartbeats.push({
            workerIdInBody: body.workerId,
            workerIdInStorageAtSend: saved.workerId || '',
            tokenUsed: init?.headers?.Authorization || '',
            status: resp.status,
          });
          return resp;
        }
        // Yield asynchronously and respect AbortSignal so pollLoop never tight-spins the event loop
        return new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve({ ok: true, status: 204, text: async () => '' }), 50);
          if (init?.signal) {
            if (init.signal.aborted) {
              clearTimeout(t);
              reject(new Error('aborted'));
              return;
            }
            init.signal.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                reject(new Error('aborted'));
              },
              { once: true },
            );
          }
        });
      },
    };
    sandbox.window = sandbox;

    vm.runInNewContext(code, sandbox);

    const handle = sandbox.waMcpWorkerBridge as {
      getState: () => { enabled: boolean; workerId: string };
      configure: (opts: { relayUrl?: string; deviceToken?: string; deviceLabel?: string }) => void;
      disable: () => void;
    };

    try {
      const urlInput = elements.find((e) => e.tag === 'input' && e.type === 'url')!;
      const tokenInput = elements.find((e) => e.tag === 'input' && e.type === 'password')!;
      const buttons = elements.filter((e) => e.tag === 'button');
      const enableBtn = buttons.find((e) => e.textContent === 'Enable Bridge')!;
      const clearBtn = buttons.find((e) => e.textContent === 'Clear')!;
      assert.ok(urlInput && tokenInput && enableBtn && clearBtn);

      const initialWorkerId = handle.getState().workerId;
      assert.ok(initialWorkerId.startsWith('android_'));

      // 1. First enable with Token A rotates from initial blank-token ID, persists BEFORE heartbeat, and succeeds (200)
      urlInput.value = baseUrl;
      tokenInput.value = tokenA;
      enableBtn.onclick!();
      await new Promise((r) => setTimeout(r, 40));

      const workerIdA = handle.getState().workerId;
      assert.notEqual(workerIdA, initialWorkerId);
      assert.equal(heartbeats.length, 1);
      assert.equal(heartbeats[0].workerIdInBody, workerIdA);
      assert.equal(heartbeats[0].workerIdInStorageAtSend, workerIdA);
      assert.equal(heartbeats[0].tokenUsed, `Bearer ${tokenA}`);
      assert.equal(heartbeats[0].status, 200);

      // 2. Disable and re-enable with the SAME unchanged Token A keeps exact same workerIdA
      enableBtn.onclick!(); // disable
      assert.equal(handle.getState().enabled, false);
      assert.equal(handle.getState().workerId, workerIdA);

      enableBtn.onclick!(); // re-enable unchanged token
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(handle.getState().workerId, workerIdA);
      assert.equal(heartbeats[1].workerIdInBody, workerIdA);
      assert.equal(heartbeats[1].status, 200);

      // 3. Configure with unchanged Token A also preserves workerIdA
      handle.configure({ deviceToken: tokenA });
      assert.equal(handle.getState().workerId, workerIdA);

      // 4. Replace Token A -> Token B via UI rotates to fresh workerIdB, persists BEFORE heartbeat, and gets 200
      handle.disable();
      tokenInput.value = tokenB;
      enableBtn.onclick!();
      await new Promise((r) => setTimeout(r, 40));

      const workerIdB = handle.getState().workerId;
      assert.notEqual(workerIdB, workerIdA);
      const hbB = heartbeats[heartbeats.length - 1];
      assert.equal(hbB.workerIdInBody, workerIdB);
      assert.equal(hbB.workerIdInStorageAtSend, workerIdB);
      assert.equal(hbB.tokenUsed, `Bearer ${tokenB}`);
      assert.equal(hbB.status, 200);

      // 5. Server ownership check MUST remain strict: Token B replaying workerIdA is still 403
      const replayResp = await jsonFetch(`${baseUrl}/api/worker/heartbeat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenB}` },
        body: { workerId: workerIdA },
      });
      assert.equal(replayResp.status, 403);

      // 6. configure() replacing Token B -> Token A rotates to fresh workerIdC
      handle.disable();
      handle.configure({ deviceToken: tokenA });
      const workerIdC = handle.getState().workerId;
      assert.notEqual(workerIdC, workerIdB);
      assert.notEqual(workerIdC, workerIdA);
      const savedAfterCfg = JSON.parse(storage.get('waMcpWorkerBridgeConfigV1') || '{}') as { workerId: string };
      assert.equal(savedAfterCfg.workerId, workerIdC);

      // 7. Clear resets relayUrl, deviceToken, inputs, enabled, and rotates workerId
      clearBtn.onclick!();
      const workerIdAfterClear = handle.getState().workerId;
      assert.notEqual(workerIdAfterClear, workerIdC);
      assert.equal(handle.getState().enabled, false);
      assert.equal(urlInput.value, '');
      assert.equal(tokenInput.value, '');
      const savedAfterClear = JSON.parse(storage.get('waMcpWorkerBridgeConfigV1') || '{}') as {
        enabled: boolean;
        relayUrl: string;
        deviceToken: string;
        workerId: string;
      };
      assert.equal(savedAfterClear.enabled, false);
      assert.equal(savedAfterClear.relayUrl, '');
      assert.equal(savedAfterClear.deviceToken, '');
      assert.equal(savedAfterClear.workerId, workerIdAfterClear);
    } finally {
      handle.disable();
    }
  });
});

describe('Admin session cookie refresh persistence & CSRF guard', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let bridge: ReturnType<typeof createBridgeApp>;

  before(async () => {
    delete process.env.MCP_AUTH_TOKEN;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perchance-cookie-auth-'));
    bridge = createBridgeApp({ dataDir: tmpDir, snapshotRoot: process.cwd() });
    server = http.createServer(bridge.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await bridge.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists console login across refreshes with HttpOnly SameSite=Lax cookie, blocks /mcp cookie auth, enforces CSRF origin check, and clears on logout', async () => {
    // 1. Setup issues HttpOnly, SameSite=Lax, Path=/ session cookie
    const setupResp = await jsonFetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      body: { passcode: 'CookiePass!123' },
    });
    assert.equal(setupResp.status, 201);
    const setupCookieHeader = setupResp.headers.get('set-cookie') || '';
    assert.match(setupCookieHeader, /pmcp_session=psess_/);
    assert.match(setupCookieHeader, /HttpOnly/i);
    assert.match(setupCookieHeader, /SameSite=Lax/i);
    assert.match(setupCookieHeader, /Path=\//i);
    assert.match(setupCookieHeader, /Max-Age=86400/i);
    const cookiePair = setupCookieHeader.split(';')[0];

    // 2. HTTPS forwarded proto adds Secure attribute on login
    const loginHttpsResp = await jsonFetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'X-Forwarded-Proto': 'https' },
      body: { passcode: 'CookiePass!123' },
    });
    assert.equal(loginHttpsResp.status, 200);
    const loginCookieHeader = loginHttpsResp.headers.get('set-cookie') || '';
    assert.match(loginCookieHeader, /Secure/i);
    const activeCookiePair = loginCookieHeader.split(';')[0];
    assert.notEqual(activeCookiePair, cookiePair);

    // 3. Simulated page refresh: ONLY Cookie header (no Authorization header)
    const statusResp = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Cookie: activeCookiePair },
    });
    assert.equal(statusResp.status, 200);
    const statusJson = (await statusResp.json()) as { authenticated: boolean; authMethod: string };
    assert.equal(statusJson.authenticated, true);
    assert.equal(statusJson.authMethod, 'session');

    const settingsResp = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: activeCookiePair },
    });
    assert.equal(settingsResp.status, 200);

    // 4. Console MCP tester works after refresh via /api/mcp/test with Cookie
    const mcpTestResp = await jsonFetch(`${baseUrl}/api/mcp/test`, {
      method: 'POST',
      headers: {
        Cookie: activeCookiePair,
        Origin: baseUrl,
        Accept: 'application/json, text/event-stream',
      },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    assert.equal(mcpTestResp.status, 200);

    // 5. /mcp endpoint remains strictly Bearer-only (rejects cookie-only requests)
    const mcpCookieOnly = await jsonFetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Cookie: activeCookiePair,
        Accept: 'application/json, text/event-stream',
      },
      body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    });
    assert.equal(mcpCookieOnly.status, 401);

    // 6. Cookie containing pmcp_ API key is rejected
    const keyResp = await jsonFetch(`${baseUrl}/api/auth/keys`, {
      method: 'POST',
      headers: { Cookie: activeCookiePair, Origin: baseUrl },
      body: { label: 'Cookie Rejection Check' },
    });
    assert.equal(keyResp.status, 201);
    const rawMcpKey = ((await keyResp.json()) as { rawToken: string }).rawToken;
    const spoofCookie = await fetch(`${baseUrl}/api/settings`, {
      headers: { Cookie: `pmcp_session=${encodeURIComponent(rawMcpKey)}` },
    });
    assert.equal(spoofCookie.status, 401);

    // 7. Cross-origin mutating cookie request is blocked by CSRF guard (403)
    const csrfBlocked = await jsonFetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { Cookie: activeCookiePair, Origin: 'https://evil.example.com' },
      body: { executionMode: 'worker_relay' },
    });
    assert.equal(csrfBlocked.status, 403);

    // Same-origin mutating cookie request succeeds (200)
    const sameOriginOk = await jsonFetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { Cookie: activeCookiePair, Origin: baseUrl },
      body: { executionMode: 'worker_relay' },
    });
    assert.equal(sameOriginOk.status, 200);

    // 8. Logout revokes session server-side and clears cookie (Max-Age=0)
    const logoutResp = await jsonFetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: activeCookiePair, Origin: baseUrl },
    });
    assert.equal(logoutResp.status, 200);
    assert.match(logoutResp.headers.get('set-cookie') || '', /Max-Age=0/i);

    const statusAfterLogout = await fetch(`${baseUrl}/api/auth/status`, {
      headers: { Cookie: activeCookiePair },
    });
    const afterLogoutJson = (await statusAfterLogout.json()) as { authenticated: boolean; authMethod: string };
    assert.equal(afterLogoutJson.authenticated, false);
    assert.equal(afterLogoutJson.authMethod, 'none');

    // 9. Rotate passcode revokes prior cookie and issues fresh HttpOnly cookie
    const rotateResp = await jsonFetch(`${baseUrl}/api/auth/rotate-passcode`, {
      method: 'POST',
      headers: { Cookie: cookiePair, Origin: baseUrl },
      body: { currentPasscode: 'CookiePass!123', newPasscode: 'RotatedPass!456' },
    });
    assert.equal(rotateResp.status, 200);
    const rotatedCookieHeader = rotateResp.headers.get('set-cookie') || '';
    assert.match(rotatedCookieHeader, /pmcp_session=psess_/);
    assert.match(rotatedCookieHeader, /HttpOnly/i);
    const rotatedCookiePair = rotatedCookieHeader.split(';')[0];

    const oldStatus = await fetch(`${baseUrl}/api/auth/status`, { headers: { Cookie: cookiePair } });
    assert.equal(((await oldStatus.json()) as { authenticated: boolean }).authenticated, false);

    const newStatus = await fetch(`${baseUrl}/api/auth/status`, { headers: { Cookie: rotatedCookiePair } });
    assert.equal(((await newStatus.json()) as { authenticated: boolean }).authenticated, true);
  });
});

