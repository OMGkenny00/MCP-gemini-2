/* ============================================================================
   customcode-toolkit — 🧩 Premade custom-code features, auto-configured per
   character.

   Characters run JavaScript from their `customCode` field inside a sandboxed
   iframe (`oc.thread` / `oc.character` / `oc.messageRenderingPipeline` — see
   the Custom Code docs generator). Writing that code by hand is the hard
   part, so this module ships a small library of premade snippets, each with
   a plain-English description of what it does. Pick a character, pick a
   feature, tweak its 1-2 options, and the tool builds code that is already
   configured for THAT character and injects it into their `customCode`.

   "Auto-configured per character" means:
     - the generated block is stamped with the character's name + id + date,
     - character-specific values (names, word lists, URLs, CSS) are escaped
       with JSON.stringify at build time, so quotes/newlines can't break it,
     - snippets read `oc.character` / `oc.thread` live where possible instead
       of hardcoding a name, so a later rename keeps working,
     - each block is wrapped in markers so install/update/remove for one
       feature never touches the user's other code or other features:
         // >>> custom-code-toolkit:<id> v1 (auto-configured for "Name" #3)
         ...code...
         // <<< custom-code-toolkit:<id>

   After a db write this module calls `window.refreshCustomCodeForCharacter`
   (a tiny helper in index.html, same scope as `customCodeIframes`, so live
   chats pick the new code up without a reload) and re-renders the lists.

   Loaded as a classic <script> at the end of index.html (after recyclebin.js).
   Public API: window.ccToolkit { open, SNIPPETS, buildSnippetCode,
     findInstalledSnippetIds, installSnippet, removeSnippet, injectIntoCharacter,
     removeFromCharacter }.
   ========================================================================== */
(function () {
  "use strict";
  if (window.__ccToolkitInstalled) return;
  window.__ccToolkitInstalled = true;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function snack(msg) {
    try { if (window.cuSnack) { window.cuSnack(msg); return; } } catch (e) {}
    try { if (window.showTopNotification) { window.showTopNotification(msg); return; } } catch (e) {}
    try { console.log("[ccToolkit]", msg); } catch (e) {}
  }
  function tr(key, fallback) {
    try {
      if (window.i18n && typeof window.i18n.t === "function") {
        var s = window.i18n.t(key);
        if (typeof s === "string" && s && s !== key) return s;
      }
    } catch (e) {}
    return fallback;
  }
  function byId(id) { return document.getElementById(id); }
  function jsStr(s) { return JSON.stringify(String(s == null ? "" : s)); }

  /* ------------------------------------------------------------ snippets */
  // build(character, opts) -> code string (WITHOUT the marker wrapper).
  // character: {id, name}. opts: plain object of the option keys below.
  var SNIPPETS = [
    {
      id: "smiley-finisher",
      ico: "😊",
      title: "Sign-off on replies",
      category: "Writing",
      description: "Adds a short sign-off (default \" :)\") to the end of each of THIS character's replies. Only affects AI messages, never yours.",
      options: [
        { key: "suffix", label: "Text to append", type: "text", def: " :)", placeholder: " :)", help: "Appended to each of this character's replies." }
      ],
      build: function (ch, opts) {
        var suffix = (opts && opts.suffix != null && String(opts.suffix) !== "") ? String(opts.suffix).slice(0, 200) : " :)";
        return [
          "// Sign-off on replies (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "oc.thread.on(\"MessageAdded\", function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || message.author !== \"ai\" || typeof message.content !== \"string\") return;",
          "  var suffix = " + jsStr(suffix) + ";",
          "  if (message.content.endsWith(suffix)) return;",
          "  message.content += suffix;",
          "});"
        ].join("\n");
      }
    },
    {
      id: "text-replacer",
      ico: "🔁",
      title: "Text replacer",
      category: "Writing",
      description: "Replaces one phrase with another in every new message (user + character). Classic example: turn \":)\" into a kaomoji. Uses plain-text matching, so no regex knowledge needed.",
      options: [
        { key: "find", label: "Find this text", type: "text", def: ":)", placeholder: ":)" },
        { key: "replace", label: "Replace with", type: "text", def: "૮ ˶ᵔ ᵕ ᵔ˶ ა", placeholder: "replacement text" }
      ],
      build: function (ch, opts) {
        var find = (opts && opts.find != null) ? String(opts.find).slice(0, 200) : ":)";
        var replace = (opts && opts.replace != null) ? String(opts.replace).slice(0, 2000) : "";
        if (!find) throw new Error("The \"find\" text can't be empty.");
        return [
          "// Text replacer (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "oc.thread.on(\"MessageAdded\", function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || typeof message.content !== \"string\") return;",
          "  if (message.author === \"system\") return;",
          "  if (Array.isArray(message.hiddenFrom) && message.hiddenFrom.length) return;",
          "  var find = " + jsStr(find) + ";",
          "  var replace = " + jsStr(replace) + ";",
          "  if (message.content.includes(find)) {",
          "    message.content = message.content.split(find).join(replace);",
          "  }",
          "});"
        ].join("\n");
      }
    },
    {
      id: "dice-roller",
      ico: "🎲",
      title: "Dice roller (/roll)",
      category: "Fun",
      description: "Adds a /roll chat command. Type \"/roll 2d6\" (or \"/roll d20\") and the roll result is appended to your message, so the character sees it and can react to it.",
      options: [],
      build: function (ch) {
        return [
          "// Dice roller /roll NdM (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "oc.thread.on(\"MessageAdded\", function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || message.author !== \"user\" || typeof message.content !== \"string\") return;",
          "  var m = /^\\/roll\\s*(\\d*)d(\\d+)\\s*$/i.exec(message.content.trim());",
          "  if (!m) return;",
          "  var n = Math.min(Math.max(parseInt(m[1] || \"1\", 10) || 1, 1), 100);",
          "  var sides = Math.min(Math.max(parseInt(m[2], 10) || 6, 2), 1000);",
          "  var rolls = [];",
          "  for (var i = 0; i < n; i++) rolls.push(1 + Math.floor(Math.random() * sides));",
          "  var total = rolls.reduce(function (a, b) { return a + b; }, 0);",
          "  message.content += \"\\n🎲 rolled \" + n + \"d\" + sides + \": [\" + rolls.join(\", \") + \"] = \" + total;",
          "});"
        ].join("\n");
      }
    },
    {
      id: "keyword-guard",
      ico: "🛡️",
      title: "Word censor",
      category: "Safety",
      description: "Soft-censors a per-character word list: whenever the character's reply contains one of your words, it is replaced with ███ before you see it. The chat keeps flowing — nothing is deleted.",
      options: [
        { key: "words", label: "Words to censor (one per line)", type: "textarea", def: "spoiler\npassword", placeholder: "one word per line", help: "Matched case-insensitively inside AI replies." }
      ],
      build: function (ch, opts) {
        var raw = (opts && opts.words != null) ? String(opts.words).slice(0, 5000) : "";
        var words = raw.split("\n").map(function (w) { return w.trim().slice(0, 100); }).filter(Boolean).slice(0, 100);
        if (!words.length) throw new Error("Add at least one word to censor.");
        return [
          "// Word censor (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "var CENSORED_WORDS = " + JSON.stringify(words) + ";",
          "oc.thread.on(\"MessageAdded\", function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || message.author !== \"ai\" || typeof message.content !== \"string\") return;",
          "  var text = message.content;",
          "  CENSORED_WORDS.forEach(function (w) {",
          "    var re = new RegExp(w.replace(/[.*+?^${}()|[\\]\\\\]/g, \"\\\\$&\"), \"gi\");",
          "    text = text.replace(re, \"███\");",
          "  });",
          "  message.content = text;",
          "});"
        ].join("\n");
      }
    },
    {
      id: "web-reader",
      ico: "🌐",
      title: "Link reader",
      category: "Power",
      description: "When your message contains a link, fetches the page and adds its text as a hidden system message, so the character can summarise or discuss it. Needs internet (uses the built-in fetch proxy).",
      options: [
        { key: "maxChars", label: "Max characters to include", type: "text", def: "5000", placeholder: "5000", help: "Keeps long pages from flooding the chat context." }
      ],
      build: function (ch, opts) {
        var maxChars = Math.min(Math.max(parseInt((opts && opts.maxChars) || "5000", 10) || 5000, 500), 20000);
        return [
          "// Link reader (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "oc.thread.on(\"MessageAdded\", async function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || message.author !== \"user\" || typeof message.content !== \"string\") return;",
          "  if (Array.isArray(message.hiddenFrom) && message.hiddenFrom.length) return;",
          "  var urls = message.content.match(/https?:\\/\\/[^\\s<>\"')\\]]+/g) || [];",
          "  if (!urls.length) return;",
          "  var url = urls[urls.length - 1].replace(/[.,;:!?)]+$/, \"\");",
          "  if (!url) return;",
          "  try {",
          "    var html = await Promise.race([",
          "      fetch(url).then(function (r) { if (!r.ok) throw new Error(\"HTTP \" + r.status); return r.text(); }),",
          "      new Promise(function (_, reject) { setTimeout(function () { reject(new Error(\"fetch timed out\")); }, 20000); })",
          "    ]);",
          "    var doc = new DOMParser().parseFromString(html, \"text/html\");",
          "    var bad = doc.querySelectorAll(\"script,style,nav,footer,header,aside,iframe,form,button,svg\");",
          "    for (var i = 0; i < bad.length; i++) { try { bad[i].remove(); } catch (e2) {} }",
          "    var text = doc.body ? doc.body.textContent : doc.documentElement.textContent;",
          "    text = String(text || \"\").replace(/</g, \"＜\").replace(/\\s+/g, \" \").trim().slice(0, " + maxChars + ");",
          "    if (!text) return;",
          "    oc.thread.messages.push({",
          "      author: \"system\",",
          "      hiddenFrom: [\"user\"],",
          "      expectsReply: false,",
          "      content: \"The user linked this page: \" + url + \"\\n\\nPage text (for the AI only):\\n\" + text",
          "    });",
          "  } catch (e) { console.error(\"[link-reader] couldn't fetch \" + url, e); }",
          "});"
        ].join("\n");
      }
    },
    {
      id: "rename-command",
      ico: "✏️",
      title: "Rename command (/charname)",
      category: "Power",
      description: "Adds a /charname chat command: type \"/charname Nova\" and this character renames themselves on the spot, without opening the character editor. The command message itself is removed.",
      options: [],
      build: function (ch) {
        return [
          "// Rename command (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "oc.thread.on(\"MessageAdded\", function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || message.author !== \"user\" || typeof message.content !== \"string\") return;",
          "  if (message.content.indexOf(\"/charname\") !== 0) return;",
          "  var next = message.content.replace(/^\\/charname\\s*/, \"\").trim().replace(/[<>\"']/g, \"\").slice(0, 50);",
          "  var idx = -1;",
          "  try { idx = oc.thread.messages.indexOf(message); } catch (e) {}",
          "  if (!next) return;",
          "  oc.character.name = next;",
          "  if (idx !== -1) oc.thread.messages.splice(idx, 1);",
          "  else oc.thread.messages.pop();",
          "});"
        ].join("\n");
      }
    },
    {
      id: "bubble-style",
      ico: "🎨",
      title: "Message bubble style",
      category: "Look",
      description: "Styles THIS character's message bubbles with your own CSS (bigger text, tinted background, fancy font…). Only this character's bubbles change.",
      options: [
        { key: "css", label: "CSS for this character's bubbles", type: "text", def: "font-size:105%; background:rgba(142,92,217,0.12); border-radius:10px;", placeholder: "font-size:105%;", help: "Plain CSS declarations, e.g. \"color:blue; font-size:110%;\"." }
      ],
      build: function (ch, opts) {
        var css = (opts && opts.css != null) ? String(opts.css).slice(0, 2000) : "";
        if (!css.trim()) throw new Error("The CSS can't be empty.");
        return [
          "// Message bubble style (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "oc.thread.on(\"MessageAdded\", function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || message.author !== \"ai\") return;",
          "  message.wrapperStyle = " + jsStr(css) + ";",
          "});"
        ].join("\n");
      }
    },
    {
      id: "mood-avatars",
      ico: "🖼️",
      title: "Mood avatars",
      category: "Look",
      description: "Swaps this character's per-message avatar when their reply mentions a mood word (happy / sad / angry…). Paste 3 image URLs — leave any blank to skip that mood. Upload pictures at perchance.org/upload.",
      options: [
        { key: "happyUrl", label: "Happy avatar URL", type: "text", def: "", placeholder: "https://…/happy.jpg" },
        { key: "sadUrl", label: "Sad avatar URL", type: "text", def: "", placeholder: "https://…/sad.jpg" },
        { key: "angryUrl", label: "Angry avatar URL", type: "text", def: "", placeholder: "https://…/angry.jpg" }
      ],
      build: function (ch, opts) {
        function cleanUrl(u) {
          u = String(u == null ? "" : u).trim().slice(0, 2000);
          if (!u) return "";
          if (/^(https?:\/\/|data:image\/|blob:)/i.test(u)) return u;
          throw new Error("Avatar URLs must start with https://, data:image/ or blob: — got: " + u.slice(0, 60));
        }
        var h = cleanUrl((opts && opts.happyUrl) || "");
        var s = cleanUrl((opts && opts.sadUrl) || "");
        var a = cleanUrl((opts && opts.angryUrl) || "");
        if (!h && !s && !a) throw new Error("Paste at least one avatar URL.");
        return [
          "// Mood avatars (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "var MOOD_AVATARS = { happy: " + jsStr(h) + ", sad: " + jsStr(s) + ", angry: " + jsStr(a) + " };",
          "oc.thread.on(\"MessageAdded\", function (ev) {",
          "  var message = ev && ev.message;",
          "  if (!message || message.author !== \"ai\" || typeof message.content !== \"string\") return;",
          "  var t = message.content.toLowerCase();",
          "  var mood = null;",
          "  if (/\\b(happy|joy|laugh|smile|excited)\\b/.test(t)) mood = \"happy\";",
          "  else if (/\\b(sad|cry|tear|lonely|hurt)\\b/.test(t)) mood = \"sad\";",
          "  else if (/\\b(angry|furious|rage|annoyed|mad)\\b/.test(t)) mood = \"angry\";",
          "  if (mood && MOOD_AVATARS[mood]) message.avatar = { url: MOOD_AVATARS[mood] };",
          "});"
        ].join("\n");
      }
    },
    {
      id: "ooc-hider",
      ico: "🙈",
      title: "OOC hider ((…))",
      category: "Writing",
      description: "Hides ((double-parenthesis OOC notes)) from the AI: you still see them, but the character never does. Great for stage directions and reminders to yourself.",
      options: [],
      build: function (ch) {
        return [
          "// OOC hider (custom-code-toolkit, configured for " + jsStr(ch.name) + ")",
          "oc.messageRenderingPipeline.push(function (ev) {",
          "  var message = ev && ev.message, reader = ev && ev.reader;",
          "  if (!message || reader !== \"ai\" || typeof message.content !== \"string\") return;",
          "  message.content = message.content.replace(/\\(\\([\\s\\S]*?\\)\\)/g, \"\");",
          "});"
        ].join("\n");
      }
    }
  ];

  function snippetById(id) {
    for (var i = 0; i < SNIPPETS.length; i++) if (SNIPPETS[i].id === id) return SNIPPETS[i];
    var lib = libScripts();
    for (var j = 0; j < lib.length; j++) if (lib[j].id === id) return lib[j];
    return null;
  }
  /* Native feature library (generated bundle in src/cc-script-sources.js;
     human-readable sources in src/toolkit-scripts/). Sorted by order. */
  function libScripts() {
    var src = {};
    try { src = window.__ccScriptSources || {}; } catch (e) { src = {}; }
    return Object.keys(src).map(function (k) { return src[k]; }).filter(function (s) {
      return s && s.id && typeof s.code === "string";
    }).map(function (s) {
      if (!Array.isArray(s.options)) s.options = [];
      if (typeof s.description !== "string") s.description = s.blurb || "";
      return s;
    }).sort(function (a, b) { return (a.order || 999) - (b.order || 999); });
  }
  function isLibId(id) { return String(id || "").indexOf("script-") === 0; }
  function startMarker(id) { return "// >>> custom-code-toolkit:" + id; }
  function endMarker(id) { return "// <<< custom-code-toolkit:" + id; }
  // Markers live on their own line (buildSnippetCode always emits them so).
  // Line-anchored search avoids false-positives inside string literals/comments.
  function markerPos(code, marker, from) {
    var re = new RegExp("(?:^|\n)" + marker.replace(/[.*+?^${}()|[\]\\]/g, function (m) { return "\\" + m; }), "g");
    re.lastIndex = from || 0;
    var m = re.exec(code);
    if (!m) return -1;
    return m.index + (m[0].charAt(0) === "\n" ? 1 : 0);
  }

  /* Coerce one toolkit option string into the JSON value baked into CONFIG. */
  function coerceOptValue(opt, raw) {
    var s = (raw == null) ? "" : String(raw);
    var d = (opt.def == null) ? "" : String(opt.def);
    if (opt.kind === "int") {
      var n = parseInt(s, 10);
      if (isNaN(n)) n = parseInt(d, 10);
      if (isNaN(n)) n = 0;
      return n;
    }
    if (opt.kind === "bool") return /^(true|1|yes|on)$/i.test(s.trim());
    if (opt.kind === "enum") {
      var v = s.trim().toLowerCase();
      if (Array.isArray(opt.values) && opt.values.indexOf(v) !== -1) return v;
      return String(d);
    }
    return s; // "string" | "lines"
  }

  /* Bake the toolkit option values into a library script's per-character
     CONFIG (pure). Library scripts ship a line like
       var CONFIG = {...}; // __CC_TOOLKIT_CONFIG__
     and every value in it is replaced by the character's own setup. */
  function bakeLibConfig(code, sn, opts) {
    var m = /var CONFIG = (\{[\s\S]*\}); \/\/ __CC_TOOLKIT_CONFIG__/.exec(code);
    if (!m) return code;
    var merged;
    try { merged = JSON.parse(m[1]); } catch (e) { return code; }
    var DENIED_SETTINGS_KEYS = { customCode: 1, __proto__: 1, constructor: 1, prototype: 1 };
    (sn.options || []).forEach(function (opt) {
      var raw = (opts && opts[opt.key] !== undefined) ? opts[opt.key] : opt.def;
      var v = coerceOptValue(opt, raw);
      if (opt.key === "allowedKeys" && typeof v === "string") {
        v = v.split("\n").map(function (k) { return String(k).trim(); }).filter(function (k) { return k && !DENIED_SETTINGS_KEYS[k]; }).join("\n");
      }
      if (typeof v === "string" && v.length > 5000) v = v.slice(0, 5000);
      merged[opt.key] = v;
    });
    return code.replace(/var CONFIG = \{[\s\S]*\}; \/\/ __CC_TOOLKIT_CONFIG__/,
      "var CONFIG = " + JSON.stringify(merged) + "; // __CC_TOOLKIT_CONFIG__");
  }

  /* Build the full marked block for one snippet + character (pure). */
  function buildSnippetCode(id, character, opts) {
    var sn = snippetById(id);
    if (!sn) throw new Error("Unknown snippet: " + id);
    var ch = { id: character && character.id, name: (character && character.name) || "character" };
    // Library features are native custom-code-toolkit scripts: their
    // per-character setup (the toolkit options) is baked into a CONFIG block
    // at install time, and they read oc.character / oc.thread live. They are
    // driven in the chat via their documented <tags>; the marker header still
    // stamps the character they were installed for.
    var body = isLibId(id) ? bakeLibConfig(String(sn.code || ""), sn, opts || {}) : sn.build(ch, opts || {});
    // syntax check before anything is written to the db
    try { new Function(body); }
    catch (e) { throw new Error("Generated code has a syntax error: " + (e && e.message)); }
    var head = startMarker(id) + " v1 (auto-configured for " + JSON.stringify(ch.name) + " #" + ch.id + " · " + new Date().toISOString().slice(0, 10) + ")";
    return head + "\n" + body + "\n" + endMarker(id);
  }

  /* Which snippet ids are already installed in a customCode string (pure). */
  function findInstalledSnippetIds(customCode) {
    var code = String(customCode || "");
    var out = [];
    SNIPPETS.concat(libScripts()).forEach(function (sn) {
      if (markerPos(code, startMarker(sn.id)) !== -1) out.push(sn.id);
    });
    return out;
  }

  /* Splice one built block into existing code (pure). Replaces the old block
     for that snippet, or appends it. Returns the new full customCode. */
  function installSnippet(existingCode, id, character, opts) {
    var code = String(existingCode || "");
    var block = buildSnippetCode(id, character, opts);
    var s = markerPos(code, startMarker(id));
    if (s !== -1) {
      var e = markerPos(code, endMarker(id), s);
      var end = (e === -1) ? code.length : (e + endMarker(id).length);
      // swallow one run of surrounding blank lines so removals don't stack gaps
      var pre = code.slice(0, s).replace(/\n{3,}$/, "\n\n").replace(/^\n+/, "");
      var post = code.slice(end).replace(/^\n*/, "");
      code = pre + (pre && !pre.endsWith("\n") ? "\n" : "") + (pre ? "\n" : "") + block + (post ? "\n\n" + post : "\n");
      return code.trim() + "\n";
    }
    if (!code.trim()) return block + "\n";
    return code.replace(/\s+$/, "") + "\n\n" + block + "\n";
  }

  /* Remove one snippet's block, keeping everything else (pure). */
  function removeSnippet(existingCode, id) {
    var code = String(existingCode || "");
    var s = markerPos(code, startMarker(id));
    if (s === -1) return code;
    var e = markerPos(code, endMarker(id), s);
    var end = (e === -1) ? code.length : (e + endMarker(id).length);
    var next = (code.slice(0, s) + code.slice(end)).replace(/\n{3,}/g, "\n\n").trim();
    return next ? (next + "\n") : "";
  }

  /* ------------------------------------------------------------ db glue */
  async function getCharacter(id) {
    if (!window.db) throw new Error("Database isn't ready yet.");
    var ch = await window.db.characters.get(id);
    if (!ch) throw new Error("Couldn't find that character anymore.");
    return ch;
  }

  async function refreshAfterWrite(characterId) {
    try {
      if (typeof window.refreshCustomCodeForCharacter === "function") {
        await window.refreshCustomCodeForCharacter(characterId);
      }
    } catch (e) { console.error("[ccToolkit] refresh:", e); }
    try { if (window.renderCharacterList) await window.renderCharacterList(); } catch (e) {}
    try { if (window.renderThreadList) await window.renderThreadList(); } catch (e) {}
  }

  async function injectIntoCharacter(characterId, snippetId, opts) {
    var ch = await getCharacter(characterId);
    var next = installSnippet(ch.customCode || "", snippetId, { id: ch.id, name: ch.name }, opts || {});
    await window.db.characters.update(characterId, { customCode: next });
    await refreshAfterWrite(characterId);
    // Repair: old mood-tracker installs forced the custom-code panel open on
    // every chat load (persisted per thread), which could cover the chat. The
    // fixed script never auto-opens, so updating/removing it un-sticks those
    // threads too (close the panel once if it's open right now).
    if (snippetId === "script-mood") { try { await unstickMoodPanel(characterId); } catch (e) {} }
    var sn = snippetById(snippetId);
    snack("🧩 Added \"" + (sn ? sn.title : snippetId) + "\" to " + (ch.name || "character") + ".");
    return next;
  }

  async function removeFromCharacter(characterId, snippetId) {
    var ch = await getCharacter(characterId);
    var next = removeSnippet(ch.customCode || "", snippetId);
    await window.db.characters.update(characterId, { customCode: next });
    await refreshAfterWrite(characterId);
    if (snippetId === "script-mood") { try { await unstickMoodPanel(characterId); } catch (e) {} }
    var sn = snippetById(snippetId);
    snack("🧩 Removed \"" + (sn ? sn.title : snippetId) + "\" from " + (ch.name || "character") + ".");
    return next;
  }

  /* Clear the persisted "custom-code panel open" flag on this character's
     threads (pure db repair — no code changes, no deletions). */
  async function unstickMoodPanel(characterId) {
    var threads = await window.db.threads.where("characterId").equals(characterId).toArray();
    for (var i = 0; i < threads.length; i++) {
      var t = threads[i];
      if (t && t.customCodeWindow && t.customCodeWindow.visible) {
        await window.db.threads.update(t.id, { customCodeWindow: { visible: false, width: (t.customCodeWindow.width ?? null) } });
      }
    }
    return true;
  }

  /* ---------------------------------------------------------------- UI */
  var win = null, bodyEl = null;
  var state = { characterId: null, search: "", showCodeFor: null, optVals: {} };

  function ensureWin() {
    if (win) return win;
    win = window.createFloatingWindow({
      header: "🧩 Custom code toolkit",
      initialWidth: Math.min(680, Math.max(320, window.innerWidth - 20)),
      initialHeight: Math.min(720, Math.max(380, window.innerHeight - 30)),
      closeButtonAction: "hide"
    });
    bodyEl = win.bodyEl;
    return win;
  }

  function rowBtnCss() {
    var v = function (n, f) {
      try { var x = getComputedStyle(document.body).getPropertyValue(n).trim(); return x || f; }
      catch (e) { return f; }
    };
    return "cursor:pointer; border:1px solid " + v("--button-border-color", "#999") + "; border-radius:4px; padding:0.2rem 0.45rem; background:" + v("--button-bg", "#e8e8e8") + "; font-size:85%; color:inherit;";
  }
  function btn(label, onClick, opts) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = rowBtnCss() + ((opts && opts.primary) ? " font-weight:bold;" : "") + ((opts && opts.danger) ? " color:#d9534f; border-color:#d9534f;" : "");
    b.addEventListener("click", onClick);
    return b;
  }
  function setStatus(msg, isErr) {
    var el = byId("ccStatus");
    if (!el) return;
    if (!msg) { el.style.display = "none"; el.textContent = ""; return; }
    el.style.display = "";
    el.textContent = msg;
    el.style.borderColor = isErr ? "#c00" : "";
  }

  async function pickDefaultCharacterId() {
    if (state.characterId != null) return state.characterId;
    try {
      if (window.activeThreadId != null) {
        var th = await window.db.threads.get(window.activeThreadId);
        if (th) { state.characterId = th.characterId; return state.characterId; }
      }
    } catch (e) {}
    try {
      var chars = await window.db.characters.toArray();
      chars = (chars || []).filter(Boolean).filter(function (c) { return c.attachedToCharacterId == null; });
      if (chars.length) { state.characterId = chars[0].id; return state.characterId; }
    } catch (e) {}
    return null;
  }

  async function open(opts) {
    opts = opts || {};
    if (opts.characterId != null) state.characterId = opts.characterId;
    ensureWin();
    win.show();
    await render();
  }

  function optKey(snippetId, key) { return snippetId + "::" + key; }
  function getOptVal(sn, opt) {
    var k = optKey(sn.id, opt.key);
    if (state.optVals[k] !== undefined) return state.optVals[k];
    return opt.def;
  }

  async function render() {
    if (!bodyEl) return;
    bodyEl.style.cssText = "overflow:auto; text-align:left; padding:0.7rem; box-sizing:border-box;";
    bodyEl.innerHTML = "";
    setStatusSilent();

    var intro = document.createElement("div");
    intro.style.cssText = "font-size:85%; opacity:0.8; line-height:1.45; margin-bottom:0.6rem;";
    intro.textContent = "Pick a character, then add premade custom-code features to them. Each feature explains what it does, and the code is built already configured for that character — install, update or remove one feature without touching their other code.";
    bodyEl.appendChild(intro);

    var status = document.createElement("div");
    status.id = "ccStatus";
    status.style.cssText = "display:none; padding:0.5rem 0.65rem; border-radius:6px; border:1px solid var(--border-color,#ddd); font-size:86%; white-space:pre-wrap; margin-bottom:0.6rem;";
    bodyEl.appendChild(status);

    bodyEl.appendChild(await characterRow());
    bodyEl.appendChild(searchRow());
    var listHost = document.createElement("div");
    listHost.id = "ccList";
    bodyEl.appendChild(listHost);
    await renderList();
  }
  function setStatusSilent() {}

  async function characterRow() {
    var wrap = document.createElement("div");
    wrap.style.cssText = "display:flex; flex-wrap:wrap; gap:0.35rem; align-items:center; margin-bottom:0.5rem;";
    var lab = document.createElement("span");
    lab.style.cssText = "font-size:86%; font-weight:bold;";
    lab.textContent = "Character:";
    wrap.appendChild(lab);
    var sel = document.createElement("select");
    sel.id = "ccCharSel";
    sel.style.cssText = "padding:0.25rem; border-radius:4px; max-width:16rem; flex:1 1 10rem;";
    wrap.appendChild(sel);
    var chars = [];
    try { chars = await window.db.characters.toArray(); } catch (e) {}
    // Attached sub-characters live only on their parent (see tempchars) — not installable standalone.
    chars = (chars || []).filter(Boolean).filter(function (c) { return c.attachedToCharacterId == null; }).sort(function (a, b) {
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
    sel.innerHTML = "";
    if (!chars.length) {
      var o = document.createElement("option");
      o.value = ""; o.textContent = "(no characters yet)";
      sel.appendChild(o);
    } else {
      await pickDefaultCharacterId();
      chars.forEach(function (c) {
        var op = document.createElement("option");
        op.value = c.id;
        op.textContent = c.name || ("Character " + c.id);
        if (Number(c.id) === Number(state.characterId)) op.selected = true;
        sel.appendChild(op);
      });
      if (state.characterId == null) state.characterId = chars[0].id;
    }
    sel.addEventListener("change", async function () {
      state.characterId = sel.value === "" ? null : Number(sel.value);
      state.showCodeFor = null;
      await renderList();
    });
    var count = document.createElement("span");
    count.id = "ccInstalledCount";
    count.style.cssText = "font-size:82%; opacity:0.7;";
    wrap.appendChild(count);
    return wrap;
  }

  function searchRow() {
    var wrap = document.createElement("div");
    wrap.style.cssText = "display:flex; gap:0.35rem; align-items:center; margin-bottom:0.5rem;";
    var search = document.createElement("input");
    search.type = "search";
    search.placeholder = "search features… (e.g. dice, avatar, roll)";
    search.value = state.search || "";
    search.style.cssText = "flex:1 1 auto; padding:0.3rem 0.45rem; border-radius:4px; border:1px solid var(--border-color,#ccc); background:transparent; color:inherit;";
    var deb = null;
    search.addEventListener("input", function () {
      state.search = search.value;
      if (deb) clearTimeout(deb);
      deb = setTimeout(renderList, 250);
    });
    wrap.appendChild(search);
    return wrap;
  }

  function matchesQuery(sn, q) {
    var hay = ((sn.title || "") + " " + (sn.description || "") + " " + (sn.blurb || "") + " " + (sn.category || "") + " " + (sn.id || "") + " " + ((sn.tags || []).join(" "))).toLowerCase();
    return hay.indexOf(q) !== -1;
  }
  function filteredSnippets(list) {
    var q = String(state.search || "").trim().toLowerCase();
    if (!q) return list.slice();
    return list.filter(function (sn) { return matchesQuery(sn, q); });
  }

  async function installedForCurrent() {
    if (state.characterId == null) return [];
    try {
      var ch = await window.db.characters.get(state.characterId);
      return findInstalledSnippetIds(ch && ch.customCode);
    } catch (e) { return []; }
  }

  async function renderList() {
    var host = byId("ccList");
    if (!host) return;
    host.innerHTML = "";
    if (state.characterId == null) {
      var d = document.createElement("div");
      d.style.cssText = "font-size:86%; opacity:0.7; font-style:italic;";
      d.textContent = "Create a character first, then come back to add features.";
      host.appendChild(d);
      return;
    }
    var installed = await installedForCurrent();
    var countEl = byId("ccInstalledCount");
    if (countEl) countEl.textContent = installed.length ? ("✓ " + installed.length + " feature" + (installed.length === 1 ? "" : "s") + " installed") : "no features installed yet";

    var charName = "";
    try {
      var ch0 = await window.db.characters.get(state.characterId);
      charName = (ch0 && ch0.name) || "";
    } catch (e) {}

    var libList = filteredSnippets(libScripts());
    var basicList = filteredSnippets(SNIPPETS);
    if (!libList.length && !basicList.length) {
      var empty = document.createElement("div");
      empty.style.cssText = "font-size:86%; opacity:0.7; font-style:italic;";
      empty.textContent = "No features match that search.";
      host.appendChild(empty);
      return;
    }
    if (libList.length) {
      host.appendChild(groupHead("⭐ Character features",
        "Full-size features built for this chat — time awareness, stats, battles, moods, web search, Python and more. Each one is set up per character (tweak the options on its card, then Add/Update), runs from inside the chat via its <tags>, and understands both the cc* names and the older acc* aliases."));
      libList.forEach(function (sn) {
        host.appendChild(snippetCard(sn, installed.indexOf(sn.id) !== -1, charName));
      });
    }
    if (basicList.length) {
      host.appendChild(groupHead("🔧 Quick basics", "Small single-purpose snippets written for this app — most have 1–2 options."));
      basicList.forEach(function (sn) {
        host.appendChild(snippetCard(sn, installed.indexOf(sn.id) !== -1, charName));
      });
    }

    var foot = document.createElement("div");
    foot.style.cssText = "font-size:80%; opacity:0.65; margin-top:0.7rem; line-height:1.5;";
    foot.textContent = "Code is added to the character's 🧑‍💻 Custom JavaScript field (character editor → show more settings). It takes effect in every chat with them — existing chats refresh automatically, no reload needed. Removing a feature leaves their other code untouched. Not included: the 🃏 card builder (it needs character-creation APIs this chat doesn't expose to custom code).";
    host.appendChild(foot);
  }

  function groupHead(title, sub) {
    var wrap = document.createElement("div");
    wrap.style.cssText = "margin:0.7rem 0 0.4rem;";
    var h = document.createElement("div");
    h.style.cssText = "font-size:82%; font-weight:bold; letter-spacing:0.05em; text-transform:uppercase; opacity:0.8;";
    h.textContent = title;
    wrap.appendChild(h);
    if (sub) {
      var s = document.createElement("div");
      s.style.cssText = "font-size:80%; opacity:0.7; line-height:1.45; margin-top:0.15rem;";
      s.textContent = sub;
      wrap.appendChild(s);
    }
    return wrap;
  }

  function snippetCard(sn, isInstalled, charName) {
    var card = document.createElement("div");
    card.style.cssText = "border:1px solid var(--border-color,#ddd); border-radius:8px; padding:0.55rem 0.6rem; margin-bottom:0.5rem; background:rgba(128,128,128,0.06);";
    if (isInstalled) card.style.borderColor = "#2f81f7";

    var head = document.createElement("div");
    head.style.cssText = "display:flex; gap:0.4rem; align-items:baseline;";
    var title = document.createElement("div");
    title.style.cssText = "font-weight:700; flex:1 1 auto; min-width:0;";
    title.textContent = sn.ico + " " + sn.title;
    head.appendChild(title);
    var badge = document.createElement("span");
    badge.style.cssText = "font-size:72%; opacity:0.75; border:1px solid var(--border-color,#ccc); border-radius:999px; padding:0.05rem 0.45rem; white-space:nowrap;";
    badge.textContent = sn.category + (isInstalled ? " · ✓ installed" : "");
    head.appendChild(badge);
    card.appendChild(head);

    var desc = document.createElement("div");
    desc.style.cssText = "font-size:85%; line-height:1.45; margin:0.3rem 0 0.45rem;";
    desc.textContent = sn.description;
    card.appendChild(desc);

    if (sn.tags && sn.tags.length) {
      var tagRow = document.createElement("div");
      tagRow.style.cssText = "font-size:76%; opacity:0.6; margin:-0.15rem 0 0.4rem;";
      tagRow.textContent = "tags: " + sn.tags.join(", ");
      card.appendChild(tagRow);
    }

    // per-snippet options (1-3 small inputs, values remembered per panel session)
    (sn.options || []).forEach(function (opt) {
      var row = document.createElement("label");
      row.style.cssText = "display:block; font-size:82%; margin-bottom:0.35rem;";
      var lab = document.createElement("div");
      lab.style.cssText = "opacity:0.8; margin-bottom:0.15rem;";
      lab.textContent = opt.label + (opt.help ? " — " + opt.help : "");
      row.appendChild(lab);
      var inp;
      if (opt.type === "textarea") {
        inp = document.createElement("textarea");
        inp.rows = 3;
        inp.style.cssText = "width:100%; box-sizing:border-box; resize:vertical; border:1px solid var(--border-color,#ccc); border-radius:4px; padding:0.35rem; font-size:86%; background:transparent; color:inherit; font-family:inherit;";
      } else {
        inp = document.createElement("input");
        inp.type = "text";
        inp.placeholder = opt.placeholder || "";
        inp.style.cssText = "width:100%; box-sizing:border-box; border:1px solid var(--border-color,#ccc); border-radius:4px; padding:0.3rem 0.4rem; font-size:86%; background:transparent; color:inherit;";
      }
      inp.value = getOptVal(sn, opt);
      inp.addEventListener("input", function () { state.optVals[optKey(sn.id, opt.key)] = inp.value; });
      row.appendChild(inp);
      card.appendChild(row);
    });

    var bar = document.createElement("div");
    bar.style.cssText = "display:flex; flex-wrap:wrap; gap:0.35rem; align-items:center; margin-top:0.15rem;";
    var bInstall = btn(isInstalled ? "🔄 Update for " + (charName || "character") : "➕ Add to " + (charName || "character"), async function () {
      bInstall.disabled = true;
      try {
        var opts = {};
        (sn.options || []).forEach(function (opt) { opts[opt.key] = getOptVal(sn, opt); });
        var ch = await window.db.characters.get(state.characterId);
        await injectIntoCharacter(state.characterId, sn.id, opts);
        state.showCodeFor = null;
        await renderList();
      } catch (e) { setStatus("Couldn't add \"" + sn.title + "\": " + ((e && e.message) || e), true); }
      bInstall.disabled = false;
    }, { primary: !isInstalled });
    bar.appendChild(bInstall);
    if (isInstalled) {
      var bRemove = btn("🗑️ Remove", async function () {
        bRemove.disabled = true;
        try {
          await removeFromCharacter(state.characterId, sn.id);
          state.showCodeFor = null;
          await renderList();
        } catch (e) { setStatus("Couldn't remove: " + ((e && e.message) || e), true); }
        bRemove.disabled = false;
      }, { danger: true });
      bar.appendChild(bRemove);
    }
    var bPreview = btn(state.showCodeFor === sn.id ? "▲ hide code" : "👁 preview code", async function () {
      state.showCodeFor = (state.showCodeFor === sn.id) ? null : sn.id;
      await renderList();
    });
    bar.appendChild(bPreview);
    card.appendChild(bar);

    if (state.showCodeFor === sn.id) {
      var pre = document.createElement("pre");
      pre.style.cssText = "margin:0.45rem 0 0; padding:0.45rem; border-radius:6px; border:1px solid var(--border-color,#ccc); background:rgba(0,0,0,0.25); font-size:75%; white-space:pre-wrap; word-break:break-word; max-height:220px; overflow:auto; text-align:left;";
      try {
        var opts2 = {};
        (sn.options || []).forEach(function (opt) { opts2[opt.key] = getOptVal(sn, opt); });
        var ch2 = { id: state.characterId, name: charName || "character" };
        pre.textContent = buildSnippetCode(sn.id, ch2, opts2);
      } catch (e) { pre.textContent = "Can't preview yet: " + ((e && e.message) || e); }
      card.appendChild(pre);
    }
    return card;
  }

  /* ---------------------------------------------------------- wiring */
  function ensureThreadOptionsButton() {
    try {
      var pop = byId("threadOptionsPopup");
      if (!pop) return;
      var b = byId("ccToolkitOptsBtn");
      if (!b) {
        b = document.createElement("button");
        b.id = "ccToolkitOptsBtn";
        b.type = "button";
        b.style.textAlign = "left";
        b.textContent = "🧩 custom code features…";
        b.title = "Add premade custom-code features to this chat's character (dice, avatars, censors…), already configured for them.";
        b.addEventListener("click", function () {
          try { if (window.hideEl) window.hideEl(pop); else pop.style.display = "none"; } catch (e) {}
          try {
            var tid = window.activeThreadId;
            if (tid != null && window.db) {
              window.db.threads.get(tid).then(function (th) {
                if (th) state.characterId = th.characterId;
                open();
              }).catch(function () { open(); });
            } else open();
          } catch (e) { open(); }
        });
      }
      if (!b.isConnected) {
        var anchor = byId("emojiModuleOptsBtn") || byId("sceneStateButton");
        if (anchor && anchor.parentElement === pop) anchor.after(b);
        else pop.appendChild(b);
      }
    } catch (e) { console.error("[ccToolkit] thread options:", e); }
  }
  window.__ccToolkitPlaceOptsButtons = ensureThreadOptionsButton;

  function registerAction() {
    var act = {
      id: "custom-code-toolkit",
      ico: "🧩",
      label: tr("action.ccToolkit", "Custom code toolkit — premade features for characters"),
      group: tr("menu.peopleCharacters", "People & characters"),
      keywords: "custom code toolkit premade snippets features dice avatar censor ooc inject character oc javascript",
      run: function () { open(); }
    };
    try {
      if (window.aht && typeof window.aht.registerAction === "function") {
        if ((window.ahActions || []).some(function (a) { return a && a.id === act.id; })) return;
        window.aht.registerAction(act);
        return;
      }
    } catch (e) {}
    if (typeof window.cuAllActions === "function" && !window.__ccToolkitActionsWrapped) {
      window.__ccToolkitActionsWrapped = true;
      var orig = window.cuAllActions;
      window.cuAllActions = function () {
        var base = [];
        try { base = orig() || []; } catch (e) {}
        if (base.some(function (a) { return a && a.id === act.id; })) return base;
        return base.concat([act]);
      };
    }
  }

  function whenReady(fn) {
    if (window.finishedPageLoad && window.db) { try { fn(); } catch (e) { console.error("[ccToolkit] init:", e); } return; }
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (window.finishedPageLoad && window.db) { clearInterval(iv); try { fn(); } catch (e) { console.error("[ccToolkit] init:", e); } }
      else if (n > 2400) clearInterval(iv);
    }, 250);
  }

  window.ccToolkit = {
    open: open,
    SNIPPETS: SNIPPETS,
    snippetById: snippetById,
    buildSnippetCode: buildSnippetCode,
    findInstalledSnippetIds: findInstalledSnippetIds,
    installSnippet: installSnippet,
    removeSnippet: removeSnippet,
    injectIntoCharacter: injectIntoCharacter,
    removeFromCharacter: removeFromCharacter,
    _test: {
      snippetById: snippetById,
      buildSnippetCode: buildSnippetCode,
      findInstalledSnippetIds: findInstalledSnippetIds,
      installSnippet: installSnippet,
      removeSnippet: removeSnippet,
      coerceOptValue: coerceOptValue,
      bakeLibConfig: bakeLibConfig,
      unstickMoodPanel: unstickMoodPanel
    }
  };

  whenReady(function () {
    registerAction();
    ensureThreadOptionsButton();
    // the app rebuilds the ⚒️ pop-up; re-ensure on a quiet poll (skipped while hidden)
    setInterval(function () {
      try { if (!document.hidden) ensureThreadOptionsButton(); } catch (e) {}
    }, 2000);
  });
})();
