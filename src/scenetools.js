/* src/scenetools.js — the chat's "current scene state".
 *
 * Structured, per-chat "what is true right now": a location, a scene note, and per-character
 * appearance / goal / attention / pressure / social stance. Stored on
 * thread.customData.sceneStateV2 = { location, scene, cast: { [characterId]: {...} },
 * autoManage, updatedAt }. The older freeform thread.customData.sceneState string is still
 * supported (getLegacyText) and is cleared when the structured state is saved.
 *
 * Options: "✨ suggest from conversation" (drafts the fields from the last ~16 messages for you to
 * review) and "🤖 keep it up to date" (after each completed AI turn the note is refreshed
 * automatically, throttled).
 *
 * Public API: window.sceneTools. Loaded eagerly — getPromptBlock runs on every reply.
 */
(function () {
  if (window.__sceneToolsInstalled) return;
  window.__sceneToolsInstalled = true;

  var AUTO_MIN_INTERVAL_MS = 10000;   // never auto-refresh more often than this
  var autoLastAt = {};                // threadId -> timestamp
  var win = null;

  function snack(msg) {
    try {
      if (window.cuSnack) { window.cuSnack(msg); return; }
      if (window.showTopNotification) { window.showTopNotification(msg); return; }
      console.log("[scenetools]", msg);
    } catch (e) { console.log("[scenetools]", msg); }
  }
  function whenReady(fn) {
    if (window.finishedPageLoad && window.db) { try { fn(); } catch (e) { console.error("[scenetools] init:", e); } return; }
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (window.finishedPageLoad && window.db) { clearInterval(iv); try { fn(); } catch (e) { console.error("[scenetools] init:", e); } }
      else if (n > 2400) clearInterval(iv);
    }, 250);
  }
  function str(v) { return v == null ? "" : String(v).trim(); }
  function rosterIds(thread) { return window.aht.rosterIds(thread); }
  async function rosterCharacters(thread) { return window.aht.rosterCharacters(thread); }

  function normalize(thread) {
    var v2 = thread && thread.customData && thread.customData.sceneStateV2;
    if (!v2 || typeof v2 !== "object") return null;
    var cast = {};
    if (v2.cast && typeof v2.cast === "object") {
      Object.keys(v2.cast).forEach(function (k) {
        var row = v2.cast[k] || {};
        var out = {};
        ["appearance", "goal", "attention", "pressure", "stance"].forEach(function (f) {
          var v = str(row[f]);
          if (v) out[f] = v;
        });
        if (Object.keys(out).length) cast[k] = out;
      });
    }
    return {
      location: str(v2.location),
      scene: str(v2.scene),
      cast: cast,
      autoManage: v2.autoManage !== false,
      updatedAt: Number(v2.updatedAt) || 0
    };
  }
  function hasContent(state) {
    if (!state) return false;
    if (state.location || state.scene) return true;
    return Object.keys(state.cast || {}).length > 0;
  }

  function getLegacyText(thread) {
    if (normalize(thread)) return "";   // the structured state supersedes the freeform note
    var s = thread && thread.customData && thread.customData.sceneState;
    return s ? String(s).trim() : "";
  }

  function blockText(state, nameById) {
    var lines = [];
    if (state.location) lines.push("Location: " + state.location);
    if (state.scene) lines.push("Scene: " + state.scene);
    Object.keys(state.cast).forEach(function (id) {
      var row = state.cast[id];
      var name = (nameById && nameById[id]) || ("Character #" + id);
      var bits = [];
      if (row.appearance) bits.push("appearance: " + row.appearance);
      if (row.goal) bits.push("immediate goal: " + row.goal);
      if (row.attention) bits.push("attention: " + row.attention);
      if (row.pressure) bits.push("pressure: " + row.pressure);
      if (row.stance) bits.push("social stance: " + row.stance);
      if (bits.length) lines.push(name + " — " + bits.join("; "));
    });
    return lines.join("\n");
  }

  async function getPromptBlock(thread) {
    try { if (window.aht && window.aht.storyToolsEnabled && !window.aht.storyToolsEnabled()) return null; if (window.aht && !window.aht.blockEnabled("scene")) return null; } catch (e) {}
    var state = normalize(thread);
    var scenarioBlock = null;
    try { scenarioBlock = window.waIndividualScenario && window.waIndividualScenario.promptBlock ? window.waIndividualScenario.promptBlock(thread) : null; } catch (e) {}
    if (!hasContent(state) && !scenarioBlock) return null;
    var out = "";
    if (hasContent(state)) {
      var chars = await rosterCharacters(thread);
      var nameById = {};
      chars.forEach(function (c) { nameById[c.id] = c.name; });
      out = "<current_scene_state note=\"what is true right now in this scene; keep it consistent, don't mention this note\">\n" +
        blockText(state, nameById) + "\n</current_scene_state>";
    }
    if (scenarioBlock) out = (out ? out + "\n" : "") + scenarioBlock;
    return out || null;
  }

  /* ------------------------------------------------------------------ AI drafting */

  function desiredFields(chars) {
    var out = ["LOCATION", "SCENE"];
    chars.forEach(function (c) { out.push(c.name); });
    return out;
  }
  function buildPrompt(chars, recent, currentText) {
    var names = chars.map(function (c) { return c.name; }).join(", ");
    var lines = [
      "Here is the recent conversation:",
      "",
      recent,
      "",
      "The characters in this scene are: " + names + "."
    ];
    if (currentText) {
      lines.push("", "Here is the current scene state note that needs updating:", "", currentText);
    }
    lines.push(
      "",
      ">>> TASK: Write the CURRENT SCENE STATE — a concise snapshot of what is true right now, based only on the conversation above" +
      (currentText ? " (updating the note above; drop anything the conversation no longer supports)" : "") + ". " +
      "Reply with exactly these lines, in this exact order and format, one per line, nothing else:",
      "LOCATION: <where we are, a few words, or 'unclear'>",
      "SCENE: <1-2 sentences: what is happening right now>",
      "Then one line per character, in this exact format:",
      "<name> APPEARANCE: <their current look/clothing/condition right now>",
      "<name> GOAL: <what they want in this immediate moment>",
      "<name> ATTENTION: <what they are focused on right now>",
      "<name> PRESSURE: <what is weighing on them right now, or 'none'>",
      "<name> STANCE: <their interpersonal stance toward the others right now>",
      "Use only these exact character names: " + names + ". Keep every value under 15 words. Never invent events that didn't happen."
    );
    return lines.join("\n");
  }

  function parseDraft(text, chars) {
    var state = { location: "", scene: "", cast: {}, autoManage: true, updatedAt: Date.now() };
    var byName = {};
    chars.forEach(function (c) { byName[String(c.name).toLowerCase()] = c.id; });
    var fieldMap = { appearance: "appearance", goal: "goal", attention: "attention", pressure: "pressure", stance: "stance" };
    String(text || "").split(/\n+/).forEach(function (line) {
      var m = /^\s*[-*\u2022]?\s*(.+?)\s*(?::|\u2014|\u2013|-)\s*(.+)$/.exec(line);
      if (!m) return;
      var label = m[1].trim();
      var value = m[2].trim();
      var upper = label.toUpperCase();
      if (upper === "LOCATION") { state.location = value; return; }
      if (upper === "SCENE") { state.scene = value; return; }
      var fieldMatch = /^(.*?)\s+(APPEARANCE|GOAL|ATTENTION|PRESSURE|STANCE)$/i.exec(label);
      if (!fieldMatch) return;
      var name = fieldMatch[1].trim().toLowerCase();
      var field = fieldMap[fieldMatch[2].toLowerCase()];
      var id = byName[name];
      if (id == null) {
        Object.keys(byName).forEach(function (k) { if (id == null && (k.indexOf(name) === 0 || name.indexOf(k) === 0)) id = byName[k]; });
      }
      if (id == null) return;
      if (!state.cast[id]) state.cast[id] = {};
      if (/^(none|n\/a|nothing|unclear)$/i.test(value)) return;
      state.cast[id][field] = value;
    });
    return state;
  }

  async function recentConversationText(thread, limit) {
    var msgs = await window.db.messages.where("threadId").equals(thread.id).toArray().catch(function () { return []; });
    msgs.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return msgs.slice(-(limit || 16)).map(function (m) {
      var who = m.name || (m.characterId === -1 ? "user" : m.characterId === -2 ? "system" : "character");
      return "[" + who + "]: " + String(m.message || m.content || "").replace(/\s+/g, " ").slice(0, 800);
    }).join("\n\n");
  }

  async function draftState(thread, currentText) {
    var chars = await rosterCharacters(thread);
    if (!chars.length) return null;
    var recent = await recentConversationText(thread, 16);
    if (!recent) return null;
    var res = await window.root.aiTextPlugin({ instruction: buildPrompt(chars, recent, currentText || ""), maxTokens: 600 });
    var txt = (res && (res.text || res.message)) || "";
    if (!txt) return null;
    return parseDraft(txt, chars);
  }

  /* ------------------------------------------------------------------ auto-managed refresh */

  async function autoRefresh(threadId) {
    try {
      var thread = await window.db.threads.get(threadId).catch(function () { return null; });
      if (!thread) return;
      var state = normalize(thread);
      if (!state || !state.autoManage) return;
      var now = Date.now();
      if (autoLastAt[threadId] && now - autoLastAt[threadId] < AUTO_MIN_INTERVAL_MS) return;
      autoLastAt[threadId] = now;
      var chars = await rosterCharacters(thread);
      var nameById = {};
      chars.forEach(function (c) { nameById[c.id] = c.name; });
      var draft = await draftState(thread, blockText(state, nameById));
      if (!draft) return;
      draft.autoManage = true;
      var cd = thread.customData || {};
      cd.sceneStateV2 = draft;
      delete cd.sceneState;
      await window.db.threads.update(threadId, { customData: cd });
    } catch (e) { console.error("[scenetools] auto refresh:", e); }
  }

  function onReplyCompleted(info) {
    try {
      if (!info || info.threadId == null) return;
      autoRefresh(info.threadId); // automatic for every thread, viewed or background (throttled inside)
    } catch (e) { console.error("[scenetools] onReplyCompleted:", e); }
  }

  /* ------------------------------------------------------------------ editor UI */

  function field(label, id, value, opts) {
    opts = opts || {};
    var tag = opts.rows ? '<textarea id="' + id + '" rows="' + opts.rows + '" style="width:100%; box-sizing:border-box;">' + esc(value) + '</textarea>'
      : '<input id="' + id + '" type="text" value="' + esc(value) + '" style="width:100%; box-sizing:border-box;">';
    return '<label style="display:block; font-size:85%; margin:0.35rem 0 0.1rem;">' + label + '</label>' + tag;
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch];
    });
  }

  async function openEditor() {
    var threadId = window.activeThreadId;
    if (threadId == null) { snack("Open a chat first."); return; }
    var thread = await window.db.threads.get(threadId);
    var state = normalize(thread) || { location: "", scene: "", cast: {}, autoManage: true, updatedAt: 0 };
    var legacy = (thread.customData && thread.customData.sceneState) ? String(thread.customData.sceneState) : "";
    var chars = await rosterCharacters(thread);

    if (!win) {
      win = window.createFloatingWindow({
        header: "🎬 current scene state",
        initialWidth: Math.min(560, Math.max(300, window.innerWidth - 24)),
        initialHeight: Math.min(700, Math.max(380, window.innerHeight - 60)),
        closeButtonAction: "hide"
      });
      win.bodyEl.style.padding = "0.6rem";
      win.bodyEl.style.textAlign = "left";
    }

    var castRows = chars.map(function (c) {
      var row = state.cast[c.id] || {};
      return '<div style="border:1px solid var(--border-color,#ccc); border-radius:8px; padding:0.45rem; margin-bottom:0.5rem;">' +
        '<b style="font-size:90%;">' + esc(c.name) + '</b>' +
        field("appearance", "ssApp_" + c.id, row.appearance || "") +
        field("immediate goal", "ssGoal_" + c.id, row.goal || "") +
        field("attention", "ssAtt_" + c.id, row.attention || "") +
        field("pressure", "ssPres_" + c.id, row.pressure || "") +
        field("social stance", "ssStance_" + c.id, row.stance || "") +
        '</div>';
    }).join("");

    win.bodyEl.innerHTML =
      '<p style="margin-top:0; font-size:82%; opacity:0.75;">A manual snapshot of what is true <b>right now</b> — where you are, what is happening, and how each character currently appears and feels. The AI keeps it in mind for every reply.</p>' +
      (legacy ? '<div style="font-size:80%; opacity:0.7; margin-bottom:0.4rem; border-left:3px solid #d08770; padding-left:0.4rem;">An older freeform note exists for this chat: “' + esc(legacy.slice(0, 160)) + (legacy.length > 160 ? "…" : "") + '” — saving here replaces it.</div>' : "") +
      field("location", "ssLocation", state.location) +
      field("scene", "ssScene", state.scene, { rows: 3 }) +
      '<div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin:0.5rem 0;">' +
      '<button id="ssSuggest" style="max-width:max-content;">✨ suggest from conversation</button>' +
      '<label style="display:flex; gap:0.35rem; align-items:center; font-size:85%;"><input type="checkbox" id="ssAuto"' + (state.autoManage ? " checked" : "") + '> 🤖 keep it up to date automatically</label>' +
      '</div>' +
      castRows +
      '<div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-top:0.5rem;">' +
      '<button id="ssSave" style="max-width:max-content;">save</button>' +
      '<button id="ssClear" style="max-width:max-content;">clear</button>' +
      '</div>';

    function readForm() {
      var out = { location: str(win.bodyEl.querySelector("#ssLocation").value), scene: str(win.bodyEl.querySelector("#ssScene").value), cast: {}, autoManage: win.bodyEl.querySelector("#ssAuto").checked, updatedAt: Date.now() };
      chars.forEach(function (c) {
        var row = {};
        var map = { appearance: "#ssApp_", goal: "#ssGoal_", attention: "#ssAtt_", pressure: "#ssPres_", stance: "#ssStance_" };
        Object.keys(map).forEach(function (f) {
          var el = win.bodyEl.querySelector(map[f] + c.id);
          var v = el ? str(el.value) : "";
          if (v) row[f] = v;
        });
        if (Object.keys(row).length) out.cast[c.id] = row;
      });
      return out;
    }
    function fillForm(draft) {
      win.bodyEl.querySelector("#ssLocation").value = draft.location || "";
      win.bodyEl.querySelector("#ssScene").value = draft.scene || "";
      chars.forEach(function (c) {
        var row = draft.cast[c.id] || {};
        ["App:appearance", "Goal:goal", "Att:attention", "Pres:pressure", "Stance:stance"].forEach(function (pair) {
          var parts = pair.split(":");
          var el = win.bodyEl.querySelector("#ss" + parts[0] + "_" + c.id);
          if (el) el.value = row[parts[1]] || "";
        });
      });
    }

    win.bodyEl.querySelector("#ssSuggest").addEventListener("click", async function () {
      var btn = this;
      var old = btn.textContent;
      btn.disabled = true;
      btn.textContent = "⏳ reading the chat…";
      try {
        var draft = await draftState(thread, "");
        if (!draft) { snack("Couldn't draft a scene state from this chat."); return; }
        draft.autoManage = win.bodyEl.querySelector("#ssAuto").checked;
        fillForm(draft);
        snack("Draft filled in — review it, then save.");
      } catch (e) {
        console.error("[scenetools] suggest:", e);
        snack("Suggestion failed — see the console.");
      } finally { btn.disabled = false; btn.textContent = old; }
    });
    win.bodyEl.querySelector("#ssSave").addEventListener("click", async function () {
      var t = await window.db.threads.get(threadId);
      var cd = t.customData || {};
      var form = readForm();
      if (form.location || form.scene || Object.keys(form.cast).length) cd.sceneStateV2 = form;
      else delete cd.sceneStateV2;
      delete cd.sceneState;
      await window.db.threads.update(threadId, { customData: cd });
      snack("Scene state saved.");
      win.hide();
    });
    win.bodyEl.querySelector("#ssClear").addEventListener("click", async function () {
      if (!window.confirm("Clear the current scene state for this chat?")) return;
      var t = await window.db.threads.get(threadId);
      var cd = t.customData || {};
      delete cd.sceneStateV2;
      delete cd.sceneState;
      await window.db.threads.update(threadId, { customData: cd });
      snack("Scene state cleared.");
      win.hide();
    });

    win.show();
  }

  window.sceneTools = {
    getPromptBlock: getPromptBlock,
    getLegacyText: getLegacyText,
    openEditor: openEditor,
    onReplyCompleted: onReplyCompleted,
    parseDraft: parseDraft,
    normalize: normalize
  };

  whenReady(function () {
    var btn = document.getElementById("sceneStateButton");
    if (btn) {
      btn.addEventListener("click", function (e) {
        // take over from the legacy freeform editor once this module is loaded
        e.stopImmediatePropagation();
        openEditor();
      }, true);
    }
    setInterval(function () {
      if (document.hidden) return;
      var b = document.getElementById("sceneStateButton");
      if (b && b.dataset.ssBound !== "1") {
        b.dataset.ssBound = "1";
        b.addEventListener("click", function (e) { e.stopImmediatePropagation(); openEditor(); }, true);
      }
    }, 2000);
  });
})();
