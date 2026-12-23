// Chatterbox voice-notes — isolated TEST harness v3 (NOT part of the chat app).
// Nothing loads this automatically. To run in the live preview:
//   page_eval with path "src/tools/chatterbox-test.js"
// Simulates the intended product flow in a closable overlay (chat untouched):
//   1. Attach a character voice clip -> encode speaker embedding ONCE.
//   2. Cache the embedding (small) so later runs never need the 564 MB speech
//      encoder session again.
//   3. Lean-reload the model WITHOUT speech_encoder (saves ~564 MB download,
//      RAM and session-build time), restore the cached embedding.
//   4. "Voice note": AI message text -> background generation in a worker ->
//      WhatsApp-style voice-note bubble (preview at the bottom of this panel).
// One-time model download ~0.9 GB lean / ~1.45 GB full, then browser-cached.

(function () {
  'use strict';
  if (document.getElementById('cbtPanel')) {
    document.getElementById('cbtPanel').style.display = '';
    var ob0 = document.getElementById('cbtOpen');
    if (ob0) ob0.style.display = 'none';
    return 'chatterbox-test already injected (panel shown)';
  }

  var MODEL_ID = 'onnx-community/chatterbox-ONNX';
  var LIB_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.0.0-next.2/+esm';
  var WASM_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.25.0-dev.20260209-a3749f1353/dist/';
  var DEFAULT_VOICE_URL = 'https://huggingface.co/onnx-community/chatterbox-ONNX/resolve/main/default_voice.wav';
  var STORE_KEY = 'cbt-embedding-v1';
  var DTYPE_FULL = {
    wasm: { embed_tokens: 'fp32', speech_encoder: 'fp32', language_model: 'q4', conditional_decoder: 'fp32' },
    webgpu: { embed_tokens: 'fp32', speech_encoder: 'fp32', language_model: 'q4f16', conditional_decoder: 'fp32' },
  };
  // Lean = no speech_encoder session (only needed for encode_speech / cloning).
  var DTYPE_LEAN = {
    wasm: { embed_tokens: 'fp32', language_model: 'q4', conditional_decoder: 'fp32' },
    webgpu: { embed_tokens: 'fp32', language_model: 'q4f16', conditional_decoder: 'fp32' },
  };

  // ---- Worker (blob module; imports the pinned transformers build from CDN) ----
  var workerSrc =
    'let lib=null, model=null, processor=null, speakerEmb=null;\n' +
    'async function ensureLib(){\n' +
    '  if(lib) return lib;\n' +
    '  const T = await import("' + LIB_URL + '");\n' +
    '  try{ if(T.env && T.env.backends && T.env.backends.onnx && T.env.backends.onnx.wasm){ T.env.backends.onnx.wasm.wasmPaths = "' + WASM_URL + '"; try{ if(navigator.hardwareConcurrency) T.env.backends.onnx.wasm.numThreads = Math.min(4, navigator.hardwareConcurrency); }catch(e2){} } }catch(e){}\n' +
    '  try{ if(T.env) T.env.allowRemoteModels = true; }catch(e){}\n' +
    '  lib = T; return lib;\n' +
    '}\n' +
    'function serEmb(emb){\n' +
    '  const out = {};\n' +
    '  for(const k of Object.keys(emb || {})){\n' +
    '    const v = emb[k];\n' +
    '    if(v && v.data && v.dims){ const f = v.data instanceof Float32Array ? v.data : new Float32Array(v.data); out[k] = {tensor:true, dims:Array.from(v.dims), buf:f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength)}; }\n' +
    '    else { try{ out[k] = {raw: JSON.parse(JSON.stringify(v))}; }catch(e){} }\n' +
    '  }\n' +
    '  return out;\n' +
    '}\n' +
    'function deEmb(ser){\n' +
    '  const out = {};\n' +
    '  for(const k of Object.keys(ser || {})){\n' +
    '    const v = ser[k];\n' +
    '    if(v && v.tensor){ out[k] = new lib.Tensor("float32", new Float32Array(v.buf), v.dims); }\n' +
    '    else if(v && "raw" in v){ out[k] = v.raw; }\n' +
    '  }\n' +
    '  return out;\n' +
    '}\n' +
    'self.onmessage = async function(e){\n' +
    '  const type = e.data.type, data = e.data.data || {};\n' +
    '  try{\n' +
    '    if(type === "check"){\n' +
    '      await ensureLib();\n' +
    '      processor = await lib.AutoProcessor.from_pretrained("' + MODEL_ID + '");\n' +
    '      self.postMessage({type:"check:complete"});\n' +
    '    } else if(type === "load"){\n' +
    '      await ensureLib();\n' +
    '      if(!processor) processor = await lib.AutoProcessor.from_pretrained("' + MODEL_ID + '");\n' +
    '      self.postMessage({type:"stage", stage:"downloading"});\n' +
    '      const fresh = await lib.ChatterboxModel.from_pretrained("' + MODEL_ID + '", {\n' +
    '        device: data.device,\n' +
    '        dtype: data.dtype,\n' +
    '        progress_callback: function(p){ self.postMessage({type:"load:progress", data:p}); }\n' +
    '      });\n' +
    '      model = fresh;\n' +
    '      self.postMessage({type:"load:complete", data:{device:data.device}});\n' +
    '    } else if(type === "encode"){\n' +
    '      const samples = new Float32Array(data.samples);\n' +
    '      const tensor = new lib.Tensor("float32", samples, [1, samples.length]);\n' +
    '      speakerEmb = await model.encode_speech(tensor);\n' +
    '      self.postMessage({type:"encode:complete", data:{embedding: serEmb(speakerEmb)}});\n' +
    '    } else if(type === "setEmbedding"){\n' +
    '      await ensureLib();\n' +
    '      speakerEmb = deEmb(data.embedding);\n' +
    '      self.postMessage({type:"setEmbedding:complete"});\n' +
    '    } else if(type === "generate"){\n' +
    '      const inputs = await processor._call(data.text);\n' +
    '      const wave = await model.generate(Object.assign({}, inputs, speakerEmb, {exaggeration: data.exaggeration, max_new_tokens: Math.min(256, Math.max(48, Math.ceil(data.text.length * 1.1) + 24))}));\n' +
    '      const d = wave.data instanceof Float32Array ? wave.data : new Float32Array(wave.data);\n' +
    '      const buf = d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength);\n' +
    '      self.postMessage({type:"generate:complete", data:{waveform:buf}}, [buf]);\n' +
    '    }\n' +
    '  } catch(err){\n' +
    '    self.postMessage({type:"error", data:{message:String(err && err.message || err), during:type}});\n' +
    '  }\n' +
    '};\n';

  var workerBlobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
  var worker = new Worker(workerBlobUrl, { type: 'module' });
  URL.revokeObjectURL(workerBlobUrl);
  var waiters = Object.create(null);
  var workerFailed = false;
  var requestTimeouts = {
    check: 60000,
    load: 15 * 60 * 1000,
    encode: 5 * 60 * 1000,
    setEmbedding: 60000,
    generate: 10 * 60 * 1000
  };
  function settleRequest(key, error, data) {
    var waiter = waiters[key];
    if (!waiter) return;
    delete waiters[key];
    clearTimeout(waiter.timer);
    if (error) waiter.reject(error);
    else waiter.resolve(data);
  }
  function rejectAllRequests(error) {
    Object.keys(waiters).forEach(function (key) { settleRequest(key, error); });
  }
  worker.addEventListener('message', function (e) {
    var type = e.data && e.data.type, data = e.data && e.data.data;
    if (type === 'load:progress') { onLoadProgress(data); return; }
    if (type === 'stage') { onStage(data && data.stage); return; }
    if (type === 'error') {
      var message = (data && data.message) || 'worker error';
      setStatus('✗ Worker error during ' + (data && data.during) + ':\\n' + message);
      markStep('error', (data && data.during) || '');
      rejectAllRequests(new Error(message));
      return;
    }
    var waiter = waiters[type];
    if (waiter) settleRequest(type, null, data);
  });
  worker.addEventListener('error', function (event) {
    workerFailed = true;
    var message = 'Worker script error: ' + (event.message || 'failed to load');
    setStatus('✗ ' + message);
    markStep('error', 'worker');
    rejectAllRequests(new Error(message));
  });
  worker.addEventListener('messageerror', function () {
    var message = 'Worker message could not be deserialized.';
    setStatus('✗ ' + message);
    markStep('error', 'worker');
    rejectAllRequests(new Error(message));
  });
  function callWorker(type, data, transfer) {
    return new Promise(function (resolve, reject) {
      var key = type + ':complete';
      if (workerFailed) {
        reject(new Error('Voice test worker is unavailable. Reload the page before trying again.'));
        return;
      }
      if (waiters[key]) {
        reject(new Error('A "' + type + '" request is already running.'));
        return;
      }
      var timeoutMs = requestTimeouts[type] || 5 * 60 * 1000;
      var waiter = { resolve: resolve, reject: reject };
      waiter.timer = setTimeout(function () {
        settleRequest(key, new Error('Worker request "' + type + '" timed out after ' + Math.round(timeoutMs / 1000) + ' seconds.'));
      }, timeoutMs);
      waiters[key] = waiter;
      try {
        worker.postMessage({ type: type, data: data }, transfer || []);
      } catch (error) {
        settleRequest(key, new Error('Unable to send "' + type + '" request: ' + ((error && error.message) || error)));
      }
    });
  }
  window.addEventListener('pagehide', function () {
    workerFailed = true;
    rejectAllRequests(new Error('Page closed while voice worker request was pending.'));
    try { worker.terminate(); } catch (_) {}
  }, { once: true });


  // ---- UI ----
  var style = document.createElement('style');
  style.id = 'cbtStyle';
  style.textContent =
    '#cbtPanel{position:fixed;right:12px;top:70px;width:min(440px,94vw);max-height:calc(100dvh - 90px);overflow:auto;z-index:2000000000;background:#111b21;color:#e9edef;border:1px solid #2a3942;border-radius:14px;padding:14px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.55);text-align:left}' +
    '#cbtPanel h3{margin:0 24px 2px 0;font-size:15px}' +
    '#cbtPanel .cbt-sub{color:#8696a0;font-size:12px;margin-bottom:10px}' +
    '#cbtPanel button{background:#202c33;color:#e9edef;border:1px solid #394b55;border-radius:8px;padding:7px 12px;font:inherit;font-size:13px;cursor:pointer;margin:0 6px 8px 0}' +
    '#cbtPanel button:disabled{opacity:.45;cursor:default}' +
    '#cbtPanel button.cbt-primary{background:#21c064;border-color:#21c064;color:#06281a;font-weight:600}' +
    '#cbtStatus{background:#0b141a;border:1px solid #1f2c34;border-radius:8px;padding:8px 10px;font-size:12.5px;min-height:38px;margin-bottom:10px;white-space:pre-wrap}' +
    '#cbtSteps{list-style:none;margin:0 0 10px;padding:0;font-size:12.5px;color:#8696a0}' +
    '#cbtSteps li{padding:2px 0 2px 4px}' +
    '#cbtSteps li.cbt-active{color:#e9edef;font-weight:600}' +
    '#cbtSteps li.cbt-done{color:#21c064}' +
    '#cbtSteps li.cbt-error{color:#ff7b72}' +
    '#cbtBarWrap{height:10px;background:#202c33;border-radius:99px;overflow:hidden;margin-bottom:4px;display:none}' +
    '#cbtBar{height:100%;width:0%;background:#21c064;transition:width .15s}' +
    '#cbtBarLabel{font-size:12px;color:#aebac1;margin-bottom:10px;display:none}' +
    '#cbtSessionLine{font-size:12px;color:#aebac1;margin-bottom:10px;display:none;white-space:pre-wrap}' +
    '#cbtSessionBarWrap{height:10px;background:#202c33;border-radius:99px;overflow:hidden;margin-bottom:4px;display:none}' +
    '#cbtSessionBar{height:100%;width:0%;background:#53bdeb;transition:width .3s}' +
    '#cbtSessionLabel{font-size:12px;color:#aebac1;margin-bottom:10px;display:none}' +
    '#cbtText{width:100%;box-sizing:border-box;background:#0b141a;color:#e9edef;border:1px solid #2a3942;border-radius:8px;padding:8px;font:inherit;margin-bottom:8px;resize:vertical}' +
    '#cbtPanel label{font-size:12.5px;color:#aebac1;display:block;margin:4px 0}' +
    '#cbtPanel input[type=file]{font-size:12px;margin-bottom:8px;max-width:100%}' +
    '#cbtPanel input[type=range]{width:100%}' +
    '#cbtClose{position:absolute;top:8px;right:10px;margin:0;padding:2px 9px}' +
    '#cbtOpen{position:fixed;left:10px;bottom:96px;z-index:2000000000;background:#202c33;color:#e9edef;border:1px solid #394b55;border-radius:99px;padding:7px 13px;font:13px system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.4)}' +
    '#cbtPanel a{color:#53bdeb}' +
    '#cbtChat{background:#0b141a;border:1px solid #1f2c34;border-radius:10px;padding:10px;margin-top:6px;display:flex;flex-direction:column;gap:8px}' +
    '.cbt-note{display:flex;align-items:center;gap:10px;background:#202c33;border-radius:12px;padding:8px 12px;max-width:92%}' +
    '.cbt-note .cbt-ava{flex:0 0 34px;width:34px;height:34px;border-radius:50%;background:#00a884;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px}' +
    '.cbt-note .cbt-play{flex:0 0 38px;width:38px;height:38px;border-radius:50%!important;background:#21c064;color:#06281a;border:0!important;margin:0!important;font-size:15px;padding:0!important}' +
    '.cbt-bars{display:flex;align-items:center;gap:2px;height:26px;flex:1;min-width:60px}' +
    '.cbt-bars i{display:block;width:3px;background:#aebac1;border-radius:2px}' +
    '.cbt-dur{color:#aebac1;font-size:12px;white-space:nowrap}';
  document.head.appendChild(style);

  var panel = document.createElement('div');
  panel.id = 'cbtPanel';
  panel.innerHTML =
    '<button id="cbtClose" title="Hide panel (worker keeps running)">×</button>' +
    '<h3>Chatterbox voice-notes test</h3>' +
    '<div class="cbt-sub">Product-flow simulation: attach a character voice clip once → embedding cached → lean model (no speech encoder) generates voice notes in the background. Chat app untouched.</div>' +
    '<ol id="cbtSteps">' +
    '<li data-step="check">1 · Worker/library check</li>' +
    '<li data-step="download">2 · Download model (full ~1.45 GB / lean ~0.9 GB)</li>' +
    '<li data-step="sessions">3 · Build ONNX sessions (silent step, can take minutes on a phone)</li>' +
    '<li data-step="voice">4 · Encode + cache character voice embedding</li>' +
    '<li data-step="ready">5 · Ready — generate voice notes</li>' +
    '</ol>' +
    '<div id="cbtBarWrap"><div id="cbtBar"></div></div>' +
    '<div id="cbtBarLabel"></div>' +
    '<div id="cbtSessionLine"></div>' +
    '<div id="cbtSessionBarWrap"><div id="cbtSessionBar"></div></div>' +
    '<div id="cbtSessionLabel"></div>' +
    '<div id="cbtStatus">Starting…</div>' +
    '<button id="cbtLoad" class="cbt-primary">Load FULL model</button>' +
    '<button id="cbtLean" disabled>Lean reload (skip encoder −564 MB)</button>' +
    '<button id="cbtSelfTest">Plumbing self-test</button>' +
    '<button id="cbtExport" disabled>Export cached embedding</button>' +
    '<label>Character voice sample (5–10s clip — this is the “attached audio”):</label>' +
    '<input id="cbtFile" type="file" accept="audio/*">' +
    '<button id="cbtDefaultVoice">Use built-in default voice instead</button>' +
    '<label>AI message text (what the character “sent”):</label>' +
    '<textarea id="cbtText" rows="3">Hey! I just got home. Give me five minutes and I will call you back, okay?</textarea>' +
    '<label>Exaggeration: <span id="cbtExVal">0.5</span></label>' +
    '<input id="cbtEx" type="range" min="0" max="1.5" step="0.1" value="0.5">' +
    '<div style="height:8px"></div>' +
    '<button id="cbtGen" class="cbt-primary" disabled>▶ Send as voice note (simulate)</button>' +
    '<a id="cbtDownload" style="display:none" download="chatterbox-test.wav">Download WAV</a>' +
    '<div id="cbtChat"><div style="color:#8696a0;font-size:12px">Simulated chat — generated voice notes appear here:</div></div>';
  // Fix accidental digits glued in the default text above.
  panel.querySelector('#cbtText').value = 'Hey! I just got home. Give me five minutes and I will call you back, okay?';
  document.body.appendChild(panel);

  var openBtn = document.createElement('button');
  openBtn.id = 'cbtOpen';
  openBtn.textContent = '🧪 Chatterbox test';
  openBtn.style.display = 'none';
  document.body.appendChild(openBtn);
  openBtn.onclick = function () { panel.style.display = ''; openBtn.style.display = 'none'; };
  document.getElementById('cbtClose').onclick = function () { panel.style.display = 'none'; openBtn.style.display = ''; };

  var $ = function (id) { return document.getElementById(id); };
  var statusEl = $('cbtStatus'), barWrap = $('cbtBarWrap'), bar = $('cbtBar'), barLabel = $('cbtBarLabel');
  var sbarWrap = $('cbtSessionBarWrap'), sbar = $('cbtSessionBar'), sbarLabel = $('cbtSessionLabel');
  function setStatus(msg) { statusEl.textContent = msg; window.__cbt.lastStatus = msg; }
  function markStep(step, cls) {
    var items = document.querySelectorAll('#cbtSteps li');
    var order = ['check', 'download', 'sessions', 'voice', 'ready'];
    var idx = order.indexOf(step);
    items.forEach(function (li) {
      var i = order.indexOf(li.dataset.step);
      li.classList.remove('cbt-active', 'cbt-done', 'cbt-error');
      if (cls === 'error' && i === idx) li.classList.add('cbt-error');
      else if (i < idx) li.classList.add('cbt-done');
      else if (i === idx) li.classList.add(cls === 'done' ? 'cbt-done' : 'cbt-active');
    });
  }
  function fmtMB(bytes) { return (bytes / 1048576).toFixed(1) + ' MB'; }

  // ---- embedding persistence (localStorage + base64; product would use kv) ----
  function bufToB64(buf) {
    var bytes = new Uint8Array(buf), s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function b64ToBuf(b64) {
    var s = atob(b64), bytes = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes.buffer;
  }
  function embeddingToStored(emb, label) {
    var tensors = {};
    Object.keys(emb || {}).forEach(function (k) {
      var v = emb[k];
      if (v && v.tensor) tensors[k] = { dims: v.dims, b64: bufToB64(v.buf) };
      else if (v && 'raw' in v) tensors[k] = { raw: v.raw };
    });
    return { label: label || 'voice', savedAt: Date.now(), tensors: tensors };
  }
  function storedToEmbedding(stored) {
    var out = {};
    Object.keys(stored.tensors || {}).forEach(function (k) {
      var v = stored.tensors[k];
      if (v.b64) out[k] = { tensor: true, dims: v.dims, buf: b64ToBuf(v.b64) };
      else if ('raw' in v) out[k] = { raw: v.raw };
    });
    return out;
  }
  function saveEmbedding(emb, label) {
    try {
      var stored = embeddingToStored(emb, label);
      localStorage.setItem(STORE_KEY, JSON.stringify(stored));
      return stored;
    } catch (e) { return null; }
  }
  function loadStoredEmbedding() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  // ---- progress tracking ----
  var fileProgress = {}, lastProgressAt = 0, loadingStartedAt = 0;
  // Session-build tracking: ORT emits no progress during InferenceSession.create,
  // so we infer per-session stages from file-done markers (sessions build after
  // their files land), time each build, and extrapolate the rest. Estimates are
  // labelled as such; the first completed session calibrates the remainder, and
  // the total build time is remembered (localStorage) for later loads.
  var SESSION_LABELS = { embed_tokens: 'Embed Tokens', speech_encoder: 'Speech Encoder', conditional_decoder: 'Conditional Decoder' };
  var sessionOrder = [], sessionState = {}, sessionExpected = {}, measuredBuilds = [], downloadCompleteAt = 0, dlSamples = [];
  function sessionOf(file) {
    var base = file.split('/').pop().replace(/\.onnx_data$/, '').replace(/\.onnx$/, '').replace(/_data$/, '');
    if (base.indexOf('language_model') === 0) return 'Language Model';
    return SESSION_LABELS[base] || null;
  }
  var SESSION_SIZE_MB = { 'Embed Tokens': 59, 'Speech Encoder': 564, 'Language Model': 337, 'Conditional Decoder': 509 };
  function storedBuildTimes() {
    try { return JSON.parse(localStorage.getItem('cbt-session-times-v1') || '{}'); } catch (e) { return {}; }
  }
  function expectedBuildMs(label) {
    var stored = storedBuildTimes()[label];
    if (stored && stored > 0) return stored;
    return (SESSION_SIZE_MB[label] || 200) * 50;
  }
  function filesDone(st, label) { return !!st && st.doneCount >= (sessionExpected[label] || 2); }
  function buildFracOf(st, label) {
    if (!st) return 0;
    if (st.phase === 'built') return 1;
    if (!filesDone(st, label) || !st.buildingSince) return 0;
    return Math.min(1, (Date.now() - st.buildingSince) / Math.max(1, expectedBuildMs(label)));
  }
  function downloadFracOf(label) {
    var loaded = 0, total = 0;
    Object.keys(fileProgress).forEach(function (k) { if (sessionOf(k) === label) { loaded += fileProgress[k].loaded; total += fileProgress[k].total; } });
    if (total > 0) return Math.min(1, loaded / total);
    var st = sessionState[label];
    return st ? Math.min(1, (st.doneCount || 0) / (sessionExpected[label] || 2)) : 0;
  }
  function fmtDur(ms) {
    if (ms == null || !isFinite(ms)) return '?';
    var s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
  }
  function storedSessionMs() {
    try { var v = Number(localStorage.getItem('cbt-session-ms')); return v > 0 ? v : 0; } catch (e) { return 0; }
  }
  function markBuilt(label, now) {
    var st = sessionState[label];
    if (!st || st.phase === 'built') return;
    st.phase = 'built';
    if (st.buildingSince) { st.buildMs = now - st.buildingSince; measuredBuilds.push(st.buildMs); }
  }
  function estimateSessionsLeft() {
    var now = Date.now(), leftMs = 0, anyUnbuilt = false;
    sessionOrder.forEach(function (l) {
      var st = sessionState[l];
      if (st && st.phase === 'built') return;
      anyUnbuilt = true;
      if (st && filesDone(st, l) && st.buildingSince) leftMs += Math.max(0, expectedBuildMs(l) - (now - st.buildingSince));
      else leftMs += expectedBuildMs(l);
    });
    if (!anyUnbuilt) return 'all sessions built';
    var loaded = 0, total = 0;
    Object.keys(fileProgress).forEach(function (k) { loaded += fileProgress[k].loaded; total += fileProgress[k].total; });
    if (total > 0 && loaded < total && dlSamples.length > 1) {
      var first = dlSamples[0], last = dlSamples[dlSamples.length - 1];
      var dt = last.t - first.t, dl = last.loaded - first.loaded;
      if (dt > 700 && dl > 0) leftMs += (total - loaded) / (dl / dt);
    }
    return 'est. ~' + fmtDur(leftMs) + ' left';
  }
  function sessionProgress() {
    var total = sessionOrder.length || 1;
    var built = 0, building = null, buildingNames = [], builtEstNames = [], downloadingLabel = null, remains = [];
    var weightSum = 0, weighted = 0;
    sessionOrder.forEach(function (l) {
      var st = sessionState[l];
      var w = SESSION_SIZE_MB[l] || 200;
      weightSum += w;
      var bf = buildFracOf(st, l);
      weighted += w * (0.5 * downloadFracOf(l) + 0.5 * bf);
      if (!st || st.phase !== 'built') remains.push(l);
      if (!st) return;
      if (st.phase === 'built') built++;
      else if (filesDone(st, l)) {
        if (bf >= 1) builtEstNames.push(l);
        else { buildingNames.push(l); if (!building) building = st; }
      }
      else if (st.phase === 'downloading' && !downloadingLabel) downloadingLabel = l;
    });
    remains = remains.filter(function (l) { return buildingNames.indexOf(l) === -1 && builtEstNames.indexOf(l) === -1; });
    var allConfirmed = sessionOrder.length > 0 && built >= total;
    var frac = allConfirmed ? 1 : Math.min(0.99, weightSum ? weighted / weightSum : 0);
    return { frac: frac, built: built, total: total, building: building, buildingLabel: buildingNames[0] || null, buildingNames: buildingNames, builtEstNames: builtEstNames, downloadingLabel: downloadingLabel, remains: remains, allConfirmed: allConfirmed };
  }
  function renderSessionLine() {
    var el = $('cbtSessionLine');
    if (!el || !sessionOrder.length) return;
    var parts = sessionOrder.map(function (label) {
      var st = sessionState[label];
      if (!st || st.phase === 'pending') return label + ' pending';
      if (st.phase === 'built') return label + ' ✓ ' + (st.buildMs != null ? fmtDur(st.buildMs) : '');
      if (filesDone(st, label)) return buildFracOf(st, label) >= 1 ? label + ' built ✓~ (est.)' : label + ' building… ' + fmtDur(Date.now() - st.buildingSince);
      return label + ' downloading ' + (st.doneCount || 0) + '/' + (sessionExpected[label] || 2);
    });
    el.style.display = 'block';
    el.textContent = 'Sessions: ' + parts.join(' · ') + '  |  ' + estimateSessionsLeft();
    var sp = sessionProgress();
    var anyFileDone = sessionOrder.some(function (l) { return sessionState[l] && sessionState[l].doneCount > 0; });
    if (sbarWrap && (downloadCompleteAt || sp.building || sp.built > 0 || sp.frac >= 1 || anyFileDone)) {
      var pct = Math.round(sp.frac * 100);
      var builtNames = sessionOrder.filter(function (l) { return sessionState[l] && sessionState[l].phase === 'built'; });
      sbarWrap.style.display = 'block';
      sbarLabel.style.display = 'block';
      sbar.style.width = pct + '%';
      sbarLabel.textContent = sp.allConfirmed
        ? 'Session build complete: 100% · ' + sp.total + '/' + sp.total + ' sessions built.'
        : 'Process: ' + pct + '% · ' +
          (builtNames.length ? 'Built ' + builtNames.length + '/' + sp.total + ' (' + builtNames.join(', ') + ') · ' : sp.builtEstNames.length ? 'Built (est.) ' + sp.builtEstNames.length + '/' + sp.total + ' (' + sp.builtEstNames.join(', ') + ') · ' : 'Built 0/' + sp.total + ' · ') +
          (sp.buildingNames.length ? 'Building: ' + sp.buildingNames.join(', ') + (sp.building ? ' (' + fmtDur(Date.now() - sp.building.buildingSince) + ')' : '') + ' · ' : '') +
          (sp.downloadingLabel ? 'Downloading: ' + sp.downloadingLabel + ' · ' : '') +
          (sp.remains.length ? 'Remaining: ' + sp.remains.join(', ') + ' · ' : '') +
          estimateSessionsLeft();
    } else if (sbarWrap) {
      sbarWrap.style.display = 'none';
      sbarLabel.style.display = 'none';
    }
  }
  function onLoadProgress(p) {
    if (!p || !p.file) return;
    var now = Date.now();
    lastProgressAt = now;
    if (typeof p.total === 'number' && p.total > 0) {
      fileProgress[p.file] = {
        loaded: typeof p.loaded === 'number' ? p.loaded : (typeof p.progress === 'number' ? p.total * p.progress / 100 : 0),
        total: p.total,
      };
    }
    if (p.status === 'done' && fileProgress[p.file]) fileProgress[p.file].loaded = fileProgress[p.file].total;
    // Per-session stage tracking from file events.
    var label = sessionOf(p.file);
    if (label && sessionExpected[label]) {
      var st = sessionState[label] || (sessionState[label] = { phase: 'pending', doneFiles: {}, doneCount: 0, buildingSince: 0, buildMs: null });
      if (st.phase === 'pending') st.phase = 'downloading';
      if (p.status === 'done' && !st.doneFiles[p.file]) {
        st.doneFiles[p.file] = 1;
        st.doneCount = Object.keys(st.doneFiles).length;
        if (st.doneCount >= sessionExpected[label] && st.phase !== 'built') {
          if (st.phase !== 'building') { st.phase = 'building'; st.buildingSince = now; }
        }
      }
    }
    if (!downloadCompleteAt && sessionOrder.length && sessionOrder.every(function (l) { var s = sessionState[l]; return s && s.doneCount >= (sessionExpected[l] || 2); })) {
      downloadCompleteAt = now;
      sessionOrder.forEach(function (l) { var s2 = sessionState[l]; if (s2 && s2.phase === 'downloading') { s2.phase = 'building'; s2.buildingSince = now; } });
      markStep('sessions', 'active');
      setStatus('All model files in — building ONNX sessions (silent step).\nWatch the blue bar below: what is built, what is building now, what remains, and the ETA.');
    }
    var loaded = 0, total = 0;
    Object.keys(fileProgress).forEach(function (k) { loaded += fileProgress[k].loaded; total += fileProgress[k].total; });
    if (total > 0) {
      var pct = loaded / total * 100;
      dlSamples.push({ t: now, loaded: loaded });
      while (dlSamples.length > 2 && now - dlSamples[0].t > 4000) dlSamples.shift();
      var etaTxt = '';
      if (dlSamples.length > 1 && pct < 99) {
        var first = dlSamples[0], last = dlSamples[dlSamples.length - 1];
        var dt = last.t - first.t, dl = last.loaded - first.loaded;
        if (dt > 700 && dl > 0) etaTxt = ' · ~' + fmtDur((total - loaded) / (dl / dt)) + ' left';
      }
      barWrap.style.display = 'block';
      barLabel.style.display = 'block';
      bar.style.width = pct + '%';
      barLabel.textContent = fmtMB(loaded) + ' / ' + fmtMB(total) + ' (' + pct.toFixed(1) + '%) · now: ' + p.file.split('/').pop() + etaTxt;
      if (pct > 99 && !downloadCompleteAt) {
        downloadCompleteAt = now;
        sessionOrder.forEach(function (l) {
          var s2 = sessionState[l];
          if (s2 && s2.phase === 'downloading' && s2.doneCount >= (sessionExpected[l] || 2)) { s2.phase = 'building'; s2.buildingSince = now; }
        });
        markStep('sessions', 'active');
        setStatus('Downloads complete — building ONNX sessions.\nPer-session progress below is inferred from file markers (the runtime emits nothing during this step). Closing/reopening this panel is safe; downloaded files stay cached.');
      }
      renderSessionLine();
    }
    renderSessionLine();
  }
  function onStage(stage) { if (stage === 'downloading') markStep('download', 'active'); }

  var sessionProgressTimer = setInterval(function () {
    if (!window.__cbt.loading) return;
    renderSessionLine();
    var li = document.querySelector('#cbtSteps li.cbt-active');
    if (li && li.dataset.step === 'sessions') {
      if (!sessionProgress().allConfirmed) setStatus('Still building sessions… ' + fmtDur(Date.now() - loadingStartedAt) + ' elapsed · ' + estimateSessionsLeft() + '.\n(Files already downloaded stay cached if the tab dies — just press Load again.)');
    }
  }, 500);
  window.addEventListener('pagehide', function () { clearInterval(sessionProgressTimer); }, { once: true });

  var modelLoaded = false, voiceReady = false, leanMode = false, deviceUsed = null;
  window.__cbt = {
    workerCheckOk: false, modelLoaded: false, voiceReady: false, leanMode: false,
    device: null, lastStatus: '', error: null, loading: false,
    storedEmbedding: loadStoredEmbedding(),
  };
  window.__cbt._feedProgress = onLoadProgress;
  window.__cbt._renderSessionLine = renderSessionLine;
  window.__cbt._sessionSnapshot = function () { return { order: sessionOrder.slice(), states: JSON.parse(JSON.stringify(sessionState)), downloadCompleteAt: downloadCompleteAt, progress: sessionProgress() }; };
  window.__cbt._debugSeedSessions = function (order) { sessionOrder = order.slice(); sessionState = {}; measuredBuilds = []; downloadCompleteAt = 0; sessionOrder.forEach(function (l) { sessionExpected[l] = 2; }); };
  window.__cbt._debugMarkBuilt = markBuilt;

  function detectDevice() {
    return (async function () {
      try {
        if (navigator.gpu) {
          var adapter = await navigator.gpu.requestAdapter();
          if (adapter) return 'webgpu';
        }
      } catch (e) {}
      return 'wasm';
    })();
  }

  (async function () {
    try {
      markStep('check', 'active');
      setStatus('Starting worker + library check (small download)…');
      await callWorker('check', {});
      var dev = await detectDevice();
      window.__cbt.workerCheckOk = true;
      window.__cbt.device = dev;
      markStep('check', 'done');
      var cached = window.__cbt.storedEmbedding;
      setStatus('✓ Worker + library OK. Device: ' + dev + ' · isolated: ' + window.crossOriginIsolated +
        '\n' + (cached ? 'Cached voice embedding found (“' + cached.label + '”) — you can go straight to Lean reload after loading.' : 'No cached voice yet — load FULL, attach a clip (or default voice), then lean-reload.'));
    } catch (e) {
      window.__cbt.error = String(e && e.message || e);
      markStep('check', 'error');
      setStatus('✗ Worker/library check FAILED:\n' + (e && e.message || e));
    }
  })();

  async function decodeTo24k(arrayBuffer) {
    var ctx = new AudioContext({ sampleRate: 24000 });
    try {
      var buf = await ctx.decodeAudioData(arrayBuffer);
      return new Float32Array(buf.getChannelData(0));
    } finally { ctx.close(); }
  }

  async function encodeVoice(samples, label) {
    if (leanMode) { setStatus('Lean mode has no speech encoder loaded.\nPress “Load FULL model” to clone a new voice.'); return; }
    markStep('voice', 'active');
    setStatus('Encoding voice (' + label + ')…');
    var copy = new Float32Array(samples);
    var res = await callWorker('encode', { samples: copy.buffer }, [copy.buffer]);
    voiceReady = true;
    window.__cbt.voiceReady = true;
    var stored = saveEmbedding(res.embedding, label);
    window.__cbt.storedEmbedding = stored;
    $('cbtLean').disabled = !stored;
    $('cbtExport').disabled = !stored;
    markStep('ready', 'active');
    setStatus('✓ Voice ready (' + label + ').\n' + (stored ? 'Embedding cached (' + Math.round(JSON.stringify(stored).length / 1024) + ' KB) — lean reload will reuse it without the speech encoder.' : 'Embedding returned but could not be cached (storage full?).') + '\nPress Generate, or Lean reload to drop the encoder.');
    $('cbtGen').disabled = false;
  }

  async function useDefaultVoice() {
    if (!modelLoaded) { setStatus('Load the model first.'); return; }
    setStatus('Fetching built-in default voice…');
    var res = await fetch(DEFAULT_VOICE_URL);
    if (!res.ok) throw new Error('default_voice.wav fetch failed: HTTP ' + res.status);
    var samples = await decodeTo24k(await res.arrayBuffer());
    await encodeVoice(samples, 'built-in default voice');
  }
  $('cbtDefaultVoice').onclick = function () { useDefaultVoice().catch(function (e) { setStatus('✗ Default voice FAILED: ' + (e && e.message || e)); }); };

  $('cbtFile').onchange = async function () {
    if (!modelLoaded) { setStatus('Load the model first, then attach a clip.'); this.value = ''; return; }
    try {
      var f = this.files && this.files[0];
      if (!f) return;
      setStatus('Decoding “' + f.name + '”…');
      var samples = await decodeTo24k(await f.arrayBuffer());
      await encodeVoice(samples, 'cloned from ' + f.name);
    } catch (e) { setStatus('✗ Clip encode FAILED: ' + (e && e.message || e)); }
  };

  async function loadModel(dtypeConfig, lean) {
    deviceUsed = await detectDevice();
    window.__cbt.loading = true;
    loadingStartedAt = Date.now();
    lastProgressAt = loadingStartedAt;
    fileProgress = {};
    dlSamples = [];
    measuredBuilds = [];
    downloadCompleteAt = 0;
    sessionOrder = [];
    sessionState = {};
    sessionExpected = {};
    if (sbarWrap) { sbarWrap.style.display = 'none'; sbar.style.width = '0%'; sbarLabel.style.display = 'none'; }
    Object.keys(dtypeConfig).forEach(function (sessKey) {
      var lbl = sessKey.indexOf('language_model') === 0 ? 'Language Model' : SESSION_LABELS[sessKey];
      if (lbl && sessionOrder.indexOf(lbl) === -1) { sessionOrder.push(lbl); sessionExpected[lbl] = 2; }
    });
    var prevSessionMs = storedSessionMs();
    markStep('download', 'active');
    setStatus((lean ? 'Lean-loading' : 'Loading') + ' model on ' + deviceUsed + ' — ' + (lean ? 'no speech encoder (~0.9 GB).' : 'full (~1.45 GB).') + (prevSessionMs ? '\nSession build on this device last took ~' + fmtDur(prevSessionMs) + ' (estimates below calibrate from that).' : ''));
    await callWorker('load', { device: deviceUsed, dtype: dtypeConfig });
    var doneAt = Date.now();
    try {
      var bt = storedBuildTimes();
      sessionOrder.forEach(function (l) { var s4 = sessionState[l]; if (s4 && s4.buildingSince) bt[l] = doneAt - s4.buildingSince; });
      localStorage.setItem('cbt-session-times-v1', JSON.stringify(bt));
    } catch (e) {}
    sessionOrder.forEach(function (l) { markBuilt(l, doneAt); });
    if (downloadCompleteAt) {
      var sessionMs = doneAt - downloadCompleteAt;
      try { localStorage.setItem('cbt-session-ms', String(sessionMs)); } catch (e) {}
      window.__cbt.lastSessionBuildMs = sessionMs;
    }
    renderSessionLine();
    window.__cbt.loading = false;
    leanMode = !!lean;
    window.__cbt.leanMode = leanMode;
    if (lean) markStep('sessions', 'done');
  }

  $('cbtLoad').onclick = async function () {
    var btn = $('cbtLoad');
    btn.disabled = true;
    try {
      await loadModel(DTYPE_FULL[await detectDevice()], false);
      modelLoaded = true;
      window.__cbt.modelLoaded = true;
      markStep('sessions', 'done');
      barWrap.style.display = 'block';
      bar.style.width = '100%';
      barLabel.textContent = 'Download + session build complete.';
      setStatus('✓ Full model loaded. Attach a character voice clip (or default voice), then try Lean reload.');
      await useDefaultVoice();
    } catch (e) {
      window.__cbt.loading = false;
      setStatus('✗ Load FAILED:\n' + (e && e.message || e) + '\nDownloaded files stay cached — pressing Load again resumes from cache.');
      btn.disabled = false;
    }
  };

  $('cbtLean').onclick = async function () {
    var btn = $('cbtLean');
    var stored = loadStoredEmbedding();
    if (!stored) { setStatus('No cached embedding — encode a voice first (full load + attach clip).'); return; }
    btn.disabled = true;
    try {
      await loadModel(DTYPE_LEAN[await detectDevice()], true);
      modelLoaded = true;
      window.__cbt.modelLoaded = true;
      await callWorker('setEmbedding', { embedding: storedToEmbedding(stored) });
      voiceReady = true;
      window.__cbt.voiceReady = true;
      markStep('ready', 'active');
      barWrap.style.display = 'block';
      bar.style.width = '100%';
      barLabel.textContent = 'Lean load complete — speech encoder not loaded.';
      setStatus('✓ Lean mode: model without speech encoder + cached “' + stored.label + '” embedding restored.\nThis is the mode voice-note generation would use in the background.');
      $('cbtGen').disabled = false;
    } catch (e) {
      window.__cbt.loading = false;
      setStatus('✗ Lean reload FAILED:\n' + (e && e.message || e));
      btn.disabled = false;
    }
  };

  // Plumbing self-test: dummy embedding -> stored JSON -> restored buffers.
  window.__cbt.selfTest = function () {
    var dummy = {
      speaker_embeds: { tensor: true, dims: [1, 4], buf: new Float32Array([1.5, -2.25, 3, 4]).buffer },
      cond_embeds: { tensor: true, dims: [2, 2], buf: new Float32Array([0.1, 0.2, 0.3, 0.4]).buffer },
      note: { raw: 'hello' },
    };
    var stored = embeddingToStored(dummy, 'selftest');
    var json = JSON.stringify(stored);
    var restored = storedToEmbedding(JSON.parse(json));
    var a = new Float32Array(restored.speaker_embeds.buf);
    var b = new Float32Array(restored.cond_embeds.buf);
    var ok = a[0] === 1.5 && a[1] === -2.25 && b[3] === 0.4000000059604645 && restored.note.raw === 'hello' && restored.speaker_embeds.dims.join() === '1,4';
    return { ok: ok, storedKB: Math.round(json.length / 1024 * 10) / 10, a: Array.from(a), b: Array.from(b) };
  };
  $('cbtSelfTest').onclick = function () {
    try {
      var r = window.__cbt.selfTest();
      setStatus((r.ok ? '✓' : '✗') + ' Plumbing self-test ' + (r.ok ? 'PASSED' : 'FAILED') + ' — dummy embedding round-trip via storage JSON (' + r.storedKB + ' KB). Worker-side tensor rebuild still needs a real model load to prove.');
    } catch (e) { setStatus('✗ Self-test FAILED: ' + (e && e.message || e)); }
  };
  if (window.__cbt.storedEmbedding) { $('cbtLean').disabled = false; $('cbtExport').disabled = false; }
  $('cbtExport').onclick = function () {
    var stored = loadStoredEmbedding();
    if (!stored) return;
    var url = URL.createObjectURL(new Blob([JSON.stringify(stored)], { type: 'application/json' }));
    var a = document.createElement('a');
    a.href = url;
    a.download = 'chatterbox-embedding.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    setStatus('✓ Exported cached embedding JSON (' + Math.round(JSON.stringify(stored).length / 1024) + ' KB) — this is what a product build would store per character.');
  };

  $('cbtEx').oninput = function () { $('cbtExVal').textContent = this.value; };

  function chunkText(text) {
    var sentences = text.match(/[^.!?]+[.!?]+["”)]?\s*|[^.!?]+$/g) || [text];
    var chunks = [], cur = '';
    sentences.forEach(function (s) {
      if ((cur + s).length > 200 && cur) { chunks.push(cur.trim()); cur = s; }
      else cur += s;
      while (cur.length > 200) { chunks.push(cur.slice(0, 200)); cur = cur.slice(200); }
    });
    if (cur.trim()) chunks.push(cur.trim());
    return chunks.length ? chunks : [text];
  }

  function floatToWavBlob(samples, sampleRate) {
    var buffer = new ArrayBuffer(44 + samples.length * 2);
    var dv = new DataView(buffer);
    var writeStr = function (off, s) { for (var i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, 'RIFF'); dv.setUint32(4, 36 + samples.length * 2, true); writeStr(8, 'WAVEfmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true);
    dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); writeStr(36, 'data');
    dv.setUint32(40, samples.length * 2, true);
    for (var i = 0; i < samples.length; i++) {
      var v = Math.max(-1, Math.min(1, samples[i]));
      dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7FFF, true);
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  function addVoiceNoteBubble(samples, text) {
    var chat = $('cbtChat');
    var dur = samples.length / 24000;
    var bubble = document.createElement('div');
    bubble.className = 'cbt-note';
    var barsHtml = '';
    var nBars = 42, per = Math.max(1, Math.floor(samples.length / nBars));
    for (var i = 0; i < nBars; i++) {
      var peak = 0;
      for (var j = 0; j < per; j += 16) {
        var v = Math.abs(samples[i * per + j] || 0);
        if (v > peak) peak = v;
      }
      barsHtml += '<i style="height:' + Math.max(3, Math.round(peak * 24)) + 'px"></i>';
    }
    bubble.innerHTML =
      '<div class="cbt-ava">AI</div>' +
      '<button class="cbt-play" title="Play voice note">▶</button>' +
      '<div class="cbt-bars">' + barsHtml + '</div>' +
      '<div class="cbt-dur">' + Math.floor(dur / 60) + ':' + String(Math.floor(dur % 60)).padStart(2, '0') + '</div>';
    bubble.title = text;
    chat.appendChild(bubble);
    var url = URL.createObjectURL(floatToWavBlob(samples, 24000));
    var audio = new Audio(url);
    var playBtn = bubble.querySelector('.cbt-play');
    playBtn.onclick = function () {
      if (audio.paused) { playBtn.textContent = '⏸'; audio.play(); }
      else { playBtn.textContent = '▶'; audio.pause(); }
    };
    audio.onended = function () { playBtn.textContent = '▶'; };
    return bubble;
  }

  $('cbtGen').onclick = async function () {
    var btn = $('cbtGen');
    if (!modelLoaded || !voiceReady) { setStatus('Load the model and encode/cache a voice first.'); return; }
    btn.disabled = true;
    var t0 = performance.now();
    try {
      var text = $('cbtText').value.trim() || 'Hello world.';
      var chunks = chunkText(text);
      var ex = parseFloat($('cbtEx').value);
      var parts = [];
      for (var i = 0; i < chunks.length; i++) {
        setStatus('Voice note: generating chunk ' + (i + 1) + '/' + chunks.length + ' in background worker…');
        var res = await callWorker('generate', { text: chunks[i], exaggeration: ex });
        parts.push(new Float32Array(res.waveform));
        if (i < chunks.length - 1) parts.push(new Float32Array(24000 * 0.15));
      }
      var totalLen = parts.reduce(function (a, p) { return a + p.length; }, 0);
      var merged = new Float32Array(totalLen);
      var off = 0;
      parts.forEach(function (p) { merged.set(p, off); off += p.length; });
      addVoiceNoteBubble(merged, text);
      var dl = $('cbtDownload');
      if (dl.href && dl.href.indexOf('blob:') === 0) URL.revokeObjectURL(dl.href);
      dl.href = URL.createObjectURL(floatToWavBlob(merged, 24000));
      dl.style.display = '';
      var secs = (performance.now() - t0) / 1000;
      setStatus('✓ Voice note ready in ' + secs.toFixed(1) + 's — audio ' + (merged.length / 24000).toFixed(1) + 's @24kHz on ' + deviceUsed + (leanMode ? ' (lean, no encoder)' : '') + '. In the real chat this bubble would be the message itself.');
    } catch (e) {
      setStatus('✗ Generate FAILED:\n' + (e && e.message || e));
    }
    btn.disabled = false;
  };

  return 'chatterbox-test v3 injected (voice-note product flow simulation; chat files untouched)';
})();
