/* WaifApp Perchance MCP Browser-as-Worker Bridge (Phase 1, additive)
 *
 * Strictly isolated standalone script:
 * - Does NOT alter prompt construction, appearance locks, outfit/mood/pose logic,
 *   negative prompts, seed precedence, resolution/guidance, FLUX integration,
 *   Stories v1, or IndexedDB schema.
 * - Relay URL and device token (pwk_...) live ONLY in browser localStorage.
 * - Uses existing window.waPreviewImageRequest(), root.textToImagePlugin(),
 *   window.waImageConfig.upscale(), and window.waImageConfig.readInputs().
 * - Serial single-job queue, duplicate jobId protection, timeout, and
 *   ZERO silent retries to protect Perchance quota.
 */
(function (global) {
  'use strict';

  if (!global || global.__waMcpWorkerBridgeLoaded) return;
  global.__waMcpWorkerBridgeLoaded = true;

  var STORAGE_KEY = 'waMcpWorkerBridgeConfigV1';
  var HEARTBEAT_MS = 20000;
  var POLL_WAIT_MS = 20000;
  var MAX_BACKOFF_MS = 30000;
  var BRIDGE_VERSION = '1.1.0';
  // Long enough for a sleeping free-tier relay to wake (about a minute).
  var REQUEST_TIMEOUT_MS = 90000;
  var POLL_TIMEOUT_MS = POLL_WAIT_MS + 70000;
  // Silent longer than this after the tab resumes: assume the open poll is dead and reconnect.
  var RESUME_RECONNECT_MS = 45000;

  var state = {
    enabled: false,
    status: 'disabled', // disabled | connecting | connected | busy | offline | auth_error | error
    statusDetail: 'Bridge disabled',
    lastError: null,
    lastJobText: 'None yet',
    busy: false,
    currentJobId: null,
    abortCtrl: null,
    loopGen: 0, // Bumped on every start/stop; a loop whose number is out of date exits.
    lastConfirmedAt: 0, // Last time the relay confirmed this worker is registered.
    needsHeartbeat: false,
    identityRotated: false, // One automatic workerId replacement per successful registration.
    reconnectAttempts: 0,
    pollTimer: null,
    hbTimer: null,
    backoffMs: 1500,
    seenJobIds: new Set(),
    panelOpen: false,
    ui: null,
  };

  function generateWorkerId() {
    try {
      if (global.crypto && typeof global.crypto.randomUUID === 'function') {
        return 'android_' + global.crypto.randomUUID().slice(0, 12);
      }
    } catch (_e) { /* ignore */ }
    return 'android_' + Math.random().toString(36).slice(2, 12);
  }

  function loadConfig() {
    var defaults = {
      enabled: false,
      relayUrl: '',
      deviceToken: '',
      deviceLabel: 'Android WaifApp Tab',
      workerId: generateWorkerId(),
    };
    try {
      var raw = global.localStorage ? global.localStorage.getItem(STORAGE_KEY) : null;
      if (!raw) return defaults;
      var parsed = JSON.parse(raw);
      return {
        enabled: parsed && parsed.enabled === true,
        relayUrl: typeof parsed.relayUrl === 'string' ? parsed.relayUrl.trim() : '',
        deviceToken: typeof parsed.deviceToken === 'string' ? parsed.deviceToken.trim() : '',
        deviceLabel: typeof parsed.deviceLabel === 'string' && parsed.deviceLabel.trim()
          ? parsed.deviceLabel.trim().slice(0, 64)
          : defaults.deviceLabel,
        workerId: typeof parsed.workerId === 'string' && parsed.workerId.trim()
          ? parsed.workerId.trim().slice(0, 64)
          : defaults.workerId,
      };
    } catch (_e) {
      return defaults;
    }
  }

  var config = loadConfig();

  function saveConfig() {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
      }
    } catch (_e) { /* ignore quota errors */ }
  }

  function cleanRelayBase(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function hasValidConfig() {
    var base = cleanRelayBase(config.relayUrl);
    if (!base || !config.deviceToken) return false;
    try {
      var u = new URL(base);
      return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    } catch (_e) {
      return false;
    }
  }

  function setStatus(status, detail, errorText) {
    state.status = status;
    state.statusDetail = detail || status;
    if (errorText !== undefined) state.lastError = errorText;
    updateUi();
  }

  function authHeaders(extra) {
    var headers = {
      Authorization: 'Bearer ' + config.deviceToken,
    };
    if (extra) {
      Object.keys(extra).forEach(function (k) { headers[k] = extra[k]; });
    }
    return headers;
  }

  /** Console diagnostics. Never pass tokens, prompts or image data here. */
  function logEvent(event, detail) {
    try {
      if (global.console && global.console.info) global.console.info('[mcp-bridge] ' + event, detail || '');
    } catch (_e) { /* ignore */ }
  }

  function relayError(message, httpStatus, code) {
    var err = new Error(message);
    err.httpStatus = httpStatus || 0;
    err.code = code || '';
    return err;
  }

  /** One relay request with a deadline. Resolves to { status, data }; throws relayError on any non-2xx reply. */
  async function relayRequest(what, path, init, timeoutMs, outerSignal) {
    var ctrl = new AbortController();
    var timedOut = false;
    var onOuterAbort = function () { ctrl.abort(); };
    if (outerSignal) {
      if (outerSignal.aborted) ctrl.abort();
      else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
    var timer = setTimeout(function () { timedOut = true; ctrl.abort(); }, timeoutMs);
    try {
      var resp = await fetch(cleanRelayBase(config.relayUrl) + path, Object.assign({}, init, { signal: ctrl.signal }));
      var data = null;
      if (resp.status !== 204) {
        try { data = JSON.parse(await resp.text()); } catch (_e) { data = null; }
      }
      if (!resp.ok) {
        var code = data && typeof data.code === 'string' ? data.code : '';
        var reason = data && typeof data.error === 'string' ? ': ' + data.error.slice(0, 160) : '';
        throw relayError(what + ' rejected (HTTP ' + resp.status + (code ? ' ' + code : '') + ')' + reason, resp.status, code);
      }
      return { status: resp.status, data: data };
    } catch (err) {
      if (timedOut) throw relayError(what + ' got no reply from the relay within ' + Math.round(timeoutMs / 1000) + 's.');
      throw err;
    } finally {
      clearTimeout(timer);
      if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
    }
  }

  /** Match the relay's ID rules, so one odd chat record can't get the whole heartbeat rejected. */
  function safeId(id) {
    if (typeof id === 'number' && Number.isSafeInteger(id)) return id;
    if (id === null || id === undefined || id === '') return null;
    var text = String(id);
    return text.length <= 64 ? text : null;
  }

  function getRootObject() {
    return global.root || global;
  }

  async function readIndexedDbSnapshot() {
    var db = global.db;
    var threads = [];
    var characters = [];
    var activeThreadId = global.activeThreadId !== undefined ? global.activeThreadId : null;
    if (!db) return { activeThreadId: activeThreadId, threads: threads, characters: characters };

    try {
      if (db.characters && typeof db.characters.toArray === 'function') {
        var allChars = await db.characters.toArray();
        characters = (allChars || []).filter(Boolean).slice(0, 150).map(function (c) {
          return { id: c.id, name: String(c.name || 'Character').slice(0, 80) };
        });
      }
    } catch (_e) { /* read-only best effort */ }

    try {
      if (db.threads && typeof db.threads.toArray === 'function') {
        var charMap = {};
        characters.forEach(function (c) { charMap[String(c.id)] = c.name; });
        var allThreads = await db.threads.toArray();
        threads = (allThreads || []).filter(Boolean).slice(0, 100).map(function (t) {
          var cid = t.characterId !== undefined ? t.characterId : null;
          var cname = (t.character && t.character.name) || (cid !== null ? charMap[String(cid)] : '') || 'Character';
          return {
            id: t.id,
            title: String(t.name || t.title || cname || ('Thread ' + t.id)).slice(0, 120),
            characterId: cid,
            characterName: String(cname).slice(0, 80),
          };
        });
      }
    } catch (_e) { /* read-only best effort */ }

    return { activeThreadId: activeThreadId, threads: threads, characters: characters };
  }

  /** Read-only resolution of requested thread/character from existing WaifApp IndexedDB.
   * Never silently falls back to db.threads.toArray()[0].
   * Always returns authorId matching the resolved thread's characterId.
   */
  async function resolveThreadAndCharacter(job) {
    var db = global.db;
    if (!db || !db.threads) {
      throw new Error('Existing WaifApp IndexedDB (db.threads) is not available yet.');
    }

    var hasExplicitThread = job.threadId !== null && job.threadId !== undefined && job.threadId !== '';
    var hasExplicitCharId = job.characterId !== null && job.characterId !== undefined && job.characterId !== '';
    var hasExplicitCharName = typeof job.characterName === 'string' && job.characterName.trim().length > 0;
    var thread = null;

    if (hasExplicitThread) {
      thread = await db.threads.get(isNaN(Number(job.threadId)) ? job.threadId : Number(job.threadId));
      if (!thread) thread = await db.threads.get(job.threadId);
      if (!thread) {
        throw new Error('Requested threadId "' + String(job.threadId) + '" was not found in IndexedDB.');
      }
      if (hasExplicitCharId && String(thread.characterId) !== String(job.characterId)) {
        throw new Error(
          'Requested threadId "' + String(job.threadId) + '" belongs to characterId "' +
          String(thread.characterId) + '", not requested characterId "' + String(job.characterId) + '".',
        );
      }
      if (hasExplicitCharName && db.characters) {
        var expectedName = job.characterName.trim().toLowerCase();
        var charsForCheck = (await db.characters.toArray()).filter(Boolean);
        var threadChar = charsForCheck.find(function (c) {
          return String(c.id) === String(thread.characterId);
        }) || null;
        if (!threadChar || String(threadChar.name || '').trim().toLowerCase() !== expectedName) {
          throw new Error(
            'Requested threadId "' + String(job.threadId) + '" does not match characterName "' +
            job.characterName.trim() + '".',
          );
        }
      }
    } else if (hasExplicitCharId || hasExplicitCharName) {
      var allThreads = (await db.threads.toArray()).filter(Boolean);
      if (hasExplicitCharId) {
        thread = allThreads.find(function (t) {
          return String(t.characterId) === String(job.characterId);
        }) || null;
        if (!thread) {
          throw new Error('No chat thread found for requested characterId "' + String(job.characterId) + '".');
        }
      } else {
        var targetName = job.characterName.trim().toLowerCase();
        var allChars = db.characters ? (await db.characters.toArray()).filter(Boolean) : [];
        var matchedChar = allChars.find(function (c) {
          return String(c.name || '').trim().toLowerCase() === targetName;
        }) || null;
        if (!matchedChar) {
          throw new Error('Requested characterName "' + job.characterName.trim() + '" was not found in IndexedDB.');
        }
        thread = allThreads.find(function (t) {
          return String(t.characterId) === String(matchedChar.id);
        }) || null;
        if (!thread) {
          throw new Error('No chat thread found for requested character "' + job.characterName.trim() + '".');
        }
      }
    } else if (global.activeThreadId !== undefined && global.activeThreadId !== null && global.activeThreadId !== '') {
      thread = await db.threads.get(global.activeThreadId);
      if (!thread) {
        throw new Error('Active threadId "' + String(global.activeThreadId) + '" was not found in IndexedDB.');
      }
    } else {
      throw new Error('No explicit threadId/character was specified and no active chat thread is open in WaifApp.');
    }

    if (thread.characterId === undefined || thread.characterId === null || thread.characterId === '') {
      throw new Error('Resolved thread "' + String(thread.id) + '" has no characterId.');
    }

    return {
      thread: thread,
      authorId: thread.characterId,
    };
  }

  /** Append advisory per-request MCP inline tokens without altering WaifApp's own prompt/policy logic.
   * Note: chat settings may take precedence over these tokens; warnings are returned with the assembled request.
   */
  function buildCorePromptWithTokens(job) {
    var parts = [String(job.prompt || '').trim()];
    if (job.seed !== null && job.seed !== undefined && job.seed !== '') {
      parts.push('(seed:::' + String(job.seed) + ')');
    }
    if (job.guidanceScale !== null && job.guidanceScale !== undefined && job.guidanceScale !== '') {
      parts.push('(guidanceScale:::' + String(job.guidanceScale) + ')');
    }
    if (job.resolution) {
      parts.push('(resolution:::' + String(job.resolution) + ')');
    } else if (job.orientation === 'landscape') {
      parts.push('(resolution:::768x512)');
    } else if (job.orientation === 'portrait' || job.orientation === 'portrait-default') {
      parts.push('(resolution:::512x768)');
    }
    if (job.removeBackground === true) {
      parts.push('(removeBackground:::true)');
    } else if (job.removeBackground === false) {
      parts.push('(removeBackground:::false)');
    }
    return parts.filter(Boolean).join(' ');
  }

  function withTimeout(promise, ms, message) {
    var timer;
    return Promise.race([
      promise,
      new Promise(function (_resolve, reject) {
        timer = setTimeout(function () { reject(new Error(message)); }, ms);
      }),
    ]).finally(function () {
      clearTimeout(timer);
    });
  }

  /** Registers this tab. Resolves only when the relay's reply names this worker as online. */
  async function sendHeartbeat(signal) {
    if (!hasValidConfig()) return false;
    var r = getRootObject();
    var snap = await readIndexedDbSnapshot();
    var body = {
      workerId: config.workerId,
      deviceLabel: String(config.deviceLabel || '').slice(0, 64),
      bridgeVersion: BRIDGE_VERSION,
      reconnectAttempts: state.reconnectAttempts,
      busy: state.busy,
      currentJobId: state.currentJobId,
      previewReady: typeof global.waPreviewImageRequest === 'function',
      pluginReady: typeof r.textToImagePlugin === 'function',
      upscaleReady: Boolean(global.waImageConfig && typeof global.waImageConfig.upscale === 'function'),
      activeThreadId: safeId(snap.activeThreadId),
      threads: snap.threads
        .map(function (t) { return Object.assign({}, t, { id: safeId(t.id), characterId: safeId(t.characterId) }); })
        .filter(function (t) { return t.id !== null; }),
      characters: snap.characters
        .map(function (c) { return { id: safeId(c.id), name: c.name }; })
        .filter(function (c) { return c.id !== null; }),
      lastError: state.lastError ? String(state.lastError).slice(0, 300) : null,
      userAgent: global.navigator ? String(global.navigator.userAgent || '').slice(0, 180) : null,
    };

    var reply = await relayRequest('Heartbeat', '/api/worker/heartbeat', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    }, REQUEST_TIMEOUT_MS, signal);
    var worker = reply.data && reply.data.worker;
    if (!worker || worker.workerId !== body.workerId || worker.online !== true) {
      throw relayError('Relay replied but did not confirm this worker is registered.', reply.status, 'NOT_CONFIRMED');
    }
    state.lastConfirmedAt = Date.now();
    state.needsHeartbeat = false;
    state.identityRotated = false;
    return true;
  }

  /** Registers, replacing a workerId that belongs to an older device token once before giving up. */
  async function register(signal) {
    try {
      await sendHeartbeat(signal);
    } catch (err) {
      if (err.code !== 'WORKER_OWNERSHIP_DENIED' || state.identityRotated || state.busy) throw err;
      state.identityRotated = true;
      rotateWorkerId();
      saveConfig();
      logEvent('workerId belonged to another device token; using a new one', { workerId: config.workerId });
      await sendHeartbeat(signal);
    }
  }

  /** Timer heartbeat. A failure is shown at once and makes the poll loop register again before its next poll. */
  function backgroundHeartbeat() {
    if (!state.enabled) return;
    var gen = state.loopGen;
    sendHeartbeat().then(function () {
      if (!state.enabled || gen !== state.loopGen || state.busy) return;
      if (state.status !== 'connected') setStatus('connected', 'Connected');
    }, function (err) {
      if (!state.enabled || gen !== state.loopGen) return;
      state.needsHeartbeat = true;
      logEvent('heartbeat failed', { message: err.message });
      if (!state.busy) setStatus('offline', 'Relay did not confirm this worker — reconnecting', err.message);
    });
  }

  async function reportJobError(jobId, errorCode, errorMessage) {
    try {
      await fetch(
        cleanRelayBase(config.relayUrl) + '/api/worker/jobs/' + encodeURIComponent(jobId) + '/error',
        {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            workerId: config.workerId,
            errorCode: errorCode,
            error: String(errorMessage || errorCode),
          }),
        },
      );
    } catch (_e) {
      // Do not retry generation on network failure reporting error.
    }
  }

  /** Executes a single job serially with ZERO silent retries. */
  async function executeJob(job) {
    if (!job || !job.jobId) return;
    if (state.seenJobIds.has(job.jobId)) {
      return; // Duplicate protection.
    }
    state.seenJobIds.add(job.jobId);
    state.busy = true;
    state.currentJobId = job.jobId;
    var startedAt = Date.now();
    setStatus('busy', 'Generating ' + job.jobId, null);

    var iframeHost = state.ui && state.ui.iframeHost ? state.ui.iframeHost : null;

    try {
      if (typeof global.waPreviewImageRequest !== 'function') {
        throw new Error('window.waPreviewImageRequest() is not available on this page.');
      }
      var r = getRootObject();
      if (typeof r.textToImagePlugin !== 'function') {
        throw new Error('root.textToImagePlugin() is not available on this page.');
      }

      var resolved = await resolveThreadAndCharacter(job);
      var corePrompt = buildCorePromptWithTokens(job);
      var request = await global.waPreviewImageRequest(
        resolved.thread,
        corePrompt,
        resolved.authorId,
        {},
        {},
      );
      if (!request || !request.options) {
        throw new Error('waPreviewImageRequest() returned no options.');
      }

      // Coordinate with normal chat generations via existing WaifApp gate helper when present.
      if (typeof global.__waWaitForImageSlot === 'function') {
        await global.__waWaitForImageSlot(20000);
      }

      // Mount iframeHtml matching src/image-config.js:1193 so Perchance renders & resolves onFinishPromise.
      var pluginJob = r.textToImagePlugin({
        ...request.options,
        width: 320,
        height: undefined,
        style: '',
        hideGalleryButtons: true,
      });
      if (!pluginJob || !pluginJob.onFinishPromise) {
        throw new Error('root.textToImagePlugin() rejected the assembled options.');
      }
      if (iframeHost) {
        iframeHost.innerHTML = pluginJob.iframeHtml || '';
      }

      var timeoutMs = Math.max(30000, Math.min(240000, Number(job.timeoutMs) || 150000));
      var result = await withTimeout(
        pluginJob.onFinishPromise,
        timeoutMs,
        'Perchance generation timed out after ' + timeoutMs + 'ms.',
      );
      if (!result || (!result.canvas && !result.dataUrl)) {
        throw new Error('Perchance resolved without image canvas or dataUrl.');
      }

      // Respect explicit upscale=1 or upscale=2; only fall back to chat config when unspecified.
      var targetUpscale =
        job.upscale === 1 || job.upscale === 2
          ? job.upscale
          : request.upscale === 2
            ? 2
            : 1;
      var outputCanvas = result.canvas;
      if (
        outputCanvas &&
        global.waImageConfig &&
        typeof global.waImageConfig.upscale === 'function'
      ) {
        outputCanvas = global.waImageConfig.upscale(outputCanvas, targetUpscale);
      }

      var removeBg = Boolean(request.options.removeBackground);
      var mimeType = removeBg ? 'image/png' : 'image/jpeg';
      var imageDataUrl = outputCanvas
        ? outputCanvas.toDataURL(mimeType, 0.94)
        : result.dataUrl;

      var actualInputs = {};
      if (global.waImageConfig && typeof global.waImageConfig.readInputs === 'function') {
        try {
          actualInputs = global.waImageConfig.readInputs(result.inputs) || {};
        } catch (_e) {
          actualInputs = result.inputs || {};
        }
      } else if (result.inputs) {
        actualInputs = result.inputs;
      }

      var uploadResp = await fetch(
        cleanRelayBase(config.relayUrl) + '/api/worker/jobs/' + encodeURIComponent(job.jobId) + '/result',
        {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            workerId: config.workerId,
            imageDataUrl: imageDataUrl,
            constructedPrompt: actualInputs.prompt || request.options.prompt,
            negativePrompt: actualInputs.negativePrompt || request.options.negativePrompt || '',
            seed: actualInputs.seed !== undefined && actualInputs.seed !== '' ? actualInputs.seed : request.options.seed,
            guidanceScale: Number(actualInputs.guidanceScale || request.options.guidanceScale) || request.options.guidanceScale,
            resolution: actualInputs.resolution || request.options.resolution,
            width: outputCanvas ? outputCanvas.width : null,
            height: outputCanvas ? outputCanvas.height : null,
            upscale: targetUpscale,
            removeBackground: removeBg,
            warnings: Array.isArray(request.warnings) ? request.warnings : [],
            durationMs: Date.now() - startedAt,
          }),
        },
      );

      if (!uploadResp.ok) {
        var errTxt = await uploadResp.text().catch(function () { return ''; });
        throw new Error('Result upload failed (HTTP ' + uploadResp.status + '): ' + errTxt.slice(0, 180));
      }

      state.lastJobText = 'OK ' + job.jobId + ' (' + (Date.now() - startedAt) + 'ms)';
      setStatus('connected', 'Connected', null); // The relay just accepted this worker's upload.
    } catch (err) {
      var msg = err && err.message ? err.message : String(err);
      state.lastJobText = 'ERR ' + job.jobId + ': ' + msg.slice(0, 80);
      await reportJobError(job.jobId, 'WORKER_GENERATION_FAILED', msg);
      setStatus('connecting', 'Last job failed — checking relay', msg);
    } finally {
      if (iframeHost) iframeHost.innerHTML = '';
      state.busy = false;
      state.currentJobId = null;
      updateUi();
      if (state.enabled) backgroundHeartbeat();
      else setStatus('disabled', 'Bridge disabled');
    }
  }

  function scheduleReconnect(err) {
    var msg = err && err.message ? err.message : 'Disconnected';
    var rejected = err && (err.httpStatus === 401 || err.httpStatus === 403);
    var delay = rejected ? MAX_BACKOFF_MS : state.backoffMs;
    state.backoffMs = Math.min(MAX_BACKOFF_MS, Math.round(state.backoffMs * 1.7));
    state.reconnectAttempts++;
    var retryText = 'retrying in ' + Math.round(delay / 1000) + 's';
    if (rejected) {
      setStatus('auth_error', 'Relay rejected this device token — ' + retryText, msg);
    } else {
      setStatus('offline', 'Offline — ' + retryText, msg);
    }
    logEvent('disconnected', { attempt: state.reconnectAttempts, retryInMs: delay, message: msg });
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(function () { void pollLoop(); }, delay);
  }

  /** At most one loop runs: abortCtrl is set only while the current loop is live. */
  async function pollLoop() {
    if (!state.enabled || !hasValidConfig()) return;
    if (state.abortCtrl) return;
    clearTimeout(state.pollTimer);

    var ctrl = new AbortController();
    var gen = ++state.loopGen;
    var isCurrent = function () { return state.enabled && gen === state.loopGen; };
    state.abortCtrl = ctrl;
    setStatus('connecting', 'Connecting — the relay can take a minute to wake');

    try {
      await register(ctrl.signal);
      if (!isCurrent()) return;
      logEvent('registered', { workerId: config.workerId, afterAttempts: state.reconnectAttempts });
      state.backoffMs = 1500;
      state.reconnectAttempts = 0;
      setStatus(state.busy ? 'busy' : 'connected', state.busy ? 'Busy' : 'Connected', null);

      while (isCurrent()) {
        if (state.busy) {
          await new Promise(function (r) { setTimeout(r, 500); });
          continue;
        }
        if (state.needsHeartbeat) {
          await register(ctrl.signal);
          if (!isCurrent()) return;
        }
        var reply = await relayRequest(
          'Poll',
          '/api/worker/poll?workerId=' + encodeURIComponent(config.workerId) + '&waitMs=' + POLL_WAIT_MS,
          { method: 'GET', headers: authHeaders() },
          POLL_TIMEOUT_MS,
          ctrl.signal,
        );
        if (!isCurrent()) return;
        state.lastConfirmedAt = Date.now(); // The relay answers 409 when this worker is not registered.
        if (reply.status === 200 && reply.data && reply.data.job && reply.data.job.jobId) {
          await executeJob(reply.data.job);
          continue;
        }
        if (!state.busy && !state.needsHeartbeat) setStatus('connected', 'Connected', null);
      }
    } catch (err) {
      if (!isCurrent()) return;
      state.abortCtrl = null;
      scheduleReconnect(err);
    } finally {
      if (state.abortCtrl === ctrl) state.abortCtrl = null;
    }
  }

  /** After the tab resumes or the network returns: reconnect now if waiting, idle too long, or unconfirmed. */
  function resumeBridge() {
    if (!state.enabled || state.busy) return;
    if (state.abortCtrl) {
      if (Date.now() - state.lastConfirmedAt < RESUME_RECONNECT_MS) return;
      state.abortCtrl.abort();
      state.abortCtrl = null;
    }
    state.backoffMs = 1500;
    void pollLoop();
  }

  function startBridge() {
    if (!hasValidConfig()) {
      config.enabled = false;
      saveConfig();
      setStatus('error', 'Set relay HTTPS URL and pwk_ token first', 'Missing or invalid relay URL/token.');
      return;
    }
    state.enabled = true;
    config.enabled = true;
    saveConfig();
    stopTimersOnly();
    state.identityRotated = false;
    state.needsHeartbeat = false;
    state.reconnectAttempts = 0;
    state.backoffMs = 1500;
    state.hbTimer = setInterval(backgroundHeartbeat, HEARTBEAT_MS);
    void pollLoop();
  }

  function stopTimersOnly() {
    state.loopGen++;
    clearTimeout(state.pollTimer);
    clearInterval(state.hbTimer);
    state.pollTimer = null;
    state.hbTimer = null;
    if (state.abortCtrl) {
      try { state.abortCtrl.abort(); } catch (_e) { /* ignore */ }
      state.abortCtrl = null;
    }
  }

  function stopBridge() {
    state.enabled = false;
    config.enabled = false;
    saveConfig();
    stopTimersOnly();
    setStatus('disabled', 'Bridge disabled', null);
  }

  function rotateWorkerId() {
    var prevId = config.workerId;
    var nextId = generateWorkerId();
    while (nextId === prevId) {
      nextId = generateWorkerId();
    }
    config.workerId = nextId;
    return nextId;
  }

  function applyTokenAndIdentity(nextToken) {
    var cleanNext = typeof nextToken === 'string' ? nextToken.trim() : '';
    if (cleanNext && cleanNext !== config.deviceToken) {
      rotateWorkerId();
    }
    config.deviceToken = cleanNext;
  }

  function resetConfig() {
    stopBridge();
    config.relayUrl = '';
    config.deviceToken = '';
    rotateWorkerId();
    if (state.ui) {
      if (state.ui.urlInput) state.ui.urlInput.value = '';
      if (state.ui.tokenInput) state.ui.tokenInput.value = '';
    }
    saveConfig();
  }

  function updateUi() {
    if (!state.ui) return;
    var u = state.ui;
    u.toggleBtn.textContent = 'MCP: ' + (state.status === 'auth_error' ? 'token rejected' : state.status);
    u.toggleBtn.dataset.status = state.status;
    u.statusText.textContent = state.statusDetail;
    u.lastJob.textContent = state.lastJobText;
    u.errorText.textContent = state.lastError || '';
    u.errorText.style.display = state.lastError ? 'block' : 'none';
    u.enableBtn.textContent = state.enabled ? 'Disable Bridge' : 'Enable Bridge';
    u.panel.style.display = state.panelOpen ? 'flex' : 'none';
  }

  function mountUi() {
    if (!global.document || !global.document.body || state.ui) return;
    var doc = global.document;

    var toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.id = 'waMcpWorkerToggle';
    toggleBtn.textContent = 'MCP: disabled';
    toggleBtn.style.cssText =
      'position:fixed;right:12px;bottom:76px;z-index:2147483000;padding:6px 10px;border-radius:6px;border:1px solid #334155;background:#0f172a;color:#f8fafc;font:600 11px/1.2 system-ui,sans-serif;cursor:pointer;opacity:0.9;';

    var panel = doc.createElement('div');
    panel.id = 'waMcpWorkerPanel';
    panel.style.cssText =
      'position:fixed;right:12px;bottom:112px;z-index:2147483001;width:min(310px,calc(100vw - 24px));background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:8px;padding:12px;display:none;flex-direction:column;gap:8px;font:12px/1.4 system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,0.45);';

    var header = doc.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-weight:600;';
    header.textContent = 'MCP Browser Worker v' + BRIDGE_VERSION;
    var closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Close';
    closeBtn.style.cssText = 'background:transparent;border:0;color:#94a3b8;font-size:11px;cursor:pointer;';
    closeBtn.onclick = function () { state.panelOpen = false; updateUi(); };
    header.appendChild(closeBtn);

    var statusText = doc.createElement('div');
    statusText.style.cssText = 'font-family:monospace;font-size:11px;color:#cbd5e1;';

    var urlInput = doc.createElement('input');
    urlInput.type = 'url';
    urlInput.placeholder = 'Relay HTTPS URL (https://...)';
    urlInput.value = config.relayUrl;
    urlInput.style.cssText = 'width:100%;box-sizing:border-box;padding:6px 8px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#f8fafc;font-size:11px;';

    var tokenInput = doc.createElement('input');
    tokenInput.type = 'password';
    tokenInput.placeholder = 'Device token (pwk_...)';
    tokenInput.value = config.deviceToken;
    tokenInput.style.cssText = 'width:100%;box-sizing:border-box;padding:6px 8px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#f8fafc;font-size:11px;';

    var labelInput = doc.createElement('input');
    labelInput.type = 'text';
    labelInput.placeholder = 'Device label';
    labelInput.value = config.deviceLabel;
    labelInput.style.cssText = 'width:100%;box-sizing:border-box;padding:6px 8px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#f8fafc;font-size:11px;';

    var row = doc.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;';
    var enableBtn = doc.createElement('button');
    enableBtn.type = 'button';
    enableBtn.style.cssText = 'flex:1;padding:7px;border-radius:4px;border:0;background:#1d4ed8;color:#fff;font-weight:600;font-size:11px;cursor:pointer;';
    enableBtn.onclick = function () {
      config.relayUrl = urlInput.value.trim();
      applyTokenAndIdentity(tokenInput.value);
      config.deviceLabel = labelInput.value.trim() || 'Android WaifApp Tab';
      saveConfig();
      if (state.enabled) stopBridge();
      else startBridge();
    };
    var clearBtn = doc.createElement('button');
    clearBtn.type = 'button';
    clearBtn.textContent = 'Clear';
    clearBtn.style.cssText = 'padding:7px 10px;border-radius:4px;border:1px solid #475569;background:#1e293b;color:#cbd5e1;font-size:11px;cursor:pointer;';
    clearBtn.onclick = function () {
      resetConfig();
    };
    row.appendChild(enableBtn);
    row.appendChild(clearBtn);

    var privacyNotice = doc.createElement('div');
    privacyNotice.id = 'waMcpPrivacyNotice';
    privacyNotice.textContent =
      'Prompts, generated images, and thread/character names are sent to your relay URL. Token stays in this browser.';
    privacyNotice.style.cssText =
      'font-size:10px;line-height:1.35;color:#cbd5e1;background:#1e293b;border:1px solid #334155;padding:6px 8px;border-radius:4px;';

    var lastJob = doc.createElement('div');
    lastJob.style.cssText = 'font-family:monospace;font-size:10px;color:#94a3b8;word-break:break-word;';

    var errorText = doc.createElement('div');
    errorText.style.cssText = 'font-size:10px;color:#fda4af;background:#4c0519;padding:5px 7px;border-radius:4px;display:none;word-break:break-word;';

    // Keep host inside the viewport so Perchance's IntersectionObserver/getBoundingClientRect loads the embed.
    var iframeHost = doc.createElement('div');
    iframeHost.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:540px;opacity:0.01;pointer-events:none;overflow:hidden;';

    panel.appendChild(header);
    panel.appendChild(statusText);
    panel.appendChild(urlInput);
    panel.appendChild(tokenInput);
    panel.appendChild(labelInput);
    panel.appendChild(row);
    panel.appendChild(privacyNotice);
    panel.appendChild(lastJob);
    panel.appendChild(errorText);

    toggleBtn.onclick = function () { state.panelOpen = !state.panelOpen; updateUi(); };

    doc.body.appendChild(toggleBtn);
    doc.body.appendChild(panel);
    doc.body.appendChild(iframeHost);

    state.ui = { toggleBtn, panel, statusText, enableBtn, urlInput, tokenInput, lastJob, errorText, iframeHost };
    updateUi();
  }

  // Expose minimal debug/test handle without colliding with existing WaifApp globals.
  global.waMcpWorkerBridge = {
    getState: function () {
      return {
        enabled: state.enabled,
        status: state.status,
        busy: state.busy,
        currentJobId: state.currentJobId,
        workerId: config.workerId,
        statusDetail: state.statusDetail,
        lastError: state.lastError,
        lastConfirmedAt: state.lastConfirmedAt,
        version: BRIDGE_VERSION,
      };
    },
    configure: function (opts) {
      if (!opts) return;
      if (typeof opts.relayUrl === 'string') config.relayUrl = opts.relayUrl.trim();
      if (typeof opts.deviceToken === 'string') applyTokenAndIdentity(opts.deviceToken);
      if (typeof opts.deviceLabel === 'string') config.deviceLabel = opts.deviceLabel.trim();
      saveConfig();
    },
    clear: resetConfig,
    enable: startBridge,
    disable: stopBridge,
    executeJobForTest: executeJob,
    resolveThreadAndCharacter: resolveThreadAndCharacter,
    buildCorePromptWithTokens: buildCorePromptWithTokens,
  };

  if (global.addEventListener) {
    global.addEventListener('online', resumeBridge);
    if (global.document && global.document.addEventListener) {
      global.document.addEventListener('visibilitychange', function () {
        if (!global.document.hidden) resumeBridge();
      });
    }
  }

  function init() {
    mountUi();
    if (config.enabled && hasValidConfig()) {
      startBridge();
    }
  }

  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
