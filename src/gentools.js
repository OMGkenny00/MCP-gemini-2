/* ============================================================================
   gentools — prompt-side tools built on window.aht.

   Loaded as a classic <script> at the end of index.html (after chatops.js).

   Tools:
     prompt-inspector    see exactly what's being sent to the AI, block by block,
                         with token estimates and per-block on/off switches
     image-consistency   a fixed, exact appearance "lock" per person, injected
                         into the prompt so generated images stay consistent
   ========================================================================== */
(function () {
  "use strict";
  if (!window.aht || window.aht.gentools) return;
  var A = window.aht;
  var ui = A.ui;
  A.gentools = { installed: true };
  function id() { return A.uid(); }

  /* AI call that keeps the character/thread in context for good output */
  function estimateTokens(text) { return Math.max(0, Math.round(String(text || "").length / 4)); }

  /* 🧾 real token counts when the plugin exposes them (same counter the app budgets with),
     falling back to the rough estimate above. */
  var __metaCache = null, __metaAt = 0;
  function countTokensReal(text) {
    text = String(text == null ? "" : text);
    try {
      if (__metaCache && Date.now() - __metaAt < 60000 && __metaCache.countTokens) {
        return __metaCache.countTokens(text);
      }
      var plugin = (window.root && window.root.aiTextPlugin) || window.aiTextPlugin;
      if (plugin) {
        __metaCache = plugin({ getMetaObject: true });
        __metaAt = Date.now();
        if (__metaCache && __metaCache.countTokens) return __metaCache.countTokens(text);
      }
    } catch (e) {}
    return estimateTokens(text);
  }

  /* The exact document sent to the AI, assembled from a record. */
  function fullRawText(rec) {
    if (!rec) return "";
    var parts = [rec.instruction || ""];
    if (rec.startWith) parts.push("\n\n>>> STARTWITH (the reply must continue from this — hidden from you, shown to the AI):\n" + rec.startWith);
    if (rec.stopSequences && rec.stopSequences.length) {
      parts.push("\n\n>>> STOP SEQUENCES (the reply ends when one of these appears):\n" + rec.stopSequences.map(function (s) { return JSON.stringify(s); }).join("\n"));
    }
    return parts.join("").trim();
  }

  /* ======================================================================= *
   * 1. Prompt inspector
   * ======================================================================= */
  /* Known marker strings that begin a labelled block in the bot-reply instruction. */
  var KNOWN = [
    { re: /Important general notes:/, label: "General notes & writing guidelines", key: null },
    { re: /NOTE: In case it/, label: "Character descriptions", key: null },
    { re: /The messages so far:/, label: "Chat transcript", key: null },
    { re: /# Story setting/, label: "Story setting (narrative)", key: null },
    { re: /facts_and_memories|ignore_this_if_irrelevant/, label: "Memories & lore", key: null },
    { re: /CURRENT SCENE STATE/, label: "Scene state", key: null },
    { re: /current_scene_state/, label: "Scene state", key: null },
    { re: /If you want to add an AI-generated image/, label: "Image instructions", key: null },
    { re: /All story characters should speak/, label: "Speaking rules", key: null },
    { re: /REPLY_INSTRUCTION:/, label: "Reply instruction", key: null },
    { re: /REMINDER for writing /, label: "Reminder message", key: null },
    { re: /MANUAL MOODS \(/, label: "\uD83C\uDFAD Manual moods", key: "moods" },
    { re: /STORY THEMES? \(/, label: "\uD83E\uDDED Story theme", key: "theme" },
    { re: /CONTENT BOUNDARIES \(/, label: "\uD83D\uDEA7 Content boundaries", key: "consent" },
    { re: /STORY BEATS \(/, label: "\uD83E\uDE9C Story beats", key: "beats" },
    { re: /STORY CONSTANTS \(/, label: "\uD83D\uDCCC Story constants", key: "constants" },
    { re: /RELATIONSHIPS \(/, label: "\uD83D\uDC9E Relationships", key: "relationships" },
    { re: /PLOT DEVICES \(/, label: "\uD83C\uDFAD Plot devices", key: "plotdevices" },
    { re: /SCENE CAST & TURNS \(/, label: "\uD83C\uDFAC Cast & turns", key: "director" },
    { re: /STORY TIMELINE \(/, label: "\uD83D\uDCC5 Story timeline", key: "timeline" },
    { re: /CONTENT LEVEL \(/, label: "\uD83C\uDF36\uFE0F Content level (spice dial)", key: "spice" },
    { re: /PET NAMES \(/, label: "🗣️ Pet names", key: "petNames" },
    { re: /EROTIC DETAIL \(/, label: "\uD83C\uDF36\uFE0F Erotic detail", key: "spiceDetail" },
    { re: /EROTIC EXTREME \(/, label: "\uD83C\uDF36\uFE0F Erotic extreme", key: "spiceExtreme" },
    { re: /BREEDING DEMAND \(/, label: "\uD83C\uDF3E Breeding demand", key: "spiceBreeding" },
    { re: /LACTATION \(/, label: "\uD83E\uDD5B Lactation", key: "spiceLactation" },
    { re: /ORAL FIXATION \(/, label: "\uD83D\uDC8B Oral fixation", key: "spiceOral" },
    { re: /ORGASM CONTROL \(/, label: "\uD83C\uDF9A Orgasm control", key: "spiceEdging" },
    { re: /OVERSTIMULATION \(/, label: "\uD83D\uDCA5 Overstimulation", key: "spiceOverstim" },
    { re: /EXHIBITIONISM \(/, label: "\uD83D\uDC40 Exhibitionism", key: "spiceExhibit" },
    { re: /BELLY WORSHIP \(/, label: "\uD83E\udd70 Belly worship", key: "spiceBelly" },
    { re: /MARKING & CLAIMING \(/, label: "\uD83D\udc3e Marking & claiming", key: "spiceMarking" },
    { re: /CREAMPIE AFTERMATH \(/, label: "\uD83C\udf6f Creampie aftermath", key: "spiceCreampie" },
    { re: /AFTERCARE \(/, label: "\uD83D\udc9e Aftercare", key: "spiceAftercare" },
    { re: /REASSURANCE IN INTENSITY \(/, label: "\uD83E\udd17 Reassurance", key: "spiceReassure" },
    { re: /FILTH LADDER \(/, label: "\uD83D\udca6 Filth ladder", key: "spiceFilth" },
    { re: /POSITIONS PLAYBOOK \(/, label: "\uD83D\udca5 Positions playbook", key: "spicePositions" },
    { re: /BACKDOOR PLAY \u2014 OPT-IN \(/, label: "\uD83C\udf51 Backdoor (opt-in)", key: "spiceBackdoor" },
    { re: /WATERSPORTS \u2014 OPT-IN \(/, label: "\uD83D\udca6 Watersports (opt-in)", key: "spiceWatersports" },
    { re: /MOTHER & SON \u2014 OPT-IN \(/, label: "\ud83d\udc69\u200d\ud83d\udc66 Mother & son (opt-in)", key: "spiceIncestMother" },
    { re: /FATHER & DAUGHTER \u2014 OPT-IN \(/, label: "\ud83d\udc68\u200d\ud83d\udc67 Father & daughter (opt-in)", key: "spiceIncestFather" },
    { re: /BROTHER & SISTER \u2014 OPT-IN \(/, label: "\ud83d\udc6b Brother & sister (opt-in)", key: "spiceIncestSibling" },
    { re: /EXTENDED FAMILY \u2014 OPT-IN \(/, label: "\ud83e\udd1d Extended family (opt-in)", key: "spiceIncestExtended" },    { re: /SHARED MEMORIES \(/, label: "🧠 Shared memory", key: "sharedMemory" },
    { re: /IMAGE CONSISTENCY \(/, label: "\uD83D\uDDBC\uFE0F Image consistency", key: "imageLock" },
    { re: /EMOJI STYLE \(/, label: "\uD83D\uDE00 Emoji style", key: "emoji" },
    { re: /VULGARITY \(/, label: "\uD83E\uDD2C Vulgarity", key: "vulgarity" },
    { re: /VARIETY \(/, label: "✨ Variability", key: "variability" },
    { re: /CHARACTERISTICS \(/, label: "\ud83c\udfad Characteristics", key: null },
    { re: /AGREEABLENESS \(/, label: "\uD83D\uDE07 Agreeableness", key: "agreeableness" },
    { re: /PLAYFULNESS \(/, label: "\uD83E\uDD2A Playfulness", key: "playfulness" },
    { re: /ACTIVITY \(|ENERGY \(/, label: "\u26A1 Energy", key: "energy" },
    { re: /SOCIABILITY \(/, label: "\uD83D\uDCAC Sociability", key: "sociability" },
    { re: /TIDINESS \(/, label: "\uD83E\uDDFC Tidiness", key: "tidiness" },
    { re: /DOMINANCE \(/, label: "\u26D3\uFE0F Dominance", key: "dominance" },
    { re: /AGGRESSION \(/, label: "\uD83D\uDE21 Aggression", key: "aggression" },
    { re: /CURRENT SCENE STATE \(/, label: "\uD83D\uDCCD Scene state", key: null },
    { re: />>> TASK:/, label: "\uD83C\uDFAF Task & sampling notes", key: null }
  ];

  function segmentPrompt(instruction) {
    var text = String(instruction || "");
    if (!text) return [];
    var hits = [];
    KNOWN.forEach(function (k) {
      var m = k.re.exec(text);
      if (m) hits.push({ at: m.index, label: k.label, key: k.key });
    });
    hits.sort(function (a, b) { return a.at - b.at; });
    var out = [];
    if (!hits.length) return [{ label: "\uD83D\uDCC4 Full instruction", key: null, text: text }];
    if (hits[0].at > 0) out.push({ label: "\uD83D\uDCDC Chat transcript & general context", key: null, text: text.slice(0, hits[0].at) });
    hits.forEach(function (h, i) {
      var end = (i + 1 < hits.length) ? hits[i + 1].at : text.length;
      out.push({ label: h.label, key: h.key, text: text.slice(h.at, end) });
    });
    return out;
  }

  function blockToggleRow(key) {
    if (!key || !A.blockLabels[key]) return null;
    var on = A.blockEnabled(key);
    return ui.check("send this block to the AI", on, function (v) {
      A.setBlockEnabled(key, v);
      A.snack(v ? "Block enabled." : "Block disabled \u2014 it won't be sent from now on.");
    });
  }

  var promptInspector = A.panel("prompt-inspector", {
    header: "\uD83E\uDDFE Prompt inspector",
    width: 720, height: 700,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("The exact raw prompt sent to the AI for this chat - the full document, split into labelled blocks with token costs. Keeps the last 20 replies so you can see what changed (in-memory only, cleared on reload). Use the switches to stop sending any story-tools block you don't want."));

      var hist = A.promptHistory();
      // Deep link: the brain popup sets window.__promptInspectorSelectAt to a record timestamp.
      var wantAt = Number(window.__promptInspectorSelectAt) || null;
      window.__promptInspectorSelectAt = null;
      var defaultIdx = hist.length - 1;
      if (wantAt) {
        for (var wi = 0; wi < hist.length; wi++) {
          if (Number(hist[wi].at) === wantAt) defaultIdx = wi;
        }
      }
      var sel = ui.select(hist.slice().reverse().map(function (h, i) {
        var d = new Date(h.at);
        return { value: String(hist.length - 1 - i), label: (i === 0 ? "most recent - " : "") + d.toLocaleTimeString() };
      }), String(defaultIdx));
      var preview = ui.el("div", {});

      var copyAll = ui.btn("Copy full prompt", function () {
        var rec = A._prompts[Number(sel.value)];
        var txt = rec ? fullRawText(rec) : "";
        if (!txt) { A.snack("Nothing recorded yet."); return; }
        try { navigator.clipboard.writeText(txt); A.snack("Copied the full raw prompt."); } catch (e) { A.snack("Copy failed."); }
      });
      var downloadAll = ui.btn("Download .txt", function () {
        var rec = A._prompts[Number(sel.value)];
        var txt = rec ? fullRawText(rec) : "";
        if (!txt) { A.snack("Nothing recorded yet."); return; }
        A.download(txt, "raw-prompt-" + (rec.at || Date.now()) + ".txt");
        A.snack("Downloaded the raw prompt.");
      });

      function segCard(label, text, key) {
        var tok = countTokensReal(text);
        var head = ui.row([
          ui.el("b", { text: label, style: "flex:1 1 auto;min-width:0;font-size:0.86rem;" }),
          ui.el("span", { text: "~" + tok.toLocaleString() + " tok", style: "font-size:0.72rem;opacity:0.65;white-space:nowrap;" })
        ]);
        var kids = [head];
        var tog = key ? blockToggleRow(key) : null;
        if (tog) { kids.push(tog); }
        if (key && !A.blockEnabled(key)) {
          kids.push(ui.el("div", { text: "(currently switched OFF - not being sent)", style: "font-size:0.74rem;color:#d29922;" }));
        }
        var t = String(text).trim();
        kids.push(ui.el("pre", {
          text: t,
          style: "white-space:pre-wrap;word-break:break-word;font-size:0.7rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.4rem;max-height:13rem;overflow:auto;margin:0.25rem 0 0;"
        }));
        kids.push(ui.row([ui.btn("Copy", function () {
          try { navigator.clipboard.writeText(t); A.snack("Copied " + label + "."); } catch (e) { A.snack("Copy failed."); }
        })]));
        preview.appendChild(ui.card(kids));
      }

      async function renderRec() {
        preview.innerHTML = "";
        var rec = A._prompts[Number(sel.value)];
        var instruction = rec && (typeof rec.instruction === "string" ? rec.instruction : "");
        if (!instruction) {
          var live = null;
          try { live = await A.getPromptBlock(thread); } catch (e) {}
          preview.appendChild(ui.card([
            ui.el("div", { text: "No prompt recorded yet - send a message in this chat and it will appear here. In the meantime, here is the story-tools context currently being added:", style: "font-size:0.85rem;" }),
            ui.el("pre", { text: live || "(none - no story tools are contributing context right now)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:18rem;overflow:auto;margin:0.4rem 0 0;" })
          ]));
          if (!thread) preview.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" }));
          return;
        }

        var metaBits = [];
        try { metaBits.push(new Date(rec.at).toLocaleString()); } catch (e) {}
        if (rec.replyingCharacterName) metaBits.push("replying: " + rec.replyingCharacterName);
        if (rec.modelName) metaBits.push("model: " + rec.modelName);
        if (rec.hasImage) metaBits.push("+ an attached image (shown to the AI as a picture, not as text)");
        if (metaBits.length) {
          preview.appendChild(ui.el("div", { text: metaBits.join("  |  "), style: "font-size:0.76rem;opacity:0.7;margin:0.35rem 0 0;" }));
        }
        var sc = rec.locationScope;
        if (sc && sc.scoped) {
          preview.appendChild(ui.el("div", { text: "Location scope: written in " + (sc.locationName || "a location") + " - " + sc.excludedCount + " older message(s) from before the move were NOT sent.", style: "font-size:0.78rem;margin:0.2rem 0 0;" }));
        }

        var full = fullRawText(rec);
        var segs = segmentPrompt(instruction);
        var extraBlocks = (rec.startWith ? 1 : 0) + ((rec.stopSequences && rec.stopSequences.length) ? 1 : 0);
        preview.appendChild(ui.el("div", {
          text: (segs.length + extraBlocks) + " block(s) - ~" + countTokensReal(full).toLocaleString() + " tokens (instruction ~" + countTokensReal(instruction).toLocaleString() + (rec.startWith ? ", startWith ~" + countTokensReal(rec.startWith).toLocaleString() : "") + ") - " + full.length.toLocaleString() + " characters",
          style: "font-size:0.78rem;opacity:0.75;margin:0.35rem 0 0.5rem;"
        }));

        segs.forEach(function (seg) { segCard(seg.label, seg.text, seg.key); });
        if (rec.startWith) segCard("STARTWITH (the reply continues from this)", rec.startWith, null);
        if (rec.stopSequences && rec.stopSequences.length) {
          segCard("STOP SEQUENCES (the reply ends at one of these)", rec.stopSequences.map(function (x) { return JSON.stringify(x); }).join("\n"), null);
        }
      }

      sel.addEventListener("change", renderRec);
      if (hist.length) body.appendChild(ui.row([sel, copyAll, downloadAll]));
      body.appendChild(preview);
      await renderRec();

      /* live switches for each story-tools block, even before any prompt is recorded */
      body.appendChild(ui.head("Story-tools blocks"));
      body.appendChild(ui.hint("Story-tools context is OFF by default — none of the blocks below are sent until you turn the master switch on (the setting is global to this device)."));
      (function () {
        var masterOn = A.storyToolsEnabled ? A.storyToolsEnabled() : true;
        var status = ui.el("span", { text: masterOn ? "ON — blocks below are sent (unless switched off individually)" : "OFF — none of the blocks below are sent", style: "font-size:0.8rem;opacity:0.75;" });
        var masterCheck = ui.check("Send story-tools context to the AI (master switch)", masterOn, function (v) {
          if (A.setStoryToolsEnabled) A.setStoryToolsEnabled(v);
          A.snack(v ? "Story-tools context ON — selected blocks will be sent." : "Story-tools context OFF — none of the blocks below will be sent.");
          status.textContent = v ? "ON — blocks below are sent (unless switched off individually)" : "OFF — none of the blocks below are sent";
        });
        body.appendChild(ui.card([masterCheck, status]));
      })();
      var keys = ["theme", "moods", "emoji", "vulgarity", "variability", "agreeableness", "playfulness", "energy", "sociability", "tidiness", "dominance", "aggression", "consent", "beats", "relationships", "plotdevices", "director", "timeline", "spice", "petNames", "spiceDetail", "spiceExtreme", "spiceBreeding", "spiceLactation", "spiceOral", "spiceEdging", "spiceOverstim", "spiceExhibit", "spiceBelly", "spiceMarking", "spiceCreampie", "spiceAftercare", "spiceReassure", "spiceFilth", "spicePositions", "spiceBackdoor", "spiceWatersports", "spiceIncestMother", "spiceIncestFather", "spiceIncestSibling", "spiceIncestExtended", "sharedMemory", "imageLock"];
      // Nothing is gated: theme/moods switches are listed for everyone. The filter stays
      // for backward compatibility (older callers) — ownerOnlyBlockHidden() always
      // returns false now.
      if (window.ownerConsole && typeof window.ownerConsole.ownerOnlyBlockHidden === "function") {
        keys = keys.filter(function (k) { return !window.ownerConsole.ownerOnlyBlockHidden(k); });
      }
      keys.forEach(function (k) {
        var on = A.blockEnabled(k);
        var row = ui.row([
          ui.el("span", { text: A.blockLabels[k] || k, style: "flex:1 1 auto;min-width:0;font-size:0.85rem;" }),
          ui.check("send", on, function (v) { A.setBlockEnabled(k, v); })
        ]);
        body.appendChild(row);
      });
    }
  });

  /* ======================================================================= *
   * 2. Image consistency
   * ======================================================================= */
  async function patchCharacter(characterId, fn) {
    try {
      var c = await window.db.characters.get(characterId);
      if (!c) return null;
      var cd;
      try { cd = c.customData ? JSON.parse(JSON.stringify(c.customData)) : {}; } catch (e) { cd = {}; }
      var res = fn(cd, c);
      await window.db.characters.update(characterId, { customData: cd });
      return res;
    } catch (e) { console.error("[gentools] character update failed", e); return null; }
  }

  /* key -> lock text. Characters: character.customData.imageLock. User/narrator: thread.customData.imageLock[key] */
  async function locksFor(thread) {
    var people = await A.people(thread);
    var out = {};
    for (var i = 0; i < people.length; i++) {
      var p = people[i];
      if (p.characterId != null && p.characterId >= 0) {
        var c = await A.character(p.characterId);
        out[p.key] = (c && c.customData && c.customData.imageLock) || "";
      } else {
        var map = A.threadData(thread, "imageLock", {}) || {};
        out[p.key] = map[p.key] || "";
      }
    }
    return { people: people, locks: out };
  }

  async function setLock(thread, p, text) {
    text = A.clean(text);
    if (p.characterId != null && p.characterId >= 0) {
      await patchCharacter(p.characterId, function (cd) {
        if (text) cd.imageLock = text; else delete cd.imageLock;
      });
    } else {
      await A.patchThread(thread.id, function (cd) {
        var map = (cd.imageLock && typeof cd.imageLock === "object") ? cd.imageLock : {};
        if (text) map[p.key] = text; else delete map[p.key];
        if (Object.keys(map).length) cd.imageLock = map; else delete cd.imageLock;
      });
    }
  }

  var imageConsistency = A.panel("image-consistency", {
    header: "\uD83D\uDDBC\uFE0F Appearance notes for captions",
    width: 640, height: 700,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("These notes help the chat AI write consistent photo captions. They do not directly modify the image request. To set a base appearance or choose a saved outfit, use Main Character → Character appearance & outfits."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }

      var data = await locksFor(thread);
      var people = data.people;
      var locks = data.locks;

      function rerender() { api.show(); }

      people.forEach(function (p) {
        var isChar = p.characterId != null && p.characterId >= 0;
        var ta = ui.textarea({ value: locks[p.key] || "", rows: "3", placeholder: "e.g. tall and wiry, sharp grey eyes, black hair shaved at the sides, a thin scar through the left eyebrow, worn leather jacket over a grey hoodie" });
        var saveBtn = ui.btn("\uD83D\uDCBE save", async function () {
          await setLock(thread, p, ta.value);
          A.snack(A.clean(ta.value) ? "Locked " + p.name + "'s appearance." : "Cleared " + p.name + "'s lock.");
          rerender();
        }, { primary: true });
        var kids = [
          ui.row([
            ui.el("b", { text: p.name, style: "flex:1 1 auto;min-width:0;font-size:0.86rem;" }),
            ui.el("span", { text: p.role + (isChar ? " \u00b7 shared across chats" : " \u00b7 this chat only"), style: "font-size:0.72rem;opacity:0.65;" })
          ]),
          ta
        ];
        var btns = [];
        if (isChar) {
          btns.push(ui.btn("\u2728 extract from character", async function (e) {
            var btn = e.target, old = btn.textContent; btn.disabled = true; btn.textContent = "\u23F3 reading\u2026";
            try {
              var c = await A.character(p.characterId);
              if (!c) throw new Error("Character not found.");
              var src = A.clean(String(c.roleInstruction || "")) + "\n" + A.clean(String(c.description || ""));
              if (!src.trim()) throw new Error("This character has no description to read.");
              var out = await A.ai("Character name: " + c.name + "\n\nCharacter description/rules:\n" + src.slice(0, 4000) +
                "\n\n>>> TASK: Write ONE single sentence that is a precise, fixed physical description of this character suitable for an image generator \u2014 hair colour & style, eye colour, skin, face, build, distinguishing marks, and their typical outfit. Only include details supported by the description above; if something isn't stated, keep it generic. Reply with the sentence only, no preamble, under 60 words.", { maxTokens: 160 });
              if (!out) throw new Error("No description came back.");
              ta.value = out;
              await setLock(thread, p, out);
              A.snack("Extracted " + p.name + "'s appearance \u2014 check it and edit if needed.");
              rerender();
            } catch (err) { A.snack("Extract failed: " + ((err && err.message) || err)); btn.disabled = false; btn.textContent = old; }
          }));
        }
        btns.push(saveBtn);
        if (A.clean(locks[p.key])) btns.push(ui.btn("\u2716 clear", async function () { await setLock(thread, p, ""); A.snack("Cleared."); rerender(); }));
        kids.push(ui.row(btns));
        body.appendChild(ui.card(kids));
      });

      var prev = null;
      try { prev = await A.getPromptBlock(thread); } catch (e) {}
      body.appendChild(ui.head("What the AI is told (whole prompt's story-tools blocks)"));
      body.appendChild(ui.el("pre", { text: prev || "(no locks set \u2014 nothing is added to the prompt)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:16rem;overflow:auto;margin:0;" }));
      body.appendChild(ui.hint("Tip: 'extract from character' fills the lock from their character card. Edit it freely \u2014 whatever is in the box is what gets sent."));
    }
  });

  /* ======================================================================= *
   * prompt provider (image lock) — order 100, runs last
   * ======================================================================= */
  A.addPromptProvider("imageLock", 100, async function (thread) {
    var data = await locksFor(thread);
    var lines = [];
    data.people.forEach(function (p) {
      if (window.imgTools?.isExcluded(thread,{id:p.characterId ?? (p.key === "u" ? -1 : p.key === "n" ? -2 : Number(p.key))})) return;
      var lock = A.clean(data.locks[p.key]);
      if (lock) lines.push("- " + p.name + ": " + lock);
    });
    if (!lines.length) return null;
    return "<ignore_this_if_irrelevant>\n" +
      "IMAGE CONSISTENCY (each person's fixed, exact appearance \u2014 use these when writing any image description):\n" +
      lines.join("\n") + "\n" +
      "- Whenever you write an <image> prompt that includes any of these people, use these as fallback visual context, not a block to copy verbatim. Describe the visible moment and avoid repeating a character’s traits already established in the caption.\n" +
      "- Never alter, guess at or leave out their listed features. If the story has changed something on purpose (a new outfit, an injury, a haircut), apply that change consistently from then on.\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * actions
   * ======================================================================= */
  A.registerActions([
    { id: "prompt-inspector", ico: "\uD83E\uDDFE", label: "Prompt inspector \u2014 see what's sent to the AI", group: "Story tools", needsThread: true, keywords: "prompt inspector tokens context debug what is sent instruction blocks", run: function () { A.showPanel("prompt-inspector"); } },
    { id: "image-consistency", ico: "\uD83D\uDDBC\uFE0F", label: "Appearance notes for captions", group: "Story tools", needsThread: true, keywords: "image consistency lock appearance character look face outfit reference stable seed visual", run: function () { A.showPanel("image-consistency"); } }
  ]);
})();
