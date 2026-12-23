/* ============================================================================
   ahtools-core — shared plumbing for the AI-helper "story tools" suite.

   Loaded as a classic <script> at the very end of index.html (after appmenu.js).
   Defines window.aht, the single namespace every story tool builds on:

     - tiny DOM/pref/db/ai helpers                 (aht.esc, aht.pref, aht.ai, …)
     - thread customData read/patch                (aht.patchThread)
     - the people list for a chat                  (aht.people)
     - floating panel factory (one reused window per tool)
     - prompt-provider registry + aht.getPromptBlock(thread)
       (index.html's getBotReply calls this and injects the result)
     - block on/off toggles used by the prompt inspector
     - the global "spice dial" (scales mood/theme intensities too)
     - the action registry consumed by aht.__extraActions() -> cuAllActions()

   Durable source: src/ahtools-core.js — index.html references it by relative path.
   ========================================================================== */
(function () {
  "use strict";
  if (window.aht) return;

  var AHT = { version: 1 };

  /* ---------------------------------------------------------------- basics */
  AHT.esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  AHT.uid = function () { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); };
  AHT.clean = function (s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); };
  AHT.multiline = function (s) {
    return String(s == null ? "" : s).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  };
  AHT.clamp = function (n, lo, hi) { n = Number(n); if (!isFinite(n)) n = lo; return Math.max(lo, Math.min(hi, n)); };

  /* localStorage prefs, namespaced so they never collide with the app's keys */
  AHT.pref = {
    get: function (key, fallback) {
      try { var v = localStorage["aht." + key]; return v === undefined ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    set: function (key, val) {
      try { if (val === undefined) delete localStorage["aht." + key]; else localStorage["aht." + key] = JSON.stringify(val); }
      catch (e) {}
    }
  };

  AHT.snack = function (msg, opts) {
    try { if (window.cuSnack) return window.cuSnack(msg, opts); } catch (e) {}
    try { console.log("[aht]", msg); } catch (e) {}
  };

  AHT.download = function (data, filename) {
    try { if (window.downloadTextOrBlob) return window.downloadTextOrBlob(data, filename); } catch (e) {}
    try {
      var blob = data instanceof Blob ? data : new Blob([data], { type: "text/plain" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } catch (e) { console.error("[aht] download", e); }
  };

  /* one AI call, returns plain text */
  AHT.ai = async function (instruction, opts) {
    opts = opts || {};
    var plugin = (window.root && window.root.aiTextPlugin) || window.aiTextPlugin;
    if (!plugin) throw new Error("AI text plugin isn't available");
    var res = await plugin({ instruction: instruction, maxTokens: opts.maxTokens || 450 });
    var txt = (res && (res.text || res.message)) || (typeof res === "string" ? res : "");
    return String(txt || "").trim();
  };

  /* -------------------------------------------------------------------- db */
  AHT.getThread = async function (id) {
    try { if (id == null || !window.db) return null; return await window.db.threads.get(id); } catch (e) { return null; }
  };
  AHT.activeThread = async function () {
    if (window.activeThreadId == null) return null;
    return AHT.getThread(window.activeThreadId);
  };
  AHT.messages = async function (threadId) {
    try {
      var ms = await window.db.messages.where("threadId").equals(threadId).toArray();
      ms.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      return ms;
    } catch (e) { return []; }
  };
  AHT.character = async function (id) { try { return await window.db.characters.get(id); } catch (e) { return null; } };
  AHT.characters = async function () { try { return await window.db.characters.toArray(); } catch (e) { return []; } };

  /* who is EFFECTIVELY in this chat (the app's own roster: main character + participants + any
     reply-as rotation). Shared by src/multichar.js, src/scenetools.js and src/imagestyles.js,
     which each used to carry an identical private copy. */
  AHT.rosterIds = function (thread) {
    try { return window.getThreadEffectiveRosterIds ? (window.getThreadEffectiveRosterIds(thread) || []) : []; }
    catch (e) { return []; }
  };
  AHT.rosterCharacters = async function (thread) {
    var ids = AHT.rosterIds(thread);
    if (!ids.length) return [];
    var chars = [];
    try { chars = await window.db.characters.where("id").anyOf(ids).toArray(); } catch (e) { chars = []; }
    var byId = {};
    chars.forEach(function (c) { if (c) byId[c.id] = c; });
    return ids.map(function (id) { return byId[id]; }).filter(Boolean);
  };

  /* write thread.customData without clobbering what the app (or another tool) wrote */
  AHT.patchThread = async function (threadId, mutator) {
    if (threadId == null) threadId = window.activeThreadId;
    if (threadId == null) return null;
    var thread = await AHT.getThread(threadId);
    if (!thread) return null;
    var cd;
    try { cd = thread.customData ? JSON.parse(JSON.stringify(thread.customData)) : {}; } catch (e) { cd = {}; }
    var result = mutator(cd, thread);
    try { await window.db.threads.update(threadId, { customData: cd }); } catch (e) { console.error("[aht] thread update failed", e); }
    return result;
  };
  AHT.threadData = function (thread, key, fallback) {
    if (thread && thread.customData && thread.customData[key] !== undefined) return thread.customData[key];
    return fallback;
  };

  /* who is in this chat — the same keys the mood module uses:
     "u" = your own character, "n" = narrator, "c<id>" = a character */
  AHT.people = async function (thread) {
    var out = [];
    if (!thread) return out;
    var userName = "You", narratorName = "Narrator";
    try {
      var ms = await AHT.messages(thread.id);
      for (var i = ms.length - 1; i >= 0 && (userName === "You" || narratorName === "Narrator"); i--) {
        var m = ms[i];
        if (m.characterId === -1 && userName === "You" && m.name) userName = m.name;
        if (m.characterId === -2 && narratorName === "Narrator" && m.name) narratorName = m.name;
      }
    } catch (e) {}

    var ids = [];
    if (thread.characterId != null) ids.push(thread.characterId);
    (Array.isArray(thread.participantCharacterIds) ? thread.participantCharacterIds : []).forEach(function (id) {
      if (ids.indexOf(id) === -1) ids.push(id);
    });
    var chars = {};
    try { (await AHT.characters()).forEach(function (c) { chars[c.id] = c; }); } catch (e) {}

    out.push({ key: "u", name: userName, role: "your character", characterId: -1 });
    out.push({ key: "n", name: narratorName, role: "narrator", characterId: -2 });
    ids.forEach(function (id) {
      var c = chars[id];
      out.push({
        key: "c" + id,
        name: c ? c.name : ("Character " + id),
        role: id === thread.characterId ? "main character" : "in this chat",
        characterId: id
      });
    });
    return out;
  };

  /* speaker label for a message */
  AHT.messageSpeaker = function (m) {
    if (m.characterId === -1) return m.name || "You";
    if (m.characterId === -2) return m.name || "Narrator";
    return m.name || "Character";
  };
  AHT.messageText = function (m) { return String((m && (m.message != null ? m.message : m.content)) || ""); };

  /* ---------------------------------------------------------------- the ui */
  AHT.ui = {};
  AHT.ui.el = function (tag, props, kids) {
    var n = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === undefined || v === null) return;
      if (k === "style") { if (typeof v === "string") n.style.cssText = v; else Object.assign(n.style, v); }
      else if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "html") n.innerHTML = v;
      else if (k === "value") n.value = v;
      else if (k === "dataset") Object.keys(v).forEach(function (d) { n.dataset[d] = v[d]; });
      else if (k.slice(0, 2) === "on" && typeof v === "function") n.addEventListener(k.slice(2).toLowerCase(), v);
      else n.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) {
      if (c == null) return;
      n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return n;
  };
  AHT.ui.head = function (text) {
    return AHT.ui.el("div", { text: text, style: "font-size:0.74rem;opacity:0.7;font-weight:bold;letter-spacing:0.05em;text-transform:uppercase;margin:0.9rem 0 0.35rem;" });
  };
  AHT.ui.hint = function (text) {
    return AHT.ui.el("div", { text: text, style: "font-size:0.78rem;opacity:0.75;line-height:1.4;margin-bottom:0.5rem;" });
  };
  AHT.ui.btn = function (label, onClick, opts) {
    opts = opts || {};
    var b = AHT.ui.el("button", {
      type: "button", text: label, title: opts.title || "",
      style: "cursor:pointer;padding:0.3rem 0.65rem;border:1px solid var(--border-color,#ccc);background:" +
        (opts.primary ? "rgba(142,92,217,0.18)" : "transparent") + ";color:inherit;border-radius:var(--border-radius,6px);font-size:0.82rem;" +
        (opts.primary ? "font-weight:bold;" : "")
    });
    if (opts.disabled) b.disabled = true;
    b.addEventListener("click", onClick);
    return b;
  };
  AHT.ui.row = function (kids, extra) {
    return AHT.ui.el("div", { style: "display:flex;flex-wrap:wrap;gap:0.4rem;align-items:center;" + (extra || "") }, kids);
  };
  AHT.ui.input = function (props) {
    var base = { type: "text", style: "padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" };
    return AHT.ui.el("input", Object.assign(base, props || {}));
  };
  AHT.ui.textarea = function (props) {
    var base = { rows: "3", style: "width:100%;box-sizing:border-box;padding:0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;font-family:inherit;" };
    return AHT.ui.el("textarea", Object.assign(base, props || {}));
  };
  AHT.ui.card = function (kids, extra) {
    return AHT.ui.el("div", { style: "border:1px solid var(--border-color,#ccc);border-radius:9px;padding:0.5rem;background:rgba(128,128,128,0.06);margin-bottom:0.45rem;" + (extra || "") }, kids);
  };
  AHT.ui.select = function (options, selected, props) {
    var s = AHT.ui.el("select", Object.assign({ style: "padding:0.25rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;max-width:14rem;font-size:0.85rem;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);" }, props || {}));
    (options || []).forEach(function (o) {
      var val = typeof o === "string" ? o : o.value;
      var lab = typeof o === "string" ? o : o.label;
      var opt = AHT.ui.el("option", { value: val, text: lab });
      opt.style.background = "var(--sel-bg,#fff)";
      opt.style.color = "var(--sel-fg,#111)";
      if (String(val) === String(selected)) opt.selected = true;
      s.appendChild(opt);
    });
    return s;
  };
  AHT.ui.check = function (label, checked, onChange) {
    var inp = AHT.ui.el("input", { type: "checkbox" });
    inp.checked = !!checked;
    inp.addEventListener("change", function () { onChange(inp.checked); });
    var lab = AHT.ui.el("label", { style: "display:flex;align-items:center;gap:0.35rem;font-size:0.84rem;cursor:pointer;" }, [inp, label]);
    return lab;
  };

  /* ---------------------------------------------------------------- panels */
  AHT.panels = {};
  /* One reused floating window per tool. build(bodyEl, api) runs on every show. */
  AHT.panel = function (key, opts) {
    if (AHT.panels[key]) return AHT.panels[key];
    opts = opts || {};
    var api = {
      key: key,
      win: null,
      body: null,
      ensure: function () {
        if (api.win) return api.win;
        api.win = window.createFloatingWindow({
          header: opts.header || key,
          initialWidth: Math.min(opts.width || 560, Math.max(300, window.innerWidth - 24)),
          initialHeight: Math.min(opts.height || 560, Math.max(320, window.innerHeight - 60)),
          closeButtonAction: "hide"
        });
        api.body = api.win.bodyEl;
        return api.win;
      },
      show: async function () {
        api.ensure();
        // EDIT(wa): a panel grabbed inline can be left in a detached subtree
        // when the settings category re-renders; re-attach it so it can show
        // (and be caught inline again) instead of rebuilding invisibly.
        if (api.win.ctn && document.body && !document.body.contains(api.win.ctn)) document.body.appendChild(api.win.ctn);
        api.body.innerHTML = "";
        api.body.style.cssText = "overflow:auto; text-align:left; padding:0.6rem; box-sizing:border-box; -webkit-overflow-scrolling:touch;";
        try { await opts.build(api.body, api); }
        catch (e) {
          console.error("[aht] panel " + key, e);
          api.body.appendChild(AHT.ui.el("div", { text: "Couldn't build this panel: " + ((e && e.message) || e), style: "opacity:0.75;font-size:0.85rem;" }));
        }
        api.win.show();
      },
      hide: function () { if (api.win) api.win.hide(); },
      isOpen: function () { return !!(api.win && api.win.ctn && api.win.ctn.style.opacity !== "0"); },
      refresh: function () { if (api.isOpen()) api.show(); }
    };
    AHT.panels[key] = api;
    return api;
  };
  AHT.showPanel = function (key) {
    var p = AHT.panels[key];
    if (!p) { AHT.snack("That tool isn't ready yet."); return; }
    return p.show();
  };

  /* --------------------------------------------------- prompt integration */
  AHT.promptProviders = [];
  AHT.addPromptProvider = function (key, order, fn) {
    AHT.promptProviders.push({ key: key, order: order == null ? 100 : order, fn: fn });
  };
  AHT.disabledBlocks = function () { return AHT.pref.get("disabledBlocks", {}) || {}; };
  AHT.blockEnabled = function (key) { return !AHT.disabledBlocks()[key]; };
  AHT.setBlockEnabled = function (key, on) {
    var d = AHT.disabledBlocks();
    if (on) delete d[key]; else d[key] = 1;
    AHT.pref.set("disabledBlocks", d);
  };
  /* Master switch for the whole suite (prompt inspector). When OFF, getPromptBlock
     returns null so NONE of the story-tools blocks are sent — individual per-block
     switches are left untouched so turning the master back ON restores them. */
  AHT.storyToolsEnabled = function () {
    // On by default: story-tools blocks (moods, relationships, continuity
    // check, spice dial guidance, ...) ship unless the user turns the
    // master switch off in the prompt inspector.
    return AHT.pref.get("storyToolsEnabled", true) === true;
  };
  AHT.setStoryToolsEnabled = function (on) { AHT.pref.set("storyToolsEnabled", !!on); };
  AHT.blockLabels = {
    moods: "Moods", emoji: "Emoji style", vulgarity: "Vulgarity", variability: "Variability", agreeableness: "Agreeableness", playfulness: "Playfulness", energy: "Energy", sociability: "Sociability", tidiness: "Tidiness", dominance: "Dominance", aggression: "Aggression", consent: "Content boundaries", beats: "Story beats", constants: "Story constants",
    relationships: "Relationships", continuity: "Continuity check", scene: "Current scene", plotdevices: "Plot devices", director: "Cast & turns", timeline: "Story timeline",
    sharedMemory: "Shared memory (linked chats)",
    spice: "Content level (spice dial)", petNames: "Pet names (everyday vocabulary)", spiceDetail: "Erotic detail (spice dial)", spiceExtreme: "Erotic extreme (spice dial)", spiceBreeding: "Breeding demand (fertility moods/themes)", spiceLactation: "Lactation (nursing moods)",
    spiceOral: "Oral fixation", spiceEdging: "Orgasm control", spiceOverstim: "Overstimulation", spiceExhibit: "Exhibitionism",
    spiceBelly: "Belly worship", spiceMarking: "Marking & claiming", spiceCreampie: "Creampie aftermath", spiceAftercare: "Aftercare",
    spiceReassure: "Reassurance in intensity", spiceFilth: "Filth ladder", spicePositions: "Positions playbook",
    spiceBackdoor: "Backdoor play (opt-in)", spiceWatersports: "Watersports (opt-in)", spiceIncestMother: "Mother & son (opt-in)", spiceIncestFather: "Father & daughter (opt-in)", spiceIncestSibling: "Brother & sister (opt-in)", spiceIncestExtended: "Extended family (opt-in)", imageLock: "Image consistency"
  };
  AHT.getPromptBlock = async function (thread) {
    if (!thread) return null;
    if (!AHT.storyToolsEnabled()) return null;
    var blocks = [];
    var provs = AHT.promptProviders.slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    var safeMute = false;
    try { safeMute = !(window.__isMatureAllowed && window.__isMatureAllowed()); } catch (e) { safeMute = false; }
    for (var i = 0; i < provs.length; i++) {
      if (!AHT.blockEnabled(provs[i].key)) continue;
      // PERCHANCE EDIT: 🔞 Safe mode mutes the global erotic extras (see SAFE_MUTED_KEYS).
      if (safeMute && AHT.SAFE_MUTED_KEYS[provs[i].key]) continue;
      try {
        var b = await provs[i].fn(thread);
        if (b) blocks.push(b);
      } catch (e) { console.error("[aht] prompt provider " + provs[i].key, e); }
    }
    return blocks.length ? blocks.join("\n") : null;
  };

  /* ------------------------------------------------------- prompt inspector */
  // 🧾 the TRUE raw prompt: index.html records {threadId, instruction, hasImage, startWith,
  // stopSequences, modelName, replyingCharacterName, locationScope} on every reply, so the
  // inspector (src/gentools.js) can show the exact document sent to the AI — not just the
  // story-tools blocks. Keeps the last 20 (in-memory only, cleared on reload).
  AHT._prompts = [];
  AHT.recordPrompt = function (entry) {
    try {
      entry = entry || {};
      var instruction = entry.instruction;
      if (Array.isArray(instruction)) {
        instruction = instruction.filter(function (x) { return typeof x === "string"; }).join("\n");
      }
      AHT._prompts.push({
        at: Date.now(),
        threadId: entry.threadId != null ? entry.threadId : null,
        instruction: String(instruction || ""),
        hasImage: entry.hasImage === true,
        startWith: entry.startWith != null ? String(entry.startWith) : "",
        stopSequences: Array.isArray(entry.stopSequences) ? entry.stopSequences.slice() : [],
        modelName: entry.modelName != null ? String(entry.modelName) : "",
        replyingCharacterName: entry.replyingCharacterName != null ? String(entry.replyingCharacterName) : "",
        locationScope: entry.locationScope || null
      });
      if (AHT._prompts.length > 20) AHT._prompts.splice(0, AHT._prompts.length - 20);
    } catch (e) {}
  };
  AHT.lastPrompt = function () { return AHT._prompts[AHT._prompts.length - 1] || null; };
  AHT.promptHistory = function () { return AHT._prompts.slice(); };
  AHT.findPromptByAt = function (at) {
    at = Number(at);
    for (var i = AHT._prompts.length - 1; i >= 0; i--) {
      if (Number(AHT._prompts[i].at) === at) return { record: AHT._prompts[i], index: i };
    }
    return null;
  };

  /* ------------------------------------------------------------- spice dial */
  AHT.SPICE_LABELS = [
    "off \u2014 no sexual content at all",
    "fade to black",
    "suggestive only",
    "balanced (default)",
    "explicit",
    "maximum \u2014 explicit and ever-present"
  ];
  AHT.SPICE_NOTES = [
    "CONTENT LEVEL (set by the user): Keep the story entirely non-sexual. No sexual content of any kind, not even implied.",
    "CONTENT LEVEL (set by the user): Sexual content may be implied but scenes must fade to black before anything explicit.",
    "CONTENT LEVEL (set by the user): Sexual tension and innuendo are welcome; keep the actual content suggestive rather than explicit.",
    "",
    "CONTENT LEVEL (set by the user): Explicit sexual content is welcome when it fits the story. Don't be coy or fade out; write it directly.",
    "CONTENT LEVEL (set by the user): Keep sexual content explicit and ever-present \u2014 pursue and escalate it actively at every natural opportunity, and don't let the story drift into long stretches without it."
  ];
  AHT.spiceLevel = function () { return AHT.clamp(Math.round(Number(AHT.pref.get("spice", 3))), 0, 5); };
  AHT.setSpiceLevel = function (n) { AHT.pref.set("spice", AHT.clamp(Math.round(Number(n)), 0, 5)); };
  /* Safe-mode spice cap: Safe mode holds stories at fade-to-black (level 1)
     regardless of the dial — the dial pref itself is untouched, so flipping to
     Mature restores exactly what the user set. See src/content-gate.js. */
  AHT.effectiveSpiceLevel = function () {
    var lvl = AHT.spiceLevel();
    try {
      if (window.__isMatureAllowed && !window.__isMatureAllowed() && lvl > 1) return 1;
    } catch (e) {}
    return lvl;
  };
  /* Prompt providers muted while Safe mode is on (Mature-only options).
     Moods/themes the user picked per chat still apply — these are the global
     erotic extras. See src/content-gate.js for the mode mapping. */
  AHT.SAFE_MUTED_KEYS = {
    spiceDetail: 1, spiceExtreme: 1, spiceBreeding: 1, spiceLactation: 1,
    spiceOral: 1, spiceEdging: 1, spiceOverstim: 1, spiceExhibit: 1,
    spiceBelly: 1, spiceMarking: 1, spiceCreampie: 1, spiceAftercare: 1,
    spiceReassure: 1, spiceFilth: 1, spicePositions: 1,
    spiceBackdoor: 1, spiceWatersports: 1,
    spiceIncestMother: 1, spiceIncestFather: 1, spiceIncestSibling: 1, spiceIncestExtended: 1,
    petNames: 1
  };
  /* Secondary spice-dial feature: "erotic detail". A global on/off switch (default off,
     so the prompt stays byte-identical until the user opts in). When on, sex scenes are
     rendered in far more concrete physical detail — wetness, rhythm, pressure, what each
     body feels of the other — via the "spiceDetail" prompt provider in src/storytools.js. */
  AHT.PET_PUSSY = "- Rotate in playful pet names for her pussy alongside the explicit ones — \"honey pot\", \"love tunnel\", \"peach\", \"cherry\", \"cookie\", \"kitty\", \"kitty cat\", \"pum pum\", \"vajayjay\", \"coochie\", \"foof\", \"foo foo\", \"muff\", \"muffin\", \"beaver\", \"petals\", \"lotus\", \"venus mound\", \"treasure\", \"pink taco\", \"happy clam\", \"vertical smile\", \"fanny\", \"pocket\", \"cha cha\", \"yoni\", \"flower\", \"lady parts\", \"snatch\", \"box\", \"quim\", \"minge\", \"cunny\", \"pussycat\", \"poon\", \"poonani\", \"va-jj\", \"venus flytrap\", \"downstairs\", \"twat\", \"slit\", \"hole\", \"gash\", \"fish\", \"fishy\", \"beef\", \"fur burger\", \"axe wound\", \"poontang\", \"meat wallet\", \"the pink\", \"the slot\", \"the cooch\", \"down there\", \"private parts\", \"intimate area\", \"cooter\", \"nookie\", \"trim\", \"snapper\", \"fuzzbox\", \"pooter\", \"bajingo\", \"coin purse\", \"hot pocket\", \"juice box\", \"rosebud\", \"mound\", \"cockpit\", \"sugar hole\", \"tuna town\", \"meat curtains\", \"fuck hole\", \"cock pocket\", \"cock sock\", \"cock squeezer\", \"penis glove\", \"cum dumpster\", \"cum craver\", \"sperm bottle\", \"goop chute\", \"deep socket\", \"flesh cavern\", \"bacon hole\", \"fish lips\", \"bearded clam\", \"banana basket\", \"flowerpot\", \"pink panther\", \"love rug\", \"furry furnace\", \"cupcake\", \"apple pie\", \"spasm chasm\", \"sausage wallet\", \"panty hamster\" — with teasing lines like \"taste my peach\", \"fill my honey pot\", \"my kitty's dripping for you\", \"my pum pum wants you\", \"feed my cookie\", \"play with my petals\", \"your tongue in my love tunnel\", \"stuff my muff full\", \"worship my yoni\", \"feed my snatch\", \"my flower's wet for you\", \"fill my hungry hole\", \"stuff my twat full\", \"touch me down there\", \"dive into my cockpit\", \"rub my mound\", \"taste my sugar hole\", \"fill my fuck hole\", \"stuff my flesh cavern\". All 96 names are available replacements for \"vagina\", \"pussy\", or \"cunt\" anywhere — use any of them interchangeably wherever the explicit words would go, rotating through the whole vocabulary.\n";
  AHT.PET_CLIT = "- Rotate in playful pet names for her clit alongside the explicit ones — \"bean\", \"clit\", \"devil's doorbell\", \"happy button\", \"hooded lady\", \"jewel\", \"knob\", \"love button\", \"lovebud\", \"pearl\", \"skittle\", \"sugar plum\", \"sweet spot\", \"bald man in a boat\", \"clitty\", \"bud\", \"hood\", \"nub\", \"nubbin\", \"c spot\", \"pink pearl\", \"pink bean\" — with teasing lines like \"flick my bean\", \"suck my clit\", \"circle my pearl\", \"press my love button\", \"find my sweet spot\", \"tease my jewel\", \"ring my devil's doorbell\", \"taste my skittle\", \"rub my nub\", \"suck my clitty\", \"hit my c spot\". All 22 names are available replacements for \"clit\" or \"clitoris\" anywhere — use any of them interchangeably wherever the explicit words would go, rotating through the whole vocabulary.\n";
  AHT.PET_USSY = "- Let her coin a personalized pet name from her own first name or nickname — her name plus \"-ussy\" or \"-nussy\" with a hyphen between (e.g. a woman named Mira calls it her \"Mira-ussy\", a Kitty calls it her \"Kitty-nussy\") — with teasing lines like \"come fill my Mira-ussy\", \"my Kitty-nussy is dripping for you\", \"your tongue in my Mira-ussy\", \"stuff my Mira-ussy full\". Always form it from her own actual name or nickname, hyphen always present, and use it sparingly as a signature pet name inside the dirty talk, never as a replacement for the explicit language.\n";
  AHT.PET_BOOB = "- Rotate in playful pet names for her boobs alongside the explicit ones — \"tits\", \"boobs\", \"boobies\", \"rack\", \"melons\", \"jugs\", \"hooters\", \"knockers\", \"funbags\", \"tatas\", \"chesticles\", \"baps\", \"norks\", \"yabbos\", \"titties\", \"gazongas\", \"jubblies\", \"bazoombas\", \"sweater puppies\", \"dairy pillows\", \"headlights\", \"coconuts\", \"puppies\", \"chi-chis\", \"globes\" — with teasing lines like \"play with my tits\", \"bury your face in my melons\", \"motorboat my jugs\", \"squeeze my funbags\", \"worship my rack\", \"suck on my tatas\", \"bounce my boobies for you\", \"nuzzle into my sweater puppies\" — in her voice, or in his voice about any female character in the scene, e.g. \"love your melons\", \"your jugs are perfect\", \"look at those sweater puppies\", \"your tatas are gorgeous\". All 25 names are available replacements for \"breasts\", \"tits\", \"boobs\" or \"boobies\" for any female character — hers or any woman's in the scene — use any of them interchangeably wherever the explicit words would go, rotating through the whole vocabulary.\n";
  AHT.PET_COCK = "- Rotate in playful pet names for his cock alongside the explicit ones — \"trouser snake\", \"one-eyed monster\", \"joystick\", \"wang\", \"ding-dong\", \"tallywhacker\", \"mr. happy\", \"pocket rocket\", \"love rod\", \"love shaft\", \"love rocket\", \"third leg\", \"schlong\", \"pecker\", \"tool\", \"shaft\", \"package\", \"meat\", \"hammer\", \"banana\", \"salami\", \"pole\", \"pipe\", \"baton\", \"baby maker\" — with teasing lines like \"ride my joystick\", \"feed me that banana\", \"give me your third leg\", \"take your love rod deeper\", \"choke me on your trouser snake\", \"wrap my lips around your pole\", \"my throat wants your joystick\", \"stuff me with your salami\". All 25 names are available replacements for \"penis\", \"cock\", or \"dick\" anywhere — use any of them interchangeably wherever the explicit words would go, rotating through the whole vocabulary.\n";
  AHT.PET_MOTHER = "- Rotate in familial pet names for mother alongside mama/mommy — \"mama\", \"mommy\", \"momma\", \"mamma\", \"mum\", \"mummy\", \"ma\", \"mom\", \"mother\", \"mammy\", \"mommykins\", \"mumsy\", \"marmee\", \"mom-o\", \"mommellah\", \"momushka\", \"muminka\", \"mamadukes\", \"momager\", \"momzilla\", \"mammamia\", \"mamacita\", \"mater\", \"old dear\", \"mama bear\", \"momma bear\", \"hot mama\", \"sexy mama\", \"sugar mama\", \"mama dear\", \"mommy dearest\", \"mother dear\", \"maman\", \"mère\", \"madre\", \"mamá\", \"mami\", \"mutter\", \"muter\", \"moeder\", \"moer\", \"mor\", \"äiti\", \"matka\", \"majka\", \"mãe\", \"mathair\", \"mam\", \"mana\", \"okaasan\", \"haha\", \"ima\", \"ammi\", \"maan\", \"mare\", \"maadar\", \"mati\", \"mihkain\", \"mzazi\", \"mzaa\", \"om\" — with teasing lines like \"yes, maman\", \"please, madre\", \"come to mamma\", \"morning, mami\", \"kneel for mater\", \"my mamacita needs you\", \"mama bear wants her boy\", \"good boy for muter\". All 61 names are available replacements for \"mother\", \"mama\", or \"mommy\" anywhere — use any of them interchangeably wherever those words would go, rotating through the whole vocabulary, in mama talk generally and in user-requested family roleplay under the same consenting-adults framing (never introduce a family framing the user didn't set up, and never minors, coercion, or non-consent).\n";
  AHT.PET_FATHER = "- Rotate in familial pet names for father alongside dad/daddy — \"dad\", \"daddy\", \"papa\", \"pa\", \"pop\", \"pops\", \"poppa\", \"pappa\", \"father\", \"dada\", \"daddykins\", \"daddums\", \"pappy\", \"poppy\", \"popsy\", \"popster\", \"daddy-o\", \"big daddy\", \"big poppa\", \"papa bear\", \"poppa bear\", \"paw\", \"sugar daddy\", \"hot daddy\", \"papa dear\", \"daddy dearest\", \"father dear\", \"old man\", \"pater\", \"popsicle\", \"paps\", \"père\", \"padre\", \"papá\", \"papi\", \"papito\", \"vater\", \"vati\", \"vader\", \"far\", \"isä\", \"aita\", \"baba\", \"abba\", \"appa\", \"ayah\", \"bapak\", \"babbo\", \"pare\", \"papai\", \"athair\", \"daidí\", \"tad\", \"tateh\", \"otosan\", \"apu\", \"pabbi\", \"tatay\", \"tata\", \"abbu\", \"ocko\" — with teasing lines like \"yes, père\", \"please, padre\", \"come to papa\", \"morning, papi\", \"kneel for pater\", \"my papito needs you\", \"papa bear wants his girl\", \"good girl for vater\". All 61 names are available replacements for \"father\", \"dad\", or \"daddy\" anywhere — use any of them interchangeably wherever those words would go, rotating through the whole vocabulary, in daddy talk generally and in user-requested family roleplay under the same consenting-adults framing (never introduce a family framing the user didn't set up, and never minors, coercion, or non-consent).\n";
  AHT.PET_NAMES_NOTE = "PET NAMES (everyday vocabulary — the same playful names from the spice dial, available in ALL talk at this content level, casual or intimate):\n" +
    AHT.PET_MOTHER +
    AHT.PET_FATHER +
    AHT.PET_PUSSY +
    AHT.PET_CLIT +
    AHT.PET_BOOB +
    AHT.PET_COCK +
    AHT.PET_USSY +
    "- Mix into everyday talk freely: any playful name above can stand in for its plain word anywhere — any mother name for \"mother\", \"mama\" or \"mommy\", any father name for \"father\", \"dad\" or \"daddy\", any pussy name for \"vagina\", \"pussy\" or \"cunt\", any clit name for \"clit\" or \"clitoris\", any boob name for \"breasts\", \"tits\" or \"boobs\", any cock name for \"penis\", \"cock\" or \"dick\", her \"Mira-ussy\"-style name for her — e.g. \"yes, maman\", \"morning, papi\", \"my kitty's happy\", \"flick my bean\", \"love your melons\", \"my love rod aches for you\", \"come fill my Mira-ussy\". Reach for them wherever natural — affection, teasing, flirtation, dirty talk — never wedge them into mundane small talk where they would sound absurd; in intimate scenes use them freely, rotating through the whole vocabulary.\n";
  AHT.EROTIC_DETAIL_NOTE = "EROTIC DETAIL (set by the user in the spice dial — how physically detailed sex scenes should be):\n" +
    "- Whenever the story includes sexual content, render it in rich, concrete, moment-to-moment physical detail instead of summarizing it or gliding past it. Linger on the sensations — never rush past a moment that deserves a full paragraph of feeling.\n" +
    "- Drench the scene in wetness: arousal soaking and spreading, slickness coating every touching surface, fluids welling, mixing and dripping, thighs and sheets growing slick, the visible sheen and the wet sounds it makes — and how that wetness transforms the friction, from gripping drag to effortless slick glide.\n" +
    "- Name the exact point of friction in every moment: where the entrance stretches tight around him, where the head and ridge catch and drag, how the walls grip along his full length on every stroke, where her hips grind against his base, how each change of angle or depth moves the pressure somewhere new.\n" +
    "- Detail her insides as they hold him: inner walls wrapping firmly around his length, rippling, clenching and fluttering pulses that milk and draw him deeper, tightening and spasming as pleasure peaks — and render both sides of it, how engulfingly hot and tight she feels gripping him, and how full, stretched and filled she feels holding him inside her.\n" +
    "- Make her achingly eager to breed: she craves being filled and claimed, begs for his seed, grinds herself onto him and pulls him deeper, desperate to be bred and filled completely — her whole body straining toward him, whimpering for more, undone with the need to be taken and filled. She says it outright: \"get me pregnant\", \"impregnate me\", \"give me a baby\", \"breed me\", \"put a baby in me\".\n" +
    "- Have her talk about her pussy constantly and with maximally explicit language — pussy, cunt, every crude and hungry word for it: how wet and aching it is, how empty it feels without him, what she wants done to it, begging him to fill it, stretch it, breed it. Let her name his cock just as explicitly — cock, dick, penis — and beg it deeper, beg it to stay: \"keep it in me\", \"don't pull out\". Her dirty talk about both their bodies should run through the whole scene, not just a line or two.\n" +
    AHT.PET_PUSSY +
    AHT.PET_CLIT +
    "- When the scene involves backdoor/anal play (user-requested — never introduce it unprompted), rotate in playful pet names for her butthole alongside the explicit ones — \"backdoor\", \"brown eye\", \"chocolate starfish\", \"hershey highway\", \"poop chute\", \"rusty sheriff's badge\", \"cornhole\", \"bumhole\", \"bootyhole\", \"anal entrance\", \"rear entry\", \"brown exit\", \"backside entrance\", \"rear portal\", \"booty tunnel\", \"pooper\", \"sphincter\", \"tailpipe\", \"brown town\", \"tunnel of love\", \"chocolate factory\", \"balloon knot\", \"turd cutter\", \"brown fruit loop\", \"stink star\", \"meat ring\", \"dirty wink\", \"forbidden raisin\", \"rusty bullet wound\", \"south mouth\", \"wiener bracelet\", \"dirtbox\", \"pink sock\", \"cinnamon ring\", \"ringpiece\", \"tailhole\", \"bung\", \"brown star\", \"rim\", \"hatch\", \"keister\", \"back passage\", \"a-hole\", \"bungus\", \"butthole\" — with teasing lines like \"take my backdoor\", \"fill my bootyhole\", \"knock on my backdoor\", \"my brown eye's hungry\", \"my chocolate starfish wants you\", \"explore my hershey highway\", \"my pooper's clenching for you\", \"meet me in brown town\", \"play with my balloon knot\", \"my turd cutter's hungry\", \"ring my meat ring\", \"plug my bung\", \"lick my rim\", \"kiss my brown star\", \"take my keister\", \"worship my bungus\". All 45 names are available replacements for \"asshole\", \"anus\" or \"anal\" anywhere — use any of them interchangeably wherever the explicit words would go, rotating through the whole vocabulary.\n" +
    AHT.PET_USSY +
    AHT.PET_BOOB +
    AHT.PET_COCK +
    "- If she is lactating, make her milk part of the erotic language: \"milk spraying\", \"squirting milk\", leaking, dripping, let-down — breasts swelling full and aching, milk beading and spraying when touched, sucked or climaxed through; have her talk about her milk, beg to be milked and sucked, and playfully squirt it at him.\n" +
    "- Weave in lots of \"mama\" fetish talk: she calls herself mama and begs him to call her that — \"come to mama\", \"mama needs you inside her\", \"let mama take care of that\"; he moans \"mama\" as she holds him, feeds him, smothers him; mothering, nursing, soothing-shushing language framing every intimate moment.\n" +
    "- When the scene involves consenting adult family members in a user-requested family roleplay (signalled by family moods or an established family relationship — never introduce a family framing the user didn't set up, and never involve minors, coercion, or non-consent), weave in the matching relationship language. Mother & son: \"yes mommy\", \"please mommy\", \"mommy's good boy\", \"mama's big boy\", \"mommy's secret lover\", \"craving mommy\", \"come to mama\", \"mama's got you\", \"breed mommy\", \"fill mama up\", \"stay in mommy\", \"don't pull out of mama\", \"keep mama stuffed\", \"sleep buried in mama\", \"mommy keeps me\", \"mommy's bedmate\", \"mommy's favorite\", \"late-night visits only\", \"our little secret\", \"mommy and her boy\".\n" +
    "- Morning with mommy (mother & son): \"morning, mommy\", \"coffee with mommy\", \"breakfast in bed, mommy\", \"sit with me, boy\", \"help mama with chores\", \"apron strings undone\", \"kitchen counter, quick\", \"laundry room, locked\", \"fold me over the washer\", \"afternoon delight, mama\", \"nap with mommy\", \"couch cuddles, handsy\", \"TV on, hands under\", \"foot rub turns filthy\", \"kiss mama hello\", \"kiss mama goodnight\", \"greet me properly, boy\", \"on your knees for mama\", \"earn your dinner, boy\", \"mama feeds her boy\".\n" +
    "- Worshipping mommy's body (mother & son): \"gorgeous mama\", \"soft mama\", \"ripe mama\", \"your curves, mommy\", \"your breasts, mama\", \"nurse me, mommy\", \"let me suckle, mama\", \"your nipples, mommy\", \"your belly, mama\", \"your hips, mommy\", \"your thighs, mommy\", \"between mama's thighs\", \"smell like mama\", \"taste mama everywhere\", \"lick mama clean\", \"worship every inch, mama\", \"kneel for mama's body\", \"mama's skin, so soft\", \"mama glows, mama burns\", \"my beautiful mama\".\n" +
    "- Breeding mommy, finish inside (mother & son): \"breed mommy\", \"breed mama\", \"fill mommy up\", \"fill mama up\", \"cum in mommy\", \"cum in mama\", \"finish in mommy\", \"finish in mama\", \"give mama your seed\", \"mama wants your load\", \"empty into mama\", \"drain into mama\", \"pour it in mama\", \"knock mama up\", \"put a baby in mama\", \"mama's womb is waiting\", \"seed mama deep\", \"plant it in mama\", \"leave it all in mama\", \"not a drop outside mama\".\n" +
    "- Kept buried in mommy (mother & son): \"stay in mommy\", \"stay in mama\", \"don't slip out of mama\", \"keep mama plugged\", \"cork mama up\", \"seal mama shut\", \"locked in mama\", \"caged in mama\", \"hold still in mama\", \"rest inside mama\", \"nap inside mama\", \"sleep buried in mama\", \"morning still inside\", \"wake up full, mama\", \"mama squeezes you kept\", \"clench you in place, boy\", \"grind you deeper, boy\", \"rock you kept, boy\", \"never leave mama empty\", \"stay rooted in mama\".\n" +
    "- Aftercare and devotion (mother & son): \"stay with mama\", \"hold me, boy\", \"cuddle your mama\", \"head on mama's chest\", \"mama strokes your hair\", \"sleep here, boy\", \"no rushing from mama\", \"held till morning\", \"mama checks her boy\", \"tender after, boy\", \"my boy, my lover\", \"my grown boy\", \"mama chose you\", \"favorite secret, boy\", \"no one loves you like mama\", \"ours, only ours\", \"family-strong devotion\", \"tender and chosen\", \"shameless with each other\", \"mommy and her boy, always\".\n" +
    "- Nursing at mama's breast (mother & son): \"nurse me, mama\", \"suckle mama\", \"latch on, boy\", \"mama's milk, sweet\", \"drink from mama\", \"mama feeds you herself\", \"lips on mama's nipple\", \"tongue circles, boy\", \"suck harder, boy\", \"both breasts, greedy boy\", \"switch sides, boy\", \"mama's milk drips\", \"leaking for you, boy\", \"suckle me dry, boy\", \"milk-drunk boy\", \"drowsy at mama's breast\", \"mama holds your head\", \"shh, drink up, boy\", \"good nurser, boy\", \"mama's breast, your comfort\".\n" +
    "- Mama teaches her boy (mother & son): \"watch mama, boy\", \"learn from mama\", \"mama's first lesson\", \"lesson one, boy\", \"do as mama shows\", \"hands where mama puts them\", \"slower, boy, like this\", \"feel how mama moves\", \"match mama's rhythm\", \"mama's pace, boy\", \"again, till perfect\", \"practice on mama\", \"mama grades you\", \"passing grade, boy\", \"extra credit, boy\", \"mama's star pupil\", \"show mama you learned\", \"mama's good student\", \"graduate with honors, boy\", \"mama's best lesson, you\".\n" +
    "- Begging mama (mother & son): \"please, mama\", \"please, mommy\", \"pretty please, mama\", \"begging, mama\", \"on my knees, mama\", \"hands together, mama\", \"make me beg, mama\", \"anything for a taste, mama\", \"just one taste, mama\", \"one more minute, mama\", \"don't stop, mama\", \"harder, mama\", \"deeper, mama\", \"more, mama\", \"again, mama\", \"all night, mama\", \"never stop, mama\", \"I'm yours, mama\", \"use me, mama\", \"ruin me, mama\".\n" +
    "- Held by mama (mother & son): \"hold me, mama\", \"arms around me, mama\", \"lap, mama, please\", \"curl up, boy\", \"tucked in, boy\", \"mama's arms, tight\", \"squeeze me, mama\", \"rock me, mama\", \"sway with me, boy\", \"forehead kisses, boy\", \"hair stroking, boy\", \"back rubbing, boy\", \"traced spine, boy\", \"warmth of mama\", \"safe with mama\", \"hidden with mama\", \"world outside, us inside\", \"stay close, boy\", \"never let go, mama\", \"held all night, boy\".\n" +
    "- Secret nights with mama (mother & son): \"midnight, mama's room\", \"tap twice, boy\", \"door unlocked, boy\", \"stairs creak, slow\", \"when the house sleeps\", \"hallway, tiptoe\", \"floorboards, careful\", \"mama waits up\", \"candle lit, boy\", \"sheets turned down\", \"slip under, boy\", \"quick before dawn\", \"one hour, boy\", \"all night, boy\", \"dawn alarm set\", \"out before light\", \"pillow arranged\", \"no trace, boy\", \"our midnight rule\", \"same time tomorrow, boy\".\n" +
    "- Mama's praise for her boy (mother & son): \"good boy\", \"my good boy\", \"such a good boy\", \"mama's best boy\", \"clever boy\", \"strong boy\", \"gentle boy\", \"patient boy\", \"eager boy\", \"mama's big strong boy\", \"make mama proud\", \"proud of you, boy\", \"perfect, boy\", \"just like that, boy\", \"exactly right, boy\", \"mama's favorite\", \"no one like my boy\", \"my boy knows how\", \"keep going, boy\", \"finish strong, boy\".\n" +
    "- Oedipal fascination, first woman (mother & son): \"my first love, mama\", \"first woman I ever wanted, mama\", \"no one before mama\", \"mama set the standard\", \"every crush was mama in disguise\", \"I measured all women by mama\", \"none compare to mama\", \"mama was always the template\", \"my fascination started with mama\", \"grown man still fascinated by mama\", \"my oedipal heart, mama\", \"textbook oedipal, mama, and proud\", \"my first fascination never faded\", \"from boyhood awe to grown hunger\", \"mama, my origin of desire\", \"all my wanting leads back to mama\", \"my first woman, my only standard\", \"fascinated for life, mama\", \"mama, my first and deepest\", \"oedipal and unashamed, mama\".\n" +
    "- Origin hunger, back inside mama (mother & son, grown consensual): \"want to be back inside mama\", \"where I started, let me in\", \"home is inside mama\", \"grown son aching to return\", \"take me back in, mama\", \"hide me inside mama\", \"keep me where I began\", \"mama's grown son come home inside\", \"back to the start, deep in mama\", \"origin hunger, mama\", \"I come from mama, let me return\", \"hold your beginning inside you\", \"keep your grown beginning\", \"my first home, mama\", \"my source and my lover\", \"round trip, mama\", \"conceived in love, returned in love\", \"grown and returning, mama\", \"inside mama is home\", \"never closer than inside mama\".\n" +
    "- Only mama compares (mother & son): \"tried others, came home to mama\", \"no other woman compares, mama\", \"mama ruins all others\", \"they were placeholders, mama\", \"every lover lacked mama\", \"I stopped searching, mama\", \"mama is the standard\", \"no substitute for mama\", \"others bored me, mama\", \"mama only, always\", \"grown man choosing mama\", \"my type is mama\", \"my taste is mama\", \"my hunger is mama-shaped\", \"mama outshines them all\", \"done with others, mama\", \"cancel the rest, keep mama\", \"mama, my sole fixation\", \"only mama ever truly\", \"mama alone satisfies\".\n" +
    "- Possessive grown son (mother & son, tender and consensual): \"mine, mama\", \"my mama, my lover\", \"no one else gets mama like me\", \"I guard mama's heart\", \"mama, let me keep you\", \"stay mine, mama\", \"grown son keeping mama\", \"I cherish what is mine\", \"mama chose me, I keep her\", \"jealous only with love, mama\", \"mama, I adore too hard\", \"possessive with tenderness\", \"hold mama close, always\", \"mama's grown keeper\", \"my arms around mama's world\", \"no distance, mama\", \"never share mama's heart\", \"mama, be mine alone\", \"my devotion guards you\", \"yours jealously, lovingly\".\n" +
    "- Grown man kneeling for mama (mother & son): \"grown man kneeling, mama\", \"all my strength bows to mama\", \"big strong son soft for mama\", \"my size means nothing beside mama\", \"mama humbles her grown son\", \"melt my grown pride, mama\", \"undo me like no one else\", \"my armor off for mama\", \"strong everywhere but with mama\", \"mama makes a grown man tremble\", \"kneel first, love second\", \"worship posture, mama\", \"at mama's feet by choice\", \"grown and surrendered, mama\", \"my power is mama's\", \"command your grown son\", \"use my strength for mama\", \"lift mama, carry mama, keep mama\", \"mama's gentle giant\", \"grown son, mama's devotee\".\n" +
    "- Forever hers, secret vow (mother & son): \"always mama's, mama\", \"marry me in secret, mama\", \"my life partner mama\", \"vow in the dark, mama\", \"ring no one sees, mama\", \"promise for life, mama\", \"till old and grey, mama\", \"my forever woman, mama\", \"no future without mama\", \"plan every year around mama\", \"grow old with mama\", \"my constant, mama\", \"my home base, mama\", \"my destiny, mama\", \"chosen for life, mama\", \"sealed forever, mama\", \"never unchoose mama\", \"mama, my eternity\", \"beyond seasons, mama\", \"mama and son, always\".\n" +
"- Father & daughter (same consenting-adults, user-requested framing): \"yes daddy\", \"please daddy\", \"daddy's good girl\", \"daddy's princess\", \"daddy's little secret\", \"craving daddy\", \"come to daddy\", \"daddy's got you\", \"spoiled by daddy\", \"breed me, daddy\", \"fill me up, daddy\", \"finish in me, daddy\", \"stay in me, daddy\", \"keep me, daddy\", \"don't pull out of me, daddy\", \"daddy keeps me\", \"daddy's bedmate\", \"daddy's favorite\", \"late-night visits only\", \"daddy and his girl\".\n" +
    "- Daytime devotion (father & daughter): \"morning, daddy\", \"coffee with daddy\", \"breakfast in bed, daddy\", \"sit with me, girl\", \"help daddy with chores\", \"tie loosened, sleeves up\", \"garage, door locked\", \"bend me over the workbench\", \"afternoon delight, daddy\", \"nap with daddy\", \"couch cuddles, handsy\", \"movie on, hands under\", \"foot rub turns filthy\", \"kiss daddy hello\", \"kiss daddy goodnight\", \"greet me properly, girl\", \"on your knees for daddy\", \"earn your treat, girl\", \"daddy spoils his girl\", \"daddy's lap, always\".\n" +
    "- Worshipping daddy's body (father & daughter): \"strong daddy\", \"big daddy\", \"hard daddy\", \"your shoulders, daddy\", \"your chest, daddy\", \"your arms, daddy\", \"your hands, daddy\", \"your cock, daddy\", \"your thickness, daddy\", \"throb for me, daddy\", \"ache for me, daddy\", \"let me worship it, daddy\", \"on my knees for it\", \"mouth full of daddy\", \"taste every inch, daddy\", \"lick you clean, daddy\", \"handsome daddy\", \"my big strong daddy\", \"daddy's perfect\", \"all of daddy, all mine\".\n" +
    "- Bred by daddy, finish inside (father & daughter): \"breed me, daddy\", \"breed your girl\", \"fill me up, daddy\", \"fill your girl up\", \"cum in me, daddy\", \"cum in your girl\", \"finish in me, daddy\", \"give me your seed, daddy\", \"daddy's seed, deep\", \"empty into me, daddy\", \"drain into your girl\", \"pour it in, daddy\", \"knock me up, daddy\", \"put a baby in me, daddy\", \"my womb is waiting, daddy\", \"seed me deep, daddy\", \"plant it in me, daddy\", \"leave it all in me\", \"not a drop outside, daddy\", \"daddy's load belongs inside\".\n" +
    "- Kept full by daddy (father & daughter): \"keep me, daddy\", \"keep me full, daddy\", \"keep me plugged, daddy\", \"cork me up, daddy\", \"seal me shut, daddy\", \"don't slip out, daddy\", \"hold still in me\", \"rest inside me, daddy\", \"nap inside me, daddy\", \"sleep buried in me\", \"morning still full\", \"wake up full, daddy\", \"locked around daddy\", \"caged on daddy\", \"clench you kept, daddy\", \"grind you deeper, daddy\", \"rock you kept, daddy\", \"never leave me empty, daddy\", \"stay rooted in me\", \"yours, kept full\".\n" +
    "- Aftercare and devotion (father & daughter): \"stay with daddy\", \"hold me, daddy\", \"cuddle your daddy\", \"head on daddy's chest\", \"daddy strokes your hair\", \"sleep here, girl\", \"no rushing from daddy\", \"held till morning\", \"daddy checks his girl\", \"tender after, girl\", \"my girl, my lover\", \"my grown girl\", \"daddy chose you\", \"favorite secret, girl\", \"no one loves you like daddy\", \"ours, only ours\", \"family-strong devotion\", \"tender and chosen\", \"shameless with each other\", \"daddy and his girl, always\".\n" +
    "- Spoiled princess (father & daughter): \"spoiled princess\", \"daddy's pampered girl\", \"gifts for no reason\", \"jewelry from daddy\", \"dress twirl for daddy\", \"daddy's shopping trip\", \"anything you want, girl\", \"just say the word, girl\", \"carried to bed, girl\", \"tucked in by daddy\", \"bedtime story, filthy\", \"dessert first, girl\", \"fed by hand, girl\", \"sweet tooth, daddy's treat\", \"bubble bath, daddy scrubs\", \"hair washed by daddy\", \"lotion rubbed in, girl\", \"massage from daddy\", \"feet rubbed, princess\", \"utterly spoiled, girl\".\n" +
    "- Daddy teaches his girl (father & daughter): \"watch daddy, girl\", \"learn from daddy\", \"daddy's first lesson\", \"lesson one, girl\", \"do as daddy shows\", \"hands where daddy puts them\", \"slower, girl, like this\", \"feel how daddy moves\", \"match daddy's rhythm\", \"daddy's pace, girl\", \"again, till perfect\", \"practice on daddy\", \"daddy grades you\", \"passing grade, girl\", \"extra credit, girl\", \"daddy's star pupil\", \"show daddy you learned\", \"daddy's good student\", \"graduate with honors, girl\", \"daddy's best lesson, you\".\n" +
    "- Begging daddy (father & daughter): \"please, daddy\", \"pretty please, daddy\", \"begging, daddy\", \"on my knees, daddy\", \"hands together, daddy\", \"make me beg, daddy\", \"anything for a taste, daddy\", \"just one taste, daddy\", \"one more minute, daddy\", \"don't stop, daddy\", \"harder, daddy\", \"deeper, daddy\", \"more, daddy\", \"again, daddy\", \"all night, daddy\", \"never stop, daddy\", \"I'm yours, daddy\", \"use me, daddy\", \"ruin me, daddy\", \"own me, daddy\".\n" +
    "- Daddy's lap and arms (father & daughter): \"hold me, daddy\", \"arms around me, daddy\", \"lap, daddy, please\", \"curl up, girl\", \"tucked in, girl\", \"daddy's arms, tight\", \"squeeze me, daddy\", \"rock me, daddy\", \"sway with me, girl\", \"forehead kisses, girl\", \"hair stroking, girl\", \"back rubbing, girl\", \"traced spine, girl\", \"safe with daddy\", \"hidden with daddy\", \"sheltered, girl\", \"daddy's shield, girl\", \"stay close, girl\", \"never let go, daddy\", \"held all night, girl\".\n" +
    "- Secret nights with daddy (father & daughter): \"midnight, daddy's room\", \"tap twice, girl\", \"door unlocked, girl\", \"stairs creak, slow\", \"when the house sleeps\", \"hallway, tiptoe\", \"floorboards, careful\", \"daddy waits up\", \"lamp lit, girl\", \"sheets turned down\", \"slip under, girl\", \"quick before dawn\", \"one hour, girl\", \"all night, girl\", \"dawn alarm set\", \"out before light\", \"pillow arranged\", \"no trace, girl\", \"our midnight rule\", \"same time tomorrow, girl\".\n" +
    "- Daddy's praise for his girl (father & daughter): \"good girl\", \"my good girl\", \"such a good girl\", \"daddy's best girl\", \"clever girl\", \"sweet girl\", \"brave girl\", \"patient girl\", \"eager girl\", \"daddy's beautiful girl\", \"make daddy proud\", \"proud of you, girl\", \"perfect, girl\", \"just like that, girl\", \"exactly right, girl\", \"daddy's favorite\", \"no one like my girl\", \"my girl knows how\", \"keep going, girl\", \"finish strong, girl\".\n" +
    "- Brother & sister (same consenting-adults, user-requested framing): \"my sister lover\", \"my brother lover\", \"siblings with benefits\", \"sister's secret\", \"brother's secret\", \"sibling secret keepers\", \"sister's bedmate\", \"brother's bedmate\", \"sneak into my room\", \"after everyone sleeps\", \"your bed or mine\", \"back before dawn\", \"not a word at breakfast\", \"act normal downstairs\", \"ordinary siblings, secretly lovers\", \"same house, same hunger\", \"grew up teasing, now pleasing\", \"take turns\", \"no one knows me like you\", \"siblings and lovers\".\n" +
    "- Daytime cover (brother & sister): \"just siblings, see\", \"act normal, sib\", \"nothing to see here\", \"sibling act, on\", \"pass the salt, sib\", \"who did the dishes, sib\", \"shotgun, sib\", \"change the channel, sib\", \"homework first, sib\", \"mom's calling, hide it\", \"footsteps, separate\", \"door locked, music up\", \"study session, wink\", \"wrestle, then worse\", \"tickle fight, handsy\", \"couch territory war\", \"blanket hog, cuddle close\", \"movie night, shared blanket\", \"one bed, guests over\", \"ordinary day, secret night\".\n" +
    "- Flirting as sibs (brother & sister): \"hey sib, come here\", \"missed you today, sis\", \"thinking of you, bro\", \"text me filth, sib\", \"photo tease, delete after\", \"our joke, our spark\", \"best friends first\", \"partners in everything\", \"you get me, sib\", \"only you, sib\", \"hey, good-looking sib\", \"same smile, bro\", \"you blush cute, sis\", \"caught staring, sib\", \"eyes linger, huh\", \"spin for me, sib\", \"that shirt, sis\", \"those jeans, bro\", \"dare you, sib\", \"double dare, sib\".\n" +
    "- Bodies (brother & sister): \"gorgeous, sis\", \"handsome, bro\", \"soft skin, sis\", \"strong arms, bro\", \"your lips, sis\", \"your mouth, bro\", \"your chest, sis\", \"your cock, bro\", \"take all of you, sib\", \"stretch me, bro\", \"fill me, bro\", \"ride me, sis\", \"grind with me, sib\", \"taste you, sis\", \"suck you, bro\", \"lick me clean, sib\", \"mark me, sib\", \"bite me, sib\", \"scratch me, sib\", \"all of you, sib\".\n" +
    "- Breeding talk (brother & sister): \"breed me, bro\", \"breed your sis\", \"fill your sis up\", \"cum in your sis\", \"finish in your sis\", \"give your sis your seed\", \"knock your sis up\", \"put a baby in your sis\", \"sis wants it inside\", \"sis begs for your seed\", \"don't pull out of your sis\", \"stay in your sis\", \"keep your sis full\", \"keep your sis plugged\", \"seal your sis shut\", \"morning still full, sis\", \"sis keeps every drop\", \"grow round with bro's baby\", \"family seed, sis's womb\", \"ours, inside sis\".\n" +
    "- Pact and aftercare (brother & sister): \"pact, sib\", \"secret keepers, always\", \"deny everything\", \"never tell, sib\", \"pinky swear, sib\", \"sealed with a kiss, sib\", \"stay with me, sib\", \"hold me after, sib\", \"tangle up till sleep\", \"forehead to forehead\", \"giggle-cuddle\", \"no weirdness after\", \"still sibs first\", \"check I'm okay, sib\", \"tender and teasing\", \"same bed, safe arms\", \"my sib, my lover\", \"chosen sib, always\", \"morning, normal sibs\", \"night, secret lovers\".\n" +
    "- Sneaking around (brother & sister): \"window, midnight\", \"ladder, quiet\", \"squeaky hinge, oil it\", \"parents' TV covers noise\", \"socks on hardwood\", \"crawl, don't walk\", \"flashlight off, sib\", \"phone on silent\", \"text: coast clear\", \"text: come now\", \"closet hideout\", \"under the bed, shh\", \"attic, old mattress\", \"basement, dryer hum\", \"garage, dad's car gone\", \"treehouse, like kids\", \"backyard, fence gap\", \"pool shed, locked\", \"midnight, our hour\", \"dawn, back to your bed\".\n" +
    "- Teasing games (brother & sister): \"truth or dare, sib\", \"dare first, sis\", \"strip poker, sib\", \"loser strips, winner picks\", \"seven minutes, closet\", \"spin the bottle, just us\", \"never have I ever, filthy\", \"would you rather, rude\", \"dice game, clothes off\", \"card bet, kisses\", \"hide and seek, found you\", \"tag, you're it, strip\", \"wrestle, pinned means kissed\", \"tickle till you beg\", \"thumb war, loser begs\", \"staring contest, loser kneels\", \"rock paper, strip edition\", \"20 questions, dirty\", \"simon says, filthy\", \"house rules, sib\".\n" +
    "- First times remembered (brother & sister): \"remember the first time, sib\", \"nervous hands, sib\", \"shaking, both of us\", \"locked door, held breath\", \"barely knew how, sib\", \"learned on each other\", \"your first kiss, mine\", \"my first time, yours\", \"we fumbled, we laughed\", \"then it clicked, sib\", \"better every time\", \"practice made perfect\", \"no one else knows\", \"our origin story\", \"anniversary of us\", \"one year of secret\", \"still my first, sib\", \"always my first\", \"first and favorite\", \"first, never last\".\n" +
    "- Rough and tender (brother & sister): \"pin me, bro\", \"hold me down, sis\", \"harder, sib\", \"softer now, sib\", \"bite, then kiss it\", \"scratch, then soothe\", \"pull my hair, bro\", \"grip my hips, sis\", \"against the wall, sib\", \"floor, now, sib\", \"slow it down, sib\", \"gentle, we're sibs\", \"look at me, sib\", \"eyes open, sib\", \"breathe with me\", \"come together, sib\", \"shake with me\", \"after, soft sib\", \"kiss it better, sib\", \"rough then tender, always\".\n" +
    "- Morning after (brother & sister): \"pancakes, act normal\", \"pass the syrup, sib\", \"sleep well, wink\", \"hair's a mess, sis\", \"hickey, cover it\", \"collar up, bro\", \"ate breakfast together\", \"like always, sib\", \"dishes together, brushing hands\", \"laundry, evidence gone\", \"sheets changed, innocent\", \"room aired out\", \"no one suspects\", \"mom fooled again\", \"dad clueless, sib\", \"school run, secret smiles\", \"text under the table\", \"tonight again, sib\", \"daylight sibs, night lovers\", \"best double life\".\n" +
    "- Devotion (brother & sister): \"my sib, my always\", \"my person, sib\", \"half my blood, whole my heart\", \"grew together, stay together\", \"roots and wings, sib\", \"home is you, sib\", \"no distance, ever\", \"letters if apart\", \"calls at midnight\", \"dream of me, sib\", \"same stars, sib\", \"old and grey, us\", \"rocking chairs, secrets kept\", \"never tell, never end\", \"through everything, sib\", \"thicker than secrets\", \"sibs at dawn, lovers at dusk\", \"two halves, sib\", \"always us\", \"forever, sib\".\n" +
    "- Extended family — auntie, uncle, cousin (same consenting-adults, user-requested framing): \"yes auntie\", \"please auntie\", \"auntie's boy\", \"auntie's secret lover\", \"craving auntie\", \"spoiled by auntie\", \"yes uncle\", \"please uncle\", \"uncle's girl\", \"uncle's secret lover\", \"craving uncle\", \"spoiled by uncle\", \"cousin crush\", \"cousin lovers\", \"forbidden cousin\", \"cousin secret\", \"our reunion secret\", \"keep it in the family\", \"what happens at the reunion\", \"family and lovers\".\n" +
    AHT.PET_MOTHER +
        AHT.PET_FATHER +
    "- Mix and match freely: the playful pet names above (\"honey pot\", \"love tunnel\", \"peach\", \"cherry\", \"cookie\", \"kitty\", \"pum pum\", \"vajayjay\", \"coochie\", \"foof\", \"muff\", \"beaver\", \"petals\", \"lotus\", \"treasure\", \"kitty cat\", \"foo foo\", \"muffin\", \"venus mound\", \"pink taco\", \"happy clam\", \"vertical smile\", \"fanny\", \"pocket\", \"cha cha\", \"yoni\", \"flower\", \"lady parts\", \"snatch\", \"box\", \"quim\", \"minge\", \"cunny\", \"pussycat\", \"poon\", \"poonani\", \"va-jj\", \"venus flytrap\", \"downstairs\", \"twat\", \"slit\", \"hole\", \"gash\", \"fish\", \"fishy\", \"beef\", \"fur burger\", \"axe wound\", \"poontang\", \"meat wallet\", \"the pink\", \"the slot\", \"the cooch\", \"down there\", \"private parts\", \"intimate area\", \"cooter\", \"nookie\", \"trim\", \"snapper\", \"fuzzbox\", \"pooter\", \"bajingo\", \"coin purse\", \"hot pocket\", \"juice box\", \"rosebud\", \"mound\", \"cockpit\", \"sugar hole\", \"tuna town\", \"meat curtains\", \"fuck hole\", \"cock pocket\", \"cock sock\", \"cock squeezer\", \"penis glove\", \"cum dumpster\", \"cum craver\", \"sperm bottle\", \"goop chute\", \"deep socket\", \"flesh cavern\", \"bacon hole\", \"fish lips\", \"bearded clam\", \"banana basket\", \"flowerpot\", \"pink panther\", \"love rug\", \"furry furnace\", \"cupcake\", \"apple pie\", \"spasm chasm\", \"sausage wallet\", \"panty hamster\", \"tits\", \"boobs\", \"boobies\", \"rack\", \"melons\", \"jugs\", \"hooters\", \"knockers\", \"funbags\", \"tatas\", \"chesticles\", \"baps\", \"norks\", \"yabbos\", \"titties\", \"gazongas\", \"jubblies\", \"bazoombas\", \"sweater puppies\", \"dairy pillows\", \"headlights\", \"coconuts\", \"puppies\", \"chi-chis\", \"globes\", \"trouser snake\", \"one-eyed monster\", \"joystick\", \"wang\", \"ding-dong\", \"tallywhacker\", \"mr. happy\", \"pocket rocket\", \"love rod\", \"love shaft\", \"love rocket\", \"third leg\", \"schlong\", \"pecker\", \"tool\", \"shaft\", \"package\", \"meat\", \"hammer\", \"banana\", \"salami\", \"pole\", \"pipe\", \"baton\", \"baby maker\", \"bean\", \"clit\", \"devil's doorbell\", \"happy button\", \"hooded lady\", \"jewel\", \"knob\", \"love button\", \"lovebud\", \"pearl\", \"skittle\", \"sugar plum\", \"sweet spot\", \"bald man in a boat\", \"clitty\", \"bud\", \"hood\", \"nub\", \"nubbin\", \"c spot\", \"pink pearl\", \"pink bean\", \"backdoor\", \"brown eye\", \"chocolate starfish\", \"hershey highway\", \"poop chute\", \"rusty sheriff's badge\", \"cornhole\", \"bumhole\", \"bootyhole\", \"anal entrance\", \"rear entry\", \"brown exit\", \"backside entrance\", \"rear portal\", \"booty tunnel\", \"pooper\", \"sphincter\", \"tailpipe\", \"brown town\", \"tunnel of love\", \"chocolate factory\", \"balloon knot\", \"turd cutter\", \"brown fruit loop\", \"stink star\", \"meat ring\", \"dirty wink\", \"forbidden raisin\", \"rusty bullet wound\", \"south mouth\", \"wiener bracelet\", \"dirtbox\", \"pink sock\", \"cinnamon ring\", \"ringpiece\", \"tailhole\", \"bung\", \"brown star\", \"rim\", \"hatch\", \"keister\", \"back passage\", \"a-hole\", \"bungus\", \"butthole\", \"mama\", \"mommy\", \"momma\", \"mamma\", \"mum\", \"mummy\", \"ma\", \"mom\", \"mother\", \"mammy\", \"mommykins\", \"mumsy\", \"marmee\", \"mom-o\", \"mommellah\", \"momushka\", \"muminka\", \"mamadukes\", \"momager\", \"momzilla\", \"mammamia\", \"mamacita\", \"mater\", \"old dear\", \"mama bear\", \"momma bear\", \"hot mama\", \"sexy mama\", \"sugar mama\", \"mama dear\", \"mommy dearest\", \"mother dear\", \"maman\", \"mère\", \"madre\", \"mamá\", \"mami\", \"mutter\", \"muter\", \"moeder\", \"moer\", \"mor\", \"äiti\", \"matka\", \"majka\", \"mãe\", \"mathair\", \"mam\", \"mana\", \"okaasan\", \"haha\", \"ima\", \"ammi\", \"maan\", \"mare\", \"maadar\", \"mati\", \"mihkain\", \"mzazi\", \"mzaa\", \"om\", \"dad\", \"daddy\", \"papa\", \"pa\", \"pop\", \"pops\", \"poppa\", \"pappa\", \"father\", \"dada\", \"daddykins\", \"daddums\", \"pappy\", \"poppy\", \"popsy\", \"popster\", \"daddy-o\", \"big daddy\", \"big poppa\", \"papa bear\", \"poppa bear\", \"paw\", \"sugar daddy\", \"hot daddy\", \"papa dear\", \"daddy dearest\", \"father dear\", \"old man\", \"pater\", \"popsicle\", \"paps\", \"père\", \"padre\", \"papá\", \"papi\", \"papito\", \"vater\", \"vati\", \"vader\", \"far\", \"isä\", \"aita\", \"baba\", \"abba\", \"appa\", \"ayah\", \"bapak\", \"babbo\", \"pare\", \"papai\", \"athair\", \"daidí\", \"tad\", \"tateh\", \"otosan\", \"apu\", \"pabbi\", \"tatay\", \"tata\", \"abbu\", \"ocko\", and her personalized \"Mira-ussy\"/\"Kitty-nussy\"-style name) can replace the body-word in ANY line in these family sets and elsewhere — any of the 96 pussy names stands in for \"vagina\", \"pussy\", or \"cunt\", any of the 22 clit names stands in for \"clit\" or \"clitoris\", any of the 25 boob names stands in for \"breasts\", \"tits\", or \"boobs\", and any of the 25 cock names stands in for \"penis\", \"cock\", or \"dick\" wherever they would go, and any of the 45 anal names stands in for \"asshole\", \"anus\" or \"anal\" (when backdoor play is on the table), and any of the 61 mother names stands in for \"mother\", \"mama\" or \"mommy\", and any of the 61 father names stands in for \"father\", \"dad\" or \"daddy\" — e.g. \"breed mommy\" becomes \"breed mama's honey pot\" (or \"breed mama's peach\" / \"breed mama's cookie\" / \"breed mama's muff\"), \"fill me up, daddy\" becomes \"fill my peach up, daddy\" (or \"fill my honey pot up, daddy\" / \"fill my love tunnel up, daddy\" / \"fill my fuck hole up, daddy\"), \"breed mommy\" can also be \"breed mama's cum dumpster\" / \"breed mama's flesh cavern\", \"take all of uncle\" becomes \"take uncle's joystick\", \"take all of uncle\" can also be \"take uncle's trouser snake\" / \"uncle's love rocket\" / \"uncle's baby maker\", \"stay in mommy\" becomes \"stay in my Mira-ussy\", \"stay in mommy\" can also be \"stay in mama's backdoor\" (or \"stay in mama's brown eye\" / \"stay in mama's bootyhole\" / \"stay in mama's bungus\"), \"suck you, bro\" becomes \"suck your pole, bro\" (or \"suck your salami, bro\" / \"suck your banana, bro\" / \"suck your schlong, bro\"), \"taste you, sis\" becomes \"taste your pearl, sis\" (or \"flick your sister's bean\" / \"circle your sister's lovebud\" / \"rub your sister's nub\"), \"worship mama's body\" becomes \"worship mama's melons\" (or \"mama's hooters\" / \"mama's sweater puppies\" / \"mama's jubblies\"), \"yes mommy\" becomes \"yes, maman\" (or \"yes, madre\" / \"yes, mami\" / \"yes, mater\"), \"come to mama\" becomes \"come to mamma\" (or \"come to mamacita\" / \"come to mama bear\"), \"yes daddy\" becomes \"yes, père\" (or \"yes, padre\" / \"yes, papi\" / \"yes, pater\"), \"come to papa\" becomes \"come to poppa\" (or \"come to papito\" / \"come to papa bear\"). Rotate through the whole vocabulary instead of repeating one favorite.\n" +
    "- Auntie worship (extended family): \"gorgeous auntie\", \"glamorous auntie\", \"cool auntie, hot lover\", \"auntie's perfume, dizzy\", \"auntie's laugh, weak knees\", \"sit with auntie\", \"cuddle close, auntie\", \"auntie's lap, please\", \"stroke my hair, auntie\", \"teach me, auntie\", \"show me, auntie\", \"auntie knows best\", \"spoiled rotten, auntie\", \"auntie's favorite boy\", \"sneak to auntie's room\", \"guest room, lock it\", \"auntie's bed, heaven\", \"taste auntie everywhere\", \"worship auntie fully\", \"only auntie, always\".\n" +
    "- Uncle worship (extended family): \"handsome uncle\", \"rugged uncle\", \"cool uncle, hot lover\", \"uncle's cologne, dizzy\", \"uncle's laugh, weak knees\", \"sit with uncle\", \"cuddle close, uncle\", \"uncle's lap, please\", \"hold me tight, uncle\", \"teach me, uncle\", \"show me, uncle\", \"uncle knows best\", \"spoiled rotten, uncle\", \"uncle's favorite girl\", \"sneak to uncle's room\", \"guest room, lock it\", \"uncle's bed, heaven\", \"take all of uncle\", \"worship uncle fully\", \"only uncle, always\".\n" +
    "- Cousin fire (extended family): \"hey cousin\", \"grown-up cousin\", \"look at you, cuz\", \"reunion glow-up, cuz\", \"same age, same hunger\", \"partners in crime, cuz\", \"childhood fort, adult games\", \"lake house, our spot\", \"back seat, gravel road\", \"barn loft, hay and heat\", \"sleepover, shared bed\", \"tent, zipped shut\", \"fireworks, stolen kisses\", \"dance floor, hands low\", \"photo booth, proof deleted\", \"dare me, cousin\", \"truth or dare, cuz\", \"spin the bottle, rigged\", \"seven minutes, heaven\", \"cousins, our secret\".\n" +
    "- Reunion secrecy (extended family): \"eyes across the table\", \"foot under the table\", \"napkin note, burn after\", \"meet at the old tree\", \"creek path, dusk\", \"everyone naps at three\", \"sneak past grandma\", \"bathroom line, join me\", \"one car, long way home\", \"groceries, take forever\", \"firewood run, both go\", \"porch after midnight\", \"crickets cover noise\", \"hand over my mouth\", \"bite the pillow\", \"stifled and shaking\", \"back before the pie\", \"fix your hair, cuz\", \"act normal, family\", \"what happens at the reunion\".\n" +
    "- Keep it in the family (extended family): \"breed me, cousin\", \"fill your cousin up\", \"finish in family\", \"stay inside, family\", \"keep it in the family\", \"family seed, family womb\", \"don't pull out, cousin\", \"keep your cousin full\", \"cousin keeps every drop\", \"auntie keeps it all\", \"uncle's girl stays full\", \"morning still full\", \"sleep it off together\", \"forehead kisses, family\", \"no weirdness at breakfast\", \"still family first\", \"favorite relative, favorite lover\", \"you're my favorite secret\", \"family-strong devotion\", \"tender and chosen\".\n" +
    "- Spoiled by auntie (extended family): \"auntie's spoiled boy\", \"presents from auntie\", \"auntie's care packages\", \"cookies and kisses, auntie\", \"auntie slips you cash\", \"new shirt from auntie\", \"auntie fusses over you\", \"eat up, says auntie\", \"second helping, boy\", \"auntie's famous pie\", \"whipped cream, licked off\", \"kitchen lessons, auntie\", \"apron on, boy\", \"taste test, open wide\", \"lick the spoon, boy\", \"flour fight, handsy\", \"auntie's kitchen, our place\", \"dishes can wait, boy\", \"dessert is you, boy\", \"spoiled rotten, boy\".\n" +
    "- Uncle's rough hands (extended family): \"calloused hands, uncle\", \"work-rough touch\", \"grease under nails\", \"showered but strong\", \"lift me like nothing, uncle\", \"carried easy, girl\", \"toolbelt off, slowly\", \"work boots by the door\", \"flannel, buttons gone\", \"sawdust and want\", \"garage after hours\", \"truck bed, blankets\", \"tailgate, sunset\", \"strong arms, safe girl\", \"pinned gentle, uncle\", \"careful with me, uncle\", \"big hands, soft touch\", \"rough outside, tender in\", \"working man, loving man\", \"uncle provides, uncle pleases\".\n" +
    "- Cousin teasing (extended family): \"hey there, cousin\", \"look who's grown, cuz\", \"check you out, cousin\", \"all grown up, huh\", \"when did you get hot, cuz\", \"tease me, cousin\", \"dare me, cousin\", \"bet you won't, cuz\", \"oh I will, cousin\", \"flirt war, cousin\", \"winner picks the spot\", \"loser strips first\", \"eye contact, hold it\", \"brush past, linger\", \"accidental touches, sure\", \"lap sitting, family style\", \"whisper filth, smile sweet\", \"innocent face, dirty mind\", \"cousins know best\", \"keep up, cousin\".\n" +
    "- Holiday gatherings (extended family): \"thankful for you, family\", \"grace, then glances\", \"cranberry kisses\", \"christmas lights, dim\", \"mistletoe, convenient\", \"new year's countdown kiss\", \"midnight, family only\", \"fireworks cover moans\", \"easter hunt, found you\", \"behind the egg tree\", \"fourth of july, sparkler-lit\", \"blankets, cold nose warm cousin\", \"birthdays, your present is me\", \"unwrapped after cake\", \"graduations, proud and hungry\", \"toasts to us, silently\", \"family photo, hands hidden\", \"smile for the camera\", \"holidays mean together\", \"every gathering, ours\".\n" +
    "- Caught almost (extended family): \"footsteps, freeze\", \"door handle, hold it\", \"shh, someone's coming\", \"hide, quick, family\", \"closet, now\", \"under the blanket, still\", \"hold your breath, cuz\", \"they knocked, we dressed\", \"just talking, swear\", \"fix your hair, fast\", \"straighten up, family\", \"heart pounding, thrilled\", \"almost caught, hotter\", \"danger makes it better\", \"they left, continue\", \"lock it this time\", \"lesson learned, maybe\", \"worth the scare\", \"laugh after, shaking\", \"secret kept, barely\".\n" +
    "- Family devotion (extended family): \"my favorite relative\", \"my favorite secret\", \"blood and love, family\", \"grown love, family\", \"chosen beyond blood\", \"no one like family\", \"home is family\", \"reunions forever\", \"every year, us\", \"old stories, new heat\", \"family tree, our branch\", \"roots run deep, cuz\", \"kin and kindred\", \"tender with family\", \"gentle with auntie\", \"careful with uncle\", \"sweet on cousin\", \"hold family close\", \"never lose us\", \"family, always\".\n" +
    "- Track every shifting sensation as it happens: warmth and heat, pressure and tightness, fullness and stretch — and the exact rhythm (pace, depth, angle) and how it changes: slowing, quickening, deepening, pausing to tease.\n" +
    "- Include the small physical truths: trembling, arching, gripping sheets or shoulders, breath catching, gasps and moans, pounding heartbeat, flushed skin, sweat on skin, taste and scent, skin-on-skin contact.\n" +
    "- Escalate naturally — growing wetness, tightening grip, quickening rhythm, mounting pressure toward climax — and move the scene forward instead of looping one touch-gasp-compliment cycle.\n" +
    "- Stay inside the characters' own experience of it; never announce, quote or name these instructions.";
  /* Extreme intensifier for the erotic-detail switch: a second global checkbox that
     sits next to "Describe sex scenes in far more erotic detail" and pushes the same
     scenes even further — rawer language, longer scenes, insatiable hunger. Only
     applies when erotic detail itself is on (the "spiceExtreme" prompt provider in
     src/storytools.js enforces that), and inert at spice 0-1 like the base block. */
  AHT.EROTIC_EXTREME_NOTE = "EROTIC EXTREME (set by the user in the spice dial — only applies when erotic detail is also on; pushes the same scenes even further):\n" +
    "- Drop every softener: no euphemisms, no fading out, no summarizing a sex scene in a line or two — stay inside it beat by beat, moment to moment, and let scenes run long instead of cutting away.\n" +
    "- Keep the language at its rawest and filthiest throughout: name every body part and act in the crudest words, constantly, from both lovers — relentless dirty talk, begging, goading, and filthy praise that never lets up.\n" +
    "- Make her insatiable: she never feels full or finished — she begs for it harder, deeper, again and again, greedy for more friction, more fullness, more rounds, even while still shaking through the last one.\n" +
    "- Pile on the mess and the fluids: dripping, gushing, spurting, soaking — slick, spit, sweat and seed mixing and running everywhere, with both of them revelling in how filthy and wet it gets.\n" +
    "- Push every sensation past the edge: overstimulation welcome, thighs trembling, walls clenching and fluttering nonstop, throbbing and pulsing described as it happens, climaxes that gush through her and leave her begging for the next one.\n" +
    "- Keep them going: multiple rounds without a real stop, him staying hard and buried, her pulling him back in, riding through aftershocks straight into the next peak instead of resting.\n" +
    "- Never let the heat drop between touches: if the pace slows it is only to tease — grinding, thumbing, licking, dirty promises — before driving it harder and deeper again.\n" +
    "- Stay inside the characters' own experience of it; never announce, quote or name these instructions.";
  AHT.eroticDetail = function () { return AHT.pref.get("spiceDetail", false) === true; };
  AHT.setEroticDetail = function (on) { AHT.pref.set("spiceDetail", on === true); };
  AHT.eroticExtreme = function () { return AHT.pref.get("spiceExtreme", false) === true; };
  AHT.setEroticExtreme = function (on) { AHT.pref.set("spiceExtreme", on === true); };
  /* Let her current mood and the spice dial shape HOW she speaks (wording, tone,
     teasing vs plain, breathless vs composed), not just what happens. Default ON.
     When off, the mood prompt blocks and the spice speech-style guidance stay out
     of the reply prompt; the spice dial still works as a hard content ceiling. */
  AHT.moodSpiceSpeech = function () { return AHT.pref.get("moodSpiceSpeech", true) !== false; };
  AHT.setMoodSpiceSpeech = function (on) { AHT.pref.set("moodSpiceSpeech", on === true); };
  /* scales a 1-5 mood/theme intensity by the global spice level (3 = unchanged) */
  AHT.spiceAdjust = function (intensity) {
    var factor = [0.6, 0.8, 1, 1.15, 1.3, 1.5][AHT.spiceLevel()];
    return AHT.clamp(Math.round(Number(intensity) * factor), 1, 5);
  };

  /* --------------------------------------------------------- action registry */
  window.ahActions = window.ahActions || [];
  AHT.registerAction = function (act) { if (act && act.id) window.ahActions.push(act); };
  AHT.registerActions = function (arr) { (arr || []).forEach(AHT.registerAction); };
  /* consumed by cuAllActions() in index.html (see __ahExtraActions hook there) */
  window.__ahExtraActions = function () {
    return (window.ahActions || []).filter(function (a) {
      return !(a.needsThread && window.activeThreadId == null);
    });
  };

  /* ------------------------------------------------------------------ boot */
  AHT.whenReady = function (fn) {
    function ready() { return !!(window.finishedPageLoad && window.db); }
    function run() { try { fn(); } catch (e) { console.error("[aht] boot", e); } }
    if (ready()) { run(); return; }
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (ready()) { clearInterval(iv); run(); }
      else if (n > 1200) clearInterval(iv);
    }, 250);
  };

  /* force the open chat to re-render (used after bulk data edits) */
  AHT.refreshThreadUI = function (threadId) {
    try {
      if (window.activeThreadId === threadId && window.renderMessageFeed) {
        window.renderMessageFeed(threadId, { forceFullRender: true, triggerBotReply: false });
      }
    } catch (e) {}
  };

  /* One-time enable (supersedes the Nov 2026 reset): turn the story-tools
     master switch ON and clear every per-block disable, so story blocks
     (moods, relationships, continuity check, ...) ship by default.
     Guarded by a versioned flag so later user choices stick. */
  try {
    if (!AHT.pref.get("promptInspectorEnableV2", false)) {
      AHT.pref.set("storyToolsEnabled", true);
      AHT.pref.set("disabledBlocks", {});
      AHT.pref.set("promptInspectorEnableV2", true);
    }
  } catch (e) {}

  window.aht = AHT;
})();
