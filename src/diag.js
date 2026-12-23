/* src/diag.js — diagnostics & context/memory housekeeping:
 *   • 💠 a per-chat *working context budget* (thread.customData.workingBudget). Defining
 *     window.getExtendedContextBudgetForThread() here makes the app's own prompt assembly honour it
 *     (index.html reads it in place of window.idealMaxContextTokens when it exists);
 *   • a slim vertical gauge beside the composer showing how full the budget is (click it for a
 *     breakdown: instructions, transcript, memories, lore — plus the budget control);
 *   • 🧠 a memory audit for the current chat: exact duplicates, near-duplicates found by cosine
 *     similarity over the stored embeddings, provenance (auto / manual-lore / legacy), with
 *     one-click cleanup, a search box, and "write memories for the last N messages" for messages
 *     that don't have any yet;
 *   • 🩺 a read-only health check of the whole database (table counts, orphaned rows, duplicate
 *     character names, biggest chats, storage usage).
 * Public API: window.diag. Slash commands: /diag and /mem audit (wired up in index.html).
 */
(function () {
  if (window.__diagInstalled) return;
  window.__diagInstalled = true;

  var MIN_BUDGET = 400;

  /* ------------------------------------------------------------------ small helpers */

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }
  function fmtK(n) {
    n = Number(n) || 0;
    return n >= 1000000 ? (Math.round(n / 100000) / 10) + "M" : n >= 1000 ? (Math.round(n / 100) / 10) + "k" : String(n);
  }
  function snack(msg) {
    try { if (window.cuSnack) { window.cuSnack(msg); return; } } catch (e) {}
    console.log("[diag]", msg);
  }
  // interface localization is optional — English fallback when src/i18n.js isn't present.
  function tr(key, fallback) { return (window.i18n && window.i18n.t) ? window.i18n.t(key) : fallback; }
  function byId(id) { return document.getElementById(id); }
  function defaultBudget() {
    var n = window.idealMaxContextTokens;
    return (typeof n === "number" && isFinite(n) && n > 0) ? n : 6000;
  }
  var metaCache = null, metaAt = 0;
  function pluginMeta() {
    if (metaCache && Date.now() - metaAt < 60000) return metaCache;
    try {
      metaCache = (window.root && window.root.aiTextPlugin) ? window.root.aiTextPlugin({ getMetaObject: true }) : null;
      metaAt = Date.now();
    } catch (e) { metaCache = null; }
    return metaCache;
  }
  function countTokens(text) {
    text = String(text == null ? "" : text);
    var meta = pluginMeta();
    try { if (meta && meta.countTokens) return meta.countTokens(text); } catch (e) {}
    return Math.ceil(text.length / 3.6);
  }
  function pctColour(pct) { return pct < 60 ? "#3fb950" : pct < 85 ? "#d29922" : "#e5484d"; }
  function twoStepConfirm(btn, label, fn) {
    var armed = false, timer = null;
    var restore = btn.textContent;
    btn.onclick = function () {
      if (!armed) {
        armed = true;
        btn.textContent = label + "? (click again)";
        clearTimeout(timer);
        timer = setTimeout(function () { armed = false; btn.textContent = restore; }, 6000);
        return;
      }
      clearTimeout(timer);
      btn.onclick = null;
      btn.textContent = restore;
      fn();
    };
  }

  /* ------------------------------------------------------------------ A. working context budget */

  function getWorkingBudget(thread) {
    var wb = thread && thread.customData ? Number(thread.customData.workingBudget) : NaN;
    if (isFinite(wb) && wb >= MIN_BUDGET) return Math.round(wb);
    return defaultBudget();
  }
  function hasWorkingBudget(thread) {
    var wb = thread && thread.customData ? Number(thread.customData.workingBudget) : NaN;
    return isFinite(wb) && wb >= MIN_BUDGET;
  }
  async function setWorkingBudget(threadId, value) {
    var thread = await window.db.threads.get(threadId);
    if (!thread) return null;
    var cd = thread.customData || {};
    var n = Number(value);
    if (!isFinite(n) || n <= 0) delete cd.workingBudget;
    else cd.workingBudget = Math.max(MIN_BUDGET, Math.round(n));
    await window.db.threads.update(threadId, { customData: cd });
    usageCache = { tid: null, at: 0, data: null };
    if (window.__ppPlaceCtxChip) { try { window.__ppPlaceCtxChip(); } catch (e) {} }
    return getWorkingBudget(thread);
  }

  // index.html's prompt assembly calls this (falling back to window.idealMaxContextTokens when absent).
  window.getExtendedContextBudgetForThread = function (thread) { return getWorkingBudget(thread); };
  window.setExtendedContextBudgetForThread = function (thread, value) {
    return setWorkingBudget(thread && thread.id != null ? thread.id : thread, value);
  };

  /* ------------------------------------------------------------------ B. context usage */

  var usageCache = { tid: null, at: 0, data: null };

  async function computeUsage(thread) {
    var tid = thread.id;
    var messages = await window.db.messages.where("threadId").equals(tid).toArray();
    messages.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });

    var transcriptTokens = 0, totalMessageTokens = 0, memoryTokens = 0, memoryCount = 0;
    var effectiveCount = 0;
    var perMessage = [];
    messages.forEach(function (m) {
      var text = m.message || m.content || "";
      var t = countTokens((m.name ? m.name + ": " : "") + text);
      totalMessageTokens += t;
      var hasSummary = m.summariesEndingHere && Object.keys(m.summariesEndingHere).length > 0;
      if (!hasSummary) { transcriptTokens += t; effectiveCount++; }
      perMessage.push({ id: m.id, name: m.name || "", tokens: t, inContext: !hasSummary, order: m.order });
      for (var level in (m.memoriesEndingHere || {})) {
        var arr = m.memoriesEndingHere[level] || [];
        for (var i = 0; i < arr.length; i++) {
          if (arr[i] && arr[i].text) { memoryCount++; memoryTokens += countTokens(arr[i].text); }
        }
      }
    });

    var legacyMemories = 0;
    try {
      var rows = await window.db.memories.where("threadId").equals(tid).toArray();
      legacyMemories = rows.length;
      rows.forEach(function (r) { if (r.text) memoryTokens += countTokens(r.text); });
    } catch (e) {}

    var loreCount = 0, loreTokens = 0;
    try {
      var bookId = thread.loreBookId != null ? thread.loreBookId : tid;
      var loreRows = await window.db.lore.where("bookId").equals(bookId).toArray();
      loreCount = loreRows.length;
      loreRows.forEach(function (r) { loreTokens += countTokens(r.text || ""); });
    } catch (e) {}

    var instrParts = [];
    try {
      var character = await window.db.characters.get(thread.characterId);
      if (character) {
        if (character.roleInstruction) instrParts.push(["character instruction", countTokens(character.roleInstruction)]);
        if (character.reminderMessage) instrParts.push(["character reminder", countTokens(character.reminderMessage)]);
      }
      if (thread.generalWritingInstructions) instrParts.push(["writing instructions", countTokens(thread.generalWritingInstructions)]);
      if (thread.userCharacter && thread.userCharacter.roleInstruction) instrParts.push(["your description", countTokens(thread.userCharacter.roleInstruction)]);
      if (thread.userCharacter && thread.userCharacter.reminderMessage) instrParts.push(["your reminder", countTokens(thread.userCharacter.reminderMessage)]);
      if (thread.customData && thread.customData.narrative) instrParts.push(["story narrative", countTokens(thread.customData.narrative)]);
    } catch (e) {}
    var instrTokens = instrParts.reduce(function (a, p) { return a + p[1]; }, 0);

    var budget = getWorkingBudget(thread);
    var totalTokens = transcriptTokens + memoryTokens + loreTokens + instrTokens;

    perMessage.sort(function (a, b) { return b.tokens - a.tokens; });

    return {
      tid: tid,
      budget: budget,
      workingBudget: hasWorkingBudget(thread),
      defaultBudget: defaultBudget(),
      totalTokens: totalTokens,
      pct: budget ? Math.round((totalTokens / budget) * 100) : 0,
      transcriptTokens: transcriptTokens,
      totalMessageTokens: totalMessageTokens,
      memoryTokens: memoryTokens,
      memoryCount: memoryCount,
      legacyMemories: legacyMemories,
      loreTokens: loreTokens,
      loreCount: loreCount,
      instrTokens: instrTokens,
      instrParts: instrParts,
      messageCount: messages.length,
      effectiveCount: effectiveCount,
      summarizedCount: messages.length - effectiveCount,
      top: perMessage.slice(0, 8)
    };
  }

  function activeThread() {
    return window.activeThreadId == null ? null : window.db.threads.get(window.activeThreadId).catch(function () { return null; });
  }

  function refreshUsage(force) {
    var tid = window.activeThreadId;
    if (tid == null) { usageCache = { tid: null, at: 0, data: null }; renderGauge(null); return Promise.resolve(null); }
    if (!force && usageCache.tid === tid && usageCache.data && Date.now() - usageCache.at < 12000) {
      renderGauge(usageCache.data); return Promise.resolve(usageCache.data);
    }
    return activeThread().then(function (thread) {
      if (!thread) return null;
      return computeUsage(thread).then(function (data) {
        if (window.activeThreadId === tid) { usageCache = { tid: tid, at: Date.now(), data: data }; renderGauge(data); }
        return data;
      });
    }).catch(function (e) { console.error("[diag] usage:", e); return null; });
  }

  /* ------------------------------------------------------------------ C. the gauge beside the composer */

  function injectStyle() {
    if (byId("diagStyle")) return;
    var st = document.createElement("style");
    st.id = "diagStyle";
    st.textContent =
      "#diagGauge{width:6px;flex:0 0 6px;align-self:flex-start;margin-right:0.4rem;border-radius:4px;" +
      "background:rgba(128,128,128,0.22);position:relative;overflow:hidden;cursor:pointer;" +
      "box-shadow:inset 0 0 0 1px rgba(128,128,128,0.18);}" +
      "#diagGauge:hover{box-shadow:0 0 0 1px rgba(128,128,128,0.55);}" +
      "#diagGaugeFill{position:absolute;left:0;right:0;bottom:0;height:0%;background:#3fb950;" +
      "transition:height .25s ease,background .25s ease;}" +
      ".diagGrid{display:grid;grid-template-columns:1fr auto;gap:0.2rem 0.6rem;font-size:84%;}" +
      ".diagGrid > div:nth-child(odd){opacity:0.75;}" +
      ".diagGrid > div:nth-child(even){text-align:right;font-variant-numeric:tabular-nums;}" +
      ".diagRow{display:flex;gap:0.4rem;align-items:center;flex-wrap:wrap;margin:0.45rem 0;}" +
      ".diagRow > button{flex:0 0 auto;white-space:nowrap;width:auto;max-width:max-content;}" +
      ".diagRow > input,.diagRow > label{flex:0 0 auto;}" +
      ".diagRow > input[type=search]{flex:1 1 9rem;min-width:6rem;}" +
      ".diagRow > input[type=range]{flex:0 0 8rem;}" +
      ".diagH{font-weight:bold;margin:0.7rem 0 0.25rem;font-size:90%;}" +
      ".diagMem{border-left:3px solid rgba(128,128,128,0.45);padding:0.2rem 0.45rem;margin:0.25rem 0;font-size:82%;}" +
      ".diagMem.bad{border-left-color:#e5484d;background:rgba(229,72,77,0.08);}" +
      ".diagMem.warn{border-left-color:#d29922;background:rgba(210,153,34,0.08);}" +
      ".diagBadge{font-size:72%;opacity:0.8;border:1px solid currentColor;border-radius:999px;padding:0 0.35rem;margin-left:0.25rem;}" +
      ".diagMuted{font-size:76%;opacity:0.65;}";
    document.head.appendChild(st);
  }

  function ensureGauge() {
    var g = byId("diagGauge");
    if (g) return g;
    g = document.createElement("div");
    g.id = "diagGauge";
    g.title = "Context budget for this chat — click for a breakdown";
    var fill = document.createElement("div");
    fill.id = "diagGaugeFill";
    g.appendChild(fill);
    g.addEventListener("click", function () { openBreakdown(); });
    return g;
  }

  function placeUi() {
    injectStyle();
    var g = byId("diagGauge");
    if (g && g.parentElement) g.parentElement.removeChild(g);
    refreshUsage(false);
  }
  window.__diagPlaceUi = placeUi;

  function renderGauge(usage) {
    var g = byId("diagGauge");
    if (!g) return;
    if (!usage) { g.style.display = "none"; return; }
    g.style.display = "";
    // match the message box exactly, so the bar reads as *its* meter rather than a stray element
    var input = byId("messageInput");
    if (input) {
      var h = input.offsetHeight;
      if (h > 0) { g.style.height = h + "px"; g.style.minHeight = h + "px"; }
    }
    var fill = byId("diagGaugeFill");
    if (!fill) return;
    var pct = usage.pct;
    fill.style.height = Math.max(0, Math.min(100, pct)) + "%";
    fill.style.background = pctColour(pct);
    g.title =
      "Context budget — " + pct + "% used (" + fmtK(usage.totalTokens) + " / " + fmtK(usage.budget) + " tokens)\n" +
      usage.effectiveCount + " of " + usage.messageCount + " messages in context · " +
      usage.memoryCount + " memories · " + usage.loreCount + " lore entries\n" +
      (usage.workingBudget ? "using this chat's working budget (default " + fmtK(usage.defaultBudget) + ")" : "using the app default budget") +
      "\n\nClick for a breakdown";
  }

  /* ------------------------------------------------------------------ D. breakdown window */

  async function openBreakdown() {
    var win = window.createFloatingWindow({ header: "🧠 context & budget", initialWidth: Math.min(520, Math.max(300, window.innerWidth - 24)), initialHeight: Math.min(620, Math.max(320, window.innerHeight - 40)), closeButtonAction: "hide" });
    win.bodyEl.style.padding = "0.6rem";
    win.bodyEl.style.textAlign = "left";
    win.bodyEl.innerHTML = '<div class="diagMuted">Measuring…</div>';
    win.show();
    var thread = await activeThread();
    if (!thread) { win.bodyEl.innerHTML = '<div class="diagMuted">Open a chat first.</div>'; return; }
    var u = await refreshUsage(true);
    if (!u) { win.bodyEl.innerHTML = '<div class="diagMuted">Could not measure this chat.</div>'; return; }
    renderBreakdown(win, thread, u);
  }

  function renderBreakdown(win, thread, u) {
    var rows = [
      ["instructions & character", fmtK(u.instrTokens) + " tok"],
      ["messages in context", fmtK(u.transcriptTokens) + " tok  (" + u.effectiveCount + ")"],
      ["memories", fmtK(u.memoryTokens) + " tok  (" + u.memoryCount + ")"],
      ["lore", fmtK(u.loreTokens) + " tok  (" + u.loreCount + ")"]
    ];
    var parts = u.instrParts.map(function (p) { return '<div style="opacity:0.7;">· ' + esc(p[0]) + " — " + fmtK(p[1]) + "</div>"; }).join("");
    win.bodyEl.innerHTML =
      '<div style="font-size:88%;">' +
        "<b>" + u.pct + "%</b> of this chat's budget (" + fmtK(u.totalTokens) + " / " + fmtK(u.budget) + " tokens)" +
        '<div style="position:relative;height:8px;border-radius:4px;background:rgba(128,128,128,0.25);margin:0.35rem 0 0.6rem;overflow:hidden;">' +
          '<div style="position:absolute;left:0;top:0;bottom:0;width:' + Math.max(0, Math.min(100, u.pct)) + "%;background:" + pctColour(u.pct) + ';"></div>' +
        "</div>" +
      "</div>" +
      '<div class="diagGrid">' + rows.map(function (r) { return "<div>" + r[0] + "</div><div>" + r[1] + "</div>"; }).join("") + "</div>" +
      (parts ? '<div class="diagH">instruction breakdown <span class="diagMuted">(estimated)</span></div>' + parts : "") +
      '<div class="diagMuted" style="margin-top:0.35rem;">' + u.summarizedCount + " of " + u.messageCount + " messages are summarized away (not counted above). Total transcript for the whole chat is " + fmtK(u.totalMessageTokens) + " tokens.</div>" +
      '<div class="diagH">working budget for this chat</div>' +
      '<div class="diagRow">' +
        '<input id="diagBudgetInput" type="number" min="' + MIN_BUDGET + '" step="250" style="width:7rem;" placeholder="' + defaultBudget() + ' (default)" value="' + (u.workingBudget ? u.budget : "") + '">' +
        '<button id="diagBudgetApply" style="max-width:max-content;">apply</button>' +
        '<button id="diagBudgetReset" style="max-width:max-content;">use default</button>' +
      "</div>" +
      '<div class="diagMuted">A smaller budget = the AI sees fewer recent messages before summarising (cheaper/faster). A larger one = more context, slower replies. The app default is ' + fmtK(u.defaultBudget) + ' tokens.</div>' +
      '<div class="diagH">heaviest messages in context</div>' +
      '<div class="diagGrid">' + u.top.map(function (m) {
        return "<div>" + esc(m.name || ("message " + m.id)) + (m.inContext ? "" : ' <span class="diagBadge">summarized</span>') + "</div><div>" + fmtK(m.tokens) + " tok</div>";
      }).join("") + "</div>" +
      '<div class="diagRow" style="margin-top:0.7rem;">' +
        '<button id="diagOpenAudit" style="max-width:max-content;">🧠 memory audit</button>' +
        '<button id="diagOpenReport" style="max-width:max-content;">🩺 database health</button>' +
      "</div>";

    var apply = byId("diagBudgetApply"), reset = byId("diagBudgetReset");
    if (apply) apply.addEventListener("click", async function () {
      var v = Number(byId("diagBudgetInput").value);
      if (!isFinite(v) || v <= 0) { snack("Enter a token budget (or use 'use default')."); return; }
      await setWorkingBudget(thread.id, v);
      snack("Working budget set to " + Math.round(v) + " tokens.");
      var fresh = await refreshUsage(true);
      if (fresh) renderBreakdown(win, thread, fresh);
    });
    if (reset) reset.addEventListener("click", async function () {
      await setWorkingBudget(thread.id, 0);
      snack("Working budget cleared — using the app default.");
      var fresh = await refreshUsage(true);
      if (fresh) renderBreakdown(win, thread, fresh);
    });
    var audit = byId("diagOpenAudit"); if (audit) audit.addEventListener("click", function () { openMemAudit(); });
    var rep = byId("diagOpenReport"); if (rep) rep.addEventListener("click", function () { openReport(); });
  }

  /* ------------------------------------------------------------------ E. memory audit */

  function normaliseText(t) {
    return String(t || "").toLowerCase().replace(/[\s"\u2018\u2019\u201c\u201d'.,;:!?()\[\]-]+/g, " ").trim();
  }
  function dotProduct(a, b) {
    var n = Math.min(a.length, b.length), s = 0;
    for (var i = 0; i < n; i++) s += a[i] * b[i];
    return s;
  }

  async function collectMemories(tid) {
    var messages = await window.db.messages.where("threadId").equals(tid).toArray();
    messages.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var out = [];
    messages.forEach(function (m) {
      var charLbl = m.name || (m.characterId === -1 ? "you" : m.characterId === -2 ? "system" : "character");
      for (var level in (m.memoriesEndingHere || {})) {
        var arr = m.memoriesEndingHere[level] || [];
        for (var i = 0; i < arr.length; i++) {
          if (!arr[i] || !arr[i].text) continue;
          out.push({ msgId: m.id, msgOrder: m.order || 0, msgLabel: charLbl, level: level, idx: i, text: arr[i].text, embedding: Array.isArray(arr[i].embedding) ? arr[i].embedding : null, source: "message" });
        }
      }
    });
    try {
      var legacy = await window.db.memories.where("threadId").equals(tid).toArray();
      legacy.forEach(function (r) {
        out.push({ msgId: r.id, msgOrder: -1, msgLabel: "legacy memory", level: null, idx: null, text: r.text, embedding: null, source: "legacy", type: r.type });
      });
    } catch (e) {}
    return out;
  }

  async function openMemAudit() {
    var win = window.createFloatingWindow({ header: "🧠 memory audit", initialWidth: Math.min(660, Math.max(320, window.innerWidth - 20)), initialHeight: Math.min(680, Math.max(340, window.innerHeight - 30)), closeButtonAction: "hide" });
    win.bodyEl.style.padding = "0.6rem";
    win.bodyEl.style.textAlign = "left";
    win.show();
    var tid = window.activeThreadId;
    if (tid == null) { win.bodyEl.innerHTML = '<div class="diagMuted">Open a chat first — memories belong to a chat.</div>'; return; }

    var thread = await window.db.threads.get(tid);
    var loreTexts = {};
    try {
      var bookId = thread.loreBookId != null ? thread.loreBookId : tid;
      var loreRows = await window.db.lore.where("bookId").equals(bookId).toArray();
      loreRows.forEach(function (r) { loreTexts[normaliseText(r.text)] = true; });
    } catch (e) {}

    var entries = await collectMemories(tid);
    var state = { threshold: 0.93, query: "", scan: null, busy: false, lastRun: 0 };
    var body = win.bodyEl;

    body.innerHTML =
      '<div style="font-size:86%;"><b>' + entries.length + "</b> memories in this chat" +
      (entries.length ? "" : " — nothing to audit yet.") + "</div>" +
      '<div class="diagRow">' +
        '<label style="font-size:84%;">near-duplicate threshold <input id="diagThresh" type="range" min="0.80" max="0.995" step="0.005" value="0.93"> <span id="diagThreshVal">0.93</span></label>' +
      "</div>" +
      '<div class="diagRow">' +
        '<input id="diagSearch" type="search" placeholder="search memories…" style="flex:1 1 10rem;">' +
        '<button id="diagScan" style="max-width:max-content;">🔍 scan</button>' +
        '<button id="diagMemEditor" style="max-width:max-content;">open /mem editor</button>' +
      "</div>" +
      '<div id="diagAuditOut"><div class="diagMuted">Press scan to find exact and near duplicates' + (entries.length > 400 ? " (this chat has many memories — the pairwise scan may take a few seconds)" : "") + '.</div></div>';

    var search = byId("diagSearch");
    if (search) search.addEventListener("input", function () { state.query = this.value; if (state.scan) renderAudit(); });
    var thresh = byId("diagThresh");
    if (thresh) thresh.addEventListener("input", function () { state.threshold = Number(this.value); byId("diagThreshVal").textContent = state.threshold.toFixed(3); });
    var ed = byId("diagMemEditor");
    if (ed) ed.addEventListener("click", function () {
      var inp = byId("messageInput");
      if (!inp) return;
      inp.value = "/mem";
      if (window.sendButton) window.sendButton.click(); else { var sb = byId("sendButton"); if (sb) sb.click(); }
    });
    var scanBtn = byId("diagScan");
    if (scanBtn) scanBtn.addEventListener("click", function () { runScan(scanBtn); });
    if (entries.length && entries.length <= 900) runScan(scanBtn);

    async function runScan(btn) {
      state.busy = true;
      if (scanBtn) { scanBtn.disabled = true; scanBtn.textContent = "⏳ scanning…"; }
      byId("diagAuditOut").innerHTML = '<div class="diagMuted">Scanning…</div>';
      try {
        state.scan = await scanMemories(entries, state.threshold, function (frac) {
          var o = byId("diagAuditOut");
          if (o) o.innerHTML = '<div class="diagMuted">Scanning… ' + Math.round(frac * 100) + "%</div>";
        });
      } catch (e) {
        byId("diagAuditOut").innerHTML = '<div class="diagMuted">Scan failed: ' + esc(e && e.message ? e.message : e) + "</div>";
      }
      state.busy = false;
      if (scanBtn) { scanBtn.disabled = false; scanBtn.textContent = "🔍 scan"; }
      renderAudit();
    }

    function renderAudit() {
      var out = byId("diagAuditOut");
      if (!out || !state.scan) return;
      var s = state.scan;
      // provenance
      var prov = { auto: 0, manualLore: 0, legacy: 0, unknown: 0 };
      entries.forEach(function (e) {
        if (e.source === "legacy") { (e.type === "user-written" ? prov.manualLore++ : prov.legacy++); return; }
        if (loreTexts[normaliseText(e.text)]) prov.manualLore++; else prov.auto++;
      });
      var q = state.query.trim().toLowerCase();
      var clusters = s.clusters || [];

      function memRow(e, cls, opts) {
        opts = opts || {};
        if (q && e.text.toLowerCase().indexOf(q) === -1) return "";
        var badge = e.source === "legacy" ? (e.type === "user-written" ? "manual" : "legacy") : (loreTexts[normaliseText(e.text)] ? "also in lore" : "auto");
        var meta = e.source === "legacy" ? "legacy memory table" : esc(e.msgLabel) + " · message " + e.msgId + " · level " + e.level;
        if (opts.keep) meta += " · keeping this one";
        else if (opts.dupeOf) meta += " · duplicates a memory above";
        else if (opts.near) meta += " · " + (opts.near * 100).toFixed(1) + "% similar to another in this group";
        return '<div class="diagMem ' + cls + '">' +
          '<label style="display:flex;gap:0.4rem;align-items:flex-start;cursor:pointer;">' +
            (opts.keep ? '<span style="width:1rem;text-align:center;">🔒</span>' : '<input type="checkbox" class="diagDelChk" data-key="' + esc(e.key) + '" style="margin-top:0.15rem;">') +
            "<span>" + esc(e.text) + '<span class="diagBadge">' + badge + "</span>" +
            (opts.keep ? '<span class="diagBadge">keep</span>' : "") +
            '<br><span class="diagMuted">' + meta + "</span></span></label></div>";
      }

      var exactDupes = s.exactGroups.reduce(function (a, g) { return a + g.length - 1; }, 0);
      var exactHtml = s.exactGroups.map(function (g) {
        return memRow(g[0], "bad", { keep: true }) + g.slice(1).map(function (e) { return memRow(e, "bad", { dupeOf: true }); }).join("");
      }).join("");

      var MAX_CLUSTERS = 60;
      var nearHtml = clusters.slice(0, MAX_CLUSTERS).map(function (g) {
        var sorted = g.slice().sort(function (a, b) { return (a.msgOrder - b.msgOrder) || (a.idx - b.idx); });
        return '<div class="diagH">group of ' + g.length + " similar memories</div>" +
          memRow(sorted[0], "warn", { keep: true, near: 1 }) +
          sorted.slice(1).map(function (e) { return memRow(e, "warn", { near: 1 }); }).join("");
      }).join("");
      if (clusters.length > MAX_CLUSTERS) nearHtml += '<div class="diagMuted">…and ' + (clusters.length - MAX_CLUSTERS) + " more groups (raise the threshold to narrow it down).</div>";

      var MAX_ALL = 150;
      var allShown = q ? entries.filter(function (e) { return e.text.toLowerCase().indexOf(q) !== -1; }) : entries;
      var allHtml = allShown.slice(0, MAX_ALL).map(function (e) { return memRow(e, ""); }).join("");
      if (allShown.length > MAX_ALL) allHtml += '<div class="diagMuted">…' + (allShown.length - MAX_ALL) + " more (use the search box to narrow).</div>";

      out.innerHTML =
        '<div class="diagGrid" style="margin-bottom:0.4rem;">' +
          "<div>exact duplicate memories</div><div>" + exactDupes + "</div>" +
          "<div>groups of similar memories (≥ " + s.threshold.toFixed(3) + ")</div><div>" + clusters.length + "</div>" +
          "<div>similar pairs found</div><div>" + s.nearPairs.length + "</div>" +
          "<div>auto-created</div><div>" + (prov.auto + prov.unknown) + "</div>" +
          "<div>also in this chat's lore (manual)</div><div>" + prov.manualLore + "</div>" +
          "<div>legacy memory rows</div><div>" + prov.legacy + "</div>" +
          "<div>scanned</div><div>" + s.withEmbeddings + " with embeddings</div>" +
        "</div>" +
        '<div class="diagRow">' +
          '<button id="diagDelExact" style="max-width:max-content;">🧹 remove exact duplicates (keep first)</button>' +
          '<button id="diagDelNear" style="max-width:max-content;">remove later copies in each group</button>' +
          '<button id="diagDelSelected" style="max-width:max-content;">🗑 remove ticked</button>' +
        "</div>" +
        (exactDupes ? '<div class="diagH">exact duplicates</div>' + exactHtml : "") +
        '<div class="diagH">similar memories</div>' +
        (clusters.length ? nearHtml : '<div class="diagMuted">None at this threshold. Try lowering it (0.90) to catch looser paraphrases.</div>') +
        '<div class="diagH">all memories <span class="diagMuted">(' + entries.length + ')</span></div>' +
        '<div class="diagRow"><input id="diagGenCount" type="number" min="1" max="30" value="5" style="width:4rem;" title="how many recent messages to scan">' +
          '<button id="diagGenMem" style="max-width:max-content;">✨ write memories for the last N messages without them</button></div>' +
        '<div class="diagMuted">Memories are the AI\'s long-term notes: duplicates waste context and can make the AI repeat itself. Edit memories properly with the /mem command.</div>' +
        allHtml;

      var delExact = byId("diagDelExact");
      if (delExact && exactDupes) twoStepConfirm(delExact, "remove " + exactDupes + " exact duplicates", function () {
        var keys = [];
        s.exactGroups.forEach(function (g) { g.slice(1).forEach(function (e) { keys.push(e.key); }); });
        deleteMemories(keys);
      });
      var delNear = byId("diagDelNear");
      if (delNear && clusters.length) twoStepConfirm(delNear, "remove " + clusters.reduce(function (a, g) { return a + g.length - 1; }, 0) + " near-duplicates", function () {
        var keys = [];
        clusters.forEach(function (g) {
          var sorted = g.slice().sort(function (a, b) { return (a.msgOrder - b.msgOrder) || (a.idx - b.idx); });
          sorted.slice(1).forEach(function (e) { keys.push(e.key); });
        });
        deleteMemories(keys);
      });
      var delSel = byId("diagDelSelected");
      if (delSel) delSel.addEventListener("click", function () {
        var keys = [];
        out.querySelectorAll(".diagDelChk:checked").forEach(function (c) { keys.push(c.dataset.key); });
        if (!keys.length) { snack("Tick some memories first."); return; }
        deleteMemories(keys);
      });
      var gen = byId("diagGenMem");
      if (gen) twoStepConfirm(gen, "write memories for recent messages", function () { generateRecentMemories(Number(byId("diagGenCount").value) || 5); });
    }

    async function deleteMemories(keys, scan) {
      keys = keys.filter(function (k, i) { return keys.indexOf(k) === i; });
      if (!keys.length) { snack("Nothing to delete."); return; }
      var byMsg = {}, legacyIds = [];
      var keyToEntry = {};
      entries.forEach(function (e) { keyToEntry[e.key] = e; });
      keys.forEach(function (k) {
        var e = keyToEntry[k];
        if (!e) return;
        if (e.source === "legacy") { legacyIds.push(e.msgId); return; }
        byMsg[e.msgId] = byMsg[e.msgId] || {};
        (byMsg[e.msgId][e.level] = byMsg[e.msgId][e.level] || []).push(e.idx);
      });
      var removed = 0;
      for (var mid in byMsg) {
        var msg = await window.db.messages.get(Number(mid));
        if (!msg || !msg.memoriesEndingHere) continue;
        var meh = msg.memoriesEndingHere;
        var changed = false;
        Object.keys(byMsg[mid]).forEach(function (level) {
          var drop = byMsg[mid][level];
          var arr = meh[level] || [];
          var kept = arr.filter(function (o, i) { return drop.indexOf(i) === -1; });
          removed += arr.length - kept.length;
          if (kept.length !== arr.length) { meh[level] = kept; changed = true; }
        });
        if (changed) await window.db.messages.update(Number(mid), { memoriesEndingHere: meh });
      }
      if (legacyIds.length) {
        try { await window.db.memories.bulkDelete(legacyIds); removed += legacyIds.length; } catch (e) {}
      }
      snack("Removed " + removed + " memor" + (removed === 1 ? "y" : "ies") + ".");
      usageCache = { tid: null, at: 0, data: null };
      entries = await collectMemories(tid);
      state.scan = await scanMemories(entries, state.threshold);
      renderAudit();
    }

    async function generateRecentMemories(n) {
      var messages = await window.db.messages.where("threadId").equals(tid).toArray();
      messages.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      var targets = messages.filter(function (m) {
        return !(m.memoriesEndingHere && Object.keys(m.memoriesEndingHere).length);
      }).slice(-n);
      if (!targets.length) { snack("Every recent message already has memories."); return; }
      var out = byId("diagAuditOut");
      var modelName = thread.textEmbeddingModelName;
      var done = 0;
      if (out) out.innerHTML = '<div class="diagMuted">Writing memories for ' + targets.length + " message(s)…</div>";
      for (var i = 0; i < targets.length; i++) {
        var m = targets[i];
        if (out) out.innerHTML = '<div class="diagMuted">Writing memories… ' + (i + 1) + " / " + targets.length + "</div>";
        try {
          var text = (m.message || m.content || "").slice(0, 4000);
          if (!text.trim()) continue;
          var res = await window.root.aiTextPlugin({
            instruction:
              "Below is one message from an ongoing roleplay/chat. Write the facts from it that a character would want to remember much later — 1 to 3 short, self-contained statements (one per line, no bullets, no numbering, no preamble). Name people and places explicitly so each line stands alone.\n\n" +
              "MESSAGE:\n" + text + "\n\nMEMORIES:",
            maxTokens: 220
          });
          var txt = ((res && res.generatedText) || (res && res.text) || "").trim();
          var lines = txt.split("\n").map(function (l) { return l.replace(/^[-*\d.\s]+/, "").trim(); }).filter(function (l) { return l.length > 3; }).slice(0, 4);
          if (!lines.length) continue;
          var embeddings = await window.embedTexts({ textArr: lines, modelName: modelName, shouldCache: true });
          var fresh = await window.db.messages.get(m.id);
          var meh = fresh.memoriesEndingHere && Object.keys(fresh.memoriesEndingHere).length ? fresh.memoriesEndingHere : {};
          meh["1"] = (meh["1"] || []).concat(lines.map(function (t, j) { return { text: t, embedding: embeddings[j] }; }));
          await window.db.messages.update(m.id, { memoriesEndingHere: meh });
          done++;
        } catch (e) { console.error("[diag] memory generation:", e); }
      }
      entries = await collectMemories(tid);
      usageCache = { tid: null, at: 0, data: null };
      state.scan = await scanMemories(entries, state.threshold);
      renderAudit();
      snack(done
        ? "Added memories for " + done + " message" + (done === 1 ? "" : "s") + "."
        : "No memories were written — the on-device embedding model may still be loading (or failed to download). Check the console, then try again.");
    }
  }

  async function scanMemories(entries, threshold, onProgress) {
    entries.forEach(function (e, i) { e.key = e.source === "legacy" ? "L" + e.msgId : e.msgId + "|" + e.level + "|" + e.idx; e._i = i; });

    // exact duplicates (normalised text)
    var byNorm = {};
    entries.forEach(function (e) { var k = normaliseText(e.text); (byNorm[k] = byNorm[k] || []).push(e); });
    var exactGroups = Object.keys(byNorm).map(function (k) { return byNorm[k]; }).filter(function (g) { return g.length > 1; });

    // near duplicates via cosine over stored embeddings (dot product: the model's vectors are unit-norm)
    var withEmb = entries.filter(function (e) { return e.embedding && e.embedding.length; });
    var nearPairs = [];
    var clusters = [];
    var n = withEmb.length;
    if (n > 1) {
      var BLOCK = 150;
      for (var i = 0; i < n; i++) {
        var a = withEmb[i];
        for (var j = i + 1; j < n; j++) {
          var b = withEmb[j];
          if (normaliseText(a.text) === normaliseText(b.text)) continue; // already an exact dupe
          var s = dotProduct(a.embedding, b.embedding);
          if (s >= threshold) nearPairs.push({ a: a, b: b, score: s });
        }
        if (i % BLOCK === BLOCK - 1) {
          if (onProgress) onProgress((i + 1) / n);
          await new Promise(function (r) { setTimeout(r, 0); });
        }
      }
      nearPairs.sort(function (x, y) { return y.score - x.score; });
      // merge the pairs into groups (union-find) so the UI can show "these 5 memories say the same thing"
      var parent = withEmb.map(function (_, k) { return k; });
      var keyToIdx = {};
      withEmb.forEach(function (e, k) { keyToIdx[e.key] = k; });
      function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
      nearPairs.forEach(function (p) {
        var ra = find(keyToIdx[p.a.key]), rb = find(keyToIdx[p.b.key]);
        if (ra !== rb) parent[rb] = ra;
      });
      var byRoot = {};
      withEmb.forEach(function (e, k) { var r = find(k); (byRoot[r] = byRoot[r] || []).push(e); });
      clusters = Object.keys(byRoot).map(function (k) { return byRoot[k]; }).filter(function (g) { return g.length > 1; });
      clusters.sort(function (a, b) { return b.length - a.length; });
    }
    return { exactGroups: exactGroups, nearPairs: nearPairs, clusters: clusters, threshold: threshold, withEmbeddings: n, at: Date.now() };
  }

  /* ------------------------------------------------------------------ F. database health */

  async function runChecks() {
    var out = { counts: {}, issues: [], biggest: [], lorebooks: [], storage: null };
    for (var i = 0; i < window.db.tables.length; i++) {
      var name = window.db.tables[i].name;
      try { out.counts[name] = await window.db.table(name).count(); } catch (e) { out.counts[name] = "?"; }
    }
    var threads = await window.db.threads.toArray();
    var chars = await window.db.characters.toArray();
    var msgs = await window.db.messages.toArray();
    var lore = await window.db.lore.toArray();

    var threadIds = {}; threads.forEach(function (t) { threadIds[t.id] = true; });
    var charIds = {}; chars.forEach(function (c) { charIds[c.id] = true; });

    var orphanMsgs = msgs.filter(function (m) { return !threadIds[m.threadId]; });
    if (orphanMsgs.length) out.issues.push({ level: "warn", text: orphanMsgs.length + " messages belong to chats that no longer exist (leftovers from deleting a chat mid-way)." });
    var orphanThreads = threads.filter(function (t) { return !charIds[t.characterId]; });
    if (orphanThreads.length) out.issues.push({ level: "warn", text: orphanThreads.length + " chats point at a character that no longer exists." });
    var unnamed = chars.filter(function (c) { return !String(c.name || "").trim(); });
    if (unnamed.length) out.issues.push({ level: "warn", text: unnamed.length + " characters have no name." });
    var noInstr = chars.filter(function (c) { return !String(c.roleInstruction || "").trim(); });
    if (noInstr.length) out.issues.push({ level: "info", text: noInstr.length + " characters have no instruction/description." });

    var nameMap = {};
    chars.forEach(function (c) { var k = String(c.name || "").trim().toLowerCase(); if (k) (nameMap[k] = nameMap[k] || []).push(c); });
    var dupes = Object.keys(nameMap).filter(function (k) { return nameMap[k].length > 1; });
    if (dupes.length) out.issues.push({ level: "info", text: dupes.length + " character name" + (dupes.length === 1 ? " is" : "s are") + " used by more than one character (e.g. " + esc(dupes.slice(0, 3).map(function (k) { return nameMap[k][0].name; }).join(", ")) + ")." });

    var memTotal = 0, msgsWithMem = 0;
    msgs.forEach(function (m) {
      var c = 0;
      for (var level in (m.memoriesEndingHere || {})) c += (m.memoriesEndingHere[level] || []).length;
      memTotal += c; if (c) msgsWithMem++;
    });
    out.memoryTotal = memTotal;
    out.messagesWithMemories = msgsWithMem;

    var msgsByThread = {};
    msgs.forEach(function (m) { msgsByThread[m.threadId] = (msgsByThread[m.threadId] || 0) + 1; });
    var threadById = {}; threads.forEach(function (t) { threadById[t.id] = t; });
    out.biggest = Object.keys(msgsByThread).map(function (tid) {
      return { tid: Number(tid), count: msgsByThread[tid], name: (threadById[tid] && threadById[tid].name) || ("chat " + tid) };
    }).sort(function (a, b) { return b.count - a.count; }).slice(0, 6);

    var loreByBook = {};
    lore.forEach(function (l) { loreByBook[l.bookId] = (loreByBook[l.bookId] || 0) + 1; });
    out.lorebooks = Object.keys(loreByBook).map(function (b) {
      return { bookId: b === "null" || b === "undefined" ? null : Number(b), count: loreByBook[b], isThread: !!threadIds[b], title: (threadById[b] && threadById[b].name) || null };
    }).sort(function (a, b) { return b.count - a.count; }).slice(0, 10);

    try {
      if (navigator.storage && navigator.storage.estimate) {
        var est = await navigator.storage.estimate();
        out.storage = { usage: est.usage, quota: est.quota };
      }
    } catch (e) {}
    return out;
  }

  async function openReport() {
    var win = window.createFloatingWindow({ header: "🩺 database health", initialWidth: Math.min(620, Math.max(300, window.innerWidth - 24)), initialHeight: Math.min(660, Math.max(320, window.innerHeight - 40)), closeButtonAction: "hide" });
    win.bodyEl.style.padding = "0.6rem";
    win.bodyEl.style.textAlign = "left";
    win.bodyEl.innerHTML = '<div class="diagMuted">Checking…</div>';
    win.show();
    var r;
    try { r = await runChecks(); }
    catch (e) { win.bodyEl.innerHTML = '<div class="diagMuted">Check failed: ' + esc(e && e.message ? e.message : e) + "</div>"; return; }

    var storageLine = r.storage && r.storage.quota
      ? fmtK(r.storage.usage) + "B used of " + fmtK(r.storage.quota) + "B (" + Math.round((r.storage.usage / r.storage.quota) * 100) + "%)"
      : "not reported by this browser";

    win.bodyEl.innerHTML =
      '<div class="diagH" style="margin-top:0;">stored data</div>' +
      '<div class="diagGrid">' + Object.keys(r.counts).map(function (k) { return "<div>" + esc(k) + "</div><div>" + r.counts[k] + "</div>"; }).join("") +
        "<div>browser storage</div><div>" + storageLine + "</div>" +
        "<div>memories (on messages)</div><div>" + r.memoryTotal + " across " + r.messagesWithMemories + " messages</div>" +
      "</div>" +
      '<div class="diagH">findings</div>' +
      (r.issues.length
        ? r.issues.map(function (i) { return '<div class="diagMem ' + (i.level === "warn" ? "warn" : "") + '">' + (i.level === "warn" ? "⚠️ " : "ℹ️ ") + i.text + "</div>"; }).join("")
        : '<div class="diagMuted">Nothing obviously wrong.</div>') +
      '<div class="diagH">biggest chats</div>' +
      '<div class="diagGrid">' + r.biggest.map(function (b) { return "<div>" + esc(b.name) + "</div><div>" + b.count + " msgs</div>"; }).join("") + "</div>" +
      '<div class="diagH">lorebooks</div>' +
      '<div class="diagGrid">' + r.lorebooks.map(function (b) { return "<div>" + (b.title ? esc(b.title) : (b.isThread ? "chat " + b.bookId : b.bookId == null ? "lorebook URLs (not tied to a chat)" : "shared/character #" + b.bookId)) + "</div><div>" + b.count + " entries</div>"; }).join("") + "</div>" +
      '<div class="diagRow" style="margin-top:0.7rem;">' +
        '<button id="diagRunAgain" style="max-width:max-content;">↻ re-run</button>' +
        '<button id="diagOpenAudit2" style="max-width:max-content;">🧠 memory audit</button>' +
      "</div>" +
      '<div class="diagMuted" style="margin-top:0.4rem;">This report is read-only — nothing here changes your data.</div>';

    var again = byId("diagRunAgain"); if (again) again.addEventListener("click", function () { openReport(); win.hide(); });
    var a2 = byId("diagOpenAudit2"); if (a2) a2.addEventListener("click", function () { openMemAudit(); });
  }

  /* ------------------------------------------------- ⚒️ options-menu entry points */

  /* The per-chat diagnostics live in the chat's own ⚒️ options pop-up (src/appmenu.js groups
     whatever buttons it finds by id, so these land under "This chat" automatically). */
  function ensureThreadOptionsButtons() {
    var pop = byId("threadOptionsPopup");
    if (!pop) return;
    var defs = [
      { id: "diagContextOptsBtn", ico: "🧠", label: "context & budget…", title: "See how full this chat's context budget is, what's filling it, and set a working budget for this chat.", fn: openBreakdown },
      { id: "diagAuditOptsBtn", ico: "🧠", label: "memory audit…", title: "Find and remove duplicate or near-duplicate memories in this chat, and write memories for messages that don't have any.", fn: openMemAudit }
    ];
    var prev = byId("bbtJumpBottomOptsBtn");
    if (!prev || prev.parentElement !== pop) prev = byId("emojiModuleOptsBtn");
    if (!prev || prev.parentElement !== pop) prev = byId("sceneStateButton");
    if (!prev || prev.parentElement !== pop) prev = null;
    defs.forEach(function (d) {
      var btn = byId(d.id);
      if (!btn) {
        btn = document.createElement("button");
        btn.id = d.id;
        btn.type = "button";
        btn.style.textAlign = "left";
        btn.textContent = d.ico + " " + d.label;
        btn.title = d.title;
        btn.addEventListener("click", function () {
          try { window.hideEl(pop); } catch (e) {}
          try { d.fn(); } catch (e) { console.error("[diag]", e); }
        });
      }
      if (!btn.isConnected) {
        if (prev) { prev.after(btn); prev = btn; }
        else { pop.prepend(btn); prev = btn; }
      }
    });
  }

  /* ------------------------------------------------------------------ G. wiring */

  window.diag = {
    getWorkingBudget: getWorkingBudget,
    setWorkingBudget: setWorkingBudget,
    computeUsage: function (threadOrId) {
      if (threadOrId && threadOrId.id != null) return computeUsage(threadOrId);
      return window.db.threads.get(threadOrId == null ? window.activeThreadId : threadOrId).then(function (t) { return t ? computeUsage(t) : null; });
    },
    openBreakdown: openBreakdown,
    openMemAudit: openMemAudit,
    openReport: openReport,
    collectMemories: collectMemories,
    scanMemories: scanMemories,
    runChecks: runChecks,
    defaultBudget: defaultBudget
  };

  function extendActions() {
    if (typeof window.cuAllActions !== "function" || window.__diagActionsWrapped) return;
    window.__diagActionsWrapped = true;
    var orig = window.cuAllActions;
    window.cuAllActions = function () {
      var base = [];
      try { base = orig() || []; } catch (e) { console.error("[diag] cuAllActions:", e); }
      return base.concat([
        { id: "diag-context", ico: "🧠", label: tr("action.context", "Context budget — how much of this chat the AI can see"), group: tr("menu.diagnostics", "Diagnostics"), keywords: "context budget tokens limit working window breakdown gauge", run: openBreakdown },
        { id: "diag-mem-audit", ico: "🧠", label: tr("action.memAudit", "Memory audit — find & remove duplicate notes"), group: tr("menu.diagnostics", "Diagnostics"), keywords: "memory memories audit duplicate clean dedupe memories long term", run: openMemAudit },
        { id: "diag-report", ico: "🩺", label: tr("action.dbHealth", "Database health — check your stored data"), group: tr("menu.diagnostics", "Diagnostics"), keywords: "diagnostics health check database orphan count storage repair report", run: openReport }
      ]);
    };
  }

  function whenReady(fn) {
    if (window.finishedPageLoad && window.db) { try { fn(); } catch (e) { console.error("[diag] init:", e); } return; }
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (window.finishedPageLoad && window.db) { clearInterval(iv); try { fn(); } catch (e) { console.error("[diag] init:", e); } }
      else if (n > 2400) clearInterval(iv);
    }, 250);
  }

  whenReady(function () {
    extendActions();
    injectStyle();
    placeUi();
    ensureThreadOptionsButtons();
    setInterval(function () {
      if (document.hidden) return;
      placeUi();
      ensureThreadOptionsButtons();
    }, 6000);
  });
})();
