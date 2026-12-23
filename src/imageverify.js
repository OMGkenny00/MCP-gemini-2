/* WaifApp image verification (PASS9) — reference-based style + body checks.
   ------------------------------------------------------------------------
   What this does, in order of cost (all LOCAL, on-device; nothing is
   uploaded — the only network use is one-time model/file downloads):
   1. INSTANT stats matcher (~10-30ms): the finished frame's colour /
      texture / edge / skin statistics are compared against per-preset
      reference folders (src/refs/styles/<presetId>/ref1.jpg shipped with
      the app, plus any images YOU import per preset — stored in the
      waRefImagesV1 IndexedDB). Nearest-preset matching catches style
      flips (e.g. a "photograph" preset rendering as anime).
   2. POSE body check (~150ms warm): MediaPipe PoseLandmarker Lite
      (5.8MB, downloaded once lazily) checks the skeleton against the
      shot type: head/torso/arms/legs presence. Fail-open: if no pose is
      detected (common on anime/doll renders) it is inconclusive, never
      a failure by itself.
   3. OPTIONAL deep CLIP check (off by default): MobileCLIP-S0 vision
      encoder (11.3MB quantized, ~2s/image) embedding vs preset refs.
      Measured during development as too slow/weak to gate reveals, so
      it only informs when explicitly enabled.
   The caller (index.html onFinish) holds the reveal while this runs
   (the plugin delivers the finished canvas in onFinish — that is the
   earliest point any code can touch the frame; there is no
   mid-transfer interception), and may regenerate ONCE on a hard fail
   with a corrective clause, keeping the better-scoring frame.
   Every failure path fails OPEN (image revealed as-is).               */
(function () {
  "use strict";
  if (window.waImageVerify) return;

  var VERSION = "1.0.1";
  var PREF_KEY = "waVerifyPrefsV1";
  var REF_DB = "waRefImagesV1";

  var PRESETS = [
    { id: "anime", label: "Anime", tag: "@animeImproved" },
    { id: "soft", label: "Anime Soft", tag: "@animeSoftRealistic" },
    { id: "cartoon", label: "Cartoon", tag: "@cartoonDrawn" },
    { id: "furry", label: "Furry", tag: "@furryPainted" },
    { id: "furrysoft", label: "Furry Soft", tag: "@furrySoftRealistic" },
    { id: "furrygfx", label: "Furry Cartoon", tag: "@furryDrawn" },
    { id: "photo", label: "Realistic (photo)", tag: "@casualPhoto2026" },
    { id: "realanime", label: "Realistic Anime", tag: "@realisticAnime" },
    { id: "doll", label: "Anime Doll", tag: "@dollTuned" },
    { id: "dolltuned", label: "Realistic Doll", tag: "@doll" },
    { id: "chibicartoon", label: "Chibi Cartoon", tag: "@chibiCartoon" },
    { id: "chibianime", label: "Chibi Anime", tag: "@chibiAnime" },
    { id: "chibireal", label: "Chibi Realistic", tag: "@chibiRealistic" },
    { id: "furryreal", label: "Furry Realistic", tag: "@furryRealistic" }
  ];
  var TAG2ID = {};
  PRESETS.forEach(function (p) { TAG2ID[p.tag.toLowerCase()] = p.id; });
  TAG2ID["@casualphoto2026male"] = "photo";
  TAG2ID["@casualphoto2026female"] = "photo";
  TAG2ID["@casualphoto"] = "photo";
  TAG2ID["@dollbackup"] = "doll";
  function presetIdForTag(tag) {
    if (!tag) return null;
    var t = String(tag).trim().toLowerCase();
    if (TAG2ID[t]) return TAG2ID[t];
    var stripped = t.replace(/(female|male)$/, "");
    return TAG2ID[stripped] || null;
  }
  function anchorFor(presetId) {
    var A = {
      photo: "natural candid photograph, realistic skin texture with visible pores, true-to-life lighting and materials, photographic depth",
      realanime: "realistic anime illustration, detailed expressive eyes, soft painterly shading, natural skin texture",
      doll: "anime doll illustration, glossy doll-like finish, clean cel shading, large detailed eyes",
      dolltuned: "realistic doll illustration, smooth doll skin, detailed eyes with bright highlights, soft studio shading",
      anime: "clean anime illustration, cel shading, expressive detailed eyes",
      soft: "soft anime illustration, gentle pastel shading, delicate linework",
      cartoon: "flat cartoon illustration, bold clean outlines, simple cel colours",
      furry: "painted furry illustration, fluffy fur rendering, expressive animal character",
      furrysoft: "soft furry illustration, gentle shading, fluffy fur",
      furrygfx: "furry cartoon illustration, bold outlines, flat cel colours",
      furryreal: "photorealistic furry portrait, realistic fur texture, natural animal features, true-to-life lighting",
      chibicartoon: "cute chibi cartoon illustration, tiny proportions, flat bright colours, wholesome scene",
      chibianime: "cute chibi anime illustration, tiny proportions, big expressive eyes, soft cel shading, wholesome scene",
      chibireal: "photorealistic chibi figure photograph, tiny toy-like proportions, natural materials and lighting, wholesome scene"
    };
    return A[presetId] || "";
  }

  /* ---------------- prefs ---------------- */
  var prefs = { enabled: true, autoRetry: true, pose: true, clipDeep: false, strictness: "balanced" };
  try {
    var rawPrefs = localStorage.getItem(PREF_KEY);
    if (rawPrefs) { var p = JSON.parse(rawPrefs); if (p && typeof p === "object") prefs = Object.assign(prefs, p); }
  } catch (e) {}
  function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) {} }
  function getPrefs() { return Object.assign({}, prefs); }
  function setPrefs(patch) {
    if (patch && typeof patch === "object") prefs = Object.assign(prefs, patch);
    savePrefs();
    return getPrefs();
  }

  /* ---------------- fast stats ---------------- */
  function drawInto(source, W, H) {
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    var sw = source.naturalWidth || source.width || 0, sh = source.naturalHeight || source.height || 0;
    if (!sw || !sh) return c;
    var s = Math.min(sw, sh);
    ctx.drawImage(source, (sw - s) / 2, (sh - s) / 2, s, s, 0, 0, W, H);
    return c;
  }
  function statsForSource(source) {
    var W = 64, H = 96;
    // PASS9 calibration fix: Chrome resamples <img> vs <canvas> sources
    // differently, which skewed edge/laplacian stats between reference
    // images (<img>) and results (plugin <canvas>) — a preset could fail
    // to match ITSELF. Canonicalize: every source first goes through a
    // native-size canvas copy, then the same crop/scale path.
    try {
      var sw0 = source.naturalWidth || source.width || 0, sh0 = source.naturalHeight || source.height || 0;
      if (sw0 && sh0) {
        var nc = document.createElement("canvas"); nc.width = sw0; nc.height = sh0;
        nc.getContext("2d").drawImage(source, 0, 0);
        source = nc;
      }
    } catch (e) {}
    var c = drawInto(source, W, H);
    var ctx = c.getContext("2d", { willReadFrequently: true });
    var d = ctx.getImageData(0, 0, W, H).data;
    var n = W * H;
    var gray = new Float32Array(n);
    var hueHist = new Array(12).fill(0), gradX = new Array(8).fill(0);
    var satSum = 0, lumSum = 0, lumSq = 0, skin = 0;
    for (var i = 0; i < n; i++) {
      var r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      gray[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      var l = (mx + mn) / 510, df = mx - mn;
      var s = 0;
      if (df) s = l > 0.5 ? df / (2 * mx - mn) : df / (mx + mn);
      satSum += s; lumSum += l; lumSq += l * l;
      if (df && s > 0.18 && l > 0.12 && l < 0.92) {
        var h;
        if (mx === r) h = ((g - b) / df + (g < b ? 6 : 0));
        else if (mx === g) h = (b - r) / df + 2;
        else h = (r - g) / df + 4;
        hueHist[Math.floor(((h * 60) % 360 + 360) % 360 / 30) % 12] += s;
      }
      var Y = 0.299 * r + 0.587 * g + 0.114 * b;
      var Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      var Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      if (Y > 80 && Y < 235 && Cb > 85 && Cb < 135 && Cr > 135 && Cr < 180 && Cr > Cb) skin++;
    }
    var edgeSum = 0, edgeSq = 0, lapMean = 0, lapSq = 0, lc = 0;
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var idx = y * W + x;
      if (x < W - 1 && y < H - 1) {
        var gx = gray[idx + 1] - gray[idx], gy = gray[idx + W] - gray[idx];
        var e = Math.sqrt(gx * gx + gy * gy);
        edgeSum += e; edgeSq += e * e;
        var ang = Math.atan2(gy, gx);
        gradX[((Math.round(ang / (Math.PI / 8)) + 8) % 8)] += e;
      }
      if (x > 0 && x < W - 1 && y > 0 && y < H - 1) {
        var lap = 4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[idx - W] - gray[idx + W];
        lapMean += lap; lapSq += lap * lap; lc++;
      }
    }
    var hueTot = hueHist.reduce(function (a, b) { return a + b; }, 0) || 1;
    hueHist = hueHist.map(function (v) { return v / hueTot; });
    var gTot = gradX.reduce(function (a, b) { return a + b; }, 0) || 1;
    gradX = gradX.map(function (v) { return v / gTot; });
    lapMean /= (lc || 1);
    var lapVar = lapSq / (lc || 1) - lapMean * lapMean;
    var lumMean = lumSum / n;
    return {
      sat: satSum / n, lum: lumMean,
      lumStd: Math.sqrt(Math.max(0, lumSq / n - lumMean * lumMean)),
      skin: skin / n,
      edgeMean: (edgeSum / n) / 255,
      edgeStd: Math.sqrt(Math.max(0, edgeSq / n - Math.pow(edgeSum / n, 2))) / 255,
      lapVar: Math.min(1, Math.sqrt(Math.max(0, lapVar)) / 60),
      hueHist: hueHist, gradX: gradX
    };
  }
  var SCALARS = [["sat", 1.2], ["lum", 0.8], ["lumStd", 0.8], ["skin", 1.4], ["edgeMean", 1.2], ["edgeStd", 0.7], ["lapVar", 0.7]];
  function statDist(a, b) {
    var d = 0;
    for (var i = 0; i < SCALARS.length; i++) {
      var df = a[SCALARS[i][0]] - b[SCALARS[i][0]];
      d += SCALARS[i][1] * df * df;
    }
    var hi = 0; for (var j = 0; j < 12; j++) hi += Math.min(a.hueHist[j], b.hueHist[j]);
    var hd = 1 - hi; d += 1.5 * hd * hd;
    var gi = 0; for (var k = 0; k < 8; k++) gi += Math.abs(a.gradX[k] - b.gradX[k]);
    d += 0.8 * gi * gi;
    return Math.sqrt(d);
  }
  function centroidOf(list) {
    list = (list || []).filter(function (s) { return s && isFinite(s.sat); });
    if (!list.length) return null;
    var out = { hueHist: new Array(12).fill(0), gradX: new Array(8).fill(0) };
    SCALARS.forEach(function (sc) {
      var sum = 0; list.forEach(function (s) { sum += s[sc[0]]; });
      out[sc[0]] = sum / list.length;
    });
    list.forEach(function (s) {
      for (var i = 0; i < 12; i++) out.hueHist[i] += s.hueHist[i] / list.length;
      for (var j = 0; j < 8; j++) out.gradX[j] += s.gradX[j] / list.length;
    });
    return out;
  }

  /* ---------------- reference DB (imported images) ---------------- */
  var refDbPromise = null;
  function refDb() {
    if (refDbPromise) return refDbPromise;
    refDbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error("no indexedDB"));
      var rq = indexedDB.open(REF_DB, 1);
      rq.onupgradeneeded = function () {
        var st = rq.result.createObjectStore("img", { keyPath: "id" });
        st.createIndex("preset", "preset", { unique: false });
      };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { reject(rq.error); };
    }).catch(function (e) { refDbPromise = null; throw e; });
    return refDbPromise;
  }
  function idbAll(store) {
    return refDb().then(function (db) {
      return new Promise(function (resolve) {
        try {
          var rq = db.transaction(store, "readonly").objectStore(store).getAll();
          rq.onsuccess = function () { resolve(rq.result || []); };
          rq.onerror = function () { resolve([]); };
        } catch (e) { resolve([]); }
      });
    }).catch(function () { return []; });
  }
  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        try {
          var max = 512;
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
          var sc = Math.min(1, max / Math.max(w, h));
          var c = document.createElement("canvas");
          c.width = Math.max(8, Math.round(w * sc)); c.height = Math.max(8, Math.round(h * sc));
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url);
          resolve(c.toDataURL("image/jpeg", 0.85));
        } catch (e) { reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("image load failed")); };
      img.src = url;
    });
  }
  async function importRefFiles(presetId, files) {
    var added = 0;
    var db = await refDb();
    for (var i = 0; i < files.length; i++) {
      try {
        var du = await fileToDataUrl(files[i]);
        await new Promise(function (resolve) {
          try {
            var tx = db.transaction("img", "readwrite");
            tx.objectStore("img").put({ id: "r_" + Date.now() + "_" + i + "_" + Math.floor(Math.random() * 1e6), preset: presetId, dataUrl: du, name: String(files[i].name || "image").slice(0, 60), ts: Date.now() });
            tx.oncomplete = function () { resolve(true); };
            tx.onerror = function () { resolve(false); };
          } catch (e) { resolve(false); }
        }).then(function (ok) { if (ok) added++; });
      } catch (e) {}
    }
    if (added) invalidateRefs();
    return added;
  }
  async function deleteRef(id) {
    try {
      var db = await refDb();
      await new Promise(function (resolve) {
        try {
          var tx = db.transaction("img", "readwrite");
          tx.objectStore("img").delete(id);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
      invalidateRefs();
    } catch (e) {}
  }

  /* ---------------- shipped + imported reference centroids ---------------- */
  var refsCache = null, refsPromise = null;
  function invalidateRefs() { refsCache = null; refsPromise = null; refEmbedCache = {}; }
  async function loadImageEl(src) {
    var img = new Image();
    await new Promise(function (res, rej) { img.onload = res; img.onerror = rej; img.src = src; });
    return img;
  }
  async function loadRefs() {
    if (refsCache) return refsCache;
    if (refsPromise) return refsPromise;
    refsPromise = (async function () {
      var byPreset = {};
      var imported = await idbAll("img");
      imported.forEach(function (r) {
        if (!r || !r.dataUrl || !r.preset) return;
        (byPreset[r.preset] = byPreset[r.preset] || []).push({ src: r.dataUrl, imported: r });
      });
      var shipped = {};
      for (var i = 0; i < PRESETS.length; i++) {
        var pid = PRESETS[i].id;
        shipped[pid] = [];
        for (var rIdx = 1; rIdx <= 3; rIdx++) {
          try {
            var el = await loadImageEl("src/refs/styles/" + pid + "/ref" + rIdx + ".jpg");
            var st = statsForSource(el);
            shipped[pid].push(st);
            if (rIdx === 1) (byPreset[pid] = byPreset[pid] || []).unshift({ src: "src/refs/styles/" + pid + "/ref1.jpg", shippedEl: el });
          } catch (e) { break; }
        }
      }
      // Imported refs: decode each dataUrl once, grouped by preset.
      var impByPreset = {};
      for (var j = 0; j < imported.length; j++) {
        var r2 = imported[j];
        if (!r2 || !r2.dataUrl || !r2.preset) continue;
        try {
          var el2 = await loadImageEl(r2.dataUrl);
          (impByPreset[r2.preset] = impByPreset[r2.preset] || []).push(statsForSource(el2));
        } catch (e) {}
      }
      // Single centroid pass: shipped stats + imported stats.
      var centroids = {}, counts = {};
      PRESETS.forEach(function (p) {
        var list = (shipped[p.id] || []).concat(impByPreset[p.id] || []);
        centroids[p.id] = centroidOf(list);
        counts[p.id] = list.length;
      });
      refsCache = { centroids: centroids, counts: counts, shippedSrcByPreset: byPreset };
      return refsCache;
    })().catch(function () { refsCache = { centroids: {}, counts: {}, shippedSrcByPreset: {} }; return refsCache; });
    return refsPromise;
  }
  /* ---------------- pose (lazy, fail-open) ---------------- */
  var poseLandmarker = null, poseLoading = null;
  function ensurePose(waitMs) {
    if (poseLandmarker) return Promise.resolve(poseLandmarker);
    if (!poseLoading) {
      poseLoading = (async function () {
        var tl = await import("https://esm.sh/@mediapipe/tasks-vision@0.10.14");
        var fs = await tl.FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
        var opts = {
          baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task", delegate: "GPU" },
          runningMode: "IMAGE", numPoses: 2,
          minPoseDetectionConfidence: 0.3, minPosePresenceConfidence: 0.3, minTrackingConfidence: 0.3
        };
        try { poseLandmarker = await tl.PoseLandmarker.createFromOptions(fs, opts); }
        catch (e) {
          opts.baseOptions.delegate = "CPU";
          poseLandmarker = await tl.PoseLandmarker.createFromOptions(fs, opts);
        }
        return poseLandmarker;
      })().catch(function () { poseLoading = null; return null; });
    }
    if (!waitMs) return Promise.resolve(null); // first call: kick off loading, don't block this image
    return Promise.race([
      poseLoading,
      new Promise(function (r) { setTimeout(function () { r(null); }, waitMs); })
    ]);
  }
  function withTimeout(promise, ms) {
    return Promise.race([
      Promise.resolve(promise),
      new Promise(function (r) { setTimeout(function () { r(null); }, ms); })
    ]);
  }
  var LM = { nose: 0, lEye: 2, rEye: 5, lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28 };
  function poseChecks(result, shotClass) {
    var flags = [], hardFlags = [];
    var poses = (result && result.landmarks) || [];
    if (!poses.length) return { found: false, poses: 0, flags: flags, hardFlags: hardFlags, score: null, shotClass: shotClass };
    var lm = poses[0];
    function vis(i) { var v = lm[i] && lm[i].visibility; return (v == null ? 0 : v); }
    var torso = vis(LM.lShoulder) > 0.4 || vis(LM.rShoulder) > 0.4 || vis(LM.lHip) > 0.4 || vis(LM.rHip) > 0.4;
    var head = vis(LM.nose) > 0.35 || vis(LM.lEye) > 0.35 || vis(LM.rEye) > 0.35;
    var armL = Math.min(vis(LM.lShoulder), vis(LM.lElbow), vis(LM.lWrist));
    var armR = Math.min(vis(LM.rShoulder), vis(LM.rElbow), vis(LM.rWrist));
    var armSide = Math.max(armL, armR);
    var legL = Math.min(vis(LM.lHip), vis(LM.lKnee), vis(LM.lAnkle));
    var legR = Math.min(vis(LM.rHip), vis(LM.rKnee), vis(LM.rAnkle));
    var legSide = Math.max(legL, legR);
    if (shotClass !== "closeup" && shotClass !== "skip" && torso && !head) { flags.push("head not detected"); hardFlags.push("head"); }
    if (shotClass === "full" && torso && legSide < 0.25) { flags.push("legs not detected in full shot"); hardFlags.push("legs"); }
    if ((shotClass === "full" || shotClass === "half") && torso && armSide < 0.15) { flags.push("arms not detected"); hardFlags.push("arms"); }
    if (poses.length >= 2) flags.push("second person detected");
    var score = Math.max(0, 1 - hardFlags.length * 0.35 - Math.max(0, flags.length - hardFlags.length) * 0.1);
    return { found: true, poses: poses.length, flags: flags, hardFlags: hardFlags, score: Math.round(score * 100) / 100, shotClass: shotClass };
  }
  function shotClassFor(args) {
    var cap = String((args && args.caption) || "");
    if (args && args.lowerWaist) return "skip";
    if (args && args.closeUpActive) return "closeup";
    if (/\b(portrait|selfie|bust|headshot|head-and-shoulders|close-up|closeup|close up)\b/i.test(cap)) return "half";
    return "full";
  }
  var PERSON_RE = /\b(she|her|he|him|they|them|woman|women|man|men|girl|boy|lady|guy|person|people|figure|body|lying|kneeling|bent|sitting|standing|straddling|legs?|arms?|hands?|naked|nude|topless|shirtless)\b/i;
  async function runPose(sourceCanvas, args) {
    var shotClass = shotClassFor(args);
    if (shotClass === "skip") return { found: false, poses: 0, flags: [], hardFlags: [], score: null, shotClass: shotClass, skipped: true };
    var cap = String((args && args.caption) || "");
    if (!PERSON_RE.test(cap) && shotClass !== "closeup") return { found: false, poses: 0, flags: [], hardFlags: [], score: null, shotClass: shotClass, skipped: true };
    var landmarker = poseLandmarker ? poseLandmarker : await ensurePose(1500);
    if (!landmarker) { ensurePose(0); return { found: false, poses: 0, flags: [], hardFlags: [], score: null, shotClass: shotClass, loading: true }; }
    try {
      var c = drawPoseCanvas(sourceCanvas);
      var t0 = performance.now();
      var res = landmarker.detect(c);
      var ms = Math.round(performance.now() - t0);
      var chk = poseChecks(res, shotClass);
      chk.ms = ms;
      return chk;
    } catch (e) {
      return { found: false, poses: 0, flags: [], hardFlags: [], score: null, shotClass: shotClass, error: String(e && e.message || e).slice(0, 80) };
    }
  }
  function drawPoseCanvas(source) {
    var sw = source.naturalWidth || source.width || 256, sh = source.naturalHeight || source.height || 384;
    var W = 256, H = Math.max(64, Math.round(256 * sh / Math.max(1, sw)));
    if (H > 512) H = 512;
    var c = document.createElement("canvas"); c.width = W; c.height = H;
    c.getContext("2d").drawImage(source, 0, 0, W, H);
    return c;
  }

  /* ---------------- optional deep CLIP (off by default) ---------------- */
  var clipPipe = null, clipLoading = null, refEmbedCache = {};
  function ensureClip(waitMs) {
    if (clipPipe) return Promise.resolve(clipPipe);
    if (!clipLoading) {
      clipLoading = (async function () {
        var lib = await import("https://esm.sh/@huggingface/transformers@3.5.2");
        clipPipe = await lib.pipeline("image-feature-extraction", "Xenova/mobileclip_s0", { dtype: "q8" });
        clipPipe.__lib = lib;
        return clipPipe;
      })().catch(function () { clipLoading = null; return null; });
    }
    if (!waitMs) return Promise.resolve(null);
    return withTimeout(clipLoading, waitMs);
  }
  async function embedSource(source) {
    var pipe = clipPipe || await ensureClip(2500);
    if (!pipe) return null;
    try {
      var c = drawInto(source, 256, 256);
      var input = pipe.__lib && pipe.__lib.RawImage ? pipe.__lib.RawImage.fromCanvas(c) : c;
      var r = await withTimeout(pipe(input), 8000);
      if (!r) return null;
      var arr = null;
      try { arr = Array.from(r.data); } catch (e) {}
      return arr && arr.length ? arr : null;
    } catch (e) { return null; }
  }
  function cosine(a, b) {
    if (!a || !b) return null;
    var d = 0, na = 0, nb = 0, n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return (na && nb) ? d / (Math.sqrt(na) * Math.sqrt(nb)) : null;
  }
  async function embedPresetRef(presetId) {
    if (refEmbedCache[presetId]) return refEmbedCache[presetId];
    var p = (async function () {
      try {
        var el = await loadImageEl("src/refs/styles/" + presetId + "/ref1.jpg");
        return await embedSource(el);
      } catch (e) { return null; }
    })();
    refEmbedCache[presetId] = p;
    return p;
  }

  /* ---------------- main verify ---------------- */
  var lastVerify = null;
  async function verify(args) {
    args = args || {};
    var tAll = performance.now();
    var rec = { verdict: "pass", score: 1, reasons: [], ms: {}, at: Date.now() };
    try {
      if (!prefs.enabled) { rec.verdict = "skipped"; rec.score = null; return rec; }
      var source = args.canvas || args.image || null;
      if (!source) { rec.verdict = "skipped"; rec.score = null; rec.reasons.push("no source"); return rec; }
      // 1) stats vs preset reference folders
      var t0 = performance.now();
      var stats = statsForSource(source);
      rec.ms.stats = Math.round(performance.now() - t0);
      var refs = await loadRefs();
      rec.ms.refs = Math.round(performance.now() - t0) - rec.ms.stats;
      var presetId = presetIdForTag(args.styleId) || args.presetId || null;
      rec.presetId = presetId;
      var ranked = [];
      PRESETS.forEach(function (p) {
        var cen = refs.centroids[p.id];
        if (!cen) return;
        ranked.push({ id: p.id, d: statDist(stats, cen) });
      });
      ranked.sort(function (a, b) { return a.d - b.d; });
      rec.ranked = ranked.slice(0, 4).map(function (r) { return { id: r.id, d: Math.round(r.d * 1000) / 1000 }; });
      var styleHard = false, styleWarn = false;
      if (presetId && ranked.length) {
        var reqIdx = -1, dReq = null;
        for (var i = 0; i < ranked.length; i++) if (ranked[i].id === presetId) { reqIdx = i; dReq = ranked[i].d; break; }
        var dBest = ranked[0].d, bestId = ranked[0].id;
        rec.style = { bestId: bestId, rank: reqIdx + 1, dReq: dReq == null ? null : Math.round(dReq * 1000) / 1000, dBest: Math.round(dBest * 1000) / 1000 };
        if (dReq != null) {
          rec.styleScore = Math.max(0, Math.min(1, dBest / Math.max(0.0001, dReq)));
          var mult = prefs.strictness === "strict" ? 1.6 : prefs.strictness === "lenient" ? 3.0 : 2.2;
          if (reqIdx >= 4 && dReq > dBest * mult) { styleHard = true; rec.reasons.push("style mismatch: looks like " + bestId + ", expected " + presetId); }
          else if (reqIdx >= 2 || dReq > dBest * 1.4) { styleWarn = true; rec.reasons.push("style differs from " + presetId + " references (closest: " + bestId + ")"); }
        }
      }
      // 2) pose body check
      var pose = null;
      if (prefs.pose) {
        var t1 = performance.now();
        pose = await runPose(source, args);
        rec.ms.pose = Math.round(performance.now() - t1);
        rec.pose = pose;
        if (pose && pose.hardFlags && pose.hardFlags.length >= 2) rec.reasons.push("body check: " + pose.flags.join("; "));
        else if (pose && pose.flags && pose.flags.length) rec.reasons.push("body check note: " + pose.flags.join("; "));
      }
      // 3) optional deep CLIP
      var clip = null;
      if (prefs.clipDeep && presetId) {
        var t2 = performance.now();
        ensureClip(0);
        if (clipPipe) {
          var vec = await embedSource(source);
          var reqVec = vec ? await embedPresetRef(presetId) : null;
          var bestVec = vec && rec.style ? await embedPresetRef(rec.style.bestId) : null;
          var cosReq = cosine(vec, reqVec), cosBest = cosine(vec, bestVec);
          clip = { cosReq: cosReq == null ? null : Math.round(cosReq * 1000) / 1000, cosBest: cosBest == null ? null : Math.round(cosBest * 1000) / 1000 };
          rec.clip = clip;
          if (cosReq != null && cosBest != null && cosReq < cosBest - 0.12) { styleHard = true; rec.reasons.push("deep style check disagrees with " + presetId); }
        }
        rec.ms.clip = Math.round(performance.now() - t2);
      }
      // verdict
      var poseHard = !!(pose && pose.hardFlags && pose.hardFlags.length >= 2);
      var poseWarn = !!(pose && pose.flags && pose.flags.length);
      if (styleHard || poseHard || (styleWarn && pose && pose.hardFlags && pose.hardFlags.length > 0 && prefs.strictness !== "lenient")) rec.verdict = "fail";
      else if (styleWarn || poseWarn) rec.verdict = "warn";
      else rec.verdict = "pass";
      var ss = (rec.styleScore == null ? 1 : rec.styleScore);
      var ps = (pose && pose.score != null) ? pose.score : ss;
      rec.score = Math.round((ss * 0.75 + ps * 0.25) * 1000) / 1000;
    } catch (e) {
      rec.verdict = "pass"; rec.score = null;
      rec.reasons.push("verify error (fail-open): " + String(e && e.message || e).slice(0, 80));
    }
    rec.ms.total = Math.round(performance.now() - tAll);
    lastVerify = rec;
    return rec;
  }
  function correctiveClause(record) {
    var parts = [];
    if (!record) return "";
    if (record.style && record.presetId && record.reasons.join(" ").indexOf("style") >= 0) {
      var a = anchorFor(record.presetId);
      if (a) parts.push(", " + a + ", exactly this style and no other");
    }
    if (record.pose && record.pose.hardFlags && record.pose.hardFlags.length) {
      parts.push(", anatomically correct body with a clearly present head, two arms with hands, and two legs with feet, each person a separate whole body");
    }
    return parts.join("");
  }

  /* ---------------- reference manager UI ---------------- */
  var mgrEl = null, mgrStyleEl = null;
  function injectMgrStyle() {
    if (document.getElementById("waVerifyStyles")) return;
    mgrStyleEl = document.createElement("style");
    mgrStyleEl.id = "waVerifyStyles";
    mgrStyleEl.textContent =
      "#waVerifyMgr{position:fixed;inset:0;z-index:12000;display:flex;align-items:center;justify-content:center;background:#000a}" +
      "#waVerifyMgr .wm-card{background:var(--wa-panel,#111b21);color:var(--wa-text,#e9edef);border:1px solid var(--wa-border,#26343b);border-radius:14px;max-width:560px;width:calc(100vw - 24px);max-height:88vh;overflow:auto;padding:16px;font:inherit}" +
      "#waVerifyMgr button{background:var(--wa-input,#202c33);color:var(--wa-text,#e9edef);border:1px solid var(--wa-border,#26343b);border-radius:999px;padding:7px 13px;cursor:pointer;font:inherit}" +
      "#waVerifyMgr button.primary{background:var(--wa-accent,#2aabee);border-color:var(--wa-accent,#2aabee);color:#fff}" +
      "#waVerifyMgr select,#waVerifyMgr input[type=file]{background:var(--wa-input,#202c33);color:var(--wa-text,#e9edef);border:1px solid var(--wa-border,#26343b);border-radius:8px;padding:8px;font:inherit;max-width:100%}" +
      "#waVerifyMgr .wm-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}" +
      "#waVerifyMgr .wm-small{font-size:12.5px;color:var(--wa-sub,#8696a0)}" +
      "#waVerifyMgr .wm-ref{display:flex;justify-content:space-between;gap:8px;align-items:center;border-top:1px solid var(--wa-border,#26343b);padding:6px 0;font-size:13px}";
    document.head.appendChild(mgrStyleEl);
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  async function openRefManager() {
    injectMgrStyle();
    if (mgrEl) { mgrEl.remove(); mgrEl = null; }
    mgrEl = document.createElement("div");
    mgrEl.id = "waVerifyMgr";
    var imported = await idbAll("img");
    var refs = refsCache;
    var countsLine = PRESETS.map(function (p) {
      var imp = imported.filter(function (r) { return r.preset === p.id; }).length;
      var ship = refs && refs.counts ? (refs.counts[p.id] || 0) - imp : 0;
      return p.id + ": " + Math.max(0, ship) + " shipped" + (imp ? " + " + imp + " imported" : "");
    }).join(" · ");
    mgrEl.innerHTML = '<div class="wm-card">' +
      '<div class="wm-row" style="justify-content:space-between"><b style="font-size:17px">Image reference check</b><button type="button" data-wm="close">✕ Close</button></div>' +
      '<p class="wm-small">Finished images are compared (on this device only) against reference folders per preset style before they are revealed. Body structure is checked with an on-device pose model. No image is uploaded; model files download once when first needed.</p>' +
      '<label class="wm-row"><input type="checkbox" id="wmEnabled" ' + (prefs.enabled ? "checked" : "") + '> reference check on</label>' +
      '<label class="wm-row"><input type="checkbox" id="wmRetry" ' + (prefs.autoRetry ? "checked" : "") + '> regenerate once on hard mismatch (keeps the better frame)</label>' +
      '<label class="wm-row"><input type="checkbox" id="wmPose" ' + (prefs.pose ? "checked" : "") + '> body-part (pose) check</label>' +
      '<label class="wm-row"><input type="checkbox" id="wmClip" ' + (prefs.clipDeep ? "checked" : "") + '> deep CLIP style check (slower, ~2s/image)</label>' +
      '<label class="wm-row">Strictness <select id="wmStrict">' +
      ["lenient", "balanced", "strict"].map(function (s) { return '<option value="' + s + '"' + (prefs.strictness === s ? " selected" : "") + ">" + s + "</option>"; }).join("") + "</select></label>" +
      '<div class="wm-row"><b>Import reference images for a preset</b></div>' +
      '<div class="wm-row"><select id="wmPreset">' + PRESETS.map(function (p) { return '<option value="' + p.id + '">' + esc(p.label) + " (" + p.id + ")</option>"; }).join("") + "</select>" +
      '<input type="file" id="wmFiles" accept="image/*" multiple></div>' +
      '<p class="wm-small" id="wmStatus">Imported references are stored only in this browser. Shipped references live in src/refs/styles/&lt;preset&gt;/ in the generator files.</p>' +
      '<p class="wm-small">' + esc(countsLine) + "<br>" +
      "Pose model: " + (poseLandmarker ? "loaded" : (poseLoading ? "loading…" : "not loaded yet")) +
      " · CLIP model: " + (clipPipe ? "loaded" : (clipLoading ? "loading…" : "not loaded")) + "</p>" +
      '<div id="wmList">' + imported.slice().sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); }).map(function (r) {
        return '<div class="wm-ref"><span>' + esc(r.preset) + " — " + esc(r.name || "image") + '</span><button type="button" data-wm-del="' + esc(r.id) + '">Delete</button></div>';
      }).join("") + "</div>" +
      '<div class="wm-row"><button type="button" class="primary" data-wm="done">Done</button></div>' +
      "</div>";
    document.body.appendChild(mgrEl);
    function syncPrefs() {
      setPrefs({
        enabled: !!mgrEl.querySelector("#wmEnabled").checked,
        autoRetry: !!mgrEl.querySelector("#wmRetry").checked,
        pose: !!mgrEl.querySelector("#wmPose").checked,
        clipDeep: !!mgrEl.querySelector("#wmClip").checked,
        strictness: mgrEl.querySelector("#wmStrict").value
      });
    }
    mgrEl.addEventListener("change", function (e) {
      if (e.target.id === "wmFiles") {
        var presetId = mgrEl.querySelector("#wmPreset").value;
        var files = Array.prototype.slice.call(e.target.files || []);
        if (!files.length) return;
        importRefFiles(presetId, files).then(function (n) {
          var st = mgrEl && mgrEl.querySelector("#wmStatus");
          if (st) st.textContent = "Imported " + n + " reference image(s) for " + presetId + ".";
          openRefManager();
        });
      } else syncPrefs();
    });
    mgrEl.addEventListener("click", function (e) {
      var del = e.target.getAttribute && e.target.getAttribute("data-wm-del");
      if (del) { deleteRef(del).then(function () { openRefManager(); }); return; }
      var act = e.target.getAttribute && e.target.getAttribute("data-wm");
      if (act === "close" || act === "done") { if (mgrEl) mgrEl.remove(); mgrEl = null; }
      if (e.target === mgrEl) { mgrEl.remove(); mgrEl = null; }
    });
  }

  window.waImageVerify = {
    version: VERSION,
    prefs: getPrefs,
    setPrefs: setPrefs,
    verify: verify,
    correctiveClause: correctiveClause,
    presetIdForTag: presetIdForTag,
    statsForSource: statsForSource,
    statDist: statDist,
    loadRefs: loadRefs,
    importRefs: importRefFiles,
    deleteRef: deleteRef,
    listImported: function () { return idbAll("img"); },
    openRefManager: openRefManager,
    summary: function () {
      return {
        version: VERSION, prefs: getPrefs(),
        poseLoaded: !!poseLandmarker, clipLoaded: !!clipPipe,
        refsLoaded: !!refsCache,
        refCounts: refsCache ? refsCache.counts : null,
        lastVerify: lastVerify
      };
    },
    _test: { PRESETS: PRESETS, centroidOf: centroidOf, poseChecks: poseChecks, shotClassFor: shotClassFor }
  };

  // Warm the (small) shipped-reference stats in the background; models stay lazy.
  try { loadRefs(); } catch (e) {}
})();
