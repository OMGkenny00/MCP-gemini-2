/* src/looklocks.js — 🔏 character look locks (own tool, separated from POV).
 *
 * One EFFECTIVE fixed description per roster character plus one for you, appended
 * verbatim to assembled image prompts so locked people render the same every time.
 * Look settings live ON THE CHARACTER (character.customData.lookLocksV1; your
 * own live on your saved-user profile), so every chat with them shares the
 * same outfits — not per-thread. The thread policy keeps a synced mirror of
 * the same shapes (characterLocks + characterLookSets + characterActiveLook +
 * characterBaseLooks + characterLookEnabled in customData.imagePromptPolicyV1)
 * that the render path (window.imgTools.appendCharacterLocks) reads — the
 * tool writes both. Each person row has an on/off switch: off pauses their
 * whole look (outfit lock + base look, in images and the story) without
 * deleting any text. Canonical `on` lives in the per-person blob (default
 * true); the mirror holds only explicit off entries (`characterLookEnabled`
 * {charId: false}, absent = on), so old chats behave exactly as before.
  * Per-person fields (on the character; mirrored per thread):
  *   • `characterLookSets`: { charId: [{n: name, t: text}] } (≤40 each, name ≤40,
  *     text ≤500) — the named saved outfits/looks.
  *   • `characterActiveLook`: { charId: index } — which saved set is currently
  *     loaded as the person's effective lock (absent = custom typed text).
  *   • `characterBaseLooks`: { charId: text } (≤500) — the person's
  *     UNCHANGEABLE appearance (face, hair, eyes, build; no outfit). Rendered
  *     with its own header on both image paths and pinned in the story note's
  *     BASE APPEARANCE section, always separate from the saved outfits.
  * Only the effective lock ever reaches the image prompt; picking a saved set
  * loads its text as the lock. Saves merge via `imgTools.mergePolicyForSave`
  * with `povEditable:false`, so subjects / base-lock / POV / style / visual-context
  * are never clobbered when editing locks.
 *
 * Plus a per-person 🔍 scan: reads that person's character card and lorebook
 * text line by line, asks the AI to pull out each distinct outfit/look implied
 * for a scenario (naked/nude counts as its own look), and lists the proposals
 * as editable rows the user can keep (added to the saved sets above) or drop.
 *
 * Public API: window.lookLocks.openLookLocksWindow() (+ openScanWindow, _test).
 * Loaded eagerly right after src/imagestyles.js (the render path lives there).
 */
(function () {
  if (window.__lookLocksInstalled) return;
  window.__lookLocksInstalled = true;

  // Working copies of the saved-look sets for the currently open looks window
  // (mutated by 💾/✕ and by scan additions, committed by the window's save).
  // The scan window lives outside renderLookLocksWindow's closure, so it talks
  // to the main window through these module-level slots.
  var workingSetsById = null;
  var workingThreadId = null;
  // Working copy of the per-person base looks (committed by the same save).
  var workingBaseById = null;
  // Active saved-user id backing the "you" (-1) row (canonical store).
  var workingYouUserId = null;

  /* ------------------------------------------------------------------ scan:
     pure helpers (no DOM/DB — covered by src/tests/lookscan.test.js) */

  // Caps: how many saved looks each person can keep (storage), and how many
  // proposals one scan run can yield (AI reply budget).
  var MAX_SAVED_LOOKS = 40;
  var MAX_SCAN_PROPOSALS = 20;

  // Split source text into non-empty trimmed lines (the scan walks each line).
  // Long paragraphs are further split into sentences: character cards often
  // pack a whole Visual Description into ONE newline-less paragraph (hair +
  // cap + body + blouse in a single block), and without sentence splitting
  // that entire paragraph becomes a single scan line — burying each useful
  // detail where neither the AI nor the fallback can isolate it.
  function splitSourceLines(text) {
    var chunks = String(text == null ? "" : text).split(/\r?\n/).map(function (l) {
      return String(l).replace(/\s+/g, " ").trim();
    }).filter(Boolean);
    var out = [];
    chunks.forEach(function (c) {
      if (c.length <= 120) { out.push(c); return; }
      // Split a long chunk on sentence boundaries, keeping the terminator.
      var parts = String(c).split(/([.!?]+["'”’)\]]*)\s+(?=[A-Z0-9"*“‘'({#@{{])/);
      var buf = "";
      parts.forEach(function (p, i) {
        if (i % 2 === 0) buf += p;
        else {
          buf += p;
          var s = buf.replace(/\s+/g, " ").trim();
          if (s) out.push(s);
          buf = "";
        }
      });
      var tail = buf.replace(/\s+/g, " ").trim();
      if (tail) out.push(tail);
      if (!parts.length) out.push(c);
    });
    return out.filter(Boolean);
  }

  // A line "implies an outfit" when it names something worn — or a state of
  // undress (naked/nude/bare count as their own look, never skipped).
  // Shared clothing vocabulary (one list builds both regexes so the status
  // prefilter and the phrase splitter can never disagree): garments +
  // headwear/accessories people actually put in descriptions (caps, aprons,
  // ribbons, headbands, glasses, chokers, maid outfits...).
  var CLOTHING_WORDS = ["wear","wearing","wears","wore","worn","dressed","dress","dresses","outfit","uniform","armou?r","clothes","clothing","garment","costume","robe","gown","suit","shirt","blouse","pants","trousers","jeans","jacket","coat","cloak","skirt","top","sweater","hoodie","vest","tunic","leggings","shorts","blazer","cardigan","overalls","jumpsuit","sarong","veil","shawl","polo","sari","dirndl","wetsuit","underdress","bodice","chemise","nightdress","nightgown","pajamas","pyjamas","sleepwear","bra","panties","underwear","lingerie","bikini","swimsuit","swimwear","bodysuit","catsuit","leotard","unitard","tuxedo","kimono","kilt","parka","poncho","apron","naked","nude","bare","topless","bottomless","undressed","unclothed","stark naked","stripped","boot","shoe","sandal","sneaker","slipper","loafer","heel","sock","stocking","pantyhose","tights","glove","hat","cap","beanie","beret","helmet","hood","headband","ribbon","bow","veil","cape","scarf","tie","bowtie","choker","necklace","earring","bracelet","corset","bustier","garter","suspender","fishnet","thong","pasties","maid","glasses","spectacles"];
  var OUTFIT_RE = new RegExp("\\b(" + CLOTHING_WORDS.join("|") + ")\\b", "i");
  function lineMentionsOutfit(line) {
    return OUTFIT_RE.test(String(line == null ? "" : line));
  }
  function collectOutfitLines(lines) {
    return (lines || []).filter(lineMentionsOutfit);
  }

  // Garment/nudity nouns only (no wear-verbs): used to tell whether a line —
  // or a phrase inside one — names something concrete enough to split out.
  var GARMENT_SRC = "\\b(dress|dresses|outfit|uniform|armou?r|clothes|clothing|garment|costume|robe|gown|suit|shirt|blouse|pants|trousers|jeans|jacket|coat|cloak|skirt|top|sweater|hoodie|vest|tunic|leggings|shorts|blazer|cardigan|overalls|jumpsuit|sarong|veil|shawl|polo|sari|dirndl|wetsuit|underdress|bodice|chemise|nightdress|nightgown|pajamas|pyjamas|sleepwear|bra|panties|underwear|lingerie|bikini|swimsuit|swimwear|bodysuit|catsuit|leotard|unitard|tuxedo|kimono|kilt|parka|poncho|apron|naked|nude|bare|topless|bottomless|undressed|unclothed|stripped|boot|shoe|sandal|sneaker|slipper|loafer|heel|sock|stocking|pantyhose|tights|glove|hat|cap|beanie|beret|helmet|hood|headband|ribbon|bow|cape|scarf|tie|bowtie|choker|necklace|earring|bracelet|corset|bustier|garter|suspender|fishnet|thong|pasties|maid|glasses|spectacles)\\b";
  function garmentHits(s) {
    var m = String(s == null ? "" : s).match(new RegExp(GARMENT_SRC, "gi"));
    return m ? m.length : 0;
  }

  // One source line can hold SEVERAL looks ("a red dress, blue jeans and a
  // leather jacket"; "nude at the lake, ball gown for galas"). Split such
  // lines into one phrase per garment so each becomes its own proposal.
  // Trailing fragments without a garment ("worn for galas") merge into the
  // previous phrase; LEADING scene-setting fragments ("Milka, she finds you
  // by the barn door, cheeks pink, ... fiddling with her skirt") are dropped
  // instead of being prepended to the first look. A line with fewer than 2
  // garments (or that won't split into 2+ garment phrases) stays whole.
  function splitLineIntoOutfitPhrases(line) {
    var s = String(line == null ? "" : line).replace(/\s+/g, " ").trim();
    if (!s || garmentHits(s) < 2) return s ? [s] : [];
    var parts = s.split(/;\s*|\s+[—–]\s+|\s*—\s*|\s+and\s+|\s+plus\s+|\s*&\s+|\s+or\s+|,\s*/);
    var phrases = [];
    var buf = "";
    parts.forEach(function (raw) {
      var p = String(raw).replace(/\s+/g, " ").trim();
      if (!p) return;
      if (garmentHits(p) >= 1) {
        if (buf && garmentHits(buf) >= 1) phrases.push(buf);
        // else: leading scene-setting with no garment — drop it.
        buf = p;
      } else if (buf && garmentHits(buf) >= 1) buf = buf + ", " + p;
      // else: leading fragment before any garment — ignore.
    });
    if (buf) phrases.push(buf);
    if (phrases.length >= 2) return phrases.slice(0, 4);
    return [s];
  }

  function normLookKey(t) {
    return String(t == null ? "" : t).toLowerCase().replace(/\s+/g, " ").trim();
  }
  // Dedupe proposals by normalized text (first occurrence wins), drop empties,
  // enforce the storage caps (name ≤40, text ≤500).
  function dedupeLooks(list) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (e) {
      if (!e) return;
      var n = String(e.n == null ? "" : e.n).replace(/\s+/g, " ").trim().slice(0, 40);
      var t = String(e.t == null ? "" : e.t).replace(/\s+/g, " ").trim().slice(0, 500);
      if (!n || !t) return;
      var k = normLookKey(t);
      if (seen[k]) return;
      seen[k] = true;
      out.push({ n: n, t: t });
    });
    return out;
  }

  // Fallback name for a heuristic (no-AI) proposal: naked lines become "Nude",
  // anything with a "for/at/during <scenario>" tail uses the scenario, else Look N.
  function fallbackNameForLine(line, n) {
    var s = String(line == null ? "" : line);
    if (/\b(naked|nude|bare|topless|bottomless|undressed|unclothed|stark naked|stripped)\b/i.test(s)) return "Nude";
    var m = s.match(/\b(?:for|at|during|in|on)\s+([a-z][a-z' \-]{2,29})/i);
    if (m) {
      var w = String(m[1]).replace(/\s+/g, " ").trim().replace(/[^a-zA-Z' \-]/g, "").trim().slice(0, 40);
      if (w.length >= 3) return w.charAt(0).toUpperCase() + w.slice(1);
    }
    return "Look " + n;
  }
  function heuristicLooksFromLines(candidateLines) {
    var out = [];
    (candidateLines || []).forEach(function (line, i) {
      var t = String(line == null ? "" : line).replace(/\s+/g, " ").trim().slice(0, 500);
      if (!t) return;
      out.push({ n: fallbackNameForLine(t, out.length + 1), t: t });
    });
    return dedupeLooks(out).slice(0, MAX_SCAN_PROPOSALS);
  }

  // Full consolidation pass over the scan lines: AI first (it merges repeats
  // AND splits multi-outfit lines into one entry each), heuristic phrase
  // splitting when the AI is unavailable or returns nothing usable.
  // `getAiReply` is injected (callAi in the window, a stub in tests).
  // Resolves { list, fallback } — fallback=true means the AI path failed and
  // the rows are heuristic phrase splits the user should review closely.
  // ------------------------------------------------ image scan (pure)
  // Find the last generated image "with" one person: the newest thread
  // message (by order, id tiebreak) whose own image(s) belong to them —
  // authored by them, named for them, or prompted with their name (a group
  // shot counts for everyone named). No match returns null: an unrelated
  // image is never substituted, the window says so instead.

  // All usable image sources on one message, newest reroll first.
  function collectMessageImages(msg) {
    var out = [];
    try {
      var cd = (msg && msg.customData) || {};
      var saved = cd.__savedImages;
      if (saved && typeof saved === "object") {
        Object.keys(saved).reverse().forEach(function (k) {
          var e = saved[k];
          var src = e && (e.url || e.dataUrl);
          if (src) out.push({ src: src, prompt: (e && e.prompt) || k, kind: "generated" });
        });
      }
      if (cd.attachmentImage && typeof cd.attachmentImage === "string" && cd.attachmentImage) {
        out.push({ src: cd.attachmentImage, prompt: "", kind: "attached" });
      }
    } catch (e) {}
    return out;
  }
  // Name variants for matching (full name + first word, lowercased).
  function personNameVariants(names) {
    var out = [];
    (names || []).forEach(function (n) {
      var s = String(n == null ? "" : n).replace(/\s+/g, " ").trim().toLowerCase();
      if (!s || out.indexOf(s) !== -1) return;
      out.push(s);
      var first = s.split(" ")[0];
      if (first && first.length >= 2 && out.indexOf(first) === -1) out.push(first);
    });
    return out;
  }
  function messageMatchesPerson(msg, promptText, charId, variants) {
    try {
      var cid = Number(charId);
      if (msg && Number(msg.characterId) === cid) return true;
      if (cid === -1 && msg && msg.author === "user") return true;
      var v = personNameVariants(variants);
      if (!v.length) return false;
      var nm = String((msg && (msg.name != null ? msg.name : msg.characterName)) || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (nm && v.indexOf(nm) !== -1) return true;
      var hay = String((promptText || "") + " " + ((msg && (msg.message != null ? msg.message : msg.content)) || "")).toLowerCase();
      for (var i = 0; i < v.length; i++) { if (v[i] && hay.indexOf(v[i]) !== -1) return true; }
    } catch (e) {}
    return false;
  }
  function findLastImageForPerson(messages, charId, nameVariants) {
    var list = (messages || []).slice().sort(function (a, b) {
      var ao = (a && (a.order == null ? a.id : a.order)) || 0;
      var bo = (b && (b.order == null ? b.id : b.order)) || 0;
      return ao - bo;
    });
    for (var i = list.length - 1; i >= 0; i--) {
      var m = list[i];
      var imgs = collectMessageImages(m);
      for (var j = 0; j < imgs.length; j++) {
        if (messageMatchesPerson(m, imgs[j].prompt, charId, nameVariants)) {
          return { messageId: m.id, src: imgs[j].src, prompt: imgs[j].prompt, kind: imgs[j].kind };
        }
      }
    }
    return null;
  }
  // Vision prompt for the image pass. Same contract as the text scan: ONLY a
  // JSON array of {n (<=40), t (one sentence, <=60 words)} — so proposals
  // render as the same editable rows and parse with parseAiScanResponse.
  function buildImageScanPrompt(personName) {
    return [
      "You describe outfits/looks for image-generation prompts from a single generated image.",
      "Rules: describe ONLY what is clearly visible on THIS person in the attached image — garments, footwear, headwear/accessories, colours, fit and state of undress. A naked/nude/bare appearance IS a look — name it e.g. Nude. Keep each description one sentence, under 60 words, plain physical + outfit words (keep useful standalone physical details — hair, eyes, build — inside each look so the image prompt works alone). Describe what you see; never invent unseen details. If the person is not clearly visible, still give your best read of the visible outfit in one entry. No preamble.",
      "",
      "Task for " + personName + ": look at the attached image and list the visible look(s) for " + personName + " (usually ONE entry; at most three if the image clearly shows distinct variants). Reply with ONLY a JSON array like [{\"n\":\"short name (max 40 chars, e.g. Red dress, Armor, Nude)\",\"t\":\"one-sentence look description\"}]. No other text."
    ].join("\n");
  }

  async function scanLinesToProposals(numberedTexts, numberedForAi, personName, getAiReply) {
    var proposals = [];
    try {
      var reply = await getAiReply(buildScanPrompt(personName, numberedForAi));
      proposals = parseAiScanResponse(reply);
    } catch (e) { proposals = []; }
    if (proposals.length) return { list: proposals, fallback: false };
    var cand = collectOutfitLines(numberedTexts || []);
    var phrases = [];
    ((cand.length ? cand : (numberedTexts || []).slice(0, MAX_SCAN_PROPOSALS)) || []).forEach(function (l) {
      splitLineIntoOutfitPhrases(l).forEach(function (p) { phrases.push(p); });
    });
    return { list: heuristicLooksFromLines(phrases), fallback: true };
  }

  // Prompt for the AI consolidation pass. Prefix-cache-friendly shape: static
  // task first, the (append-only) source lines in the middle, the person + the
  // strict output format last.
  function buildScanPrompt(personName, numberedLines) {
    return [
      "You extract distinct outfits/looks for image-generation prompts from character notes and lorebook entries.",
      "Rules: one entry per distinct outfit or look implied for a scenario — a single scan usually yields SEVERAL entries, one per scenario-outfit. If one line mentions several distinct outfits (casual vs formal vs swim, or a list of garments for different occasions), split it into a separate entry for EACH. Read EVERY section: headings like Personality, Visual Description, Backstory, Goals and Roleplay Behavior Examples ALL count — a garment counts wherever it is mentioned (a blouse straining in an example dialog is still her blouse; headwear like caps, ribbons, headbands and glasses count as part of a look). A naked/nude/bare/undressed appearance IS a look — include it (name it e.g. Nude, Bath nude, etc.). Merge exact repeats into one entry. Only use details supported by the lines; keep each description one sentence, under 60 words, plain physical + outfit words (keep useful standalone physical details — hair, eyes, build — inside each look so the image prompt works alone), no preamble.",
      "",
      "Source lines (" + numberedLines.length + "):",
      numberedLines.join("\n"),
      "",
      "Task for " + personName + ": list every distinct look/outfit above (including nude ones). Reply with ONLY a JSON array like [{\"n\":\"short name (max 40 chars, e.g. Red dress, Armor, Nude)\",\"t\":\"one-sentence look description\"}]. No other text."
    ].join("\n");
  }

  // Parse the AI reply back into [{n,t}]. Accepts a bare JSON array (possibly
  // wrapped in fences/prose) and falls back to "1. Name — text" / "Name: text"
  // lines so a chatty model still yields editable rows.
  function parseAiScanResponse(text) {
    var s = String(text == null ? "" : text).trim();
    if (!s) return [];
    var m = s.match(/\[[\s\S]*\]/);
    if (m) {
      try {
        var arr = JSON.parse(m[0]);
        if (Array.isArray(arr)) return dedupeLooks(arr).slice(0, MAX_SCAN_PROPOSALS);
      } catch (e) {}
    }
    var out = [];
    s.split(/\r?\n/).forEach(function (raw) {
      var line = String(raw).replace(/\s+/g, " ").trim().replace(/^[\d]+[.)\]\-:]\s*/, "").replace(/^[-*•]\s*/, "");
      if (!line) return;
      var name = "", desc = "";
      var dash = line.match(/^(.{2,40}?)\s+[—–\-:|]\s+(.+)$/);
      var colon = !dash && line.match(/^(.{2,40}?):\s+(.+)$/);
      var mm = dash || colon;
      if (mm) { name = mm[1]; desc = mm[2]; }
      else if (lineMentionsOutfit(line)) { name = ""; desc = line; }
      else return;
      name = String(name || "").replace(/\s+/g, " ").trim().slice(0, 40) || "Look " + (out.length + 1);
      desc = String(desc).replace(/\s+/g, " ").trim().slice(0, 500);
      if (desc) out.push({ n: name, t: desc });
    });
    return dedupeLooks(out).slice(0, MAX_SCAN_PROPOSALS);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch];
    });
  }
  function snack(msg) {
    try { if (window.cuSnack) { window.cuSnack(msg); return; } if (window.showTopNotification) { window.showTopNotification(msg); return; } } catch (e) {}
    console.log("[looklocks]", msg);
  }

  // Pure: apply the user's edit to one saved set. Returns
  // { sets, updated:true } or { sets (unchanged copy), error }.
  function updateLookSet(sets, index, name, text) {
    var arr = ((sets || []).map(function (s) { return { n: s.n, t: s.t }; }));
    if (!Number.isInteger(index) || index < 0 || index >= arr.length) return { sets: arr, error: "Select a saved look first." };
    var n = String(name == null ? "" : name).replace(/\s+/g, " ").trim().slice(0, 40);
    var t = String(text == null ? "" : text).replace(/\s+/g, " ").trim().slice(0, 500);
    if (!n || !t) return { sets: arr, error: "Look name and text can't be empty." };
    var dup = arr.some(function (s, i) { return i !== index && s.t === t; });
    if (dup) return { sets: arr, error: "That exact look is already saved under another name." };
    arr[index] = { n: n, t: t };
    return { sets: arr, updated: true };
  }
  // Pure: append a brand-new saved look ("save as" — a custom typed outfit or
  // an edited variant of an existing row). Name is auto-suffixed ("Name 2",
  // "Name 3"…) when taken. Returns { sets, added:true, index } or
  // { sets (unchanged copy), error }.
  function appendLookSet(sets, name, text) {
    var arr = ((sets || []).map(function (s) { return { n: s.n, t: s.t }; }));
    var n = String(name == null ? "" : name).replace(/\s+/g, " ").trim().slice(0, 40);
    var t = String(text == null ? "" : text).replace(/\s+/g, " ").trim().slice(0, 500);
    if (!n || !t) return { sets: arr, error: "Look name and text can't be empty." };
    if (arr.some(function (s) { return s.t === t; })) return { sets: arr, error: "That exact look is already saved — edit the text to save it as a new variant." };
    if (arr.length >= MAX_SAVED_LOOKS) return { sets: arr, error: "Max " + MAX_SAVED_LOOKS + " saved looks per person — delete one first." };
    var base = n, k = 2;
    while (arr.some(function (s) { return s.n === n; })) { n = (base + " " + k).slice(0, 40); k++; if (k > 99) break; }
    arr.push({ n: n, t: t });
    return { sets: arr, added: true, index: arr.length - 1 };
  }
  function whenReady(fn) {
    if (window.finishedPageLoad && window.db && window.imgTools) { try { fn(); } catch (e) { console.error("[looklocks] init:", e); } return; }
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (window.finishedPageLoad && window.db && window.imgTools) { clearInterval(iv); try { fn(); } catch (e) { console.error("[looklocks] init:", e); } }
      else if (n > 2400) clearInterval(iv);
    }, 250);
  }
  async function rosterCharacters(thread) {
    try {
      if (window.aht && window.aht.rosterCharacters) return (await window.aht.rosterCharacters(thread)) || [];
    } catch (e) {}
    try {
      if (window.imgTools && window.imgTools.getPolicy) {
        // Fallback: read roster ids the same way aht does.
        var ids = [];
        try {
          var t = thread || {};
          var set = {};
          if (Number.isInteger(t.characterId)) set[t.characterId] = true;
          (t.participantCharacterIds || []).forEach(function (id) { if (Number.isInteger(id)) set[id] = true; });
          (t.replyAsCharacterIds || []).forEach(function (id) { if (Number.isInteger(id)) set[id] = true; });
          if (t.customData && Number.isInteger(t.customData.autoReplyCharacterId)) set[t.customData.autoReplyCharacterId] = true;
          ids = Object.keys(set).map(Number);
        } catch (e) {}
        if (ids.length) {
          var chars = await window.db.characters.where("id").anyOf(ids).toArray().catch(function () { return []; });
          return chars || [];
        }
      }
    } catch (e) {}
    return [];
  }

  var lockWin = null;

  function lockCountFor(thread) {
    try {
      var locks = window.imgTools.getCharacterLocksPolicy(thread) || {};
      var enabled = null;
      try { enabled = window.imgTools.getCharacterLookEnabledPolicy(thread) || {}; } catch (e) {}
      var n = 0, off = 0;
      Object.keys(locks).forEach(function (k) {
        if (enabled && enabled[k] === false) off++;
        else n++;
      });
      return { on: n, off: off };
    } catch (e) { return { on: 0, off: 0 }; }
  }

  function refreshQuickButton() {
    try {
      var btn = document.getElementById("lookLocksBtn");
      if (!btn) return;
      var tid = window.activeThreadId;
      if (tid == null) {
        if (btn.textContent !== "🔏 Looks") btn.textContent = "🔏 Looks";
        return;
      }
      window.db.threads.get(tid).catch(function () { return null; }).then(function (thread) {
        try {
          var live = document.getElementById("lookLocksBtn");
          if (!live || !thread) return;
          var c = lockCountFor(thread);
          var txt = c.on > 0 ? "🔏 Looks: " + c.on : "🔏 Looks: off";
          if (c.off > 0) txt += " (" + c.off + " off)";
          var tip = c.on > 0
            ? c.on + " character look lock" + (c.on === 1 ? "" : "s") + " set in this chat" + (c.off > 0 ? " (" + c.off + " paused)" : "") + ". Click to edit fixed looks."
            : (c.off > 0
              ? "All look locks in this chat are paused — click to turn them back on."
              : "Set a fixed look per character so they look the same in every image. Opens the character look locks tool.");
          // Guard: this runs every 2.5s — only touch the DOM when the label
          // actually changed, or the wrapped composer row reflows (flicker) and
          // taps can land mid-move (missed first click).
          if (live.textContent !== txt) live.textContent = txt;
          if (live.title !== tip) live.title = tip;
        } catch (e) {}
      });
    } catch (e) {}
  }

  async function openLookLocksWindow() {
    var tid = window.activeThreadId;
    if (tid == null) { snack("Open a chat first."); return; }
    if (!lockWin) {
      lockWin = window.createFloatingWindow({
        header: "🔏 character look locks",
        initialWidth: Math.min(540, Math.max(300, window.innerWidth - 24)),
        initialHeight: Math.min(640, Math.max(380, window.innerHeight - 60)),
        closeButtonAction: "hide"
      });
      lockWin.bodyEl.style.padding = "0.6rem";
      lockWin.bodyEl.style.textAlign = "left";
    }
    await renderLookLocksWindow();
    lockWin.show();
  }

  // One collapsible-looking block per person: an on/off toggle, a saved-look
  // picker row plus the effective-lock (outfit) text box, a base-look row for
  // the unchangeable appearance, plus a "saved looks" review toggle that lists
  // every stored outfit as its own editable row (load / update / delete per
  // row). Off pauses the person's whole look (outfit + base) in images and
  // the story without deleting any text.
  function personBlock(cid, displayName, sub, lockText, sets, activeIdx, baseText, on) {
    var isOn = on !== false;
    var opts = '<option value="-1">✎ Custom (typed below)</option>' + sets.map(function (s, i) {
      return '<option value="' + i + '"' + (i === activeIdx ? " selected" : "") + '>' + esc(s.n) + '</option>';
    }).join("");
    return '<div class="llPerson" data-char-id="' + cid + '" data-look-on="' + (isOn ? "1" : "0") + '" style="border:1px solid var(--border-color,#ccc); border-radius:8px; padding:0.4rem 0.5rem; margin:0.35rem 0;">' +
      '<div style="display:flex; gap:0.4rem; align-items:center;">' +
      '<button class="llOnOff" data-on="' + (isOn ? "1" : "0") + '" title="' + (isOn ? esc("Look lock is ON for this person — click to pause it (text is kept).") : esc("Look lock is OFF for this person — click to turn it back on.")) + '" style="max-width:max-content; font-size:75%; font-weight:bold; padding:0.15rem 0.4rem; border-radius:6px; border:1px solid var(--border-color,#ccc); background:' + (isOn ? "#1f7a33" : "rgba(128,128,128,0.35)") + '; color:#fff; cursor:pointer;">' + (isOn ? "on" : "off") + '</button>' +
      '<span style="font-size:88%; font-weight:bold; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="' + esc(displayName) + '">' + esc(displayName) + (sub ? ' <span style="opacity:0.6; font-weight:normal; font-size:80%;">' + esc(sub) + '</span>' : '') + '</span>' +
      '<select class="llSetSel" style="flex:1; min-width:0; box-sizing:border-box; font-size:85%;">' + opts + '</select>' +
      '<button class="llSetDel" title="Delete the selected saved look" style="max-width:max-content; font-size:80%;">✕</button>' +
      '</div>' +
      '<div style="display:flex; gap:0.4rem; align-items:center; margin-top:0.3rem;">' +
      '<input type="text" class="llCharLock" value="' + esc(lockText) + '" maxlength="500" placeholder="outfit look, e.g. blue jacket, red scarf" style="flex:1; min-width:0; box-sizing:border-box; font-size:88%;">' +
      '<button class="llSetSave" title="Save the text above as a new look for this person (rename it in saved looks if you like)" style="max-width:max-content; font-size:80%;">💾</button>' +
      '<button class="llScanBtn" title="Scan this person\u2019s looks from text or their last image (outfits per scenario, naked counts too)" style="max-width:max-content; font-size:80%;">🔍</button>' +
      '</div>' +
      '<div style="display:flex; gap:0.4rem; align-items:center; margin-top:0.3rem;">' +
      '<span title="Base look — this person\u2019s unchangeable appearance (face, hair, eyes, build). No outfit here; outfits live in the saved looks. Applies to images and the story alongside the outfit." style="font-size:80%; opacity:0.7; max-width:max-content; white-space:nowrap;">base</span>' +
      '<input type="text" class="llCharBase" value="' + esc(baseText) + '" maxlength="500" placeholder="unchangeable appearance, e.g. short black hair, blue eyes, athletic build" style="flex:1; min-width:0; box-sizing:border-box; font-size:88%;">' +
      '</div>' +
      '<div style="margin-top:0.25rem;"><button class="llSetsToggle" data-open="0" title="Review and edit every saved look for this person" style="max-width:max-content; font-size:80%; background:none; border:none; cursor:pointer; opacity:0.8; padding:0;">▸ saved looks (' + sets.length + ')</button></div>' +
      '<div class="llSetsEditor"></div>' +
      '</div>';
  }

  function rebuildSelect(sel, sets, wantIdx) {
    var cur = '<option value="-1">✎ Custom (typed below)</option>' + sets.map(function (s, i) {
      return '<option value="' + i + '"' + (i === wantIdx ? " selected" : "") + '>' + esc(s.n) + '</option>';
    }).join("");
    sel.innerHTML = cur;
    sel.value = String(wantIdx);
    if (String(sel.value) !== String(wantIdx)) sel.value = "-1";
  }

  // Saved-looks review editor: lists every stored look for one person as its
  // own editable row (name + text), each with load / update / save-as /
  // delete. "Save as" keeps the row's edited text as a NEW look (a custom
  // variant) without touching the original. Edits mutate the working copies
  // — the main window's save still commits.
  function workingSetsFor(cid) {
    if (!workingSetsById) return [];
    return workingSetsById[String(cid)] || [];
  }
  function refreshSavedEditor(box, cid) {
    if (!box) return;
    var sets = workingSetsFor(cid);
    var tg = box.querySelector(".llSetsToggle");
    var ed = box.querySelector(".llSetsEditor");
    if (!ed) return;
    var open = tg && tg.dataset.open === "1";
    if (tg) tg.textContent = (open ? "▾" : "▸") + " saved looks (" + sets.length + " / " + MAX_SAVED_LOOKS + ")";
    if (!open) { ed.innerHTML = ""; return; }
    var sel = box.querySelector(".llSetSel");
    var inp = box.querySelector(".llCharLock");
    // Blank editable row for a brand-new custom look (not from a scan).
    // It lives in the working copy with empty text, so the main save's
    // non-empty filter drops it unless the user fills it in + updates.
    function addBlankLook() {
      var cur = workingSetsFor(cid);
      if (cur.length >= MAX_SAVED_LOOKS) { snack("Max " + MAX_SAVED_LOOKS + " saved looks per person — delete one first."); return; }
      var base = "Look " + (cur.length + 1), nm = base, k = 2;
      while (cur.some(function (s) { return s.n === nm; })) { nm = (base + " " + k).slice(0, 40); k++; if (k > 99) break; }
      cur.push({ n: nm, t: "" });
      workingSetsById[String(cid)] = cur;
      if (sel) rebuildSelect(sel, cur, cur.length - 1);
      refreshSavedEditor(box, cid);
      try {
        var texts = ed.querySelectorAll(".llSetRowText");
        var last = texts[texts.length - 1];
        if (last) last.focus();
      } catch (e) {}
    }
    if (!sets.length) {
      ed.innerHTML = '<div style="font-size:82%; opacity:0.7; margin:0.25rem 0;">No saved looks yet — type a look above and press 💾, write one below with ＋ new custom look, or find outfits with 🔍.</div>' +
        '<div style="margin-top:0.3rem;"><button class="llSetNew" title="Write a brand-new custom look here (not from a scan)" style="max-width:max-content; font-size:80%; background:none; border:none; cursor:pointer; opacity:0.8; padding:0;">＋ new custom look</button></div>';
      var emptyNew = ed.querySelector(".llSetNew");
      if (emptyNew) emptyNew.addEventListener("click", function () { addBlankLook(); });
      return;
    }
    ed.innerHTML = sets.map(function (s, i) {
      return '<div class="llSetRow" data-i="' + i + '" style="border-top:1px dashed var(--border-color,#ccc); padding:0.3rem 0; margin-top:0.25rem;">' +
        '<div style="display:flex; gap:0.3rem; align-items:center;">' +
        '<input type="text" class="llSetRowName" value="' + esc(s.n) + '" maxlength="40" placeholder="Look name" title="Look name" style="flex:1; min-width:0; box-sizing:border-box; font-size:85%;">' +
        '<button class="llSetRowLoad" title="Load this look into the box above" style="max-width:max-content; font-size:80%;">load</button>' +
        '<button class="llSetRowUpdate" title="Save the edited name/text back into this look" style="max-width:max-content; font-size:80%;">update</button>' +
        '<button class="llSetRowSaveAs" title="Keep the edited name/text as a NEW look (the original stays)" style="max-width:max-content; font-size:80%;">save as</button>' +
        '<button class="llSetRowDel" title="Delete this saved look" style="max-width:max-content; font-size:80%;">✕</button>' +
        '</div>' +
        '<input type="text" class="llSetRowText" value="' + esc(s.t) + '" maxlength="500" placeholder="look description" title="Look description" style="width:100%; box-sizing:border-box; font-size:85%; margin-top:0.25rem;">' +
        '</div>';
    }).join("");
    ed.innerHTML += '<div style="margin-top:0.3rem;"><button class="llSetNew" title="Write a brand-new custom look here (not from a scan)" style="max-width:max-content; font-size:80%; background:none; border:none; cursor:pointer; opacity:0.8; padding:0;">＋ new custom look</button></div>';
    var newBtn = ed.querySelector(".llSetNew");
    if (newBtn) newBtn.addEventListener("click", function () { addBlankLook(); });
    ed.querySelectorAll(".llSetRow").forEach(function (row) {
      var i = Number(row.dataset.i);
      var nameEl = row.querySelector(".llSetRowName");
      var textEl = row.querySelector(".llSetRowText");
      row.querySelector(".llSetRowLoad").addEventListener("click", function () {
        var cur = workingSetsFor(cid);
        if (!cur[i]) return;
        if (sel) { sel.value = String(i); if (String(sel.value) !== String(i)) sel.value = "-1"; }
        if (inp) inp.value = cur[i].t;
      });
      row.querySelector(".llSetRowUpdate").addEventListener("click", function () {
        var cur = workingSetsFor(cid);
        var oldT = cur[i] ? cur[i].t : null;
        var r = updateLookSet(cur, i, nameEl.value, textEl.value);
        if (r.error) { snack(r.error); return; }
        workingSetsById[String(cid)] = r.sets;
        if (sel) rebuildSelect(sel, r.sets, i);
        // If the box was showing this look, keep it in sync so it stays active.
        if (inp && oldT != null && inp.value === oldT) inp.value = r.sets[i].t;
        refreshSavedEditor(box, cid);
        snack('Updated "' + r.sets[i].n + '". Press save to keep it.');
      });
      row.querySelector(".llSetRowDel").addEventListener("click", function () {
        var cur = workingSetsFor(cid);
        if (!cur[i]) return;
        var gone = cur.splice(i, 1)[0];
        if (sel) rebuildSelect(sel, cur, -1);
        refreshSavedEditor(box, cid);
        snack('Deleted saved look "' + gone.n + '". Press save to keep it deleted.');
      });
      var saveAsBtn = row.querySelector(".llSetRowSaveAs");
      if (saveAsBtn) saveAsBtn.addEventListener("click", function () {
        var cur = workingSetsFor(cid);
        var r = appendLookSet(cur, nameEl.value, textEl.value);
        if (r.error) { snack(r.error); return; }
        workingSetsById[String(cid)] = r.sets;
        if (sel) rebuildSelect(sel, r.sets, r.index);
        refreshSavedEditor(box, cid);
        snack('Saved as new look "' + r.sets[r.index].n + '". Press save to keep it.');
      });
    });
  }

  async function renderLookLocksWindow() {
    var tid = window.activeThreadId;
    var thread = await window.db.threads.get(tid).catch(function () { return null; });
    if (!thread) { lockWin.bodyEl.innerHTML = "<p>Open a chat first.</p>"; return; }
    var chars = await rosterCharacters(thread);
    // Per-character storage: canonical looks live on each character (and
    // your profile for -1), merged with this thread's legacy maps.
    var lookData = await loadPeopleLookData(thread, chars);
    var locksNow = lookData.locks || {};
    var setsNow = lookData.sets || {};
    var activeNow = lookData.active || {};
    var baseNow = lookData.base || {};
    var onNow = lookData.on || {};
    workingYouUserId = lookData.youUserId;
    var policy = null;
    try { policy = window.imgTools.getPolicy(thread); } catch (e) {}
    var youName = "";
    try { youName = String(await window.getThreadUserCharacterName?.(thread) ?? thread.userCharacter?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40); } catch (e) {}

    // Working copies (mutated by 💾/✕, committed on save).
    var setsById = {};
    Object.keys(setsNow).forEach(function (k) {
      setsById[k] = setsNow[k].map(function (s) { return { n: s.n, t: s.t }; });
    });
    // Publish the working copies for the scan window (same objects, so scan
    // additions land in the pending save, not straight into the database).
    workingSetsById = setsById;
    workingThreadId = tid;
    // Working copy of the per-person base looks (committed by the same save).
    workingBaseById = {};
    Object.keys(baseNow).forEach(function (k) { workingBaseById[k] = baseNow[k]; });

    var people = [{ id: -1, name: "You" + (youName ? " (" + youName + ")" : ""), sub: youName || "" }];
    chars.forEach(function (c) {
      people.push({ id: c.id, name: c.name, sub: c.id === thread.characterId ? "main" : "" });
    });
    // Working copy of the per-person on/off switches (committed by the same
    // save). Missing = on.
    var onById = {};
    people.forEach(function (p) {
      var k = String(p.id);
      onById[k] = (onNow[k] !== false && onNow[p.id] !== false);
    });

    var blocks = people.map(function (p) {
      var key = String(p.id);
      var sets = setsById[key] || [];
      var act = (activeNow[key] !== undefined && sets[activeNow[key]]) ? activeNow[key] : -1;
      return personBlock(p.id, p.name, p.sub, locksNow[key] || "", sets, act, workingBaseById[key] || "", onById[key] !== false);
    }).join("");
    if (!chars.length) blocks += '<div style="font-size:82%; opacity:0.7;">No characters in this chat yet — your own row above still works.</div>';

    var skipped = [];
    try {
      if (policy) {
        if (policy.excludeUser) skipped.push("you (kept out of the image context)");
        (policy.excludedCharacterIds || []).forEach(function (id) {
          var c = (chars || []).filter(function (x) { return x.id === id; })[0];
          skipped.push(c ? c.name : ("#" + id));
        });
        if (policy.composition === "firstPerson") {
          if (Number.isInteger(policy.povCharacterId) && policy.povCharacterId !== -1 && policy.povCharacterName) skipped.push(policy.povCharacterName + " (POV camera)");
          else if (policy.povCharacterId === -1) skipped.push("you (POV camera)");
        }
      }
    } catch (e) {}

    lockWin.bodyEl.innerHTML =
      '<div style="font-size:82%; opacity:0.75; margin-bottom:0.3rem;">Type a fixed outfit for anyone — this exact text is added to their images so they look the same every time, and the story itself describes them in it too. A lock applies to images that name them, to images on their own messages, and — when theirs is the only lock in the chat — to every image.' +
      ' The base row holds their unchangeable appearance (face, hair, eyes, build — no outfit), applied alongside the outfit in images and the story.' +
      ' Save extra outfits/looks per person with 💾 (up to 40 each) — saved on the character, so every chat with them shares the same looks — and switch between them with the picker — the outfit box always shows what is currently active.' +
      ' The on/off switch per person pauses their whole look (outfit + base) in images and the story without deleting any text.' +
      ' 🔍 scans their character card + lorebook line by line for scenario outfits (naked counts) and proposes editable looks to keep (the scan window also offers a 🖼️ pass over their last generated image).' +
      (skipped.length ? ' Skipped right now: ' + esc(skipped.join(", ")) + '.' : '') + '</div>' +
      '<div id="llCharLocks">' + blocks + '</div>' +
      '<div style="display:flex; gap:0.4rem; margin-top:0.7rem;"><button id="llSave" style="max-width:max-content;">save</button></div>';

    // Wire each person block.
    lockWin.bodyEl.querySelectorAll(".llPerson").forEach(function (box) {
      var cid = String(box.dataset.charId);
      var sel = box.querySelector(".llSetSel");
      var inp = box.querySelector(".llCharLock");
      var del = box.querySelector(".llSetDel");
      var save = box.querySelector(".llSetSave");
      var scanBtn = box.querySelector(".llScanBtn");
      if (scanBtn) scanBtn.addEventListener("click", function () {
        var label = box.querySelector("span") ? box.querySelector("span").textContent : ("#" + cid);
        openScanWindow(Number(cid), label);
      });
      var tg = box.querySelector(".llSetsToggle");
      if (tg) tg.addEventListener("click", function () {
        tg.dataset.open = tg.dataset.open === "1" ? "0" : "1";
        refreshSavedEditor(box, cid);
      });
      var onBtn = box.querySelector(".llOnOff");
      if (onBtn) {
        var paintOnOff = function () {
          var isOn = onById[cid] !== false;
          onBtn.textContent = isOn ? "on" : "off";
          onBtn.dataset.on = isOn ? "1" : "0";
          onBtn.style.background = isOn ? "#1f7a33" : "rgba(128,128,128,0.35)";
          onBtn.title = isOn
            ? "Look lock is ON for this person — click to pause it (text is kept)."
            : "Look lock is OFF for this person — click to turn it back on.";
          box.dataset.lookOn = isOn ? "1" : "0";
        };
        paintOnOff();
        onBtn.addEventListener("click", function () {
          onById[cid] = !(onById[cid] !== false);
          paintOnOff();
        });
      }
      refreshSavedEditor(box, cid);
      sel.addEventListener("change", function () {
        var sets = setsById[cid] || [];
        var i = Number(sel.value);
        if (Number.isInteger(i) && i >= 0 && sets[i]) inp.value = sets[i].t;
      });
      del.addEventListener("click", function () {
        var sets = setsById[cid] || [];
        var i = Number(sel.value);
        if (!Number.isInteger(i) || i < 0 || !sets[i]) { snack("Select a saved look first, then ✕ deletes it."); return; }
        var gone = sets.splice(i, 1)[0];
        rebuildSelect(sel, sets, -1);
        refreshSavedEditor(box, cid);
        snack('Deleted saved look "' + gone.n + '". Press save to keep it deleted.');
      });
      save.addEventListener("click", function () {
        var sets = setsById[cid] || [];
        var text = String(inp.value == null ? "" : inp.value).replace(/\s+/g, " ").trim().slice(0, 500);
        if (!text) { snack("Type a look in the box first, then 💾 saves it."); return; }
        var dup = sets.filter(function (s) { return s.t === text; })[0];
        if (dup) {
          sel.value = String(sets.indexOf(dup));
          snack('That exact look is already saved as "' + dup.n + '".');
          return;
        }
        // No popup: the name is guessed (Nude / scenario / "Look N") and the
        // user renames it in the saved looks below if they like.
        var r = appendLookSet(sets, fallbackNameForLine(text, sets.length + 1), text);
        if (r.error) { snack(r.error); return; }
        setsById[cid] = r.sets;
        rebuildSelect(sel, r.sets, r.index);
        var tg2 = box.querySelector(".llSetsToggle");
        if (tg2 && tg2.dataset.open !== "1") { tg2.dataset.open = "1"; }
        refreshSavedEditor(box, cid);
        snack('Saved "' + r.sets[r.index].n + '" — rename it in saved looks if you like. Press save to keep it.');
      });
    });

    lockWin.bodyEl.querySelector("#llSave").addEventListener("click", async function () {
      var t = await window.db.threads.get(tid);
      if (!t) { snack("Open a chat first."); return; }
      var charLocks = {};
      var lookSets = {};
      var activeLook = {};
      var charBase = {};
      var lookOn = {};
      lockWin.bodyEl.querySelectorAll(".llPerson").forEach(function (box) {
        var cidRaw = box.dataset.charId;
        var cid = Number(cidRaw);
        if (!Number.isInteger(cid)) return;
        var key = String(cid);
        var text = String(box.querySelector(".llCharLock").value == null ? "" : box.querySelector(".llCharLock").value).replace(/\s+/g, " ").trim().slice(0, 500);
        if (text) charLocks[cid] = text;
        var baseText = String(box.querySelector(".llCharBase").value == null ? "" : box.querySelector(".llCharBase").value).replace(/\s+/g, " ").trim().slice(0, 500);
        if (baseText) charBase[cid] = baseText;
        var sets = (setsById[key] || []).filter(function (s) {
          return s && s.n && s.t;
        }).slice(0, MAX_SAVED_LOOKS);
        if (sets.length) lookSets[cid] = sets.map(function (s) { return { n: s.n, t: s.t }; });
        var selIdx = Number(box.querySelector(".llSetSel").value);
        // Active = the selected set only when the box still matches its text;
        // edited-after-pick means custom (the preset itself is kept as-is).
        if (Number.isInteger(selIdx) && selIdx >= 0 && sets[selIdx] && text === sets[selIdx].t) activeLook[cid] = selIdx;
        // Off pauses the person's whole look (outfit + base); text is kept.
        lookOn[cid] = onById[key] !== false;
      });
      // Per-character storage: canonical looks live on each character (and
      // your profile for -1) so every chat with them shares the same
      // outfits; then mirror into this thread's policy for the render paths.
      // Overlay: only roster ids are touched — other threads' people and any
      // non-roster entries in this mirror are preserved.
      var maps = { locks: charLocks, sets: lookSets, active: activeLook, base: charBase, on: lookOn };
      var saveRevs = {};
      try {
        var saveChars = await rosterCharacters(t);
        saveRevs = await savePeopleLookData(saveChars, workingYouUserId, maps) || {};
      } catch (e) { console.error("[looklocks] character save:", e); }
      var fullMaps = currentThreadLookMaps(t);
      var rosterIds = [-1];
      try {
        (saveChars || []).forEach(function (c) { if (c && Number.isInteger(c.id)) rosterIds.push(c.id); });
      } catch (e) {}
      rosterIds.forEach(function (id) {
        var key = String(id);
        var g = function (m) { return (m && (m[key] !== undefined ? m[key] : m[id])); };
        var s = g(maps.sets) || [];
        var a = g(maps.active);
        applyPersonToMaps(fullMaps, id, {
          lock: g(maps.locks) || "",
          sets: Array.isArray(s) ? s : [],
          active: Number.isInteger(a) ? a : -1,
          base: g(maps.base) || "",
          on: g(maps.on) !== false
        });
      });
      var outRevs = readMirrorRevs(t);
      rosterIds.forEach(function (id) {
        if (saveRevs && saveRevs[id]) outRevs[String(id)] = saveRevs[id];
      });
      var ok = await writeThreadLookMirror(t, fullMaps, outRevs);
      if (!ok) snack("Couldn't save to this chat — try again.");
      var n = Object.keys(charLocks).length;
      var nSets = Object.keys(lookSets).reduce(function (a, k) { return a + lookSets[k].length; }, 0);
      var nBase = Object.keys(charBase).length;
      snack(n > 0 || nSets > 0 || nBase > 0 ? ("Saved (" + n + " outfit" + (n === 1 ? "" : "s") + ", " + nBase + " base, " + nSets + " stored look" + (nSets === 1 ? "" : "s") + ").") : "Look locks cleared.");
    lockWin.hide();
      refreshQuickButton();
    });
  }

  /* ------------------------------------------------------------------ scan
   * Reads one person's character card + lorebook text line by line, asks the
   * AI to consolidate each distinct scenario outfit/look (naked counts), and
   * lists the proposals as editable, checkable rows. Keeping a row appends it
   * to the working saved-look sets — the main window's save still commits. */

  var scanWin = null;

  function mainWindowVisible() {
    try {
      if (!lockWin || !lockWin.bodyEl || !document.contains(lockWin.bodyEl)) return false;
      var n = lockWin.bodyEl;
      while (n) {
        try {
          if (n.hidden) return false;
          if (window.getComputedStyle) {
            var cs = window.getComputedStyle(n);
            if (cs && cs.display === "none") return false;
          }
        } catch (e) {}
        n = n.parentElement;
      }
      return true;
    } catch (e) { return false; }
  }

  function aiPlugin() {
    try { return (window.root && window.root.aiTextPlugin) || window.aiTextPlugin || null; } catch (e) { return null; }
  }
  function fetchPlugin() {
    try { return (window.root && window.root.superFetch) || window.superFetch || null; } catch (e) { return null; }
  }
  async function callAi(instruction, maxTokens) {
    try {
      if (window.aht && window.aht.ai) return await window.aht.ai(instruction, { maxTokens: maxTokens || 700 });
    } catch (e) {}
    var p = aiPlugin();
    if (!p) throw new Error("AI text plugin isn't available");
    var res = await p({ instruction: instruction, maxTokens: maxTokens || 700 });
    var t = (res && (res.text || res.message || res.generatedText)) || (typeof res === "string" ? res : "");
    return String(t || "").trim();
  }
  // Fetch an image src (https URL or data: URL) as a vision-ready Blob.
  // GIFs and other rejected types are re-encoded through a canvas to PNG;
  // oversize blobs are downscaled (max 1024px) so the 20MB plugin cap trips.
  function loadImageElement(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      try { img.crossOrigin = "anonymous"; } catch (e) {}
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("could not load image")); };
      img.src = src;
    });
  }
  async function toVisionBlob(raw) {
    var okType = function (t) { return /^image\/(png|jpeg|webp)$/.test(String(t || "").toLowerCase()); };
    if (raw && okType(raw.type) && raw.size <= 20 * 1024 * 1024) return raw;
    var url = null;
    try {
      var bmp = null;
      try { bmp = await createImageBitmap(raw); } catch (e) { bmp = null; }
      if (bmp) {
        var scale = Math.min(1, 1024 / Math.max(1, Math.max(bmp.width, bmp.height)));
        var cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(bmp.width * scale));
        cv.height = Math.max(1, Math.round(bmp.height * scale));
        cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
        try { if (bmp.close) bmp.close(); } catch (e) {}
        var blob = await new Promise(function (res) { cv.toBlob(res, "image/png"); });
        if (blob) return blob;
      }
      url = URL.createObjectURL(raw);
      var img = await loadImageElement(url);
      var scale2 = Math.min(1, 1024 / Math.max(1, Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height)));
      var cv2 = document.createElement("canvas");
      cv2.width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale2));
      cv2.height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale2));
      cv2.getContext("2d").drawImage(img, 0, 0, cv2.width, cv2.height);
      var out = await new Promise(function (res) { cv2.toBlob(res, "image/png"); });
      if (!out) throw new Error("could not re-encode image");
      return out;
    } finally {
      try { if (url) URL.revokeObjectURL(url); } catch (e) {}
    }
  }
  async function fetchImageBlob(src) {
    var lastErr = null;
    try {
      var r = await fetch(src);
      if (r && r.ok) {
        var b = await r.blob();
        if (b && b.size) return await toVisionBlob(b);
      } else lastErr = new Error("fetch failed (" + (r && r.status) + ")");
    } catch (e) { lastErr = e; }
    try {
      var fp = fetchPlugin();
      if (fp) {
        var r2 = await fp(src);
        var b2 = null;
        if (r2 && typeof r2.blob === "function") b2 = await r2.blob().catch(function () { return null; });
        else if (r2 instanceof Blob) b2 = r2;
        if (b2 && b2.size) return await toVisionBlob(b2);
      }
    } catch (e) { lastErr = e; }
    throw lastErr || new Error("could not load image");
  }
  // One vision call: text prompt + image Blob as a two-part array instruction
  // (ai-text-plugin vision shape). aht.ai is text-only, so the plugin is
  // called directly here.
  async function callVisionAi(text, blob) {
    var p = aiPlugin();
    if (!p) throw new Error("AI text plugin isn't available");
    var res = await p({ instruction: [text + "\n", blob], maxTokens: 800 });
    var t2 = (res && (res.text || res.message || res.generatedText)) || (typeof res === "string" ? res : "");
    return String(t2 || "").trim();
  }

  function loreUrlsFor(thread, charRecord, charId) {
    var urls = [];
    var push = function (v) {
      var list = Array.isArray(v) ? v : (typeof v === "string" ? v.split(/[\n,]+/) : []);
      list.forEach(function (u) {
        var s = String(u == null ? "" : u).trim();
        if (/^https?:\/\//i.test(s) && urls.indexOf(s) === -1) urls.push(s);
      });
    };
    try { if (charRecord && charRecord.loreBookUrls) push(charRecord.loreBookUrls); } catch (e) {}
    try { if (thread && thread.loreBookUrls) push(thread.loreBookUrls); } catch (e) {}
    try { if (thread && thread.userCharacter && thread.userCharacter.loreBookUrls) push(thread.userCharacter.loreBookUrls); } catch (e) {}
    try {
      if (Number(charId) === -1 && window.getUserCharacterObj) { /* global user urls resolve at scan time */ }
    } catch (e) {}
    return urls.slice(0, 5);
  }

  // Gather raw source text for one person. Returns {cardText, loreRows, urls}.
  // Reads EVERY text-bearing character field — not just the main description:
  // outfits/looks hide in taglines, reminder messages, example dialogs,
  // initial messages, image-prompt affixes/triggers and private knowledge too.
  function charTextFields(rec) {
    var parts = [];
    if (!rec) return "";
    ["tagline", "roleInstruction", "description", "reminderMessage",
     "exampleDialogs", "exampleDialogue", "example_dialogue",
     "privateKnowledge", "char_persona",
     "imagePromptPrefix", "imagePromptSuffix", "imagePromptTriggers"].forEach(function (k) {
      try { if (rec[k]) parts.push(String(rec[k])); } catch (e) {}
    });
    try {
      var im = rec.initialMessages;
      if (typeof im === "string" && im.trim()) {
        try {
          var parsed = JSON.parse(im);
          if (Array.isArray(parsed)) im = parsed;
          else parts.push(im);
        } catch (e) { parts.push(im); }
      }
      if (Array.isArray(im)) {
        im.forEach(function (m) {
          if (!m) return;
          if (typeof m === "string") { if (m.trim()) parts.push(m); return; }
          var c = m.content != null ? m.content : (m.text != null ? m.text : (m.message != null ? m.message : ""));
          if (c && String(c).trim()) parts.push(String(c));
        });
      }
    } catch (e) {}
    return parts.filter(Boolean).join("\n");
  }
  /* --------------------------------------- per-character look storage
   * Look settings (effective lock, saved looks, active pointer, base look)
   * live ON THE CHARACTER, not the thread: character.customData.lookLocksV1
   * for roster characters, and the active saved-user profile's lookLocksV1
   * (db.misc "savedUsers") for you (-1). Every chat with that character
   * shares the same outfits. The thread policy keeps a synced MIRROR (same
   * shapes) so the synchronous image/story render paths keep working
   * byte-identical with zero changes.
   *
   * Merge rule (never lose data): per person, the character store wins when
   * it has a value; otherwise the thread's legacy value is adopted. Saved
   * sets union by text (character's first), capped at MAX_SAVED_LOOKS. The
   * first sync adopts legacy thread-only data up into the character. */
  var CHAR_LOOK_KEY = "lookLocksV1";
  // Per-thread mirror revision key (thread.customData top level, NOT inside
  // the policy — mergePolicyForSave never sees it). Lets the background sync
  // tell authoritative canonical clears apart from never-yet-synced legacy
  // thread data, so deletes propagate instead of resurrecting.
  var MIRROR_REV_KEY = "lookLocksMirrorRevV1";
  function emptyCharLook() { return { lock: "", sets: [], active: -1, base: "", on: true, rev: 0 }; }
  function cleanLookText(t) { return String(t == null ? "" : t).replace(/\s+/g, " ").trim().slice(0, 500); }
  // Sanitize one person's canonical blob. Local implementation (same caps as
  // the thread policy: sets ≤MAX_SAVED_LOOKS, name ≤40, text/lock/base ≤500)
  // so it stays dependency-free and unit-testable; the thread mirror is
  // still sanitized by imgTools on save. `rev` passes through (authoritative
  // generation counter for the background sync; 0 = never saved).
  function sanitizeCharLookBlob(blob) {
    var out = emptyCharLook();
    try {
      var b = (blob && typeof blob === "object" && !Array.isArray(blob)) ? blob : {};
      if (typeof b.lock === "string") out.lock = cleanLookText(b.lock);
      if (typeof b.base === "string") out.base = cleanLookText(b.base);
      if (b.on === false) out.on = false;
      if (Array.isArray(b.sets)) {
        var seen = {};
        for (var i = 0; i < b.sets.length && out.sets.length < MAX_SAVED_LOOKS; i++) {
          var e = b.sets[i];
          if (!e || typeof e !== "object") continue;
          var n = String(e.n == null ? "" : e.n).replace(/\s+/g, " ").trim().slice(0, 40);
          var t = cleanLookText(e.t);
          if (!n || !t) continue;
          var k = t.toLowerCase();
          if (seen[k]) continue;
          seen[k] = true;
          out.sets.push({ n: n, t: t });
        }
      }
      if (Number.isInteger(b.active) && b.active >= 0 && b.active < out.sets.length) out.active = b.active;
      if (Number.isInteger(b.rev) && b.rev > 0) out.rev = b.rev;
    } catch (e) {}
    return out;
  }
  // Content equality for canonical blobs (ignores rev).
  function charLookContentEqual(a, b) {
    try {
      var pa = sanitizeCharLookBlob(a), pb = sanitizeCharLookBlob(b);
      return pa.lock === pb.lock && pa.base === pb.base && pa.active === pb.active && pa.on === pb.on &&
        JSON.stringify(pa.sets) === JSON.stringify(pb.sets);
    } catch (e) { return false; }
  }
  // Read one character record's canonical look blob. customData may be an
  // object or a JSON string (both occur in the wild) — never throw.
  function charLookFromRecord(rec) {
    try {
      var cd = rec && rec.customData;
      if (typeof cd === "string") { try { cd = JSON.parse(cd); } catch (e) { return emptyCharLook(); } }
      if (cd && typeof cd === "object" && !Array.isArray(cd)) return sanitizeCharLookBlob(cd[CHAR_LOOK_KEY]);
    } catch (e) {}
    return emptyCharLook();
  }
  // Write one character record's canonical blob. Always revs the generation
  // when content changes (rev 0 + empty content = never written, so no key
  // is created); clearing writes a tombstone (empty + rev) so the sync can
  // tell "explicitly cleared" apart from "never set". Returns {ok, rev}.
  async function writeCharLookRecord(charId, data) {
    try {
      if (!window.db || !window.db.characters) return { ok: false, rev: 0 };
      var rec = await window.db.characters.get(Number(charId)).catch(function () { return null; });
      if (!rec) return { ok: false, rev: 0 };
      var existing = charLookFromRecord(rec);
      if (charLookContentEqual(existing, data)) return { ok: true, rev: existing.rev };
      var clean = sanitizeCharLookBlob(data);
      var newRev = existing.rev + 1;
      var cd = rec.customData;
      var wasString = typeof cd === "string";
      if (wasString) { try { cd = JSON.parse(cd); } catch (e) { cd = {}; } }
      if (!cd || typeof cd !== "object" || Array.isArray(cd)) cd = {};
      try { cd = JSON.parse(JSON.stringify(cd)); } catch (e) {}
      if (!cd || typeof cd !== "object" || Array.isArray(cd)) cd = {};
      if (newRev > 0 && (clean.lock || clean.sets.length || clean.base || clean.on === false || existing.rev > 0)) {
        cd[CHAR_LOOK_KEY] = { lock: clean.lock, sets: clean.sets, active: clean.active, base: clean.base, on: clean.on, rev: newRev };
      } else delete cd[CHAR_LOOK_KEY];
      var patch = wasString ? JSON.stringify(cd) : cd;
      await window.db.characters.update(Number(charId), { customData: patch });
      return { ok: true, rev: newRev };
    } catch (e) { console.error("[looklocks] character look save:", e); return { ok: false, rev: 0 }; }
  }
  // "You" (-1): the canonical store is the ACTIVE saved-user profile's
  // lookLocksV1 (db.misc "savedUsers"), so your looks follow your profile.
  async function readYouLook() {
    try {
      if (!window.db || !window.db.misc) return { userId: null, data: emptyCharLook() };
      var misc = await window.db.misc.get("savedUsers").catch(function () { return null; });
      var users = misc && misc.value;
      if (!Array.isArray(users) || !users.length) return { userId: null, data: emptyCharLook() };
      var aid = null;
      try { var m = await window.db.misc.get("activeUserId").catch(function () { return null; }); aid = m && m.value; } catch (e) {}
      var u = null;
      for (var i = 0; i < users.length; i++) { if (users[i] && users[i].id === aid) { u = users[i]; break; } }
      if (!u) u = users[0];
      return { userId: (u && u.id != null) ? u.id : null, data: sanitizeCharLookBlob(u && u[CHAR_LOOK_KEY]) };
    } catch (e) { return { userId: null, data: emptyCharLook() }; }
  }
  // Same rev contract as writeCharLookRecord. Returns {ok, rev}.
  async function writeYouLook(userId, data) {
    try {
      if (userId == null || !window.db || !window.db.misc) return { ok: false, rev: 0 };
      var misc = await window.db.misc.get("savedUsers").catch(function () { return null; });
      var users = misc && misc.value;
      if (!Array.isArray(users) || !users.length) return { ok: false, rev: 0 };
      var idx = -1;
      for (var i = 0; i < users.length; i++) { if (users[i] && users[i].id === userId) { idx = i; break; } }
      if (idx < 0) return { ok: false, rev: 0 };
      var existing = sanitizeCharLookBlob(users[idx] && users[idx][CHAR_LOOK_KEY]);
      if (charLookContentEqual(existing, data)) return { ok: true, rev: existing.rev };
      var clean = sanitizeCharLookBlob(data);
      var newRev = existing.rev + 1;
      var nu = {};
      try { nu = JSON.parse(JSON.stringify(users[idx])) || {}; } catch (e) { var s = users[idx]; for (var k in s) { try { nu[k] = s[k]; } catch (e2) {} } }
      if (newRev > 0 && (clean.lock || clean.sets.length || clean.base || clean.on === false || existing.rev > 0)) {
        nu[CHAR_LOOK_KEY] = { lock: clean.lock, sets: clean.sets, active: clean.active, base: clean.base, on: clean.on, rev: newRev };
      } else delete nu[CHAR_LOOK_KEY];
      users[idx] = nu;
      await window.db.misc.put({ key: "savedUsers", value: users });
      return { ok: true, rev: newRev };
    } catch (e) { console.error("[looklocks] user look save:", e); return { ok: false, rev: 0 }; }
  }
  // Merge one person's canonical + legacy thread values. Character wins when
  // set, else the thread value is adopted; sets union by text (character's
  // first). `on` follows the same rule: an explicitly saved canonical switch
  // wins, otherwise the thread mirror's switch (default on) applies. `adopted`
  // is true when the thread held data the character lacked (content or an
  // explicit off) — the sync persists it upward so no legacy setup is lost.
  function mergePersonLook(charLook, threadLook) {
    var c = sanitizeCharLookBlob(charLook);
    var t = sanitizeCharLookBlob(threadLook);
    var lock = c.lock || t.lock || "";
    var base = c.base || t.base || "";
    var canonSaved = Number.isInteger(c.rev) && c.rev > 0;
    var on = canonSaved ? (c.on !== false) : (t.on !== false);
    var seen = {}, sets = [];
    c.sets.concat(t.sets).forEach(function (s) {
      var k = String(s.t).toLowerCase();
      if (seen[k] || sets.length >= MAX_SAVED_LOOKS) return;
      seen[k] = true;
      sets.push(s);
    });
    var indexOfText = function (txt) {
      for (var i = 0; i < sets.length; i++) if (sets[i].t === txt) return i;
      return -1;
    };
    var active = -1;
    // Character's sets form the merged prefix in order, so a valid character
    // index stays valid; otherwise resolve the thread's pointer by text.
    if (Number.isInteger(c.active) && c.active >= 0 && c.active < c.sets.length) active = indexOfText(c.sets[c.active].t);
    else if (Number.isInteger(t.active) && t.active >= 0 && t.active < t.sets.length) active = indexOfText(t.sets[t.active].t);
    var adopted = !!((t.lock || t.sets.length || t.base || t.on === false) && !(c.lock || c.sets.length || c.base));
    return { merged: { lock: lock, sets: sets, active: active, base: base, on: on }, adopted: adopted };
  }
  // Load every roster person's look data: canonical (character) merged with
  // the thread's legacy maps. Returns thread-policy-shaped maps (string-id
  // keys via the same numeric-id convention the tool already uses) plus the
  // "you" profile id and whether any legacy data awaits adoption.
  async function loadPeopleLookData(thread, chars) {
    var locks = {}, sets = {}, active = {}, base = {}, on = {}, revs = {}, canon = {}, adopted = false, youUserId = null;
    var threadLocks = {}, threadSets = {}, threadActive = {}, threadBase = {}, threadOn = {};
    try { threadLocks = window.imgTools.sanitizeCharacterLocks((window.imgTools.getStoredPolicyRaw(thread) || {}).characterLocks) || {}; } catch (e) {}
    try { threadSets = window.imgTools.getCharacterLookSetsPolicy(thread) || {}; } catch (e) {}
    try { threadActive = window.imgTools.getCharacterActiveLookPolicy(thread) || {}; } catch (e) {}
    try { threadBase = window.imgTools.getCharacterBaseLooksPolicy(thread) || {}; } catch (e) {}
    try { threadOn = window.imgTools.getCharacterLookEnabledPolicy(thread) || {}; } catch (e) {}
    var you = await readYouLook();
    youUserId = you.userId;
    var ids = [-1];
    (chars || []).forEach(function (c) { if (c && Number.isInteger(c.id)) ids.push(c.id); });
    var recMap = {};
    try {
      var q = ids.filter(function (id) { return id !== -1; });
      if (q.length && window.db && window.db.characters) {
        var recs = await window.db.characters.where("id").anyOf(q).toArray().catch(function () { return []; });
        (recs || []).forEach(function (r) { recMap[r.id] = r; });
      }
    } catch (e) {}
    ids.forEach(function (id) {
      var key = String(id);
      var tLook = {
        lock: threadLocks[key] || threadLocks[id] || "",
        sets: threadSets[key] || threadSets[id] || [],
        active: (threadActive[key] !== undefined ? threadActive[key] : threadActive[id]),
        base: threadBase[key] || threadBase[id] || "",
        on: (threadOn[key] === false || threadOn[id] === false) ? false : true
      };
      if (tLook.active === undefined) tLook.active = -1;
      var cLook = (id === -1) ? you.data : charLookFromRecord(recMap[id]);
      canon[id] = cLook;
      revs[id] = cLook.rev || 0;
      var m = mergePersonLook(cLook, tLook);
      if (m.merged.lock) locks[id] = m.merged.lock;
      if (m.merged.sets.length) sets[id] = m.merged.sets;
      if (m.merged.active >= 0) active[id] = m.merged.active;
      if (m.merged.base) base[id] = m.merged.base;
      on[id] = m.merged.on !== false;
      if (m.adopted) adopted = true;
    });
    return { locks: locks, sets: sets, active: active, base: base, on: on, revs: revs, canon: canon, youUserId: youUserId, adopted: adopted };
  }
  // Persist maps to every person's canonical store (characters + your
  // profile), revving only changed people. Returns {id: newRev}.
  // The thread mirror is written separately (writeThreadLookMirror).
  async function savePeopleLookData(chars, youUserId, maps, onlyIds) {
    var ids = [-1];
    (chars || []).forEach(function (c) { if (c && Number.isInteger(c.id)) ids.push(c.id); });
    if (Array.isArray(onlyIds)) ids = ids.filter(function (id) { return onlyIds.indexOf(id) !== -1; });
    var revs = {};
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i], key = String(id);
      var g = function (m) { return (m && (m[key] !== undefined ? m[key] : m[id])); };
      var s = g(maps.sets) || [];
      var a = g(maps.active);
      var o = g(maps.on);
      var data = {
        lock: g(maps.locks) || "",
        sets: Array.isArray(s) ? s : [],
        active: Number.isInteger(a) ? a : -1,
        base: g(maps.base) || "",
        on: o !== false
      };
      try {
        var r = (id === -1) ? await writeYouLook(youUserId, data) : await writeCharLookRecord(id, data);
        revs[id] = (r && r.rev) || 0;
      } catch (e) { revs[id] = 0; }
    }
    return revs;
  }
  // Read one thread's current look maps (the mirror) + its mirror revs.
  function currentThreadLookMaps(thread) {
    var out = { locks: {}, sets: {}, active: {}, base: {}, enabled: {} };
    // Raw stored locks (NOT getCharacterLocksPolicy, which hides locks of
    // switched-off people): the mirror rebuild must preserve their text.
    try { out.locks = window.imgTools.sanitizeCharacterLocks((window.imgTools.getStoredPolicyRaw(thread) || {}).characterLocks) || {}; } catch (e) {}
    try { out.sets = window.imgTools.getCharacterLookSetsPolicy(thread) || {}; } catch (e) {}
    try { out.active = window.imgTools.getCharacterActiveLookPolicy(thread) || {}; } catch (e) {}
    try { out.base = window.imgTools.getCharacterBaseLooksPolicy(thread) || {}; } catch (e) {}
    try { out.enabled = window.imgTools.getCharacterLookEnabledPolicy(thread) || {}; } catch (e) {}
    return out;
  }
  function readMirrorRevs(thread) {
    try {
      var cd = thread && thread.customData;
      var r = cd && cd[MIRROR_REV_KEY];
      if (r && typeof r === "object" && !Array.isArray(r)) {
        var out = {};
        Object.keys(r).forEach(function (k) { if (Number.isInteger(r[k]) && r[k] > 0) out[k] = r[k]; });
        return out;
      }
    } catch (e) {}
    return {};
  }
  // Overlay one person's canonical values onto thread-shaped maps (in place).
  // Empty values DELETE the key, so explicit clears propagate; other ids are
  // never touched (non-roster entries survive every save + sync). The
  // on-switch writes an explicit false entry when off and deletes it when on
  // (absent = on).
  function applyPersonToMaps(maps, id, p) {
    var key = String(id);
    var clean = sanitizeCharLookBlob(p);
    if (!maps.enabled) maps.enabled = {};
    if (clean.lock) maps.locks[key] = clean.lock; else delete maps.locks[key];
    if (clean.sets.length) maps.sets[key] = clean.sets.map(function (s) { return { n: s.n, t: s.t }; });
    else delete maps.sets[key];
    if (Number.isInteger(clean.active) && clean.active >= 0 && clean.active < clean.sets.length) maps.active[key] = clean.active;
    else delete maps.active[key];
    if (clean.base) maps.base[key] = clean.base; else delete maps.base[key];
    if (clean.on === false) maps.enabled[key] = false; else delete maps.enabled[key];
  }
  // Mirror canonical-shaped maps into one thread's policy (same merge the
  // tool save always used, povEditable:false so subjects/POV pass through),
  // plus the per-id mirror revs. `revs` ({id: rev}) marks which generations
  // this mirror now reflects; ids absent from revs keep their stored rev.
  async function writeThreadLookMirror(tidOrThread, maps, revs) {
    var t = (tidOrThread && typeof tidOrThread === "object") ? tidOrThread : await window.db.threads.get(tidOrThread).catch(function () { return null; });
    if (!t) return false;
    var cd = (t.customData && typeof t.customData === "object") ? t.customData : {};
    var storedRaw = null;
    try { storedRaw = window.imgTools.getStoredPolicyRaw(t); } catch (e) {}
    var ui = {
      excludeUser: !!(storedRaw && storedRaw.excludeUser === true),
      excludedCharacterIds: (storedRaw && Array.isArray(storedRaw.excludedCharacterIds)) ? storedRaw.excludedCharacterIds.filter(function (n) { return Number.isInteger(n); }) : [],
      baseAppearanceLock: !!(storedRaw && storedRaw.baseAppearanceLock === true),
      composition: "standard",
      povCharacterId: -1, povCharacterName: "", povPronouns: "",
      povShowBody: true, povKeepNude: false,
      characterLocks: maps.locks || {},
      characterLookSets: maps.sets || {},
      characterActiveLook: maps.active || {},
      characterBaseLooks: maps.base || {},
      characterLookEnabled: maps.enabled || {},
      povEditable: false
    };
    var merged = null;
    try { merged = window.imgTools.mergePolicyForSave(storedRaw, ui); } catch (e) { console.error("[looklocks] mirror save:", e); return false; }
    if (merged) cd[window.imgTools.POLICY_KEY] = merged;
    else delete cd[window.imgTools.POLICY_KEY];
    try {
      var mr = readMirrorRevs(t);
      Object.keys(revs || {}).forEach(function (k) {
        if (Number.isInteger(revs[k]) && revs[k] > 0) mr[String(k)] = revs[k];
        else delete mr[String(k)];
      });
      if (Object.keys(mr).length) cd[MIRROR_REV_KEY] = mr;
      else delete cd[MIRROR_REV_KEY];
    } catch (e) {}
    try { await window.db.threads.update(t.id, { customData: cd }); } catch (e) { return false; }
    return true;
  }
  // Background sync: adopt each roster person's canonical looks into the
  // active chat's mirror, and adopt never-before-seen legacy thread data
  // upward (once — it revs the canonical generation, so later syncs treat
  // it as authoritative). Skipped while the tool window is open — its
  // working copies own the state then. Writes only when something differs;
  // non-roster mirror entries are never touched.
  var lastLookSyncTid = null, lookSyncBusy = false;
  async function syncThreadLookMirror(tid, force) {
    try {
      if (lookSyncBusy || tid == null) return { synced: false };
      if (!force && tid === lastLookSyncTid) return { synced: false };
      if (mainWindowVisible()) return { synced: false };
      lookSyncBusy = true;
      try {
        var thread = await window.db.threads.get(tid).catch(function () { return null; });
        if (!thread) return { synced: false };
        var chars = await rosterCharacters(thread);
        var data = await loadPeopleLookData(thread, chars);
        var cur = currentThreadLookMaps(thread);
        var mirrorRevs = readMirrorRevs(thread);
        // Adopt never-canonicalized legacy thread data upward first (per
        // person: canonical never written + mirror has something).
        var needAdopt = [];
        (data.adopted ? [-1].concat((chars || []).filter(function (c) { return c && Number.isInteger(c.id); }).map(function (c) { return c.id; })) : []).forEach(function (id) {
          var cb = data.canon[id] || emptyCharLook();
          if ((cb.rev || 0) === 0) needAdopt.push(id);
        });
        var newRevs = {};
        if (needAdopt.length) {
          var adoptMaps = { locks: {}, sets: {}, active: {}, base: {}, on: {} };
          needAdopt.forEach(function (id) {
            var key = String(id);
            var g = function (m) { return (m && (m[key] !== undefined ? m[key] : m[id])); };
            var existing = data.canon[id] || emptyCharLook();
            var merged = mergePersonLook(existing, {
              lock: g(cur.locks) || "", sets: g(cur.sets) || [],
              active: (g(cur.active) !== undefined ? g(cur.active) : -1),
              base: g(cur.base) || "",
              on: (cur.enabled && (cur.enabled[key] === false || cur.enabled[id] === false)) ? false : true
            }).merged;
            adoptMaps.locks[id] = merged.lock;
            adoptMaps.sets[id] = merged.sets;
            adoptMaps.active[id] = merged.active;
            adoptMaps.base[id] = merged.base;
            adoptMaps.on[id] = merged.on !== false;
          });
          var idChars = (chars || []).filter(function (c) { return needAdopt.indexOf(c.id) !== -1; });
          var r = await savePeopleLookData(idChars, (needAdopt.indexOf(-1) !== -1 ? data.youUserId : null), adoptMaps, needAdopt);
          // A failed upward adopt (e.g. no saved-user profile for "you")
          // returns rev 0: keep 0 (not a fake rev 1) so the overlay below
          // never treats the empty canon as authoritative and clears the
          // thread's stored values for that person.
          needAdopt.forEach(function (id) { newRevs[id] = (r && r[id]) || 0; });
          // Re-read so the overlay below uses post-adopt canonical values.
          data = await loadPeopleLookData(thread, chars);
        }
        // Overlay: canonical generations newer than the mirror win (empty
        // clears the key, so deletes propagate); anything else is left
        // alone — including never-synced legacy while adoption is pending.
        var mirror = { locks: Object.assign({}, cur.locks), sets: Object.assign({}, cur.sets), active: Object.assign({}, cur.active), base: Object.assign({}, cur.base), enabled: Object.assign({}, cur.enabled) };
        var outRevs = {};
        var touched = false;
        ([-1].concat((chars || []).filter(function (c) { return c && Number.isInteger(c.id); }).map(function (c) { return c.id; }))).forEach(function (id) {
          var key = String(id);
          var canonRev = (data.revs && data.revs[id]) || (newRevs[id] || 0);
          if (newRevs[id]) canonRev = newRevs[id];
          var mRev = mirrorRevs[key] || mirrorRevs[id] || 0;
          if (canonRev > mRev) {
            // Overlay the CANONICAL values (data.canon — not the merged
            // display maps, which still show legacy thread data): empty
            // canonical clears the mirror key, so deletes propagate.
            var cp = data.canon[id] || emptyCharLook();
            applyPersonToMaps(mirror, id, {
              lock: cp.lock || "",
              sets: Array.isArray(cp.sets) ? cp.sets : [],
              active: Number.isInteger(cp.active) ? cp.active : -1,
              base: cp.base || "",
              on: cp.on !== false
            });
            outRevs[id] = canonRev;
            touched = true;
          }
        });
        if (touched) await writeThreadLookMirror(thread, mirror, outRevs);
        else if (needAdopt.length) await writeThreadLookMirror(thread, mirror, newRevs);
      } finally {
        lookSyncBusy = false;
      }
      lastLookSyncTid = tid;
      return { synced: true };
    } catch (e) { return { synced: false }; }
  }
  // Pure: fold one thread's policy maps for one person-id into the bulk
  // accumulation (overlaps union by text, first thread wins ties).
  function accumulatePersonLook(acc, maps, key) {
    if (!/^-?\d+$/.test(key)) return acc;
    var a = acc;
    var lk = maps.locks && maps.locks[key];
    if (!a.lock && typeof lk === "string" && lk) a.lock = lk;
    var bs = maps.base && maps.base[key];
    if (!a.base && typeof bs === "string" && bs) a.base = bs;
    var st = maps.sets && maps.sets[key];
    if (Array.isArray(st)) {
      var seen = {};
      a.sets.forEach(function (s) { seen[String(s.t).toLowerCase()] = true; });
      st.forEach(function (e) {
        if (!e || typeof e !== "object") return;
        var n = String(e.n == null ? "" : e.n).replace(/\s+/g, " ").trim().slice(0, 40);
        var tx = String(e.t == null ? "" : e.t).replace(/\s+/g, " ").trim().slice(0, 500);
        if (!n || !tx || seen[tx.toLowerCase()] || a.sets.length >= MAX_SAVED_LOOKS) return;
        seen[tx.toLowerCase()] = true;
        a.sets.push({ n: n, t: tx });
      });
    }
    var av = maps.active && maps.active[key];
    if ((!Number.isInteger(a.active) || a.active < 0) && Number.isInteger(av) && av >= 0 && av < a.sets.length) a.active = av;
    // On-switch: a thread counts as "on" unless explicitly off. AND-fold, so
    // an explicit pause in any thread survives a bulk re-migration (recovery
    // is one toggle in the tool, which then syncs everywhere).
    var threadOn = true;
    try { if (maps.enabled && maps.enabled[key] === false) threadOn = false; } catch (e) {}
    if (a.on === undefined) a.on = true;
    a.on = (a.on !== false) && threadOn;
    return acc;
  }
  // Bulk conversion: walk EVERY thread, union each person's legacy
  // per-thread look settings (overlaps and dupes merged by text, first
  // thread wins ties) into their canonical per-character store, then stamp
  // each thread's mirror revs so the background sync treats the union as
  // authoritative instead of re-syncing. The -1 ("you") rows merge into the
  // active saved-user profile. Runs once automatically (misc flag); the
  // tool also exposes it for re-runs. Returns {people, threads}.
  var MIGRATE_FLAG_KEY = "lookLocksMigratedV1";
  async function migrateAllThreadLooksToCharacters() {
    var perPerson = {}; // key -> {lock, sets[], active, base}
    var threads = [];
    try { threads = await window.db.threads.toArray().catch(function () { return []; }); } catch (e) { threads = []; }
    var touchedThreads = {};
    (threads || []).forEach(function (t) {
      var maps = currentThreadLookMaps(t);
      var ids = {};
      [maps.locks, maps.sets, maps.active, maps.base, maps.enabled].forEach(function (m) {
        Object.keys(m || {}).forEach(function (k) { ids[k] = true; });
      });
      Object.keys(ids).forEach(function (k) {
        if (!/^-?\d+$/.test(k)) return;
        perPerson[k] = accumulatePersonLook(perPerson[k] || { lock: "", sets: [], active: -1, base: "", on: true }, maps, k);
        touchedThreads[t.id] = true;
      });
    });
    var people = 0;
    var canonRevs = {};
    var youAcc = perPerson["-1"];
    if (youAcc) {
      try {
        var you = await readYouLook();
        var mergedYou = mergePersonLook(you.data, youAcc).merged;
        var r = await writeYouLook(you.userId, mergedYou);
        if (r && r.ok) { people++; if (r.rev > 0) canonRevs["-1"] = r.rev; }
      } catch (e) {}
      delete perPerson["-1"];
    }
    var ids = Object.keys(perPerson);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      if (!/^-?\d+$/.test(id) || Number(id) === -1) continue;
      try {
        var rec = await window.db.characters.get(Number(id)).catch(function () { return null; });
        if (!rec) continue;
        var mergedP = mergePersonLook(charLookFromRecord(rec), perPerson[id]).merged;
        var wr = await writeCharLookRecord(Number(id), mergedP);
        if (wr && wr.ok) { people++; if (wr.rev > 0) canonRevs[String(id)] = wr.rev; }
      } catch (e) {}
    }
    // Stamp mirror revs on threads that contributed, so the union reads as
    // authoritative everywhere (no re-sync churn, deletes keep propagating).
    var stamped = 0;
    var allIds = Object.keys(canonRevs);
    for (var t2 = 0; t2 < (threads || []).length; t2++) {
      try {
        var th = threads[t2];
        if (!touchedThreads[th.id]) continue;
        var fresh = await window.db.threads.get(th.id).catch(function () { return null; });
        if (!fresh) continue;
        var cur2 = currentThreadLookMaps(fresh);
        await writeThreadLookMirror(fresh, cur2, canonRevs);
        stamped++;
      } catch (e) {}
    }
    try { await window.db.misc.put({ key: MIGRATE_FLAG_KEY, value: { at: Date.now(), people: people, threads: stamped } }); } catch (e) {}
    return { people: people, threads: stamped };
  }
  async function maybeMigrateAllThreadLooks() {
    try {
      if (!window.db || !window.db.misc) return;
      var flag = await window.db.misc.get(MIGRATE_FLAG_KEY).catch(function () { return null; });
      if (flag && flag.value && flag.value.at) return;
      await migrateAllThreadLooksToCharacters();
    } catch (e) { console.error("[looklocks] bulk migrate:", e); }
  }
  async function collectScanSources(thread, charId, opts) {
    opts = opts || { card: true, chatLore: true, urls: true };
    var cardText = "";
    var charRecord = null;
    if (Number(charId) === -1) {
      try {
        var uc = (thread && thread.userCharacter) || {};
        cardText = [uc.tagline, uc.roleInstruction, uc.description].filter(Boolean).join("\n");
        if (!cardText.trim() && window.getUserCharacterObj) {
          var g = await window.getUserCharacterObj().catch(function () { return null; });
          if (g) cardText = charTextFields(g);
        } else if (cardText.trim()) {
          // thread userCharacter is a partial copy — still fold in its extras.
          cardText = [cardText, uc.reminderMessage].filter(Boolean).join("\n");
          if (window.getUserCharacterObj) {
            try {
              var g2 = await window.getUserCharacterObj().catch(function () { return null; });
              if (g2) {
                var extra = charTextFields(g2);
                if (extra && extra.indexOf(cardText.slice(0, 80)) === -1) cardText = cardText + "\n" + extra;
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
    } else {
      try { charRecord = await window.db.characters.get(Number(charId)).catch(function () { return null; }); } catch (e) {}
      if (charRecord) cardText = charTextFields(charRecord);
    }
    var loreRows = [];
    if (opts.chatLore !== false) {
      try {
        var bookId = (thread && thread.loreBookId != null) ? thread.loreBookId : (thread ? thread.id : null);
        if (bookId != null && window.db && window.db.lore) {
          var rows = await window.db.lore.where("bookId").equals(bookId).toArray().catch(function () { return []; });
          // Keep entry names/titles: lorebook titles often name the outfit or
          // the scenario ("Milka's work blouse", "Festival") while the body
          // holds the detail.
          loreRows = (rows || []).map(function (r) {
            var bits = [];
            try {
              ["name", "title", "key"].forEach(function (k) {
                if (r && r[k] && String(r[k]).trim()) bits.push(String(r[k]).trim());
              });
            } catch (e) {}
            try { if (r && r.text != null && String(r.text).trim()) bits.push(String(r.text)); } catch (e) {}
            return bits.join(" — ");
          }).filter(Boolean);
        }
      } catch (e) {}
    }
    var urls = [];
    if (opts.urls !== false) urls = loreUrlsFor(thread, charRecord, charId);
    if (Number(charId) === -1 && opts.urls !== false) {
      try {
        if (window.getUserCharacterObj) {
          var gu = await window.getUserCharacterObj().catch(function () { return null; });
          if (gu && gu.loreBookUrls) loreUrlsFor(thread, gu, charId).forEach(function (u) { if (urls.indexOf(u) === -1 && urls.length < 5) urls.push(u); });
        }
      } catch (e) {}
    }
    return { cardText: opts.card === false ? "" : cardText, loreRows: loreRows, urls: urls, charRecord: charRecord };
  }

  async function fetchUrlTexts(urls) {
    var out = [];
    var fp = fetchPlugin();
    for (var i = 0; i < (urls || []).length; i++) {
      var u = urls[i];
      try {
        var txt = "";
        if (fp) {
          var r = await fp(u).catch(function () { return null; });
          if (r && typeof r.text === "function") txt = await r.text().catch(function () { return ""; });
          else if (typeof r === "string") txt = r;
        } else {
          var ctl = null;
          try { ctl = new AbortController(); setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 15000); } catch (e) {}
          var resp = await fetch(u, ctl ? { signal: ctl.signal } : undefined);
          if (resp && resp.ok) txt = await resp.text().catch(function () { return ""; });
        }
        txt = String(txt || "").slice(0, 20000);
        if (txt.trim()) out.push({ url: u, text: txt });
      } catch (e) {}
    }
    return out;
  }

  // Turn collected sources into numbered scan lines (cap ~200 lines / 12000
  // chars so the AI call stays small). Card lines always go first and are
  // NEVER dropped for lore — the character's own description is the most
  // important source; when over budget, outfit-matching lore/url lines are
  // preferred over the rest so outfit info in later sections survives.
  function toScanLines(cardText, loreRows, urlTexts) {
    var card = [];
    splitSourceLines(cardText).forEach(function (t) { card.push({ src: "card", text: t }); });
    var rest = [];
    (loreRows || []).forEach(function (row) {
      splitSourceLines(row).forEach(function (t) { rest.push({ src: "lore", text: t }); });
    });
    (urlTexts || []).forEach(function (u) {
      splitSourceLines(u.text).forEach(function (t) { rest.push({ src: "url", text: t }); });
    });
    var MAX_LINES = 200, MAX_CHARS = 12000;
    var lines = card.slice(0, MAX_LINES);
    var chars = lines.reduce(function (a, l) { return a + l.text.length; }, 0);
    var outfitFirst = rest.filter(function (l) { return lineMentionsOutfit(l.text); });
    var plainRest = rest.filter(function (l) { return !lineMentionsOutfit(l.text); });
    [outfitFirst, plainRest].forEach(function (group) {
      for (var i = 0; i < group.length && lines.length < MAX_LINES && chars < MAX_CHARS; i++) {
        lines.push(group[i]);
        chars += group[i].text.length;
      }
    });
    return lines.map(function (l, i) { return { n: i + 1, src: l.src, text: l.text }; });
  }

  async function openScanWindow(charId, displayName) {
    var tid = window.activeThreadId;
    if (tid == null) { snack("Open a chat first."); return; }
    var thread = await window.db.threads.get(tid).catch(function () { return null; });
    if (!thread) { snack("Open a chat first."); return; }
    var personName = String(displayName || ("#" + charId)).replace(/\s+/g, " ").trim().slice(0, 60) || ("#" + charId);
    if (!scanWin) {
      scanWin = window.createFloatingWindow({
        header: "🔍 scan looks",
        initialWidth: Math.min(560, Math.max(320, window.innerWidth - 24)),
        initialHeight: Math.min(620, Math.max(400, window.innerHeight - 60)),
        closeButtonAction: "hide"
      });
      scanWin.bodyEl.style.padding = "0.6rem";
      scanWin.bodyEl.style.textAlign = "left";
    }
    try { scanWin.setHeader("🔍 scan looks — " + personName); } catch (e) {}
    scanWin.bodyEl.innerHTML =
      '<div style="font-size:82%; opacity:0.75; margin-bottom:0.4rem;">Reads <b>' + esc(personName) + '</b>’s character details + lorebook line by line and pulls out each distinct outfit/look implied for a scenario — including naked/nude as its own look. Tick the proposals you want, edit names/text freely, then add them to the saved looks.</div>' +
      '<div style="display:flex; gap:0.8rem; flex-wrap:wrap; font-size:82%; margin-bottom:0.4rem;">' +
      '<label><input type="checkbox" class="llScanSrc" value="card" checked> character card</label>' +
      '<label><input type="checkbox" class="llScanSrc" value="lore" checked> chat lorebook</label>' +
      '<label><input type="checkbox" class="llScanSrc" value="urls" checked> attached lorebook URLs</label>' +
      '</div>' +
      '<div style="display:flex; gap:0.4rem; align-items:center; margin-bottom:0.4rem;"><button class="llScanGo" style="max-width:max-content;">🔍 scan now</button><span class="llScanStatus" style="font-size:82%; opacity:0.75;"></span></div>' +
      '<div style="border-top:1px dashed var(--border-color,#ccc); margin-top:0.5rem; padding-top:0.4rem;"> ' +
      '<div style="font-size:82%; opacity:0.75; margin-bottom:0.3rem;">Or study how <b>' + esc(personName) + '</b> looks in this chat\u2019s latest image with them in it — the AI describes the visible outfit and proposes it as editable look(s) below, same as above.</div>' +
      '<div style="display:flex; gap:0.4rem; align-items:center; margin-bottom:0.3rem;"><button class="llScanImgGo" style="max-width:max-content;">\ud83d\uddbc\ufe0f scan last image</button><span class="llScanImgStatus" style="font-size:82%; opacity:0.75;"></span></div>' +
      '<div class="llScanImgPreview" style="margin-bottom:0.3rem;"></div>' +
      '</div>' +
      '<div class="llScanResults"></div>' +
      '<div style="margin-top:0.5rem;"><button class="llScanAdd" style="max-width:max-content;" disabled>＋ add selected to saved looks</button></div>';
    scanWin.show();
    var body = scanWin.bodyEl;
    var statusEl = body.querySelector(".llScanStatus");
    var resultsEl = body.querySelector(".llScanResults");
    var addBtn = body.querySelector(".llScanAdd");
    var current = [];
    var setStatus = function (s) { try { statusEl.textContent = s; } catch (e) {} };
    var refreshAdd = function () {
      var n = body.querySelectorAll(".llScanKeep:checked").length;
      try { addBtn.disabled = n === 0; } catch (e) {}
      try { addBtn.textContent = n > 0 ? "＋ add selected to saved looks (" + n + ")" : "＋ add selected to saved looks"; } catch (e) {}
    };
    var renderResults = function (list, note) {
      current = list || [];
      if (!current.length) {
        resultsEl.innerHTML = '<div style="font-size:82%; opacity:0.7;">' + esc(note || "No outfits found — nothing to list.") + '</div>';
        refreshAdd();
        return;
      }
      resultsEl.innerHTML = current.map(function (r, i) {
        return '<div class="llScanRow" data-i="' + i + '" style="border:1px solid var(--border-color,#ccc); border-radius:8px; padding:0.35rem 0.45rem; margin:0.3rem 0;">' +
          '<div style="display:flex; gap:0.4rem; align-items:center;">' +
          '<input type="checkbox" class="llScanKeep" checked title="include this look when adding">' +
          '<input type="text" class="llScanName" value="' + esc(r.n) + '" maxlength="40" placeholder="Look name" style="flex:1; min-width:0; box-sizing:border-box; font-size:85%;">' +
          '</div>' +
          '<input type="text" class="llScanText" value="' + esc(r.t) + '" maxlength="500" placeholder="look description" style="width:100%; box-sizing:border-box; font-size:85%; margin-top:0.3rem;">' +
          '</div>';
      }).join("");
      resultsEl.querySelectorAll(".llScanKeep").forEach(function (c) { c.addEventListener("change", refreshAdd); });
      refreshAdd();
    };
    body.querySelector(".llScanGo").addEventListener("click", async function () {
      var btn = body.querySelector(".llScanGo");
      try { btn.disabled = true; btn.textContent = "⏳ scanning…"; } catch (e) {}
      setStatus("reading character + lore…");
      resultsEl.innerHTML = "";
      try { addBtn.disabled = true; } catch (e) {}
      try {
        var use = { card: true, chatLore: true, urls: true };
        body.querySelectorAll(".llScanSrc").forEach(function (c) {
          if (c.value === "card") use.card = c.checked;
          if (c.value === "lore") use.chatLore = c.checked;
          if (c.value === "urls") use.urls = c.checked;
        });
        var t2 = await window.db.threads.get(tid).catch(function () { return null; });
        if (!t2) { setStatus("Open a chat first."); return; }
        var src = await collectScanSources(t2, charId, use);
        var urlTexts = use.urls ? await fetchUrlTexts(src.urls) : [];
        var numbered = toScanLines(use.card ? src.cardText : "", use.chatLore ? src.loreRows : [], urlTexts);
        if (!numbered.length) {
          var hint = "No text found in the selected sources.";
          if (use.card || use.chatLore) hint += " The character card and chat lorebook are both empty for this person.";
          renderResults([], hint);
          setStatus("nothing to scan.");
          return;
        }
        var cand = collectOutfitLines(numbered.map(function (l) { return l.text; }));
        setStatus(numbered.length + " lines read" + (cand.length ? ", " + cand.length + " mention outfits" : "") + " — asking the AI…");
        var numberedForAi = numbered.map(function (l) { return l.n + ". [" + l.src + "] " + l.text; });
        var numberedTexts = numbered.map(function (l) { return l.text; });
        var res = { list: [], fallback: true };
        try {
          res = await scanLinesToProposals(numberedTexts, numberedForAi, personName, function (prompt) { return callAi(prompt, 1000); });
        } catch (e) {
          res = { list: [], fallback: true };
        }
        var proposals = res.list || [];
        if (!proposals.length) {
          renderResults([], "The AI found no distinct outfits in these lines.");
          setStatus("done — nothing found.");
          return;
        }
        if (res.fallback) {
          renderResults(proposals, "");
          setStatus("AI unavailable — " + proposals.length + " outfit phrase" + (proposals.length === 1 ? "" : "s") + " split out for editing instead.");
          return;
        }
        renderResults(proposals, "");
        setStatus("found " + proposals.length + " look" + (proposals.length === 1 ? "" : "s") + " — tick, edit, then add the ones you want.");
      } catch (e) {
        console.error("[looklocks] scan:", e);
        setStatus("Scan failed: " + ((e && e.message) || e));
      } finally {
        try { btn.disabled = false; btn.textContent = "🔍 scan now"; } catch (e) {}
        refreshAdd();
      }
    });
    addBtn.addEventListener("click", async function () {
      var rows = Array.prototype.slice.call(body.querySelectorAll(".llScanRow"));
      var picked = [];
      rows.forEach(function (row) {
        var keep = row.querySelector(".llScanKeep");
        if (keep && !keep.checked) return;
        var n = String(row.querySelector(".llScanName").value == null ? "" : row.querySelector(".llScanName").value).replace(/\s+/g, " ").trim().slice(0, 40);
        var t = String(row.querySelector(".llScanText").value == null ? "" : row.querySelector(".llScanText").value).replace(/\s+/g, " ").trim().slice(0, 500);
        if (!t) return;
        if (!n) n = "Look " + (picked.length + 1);
        picked.push({ n: n, t: t });
      });
      if (!picked.length) { snack("Tick at least one look first."); return; }
      picked = dedupeLooks(picked).slice(0, MAX_SCAN_PROPOSALS);
      var key = String(charId);
      // Normal path: the looks window is open — append to its working copies so
      // the user reviews + commits with the main save.
      if (workingSetsById && workingThreadId === tid && mainWindowVisible()) {
        var arr = workingSetsById[key] || [];
        var have = {};
        arr.forEach(function (s) { have[normLookKey(s.t)] = true; });
        var added = 0, skipped = 0;
        picked.forEach(function (p) {
          if (have[normLookKey(p.t)]) { skipped++; return; }
          if (arr.length >= MAX_SAVED_LOOKS) { skipped++; return; }
          arr.push(p);
          have[normLookKey(p.t)] = true;
          added++;
        });
        workingSetsById[key] = arr;
        // Refresh the matching person block's picker if the main window is open.
        try {
          var box = lockWin && lockWin.bodyEl && lockWin.bodyEl.querySelector('.llPerson[data-char-id="' + key + '"]');
          if (box) {
            var sel = box.querySelector(".llSetSel");
            if (sel) rebuildSelect(sel, arr, arr.length ? arr.length - 1 : -1);
            refreshSavedEditor(box, key);
          }
        } catch (e) {}
        snack(added > 0 ? ("Added " + added + " look" + (added === 1 ? "" : "s") + (skipped ? " (" + skipped + " skipped — dupes/full)" : "") + ". Press save in the looks window to keep.") : "Nothing added — already saved or 40 max reached.");
        return;
      }
      // Fallback: looks window closed — save straight to the canonical
      // per-character store (+ this thread's mirror).
      try {
        var t3 = await window.db.threads.get(tid);
        if (!t3) { snack("Open a chat first."); return; }
        var fbChars = await rosterCharacters(t3);
        var fbData = await loadPeopleLookData(t3, fbChars);
        var keySets = (fbData.sets[key] || []).map(function (s) { return { n: s.n, t: s.t }; });
        var have2 = {};
        keySets.forEach(function (s) { have2[normLookKey(s.t)] = true; });
        var added2 = 0;
        picked.forEach(function (p) {
          if (have2[normLookKey(p.t)] || keySets.length >= MAX_SAVED_LOOKS) return;
          keySets.push(p);
          have2[normLookKey(p.t)] = true;
          added2++;
        });
        if (!added2) { snack("Nothing added — already saved or 40 max reached."); return; }
        fbData.sets[key] = keySets;
        var fbRevs = {};
        try { fbRevs = await savePeopleLookData(fbChars, fbData.youUserId, fbData) || {}; } catch (e) { console.error("[looklocks] scan character save:", e); }
        var fbFull = currentThreadLookMaps(t3);
        var fbIds = [-1];
        (fbChars || []).forEach(function (c) { if (c && Number.isInteger(c.id)) fbIds.push(c.id); });
        fbIds.forEach(function (id) {
          var kk = String(id);
          var gg = function (m) { return (m && (m[kk] !== undefined ? m[kk] : m[id])); };
          var ss = gg(fbData.sets) || [];
          var aa = gg(fbData.active);
          applyPersonToMaps(fbFull, id, {
            lock: gg(fbData.locks) || "",
            sets: Array.isArray(ss) ? ss : [],
            active: Number.isInteger(aa) ? aa : -1,
            base: gg(fbData.base) || ""
          });
        });
        var fbOutRevs = readMirrorRevs(t3);
        fbIds.forEach(function (id) { if (fbRevs && fbRevs[id]) fbOutRevs[String(id)] = fbRevs[id]; });
        await writeThreadLookMirror(t3, fbFull, fbOutRevs);
        snack("Added " + added2 + " look" + (added2 === 1 ? "" : "s") + " to saved looks.");
      } catch (e) { console.error("[looklocks] scan save:", e); snack("Couldn't save: " + ((e && e.message) || e)); }
    });
    var imgBtn = body.querySelector(".llScanImgGo");
    var imgStatus = body.querySelector(".llScanImgStatus");
    var imgPreview = body.querySelector(".llScanImgPreview");
    var setImgStatus = function (s) { try { imgStatus.textContent = s; } catch (e) {} };
    var loadThreadMessages = async function (threadId) {
      try {
        if (window.db && window.db.messages) {
          try { return await window.db.messages.where("threadId").equals(threadId).toArray(); } catch (e) {}
          try {
            var all = await window.db.messages.toArray();
            return (all || []).filter(function (m) { return m && m.threadId === threadId; });
          } catch (e) { return []; }
        }
      } catch (e) {}
      return [];
    };
    var resolvePersonVariants = async function (threadObj, cId) {
      var names = [];
      try {
        if (Number(cId) === -1) {
          try { if (threadObj && threadObj.userCharacter && threadObj.userCharacter.name) names.push(threadObj.userCharacter.name); } catch (e) {}
          try {
            if (window.getUserCharacterObj) {
              var g = await window.getUserCharacterObj().catch(function () { return null; });
              if (g && g.name) names.push(g.name);
            }
          } catch (e) {}
        } else {
          try {
            var rec = await window.db.characters.get(Number(cId)).catch(function () { return null; });
            if (rec && rec.name) names.push(rec.name);
          } catch (e) {}
          try { if (threadObj && threadObj.character && threadObj.character.name && Number(threadObj.characterId) === Number(cId)) names.push(threadObj.character.name); } catch (e) {}
        }
      } catch (e) {}
      if (!names.length && personName) names.push(personName);
      return personNameVariants(names);
    };
    if (imgBtn) imgBtn.addEventListener("click", async function () {
      try { imgBtn.disabled = true; imgBtn.textContent = "\u23f3 finding image\u2026"; } catch (e) {}
      setImgStatus("finding their latest image\u2026");
      try { imgPreview.innerHTML = ""; } catch (e) {}
      try {
        var tCur = await window.db.threads.get(tid).catch(function () { return null; });
        if (!tCur) { setImgStatus("Open a chat first."); return; }
        var msgs = await loadThreadMessages(tid);
        var variants = await resolvePersonVariants(tCur, charId);
        var found = findLastImageForPerson(msgs || [], charId, variants);
        if (!found) { setImgStatus("No generated images with " + personName + " in this chat yet."); return; }
        try {
          imgPreview.innerHTML = '<img alt="last image preview" style="max-width:100%; max-height:220px; border-radius:6px; border:1px solid var(--border-color,#ccc);">';
          imgPreview.querySelector("img").src = found.src;
        } catch (e) {}
        setImgStatus("found image \u2014 asking the AI to describe the outfit\u2026");
        try { imgBtn.textContent = "\u23f3 describing\u2026"; } catch (e) {}
        var blob = await fetchImageBlob(found.src);
        var reply = await callVisionAi(buildImageScanPrompt(personName), blob);
        var parsed = parseAiScanResponse(reply);
        if (!parsed.length) { setImgStatus("The AI could not pick out an outfit in that image."); return; }
        var seen = {};
        current.forEach(function (x) { seen[normLookKey(x.t)] = true; });
        var addedNew = 0;
        parsed.forEach(function (p) {
          if (seen[normLookKey(p.t)] || current.length >= MAX_SCAN_PROPOSALS) return;
          seen[normLookKey(p.t)] = true;
          current.push(p);
          addedNew++;
        });
        renderResults(current, "");
        setImgStatus("added " + parsed.length + " look" + (parsed.length === 1 ? "" : "s") + " from the image" + (addedNew < parsed.length ? " (" + (parsed.length - addedNew) + " already listed)" : "") + " \u2014 tick, edit, then add the ones you want.");
      } catch (e) {
        console.error("[looklocks] image scan:", e);
        setImgStatus("Image scan failed: " + ((e && e.message) || e));
      } finally {
        try { imgBtn.disabled = false; imgBtn.textContent = "\ud83d\uddbc\ufe0f scan last image"; } catch (e) {}
        refreshAdd();
      }
    });
  }

  function insertThreadOptionButton() {
    if (document.getElementById("lookLocksButton")) return;
    var popup = document.getElementById("threadOptionsPopup");
    if (!popup) return;
    var btn = document.createElement("button");
    btn.id = "lookLocksButton";
    btn.style.textAlign = "left";
    btn.textContent = "🔏 character look locks…";
    btn.title = "Set a fixed look per character so they look the same in every image.";
    btn.addEventListener("click", function () {
      try { if (window.hideEl) window.hideEl(popup); } catch (e) {}
      openLookLocksWindow();
    });
    var ref = document.getElementById("imageStyleButton") || document.getElementById("editWorldImageTriggersButton") || document.getElementById("sceneStateButton");
    if (ref && ref.parentElement === popup) ref.after(btn);
    else popup.appendChild(btn);
  }

  window.lookLocks = {
    openLookLocksWindow: openLookLocksWindow,
    openScanWindow: openScanWindow,
    // Public look-data APIs used by template import/export
    // (src/image-config.js, per-character template import in index.html).
    loadPeopleLookData: loadPeopleLookData,
    writeCharLookRecord: writeCharLookRecord,
    writeYouLook: writeYouLook,
    readYouLook: readYouLook,
    currentThreadLookMaps: currentThreadLookMaps,
    applyPersonToMaps: applyPersonToMaps,
    writeThreadLookMirror: writeThreadLookMirror,
    syncThreadLookMirror: syncThreadLookMirror,
    _test: {
      updateLookSet: updateLookSet,
      appendLookSet: appendLookSet,
      maxSavedLooks: MAX_SAVED_LOOKS,
      maxScanProposals: MAX_SCAN_PROPOSALS,
      splitSourceLines: splitSourceLines,
      lineMentionsOutfit: lineMentionsOutfit,
      collectOutfitLines: collectOutfitLines,
      garmentHits: garmentHits,
      splitLineIntoOutfitPhrases: splitLineIntoOutfitPhrases,
      dedupeLooks: dedupeLooks,
      fallbackNameForLine: fallbackNameForLine,
      heuristicLooksFromLines: heuristicLooksFromLines,
      buildScanPrompt: buildScanPrompt,
      parseAiScanResponse: parseAiScanResponse,
      scanLinesToProposals: scanLinesToProposals,
      collectMessageImages: collectMessageImages,
      personNameVariants: personNameVariants,
      messageMatchesPerson: messageMatchesPerson,
      findLastImageForPerson: findLastImageForPerson,
      toVisionBlob: toVisionBlob,
      buildImageScanPrompt: buildImageScanPrompt,
      charTextFields: charTextFields,
      toScanLines: toScanLines,
      charLookKey: CHAR_LOOK_KEY,
      emptyCharLook: emptyCharLook,
      sanitizeCharLookBlob: sanitizeCharLookBlob,
      mergePersonLook: mergePersonLook,
      charLookFromRecord: charLookFromRecord,
      writeCharLookRecord: writeCharLookRecord,
      readYouLook: readYouLook,
      writeYouLook: writeYouLook,
      charLookContentEqual: charLookContentEqual,
      savePeopleLookData: savePeopleLookData,
      writeThreadLookMirror: writeThreadLookMirror,
      currentThreadLookMaps: currentThreadLookMaps,
      readMirrorRevs: readMirrorRevs,
      applyPersonToMaps: applyPersonToMaps,
      accumulatePersonLook: accumulatePersonLook,
      migrateAllThreadLooksToCharacters: migrateAllThreadLooksToCharacters,
      syncThreadLookMirror: syncThreadLookMirror,
      loadPeopleLookData: loadPeopleLookData
    },
    refreshQuickButton: refreshQuickButton
  };

  whenReady(function () {
    setInterval(function () { if (document.hidden) return; insertThreadOptionButton(); }, 2000);
    insertThreadOptionButton();
    setInterval(function () { if (document.hidden) return; refreshQuickButton(); }, 2500);
    // Adopt each roster person's canonical (per-character) looks into the
    // active chat's thread mirror — and adopt legacy thread-only looks
    // upward — so every chat with that character shares the same outfits.
    // First run also bulk-converts ALL threads' legacy per-thread settings
    // to canonical (union, overlaps merged), once ever.
    setInterval(function () {
      if (document.hidden) return;
      try {
        var tid = window.activeThreadId;
        if (tid != null) syncThreadLookMirror(tid);
      } catch (e) {}
    }, 4000);
    try { maybeMigrateAllThreadLooks(); } catch (e) {}
  });
})();
