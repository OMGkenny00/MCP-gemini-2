# Perchance Image Generation MCP Bridge (WaifApp v41)

A remotely accessible **Model Context Protocol (MCP)** server and web control console that lets ChatGPT directly operate your existing **Perchance WaifApp (`ai-character-chat`)** image generator, inspect actual generated images (base64 MCP image blocks + HMAC-signed URLs), record visual critiques, adjust prompts/settings, and run pose comparison sweeps without manually downloading or uploading files.

## Verified WaifApp Snapshot Findings

The bridge parses your untouched snapshot files at startup (no `eval`, originals preserved in `src/backup/`, `main.pjs`, `src/*.js`, `src/pose-library/`, and `src/refs/`):

- **Generator URL:** `https://perchance.org/ai-character-chat` importing `text-to-image-plugin` (`main.pjs`)
- **Backend:** FLUX (schnell-class) via Perchance `textToImagePlugin` (`src/PRESETS.md`)
- **Negative prompts:** Preserved in `imagePromptSufNeg`/`negativePrompt` for compatibility and flagged with a warning, since `PRESETS.md` verified the current FLUX backend ignores negative prompts
- **Resolutions:** `512x768` (portrait) and `768x512` (landscape) only — square (`512x512`, `768x768`, `1:1`) requests normalize to `512x768` portrait with a warning
- **Seed handling:** Seed `0` is coerced to string `"0"` (matching the `textToImagePlugin` workaround); `pinFirstSeed` replicates `waChatStartSeed`; canonical repo test seeds are `295839067`, `1234567`, `4242424`
- **Guidance floors:** Default `7`; `anatomyGuard` raises implicit floor to `12`; extreme close-ups raise implicit floor to `15` (explicit guidance overrides)
- **Prompt budget:** `4000` chars truncated with `fitMiddle()` (62% head + locked tail preserved)
- **Upscale:** `1` (native) or `2` (post-render browser canvas resize)
- **Special WaifApp rules:** `dollModerateLookText()`, `isExtremeCloseUpShot()`, `isLowerWaistCloseUpShot()` (no-hair clause), `SPEC.md` hand-fix ladder wording, `WA_PICMODES`, `waLegacyImageStyles`, `IMAGE_STYLES`, `enhancements`, and the 500-pose `POSE-REGISTRY.txt` (+ `L-01..L-07`)

> **Honesty note:** This bridge **never** fabricates images or hardcoded quality scores. External assistants (ChatGPT) visually evaluate the real images and record critiques via `record_visual_critique`. If Chromium is unavailable in a runtime container, `/health` reports `chromiumAvailable: false` and generation jobs return an explicit `BROWSER_UNAVAILABLE` error.

## Architecture

- **`server/waifappLoader.ts`** — Safe static parser for the WaifApp snapshot assets
- **`server/waifappAssembler.ts`** — Faithful TypeScript port of WaifApp prompt construction, tokenization, `combinePrompt()`, `fitMiddle()`, mood/pose/close-up/anatomy rules, and v2 JSON template import/export
- **`server/perchanceEngine.ts`** — Persistent Playwright (`playwright-core`) Chromium session manager with `plugin_call` (exact `window.root.textToImagePlugin`) and configurable `dom_fallback` selectors, queue, retries, timeouts, and `AbortController` cancellation
- **`server/mcp.ts`** — Official `@modelcontextprotocol/sdk` Streamable HTTP MCP server (`POST /mcp`)
- **`server/security.ts`** — Constant-time `MCP_AUTH_TOKEN`, one-time `scrypt` admin passcode claim, SHA-256 hashed revocable API keys (`pmcp_...`), HMAC-signed image URLs, path-traversal guards, and strict SSRF allowlist (`perchance.org`)
- **`server/store.ts`** — Atomic JSON persistence (`data/bridge-state.json`) and image storage (`data/images/`)
- **`server/workerRelay.ts`** — Phase 1 Browser-as-Worker relay queue (serial dispatch, `idempotencyKey` dedupe, 20s long-poll, timeouts, zero silent retry)
- **`src/mcp-worker-bridge.js`** — Standalone additive browser script for the live Perchance tab (`localStorage`-only credentials, read-only IndexedDB lookup, `window.waPreviewImageRequest()`, `root.textToImagePlugin()`, `waImageConfig.upscale()`)
- **`server.ts`** — Express server serving `/health`, `/mcp`, `/mcp-worker-bridge.js`, `/api/worker/*` (Perchance CORS + `pwk_...` auth), `/api/*`, and the React studio console (`src/`)

## Remote MCP Tools (15)

| Tool | Purpose |
| --- | --- |
| `generate_image` | Generate one image via Perchance (routes to `worker_relay` Android tab or Playwright engine); returns base64 image block + signed URL + assembled prompt/seed/settings/warnings |
| `generate_variations` | Run 1–8 variations (`seed_sweep`, `guidance_sweep`, `preset_compare`, `prompt_variants`, `resolution_compare`) |
| `get_generated_image` | Retrieve a stored image by `job_id` or `image_id` as base64 + signed URL + metadata + critique |
| `get_generation_history` | Filter persistent experiment history by status, tag, batch, pose, or search query |
| `get_generation_settings` | Read active settings, snapshot manifest, presets, PICMODES, styles, and enhancements |
| `update_generation_settings` | Update render, policy, character, seed policy, Perchance URL, `execution_mode` (`worker_relay`, `plugin_call`, `dom_fallback`), selectors, or preset overrides |
| `check_generation_status` | Inspect a job, variation batch, or overall queue + browser worker relay + Chromium health |
| `cancel_generation_job` | Cancel a queued/running job or entire batch |
| `preview_assembled_prompt` | Preview exact WaifApp prompt assembly without launching a generation |
| `record_visual_critique` | Save ChatGPT/human pose, anatomy, perspective, framing, hand/foot notes, poisoned-word suspects, and verdict |
| `list_pose_registry` | Search/filter the 500 queued poses + `L-01..L-07` from `POSE-REGISTRY.txt` |
| `get_style_reference_images` | Retrieve `src/refs/styles/<preset>/ref*.jpg` as MCP image blocks for visual target comparison |
| `export_waifapp_template` | Export settings as WaifApp `perchance-chat-image-config` v2 JSON |
| `import_waifapp_template` | Import WaifApp v1/v2 JSON template into active bridge settings |
| `list_connected_workers` | List connected Android/browser Perchance tabs, hook readiness, active thread, and synced IndexedDB threads/characters |

## Connecting ChatGPT

1. Deploy the bridge with Chromium (recommended: Docker / Fly.io / Render below) and note your public HTTPS URL (e.g., `https://your-bridge.example.com`).
2. Either set `MCP_AUTH_TOKEN` in your server environment secrets, **or** open the web console once to claim an admin passcode and mint a revocable `pmcp_...` API key under **MCP & Access**.
3. In ChatGPT's MCP connector configuration:
   - **Transport:** Streamable HTTP
   - **Server URL:** `https://your-bridge.example.com/mcp`
   - **Authentication:** Bearer token (`MCP_AUTH_TOKEN` or a minted `pmcp_...` key)
4. Ask ChatGPT to call `get_generation_settings` or `check_generation_status`, then `generate_image`, inspect the returned image, log observations with `record_visual_critique`, and iterate with `generate_variations`.

## Phase 1: Browser-as-Worker Setup (No PC / No Chromium / Free HTTPS Relay)

Use this architecture when your Perchance generator runs in an open browser tab on Android and you want zero server-side Chromium or paid hosting:

`ChatGPT -> Free HTTPS MCP relay -> Open Android Perchance tab -> Existing WaifApp pipeline -> Actual image returned to ChatGPT`

1. **Deploy the relay on a free HTTPS Node.js service** (for example, Render Free Node.js Web Service — **do not** select Docker if you only need relay mode):
   - Build command: `npm install && npm run build`
   - Start command: `npm start` (runs `tsx server.ts` or `node server.ts` with `NODE_ENV=production`)
   - Environment variables: `MCP_AUTH_TOKEN` (strong random secret), `IMAGE_SIGNING_SECRET`, `APP_URL` (your public `https://...onrender.com` URL), `DEFAULT_EXECUTION_MODE=worker_relay`.
   - *Free-tier trade-off:* free instances sleep after inactivity, so the first request after idle takes ~30–60s to wake, and local JSON/image files reset on redeploy/restart (job history and images remain temporary unless backed by persistent storage).
2. **Add the standalone bridge script to your Perchance generator** without modifying any existing WaifApp code:
   - Host or copy `src/mcp-worker-bridge.js` into your generator project (same location as `src/gentools.js`).
   - Add one line right after `src/gentools.js`:
     ```html
     <script src="src/mcp-worker-bridge.js"></script>
     ```
   - Never put your relay URL or device token in published generator source.
3. **Pair your Android tab:**
   - Open your relay console, switch **Execution mode** to `worker_relay`, and save.
   - Under **MCP & Access -> Browser Worker Device Tokens**, mint a `pwk_...` device token (shown once).
   - Open your live Perchance generator tab on Android, tap **`MCP: disabled`**, paste your relay HTTPS URL and `pwk_...` token, and tap **Enable Bridge**. Both stay strictly in browser `localStorage` (`waMcpWorkerBridgeConfigV1`).
   - After a relay restart the tab registers itself again. Dashboard sessions and `pwk_v2...` device tokens are signed with `IMAGE_SIGNING_SECRET` (or `MCP_AUTH_TOKEN`), so they survive restarts even without a permanent disk. Tokens in the older format do not. Without a disk, a token revoked in the dashboard works again after a restart unless its `wrk_...` ID is listed in `REVOKED_WORKER_TOKEN_IDS`.
   - Confirm **`MCP: connected`** and check `list_connected_workers` via ChatGPT MCP to see your synced IndexedDB characters/threads.
4. **Quota protection, advisory tokens & privacy:**
   - `worker_relay` runs strictly one job at a time (serial queue), coordinates with normal chat generations via `window.__waWaitForImageSlot(20000)` when available, deduplicates repeat requests via `idempotency_key`, and enforces `maxAttempts: 1` (**zero silent retries**).
   - The bridge mounts Perchance's plugin iframe inside the viewport (`position:fixed;left:0;top:0;width:360px;height:540px;opacity:0.01;pointer-events:none;overflow:hidden;`) so Perchance's `IntersectionObserver`/`getBoundingClientRect` check loads the embed instead of timing out.
   - Thread selection never silently falls back to `db.threads.toArray()[0]`; missing or mismatched `threadId`/`characterId`/`characterName` returns a clear error, and `authorId` always matches the resolved thread's `characterId`.
   - `seed`, `guidanceScale`, `resolution`, and `removeBackground` inline tokens are **advisory** where chat settings take precedence; warnings and actual applied values are returned with the job result. Explicit `upscale: 1` or `2` is respected, falling back to the chat's configured upscale only when omitted.
   - The worker panel displays a visible privacy disclosure: *"Prompts, generated images, and thread/character names are sent to your relay URL. Token stays in this browser."*
   - Each `pwk_...` device token is persistently bound to its `workerId`(s) in `auth.json` and checked on heartbeat, polling, result upload, and error reporting. Cross-token `workerId` reuse or job submission returns HTTP `403`.

### Verification Honesty Matrix

- **T0 (Relay, Auth & Ownership):** Automated tests verify `pwk_...` vs `pmcp_...` separation, persistent `pwk_ -> workerId` ownership binding (403 on cross-token heartbeat/poll/result/error), CORS/Bearer auth, `WORKER_OFFLINE`, heartbeat sync, `idempotency_key` dedupe, zero silent retry, and base64 `ImageContent` round-trip.
- **T1 (Bridge Script Contract):** Automated `node --check` + Node `vm` mock-DOM simulation verifies in-viewport `iframeHost` positioning (`left:0`, never `left:-9999px`), strict thread/character erroring, `__waWaitForImageSlot(20000)` coordination, explicit `upscale=1` vs chat `upscale=2`, privacy disclosure text, `waPreviewImageRequest()`, `jobId` dedupe, and 0 retries on error (contract simulation only — **not** a real Perchance image).
- **T3 (Live End-to-End):** Must be performed manually on your Android device against your live `https://perchance.org/...` generator and public HTTPS relay to confirm real Turnstile passage, real `IntersectionObserver` iframe loading, real FLUX image generation, and delivery into ChatGPT.

## Deployment (Full Server-Side Chromium Option)

### Docker Compose (Recommended — includes Chromium)

```bash
cp .env.example .env
# Edit .env and set MCP_AUTH_TOKEN, IMAGE_SIGNING_SECRET, and APP_URL
docker compose up --build -d
```

- Persistent data (`bridge-state.json`, `auth.json`, `images/`, `browser-profile/`) is mounted at `./data:/data`.
- `shm_size: "1gb"` is configured so Chromium stays stable across long sessions.
- Verify health: `curl http://localhost:3000/health`

### Fly.io / Render

- **Fly.io:** `fly launch --no-deploy`, create volume `fly volumes create bridge_data --size 5`, set secrets (`fly secrets set MCP_AUTH_TOKEN=... IMAGE_SIGNING_SECRET=... APP_URL=https://...`), then `fly deploy`.
- **Render:** Connect the GitHub repository; `render.yaml` provisions the Docker image (with Chromium) and a 5 GB persistent disk mounted at `/data`.

### Local Development

```bash
npm install
npx playwright-core install chromium   # Required for real Perchance generation
cp .env.example .env
npm run dev
```

## Security Safeguards

- No hardcoded credentials or committed secrets (`.env`, `data/`, and `browser-profile/` are gitignored).
- `MCP_AUTH_TOKEN` checked via SHA-256 constant-time comparison; first-run admin passcode hashed with `scrypt` (`data/auth.json`).
- Revocable `pmcp_...` MCP API keys and scoped `pwk_...` browser worker device tokens stored only as SHA-256 hashes (raw token displayed once at creation). `pwk_...` tokens can only access `/api/worker/*` and are rejected on `/mcp` and admin `/api/*`.
- `/api/worker/*` CORS is strictly scoped to `https://perchance.org`, `https://*.perchance.org`, and `ALLOWED_ORIGINS` (Bearer-only, never cookies).
- Browser bridge relay URL and device token live strictly in browser `localStorage` — never in published generator source.
- Console session tokens are stored strictly in JavaScript memory (never `localStorage`/`sessionStorage`).
- Image URLs support either Bearer auth or time-limited HMAC-SHA256 signed query strings (`/api/images/:id?exp=&sig=`).
- Path traversal protection (`resolveSafeChildPath`) on all image/style-ref reads and SSRF allowlist (`perchance.org` / `*.perchance.org` / optional `ALLOWED_PERCHANCE_HOSTS`) on generator URLs.

## Running Tests

```bash
npm test
npm run lint
npm run build
```

## Troubleshooting

- **`chromiumAvailable: false` / `BROWSER_UNAVAILABLE`:** Install Chromium (`npx playwright-core install chromium`) or deploy via the provided `Dockerfile`.
- **`PLUGIN_NOT_FOUND`:** Perchance layout may have changed or requested interactive verification/CAPTCHA. Run once with `BROWSER_HEADLESS=false` to inspect the persistent profile, or switch `executionMode` to `dom_fallback` and update `selectors` in **Prompt & Settings**.
- **Negative prompt warning:** Expected — WaifApp's current FLUX backend ignores negative prompts, so adjust positive wording and `handFixWording`/`anatomyGuard` instead.
