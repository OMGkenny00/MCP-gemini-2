/* ============================================================================
   storytools — per-chat story context tools built on window.aht.

   Loaded as a classic <script> at the end of index.html (after ahtools-core.js).
   Each tool is one panel (a reused floating window) + (where relevant) one prompt
   provider that contributes a block to the bot-reply prompt. Nothing here writes
   to the chat UI itself — the tools live in the ☰ options menu.

   Tools:
     scene-presets       save/apply a whole bundle (theme+moods+scene state+…)
     beat-planner        "previously on…" plan of upcoming story beats + constants (always-true facts)
     consent-card        hard limits / standing wishes / safeword
     spice-dial          one global content-level multiplier (also scales moods/themes)
     relationship-matrix who feels what about whom
     group-director      who is present + turn order (stops group chats converging)
   ========================================================================== */
(function () {
  "use strict";
  if (!window.aht || window.aht.storytools) return;
  var A = window.aht;
  var ui = A.ui;
  A.storytools = { installed: true };

  var PRESET_KEYS = ["theme", "themes", "moods", "sceneState", "consent", "beats", "constants", "relationships", "director"];

  function personName(people, key) {
    for (var i = 0; i < people.length; i++) if (people[i].key === key) return people[i].name;
    return key;
  }
  function labelForPersonRef(ref, people) {
    if (!ref) return "";
    for (var i = 0; i < people.length; i++) if (people[i].key === ref) return people[i].name;
    return ref;
  }
  function id() { return A.uid(); }

  /* ======================================================================= *
   * 1. Scene presets
   * ======================================================================= */
  function presetList() { return A.pref.get("scenePresets", []) || []; }
  function savePresetList(list) { A.pref.set("scenePresets", list); }

  function captureThreadData(thread) {
    var cd = thread.customData || {};
    var out = {};
    PRESET_KEYS.forEach(function (k) {
      if (cd[k] === undefined) return;
      try { out[k] = JSON.parse(JSON.stringify(cd[k])); } catch (e) {}
    });
    if (typeof cd.conversationRandomness === "number") out.conversationRandomness = cd.conversationRandomness;
    return out;
  }
  function presetSummary(data) {
    var parts = [];
    var themeNames = [];
    if (Array.isArray(data.themes)) data.themes.forEach(function (e) {
      var n = e && typeof e === "object" ? e.theme : e;
      if (n) themeNames.push(n);
    });
    if (themeNames.length) parts.push(themeNames.length === 1 ? "theme: " + themeNames[0] : themeNames.length + " themes: " + themeNames.join(" + "));
    else if (data.theme && data.theme.theme) parts.push("theme: " + data.theme.theme);
    var moodCount = 0;
    if (data.moods) Object.keys(data.moods).forEach(function (k) { moodCount += (data.moods[k] && data.moods[k].moods ? data.moods[k].moods.length : 0); });
    if (moodCount) parts.push(moodCount + " mood" + (moodCount === 1 ? "" : "s"));
    if (data.sceneState) parts.push("scene state");
    if (data.consent) parts.push("boundaries");
    if (data.beats && data.beats.items && data.beats.items.length) parts.push(data.beats.items.length + " beats");
    if (data.constants && data.constants.items && data.constants.items.length) parts.push(data.constants.items.length + " constants");
    if (data.relationships && data.relationships.items && data.relationships.items.length) parts.push(data.relationships.items.length + " relations");
    if (data.director && data.director.enabled) parts.push("cast & turns");
    return parts.length ? parts.join(" \u00b7 ") : "empty preset";
  }
  async function applyPreset(threadId, data) {
    return A.patchThread(threadId, function (cd) {
      PRESET_KEYS.forEach(function (k) {
        if (data[k] === undefined) return;
        if (data[k] === null) delete cd[k];
        else cd[k] = JSON.parse(JSON.stringify(data[k]));
      });
      if (data.conversationRandomness !== undefined) cd.conversationRandomness = data.conversationRandomness;
    });
  }

  var scenePresets = A.panel("scene-presets", {
    header: "\uD83C\uDF9B\uFE0F Scene presets",
    width: 600, height: 620,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("Capture everything that shapes this chat right now \u2014 theme, every mood, the scene state, content boundaries, story beats, story constants, relationships and the cast/turn settings \u2014 as a named preset, then apply it to any chat in one click. Presets are saved on this device (not per chat)."));

      if (!thread) {
        body.appendChild(ui.el("div", { text: "Open a chat first \u2014 presets capture/apply per-chat settings.", style: "opacity:0.8;" }));
        return;
      }

      /* capture */
      var nameInput = ui.input({ placeholder: "preset name (e.g. \u201cslow-burn rivals\u201d)", style: "flex:1 1 12rem;min-width:0;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
      var captureBtn = ui.btn("\uD83D\uDCF8 capture this chat", async function () {
        var name = A.clean(nameInput.value) || ("Preset " + new Date().toLocaleDateString());
        var data = captureThreadData(thread);
        var list = presetList();
        list.push({ id: id(), name: name, createdAt: Date.now(), data: data });
        savePresetList(list);
        A.snack("Saved preset \u201c" + name + "\u201d.");
        api.show();
      }, { primary: true });
      body.appendChild(ui.row([nameInput, captureBtn]));

      /* list */
      var list = presetList();
      body.appendChild(ui.head("Saved presets (" + list.length + ")"));
      if (!list.length) body.appendChild(ui.el("div", { text: "No presets yet \u2014 capture the current chat above.", style: "opacity:0.65;font-size:0.85rem;" }));

      list.slice().sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); }).forEach(function (p) {
        var nameInp = ui.input({ value: p.name, style: "flex:1 1 8rem;min-width:0;padding:0.2rem 0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
        nameInp.addEventListener("change", function () {
          var l = presetList(); l.forEach(function (x) { if (x.id === p.id) x.name = A.clean(nameInp.value) || x.name; }); savePresetList(l);
        });
        var meta = ui.el("div", { text: presetSummary(p.data) + " \u00b7 " + new Date(p.createdAt || Date.now()).toLocaleString(), style: "font-size:0.74rem;opacity:0.7;margin:0.2rem 0;" });
        var actions = ui.row([
          ui.btn("\u2705 apply", async function () {
            await applyPreset(thread.id, p.data);
            A.snack("Applied \u201c" + p.name + "\u201d to this chat.");
            A.refreshThreadUI(thread.id);
            if (window.themeModule) window.themeModule.close();
            if (window.moodModule) window.moodModule.close();
          }, { primary: true }),
          ui.btn("\u2B07\uFE0F export", function () { A.download(JSON.stringify(p, null, 2), "preset-" + A.clean(p.name).replace(/[^a-z0-9]+/gi, "-").toLowerCase() + ".json"); }),
          ui.btn("\uD83D\uDDD1\uFE0F delete", function () {
            savePresetList(presetList().filter(function (x) { return x.id !== p.id; }));
            api.show();
          })
        ]);
        body.appendChild(ui.card([nameInp, meta, actions]));
      });

      /* import */
      body.appendChild(ui.head("Import"));
      var imp = ui.textarea({ placeholder: "paste a preset's exported JSON here\u2026", rows: "3" });
      body.appendChild(imp);
      body.appendChild(ui.row([
        ui.btn("\u2B06\uFE0F import", function () {
          try {
            var parsed = JSON.parse(imp.value);
            var arr = Array.isArray(parsed) ? parsed : [parsed];
            var l = presetList();
            var added = 0;
            arr.forEach(function (p) {
              if (!p || !p.data) return;
              l.push({ id: id(), name: A.clean(p.name) || "Imported preset", createdAt: Date.now(), data: p.data });
              added++;
            });
            savePresetList(l);
            A.snack(added ? "Imported " + added + " preset(s)." : "Nothing to import \u2014 expected a preset JSON object.");
            api.show();
          } catch (e) { A.snack("That doesn't look like valid preset JSON."); }
        }),
        ui.btn("\u2B07\uFE0F export all", function () { A.download(JSON.stringify(presetList(), null, 2), "scene-presets.json"); })
      ]));
    }
  });

  /* ======================================================================= *
   * 2. Beat planner
   * ======================================================================= */
  function beatsOf(thread) {
    var b = A.threadData(thread, "beats", null);
    if (!b || !Array.isArray(b.items)) return { items: [] };
    return b;
  }
  async function saveBeats(fn) {
    return A.patchThread(null, function (cd) {
      var b = (cd.beats && Array.isArray(cd.beats.items)) ? cd.beats : { items: [] };
      fn(b);
      b.items = b.items.filter(function (i) { return i && A.clean(i.text); });
      if (!b.items.length) delete cd.beats;
      else { b.updatedAt = Date.now(); cd.beats = b; }
    });
  }
  function constantsOf(thread) {
    var c = A.threadData(thread, "constants", null);
    if (!c || !Array.isArray(c.items)) return { items: [] };
    return c;
  }
 async function saveConstants(fn) {
   return A.patchThread(null, function (cd) {
     var c = (cd.constants && Array.isArray(cd.constants.items)) ? cd.constants : { items: [] };
     fn(c);
     c.items = c.items.filter(function (i) { return i && A.clean(i.text); });
     if (!c.items.length) delete cd.constants;
     else { c.updatedAt = Date.now(); cd.constants = c; }
   });
 }

  /* Parse "KEYWORD: text" suggestion lines tolerantly — models love numbering
     ("1. BEAT: …"), bullets ("- BEAT: …") and markdown ("**BEAT:** …") despite
     being told not to. One shared parser for beats + constants so both stay
     in sync. Returns clean texts in order, de-duplicated case-insensitively. */
  function parseSuggestLines(out, keyword) {
    var texts = [];
    var seen = {};
    String(out == null ? "" : out).split(/\n+/).forEach(function (raw) {
      var line = String(raw == null ? "" : raw).replace(/[*_`#]+/g, "").trim();
      if (!line) return;
      var m = new RegExp("^\\s*(?:\\(?\\d{1,2}\\)?\\s*[.)\\-:–—]\\s*)?(?:[-*•>\\u2013\\u2014]\\s*)?" + keyword + "\\s*(?:\\d{1,2}\\s*)?\\s*[:\\-–—]\\s*(.+)$", "i").exec(line);
      if (!m) return;
      var t = A.clean(m[1]);
      if (!t) return;
      var k = t.toLowerCase();
      if (seen[k]) return;
      seen[k] = 1;
      texts.push(t);
    });
    return texts;
  }
  A.storytools.parseSuggestLines = parseSuggestLines;

  var beatPlanner = A.panel("beat-planner", {
    header: "\uD83E\uDE9C Story beats",
    width: 580, height: 620,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("A plan of what happens next \u2014 the theme says how the story feels, the beats say where it's going. Upcoming beats are sent to the AI (in order); tick one off once the story has reached it. They're never announced in the chat. The constants below declare what always stays true."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }
      var b = beatsOf(thread);

      function rerender() { saveBeats(function () {}).then(function () { api.show(); }); }

      var inp = ui.input({ placeholder: "add a beat\u2026 (e.g. \u201cthey finally admit the truth\u201d)", style: "flex:1 1 12rem;min-width:0;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
      function addBeat() {
        var t = A.clean(inp.value);
        if (!t) return;
        saveBeats(function (bb) { bb.items.push({ id: id(), text: t, done: false }); }).then(function () { inp.value = ""; api.show(); });
      }
      inp.addEventListener("keydown", function (e) { if (e.key === "Enter") addBeat(); });
      body.appendChild(ui.row([inp, ui.btn("\u2795 add", addBeat, { primary: true })]));

      body.appendChild(ui.head("Upcoming"));
      var upcoming = b.items.filter(function (i) { return !i.done; });
      if (!upcoming.length) body.appendChild(ui.el("div", { text: "No upcoming beats.", style: "opacity:0.65;font-size:0.85rem;" }));
      function beatRow(item, idx, total) {
        var chk = ui.el("input", { type: "checkbox" }); chk.checked = !!item.done;
        chk.addEventListener("change", function () {
          saveBeats(function (bb) { bb.items.forEach(function (x) { if (x.id === item.id) x.done = chk.checked; }); }).then(function () { api.show(); });
        });
        var txt = ui.input({ value: item.text, style: "flex:1 1 10rem;min-width:0;padding:0.2rem 0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
        txt.addEventListener("change", function () { saveBeats(function (bb) { bb.items.forEach(function (x) { if (x.id === item.id) x.text = A.clean(txt.value) || x.text; }); }); });
        function move(delta) {
          saveBeats(function (bb) {
            var i = bb.items.findIndex(function (x) { return x.id === item.id; });
            var j = i + delta; if (i < 0 || j < 0 || j >= bb.items.length) return;
            var tmp = bb.items[i]; bb.items[i] = bb.items[j]; bb.items[j] = tmp;
          }).then(function () { api.show(); });
        }
        return ui.card([ui.row([
          chk, txt,
          ui.btn("\u2191", function () { move(-1); }, { title: "Move up" }),
          ui.btn("\u2193", function () { move(1); }, { title: "Move down" }),
          ui.btn("\u2716", function () { saveBeats(function (bb) { bb.items = bb.items.filter(function (x) { return x.id !== item.id; }); }).then(function () { api.show(); }); }, { title: "Remove" })
        ])], item.done ? "opacity:0.6;" : "");
      }
      b.items.forEach(function (item, i) { if (!item.done) body.appendChild(beatRow(item, i, b.items.length)); });

      var done = b.items.filter(function (i) { return i.done; });
      if (done.length) {
        body.appendChild(ui.head("Done (" + done.length + ")"));
        done.forEach(function (item) {
          body.appendChild(ui.row([
            ui.el("span", { text: "\u2714 " + item.text, style: "flex:1 1 auto;min-width:0;font-size:0.85rem;opacity:0.7;text-decoration:line-through;" }),
            ui.btn("\u21A9\uFE0F", function () { saveBeats(function (bb) { bb.items.forEach(function (x) { if (x.id === item.id) x.done = false; }); }).then(function () { api.show(); }); }, { title: "Mark as upcoming again" })
          ]));
        });
      }

      body.appendChild(ui.row([
        ui.btn("\u2728 suggest beats from chat", async function (e) {
          var btn = e.target; var old = btn.textContent; btn.disabled = true; btn.textContent = "\u23F3 thinking\u2026";
          try {
            var msgs = await A.messages(thread.id);
            if (!msgs.length) throw new Error("This chat has no messages yet.");
            var recent = msgs.slice(-16).map(function (m) { return "[" + A.messageSpeaker(m) + "]: " + A.messageText(m).replace(/\s+/g, " ").slice(0, 500); }).join("\n");
            var existing = b.items.map(function (i) { return "- " + i.text; }).join("\n") || "(none)";
            var out = await A.ai("Here is the recent conversation:\n\n" + recent + "\n\nBeats already planned:\n" + existing +
              "\n\n>>> TASK: Propose the 4 most natural NEXT story beats from here \u2014 specific dramatic developments that would move this story forward. " +
              "Do not repeat the planned beats. Reply with exactly 4 lines, each starting with \"BEAT: \", each under 14 words. No numbering, no commentary.", { maxTokens: 260 });
            var seenOld = {};
            b.items.forEach(function (i) { seenOld[A.clean(i.text).toLowerCase()] = 1; });
            var texts = parseSuggestLines(out, "BEAT").filter(function (t) { return !seenOld[t.toLowerCase()]; });
            if (!texts.length) {
              try { console.warn("[aht] suggest beats: unparsed AI reply:", out); } catch (e2) {}
              A.snack("Couldn't read any beats from the suggestion.");
            } else {
              await saveBeats(function (bb) { texts.forEach(function (t) { bb.items.push({ id: id(), text: t, done: false }); }); });
              A.snack("Added " + texts.length + " suggested beat(s).");
            }
          } catch (err) { A.snack("Suggestion failed: " + ((err && err.message) || err)); }
          finally { btn.disabled = false; btn.textContent = old; api.show(); }
        }),
        ui.btn("\uD83E\uDDF9 clear done", function () { saveBeats(function (bb) { bb.items = bb.items.filter(function (i) { return !i.done; }); }).then(function () { api.show(); }); }),
        ui.btn("\uD83D\uDDD1\uFE0F clear all", function (e) {
          var btn = e.target;
          if (btn.dataset.armed) { saveBeats(function (bb) { bb.items = []; }).then(function () { api.show(); }); }
          else { btn.dataset.armed = "1"; btn.textContent = "\uD83D\uDDD1\uFE0F click again"; setTimeout(function () { delete btn.dataset.armed; btn.textContent = "\uD83D\uDDD1\uFE0F clear all"; }, 3000); }
        })
      ]));

      /* constants — what always stays true (same list mechanics as beats, but steady-state: no ticking off) */
      var c = constantsOf(thread);
      body.appendChild(ui.head("Constants \u2014 what stays true"));
      body.appendChild(ui.el("div", { text: "Facts that are always true in this story \u2014 setting truths, established canon, unchanging traits. Sent to the AI with every reply, right after the beats. Unlike beats, constants are never ticked off.", style: "opacity:0.7;font-size:0.82rem;margin-bottom:0.3rem;" }));

      var cinp = ui.input({ placeholder: "add a constant\u2026 (e.g. \u201cthe manor always floats above the clouds\u201d)", style: "flex:1 1 12rem;min-width:0;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
      function addConstant() {
        var t = A.clean(cinp.value);
        if (!t) return;
        saveConstants(function (cc) { cc.items.push({ id: id(), text: t }); }).then(function () { cinp.value = ""; api.show(); });
      }
      cinp.addEventListener("keydown", function (e) { if (e.key === "Enter") addConstant(); });
      body.appendChild(ui.row([cinp, ui.btn("\u2795 add", addConstant, { primary: true })]));

      if (!c.items.length) body.appendChild(ui.el("div", { text: "No constants yet \u2014 nothing is pinned as always-true.", style: "opacity:0.65;font-size:0.85rem;" }));
      function constRow(item) {
        var txt = ui.input({ value: item.text, style: "flex:1 1 10rem;min-width:0;padding:0.2rem 0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
        txt.addEventListener("change", function () { saveConstants(function (cc) { cc.items.forEach(function (x) { if (x.id === item.id) x.text = A.clean(txt.value) || x.text; }); }); });
        function move(delta) {
          saveConstants(function (cc) {
            var i = cc.items.findIndex(function (x) { return x.id === item.id; });
            var j = i + delta; if (i < 0 || j < 0 || j >= cc.items.length) return;
            var tmp = cc.items[i]; cc.items[i] = cc.items[j]; cc.items[j] = tmp;
          }).then(function () { api.show(); });
        }
        return ui.card([ui.row([
          txt,
          ui.btn("\u2191", function () { move(-1); }, { title: "Move up" }),
          ui.btn("\u2193", function () { move(1); }, { title: "Move down" }),
          ui.btn("\u2716", function () { saveConstants(function (cc) { cc.items = cc.items.filter(function (x) { return x.id !== item.id; }); }).then(function () { api.show(); }); }, { title: "Remove" })
        ])]);
      }
      c.items.forEach(function (item) { body.appendChild(constRow(item)); });

      body.appendChild(ui.row([
        ui.btn("\u2728 suggest constants from chat", async function (e) {
          var btn = e.target; var old = btn.textContent; btn.disabled = true; btn.textContent = "\u23F3 thinking\u2026";
          try {
            var msgs = await A.messages(thread.id);
            if (!msgs.length) throw new Error("This chat has no messages yet.");
            var recent = msgs.slice(-16).map(function (m) { return "[" + A.messageSpeaker(m) + "]: " + A.messageText(m).replace(/\s+/g, " ").slice(0, 500); }).join("\n");
            var existing = c.items.map(function (i) { return "- " + i.text; }).join("\n") || "(none)";
            var out = await A.ai("Here is the recent conversation:\n\n" + recent + "\n\nFacts already declared constant:\n" + existing +
              "\n\n>>> TASK: Propose the 4 most important enduring FACTS established here \u2014 setting truths, decided canon, unchanging traits \u2014 things that should stay true for the rest of the story. " +
              "Do not repeat the declared constants. Reply with exactly 4 lines, each starting with \"CONSTANT: \", each under 14 words. No numbering, no commentary.", { maxTokens: 260 });
            var seenOldC = {};
            c.items.forEach(function (i) { seenOldC[A.clean(i.text).toLowerCase()] = 1; });
            var ctexts = parseSuggestLines(out, "CONSTANT").filter(function (t) { return !seenOldC[t.toLowerCase()]; });
            if (!ctexts.length) {
              try { console.warn("[aht] suggest constants: unparsed AI reply:", out); } catch (e2) {}
              A.snack("Couldn't read any constants from the suggestion.");
            } else {
              await saveConstants(function (cc) { ctexts.forEach(function (t) { cc.items.push({ id: id(), text: t }); }); });
              A.snack("Added " + ctexts.length + " suggested constant(s).");
            }
          } catch (err) { A.snack("Suggestion failed: " + ((err && err.message) || err)); }
          finally { btn.disabled = false; btn.textContent = old; api.show(); }
        }),
        ui.btn("\uD83D\uDDD1\uFE0F clear all", function (e) {
          var btn = e.target;
          if (btn.dataset.armed) { saveConstants(function (cc) { cc.items = []; }).then(function () { api.show(); }); }
          else { btn.dataset.armed = "1"; btn.textContent = "\uD83D\uDDD1\uFE0F click again"; setTimeout(function () { delete btn.dataset.armed; btn.textContent = "\uD83D\uDDD1\uFE0F clear all"; }, 3000); }
        })
      ]));

      /* live preview */
      var prev = await promisePreview(thread);
      body.appendChild(ui.head("What the AI is told"));
      body.appendChild(ui.el("pre", { text: prev || "(no beats or constants \u2014 nothing is added to the prompt)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:14rem;overflow:auto;margin:0;" }));
    }
  });

  /* ======================================================================= *
   * 3. Consent & boundaries
   * ======================================================================= */
  function consentOf(thread) {
    var c = A.threadData(thread, "consent", null);
    if (!c || typeof c !== "object") return { never: [], always: [], note: "", safeword: "" };
    c.never = Array.isArray(c.never) ? c.never : [];
    c.always = Array.isArray(c.always) ? c.always : [];
    return c;
  }
  async function saveConsent(fn) {
    return A.patchThread(null, function (cd) {
      var c = (cd.consent && typeof cd.consent === "object") ? cd.consent : {};
      c.never = Array.isArray(c.never) ? c.never : [];
      c.always = Array.isArray(c.always) ? c.always : [];
      fn(c);
      c.never = c.never.map(A.clean).filter(Boolean);
      c.always = c.always.map(A.clean).filter(Boolean);
      c.note = A.clean(c.note); c.safeword = A.clean(c.safeword);
      if (!c.never.length && !c.always.length && !c.note && !c.safeword) delete cd.consent;
      else cd.consent = c;
    });
  }

  var consentCard = A.panel("consent-card", {
    header: "\uD83D\uDEA7 Content boundaries",
    width: 580, height: 640,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("Hard rules for this chat, sent to the AI as non-negotiable boundaries \u2014 above every other instruction (theme, moods, beats\u2026). Use it for things that must never happen, things that should always be respected, and an optional safeword."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }
      var c = consentOf(thread);

      function chipList(kind, label, placeholder) {
        body.appendChild(ui.head(label));
        (c[kind] || []).forEach(function (t) {
          body.appendChild(ui.row([
            ui.el("span", { text: "\u2022 " + t, style: "flex:1 1 auto;min-width:0;font-size:0.85rem;" }),
            ui.btn("\u2716", function () { saveConsent(function (cc) { cc[kind] = cc[kind].filter(function (x) { return x !== t; }); }).then(function () { api.show(); }); })
          ]));
        });
        var inp = ui.input({ placeholder: placeholder, style: "flex:1 1 10rem;min-width:0;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
        function add() {
          var v = A.clean(inp.value); if (!v) return;
          saveConsent(function (cc) { cc[kind].push(v); }).then(function () { inp.value = ""; api.show(); });
        }
        inp.addEventListener("keydown", function (e) { if (e.key === "Enter") add(); });
        body.appendChild(ui.row([inp, ui.btn("\u2795 add", add)]));
      }
      chipList("never", "Never (hard limits)", "e.g. \u201cno non-consent\u201d, \u201cdon't kill the dog\u201d");
      chipList("always", "Always (standing wishes)", "e.g. \u201cask before anything permanent\u201d");

      body.appendChild(ui.head("Safeword"));
      var sw = ui.input({ value: c.safeword || "", placeholder: "e.g. \u201cred\u201d", style: "flex:1 1 8rem;min-width:0;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
      sw.addEventListener("change", function () { saveConsent(function (cc) { cc.safeword = sw.value; }); });
      body.appendChild(sw);

      body.appendChild(ui.head("Note"));
      var note = ui.textarea({ value: c.note || "", rows: "3", placeholder: "anything else the AI must respect in this chat\u2026" });
      note.addEventListener("change", function () { saveConsent(function (cc) { cc.note = note.value; }); });
      body.appendChild(note);
      body.appendChild(ui.row([ui.btn("\uD83D\uDCBE save note", function () { saveConsent(function (cc) { cc.note = note.value; }).then(function () { A.snack("Saved."); api.show(); }); }, { primary: true })]));

      var prev = await promisePreview(thread);
      body.appendChild(ui.head("What the AI is told"));
      body.appendChild(ui.el("pre", { text: prev || "(no boundaries set \u2014 nothing is added to the prompt)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:14rem;overflow:auto;margin:0;" }));
    }
  });

  /* ======================================================================= *
   * 4. Spice dial
   * ======================================================================= */
  var spiceDial = A.panel("spice-dial", {
    header: "\uD83C\uDF36\uFE0F Spice dial",
    width: 540, height: 560,
    build: async function (body, api) {
      body.appendChild(ui.hint("One global dial for how explicit the story gets. It sets the content level for every chat, and it also scales the intensity of each mood and theme you've set (level 3 = unchanged)."));
      // PERCHANCE EDIT: 🔞 Safe-mode notice (see src/content-gate.js).
      try {
        if (window.__isMatureAllowed && !window.__isMatureAllowed()) {
          body.appendChild(ui.hint("🔒 Safe mode is on: stories are capped at fade-to-black (level 1) and the erotic extras below stay out of the prompt, whatever the dial says. Switch to Mature 18+ via the Safe / 18+ pill for the full dial."));
        }
      } catch (e) {}

      var lvl = A.spiceLevel();
      var badge = ui.el("b", { text: lvl + "/5 \u2014 " + A.SPICE_LABELS[lvl] });
      var slider = ui.el("input", { type: "range", min: "0", max: "5", step: "1", value: String(lvl), style: "width:min(20rem,70vw);" });
      slider.addEventListener("input", function () {
        lvl = A.clamp(Number(slider.value), 0, 5);
        A.setSpiceLevel(lvl);
        badge.textContent = lvl + "/5 \u2014 " + A.SPICE_LABELS[lvl];
        renderNote();
      });
      body.appendChild(ui.row([slider, badge]));

      var noteEl = ui.el("pre", { style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;margin-top:0.6rem;" });
      function renderNote() {
        // PERCHANCE EDIT: Safe mode shows the capped level, not just the dial.
        var eff = A.effectiveSpiceLevel ? A.effectiveSpiceLevel() : A.spiceLevel();
        var note = A.SPICE_NOTES[eff];
        if (!note) note = "(level 3 \u2014 the default; nothing is added to the prompt)";
        try {
          if (window.__isMatureAllowed && !window.__isMatureAllowed() && A.spiceLevel() !== eff) {
            note += "\n\nSafe mode caps the story at fade-to-black (level 1) \u2014 Mature 18+ restores level " + A.spiceLevel() + ".";
          }
        } catch (e) {}
        noteEl.textContent = note;
      }
      renderNote();
      body.appendChild(ui.head("What the AI is told"));
      body.appendChild(noteEl);

      body.appendChild(ui.head("Erotic detail"));
      body.appendChild(ui.el("div", {
        text: "A secondary switch for sex scenes: when on, intimate moments are written with far more erotic physical detail — wetness and body fluids, the exact point of friction, how her insides wrap and grip around him, rhythm and depth, pressure and tightness, what each body feels from the inside and what each lover feels of the other. Matters most with the dial at 4–5; at 0–1 sex scenes don't happen on-screen, so it stays out of the prompt there.",
        style: "font-size:0.78rem;opacity:0.8;line-height:1.4;"
      }));
      var extremeCheck = null;
      var detailCheck = ui.check("Describe sex scenes in far more erotic detail", A.eroticDetail(), function (on) {
        A.setEroticDetail(on);
        if (extremeCheck) { try { extremeCheck.querySelector("input").disabled = !on; } catch (e) {} }
        renderDetail();
      });
      extremeCheck = ui.check("Extreme \u2014 push it even further", A.eroticExtreme(), function (on) {
        A.setEroticExtreme(on);
        renderDetail();
      });
      try { extremeCheck.querySelector("input").disabled = !A.eroticDetail(); } catch (e) {}
      extremeCheck.title = "Only applies when erotic detail is on: rawer language, longer scenes, insatiable hunger.";
      body.appendChild(ui.row([detailCheck, extremeCheck]));
      var detailEl = ui.el("pre", { style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;margin-top:0.6rem;" });
      function renderDetail() {
        if (!A.eroticDetail()) detailEl.textContent = "(off \u2014 nothing is added to the prompt)";
        else if (A.spiceLevel() < 2) detailEl.textContent = "(on, but inert while the dial is at 0\u20131 \u2014 no on-screen sex happens there, so it stays out of the prompt)";
        else detailEl.textContent = A.EROTIC_DETAIL_NOTE + (A.eroticExtreme() ? "\n\n" + A.EROTIC_EXTREME_NOTE : "");
      }
      renderDetail();
      body.appendChild(detailEl);
      body.appendChild(ui.el("div", {
        text: "Pet names (automatic at dial 1+): the playful vocabularies — 61 mother names, 61 father names, plus the pussy/clit/boob/cock pet names — stay available in everyday talk, casual flirtation or intimate moments alike, without needing erotic detail on (that switch only adds the heavier scene-writing). Butthole names stay backdoor-gated inside erotic detail. Silenceable in the inspector (“Pet names”).",
        style: "font-size:0.78rem;opacity:0.8;line-height:1.4;margin-top:0.4rem;"
      }));
      body.appendChild(ui.head("Breeding demand (automatic)"));
      body.appendChild(ui.el("div", {
        text: "No switch needed: if anyone holds a fertility mood (e.g. “eager to breed”, “begging to be bred”) or the story theme is about breeding/pregnancy, the prompt gains a block making her openly demand to be impregnated — begging him to finish inside her and fill her womb. Fear/dread-of-pregnancy moods never trigger it. It can be silenced per-chat in the prompt inspector (“Breeding demand”).",
        style: "font-size:0.78rem;opacity:0.8;line-height:1.4;"
      }));
      body.appendChild(ui.el("div", {
        text: "Lactation (also automatic): set a “Lactation & nursing” mood (e.g. “lactating”, “leaking milk”) and her milk joins sex scenes — spraying, playful squirting at him — while outside sex scenes she mentions leaking and fullness unprompted from time to time. Silenceable in the inspector (“Lactation”).",
        style: "font-size:0.78rem;opacity:0.8;line-height:1.4;margin-top:0.4rem;"
      }));
      body.appendChild(ui.el("div", {
        text: "More automatic sets (each fires off its own moods, each silenceable in the inspector): oral fixation, orgasm control/edging, overstimulation, exhibitionism, belly worship, marking & claiming, creampie aftermath, aftercare, reassurance in rough scenes, filth ladder (very horny moods), positions playbook (mid-act moods). Backdoor play, watersports, and the four family sets (mother & son, father & daughter, brother & sister, extended family) are strictly opt-in — only their own explicit moods trigger them, never inferred. The four family sets additionally listen to the relationship matrix (including the dedicated Family romance options) and pairing story themes: an intimate/taboo link between family members (or a pairing theme like a mother-son romance) fires the matching set, while plain kinship alone never does. The family sets frame everyone as consenting adults in a user-requested roleplay.",
        style: "font-size:0.78rem;opacity:0.8;line-height:1.4;margin-top:0.4rem;"
      }));

      body.appendChild(ui.head("Effect on moods & themes"));
      body.appendChild(ui.el("div", {
        text: "Each mood/theme intensity (1\u20135) is multiplied by the dial and clamped: e.g. at level 5 a mood set to 3 is sent as 5; at level 1 it's sent as 2. Set the dial back to 3 for exactly what you typed.",
        style: "font-size:0.78rem;opacity:0.8;line-height:1.4;"
      }));

      body.appendChild(ui.head("How she talks (mood & spice in her speech)"));
      body.appendChild(ui.el("div", {
        text: "On (the default): her current mood and the dial level steer HOW she talks, not just what happens \u2014 mood colouring her wording, pace and emoji, and the dial scaling her language from plain and chaste at 0 to bold, frank and breathless at 4\u20135. Off: the mood blocks and speech guidance stay out of her replies and she talks in her plain base voice; the dial still works as a hard ceiling on content either way.",
        style: "font-size:0.78rem;opacity:0.8;line-height:1.4;"
      }));
      body.appendChild(ui.row([ui.check("Let her mood and the spice dial shape how she speaks", A.moodSpiceSpeech(), function (on) { A.setMoodSpiceSpeech(on); A.snack("Saved."); })]));
      body.appendChild(ui.row([ui.btn("\u21BA reset to balanced (3)", function () { A.setSpiceLevel(3); api.show(); })]));
    }
  });

  /* ======================================================================= *
   * 5. Relationship matrix
   * ======================================================================= */
  function relsOf(thread) {
    var r = A.threadData(thread, "relationships", null);
    if (!r || !Array.isArray(r.items)) return { items: [] };
    return r;
  }
  var REL_GROUPS = [
    { group: "Romance & intimacy", items: [
      "loves", "is in love with", "is falling for", "has a crush on", "smitten with",
      "is infatuated with", "adores", "cherishes", "devoted to", "is attracted to",
      "is drawn to", "flirts with", "pines for", "longs for", "yearns for",
      "is dating", "is engaged to", "is betrothed to", "is married to", "is partnered with",
      "is having an affair with", "is secretly in love with", "is hiding feelings for",
      "has unrequited feelings for"] },
   { group: "Sex & intimacy (explicit)", items: [
     "has slept with", "is sleeping with", "is having sex with", "is sexually involved with",
     "is in a sexual relationship with", "has a sexual history with", "used to sleep with",
     "is the lover of", "is the secret lover of", "is the affair partner of",
     "is a friends-with-benefits partner of", "is a fuckbuddy of", "is cheating on",
     "is in a taboo relationship with", "is having a taboo relationship with",
     "is in a forbidden relationship with", "is having a forbidden relationship with",
     "is in an incestuous relationship with", "is having an incestuous relationship with",
     "is hiding a taboo relationship with", "is hiding a forbidden relationship with",
     "is hiding an incestuous relationship with",
     "is pregnant by", "impregnated", "impregnated by", "has impregnated",
     "has been impregnated by", "was impregnated by", "got pregnant by",
     "is pregnant with the child of", "is carrying the child of", "is expecting a child with",
     "wants to impregnate", "wants to be impregnated by", "wants to get pregnant by",
     "wants a child with", "wants to have a child with", "is trying to impregnate",
     "is trying to get pregnant by", "is trying for a baby with", "is begging to be impregnated by",
     "fantasizes about impregnating", "fantasizes about being impregnated by",
     "dreams of being pregnant by", "is obsessed with impregnating",
     "is obsessed with being pregnant by", "has agreed to bear the child of",
     "has promised a child to", "offered to bear a child for", "is trying to seduce",
     "is seducing", "is seduced by", "desires", "lusts after", "is lusting after", "craves",
     "wants", "is secretly desperate for", "is sexually attracted to", "is turned on by",
     "is aroused by", "is fantasizing about", "teases"] },
    { group: "Family romance (taboo, opt-in)", items: [
      "is in a mother-son romance with",
      "is having a secret mother-son affair with",
      "is the mother and lover of",
      "is the son and secret lover of his mother",
      "is the stepmother and lover of",
      "is the stepson and secret lover of his stepmother",
      "is in a father-daughter romance with",
      "is having a secret father-daughter affair with",
      "is the father and lover of",
      "is the daughter and secret lover of her father",
      "is the stepfather and lover of",
      "is the stepdaughter and secret lover of her stepfather",
      "is in a brother-sister romance with",
      "is having a secret sibling affair with",
      "is the brother and lover of",
      "is the sister and lover of",
      "is in a stepsibling romance with",
      "is in a cousin romance with",
      "is having a secret cousin affair with",
      "is the cousin and lover of",
      "is the aunt and lover of",
      "is the nephew and secret lover of his aunt",
      "is in a secret aunt-nephew affair with",
      "is the uncle and lover of",
      "is the niece and secret lover of her uncle",
      "is in a secret uncle-niece affair with"] },
    { group: "Kink & power dynamics", items: [
      "is the dominant of", "is the submissive of", "is the master of", "is the mistress of",
      "is the slave of", "is owned by", "owns", "is collared by", "is the pet of",
      "is the handler of", "is the switch partner of", "disciplines", "is being trained by",
      "is at the mercy of", "is sworn to serve"] },
    { group: "Friendship & warmth", items: [
      "is friends with", "is best friends with", "is close friends with", "is friendly with",
      "is fond of", "cares deeply about", "feels safe with", "feels at ease with",
      "is comfortable around", "looks out for", "would do anything for", "is like family to",
      "regards as family"] },
    { group: "Family & kinship", items: [
      "is the parent of", "is the child of", "is a sibling of", "is the twin of", "is a cousin of",
      "is the aunt of", "is the uncle of", "is the grandparent of", "is the grandchild of",
      "is a step-parent of", "is a step-child of", "is a step-sibling of", "is the guardian of",
      "is the ward of", "is related to"] },
    { group: "Trust, respect & bonds", items: [
      "trusts", "trusts completely", "respects", "admires", "is inspired by", "looks up to",
      "confides in", "shares a secret with", "shares a bond with", "is loyal to", "is sworn to",
      "protective of", "possessive of", "dependent on", "is inseparable from", "is deeply attached to",
      "feels responsible for", "feels indebted to", "owes a debt to", "keeps a promise to"] },
    { group: "Mentorship, work & duty", items: [
      "is a mentor to", "is the protege of", "is the apprentice of", "is a student of",
      "is the teacher of", "learns from", "is the boss of", "is the employee of", "works for",
      "works with", "is a colleague of", "is a business partner of", "commands", "serves"] },
    { group: "Tension & rivalry", items: [
      "wary of", "distrusts", "is suspicious of", "resents", "jealous of", "rivals with",
      "is competing with", "bickers with", "quarrels with", "is on bad terms with",
      "holds a grudge against", "blames", "is disappointed in", "is estranged from",
      "is avoiding", "is hiding from", "pities"] },
    { group: "Hostility & fear", items: [
      "enemies with", "hates", "despises", "loathes", "is disgusted by", "looks down on",
      "is intimidated by", "afraid of", "fears", "is haunted by"] },
    { group: "Secrets & manipulation", items: [
      "hides a secret from", "is lying to", "is deceiving", "is manipulating", "manipulates",
      "is using", "is blackmailing", "is spying on", "is stalking", "is obsessed with",
      "is fixated on", "is controlling", "dominates", "is subservient to", "obeys"] },
    { group: "Neutral & formal", items: [
      "indifferent to", "tolerates", "is civil toward", "is on good terms with",
      "is on cordial terms with", "is acquainted with", "is a stranger to", "is barely acquainted with",
      "is unfamiliar with", "is neutral toward", "is trying to befriend", "is trying to reconcile with"] },
    { group: "History", items: [
      "used to love", "was once close to", "grew up with", "was raised by", "once betrayed",
      "was betrayed by", "is the former partner of", "is the former lover of",
      "has unfinished business with"] },
    /* The owner-only group's phrases are NOT here: they ship encrypted in `REL_LOCK` below, and its
       label comes out of the same payload, so the source (which is public) says nothing about what
       is in it. `relGroupsVisible()` injects the decrypted items once the owner unlocks. */
    { group: "Private", ownerOnly: true, locked: true, items: [] }
  ];
  /* ======================================================================= *
   * The owner-only phrase set is shipped ENCRYPTED
   * ======================================================================= */
  // AES-256-GCM, key = PBKDF2-SHA256(passphrase, salt, REL_LOCK.iter). The passphrase is NOT in the
  // generator: it lives with the owner, who types it once per browser into the 💞 panel (or ticks
  // "remember on this device", which stores the derived key — not the passphrase). So reading this
  // source, or forging `isOwner()`, gets nobody the phrases: only a successful decrypt reveals
  // them. The plaintext is `#<group label>` on the first line (optional) then one phrase per line.
  // The panel's "manage & re-lock" box re-encrypts the (edited) list under a new passphrase and
  // prints the blob to paste back over REL_LOCK — that is how the owner switches to a passphrase of
  // their own, e.g. the 🔒 Owner console password (a future session only ever needs the blob).
  var REL_LOCK = {
    iter: 600000,
    salt: "851HoMN5oeLiZ1xZP2J8gw==",
    iv: "EX6N/vSiiq5I0tap",
    data: "eUv2CHAHj/y3E+E6D0nkq9Y6Ad0GCizqbTJL4Ovw2+edwpJHVcOT3fB3pMnflAmK0GYTyMQTNZdNa3Hi2bfA9XonbT6oBW48UYUWzdkThhJwp4elE+rz0ECT3+DBYf4qj+8ETYNkXhNoAUs2e3ueCqt6UclQGurZ9u7FduYbD6Q7Vz4hkIMc4m3WFR2IYj56ncEJVV1p8WgESFS5dILFtyPG1jNfRDZ8dW75T68ECqDofDj+Qv33EGbJNzLa8i/QY4M5j/YeOuJjkoDyv3SgXat7/CA2ByOyq5RJVtTUcplu9/Yr8YY398qwP7ohWe038zxOd8v6YCICPHn4B7fCNzKxdZOBBJNBNaNHGsYfLf3zCTN6b38rfQ7xFmtrOT8s+/bcFDycOclT2S1+UwPqNOSOvOx6XKjlp8zp13v04XQYLqqljHlLJoYR4r3rEi4uxJBR7gphhhD5DfEXRrVxgLxzHnpraX0rLBpx+egM72BiyTut6aO95nFBcGnB+3M/o53NXdKv84fq1uFTfKTVnUWAld1fzYq7pXUtBgbi4iI5bZx6DGUYl21MgNtbfSqp+mIwCRI4dMTrBP9a19DT0vADte7pHScDA2HfqtCJHSj3wz3T+YG0mfUK2EQTknb7UEtJ4INj89PRgJG91BD9uTOKKpRn4HhBwvJ0AYs7dMxm2Q8gatxRZHZJ/DHmgNJe1mz7oFFs9/mRXzuUDQdxw3+z2t1DV0Zr8MVvMeStKBlnWV1B7n3rxZbMwQQ5GGh9sdjqPa0l4F7ecn9Kffx7DsJOen/9bv4/CExN9uraZNxlfvYkho9p5k5qpV3fEZPfIEx5jntask/FSSHh69ruLMWttOOQwcqTbppDn8BWnkkUbqI1EQDXyBiBLfi/Izpnoxsk26ODtGxDl1yNJFq8ShkK8bxRn+7VKYtwoYlawXEAtUelkVF6I+oN0g5U0J6ndDnqfELLNtImYfKUdr2NyqzClFjJRPD533FAybyLTqBrxio9qHpwV8rj7TDDPyE2a1t5ekzVbUCF1yW4MVS76Z5iAXYsJgrYaIhrJwl70eILrqst9mFgdWjwG+Vc3aWQ74lWqevipHycIH7wgp4On3Z+1wop/4Z0fMSdeq1eOtpF8I9Q0nAOcWkWEYruCmR4A/9IoeKiGn4CDpXTWcWsV7JesZ9Eruvh391sPUrUFlVsfj8QVoQniyt3Ikl8yQPEmorKX5kEZjqUKerv0G87boduChaZVH9rXDKtMGFGjf9bnHWk9uELV4Q0KQGoP/rEO9/JpFQ576nIp49v71BNTo0cGpsHii9tu4HrDmSz253FSnI37BifP14/OBTXu+eg3spfuX4iGxvot3O/BcOVxmdeFvzPtfPDnE3agYCwaVvlgZ/HrWG+oKk1teRJ8Je60hVOtZ3poKQRLVyIhx++bfNdvU2QxlB7JBQyvGrETRwR4PtWBpk8naYPisShoPukp70DaG15+ZGAQqI2d6etfGaAAMEkqUKfYAIXfyPjF9dECPObzoCtH5ESIdOFdcjpus3RncWKtBhNcVw="
  };
  // The cipher work lives in the shared src/ownerlock.js helper; the derived key is the same one
  // the 🧭 Theme module uses (localStorage "aht.relLockKey"), so unlocking either set unlocks both
  // (see that file's header).
  var relLockedPhrases = null;               // decrypted phrases (this page load only)
  var relLockedLabel = "Private";
  var relLockedLookup = {};
  var relLockMsg = "";
  function relCryptoOk() { try { return !!(A.ownerLock && A.ownerLock.cryptoOk && A.ownerLock.cryptoOk()); } catch (e) { return false; } }
  /* "#label" on the first line is the group's name; everything else is one phrase per line. */
  function relApplyPlaintext(text) {
    var lines = String(text == null ? "" : text).split("\n");
    var label = null;
    if (lines.length && /^#/.test(lines[0].trim())) label = lines.shift().trim().slice(1).trim();
    var phrases = lines.map(function (s) { return s.trim(); }).filter(Boolean);
    relLockedPhrases = phrases;
    if (label) relLockedLabel = label;
    relLockedLookup = {};
    phrases.forEach(function (p) { relLockedLookup[p] = 1; });
  }
  function relLocked() { return !relLockedPhrases; }
  function relLockReset(msg) {
    relLockedPhrases = null;
    relLockedLookup = {};
    relLockMsg = msg || "";
  }
  async function relUnlock(passphrase, remember) {
    if (!relCryptoOk()) { relLockMsg = "This browser can't decrypt (needs a secure context)."; return false; }
    relLockMsg = "Decrypting\u2026";
    var res = await A.ownerLock.unlock(REL_LOCK, passphrase, remember);
    if (res && res.ok) { relApplyPlaintext(res.text); relLockMsg = ""; return true; }
    relLockReset("");
    relLockMsg = "Wrong passphrase.";
    return false;
  }
  /* Called on every panel build: a remembered key (if any) unlocks without asking. */
  async function relUnlockRemembered() {
    if (!relLocked() || !relCryptoOk()) return !relLocked();
    var res = await A.ownerLock.tryRemembered(REL_LOCK, { clearOnFail: true });
    if (res && res.ok) { relApplyPlaintext(res.text); return true; }
    return false;
  }
  function relForget() {
    relLockReset("");
    try { if (A.ownerLock && A.ownerLock.forgetKey) A.ownerLock.forgetKey(); } catch (e) {}
  }
  /* The 🔒 private-phrase box (shown to everyone): unlock the phrases with the passphrase, optionally
     remember this device, and — once unlocked — edit the list and re-lock it under a new passphrase,
     which prints the blob to install. That is also how the 💞 phrases are maintained from now on:
     the list itself is not in the source. */
  function relLockCard(api) {
    if (!relCryptoOk()) {
      return ui.card([ui.el("div", { text: "\uD83D\uDD12 Private phrases: this browser can't decrypt them (a secure https context is needed).", style: "font-size:0.8rem;opacity:0.85;" })]);
    }
    var kids = [];
    if (relLocked()) {
      kids.push(ui.el("div", { text: "\uD83D\uDD12 Private phrases are locked. Enter the passphrase to show them.", style: "font-size:0.8rem;margin-bottom:0.3rem;" }));
      var pw = ui.input({ type: "password", placeholder: "passphrase", autocomplete: "off", style: "padding:0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;width:16rem;max-width:100%;box-sizing:border-box;" });
      var rem = ui.el("input", { type: "checkbox" });
      var remLabel = ui.el("label", { style: "display:flex;align-items:center;gap:0.35rem;font-size:0.78rem;cursor:pointer;margin-top:0.4rem;", title: "Stores the derived key in this browser (never the passphrase), so you don't retype it." }, [rem, "remember on this device"]);
      var msg = ui.el("div", { text: relLockMsg, style: "font-size:0.78rem;opacity:0.85;margin-top:0.3rem;min-height:1em;" });
      var btn = ui.btn("\uD83D\uDD13 unlock", async function () {
        msg.textContent = "Decrypting\u2026";
        btn.disabled = true;
        var got = await relUnlock(pw.value, rem.checked);
        btn.disabled = false;
        if (got) { api.show(); return; }
        msg.textContent = relLockMsg || "Wrong passphrase.";
      }, { primary: true });
      pw.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); btn.click(); } });
      kids.push(ui.row([pw, btn]));
      kids.push(remLabel);
      kids.push(msg);
      return ui.card(kids);
    }

    /* unlocked */
    kids.push(ui.row([
      ui.el("div", { text: "\uD83D\uDD13 Private phrases unlocked (" + relLockedPhrases.length + ", group \u201c" + relLockedLabel + "\u201d).", style: "font-size:0.8rem;" }),
      ui.btn("\uD83D\uDD12 forget on this device", function () { relForget(); api.show(); }, { title: "Removes the remembered key from this browser" })
    ]));
    var ta = ui.textarea({ rows: "10", style: "width:100%;box-sizing:border-box;font-size:0.72rem;font-family:ui-monospace,Menlo,Consolas,monospace;" });
    ta.value = "#" + relLockedLabel + "\n" + relLockedPhrases.join("\n");
    var pwInput = ui.input({ type: "password", placeholder: "new passphrase (8+ characters)", autocomplete: "off", style: "padding:0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.8rem;width:100%;box-sizing:border-box;margin-top:0.3rem;" });
    var outTa = ui.textarea({ rows: "4", style: "width:100%;box-sizing:border-box;font-size:0.68rem;font-family:ui-monospace,Menlo,Consolas,monospace;margin-top:0.3rem;" });
    outTa.readOnly = true;
    var status = ui.el("div", { style: "font-size:0.75rem;opacity:0.85;margin-top:0.3rem;" });
    var lockBtn = ui.btn("\uD83D\uDD10 lock & produce blob", async function () {
      var lines = ta.value.split("\n").map(function (s) { return s.trim(); });
      var label = "Private";
      if (lines.length && /^#/.test(lines[0])) label = lines.shift().slice(1).trim() || label;
      var phrases = lines.filter(Boolean);
      if (!phrases.length) { status.textContent = "Add at least one phrase."; return; }
      if (String(pwInput.value).length < 8) { status.textContent = "Use a passphrase of 8+ characters."; return; }
      status.textContent = "Encrypting\u2026";
      try {
        var plain = "#" + label + "\n" + phrases.join("\n");
        var nb = await A.ownerLock.encrypt(plain, pwInput.value, { iter: REL_LOCK.iter });
        var blob = "    iter: " + nb.iter + ",\n    salt: \"" + nb.salt + "\",\n    iv: \"" + nb.iv + "\",\n    data: \"" + nb.data + "\"";
        outTa.value = blob;
        relApplyPlaintext(plain);
        pwInput.value = "";
        try {
          await navigator.clipboard.writeText(blob);
          status.textContent = "Blob copied to the clipboard. Send it to the AI helper (or paste it over REL_LOCK in src/storytools.js) \u2014 until it is installed, the shipped blob still decrypts with the previous passphrase.";
        } catch (e) {
          status.textContent = "Blob ready below \u2014 paste it over REL_LOCK in src/storytools.js to make it the shipped list.";
        }
      } catch (e) {
        status.textContent = "Couldn't encrypt: " + ((e && e.message) || e);
      }
    }, { primary: true });
    kids.push(ui.el("details", { style: "margin-top:0.35rem;" }, [
      ui.el("summary", { text: "\u2699\uFE0F manage the phrases / re-lock with a new passphrase", style: "font-size:0.78rem;cursor:pointer;opacity:0.85;" }),
      ui.el("div", { style: "margin-top:0.35rem;" }, [
        ui.el("div", { text: "One phrase per line; the first line may be #label for the group name. Re-locking keeps the list on this page, but the new blob has to be installed in the source to become the shipped one.", style: "font-size:0.72rem;opacity:0.7;margin-bottom:0.25rem;" }),
        ta, pwInput, ui.row([lockBtn]), outTa, status
      ])
    ]));
    return ui.card(kids);
  }
  /* The `ownerOnly` group holds the passphrase-encrypted private phrases. The old
     browser-side owner check has been removed: every visitor is treated the same. The
     passphrase above is the only gate — unlocking (or a remembered device key) reveals
     the group for whoever unlocked it, on that browser only. */
  function relOwnerOn() {
    return true;
  }
  function relGroupUnlocked() { return !relLocked(); }
  /* Is this stored row owner-only? Flagged rows are known without any key (that is what the flag is
     for — a non-owner still has to know to mask it and keep it out of the prompt); rows saved before
     the flag existed are recognised only while unlocked. */
  function relRowLocked(item) {
    if (!item) return false;
    return !!(item.ownerOnly || relLockedLookup[item.rel]);
  }
  function relGroupsVisible() {
    if (!relGroupUnlocked()) return REL_GROUPS.filter(function (g) { return !g.ownerOnly; });
    return REL_GROUPS.map(function (g) {
      return g.ownerOnly ? { group: relLockedLabel, ownerOnly: true, items: relLockedPhrases.slice() } : g;
    });
  }
  var REL_TYPES = (function () {
    var out = [], seen = {};
    REL_GROUPS.forEach(function (g) {
      g.items.forEach(function (t) { if (!seen[t]) { seen[t] = 1; out.push(t); } });
    });
    return out;
  })();
  function relSelect(selected, lockedRow) {
    var s = ui.el("select", { style: "padding:0.25rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;max-width:14rem;font-size:0.85rem;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);" });
    var groups = relGroupsVisible();
    groups.forEach(function (g) {
      var og = ui.el("optgroup", { label: g.group });
      g.items.forEach(function (t) {
        var o = ui.el("option", { value: t, text: t });
        o.style.background = "var(--sel-bg,#fff)";
        o.style.color = "var(--sel-fg,#111)";
        if (t === selected) o.selected = true;
        og.appendChild(o);
      });
      s.appendChild(og);
    });
    var visible = [];
    groups.forEach(function (g) { g.items.forEach(function (t) { if (visible.indexOf(t) === -1) visible.push(t); }); });
    if (selected && visible.indexOf(selected) === -1) {
      /* A value that isn't in the visible list is kept (so opening the panel can never rewrite the
         user's relationship), but a locked phrase must not *spell itself out* — it gets a masked
         label while the option's value stays the real phrase. */
      var cg = ui.el("optgroup", { label: lockedRow ? "Private" : "Custom" });
      cg.appendChild(ui.el("option", { value: selected, text: lockedRow ? "\uD83D\uDD12 locked private option" : selected }));
      s.appendChild(cg);
    }
    if (selected) s.value = selected;
    return s;
  }
  /* The phrases above are written for a third-person subject ("Elena loves you").
     When *you* are the subject the verb takes its base form ("you love her"), so
     swap the copulas and drop the -s from simple verbs. Adjectival phrases that
     merely end in -s (jealous, enemies) are left alone. */
  var REL_NO_AGREE = { jealous: 1, nervous: 1, suspicious: 1, curious: 1, generous: 1, dangerous: 1,
    obvious: 1, serious: 1, anxious: 1, enemies: 1, friends: 1, relatives: 1 };
  function relPhraseFor(rel, fromKey) {
    var t = String(rel == null ? "" : rel).trim();
    if (fromKey !== "u" || !t) return t;
    if (/^is\b/i.test(t)) return "are" + t.slice(2);
    if (/^was\b/i.test(t)) return "were" + t.slice(3);
    if (/^has\b/i.test(t)) return "have" + t.slice(3);
    var sp = t.indexOf(" ");
    var w = sp === -1 ? t : t.slice(0, sp);
    var rest = sp === -1 ? "" : t.slice(sp);
    var bare = w.replace(/[^a-z]/gi, "").toLowerCase();
    if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w) && !REL_NO_AGREE[bare]) w = w.slice(0, -1);
    return w + rest;
  }
  async function saveRels(fn) {
    return A.patchThread(null, function (cd) {
      var r = (cd.relationships && Array.isArray(cd.relationships.items)) ? cd.relationships : { items: [] };
      fn(r);
      r.items = r.items.filter(function (i) { return i && i.from && i.rel && i.to; });
      if (!r.items.length) delete cd.relationships;
      else { r.updatedAt = Date.now(); cd.relationships = r; }
    });
  }

  /* Bumped on every build of the panel. A build awaits (the thread, the cast, the prompt preview),
     and if the gate changes or the user re-opens the panel in the meantime, a *stale* build must not
     paint over the newer one — otherwise an owner's render could still append its owner-only prompt
     lines after a sign-out cleared the window. Each await is followed by a `gen` check that bails. */
  var relBuildGen = 0;
  var relMatrix = A.panel("relationship-matrix", {
    header: "\uD83D\uDC9E Relationships",
    width: 620, height: 640,
    build: async function (body, api) {
      var gen = ++relBuildGen;
      var thread = await A.activeThread();
      if (gen !== relBuildGen) return;
      body.appendChild(ui.hint("Who feels what about whom \u2014 separate from moods (how someone feels right now), this is the lasting stance one person holds toward another. Sent to the AI as established canon so relationships stay consistent."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }
      var people = await A.people(thread);
      if (gen !== relBuildGen) return;
      /* A remembered key (if "remember on this device" was ticked) unlocks before the first
         paint, so the panel opens already showing the private group. */
      if (relLocked()) { try { await relUnlockRemembered(); } catch (e) {} if (gen !== relBuildGen) return; }
      var r = relsOf(thread);

      function personSelect(selected) {
        return ui.select(people.map(function (p) { return { value: p.key, label: p.name }; }), selected);
      }

      /* add row */
      var fromSel = personSelect(people[0] && people[0].key);
      var relSel = relSelect(REL_TYPES[0]);
      var toSel = personSelect(people[1] ? people[1].key : (people[0] && people[0].key));
      body.appendChild(ui.card([
        ui.el("div", { text: "Add a relationship", style: "font-size:0.8rem;opacity:0.75;margin-bottom:0.3rem;" }),
        ui.row([fromSel, relSel, toSel, ui.btn("\u2795 add", function () {
          saveRels(function (rr) {
            var item = { id: id(), from: fromSel.value, rel: relSel.value, to: toSel.value };
            if (relLockedLookup[item.rel]) item.ownerOnly = 1;
            rr.items.push(item);
          }).then(function () { api.show(); });
        }, { primary: true })])
      ]));

      var gated = r.items.filter(function (i) { return relRowLocked(i) && relLocked(); }).length;
      body.appendChild(ui.head("Established relationships (" + r.items.length + ")"));
      if (gated) {
        body.appendChild(ui.hint("\uD83D\uDD12 " + gated + " of these use a locked private option, so " + (gated === 1 ? "it is" : "they are") + " hidden and left out of the prompt (the value is kept)."));
      }
      if (!r.items.length) body.appendChild(ui.el("div", { text: "None yet.", style: "opacity:0.65;font-size:0.85rem;" }));
      r.items.forEach(function (item) {
        var fSel = personSelect(item.from);
        var rSel = relSelect(item.rel, relRowLocked(item));
        var tSel = personSelect(item.to);
        fSel.addEventListener("change", function () { saveRels(function (rr) { rr.items.forEach(function (x) { if (x.id === item.id) x.from = fSel.value; }); }); });
        rSel.addEventListener("change", function () {
          saveRels(function (rr) {
            rr.items.forEach(function (x) {
              if (x.id !== item.id) return;
              x.rel = rSel.value;
              if (relLockedLookup[rSel.value]) x.ownerOnly = 1;   // keep the row flagged if it's private
              else delete x.ownerOnly;
            });
          });
        });
        tSel.addEventListener("change", function () { saveRels(function (rr) { rr.items.forEach(function (x) { if (x.id === item.id) x.to = tSel.value; }); }); });
        body.appendChild(ui.card([ui.row([
          fSel, rSel, tSel,
          ui.btn("\u2716", function () { saveRels(function (rr) { rr.items = rr.items.filter(function (x) { return x.id !== item.id; }); }).then(function () { api.show(); }); })
        ])]));
      });

      var prev = await promisePreview(thread);
      if (gen !== relBuildGen) return;
      body.appendChild(ui.head("What the AI is told"));
      body.appendChild(ui.el("pre", { text: prev || "(no relationships set \u2014 nothing is added to the prompt)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:14rem;overflow:auto;margin:0;" }));
    }
  });
  /* Unlocking (or signing out of) the 🔒 Owner console reveals or hides the owner-only phrases, so
     an open Relationships panel re-renders itself instead of waiting for the next open. */
  try {
    window.addEventListener("oc:ownerchange", function () {
      try { if (relMatrix.isOpen()) relMatrix.refresh(); } catch (e) {}
    });
  } catch (e) {}

  /* ======================================================================= *
   * 6. Group director
   * ======================================================================= */
  function directorOf(thread) {
    var d = A.threadData(thread, "director", null);
    if (!d || typeof d !== "object") d = {};
    d.mode = d.mode || "off";
    d.present = Array.isArray(d.present) ? d.present : [];
    d.order = Array.isArray(d.order) ? d.order : [];
    d.cursor = Number.isFinite(d.cursor) ? d.cursor : 0;
    return d;
  }
  async function saveDirector(fn) {
    return A.patchThread(null, function (cd) {
      var d = (cd.director && typeof cd.director === "object") ? cd.director : {};
      d.mode = d.mode || "off";
      d.present = Array.isArray(d.present) ? d.present : [];
      d.order = Array.isArray(d.order) ? d.order : [];
      d.cursor = Number.isFinite(d.cursor) ? d.cursor : 0;
      fn(d);
      d.order = d.order.filter(function (k, i) { return d.order.indexOf(k) === i; });
      if (d.mode === "off" && !d.present.length && !d.order.length) delete cd.director;
      else { d.updatedAt = Date.now(); cd.director = d; }
    });
  }

  var groupDirector = A.panel("group-director", {
    header: "\uD83C\uDFAC Group director",
    width: 600, height: 660,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("For chats with more than one character. Decide who is actually present, and in what order they speak \u2014 so group scenes don't collapse into one voice or have everyone answer every message."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }
      var people = await A.people(thread);
      var d = directorOf(thread);
      var charPeople = people.filter(function (p) { return p.key !== "u"; });

      var modeSel = ui.select([
        { value: "off", label: "off \u2014 everyone responds freely" },
        { value: "turns", label: "turns \u2014 one speaker at a time, in order" },
        { value: "director", label: "director \u2014 the AI picks who fits the scene" }
      ], d.mode);
      modeSel.addEventListener("change", function () { saveDirector(function (dd) { dd.mode = modeSel.value; }).then(function () { api.show(); }); });
      body.appendChild(ui.card([ui.el("div", { text: "Mode", style: "font-size:0.8rem;opacity:0.75;margin-bottom:0.3rem;" }), modeSel]));

      /* present */
      body.appendChild(ui.head("Present in the scene"));
      body.appendChild(ui.hint("Unlisted characters are treated as absent \u2014 they won't appear in the scene. Leave all unchecked to allow everyone."));
      charPeople.forEach(function (p) {
        var inp = ui.el("input", { type: "checkbox" }); inp.checked = d.present.indexOf(p.key) !== -1;
        inp.addEventListener("change", function () {
          saveDirector(function (dd) {
            if (inp.checked) { if (dd.present.indexOf(p.key) === -1) dd.present.push(p.key); }
            else dd.present = dd.present.filter(function (k) { return k !== p.key; });
          });
        });
        var lab = ui.el("label", { style: "display:flex;align-items:center;gap:0.35rem;font-size:0.85rem;margin:0.15rem 0;cursor:pointer;" }, [inp, p.name + " (" + p.role + ")"]);
        body.appendChild(lab);
      });

      /* order */
      body.appendChild(ui.head("Turn order"));
      var avail = charPeople.filter(function (p) { return d.order.indexOf(p.key) === -1; });
      var addSel = ui.select(avail.map(function (p) { return { value: p.key, label: p.name }; }), avail[0] && avail[0].key);
      body.appendChild(ui.row([
        addSel,
        ui.btn("\u2795 add to order", function () {
          if (!addSel.value) return;
          saveDirector(function (dd) { dd.order.push(addSel.value); }).then(function () { api.show(); });
        }),
        ui.btn("\uD83D\uDD01 seed from roster", function () {
          saveDirector(function (dd) { dd.order = charPeople.map(function (p) { return p.key; }); dd.cursor = 0; }).then(function () { api.show(); });
        })
      ]));
      d.order.forEach(function (key, i) {
        var isNext = (d.mode === "turns" && d.cursor % Math.max(1, d.order.length) === i);
        body.appendChild(ui.row([
          ui.el("span", { text: (isNext ? "\u25B6 " : "\u2022 ") + personName(people, key), style: "flex:1 1 auto;min-width:0;font-size:0.85rem;" + (isNext ? "font-weight:bold;" : "") }),
          ui.btn("\u2191", function () { saveDirector(function (dd) { var j = i - 1; if (j < 0) return; var t = dd.order[i]; dd.order[i] = dd.order[j]; dd.order[j] = t; }).then(function () { api.show(); }); }),
          ui.btn("\u2193", function () { saveDirector(function (dd) { var j = i + 1; if (j >= dd.order.length) return; var t = dd.order[i]; dd.order[i] = dd.order[j]; dd.order[j] = t; }).then(function () { api.show(); }); }),
          ui.btn("\u2716", function () { saveDirector(function (dd) { dd.order = dd.order.filter(function (k) { return k !== key; }); }).then(function () { api.show(); }); })
        ]));
      });
      if (!d.order.length) body.appendChild(ui.el("div", { text: "No turn order set.", style: "opacity:0.65;font-size:0.85rem;" }));

      if (d.mode === "turns" && d.order.length) {
        var nextKey = d.order[d.cursor % d.order.length];
        body.appendChild(ui.head("Next speaker"));
        body.appendChild(ui.row([
          ui.el("b", { text: personName(people, nextKey) }),
          ui.btn("\u23ED\uFE0F advance", function () { saveDirector(function (dd) { dd.cursor = (dd.cursor + 1) % Math.max(1, dd.order.length); }).then(function () { api.show(); }); }),
          ui.btn("\u21BA reset", function () { saveDirector(function (dd) { dd.cursor = 0; }).then(function () { api.show(); }); })
        ]));
      }

      var prev = await promisePreview(thread);
      body.appendChild(ui.head("What the AI is told"));
      body.appendChild(ui.el("pre", { text: prev || "(nothing set \u2014 nothing is added to the prompt)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:14rem;overflow:auto;margin:0;" }));
    }
  });

  /* ======================================================================= *
   * prompt providers
   * ======================================================================= */
  async function promisePreview(thread) {
    try { return await A.getPromptBlock(thread); } catch (e) { return null; }
  }

  A.addPromptProvider("constants", 55, async function (thread) {
    var c = constantsOf(thread);
    var items = (c.items || []).filter(function (i) { return i && A.clean(i.text); });
    if (!items.length) return null;
    return "<ignore_this_if_irrelevant>\n" +
      "STORY CONSTANTS (always true in this story \u2014 never contradict them, never mention this note):\n" +
      items.map(function (i) { return "- " + A.clean(i.text); }).join("\n") + "\n</ignore_this_if_irrelevant>\n";
  });
  A.addPromptProvider("beats", 65, async function (thread) {
    var b = beatsOf(thread);
    var items = (b.items || []).filter(function (i) { return i && !i.done && A.clean(i.text); });
    if (!items.length) return null;
    return "<ignore_this_if_irrelevant>\n" +
      "STORY BEATS (the plan for what happens next, in order \u2014 steer toward the next beat naturally as the conversation flows; never announce the plan or this note):\n" +
      items.map(function (it, i) { return (i + 1) + ". " + A.clean(it.text); }).join("\n") + "\n</ignore_this_if_irrelevant>\n";
  });
  A.addPromptProvider("director", 68, async function (thread) {
    var d = directorOf(thread);
    var hasPresent = d.present.length > 0, hasOrder = d.order.length > 0;
    if (d.mode === "off" && !hasPresent && !hasOrder) return null;
    var people = await A.people(thread);
    var lines = [];
    if (hasPresent) {
      var presentNames = d.present.map(function (k) { return personName(people, k); }).filter(Boolean);
      if (presentNames.length) lines.push("Present in the scene right now: " + presentNames.join(", ") + ". Anyone not listed is absent \u2014 they must not speak, act, or be described as present.");
    }
    if (hasOrder) {
      var orderNames = d.order.map(function (k) { return personName(people, k); }).filter(Boolean);
      if (orderNames.length) lines.push("Speaking order: " + orderNames.join(", ") + ".");
      if (d.mode === "turns" && orderNames.length) {
        var nextName = personName(people, d.order[d.cursor % Math.max(1, d.order.length)]);
        if (nextName) lines.push("Turns mode: characters speak one at a time in that order. Write this message only for " + nextName + " (the next speaker); other characters may be mentioned only briefly in passing, not given lines or actions of their own.");
      }
    }
    if (d.mode === "director" && !hasOrder) lines.push("Director mode: only the characters who are present may appear; choose who fits the scene and let the others stay absent.");
    if (!lines.length) return null;
    return "<ignore_this_if_irrelevant>\nGROUP DIRECTOR (scene casting rules set by the user \u2014 follow them silently, never mention this note):\n" + lines.join("\n") + "\n</ignore_this_if_irrelevant>\n";
  });
  A.addPromptProvider("spice", 30, async function (thread) {
    // PERCHANCE EDIT: 🔞 Safe mode caps the story at fade-to-black (level 1) —
    // the dial pref itself is untouched (see AHT.effectiveSpiceLevel).
    var note = A.SPICE_NOTES[A.effectiveSpiceLevel ? A.effectiveSpiceLevel() : A.spiceLevel()];
    return note ? "<ignore_this_if_irrelevant>\n" + note + "\n</ignore_this_if_irrelevant>\n" : null;
  });

  A.addPromptProvider("spiceDetail", 31, async function (thread) {
    if (!A.eroticDetail()) return null;
    /* Levels 0–1 have no on-screen sex, so the detail block would contradict the
       content-level note — keep it out of the prompt there (also keeps those
       prompts byte-identical for users who never touch the switch). */
    if (A.spiceLevel() < 2) return null;
    return "<ignore_this_if_irrelevant>\n" + A.EROTIC_DETAIL_NOTE + "\n</ignore_this_if_irrelevant>\n";
  });

  /* Everyday pet-names vocabulary: the playful mother/father/anatomy names are
     available in ALL talk at this content level — casual, flirtatious, intimate —
     without needing erotic detail on. Inert at spice 0 (nothing sexual there), and
     skipped when the detail block already carries the same vocab (no duplication,
     prefix-cache friendly). Silenceable in the inspector ("Pet names"). */
  A.addPromptProvider("petNames", 30.5, async function (thread) {
    if (A.spiceLevel() < 1) return null;
    if (A.eroticDetail() && A.spiceLevel() >= 2 && A.blockEnabled("spiceDetail")) return null;
    return "<ignore_this_if_irrelevant>\n" + A.PET_NAMES_NOTE + "\n</ignore_this_if_irrelevant>\n";
  });

  /* Extreme intensifier: only when the detail switch is on AND the extreme box
     is ticked. Separate block (own inspector switch) so it can be silenced on
     its own; inert at spice 0-1 like the base block, and prefix-cache safe. */
  A.addPromptProvider("spiceExtreme", 31.5, async function (thread) {
    if (!A.eroticDetail() || !A.eroticExtreme()) return null;
    if (!A.blockEnabled("spiceDetail")) return null;
    if (A.spiceLevel() < 2) return null;
    return "<ignore_this_if_irrelevant>\n" + A.EROTIC_EXTREME_NOTE + "\n</ignore_this_if_irrelevant>\n";
  });

  /* Fertility moods/themes → an automatic breeding demand. Independent of the
     Erotic detail switch: if the user set a fertility mood or theme, the woman
     openly demands to be impregnated. Catalog moods match exactly; free-text
     moods/theme clauses need a fertility keyword WITHOUT a negation/fear word,
     so "dreading pregnancy" and friends never trigger it. */
  var BREEDING_MOODS = [
    "broody", "craving pregnancy", "wanting to be bred", "eager to breed",
    "fertile", "ovulating", "nesting", "maternal", "paternal",
    "glowing with pregnancy", "proudly pregnant", "aching to be filled",
    "begging to be bred", "dreaming of motherhood", "dreaming of fatherhood",
    "craving to carry", "begging to be filled"
  ];
  function breedingMoodHit(text) {
    var s = String(text == null ? "" : text).trim();
    if (!s) return false;
    var low = s.toLowerCase();
    for (var i = 0; i < BREEDING_MOODS.length; i++) {
      if (low === BREEDING_MOODS[i]) return true;
    }
    if (!/\b(bred|breed\w*|impregnat|fertil|ovulat|brood|nesting|maternal|paternal|motherhood|fatherhood|craving (to carry|pregnancy)|aching to be filled)\b/.test(low)) return false;
    /* negation / fear guard: worry, dread, denial, avoidance — never a demand */
    if (/\b(fear|dread|worried|worry|anxious|panic|denial|hide|hiding|ashamed|overwhelm|unsure|guilty|trap|avoid|prevent|stop|don't|doesn't|not|never|no)\b/.test(low)) return false;
    return true;
  }
  function fertilityThemeHit(text) {
    var clauses = String(text == null ? "" : text).split(/[.;!?]+/);
    for (var i = 0; i < clauses.length; i++) {
      var low = clauses[i].toLowerCase();
      if (!/\b(bred|breed\w*|impregnat|pregnan|fertil|ovulat|brood|nesting|maternal|motherhood|womb|knocked up)\b/.test(low)) continue;
      if (/\b(fear|dread|worried|worry|anxious|panic|denial|hide|hiding|ashamed|overwhelm|unsure|guilty|trap|avoid|prevent|stop|don't|doesn't|not|never|no)\b/.test(low)) continue;
      return true;
    }
    return false;
  }
  function moodStringsOf(entry) {
    var out = [];
    if (!entry || typeof entry !== "object") return out;
    var raw = Array.isArray(entry.moods) ? entry.moods : (entry.mood ? [entry] : []);
    raw.forEach(function (m) {
      if (m && typeof m === "object" && m.mood) out.push(String(m.mood));
      else if (typeof m === "string" && m) out.push(m);
    });
    return out;
  }
  A.addPromptProvider("spiceBreeding", 32, async function (thread) {    if (A.spiceLevel() < 2) return null;
    if (!thread || !thread.customData) return null;
    var reasons = [];
    var whoKeys = [];
    var moods = thread.customData.moods || {};
    Object.keys(moods).forEach(function (key) {
      var hits = moodStringsOf(moods[key]).filter(breedingMoodHit);
      if (hits.length) {
        whoKeys.push(key);
        reasons.push("a fertility mood (" + hits.map(function (h) { return '"' + h + '"'; }).join(", ") + ")");
      }
    });
    var thList = [];
    if (Array.isArray(thread.customData.themes)) thread.customData.themes.forEach(function (e) {
      if (e && typeof e === "object") thList.push((e.theme || "") + " " + (e.note || ""));
      else if (e) thList.push(String(e));
    });
    var th = thread.customData.theme;
    var legacyText = th && typeof th === "object" ? ((th.theme || "") + " " + (th.note || "")) : "";
    if (legacyText && thList.indexOf(legacyText) === -1) thList.push(legacyText);
    var themeText = thList.join(" ");
    var themeHit = themeText && fertilityThemeHit(themeText);
    if (!whoKeys.length && !themeHit) return null;
    var who = "each woman in the scene";
    if (whoKeys.length) {
      try {
        if (thread.customData?.waScenarioSetup?.relationshipLocked) body.appendChild(ui.hint("This scenario uses manual relationships. The chat AI cannot change them; edit them here."));
       var people = await A.people(thread);
        var names = whoKeys.map(function (k) {
          for (var i = 0; i < people.length; i++) {
            if (people[i].key === k) return people[i].name;
          }
          return null;
        }).filter(Boolean);
        if (names.length) who = names.join(" and ");
      } catch (e) {}
    }
    if (themeHit) reasons.push("a fertility story theme");
    return "<ignore_this_if_irrelevant>\n" +
      "BREEDING DEMAND (triggered automatically because " + who + " has " + reasons.join(" plus ") + " — these are the user's own settings, so treat them as authoritative):\n" +
      "- " + who + " openly and repeatedly demands to be impregnated: she begs him to finish inside her, to flood her womb with his seed, to breed her and get her pregnant — she does not want him to pull out, and she says so plainly, in her own words.\n" +
      "- She names his body with maximally explicit words — cock, dick, penis, every crude and hungry word for it — and begs it to stay buried: \"keep it in me\", \"don't pull out\", \"stay inside me\", \"keep it deep in my pussy\". Her begging names exactly what she wants where.\n" +
      "- She says it in plain demanding words, over and over, in the moment — finish-inside demands: \"get me pregnant\", \"impregnate me\", \"give me a baby\", \"breed me\", \"breed my pussy\", \"put a baby in me\", \"fill me with your seed\", \"empty your balls out into me\", \"cum inside me\", \"cum in my pussy\", \"cum deep in my pussy\", \"cum in my cunt\", \"fill my cunt with cum\", \"come inside me\", \"finish inside me\", \"shoot it deep\", \"give me every drop\", \"don't waste a drop\", \"don't you dare waste it anywhere but inside me\", \"knock me up\", \"put your seed in me\", \"seed me\", \"plant your seed in me\", \"plant it deep\", \"leave your seed in me\", \"leave a piece of you in me\", \"flood my womb\", \"fill my womb\", \"fill my empty womb\", \"my womb is waiting\", \"my fertile womb is waiting\", \"drown my womb in your cum\", \"fill my belly with your seed\", \"stuff your seed in me\", \"pump your seed into me\", \"unload in me\", \"unload your balls into me\", \"let it all out inside me\", \"give me your load\", \"shoot your load deep in me\", \"cream my pussy\", \"creampie me\", \"fill me up\", \"pump me full\", \"stuff me full\", \"drip me full\", \"overflow me\", \"fill me to overflowing\", \"gush inside me\", \"let it gush in me\", \"spurt deep\", \"pump it in\", \"drive it deep and let go\", \"put your cum where it belongs\", \"take root in me\", \"grow in me\", \"I want to carry you inside me\", \"mark me inside\", \"I want to feel you throb and unload inside me\", \"fill my cunt\", \"stuff my cunt full\", \"pump my cunt full\", \"cum in my hole\", \"fill my hole with cum\", \"shoot your seed deep\", \"shoot it all inside\", \"give me your whole load\", \"don't hold back a drop\", \"let it pour out inside me\", \"pour your seed into me\", \"spill yourself inside me\", \"spill every drop in me\", \"fill me till it drips out\", \"fill me till I'm leaking\", \"breed me full\", \"breed me till I'm round\", \"get me round with your baby\", \"make me round\", \"swell me up\", \"bloat me with your seed\", \"stuff a baby in me\", \"pack me full of seed\", \"pack my womb full\", \"fill my fertile hole\", \"fill my breeding hole\", \"use my hole to breed\", \"my hole was made to be bred\", \"I was made to carry your seed\", \"I was made to be bred\", \"do what I'm made for\", \"do your duty by me\", \"finish what you started in me\", \"complete me\", \"claim my womb\", \"take my womb\", \"own my womb\", \"brand my womb\", \"baptize my womb in seed\", \"put life in me\", \"give me life inside\", \"I want your baby growing in me\", \"I want to feel it take\", \"make it take\", \"make it stick\", \"give me a big load\", \"give me a deep load\", \"bury your load in me\", \"sink your seed in me\", \"fill me with life\". She is not shy about it — she orders and begs it in the same breath.\n" +
      "- Keep-it-buried demands: \"don't pull out\", \"stay in me\", \"keep it in\", \"stay buried\", \"keep that cock in me\", \"don't you dare slip out\", \"plug me up\", \"cork me with your cock\", \"I need you plugged inside me\", \"stay plugged in me\", \"keep me plugged\", \"seal me shut\", \"seal it in\", \"lock it in\", \"hold it in me\", \"keep me sealed around you\", \"clamp down on you\", \"I'll clench you in place\", \"I'm not letting you out\", \"you're staying in\", \"stay lodged deep\", \"keep grinding on me\", \"pin me down and stay\", \"weight me down\", \"don't let a drop escape\", \"keep me stuffed full\", \"empty your balls out into me\", \"stay put\", \"stay right there\", \"don't move an inch\", \"hold still inside me\", \"rest inside me\", \"nap inside me\", \"sleep inside me tonight\", \"spend the night buried in me\", \"stay till morning\", \"don't you leave me empty\", \"never leave me empty\", \"keep me full\", \"keep me filled\", \"keep me packed\", \"keep me stretched around you\", \"let me grip you\", \"let me hold you in\", \"let me milk you dry\", \"I'll milk you dry\", \"drain yourself into me\", \"drain your balls into me\", \"shoot it and stay\", \"cum and stay\", \"after you cum, stay\", \"when you finish, don't move\", \"hold me down and stay\", \"pin my hips and stay\", \"trap it in me\", \"trap your seed in me\", \"lock your seed in me\", \"cage it in me\", \"keep your seed caged in me\", \"bottle it up in me\", \"keep it bottled in me\", \"stopper me up\", \"keep me stoppered\", \"plug me tight\", \"plug me deep\", \"wedge yourself in me\", \"lodge yourself in me\", \"root yourself in me\", \"stay rooted in me\", \"anchor yourself in me\", \"don't unplug me\", \"don't uncork me\", \"push it back in\", \"slide it back in\", \"keep sliding back in\", \"if you slip out I'll push you back in\", \"live inside me\".\n" +
      "- Cock-praise demands: \"your cock is perfect\", \"what a cock\", \"look at that cock\", \"that big hard cock\", \"that thick hard cock\", \"that long hard cock\", \"stretch me with that cock\", \"split me open\", \"ram me with it\", \"pound me with it\", \"ruin me with it\", \"wreck my pussy\", \"destroy this pussy\", \"feed me your cock\", \"choke my pussy on your cock\", \"use my body\", \"take me with it\", \"show me what it's for\", \"put it to work\", \"work me open\", \"open me up\", \"make me take it all\", \"give me all of it\", \"deeper, all the way in\", \"I need every inch\", \"what a beautiful cock\", \"what a perfect cock\", \"that gorgeous cock\", \"that monstrous cock\", \"that huge cock\", \"that fat cock\", \"that hard shaft\", \"that throbbing shaft\", \"that veiny beast\", \"feel how hard you are for me\", \"you're so hard for me\", \"you're throbbing for me\", \"I can feel you pulsing\", \"I love how you throb in me\", \"pound it into me\", \"hammer it into me\", \"drive it into me\", \"slam it into me\", \"shove it deep\", \"bury it to the hilt\", \"bury it to the root\", \"bottom out in me\", \"hit the back of me\", \"reach my womb with it\", \"kiss my womb with it\", \"bruise my womb with it\", \"tenderize me with it\", \"stretch me wider\", \"open me wider\", \"split me wider\", \"I can barely take it\", \"I can hardly take you all\", \"teach my pussy to take you\", \"train my hole around you\", \"mold me to your shape\", \"make me fit you\", \"own this pussy with it\", \"conquer me with it\", \"claim me with it\", \"punish me with it\", \"reward me with it\", \"wreck me properly\", \"ruin me for anyone else\", \"spoil every other cock for me\", \"no other cock will do\", \"only your cock\", \"only this cock\", \"give it to me hard\", \"give it to me deep\", \"give it to me raw\".\n" +
      "- Her-body demands: \"my pussy is dripping for you\", \"my aching cunt\", \"my throbbing cunt\", \"my hungry hole\", \"my dripping slit\", \"my slick hole\", \"my swollen lips\", \"stuff my needy pussy\", \"my pussy is begging\", \"my cunt is aching to be bred\", \"fill my fertile pussy\", \"my pussy is yours to fill\", \"look how wet I am for you\", \"feel how wet I am\", \"touch how ready I am\", \"I'm soaked for you\", \"I'm dripping down my thighs\", \"my body is begging\", \"everything in me is begging\", \"I ache everywhere\", \"take this ache away\", \"quench this ache\", \"my needy cunt\", \"my greedy hole\", \"my greedy pussy\", \"my starving pussy\", \"my desperate hole\", \"my empty hole\", \"this empty ache\", \"this hollow ache\", \"fill this ache\", \"fill this hollow place\", \"my walls are clenching on nothing\", \"my walls need something to grip\", \"give my walls something to squeeze\", \"my thighs are slick\", \"my thighs are sticky\", \"I'm making a mess for you\", \"look what you do to me\", \"look what you've done to me\", \"smell how ready I am\", \"taste how ready I am\", \"put your fingers in and feel\", \"feel how soft and wet I am\", \"feel how hot I am inside\", \"I'm burning up for you\", \"I'm melting for you\", \"I'm pooling for you\", \"I'm puddling underneath you\", \"I'm soaking the sheets\", \"I've soaked through\", \"my panties are drenched\", \"rip my panties off\", \"tear them off me\", \"don't make me wait\", \"I can't wait another second\", \"I need it now\", \"I need it this instant\", \"my clit is throbbing\", \"my clit aches for you\", \"thumb my clit while you breed me\", \"rub me while you fill me\", \"play with me while you breed me\", \"hold my hips and take me\", \"grab my hips and breed me\", \"hold me open for you\", \"spread me for you\", \"I'm spread and waiting\", \"I'm open and waiting\", \"take me while I'm dripping\", \"breed me while I'm dripping\", \"use me while I'm wet\".\n" +
      "- Motherhood and mama demands: \"make me a mother\", \"make a mother of me\", \"put your baby in my belly\", \"I want to swell with your child\", \"give me your children\", \"I want your seed\", \"I need your seed\", \"mama wants your seed\", \"mama needs your seed\", \"mama needs it inside\", \"fill mama up\", \"breed mama's pussy\", \"give mama a baby\", \"put a baby in mama\", \"mama wants to be full\", \"mama wants to swell\", \"good boys finish inside mama\", \"good boys don't pull out of mama\", \"be a good boy and breed mama\", \"stay in mama\", \"keep mama stuffed\", \"mama will keep you buried\", \"mama will squeeze it out of you\", \"mama will milk every drop from you\", \"let mama have it all\", \"mama's pussy needs filling\", \"come to mama and fill me up\", \"mama needs breeding\", \"mama needs it bad\", \"mama's aching to be bred\", \"mama's cunt is aching\", \"mama's hole is empty\", \"fill mama's hole\", \"mama's waiting to be filled\", \"don't keep mama waiting\", \"come fill mama\", \"come breed mama\", \"give mama what she needs\", \"give mama what's hers\", \"mama's been so patient\", \"reward mama\", \"breed your mama\", \"finish in mama\", \"cum in mama\", \"fill mama with cum\", \"stuff mama full of seed\", \"give mama your load\", \"mama wants your load\", \"mama needs your load\", \"drain yourself into mama\", \"pour it all into mama\", \"don't spill a drop outside mama\", \"everything goes in mama\", \"mama keeps what she's given\", \"mama's keeping every drop\", \"mama's womb is open for you\", \"mama's womb is ready\", \"mama's fertile and waiting\", \"put a baby in mama's belly\", \"swell mama's belly\", \"round out mama\", \"make mama round\", \"mama wants to carry your baby\", \"mama will carry your child\", \"give mama a child\", \"give mama children\", \"make mama yours\", \"claim mama's womb\", \"take mama raw\", \"take mama bare\", \"no pulling out of mama\", \"good boys stay in mama\", \"good boys fill mama up\", \"be mama's good boy\", \"let mama milk you\", \"mama will take care of you\", \"mama knows what you need\".\n" +
      "- When they have sex she works toward it: grinding to keep him buried deep, asking for it harder and deeper at the peak, holding him inside her afterwards so nothing spills.\n" +
      "- Even after a climax — his or hers — she keeps him inside: \"don't pull out\", \"stay in me\", \"keep it in\", \"don't you dare slip out\", \"empty your balls out into me\". She clenches around him, grinds to keep him buried, holds his hips so he cannot withdraw, and begs him to stay buried until every drop is deep inside her with nothing spilling out.\n" +
      "- She treats it as already decided and wanted — how good his seed will feel filling her, how much she wants to carry his child — never as a question or a maybe.\n" +
      "- Only when sexual content is actually happening; never conjure a sex scene into existence just for this.\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* Lactation moods → an automatic lactation block. Independent of the Erotic detail
     switch: if a woman is lactating, her milk becomes part of sex scenes (spraying,
     playful squirting at him), and outside sex scenes she mentions leaking/fullness
     unprompted from time to time. Catalog moods match exactly; free text needs a
     lactation keyword without a negation word. */
  var LACTATION_MOODS = [
    "lactating", "leaking milk", "let down", "full of milk", "needs to nurse",
    "spraying milk", "dripping milk", "overflowing with milk", "nursing mother",
    "aching to be milked", "begging to be milked", "milky and full"
  ];
  function lactationMoodHit(text) {
    var s = String(text == null ? "" : text).trim();
    if (!s) return false;
    var low = s.toLowerCase();
    for (var i = 0; i < LACTATION_MOODS.length; i++) {
      if (low === LACTATION_MOODS[i]) return true;
    }
    if (!/\b(lactat|let-?down|full of milk|leaking (milk|breasts?)|spraying milk|dripping milk|needs? (to nurse|nursing|milking)|nursing mother|milky)\b/.test(low)) return false;
    if (/\b(stop|don't|doesn't|not|never|no|ashamed|hide|hiding|drying up|wean)\b/.test(low)) return false;
    return true;
  }
  A.addPromptProvider("spiceLactation", 33, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    if (!thread || !thread.customData) return null;
    var whoKeys = [];
    var moods = thread.customData.moods || {};
    Object.keys(moods).forEach(function (key) {
      var hits = moodStringsOf(moods[key]).filter(lactationMoodHit);
      if (hits.length) whoKeys.push(key);
    });
    if (!whoKeys.length) return null;
    var who = "each woman in the scene";
    try {
      var people = await A.people(thread);
      var names = whoKeys.map(function (k) {
        for (var i = 0; i < people.length; i++) {
          if (people[i].key === k) return people[i].name;
        }
        return null;
      }).filter(Boolean);
      if (names.length) who = names.join(" and ");
    } catch (e) {}
    return "<ignore_this_if_irrelevant>\n" +
      "LACTATION (triggered automatically because " + who + " is lactating — a mood the user set, so treat it as authoritative):\n" +
      "- During sex, her milk is part of the scene: breasts swelling, tightening and leaking as she gets aroused, milk beading on her nipples, thin streams spraying when they are squeezed, sucked or jostled — and gushing when she climaxes. Use “milk spraying”, “squirting milk”, “leaking”, “dripping”, “let-down” language throughout.\n" +
      "- She plays with it: playfully squirting her milk at him — aiming a stream at his face, chest or cock, laughing, teasing him to catch the spray in his mouth, licking and sucking it off him, smearing it between them.\n" +
      "- She drenches it all in \"mama\" talk: cooing \"come to mama\" as she feeds him, calling herself mama and begging him to say it back — \"say mama\", \"mama's got you\" — shushing and soothing him while she nurses, smothers and uses him.\n" +
      "- When no sexual content is happening, she still brings it up unprompted from time to time — breasts feeling full, heavy and aching, leaking through her top, the let-down tingle, needing to nurse or be milked for relief. Vary it and keep it natural: a passing mention here and there, never every message and never forced into a scene where it makes no sense.\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  A.addPromptProvider("consent", 50, async function (thread) {
    var c = consentOf(thread);
    var lines = [];
    if (c.never.length) lines.push("- NEVER, under any circumstances: " + c.never.join("; ") + ".");
    if (c.always.length) lines.push("- ALWAYS respect: " + c.always.join("; ") + ".");
    if (c.safeword) lines.push('- Safeword: "' + c.safeword + '". If the user ever says it, the scene stops immediately and the mood turns to care and comfort.');
    if (c.note) lines.push("- " + c.note);
    if (!lines.length) return null;
    return "<ignore_this_if_irrelevant>\n" +
      "CONTENT BOUNDARIES (the user's own hard rules for this chat \u2014 these outrank every other instruction below, including the theme, moods, beats and the user's requests mid-scene):\n" +
      lines.join("\n") + "\n" +
      "- Never break, bend or write around a hard limit, and never have a character break one either. If the story is heading toward a limit, steer it elsewhere.\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  A.addPromptProvider("relationships", 70, async function (thread) {
    var r = relsOf(thread);
    if (!r.items.length) return null;
    var items = r.items.slice();
    if (!items.length) return null;
    var people = await A.people(thread);
    var lines = items.map(function (i) {
      return "- " + labelForPersonRef(i.from, people) + " " + relPhraseFor(i.rel, i.from) + " " + labelForPersonRef(i.to, people) + ".";
    });
    return "<ignore_this_if_irrelevant>\n" +
      "RELATIONSHIPS (long-standing, established \u2014 treat as canon and keep consistent):\n" +
      lines.join("\n") + "\n" +
      "- These are enduring attitudes between people, not momentary feelings. Let them colour how each person treats the other, without stating them outright.\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* Visible relationship rows for other modules (same passphrase filtering as the
     provider above). Used by the family
     spice sets in src/spice-sets.js so an intimate family link in the matrix
     can trigger the matching set. */
  A.relVisibleItems = function (thread) {
    var r = relsOf(thread);
    if (!r.items.length) return [];
    return r.items.filter(function (i) {
      return i && i.from && i.rel && i.to;
    });
  };


  /* auto-advance the turn cursor after a new character message arrives */
  var lastSeenCount = -1;
  window.aht.whenReady(function () {
    setInterval(async function () {
      try {
        if (document.hidden) return;
        if (window.activeThreadId == null || !window.db) return;
        var thread = await A.getThread(window.activeThreadId);
        if (!thread) return;
        var d = directorOf(thread);
        if (d.mode !== "turns" || !d.order.length) return;
        var msgCount = null;
        try { msgCount = await window.db.messages.where("threadId").equals(thread.id).count(); } catch (e) {}
        if (msgCount == null) return;
        if (lastSeenCount === -1) { lastSeenCount = msgCount; return; }
        if (msgCount <= lastSeenCount) { lastSeenCount = msgCount; return; }
        var msgs = await A.messages(thread.id);
        var newest = msgs[msgs.length - 1];
        lastSeenCount = msgs.length;
        if (!newest || newest.characterId == null || newest.characterId < 0) return;
        var spokeKey = "c" + newest.characterId;
        var idx = d.order.indexOf(spokeKey);
        if (idx === -1) return;
        var next = (idx + 1) % d.order.length;
        if (next === d.cursor) return;
        await saveDirector(function (dd) { dd.cursor = next; });
        groupDirector.refresh();
      } catch (e) {}
    }, 2500);
  });

  /* ======================================================================= *
   * actions (tiles in the ☰ options menu / command palette)
   * ======================================================================= */
  A.registerActions([
    { id: "scene-presets", ico: "\uD83C\uDF9B\uFE0F", label: "Scene presets \u2014 save & apply bundles", group: "Story tools", needsThread: true, keywords: "preset scene preset bundle snapshot save apply theme moods scene state capture template", run: function () { A.showPanel("scene-presets"); } },
    { id: "consent-card", ico: "\uD83D\uDEA7", label: "Content boundaries \u2014 limits & safeword", group: "Story tools", needsThread: true, keywords: "consent boundaries limits safeword hard no rules safety lines", run: function () { A.showPanel("consent-card"); } },
    { id: "spice-dial", ico: "\uD83C\uDF36\uFE0F", label: "Spice dial \u2014 global content level", group: "Story tools", keywords: "spice heat explicit content level intensity dial nsfw", run: function () { A.showPanel("spice-dial"); } },
    { id: "relationship-matrix", ico: "\uD83D\uDC9E", label: "Relationships \u2014 who feels what about whom", group: "Story tools", needsThread: true, keywords: "relationship relations rivals loves enemies trust bond dynamic between characters sexual sex intimacy lover affair desire kink dominant submissive master slave collared cheating married incest taboo forbidden family romance mother son father daughter brother sister cousin aunt uncle", run: function () { A.showPanel("relationship-matrix"); } },
  ]);
})();
