/* ============================================================================
   variability — per-chat "more varied expression" toggle.

   The AI sometimes leans on the same stock phrases across replies and even
   across different characters, most visibly in erotic/intimate scenes
   (same compliments, same moans, same action -> reaction loops).
   This module adds one opt-in toggle per chat that injects a compact
   anti-repetition / variety directive into the bot-reply prompt.

   storage: thread.customData.variability = { mode:"on", strength:1|2|3,
              note:string, updatedAt }  (absent/null = off, prompt byte-identical)
   prompt:  window.variabilityModule.getPromptBlock(thread) -> string|null
            (honours window.aht.blockEnabled("variability") + the shared
            characteristics off-switch, like the vulgarity module does)

   Durable source: src/variability.js — index.html references it by relative path
   and calls getPromptBlock from getBotReply.
   ========================================================================== */
(function () {
  "use strict";
  if (window.__variabilityModuleInstalled) return;
  window.__variabilityModuleInstalled = true;

  var WIN_KEY = "variability";
  var STORE_KEY = "variability";

  var STRICT_DEFAULT = 2;

  var STRENGTH_OPTIONS = [
    { value: 1, label: "1 · subtle — gentle nudge toward fresher wording" },
    { value: 2, label: "2 · varied — strong anti-repetition (recommended)" },
    { value: 3, label: "3 · high — maximum variety, even at the cost of consistency" }
  ];

  var win = null;
  var winThreadId = null;
  var state = { mode: null, strength: STRICT_DEFAULT, note: "", thread: null };
  var saveTimer = null;
  var previewTimer = null;
  var placeTimer = null;

  function clampStrength(n) {
    n = Math.round(Number(n));
    if (!isFinite(n)) return STRICT_DEFAULT;
    return Math.max(1, Math.min(3, n));
  }
  function cleanText(v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim(); }
  function normalizeSetting(entry) {
    if (!entry || typeof entry !== "object") return null;
    if (entry.mode !== "on") return null;
    return {
      mode: "on",
      strength: clampStrength(entry.strength == null ? STRICT_DEFAULT : entry.strength),
      note: cleanText(entry.note).slice(0, 300)
    };
  }
  function storedSettingOf(thread) { return (thread && thread.customData && thread.customData[STORE_KEY]) || null; }
  async function getThreadById(threadId) {
    if (threadId == null || !window.db) return null;
    try { return await window.db.threads.get(threadId); } catch (e) { return null; }
  }

  function strengthLine(n) {
    if (n <= 1) return "SUBTLE (1/3) — lean fresher without changing the story's voice: rephrase stock lines, swap synonyms, vary openers and sentence rhythm.";
    if (n === 2) return "VARIED (2/3) — strongly avoid repeating distinctive phrases, pet names, compliments, sounds or descriptions from recent messages. Each reply and each character should sound fresh.";
    return "HIGH (3/3) — maximum variety: reach for unexpected word choices, fresh sensory angles and new scene beats. Never circle the same action→reaction→line loop twice.";
  }

  function buildPromptBlock(mode, strength, note) {
    if (mode !== "on") return null;
    strength = clampStrength(strength == null ? STRICT_DEFAULT : strength);
    note = cleanText(note).slice(0, 300);
    var lines = [];
    lines.push("VARIETY (chosen by the user for this chat — write with more variation):");
    lines.push("Strength: " + strengthLine(strength));
    lines.push("Rules:");
    lines.push("- Vary wording every reply: never reuse a distinctive phrase, compliment, pet name, moan/sound, or description from the last few messages. If a phrase already appeared recently, rephrase it or replace it with a fresh, concrete detail.");
    lines.push("- Keep each character's voice distinct: do not let characters borrow each other's catchphrases, speech patterns, or erotic descriptions. What one character says should never sound like another character saying it.");
    lines.push("- Vary sentence structure and rhythm: mix short and long sentences, change how paragraphs open, avoid the same paragraph shape or action→dialogue→action pattern twice in a row.");
    if (strength >= 2) {
      lines.push("- Especially for intimate/erotic moments: rotate what you focus on (touch, breath, dialogue, emotion, setting, inner thoughts), vary verbs and sensory details, and move the scene forward instead of looping the same touch→gasp→compliment cycle. Advance positions, sensations and stakes rather than circling.");
    }
    if (strength >= 3) {
      lines.push("- Prefer a surprising-but-fitting detail over a safe repeat: a new gesture, a new angle, a new line of dialogue that still fits the character and the moment.");
    }
    lines.push("- Never narrate or mention this note; just write the reply with fresh wording.");
    if (note) lines.push("- Extra instruction from the user: " + note);
    return lines.join("\n") + "\n";
  }

  async function getPromptBlock(thread) {
    try {
      if (window.aht && (!window.aht.storyToolsEnabled || !window.aht.storyToolsEnabled() || !window.aht.blockEnabled(WIN_KEY))) return null;
      if (!thread) thread = await getThreadById(window.activeThreadId);
      if (!thread) return null;
      try { if (thread.customData && thread.customData.characteristicsOff && thread.customData.characteristicsOff[WIN_KEY]) return null; } catch (_c) {}
      var s = normalizeSetting(storedSettingOf(thread));
      if (!s) return null;
      return buildPromptBlock(s.mode, s.strength, s.note);
    } catch (e) {
      console.error("[variability] prompt block:", e);
      return null;
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persistNow, 400);
  }
  function sanitizedSetting() {
    if (state.mode !== "on") return null;
    return {
      mode: "on",
      strength: clampStrength(state.strength, STRICT_DEFAULT),
      note: cleanText(state.note).slice(0, 300),
      updatedAt: (state.thread && state.thread.customData && state.thread.customData[STORE_KEY] && state.thread.customData[STORE_KEY].updatedAt) || Date.now()
    };
  }
  async function persistNow() {
    var tid = winThreadId;
    if (tid == null || !window.db) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
      var t = await getThreadById(tid);
      if (!t) return;
      var cd = t.customData || {};
      var out = sanitizedSetting();
      if (out) cd[STORE_KEY] = out;
      else delete cd[STORE_KEY];
      await window.db.threads.update(tid, { customData: cd });
    } catch (e) { console.error("[variability] save failed:", e); }
  }
  async function writeSetting(threadId, entry) {
    if (threadId == null) threadId = window.activeThreadId;
    if (threadId == null) return null;
    var t = await getThreadById(threadId);
    if (!t) return null;
    var cd = t.customData || {};
    var norm = normalizeSetting(entry);
    if (norm) cd[STORE_KEY] = { mode: norm.mode, strength: norm.strength, note: norm.note, updatedAt: Date.now() };
    else delete cd[STORE_KEY];
    try { await window.db.threads.update(threadId, { customData: cd }); } catch (e) { console.error("[variability] update failed:", e); }
    if (win && winThreadId === threadId && win.ctn.style.opacity !== "0") {
      state.thread = t;
      var s = normalizeSetting(storedSettingOf(t));
      state.mode = s ? s.mode : null;
      state.strength = s ? s.strength : STRICT_DEFAULT;
      state.note = s ? s.note : "";
      render();
    }
    return cd[STORE_KEY] ? normalizeSetting(cd[STORE_KEY]) : null;
  }

  function injectStyle() {
    if (document.getElementById("variabilityModuleStyle")) return;
    var s = document.createElement("style");
    s.id = "variabilityModuleStyle";
    s.textContent = [
      ".varyIntro{font-size:0.8rem;opacity:0.78;line-height:1.4;margin-bottom:0.6rem;}",
      ".varyCard{border:1px solid var(--border-color,#ccc);border-left:3px solid transparent;border-radius:10px;padding:0.55rem;background:rgba(128,128,128,0.07);margin-bottom:0.6rem;}",
      ".varyCard.varyCardOn{border-left-color:#8a5cd9;}",
      ".varyBadge{display:inline-block;font-size:0.7rem;opacity:0.8;border:1px solid var(--border-color,#ccc);border-radius:999px;padding:0.02rem 0.4rem;margin-bottom:0.45rem;}",
      ".varyControls{display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem;}",
      ".varyControls select{padding:0.2rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;max-width:16rem;font-size:0.9rem;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);}",
      ".varyControls select option{background:var(--sel-bg,#fff);color:var(--sel-fg,#111);}",
      ".varyInput{width:100%;box-sizing:border-box;border:1px solid var(--sel-border,lightgrey);border-radius:3px;padding:0.25rem;font-size:0.85rem;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);margin-top:0.45rem;}",
      ".varyPreview{font-size:0.72rem;opacity:0.75;margin-top:0.45rem;word-break:break-word;line-height:1.35;}",
      ".varyPreview.varyPreviewEmpty{opacity:0.4;font-style:italic;}",
      ".varyPresets{display:flex;flex-wrap:wrap;gap:0.35rem;margin-top:0.5rem;}",
      ".varyPresetBtn{cursor:pointer;padding:0.15rem 0.5rem;border:1px solid var(--border-color,#ccc);background:transparent;border-radius:999px;color:inherit;font-size:0.75rem;}",
      ".varyFooter{display:flex;flex-wrap:wrap;gap:0.4rem;align-items:center;margin-top:0.5rem;padding:0.6rem 0;border-top:1px solid var(--border-color,#ccc);position:sticky;bottom:-0.6rem;background:var(--background,#f2f2f2);z-index:2;}",
      ".varyFooterBtn{cursor:pointer;padding:0.25rem 0.6rem;border:1px solid var(--border-color,#ccc);background:transparent;border-radius:var(--border-radius);color:inherit;font-size:0.82rem;}",
      ".varyFooterBtn.varyFooterPrimary{margin-left:auto;background:rgba(138,92,217,0.18);border-color:#8a5cd9;font-weight:bold;}",
      ".varyPromptDetails{margin-top:0.2rem;font-size:0.75rem;opacity:0.85;}",
      ".varyPromptDetails summary{cursor:pointer;opacity:0.75;}",
      ".varyPromptPre{white-space:pre-wrap;word-break:break-word;font-size:0.7rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:14rem;overflow:auto;margin:0.35rem 0 0;}",
      "@media (max-width:520px){.varyControls{flex-direction:column;align-items:stretch;}.varyControls select{max-width:none;}}"
    ].join("\n");
    document.head.appendChild(s);
  }

  function makeOption(value, label) {
    var o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    return o;
  }

  function buildCard() {
    var card = document.createElement("div");
    card.className = "varyCard";
    var badge = document.createElement("div");
    badge.className = "varyBadge";
    badge.textContent = "This chat";
    card.appendChild(badge);

    var controls = document.createElement("div");
    controls.className = "varyControls";

    var useSelect = document.createElement("select");
    useSelect.title = "Whether this chat uses extra-varied wording";
    useSelect.appendChild(makeOption("", "— off for this chat —"));
    useSelect.appendChild(makeOption("on", "on — more varied wording"));
    controls.appendChild(useSelect);

    var strengthSelect = document.createElement("select");
    strengthSelect.title = "How strongly to push variety";
    STRENGTH_OPTIONS.forEach(function (o) { strengthSelect.appendChild(makeOption(String(o.value), o.label)); });
    controls.appendChild(strengthSelect);
    card.appendChild(controls);

    var noteInput = document.createElement("input");
    noteInput.type = "text";
    noteInput.className = "varyInput";
    noteInput.maxLength = 300;
    noteInput.placeholder = "extra direction? (optional) — e.g. \"vary pet names, avoid repeating 'beautiful'\"";
    card.appendChild(noteInput);

    var preview = document.createElement("div");
    preview.className = "varyPreview";
    card.appendChild(preview);

    var presets = document.createElement("div");
    presets.className = "varyPresets";
    [["off", null, null], ["subtle", "on", 1], ["varied", "on", 2], ["maximum", "on", 3]].forEach(function (p) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "varyPresetBtn";
      b.textContent = p[0];
      b.addEventListener("click", function () {
        if (p[1] == null) state.mode = null;
        else { state.mode = "on"; state.strength = p[2]; }
        afterEdit();
        sync();
      });
      presets.appendChild(b);
    });
    card.appendChild(presets);

    function afterEdit() {
      state.thread = state.thread || {};
      scheduleSave();
      schedulePromptPreview();
      card.classList.toggle("varyCardOn", state.mode === "on");
      syncPreview();
    }
    function sync() {
      useSelect.value = state.mode === "on" ? "on" : "";
      strengthSelect.value = String(clampStrength(state.strength, STRICT_DEFAULT));
      if (document.activeElement !== noteInput) noteInput.value = state.note || "";
    }
    function syncPreview() {
      if (state.mode !== "on") {
        preview.textContent = "— off: nothing is added to the prompt —";
        preview.classList.add("varyPreviewEmpty");
        card.classList.remove("varyCardOn");
      } else {
        preview.textContent = "This chat: on (strength " + clampStrength(state.strength, STRICT_DEFAULT) + "/3)" + (state.note ? " · note: " + state.note : "");
        preview.classList.remove("varyPreviewEmpty");
        card.classList.add("varyCardOn");
      }
    }

    useSelect.addEventListener("change", function () {
      state.mode = useSelect.value === "on" ? "on" : null;
      afterEdit();
      sync();
    });
    strengthSelect.addEventListener("change", function () {
      state.strength = Number(strengthSelect.value);
      if (state.mode !== "on") state.mode = "on";
      afterEdit();
      sync();
    });
    noteInput.addEventListener("input", function () {
      state.note = noteInput.value;
      if (state.mode !== "on" && cleanText(state.note)) state.mode = "on";
      afterEdit();
      sync();
    });

    sync();
    syncPreview();
    return card;
  }

  function schedulePromptPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePromptPreview, 250);
  }
  async function updatePromptPreview() {
    var pre = state.__previewEl;
    if (!pre) return;
    var seq = ++updatePromptPreview.__seq;
    try {
      var block = buildPromptBlock(state.mode, state.strength, state.note);
      if (seq !== updatePromptPreview.__seq) return;
      pre.textContent = block || "(nothing is added to the prompt — variability is off for this chat)";
    } catch (e) {
      if (seq !== updatePromptPreview.__seq) return;
      pre.textContent = "(preview failed)";
    }
  }
  updatePromptPreview.__seq = 0;

  function render() {
    if (!win || !win.bodyEl) return;
    var body = win.bodyEl;
    body.innerHTML = "";
    body.style.cssText = "overflow:auto; text-align:left; padding:0.6rem; box-sizing:border-box;";

    var intro = document.createElement("div");
    intro.className = "varyIntro";
    intro.textContent = "Make the AI vary its wording more in this chat — fresh phrasing every reply, distinct voices per character, and no looping the same intimate/erotic beats. This is one toggle for the whole chat. Nothing about it is shown in the chat itself.";
    body.appendChild(intro);

    body.appendChild(buildCard());

    var details = document.createElement("details");
    details.className = "varyPromptDetails";
    var summary = document.createElement("summary");
    summary.textContent = "what the AI is told";
    details.appendChild(summary);
    var pre = document.createElement("pre");
    pre.className = "varyPromptPre";
    details.appendChild(pre);
    body.appendChild(details);
    state.__previewEl = pre;
    updatePromptPreview();

    var footer = document.createElement("div");
    footer.className = "varyFooter";

    var clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "varyFooterBtn";
    clearBtn.textContent = "clear";
    var armed = false;
    var armTimer = null;
    clearBtn.addEventListener("click", function () {
      if (state.mode !== "on") {
        if (window.cuSnack) window.cuSnack("Variability is already off for this chat.");
        return;
      }
      if (!armed) {
        armed = true;
        clearBtn.textContent = "click again to confirm";
        armTimer = setTimeout(function () { armed = false; clearBtn.textContent = "clear"; }, 3000);
        return;
      }
      clearTimeout(armTimer);
      state.mode = null;
      state.strength = STRICT_DEFAULT;
      state.note = "";
      scheduleSave();
      render();
    });
    footer.appendChild(clearBtn);

    var doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "varyFooterBtn varyFooterPrimary";
    doneBtn.textContent = "done";
    doneBtn.addEventListener("click", function () { persistNow(); if (win) win.hide(); });
    footer.appendChild(doneBtn);

    body.appendChild(footer);
  }

  async function open() {
    if (!window.db) return;
    var tid = window.activeThreadId;
    if (tid == null) { if (window.cuSnack) window.cuSnack("Open a chat first — variability is saved per chat."); return; }
    try { if (window.__ocReportFeature) window.__ocReportFeature("variability"); } catch (e) {}
    var thread = await getThreadById(tid);
    if (!thread) return;
    winThreadId = tid;
    state.thread = thread;
    var s = normalizeSetting(storedSettingOf(thread));
    state.mode = s ? s.mode : null;
    state.strength = s ? s.strength : STRICT_DEFAULT;
    state.note = s ? s.note : "";
    injectStyle();
    if (!win) {
      win = window.createFloatingWindow({
        header: "Variability — more varied wording",
        initialWidth: Math.min(560, Math.max(300, window.innerWidth - 24)),
        initialHeight: Math.min(580, Math.max(320, window.innerHeight - 60)),
        closeButtonAction: "hide"
      });
    }
    render();
    win.show();
  }

  async function getSetting(thread) {
    if (!thread) thread = await getThreadById(window.activeThreadId);
    if (!thread) return null;
    return normalizeSetting(storedSettingOf(thread));
  }
  function clearSetting(threadId) { return writeSetting(threadId, null); }

  function ensureThreadOptionsButton() {
    var pop = document.getElementById("threadOptionsPopup");
    if (!pop) return;
    var btn = document.getElementById("variabilityModuleOptsBtn");
    if (!btn) {
      btn = document.createElement("button");
      btn.id = "variabilityModuleOptsBtn";
      btn.style.textAlign = "left";
      btn.textContent = "✨ variability…";
      btn.title = "Make the AI vary its wording more in this chat — fresh phrasing, distinct voices, less repetition in intimate scenes. One toggle for this chat.";
      btn.addEventListener("click", function () { window.hideEl(pop); open(); });
    }
    if (!btn.isConnected) {
      var ref = document.getElementById("vulgarityModuleOptsBtn") || document.getElementById("emojiModuleOptsBtn") || document.getElementById("sceneStateButton");
      if (ref && ref.parentElement === pop) ref.after(btn);
      else pop.prepend(btn);
    }
  }
  function placeUi() {
    if (placeTimer) return;
    placeTimer = setTimeout(function () {
      placeTimer = null;
      try { ensureThreadOptionsButton(); } catch (e) {}
    }, 60);
  }

  window.variabilityModule = {
    open: open,
    close: function () { if (win) win.hide(); },
    isOpen: function () { return !!(win && win.ctn && win.ctn.style.opacity !== "0"); },
    getPromptBlock: getPromptBlock,
    getSetting: getSetting,
    setSetting: writeSetting,
    clearSetting: clearSetting,
    buildPromptBlock: buildPromptBlock,
    STRENGTH_OPTIONS: STRENGTH_OPTIONS
  };
  window.__variabilityModulePlaceUi = placeUi;
  placeUi();

  // Palette / hub action (via the shared aht registry, like the story-tools suite).
  try {
    if (window.aht && window.aht.registerAction) {
      window.aht.registerAction({
        id: "variability",
        ico: "✨",
        label: "Variability — more varied wording, less repetition",
        group: "This chat",
        needsThread: true,
        keywords: "variability variety varied repetition repeat repetitive fresh wording diverse erotic intimate phrases characters distinct",
        run: function () { open(); }
      });
    }
  } catch (e) { console.error("[variability] registerAction:", e); }
  // NOTE: intentionally NOT registered via aht.addPromptProvider — getBotReply injects
  // this as its own extendedVariabilityText block (like vulgarity/emoji/moods), so
  // registering here too would send it twice.
})();
