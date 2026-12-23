/* src/appextras.js — quality-of-life additions.
 *
 * Every entry point lives in one of the app's TWO menus — the per-chat ⚒️ options pop-up
 * (src/appmenu.js files these buttons under their section) or the ☰ "All options & features"
 * hub / command palette. Nothing here adds a loose button of its own:
 *   • 🔔 reply sound — a chime when an AI reply finishes (tone / volume / on-off window);
 *   • 🌐 response language — per chat, plus the default for chats that don't set one;
 *   • ➕ add several characters to this chat at once;
 *   • ⤒ / ⤓ jump to the start / to the newest message;
 *   • 📚 batch character-card import (several JSON / PNG / persona .md files at once);
 *   • 📊 this generator's stats (views / last updated), shown in the ☰ hub's footer.
 * Public API: window.appExtras. Loaded eagerly (cheap), UI installs after the app boots.
 */
(function () {
  if (window.__appExtrasInstalled) return;
  window.__appExtrasInstalled = true;

  var SOUND_KEY = "bbt.replySound";
  var TONES = [
    { id: "chime", label: "Soft chime", notes: [[880, 0], [1174, 0.12]] },
    { id: "bell", label: "Bright bell", notes: [[1568, 0], [2093, 0.09]] },
    { id: "pop", label: "Muted pop", notes: [[520, 0]] },
    { id: "marimba", label: "Marimba", notes: [[659, 0], [988, 0.1], [1319, 0.2]] },
    { id: "deep", label: "Deep tone", notes: [[196, 0], [294, 0.14]] },
    { id: "none", label: "Silent", notes: [] }
  ];
  var soundCfg = { enabled: true, tone: "chime", volume: 0.45 };
  try { var raw = localStorage.getItem(SOUND_KEY); if (raw) Object.assign(soundCfg, JSON.parse(raw)); } catch (e) {}
  function saveSoundCfg() { try { localStorage.setItem(SOUND_KEY, JSON.stringify(soundCfg)); } catch (e) {} }

  var audioCtx = null;
  function ctx() {
    if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(function () {});
    return audioCtx;
  }
  function playTone(toneId) {
    var tone = TONES.filter(function (t) { return t.id === toneId; })[0] || TONES[0];
    if (!tone.notes.length || !soundCfg.enabled) return;
    var ac = ctx();
    if (!ac) return;
    var now = ac.currentTime;
    tone.notes.forEach(function (n) {
      var osc = ac.createOscillator();
      var gain = ac.createGain();
      osc.type = "sine";
      osc.frequency.value = n[0];
      var t0 = now + n[1];
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, soundCfg.volume), t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
      osc.connect(gain).connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + 0.55);
    });
  }

  /* ------------------------------------------------------------------ reply-finished sound */

  function installReplySoundObserver() {
    var notifier = document.getElementById("statusNotifier");
    if (!notifier || notifier.dataset.bbtSound === "1") return;
    notifier.dataset.bbtSound = "1";
    var turnInProgress = false;
    new MutationObserver(function () {
      var hasContent = notifier.textContent.trim().length > 0;
      if (hasContent) { turnInProgress = true; return; }
      if (!turnInProgress) return;
      turnInProgress = false;
      // the app's own notifications (src/powerpack.js) already chime + raise an OS notification while the
      // page is hidden, so only play here when the user can actually see the chat.
      if (document.hidden) return;
      playTone(soundCfg.tone);
    }).observe(notifier, { childList: true, subtree: true, characterData: true });
  }

  var soundWin = null;
  function openSoundSettings() {
    if (!soundWin) {
      soundWin = window.createFloatingWindow({ header: "🔔 reply sound", initialWidth: Math.min(420, Math.max(280, window.innerWidth - 24)), initialHeight: 320, closeButtonAction: "hide" });
      soundWin.bodyEl.style.padding = "0.6rem";
      soundWin.bodyEl.style.textAlign = "left";
    }
    soundWin.bodyEl.innerHTML =
      '<p style="margin-top:0; font-size:85%; opacity:0.78;">A short sound when an AI reply finishes generating. (While the tab is in the background, the app\u2019s own reply notification already plays a chime and raises a desktop notification, so this one stays quiet.)</p>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; margin:0.4rem 0;"><input type="checkbox" id="bbtSoundOn"' + (soundCfg.enabled ? " checked" : "") + '> play a sound when a reply finishes</label>' +
      '<label style="display:block; font-size:88%; margin:0.4rem 0 0.15rem;">Sound</label>' +
      '<select id="bbtSoundTone" style="width:100%; box-sizing:border-box;">' + TONES.map(function (t) { return '<option value="' + t.id + '"' + (soundCfg.tone === t.id ? " selected" : "") + '>' + t.label + '</option>'; }).join("") + '</select>' +
      '<label style="display:block; font-size:88%; margin:0.5rem 0 0.15rem;">Volume</label>' +
      '<input type="range" id="bbtSoundVol" min="0" max="1" step="0.05" value="' + soundCfg.volume + '" style="width:100%;">' +
      '<div style="display:flex; gap:0.4rem; margin-top:0.6rem;"><button id="bbtSoundPreview" style="max-width:max-content;">🔊 preview</button></div>';
    var on = soundWin.bodyEl.querySelector("#bbtSoundOn");
    var tone = soundWin.bodyEl.querySelector("#bbtSoundTone");
    var vol = soundWin.bodyEl.querySelector("#bbtSoundVol");
    on.addEventListener("change", function () { soundCfg.enabled = on.checked; saveSoundCfg(); });
    tone.addEventListener("change", function () { soundCfg.tone = tone.value; saveSoundCfg(); playTone(soundCfg.tone); });
    vol.addEventListener("input", function () { soundCfg.volume = Number(vol.value); saveSoundCfg(); });
    soundWin.bodyEl.querySelector("#bbtSoundPreview").addEventListener("click", function () {
      var was = soundCfg.enabled;
      soundCfg.enabled = true;
      playTone(soundCfg.tone);
      soundCfg.enabled = was;
    });
    soundWin.show();
  }

  /* ------------------------------------------------ ⚒️ options-menu entry points */

  /* Every chat-scoped control belongs in the chat's own ⚒️ options pop-up — the mood, theme and
     emoji modules put their launchers there too, and it's the menu the app's own "edit this chat"
     / "add character" / "reply as" buttons live in. So the per-chat features this file adds are
     surfaced there (src/appmenu.js groups whatever buttons it finds by id, so they pick up their
     section automatically) instead of as loose buttons in the feed's quick-buttons strip. */
  function byId(id) { return document.getElementById(id); }
  function jumpTop() { var f = byId("messageFeed"); if (f) f.scrollTo({ top: 0, behavior: "smooth" }); }
  function jumpBottom() { var f = byId("messageFeed"); if (f) f.scrollTo({ top: f.scrollHeight, behavior: "smooth" }); }

  function ensureThreadOptionsButtons() {
    var pop = byId("threadOptionsPopup");
    if (!pop) return;
    /* An earlier revision parked ⤒/⤓ in the feed's quick-buttons strip and the stats line under
       the left menu — sweep any copy left behind by that version away. */
    ["bbtTopBtn", "bbtBottomBtn", "bbtSidebarStats"].forEach(function (id) {
      var stray = byId(id);
      if (stray && stray.parentElement) stray.parentElement.removeChild(stray);
    });
    var defs = [
      { id: "bbtResponseLanguageOptsBtn", ico: "🌐", label: "response language…", title: "Choose what language the AI writes this chat's replies in (and the default for chats that don't set one).", fn: openResponseLanguageEditor },
      { id: "bbtMultiAddOptsBtn", ico: "➕", label: "add several characters…", title: "Tick the characters to bring into this chat — they all join at once.", fn: openMultiAddCharacters },
      { id: "bbtJumpTopOptsBtn", ico: "⤒", label: "jump to start", title: "Scroll to the very first message of this chat.", fn: jumpTop },
      { id: "bbtJumpBottomOptsBtn", ico: "⤓", label: "jump to newest", title: "Scroll to the newest message.", fn: jumpBottom }
    ];
    var prev = byId("emojiModuleOptsBtn");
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
        btn.addEventListener("click", function () {
          try { window.hideEl(pop); } catch (e) {}
          try { d.fn(); } catch (e) { console.error("[appextras]", e); }
        });
      }
      btn.title = d.title;
      if (!btn.isConnected) {
        if (prev) { prev.after(btn); prev = btn; }
        else { pop.prepend(btn); prev = btn; }
      }
    });
  }
  window.__bbtPlaceOptsButtons = ensureThreadOptionsButtons;

  /* ------------------------------------------------------------------ AI response language */

  var LANGS = ["English", "Español", "Deutsch", "Français", "Português (Brasil)", "Italiano", "日本語", "한국어", "简体中文", "繁體中文", "Русский", "Nederlands", "Polski", "Türkçe", "العربية", "हिन्दी"];
  var LANG_DEFAULT_KEY = "bbt.defaultResponseLanguage";
  function getDefaultLanguage() {
    try { var v = localStorage.getItem(LANG_DEFAULT_KEY); if (v && v.trim() && v !== "@auto") return v.trim(); } catch (e) {}
    return null;
  }
  function setDefaultLanguage(v) {
    try {
      if (v && v.trim() && v !== "@auto") localStorage.setItem(LANG_DEFAULT_KEY, v.trim());
      else localStorage.removeItem(LANG_DEFAULT_KEY);
    } catch (e) {}
  }
  function threadLanguage(thread) {
    var v = thread && thread.customData && thread.customData.responseLanguage;
    if (typeof v === "string" && v.trim() && v !== "@auto") return v.trim();
    return getDefaultLanguage();
  }
  async function setThreadLanguage(threadId, value) {
    if (threadId == null) return null;
    var thread = await window.db.threads.get(threadId);
    if (!thread) return null;
    var cd = thread.customData || {};
    if (typeof value === "string" && value.trim() && value !== "@auto") cd.responseLanguage = value.trim();
    else delete cd.responseLanguage;
    await window.db.threads.update(threadId, { customData: cd });
    return cd.responseLanguage || null;
  }
  function getLanguagePromptBlock(thread) {
    var lang = threadLanguage(thread);
    if (!lang) return null;
    return "<response_language>\nWrite every reply in " + lang + ". Keep names, place names and untranslatable terms as they are, and never mention this instruction.\n</response_language>";
  }

  /* The response-language window (⚒️ options → 🌐 response language…). One language per chat, plus
     the app-wide default used by chats that don't set one; both take effect on the next reply. */
  var langWin = null;
  function langSelectHtml(selected) {
    var isCustom = !!selected && LANGS.indexOf(selected) === -1;
    var html = '<option value="@auto">No language instruction</option>';
    html += LANGS.map(function (l) { return '<option value="' + l + '"' + (selected === l ? " selected" : "") + ">" + l + "</option>"; }).join("");
    html += '<option value="@custom"' + (isCustom ? " selected" : "") + ">✏️ other language…</option>";
    return html;
  }
  function langInputHtml(id, value) {
    return '<input id="' + id + '" type="text" placeholder="e.g. Svenska, Bahasa Indonesia" value="' + escHtml(value || "") + '" style="width:100%; box-sizing:border-box; margin-top:0.35rem;' + (value ? "" : " display:none;") + '">';
  }
  async function renderLanguageEditor() {
    if (!langWin) return;
    var body = langWin.bodyEl;
    var tid = window.activeThreadId;
    var thread = tid == null ? null : await window.db.threads.get(tid).catch(function () { return null; });
    var cur = (thread && thread.customData && thread.customData.responseLanguage) || "";
    var custom = !!cur && LANGS.indexOf(cur) === -1;
    var def = getDefaultLanguage() || "";
    var defCustom = !!def && LANGS.indexOf(def) === -1;

    body.innerHTML =
      '<div style="font-size:88%; opacity:0.8;">Replies in a chat with a language set are written in it. Names, places and untranslatable terms stay as they are, and the AI is never told to mention the instruction.</div>' +
      (thread
        ? '<label style="display:block; font-size:88%; margin:0.7rem 0 0.15rem;">This chat</label>' +
          '<select id="bbtLangChat" style="width:100%; box-sizing:border-box;">' + langSelectHtml(cur) + "</select>" +
          langInputHtml("bbtLangChatCustom", custom ? cur : "")
        : '<div style="margin:0.7rem 0; font-size:85%; opacity:0.7;">Open a chat to set its language — the option below is the app-wide default.</div>') +
      '<label style="display:block; font-size:88%; margin:0.7rem 0 0.15rem;">Default for chats that don’t set one</label>' +
      '<select id="bbtLangDefault" style="width:100%; box-sizing:border-box;">' + langSelectHtml(def) + "</select>" +
      langInputHtml("bbtLangDefaultCustom", defCustom ? def : "") +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.7rem;">The chat\'s own language travels with the chat (an exported backup keeps it); the default is remembered on this device. Nothing changes until the AI writes its next reply.</div>';

    function commitChat(value) {
      setThreadLanguage(thread.id, value.trim()).then(function () {
        snack(value.trim() ? "The AI will write this chat's replies in " + value.trim() + "." : "This chat follows the default response language again.");
        renderLanguageEditor();
      });
    }
    function wire() {
      var chatSel = byId("bbtLangChat");
      if (chatSel) {
        var chatInput = byId("bbtLangChatCustom");
        chatSel.addEventListener("change", function () {
          if (chatSel.value === "@custom") { if (chatInput) { chatInput.style.display = ""; chatInput.focus(); } return; }
          commitChat(chatSel.value === "@auto" ? "" : chatSel.value);
        });
        if (chatInput) {
          chatInput.addEventListener("change", function () { commitChat(chatInput.value); });
          chatInput.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); commitChat(chatInput.value); } });
        }
      }
      var defSel = byId("bbtLangDefault");
      var defInput = byId("bbtLangDefaultCustom");
      var commitDefault = function () {
        setDefaultLanguage(defInput.value.trim());
        snack(defInput.value.trim() ? "New chats will write their replies in " + defInput.value.trim() + "." : "Default response language cleared.");
        renderLanguageEditor();
      };
      if (defSel && defInput) {
        defSel.addEventListener("change", function () {
          if (defSel.value === "@custom") { defInput.style.display = ""; defInput.focus(); return; }
          setDefaultLanguage(defSel.value);
          snack(defSel.value === "@auto" ? "Default response language cleared." : "New chats will write their replies in " + defSel.value + ".");
          renderLanguageEditor();
        });
        defInput.addEventListener("change", commitDefault);
        defInput.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); commitDefault(); } });
      }
    }
    wire();
  }
  function openResponseLanguageEditor() {
    if (!langWin) {
      langWin = window.createFloatingWindow({ header: "🌐 response language", initialWidth: Math.min(460, Math.max(280, window.innerWidth - 24)), initialHeight: 380, closeButtonAction: "hide" });
      langWin.bodyEl.style.padding = "0.6rem";
      langWin.bodyEl.style.textAlign = "left";
    }
    // EDIT(wa): if this window was grabbed inline and left in a detached
    // subtree, re-attach it first so byId() wiring finds its controls.
    if (langWin.ctn && document.body && !document.body.contains(langWin.ctn)) document.body.appendChild(langWin.ctn);
    renderLanguageEditor();
    langWin.show();
  }

  /* ------------------------------------------------------------------ batch character-card import */

  function txtFromPng(buffer) {
    // Scan PNG chunks for a tEXt/iTXt "chara"/"ccv3" payload (Tavern/SillyTavern cards embed base64 JSON).
    var view = new DataView(buffer);
    if (view.byteLength < 8) return null;
    var sig = [137, 80, 78, 71, 13, 10, 26, 10];
    for (var i = 0; i < 8; i++) if (view.getUint8(i) !== sig[i]) return null;
    var off = 8;
    var decoder = new TextDecoder("utf-8");
    while (off + 8 <= view.byteLength) {
      var len = view.getUint32(off);
      var type = decoder.decode(new Uint8Array(buffer, off + 4, 4));
      if (len > view.byteLength) return null;
      if (type === "tEXt" || type === "iTXt") {
        var data = new Uint8Array(buffer, off + 8, len);
        var text = decoder.decode(data);
        var m = /^(chara|ccv3)\u0000?([\s\S]*)$/.exec(text);
        var payload = null;
        if (m) payload = m[2];
        else {
          var idx = text.indexOf("\u0000");
          if (idx !== -1 && /^(chara|ccv3)$/i.test(text.slice(0, idx))) payload = text.slice(idx + 1);
          else if (/^[A-Za-z0-9+/=\s]{40,}$/.test(text)) payload = text;
        }
        if (payload) {
          try {
            var raw = payload.replace(/^[\s\S]*?\u0000/, "");
            var b64 = atob(raw.replace(/\s+/g, ""));
            var bytes = new Uint8Array(b64.length);
            for (var j = 0; j < b64.length; j++) bytes[j] = b64.charCodeAt(j);
            return decoder.decode(bytes);
          } catch (e) { /* try the next chunk */ }
        }
      }
      if (type === "IEND") break;
      off += 12 + len;
    }
    return null;
  }

  function pickCardObject(card) {
    // Tavern v2/v3 wrap the real data in `data`; persona backups in `fields`.
    if (!card || typeof card !== "object") return null;
    if (card.data && typeof card.data === "object") return card.data;
    if (card.fields && typeof card.fields === "object") return card.fields;
    if (card.character && typeof card.character === "object") return card.character;
    return card;
  }

  function characterFromCardObject(card) {
    var d = pickCardObject(card);
    if (!d) return null;
    var name = d.name || d.char_name || d.charName || d.character_name;
    if (!name) return null;
    var first = d.first_mes || d.firstMessage || d.greeting || d.char_greeting || "";
    var example = d.mes_example || d.example_dialogue || d.exampleDialogue || d.char_persona || "";
    var instruction = [d.description || d.char_persona || "", d.personality ? "\n\nPersonality: " + d.personality : "", d.scenario ? "\n\nScenario: " + d.scenario : ""].join("");
    var reminder = d.post_history_instructions || d.system_prompt || "";
    var avatarUrl = d.avatar || d.avatar_url || "";
    if (avatarUrl && !/^(https?:|data:)/.test(avatarUrl)) avatarUrl = "";
    var char = {
      name: String(name).trim().slice(0, 120),
      roleInstruction: String(instruction || "").trim(),
      reminderMessage: String(reminder || "").trim(),
      initialMessages: first ? [{ author: "ai", content: String(first) }] : [],
      exampleDialogs: example ? String(example) : undefined,
      avatar: avatarUrl ? { url: avatarUrl } : {},
      loreBookUrls: [],
      customData: {},
      lastMessageTime: Date.now()
    };
    return char;
  }

  function characterFromPersonaMarkdown(text) {
    var lines = String(text).split(/\r?\n/);
    var name = null;
    var sections = {};
    var current = null;
    var buf = [];
    var flush = function () { if (current) sections[current] = buf.join("\n").trim(); current = null; buf = []; };
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var h1 = /^#\s+(.+?)\s*$/.exec(line);
      var h2 = /^##\s+(.+?)\s*:?\s*$/.exec(line);
      if (h1 && name === null) { name = h1[1]; continue; }
      if (h2) { flush(); current = h2[1].trim(); continue; }
      buf.push(line);
    }
    flush();
    if (!name) return null;
    var get = function (keys) {
      for (var k in sections) {
        for (var j = 0; j < keys.length; j++) if (k.toLowerCase().indexOf(keys[j]) !== -1) return sections[k];
      }
      return "";
    };
    return {
      name: name,
      roleInstruction: get(["description", "personality", "instruction", "role"]),
      reminderMessage: get(["reminder"]),
      exampleDialogs: get(["example"]),
      loreBookUrls: [],
      avatar: {},
      customData: {},
      lastMessageTime: Date.now()
    };
  }

  async function parseCardFile(file) {
    var name = (file.name || "").toLowerCase();
    if (name.endsWith(".png") || (file.type || "").indexOf("image/png") !== -1) {
      var buf = await file.arrayBuffer();
      var json = txtFromPng(buf);
      if (!json) return { error: "no embedded character data (not a character card PNG)" };
      var parsed = JSON.parse(json);
      var c = characterFromCardObject(parsed);
      return c ? { character: c } : { error: "embedded data had no character name" };
    }
    var text = await file.text();
    if (/^[\[{]/.test(text.trim())) {
      var obj = JSON.parse(text);
      if (Array.isArray(obj)) {
        var arr = obj.map(characterFromCardObject).filter(Boolean);
        return arr.length ? { characters: arr } : { error: "JSON array had no recognisable characters" };
      }
      var one = characterFromCardObject(obj);
      return one ? { character: one } : { error: "JSON had no recognisable character fields" };
    }
    var md = characterFromPersonaMarkdown(text);
    return md ? { character: md } : { error: "no character fields found in the text" };
  }

  function openBatchImport() {
    var input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".json,.png,.md,.txt,application/json,image/png,text/plain,text/markdown";
    input.style.display = "none";
    input.addEventListener("change", async function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.remove();
      if (!files.length) return;
      var win = window.createFloatingWindow({ header: "📚 importing character cards", initialWidth: Math.min(560, Math.max(300, window.innerWidth - 24)), initialHeight: Math.min(560, Math.max(300, window.innerHeight - 60)), closeButtonAction: "hide" });
      win.bodyEl.style.padding = "0.6rem";
      win.bodyEl.style.textAlign = "left";
      var log = [];
      var render = function () {
        win.bodyEl.innerHTML = '<p style="margin-top:0; font-size:85%;">Reading ' + files.length + ' file' + (files.length === 1 ? "" : "s") + '…</p>' +
          log.map(function (r) {
            var ico = r.ok ? "✅" : "⚠️";
            return '<div style="font-size:85%; margin:0.25rem 0; border-left:3px solid ' + (r.ok ? "#2f9e63" : "#d08770") + '; padding-left:0.5rem;">' + ico + " <b>" + escHtml(r.file) + "</b> — " + escHtml(r.detail) + "</div>";
          }).join("");
      };
      win.show();
      var imported = 0, skipped = 0, failed = 0;
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        try {
          var res = await parseCardFile(f);
          var chars = res.characters || (res.character ? [res.character] : []);
          if (!chars.length) { failed++; log.push({ file: f.name, ok: false, detail: "failed: " + (res.error || "unreadable") }); render(); continue; }
          var names = [];
          for (var j = 0; j < chars.length; j++) {
            var ch = chars[j];
            ch.creationTime = Date.now();
            var newCharId = await window.db.characters.add(ch);
            try{ if(window.waSeedCharacterAtAdd) window.waSeedCharacterAtAdd(newCharId, "individual").catch(function(){}); }catch(e){}
            names.push(ch.name);
            imported++;
          }
          log.push({ file: f.name, ok: true, detail: "imported " + names.join(", ") });
        } catch (e) {
          failed++;
          log.push({ file: f.name, ok: false, detail: "failed: " + (e && e.message ? e.message : e) });
        }
        render();
      }
      log.push({ file: "—", ok: failed === 0, detail: imported + " character" + (imported === 1 ? "" : "s") + " imported · " + skipped + " skipped · " + failed + " failed" });
      render();
      try { if (window.renderCharacterList) await window.renderCharacterList(); } catch (e) {}
      try { if (window.cuSnack) window.cuSnack("Imported " + imported + " character" + (imported === 1 ? "" : "s") + " from cards."); } catch (e) {}
    });
    document.body.appendChild(input);
    input.click();
  }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]; });
  }

  /* ------------------------------------------------------------------ add several characters at once */

  async function openMultiAddCharacters() {
    var tid = window.activeThreadId;
    if (tid == null) { snack("Open a chat first."); return; }
    var thread = await window.db.threads.get(tid);
    var all = (await window.db.characters.toArray()).filter(function (c) {
    // Attached sub-characters live only on their parent (see tempchars) — never offered here.
    return c && c.attachedToCharacterId == null;
  }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    var hostId = thread.characterId;
    var inChat = window.getThreadEffectiveRosterIds ? window.getThreadEffectiveRosterIds(thread) : [thread.characterId];
    var win = window.createFloatingWindow({ header: "➕ add characters to this chat", initialWidth: Math.min(520, Math.max(300, window.innerWidth - 24)), initialHeight: Math.min(620, Math.max(320, window.innerHeight - 60)), closeButtonAction: "hide" });
    win.bodyEl.style.padding = "0.6rem";
    win.bodyEl.style.textAlign = "left";
    win.bodyEl.innerHTML =
      '<p style="margin-top:0; font-size:85%; opacity:0.78;">Tick the characters to add — they\u2019ll all join this chat at once. (New characters can be created from the character list.)</p>' +
      '<input id="maSearch" type="search" placeholder="search by name…" style="width:100%; box-sizing:border-box; margin-bottom:0.4rem;">' +
      '<div id="maList" style="max-height:60vh; overflow:auto;"></div>' +
      '<div style="display:flex; gap:0.4rem; margin-top:0.5rem; align-items:center;"><button id="maAdd" style="max-width:max-content;">add selected</button><span id="maCount" style="font-size:82%; opacity:0.7;"></span></div>';
    var list = win.bodyEl.querySelector("#maList");
    var renderList = function (q) {
      var query = (q || "").trim().toLowerCase();
      list.innerHTML = all.filter(function (c) { return !query || String(c.name).toLowerCase().indexOf(query) !== -1; }).map(function (c) {
        var already = inChat.indexOf(c.id) !== -1;
        return '<label style="display:flex; gap:0.45rem; align-items:center; padding:0.25rem 0.3rem; font-size:88%; opacity:' + (already ? "0.5" : "1") + ';">' +
          '<input type="checkbox" class="maChk" data-id="' + c.id + '"' + (already ? " disabled" : "") + '>' +
          (c.avatar && c.avatar.url ? (window.isVideoAvatarUrl && window.isVideoAvatarUrl(c.avatar.url) ? '<span style="width:1.2rem;height:1.2rem;border-radius:50%;overflow:hidden;flex-shrink:0;display:inline-block;"><video src="' + c.avatar.url.replace(/"/g, "") + '" autoplay loop muted playsinline style="width:100%;height:100%;object-fit:cover;display:block;"></video></span>' : '<span style="width:1.2rem;height:1.2rem;border-radius:50%;background-image:url(' + c.avatar.url.replace(/["()]/g, "") + ');background-size:cover;background-position:center;flex-shrink:0;"></span>') : "") +
          escHtml(c.name) + (c.id === hostId ? ' <span style="opacity:0.6;font-size:80%;">(main character)</span>' : "") +
          (already ? ' <span style="opacity:0.6;font-size:80%;">already in chat</span>' : "") + "</label>";
      }).join("") || '<div style="opacity:0.6; font-size:85%;">No matches.</div>';
      var count = list.querySelectorAll(".maChk:checked").length;
      win.bodyEl.querySelector("#maCount").textContent = count ? count + " selected" : "";
    };
    renderList("");
    win.bodyEl.querySelector("#maSearch").addEventListener("input", function () { renderList(this.value); });
    list.addEventListener("change", function () { renderList(win.bodyEl.querySelector("#maSearch").value); });
    win.bodyEl.querySelector("#maAdd").addEventListener("click", async function () {
      var ids = Array.prototype.slice.call(list.querySelectorAll(".maChk:checked")).map(function (cb) { return Number(cb.dataset.id); });
      if (!ids.length) return;
      var t = await window.db.threads.get(tid);
      var explicit = Array.isArray(t.participantCharacterIds) ? t.participantCharacterIds.slice() : (window.getThreadEffectiveRosterIds(t) || []).filter(function (id) { return id !== t.characterId; });
      ids.forEach(function (id) { if (explicit.indexOf(id) === -1) explicit.push(id); });
      t.participantCharacterIds = explicit;
      await window.db.threads.update(tid, { participantCharacterIds: explicit });
      win.hide();
      snack("Added " + ids.length + " character" + (ids.length === 1 ? "" : "s") + " to this chat.");
      try { if (window.updateAutoReplyFromButtonLabel) window.updateAutoReplyFromButtonLabel(); } catch (e) {}
    });
    win.show();
  }

  /* -------------------------------------------------- generator stats (in the ☰ hub's footer) */

  var statsLine = null, statsFetched = false;
  /* The ☰ hub shows this line in its footer. src/appmenu.js calls this when it builds the hub,
     and fills it again every time the hub is opened (the stats arrive a moment after boot).
     The public presence counts (see src/ownerconsole.js) ride on the same line, refreshed live
     on every server broadcast while the hub is open. */
  function presenceSegment() {
    try {
      if (!window.__ocNet || typeof window.__ocNet.presence !== "function") return "";
      var p = window.__ocNet.presence();
      if (!p || p.live == null || p.unique == null) return "";
      var live = Number(p.live), uniq = Number(p.unique);
      if (!isFinite(live) || !isFinite(uniq)) return "";
      return "\uD83D\uDC65 " + live.toLocaleString() + " viewing now \u00b7 " +
        uniq.toLocaleString() + (uniq === 1 ? " unique visitor" : " unique visitors");
    } catch (e) { return ""; }
  }
  function fillHubStats(el) {
    el = el || byId("amHubStats");
    if (!el) return;
    var seg = presenceSegment();
    if (!statsLine && !seg) { el.hidden = true; return; }
    el.hidden = false;
    el.textContent = (statsLine ? "\uD83D\uDCCA " + statsLine : "") + (statsLine && seg ? " \u00b7 " : "") + seg;
    el.title = "Live: people viewing this app right now, plus all-time unique visitors (bots and the owner aren't counted).";
  }
  function installStats() {
    if (statsFetched) return;
    statsFetched = true;
    fetch("https://perchance.org/api/getGeneratorStats?names=" + encodeURIComponent(window.generatorName))
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var arr = (data && Array.isArray(data.data)) ? data.data : ((data && data.generators) ? Object.keys(data.generators).map(function (k) { return data.generators[k]; }) : []);
        var g = arr.filter(function (x) { return x && (x.name === window.generatorName); })[0] || null;
        if (!g) return;
        var views = (g.views !== undefined ? g.views : g.viewCount) || 0;
        var edited = g.lastEditTime ? new Date(g.lastEditTime).toLocaleDateString() : null;
        statsLine = Number(views).toLocaleString() + " views" + (edited ? " \u00b7 updated " + edited : "");
        fillHubStats();
      })
      .catch(function () {});
  }

  /* ------------------------------------------------------------------ menu / palette wiring */

  function snack(msg) {
    try { if (window.cuSnack) { window.cuSnack(msg); return; } if (window.showTopNotification) { window.showTopNotification(msg); return; } } catch (e) {}
    console.log("[appextras]", msg);
  }
  // interface localization is optional — English fallback when src/i18n.js isn't present.
  function tr(key, fallback) { return (window.i18n && window.i18n.t) ? window.i18n.t(key) : fallback; }

  function extendActions() {
    if (typeof window.cuAllActions !== "function" || window.__bbtActionsWrapped) return;
    window.__bbtActionsWrapped = true;
    var orig = window.cuAllActions;
    window.cuAllActions = function () {
      var base = [];
      try { base = orig() || []; } catch (e) { console.error("[appextras] cuAllActions:", e); }
      return base.concat([
        { id: "bbt-reply-sound", ico: "🔔", label: tr("action.replySound", "Reply sound — a chime when a reply finishes"), group: tr("menu.settingsPreferences", "Settings & preferences"), keywords: "notification sound chime tone volume reply finished", run: openSoundSettings },
        { id: "bbt-batch-import-cards", ico: "📚", label: tr("action.batchImportCards", "Import character cards — several at once"), group: tr("menu.peopleCharacters", "People & characters"), keywords: "batch import cards tavern sillytavern png json", run: openBatchImport },
        { id: "bbt-multi-add-chars", ico: "➕", label: tr("action.multiAddChars", "Add several characters — grow this chat's cast"), group: tr("menu.thisChat", "This chat"), keywords: "multiple characters add roster cast together", run: openMultiAddCharacters },
        { id: "bbt-response-language", ico: "🌐", label: tr("action.responseLanguage", "Response language — what language the AI writes in"), group: tr("menu.thisChat", "This chat"), keywords: "language translate reply language", run: openResponseLanguageEditor },
        { id: "bbt-jump-top", ico: "⤒", label: tr("action.jumpTop", "Jump to the start — the first message"), group: tr("menu.thisChat", "This chat"), keywords: "top beginning first message scroll", run: jumpTop },
        { id: "bbt-jump-bottom", ico: "⤓", label: tr("action.jumpBottom", "Jump to the newest — the latest message"), group: tr("menu.thisChat", "This chat"), keywords: "bottom latest newest scroll", run: jumpBottom }
      ]);
    };
  }

  function insertImportButton() {
    if (document.getElementById("bbtBatchImportButton")) return;
    var row = document.getElementById("exportDataButton") ? document.getElementById("exportDataButton").parentElement : null;
    if (!row) return;
    var b = document.createElement("button");
    b.id = "bbtBatchImportButton";
    b.className = "appOptionButton";
    b.style.cssText = "margin-left:0.5rem; max-width:max-content; padding:0 0.5rem;";
    b.textContent = "📚";
    b.title = "Import several character cards at once (JSON, character-card PNG, or persona .md files).";
    b.addEventListener("click", openBatchImport);
    row.appendChild(b);
  }

  function whenReady(fn) {
    if (window.finishedPageLoad && window.db) { try { fn(); } catch (e) { console.error("[appextras] init:", e); } return; }
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (window.finishedPageLoad && window.db) { clearInterval(iv); try { fn(); } catch (e) { console.error("[appextras] init:", e); } }
      else if (n > 2400) clearInterval(iv);
    }, 250);
  }

  window.appExtras = {
    playReplySound: playTone,
    openSoundSettings: openSoundSettings,
    openBatchImport: openBatchImport,
    openMultiAddCharacters: openMultiAddCharacters,
    getLanguagePromptBlock: getLanguagePromptBlock,
    threadLanguage: threadLanguage,
    setThreadLanguage: setThreadLanguage,
    getDefaultLanguage: getDefaultLanguage,
    setDefaultLanguage: setDefaultLanguage,
    openResponseLanguageEditor: openResponseLanguageEditor,
    fillHubStats: fillHubStats,
    jumpTop: jumpTop,
    jumpBottom: jumpBottom,
    ensureThreadOptionsButtons: ensureThreadOptionsButtons,
    LANGS: LANGS,
    parseCardFile: parseCardFile
  };

  whenReady(function () {
    installReplySoundObserver();
    extendActions();
    ensureThreadOptionsButtons();
    installStats();
    setInterval(function () {
      if (document.hidden) return;
      installReplySoundObserver();
      insertImportButton();
      ensureThreadOptionsButtons();
    }, 2000);
  });
})();
