/* ============================================================================
   chatops — story/chat operations built on window.aht.

   Loaded as a classic <script> at the end of index.html (after ahtools-core.js).

   Tools:
     timeline-journal    canon chronology of what has happened, injectable
     continuity-linter   scan recent messages for contradictions
     chat-fork           branch a chat at any message ("what if")
     novelize-export     export a whole chat as a formatted story (.md / .html)
     global-search       full-text search across every chat, character & message
   ========================================================================== */
(function () {
  "use strict";
  if (!window.aht || window.aht.chatops) return;
  var A = window.aht;
  var ui = A.ui;
  A.chatops = { installed: true };
  function id() { return A.uid(); }
  function fmtDate(t) { try { return new Date(t).toLocaleString(); } catch (e) { return ""; } }
  function snippet(text, q) {
    var t = String(text || "").replace(/\s+/g, " ");
    if (!q) return t.slice(0, 160);
    var i = t.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return t.slice(0, 160);
    var start = Math.max(0, i - 60);
    return (start > 0 ? "\u2026" : "") + t.slice(start, start + 180) + "\u2026";
  }

  /* ======================================================================= *
   * 1. Timeline / journal
   * ======================================================================= */
  function timelineOf(thread) {
    var t = A.threadData(thread, "timeline", null);
    if (!t || !Array.isArray(t.items)) return { items: [] };
    return t;
  }
  async function saveTimeline(fn) {
    return A.patchThread(null, function (cd) {
      var tl = (cd.timeline && Array.isArray(cd.timeline.items)) ? cd.timeline : { items: [] };
      fn(tl);
      tl.items = tl.items.filter(function (i) { return i && A.clean(i.text); });
      if (!tl.items.length) delete cd.timeline;
      else { tl.updatedAt = Date.now(); cd.timeline = tl; }
    });
  }

  var timelineJournal = A.panel("timeline-journal", {
    header: "\uD83D\uDCC5 Story timeline",
    width: 600, height: 640,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("A running journal of what has actually happened in this story, oldest first. It's sent to the AI as established canon, so long chats keep their history straight. Add entries yourself or pull them out of the recent messages."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }
      var tl = timelineOf(thread);

      var when = ui.input({ placeholder: "when? (optional: \u201cday 3\u201d, \u201clast winter\u201d)", style: "flex:0 1 9rem;min-width:6rem;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
      var what = ui.input({ placeholder: "what happened\u2026", style: "flex:1 1 10rem;min-width:0;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
      function add() {
        var t = A.clean(what.value); if (!t) return;
        saveTimeline(function (x) { x.items.push({ id: id(), text: t, when: A.clean(when.value) }); }).then(function () { what.value = ""; when.value = ""; api.show(); });
      }
      what.addEventListener("keydown", function (e) { if (e.key === "Enter") add(); });
      body.appendChild(ui.row([when, what, ui.btn("\u2795 add", add, { primary: true })]));

      body.appendChild(ui.head("Timeline (" + tl.items.length + ")"));
      if (!tl.items.length) body.appendChild(ui.el("div", { text: "Nothing logged yet.", style: "opacity:0.65;font-size:0.85rem;" }));
      tl.items.forEach(function (item) {
        var txt = ui.input({ value: item.text, style: "flex:1 1 10rem;min-width:0;padding:0.2rem 0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
        txt.addEventListener("change", function () { saveTimeline(function (x) { x.items.forEach(function (i) { if (i.id === item.id) i.text = A.clean(txt.value) || i.text; }); }); });
        var w = ui.input({ value: item.when || "", placeholder: "when", style: "flex:0 1 6rem;min-width:4.5rem;padding:0.2rem 0.3rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.8rem;" });
        w.addEventListener("change", function () { saveTimeline(function (x) { x.items.forEach(function (i) { if (i.id === item.id) i.when = A.clean(w.value); }); }); });
        function move(delta) {
          saveTimeline(function (x) {
            var i = -1;
            for (var k = 0; k < x.items.length; k++) if (x.items[k].id === item.id) { i = k; break; }
            var j = i + delta;
            if (i < 0 || j < 0 || j >= x.items.length) return;
            var tmp = x.items[i]; x.items[i] = x.items[j]; x.items[j] = tmp;
          }).then(function () { api.show(); });
        }
        body.appendChild(ui.row([
          w, txt,
          ui.btn("\u2191", function () { move(-1); }),
          ui.btn("\u2193", function () { move(1); }),
          ui.btn("\u2716", function () { saveTimeline(function (x) { x.items = x.items.filter(function (i) { return i.id !== item.id; }); }).then(function () { api.show(); }); })
        ]));
      });

      body.appendChild(ui.row([
        ui.btn("\u2728 extract events from chat", async function (e) {
          var btn = e.target, old = btn.textContent; btn.disabled = true; btn.textContent = "\u23F3 reading\u2026";
          try {
            var msgs = await A.messages(thread.id);
            if (!msgs.length) throw new Error("This chat has no messages yet.");
            var recent = msgs.slice(-24).map(function (m) { return "[" + A.messageSpeaker(m) + "]: " + A.messageText(m).replace(/\s+/g, " ").slice(0, 400); }).join("\n");
            var out = await A.ai("Here is a conversation:\n\n" + recent +
              "\n\n>>> TASK: List the concrete PLOT EVENTS that actually happened in this conversation \u2014 things that changed the state of the story (arrivals, revelations, fights, promises, discoveries, injuries, decisions). " +
              "Ignore feelings, small talk and description. Reply with at most 6 lines, each starting with \"EVENT: \", each under 16 words, in the order they happened. No numbering, no commentary.", { maxTokens: 300 });
            var parseEv = (A.storytools && A.storytools.parseSuggestLines) || function (txt, kw) {
              var arr = [];
              String(txt == null ? "" : txt).split(/\n+/).forEach(function (raw) {
                var line = String(raw == null ? "" : raw).replace(/[*_`#]+/g, "").trim();
                if (!line) return;
                var m = new RegExp("^\\s*(?:\\(?\\d{1,2}\\)?\\s*[.)\\-:\u2013\u2014]\\s*)?(?:[-*•>\\u2013\\u2014]\\s*)?" + kw + "\\s*(?:\\d{1,2}\\s*)?\\s*[:\\-\u2013\u2014]\\s*(.+)$", "i").exec(line);
                if (!m) return;
                var t = A.clean(m[1]);
                if (t) arr.push(t);
              });
              return arr;
            };
            var evTexts = parseEv(out, "EVENT");
            if (!evTexts.length) {
              try { console.warn("[aht] extract events: unparsed AI reply:", out); } catch (e2) {}
              A.snack("Couldn't read any events from the suggestion.");
            } else {
              await saveTimeline(function (x) { evTexts.forEach(function (t) { x.items.push({ id: id(), text: t, when: "" }); }); });
              A.snack("Added " + evTexts.length + " event(s).");
            }
          } catch (err) { A.snack("Extraction failed: " + ((err && err.message) || err)); }
          finally { btn.disabled = false; btn.textContent = old; api.show(); }
        }),
        ui.btn("\uD83D\uDDD1\uFE0F clear all", function (e) {
          var btn = e.target;
          if (btn.dataset.armed) { saveTimeline(function (x) { x.items = []; }).then(function () { api.show(); }); }
          else { btn.dataset.armed = "1"; btn.textContent = "\uD83D\uDDD1\uFE0F click again"; setTimeout(function () { delete btn.dataset.armed; btn.textContent = "\uD83D\uDDD1\uFE0F clear all"; }, 3000); }
        })
      ]));

      var prev = null;
      try { prev = await A.getPromptBlock(thread); } catch (e) {}
      body.appendChild(ui.head("What the AI is told"));
      body.appendChild(ui.el("pre", { text: prev || "(no timeline \u2014 nothing is added to the prompt)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:14rem;overflow:auto;margin:0;" }));
    }
  });

  /* ======================================================================= *
   * 2. Continuity linter
   * ======================================================================= */
  A._linterResults = A._linterResults || {};

  async function runLinter(thread, opts) {
    opts = opts || {};
    var msgs = await A.messages(thread.id);
    var scan = msgs.slice(-(opts.scanCount || 30));
    if (scan.length < 3) return { error: "Not enough messages to check yet." };
    var msgsText = scan.map(function (m, i) { return i + " [" + A.messageSpeaker(m) + "]: " + A.messageText(m).replace(/\s+/g, " ").slice(0, 700); }).join("\n");

    /* give the model the characters' canonical descriptions, to catch drift */
    var people = await A.people(thread);
    var facts = [];
    for (var i = 0; i < people.length; i++) {
      var p = people[i];
      if (p.characterId == null || p.characterId < 0) continue;
      var c = await A.character(p.characterId);
      if (c) facts.push("- " + c.name + ": " + A.clean(String(c.roleInstruction || c.description || "")).slice(0, 400));
    }

    var out = await A.ai(
      "You are a continuity checker for a collaborative story. " +
      (facts.length ? "Established character facts:\n" + facts.join("\n") + "\n\n" : "") +
      "Recent messages (index [speaker]: text):\n" + msgsText +
      "\n\n>>> TASK: Find contradictions, mistakes or broken continuity in the messages above \u2014 e.g. a character's appearance/eye/hair colour changing, someone speaking who was just said to be absent or dead, a location teleporting, an object used after being lost, a name or fact contradicting itself, or a character acting completely out of their established self. " +
      "Only report REAL contradictions, not stylistic choices. For each, reply with exactly one line in this format:\n" +
      "ISSUE: <what's wrong> | WHERE: <short quote or message index> | FIX: <one-line suggestion>\n" +
      "If you find nothing wrong, reply with exactly: OK. No preamble, no commentary, nothing else.",
      { maxTokens: 500 });

    var issues = [];
    out.split(/\n+/).forEach(function (line) {
      if (/^\s*OK\s*\.?\s*$/i.test(line)) return;
      var m = /^\s*(?:[-*\u2022]\s*)?ISSUE\s*:\s*(.+)$/i.exec(line);
      if (!m) return;
      var rest = m[1];
      var where = "", fix = "";
      var wm = /\|\s*WHERE\s*:\s*([^|]*)/i.exec(rest);
      var fm = /\|\s*FIX\s*:\s*(.+)$/i.exec(rest);
      if (wm) where = A.clean(wm[1]);
      if (fm) fix = A.clean(fm[1]);
      var issueText = A.clean(rest.split(/\|\s*WHERE\s*:/i)[0]);
      if (issueText) issues.push({ id: id(), issue: issueText, where: where, fix: fix });
    });
    A._linterResults[thread.id] = { at: Date.now(), issues: issues, scanned: scan.length, totalMsgs: msgs.length };
    try { await A.patchThread(thread.id, function (cd) { cd.continuityLast = { at: Date.now(), issues: issues, scanned: scan.length, totalMsgs: msgs.length }; }); } catch (e) {}
    return { issues: issues, scanned: scan.length, totalMsgs: msgs.length };
  }

  /* Silent continuity guidance for the AI: the latest scan's issues ride along in the prompt (never shown in chat)
     so she steers around contradictions herself. */
  async function continuityPromptText(thread) {
    if (!thread) return null;
    var res = A._linterResults[thread.id];
    if (!res) { try { res = A.threadData(thread, "continuityLast", null); } catch (e) {} }
    if (!res || !res.issues || !res.issues.length) return null;
    var lines = res.issues.map(function (it) { return "- " + it.issue + (it.fix ? " (fix: " + it.fix + ")" : ""); });
    return "<ignore_this_if_irrelevant>\n" +
      "CONTINUITY CHECK (a silent checker just reviewed the recent messages and flagged the issues below \u2014 quietly avoid repeating these mistakes and steer around them; never mention this checker or where this guidance came from):\n" +
      lines.join("\n") + "\n</ignore_this_if_irrelevant>\n";
  }
  A.continuityPromptText = continuityPromptText;
  A.addPromptProvider("continuity", 90, async function (thread) { return await continuityPromptText(thread); });

  var continuityLinter = A.panel("continuity-linter", {
    header: "\uD83E\uDDEA Continuity linter",
    width: 640, height: 660,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("Checks the recent messages for contradictions \u2014 changed appearances, someone speaking after leaving the scene, teleporting locations, broken facts. It reports what it finds so you can fix it before the mistake becomes canon. Automatic checks run silently in the background (on by default) once the chosen number of new messages has accumulated, and the latest report is sent to the AI as hidden continuity guidance so she steers around mistakes herself."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }

      var autoOn = A.pref.get("linterAuto", true) !== false;
      body.appendChild(ui.check("check automatically every N new messages (silent report goes to the AI)", autoOn, function (on) { A.pref.set("linterAuto", on); }));

      var scanSel = ui.select([{ value: "10", label: "every 10 new messages (scan last 10)" }, { value: "20", label: "every 20 new messages (scan last 20)" }, { value: "30", label: "every 30 new messages (scan last 30)" }, { value: "50", label: "every 50 new messages (scan last 50)" }], String(A.pref.get("linterScan", 30)));
      scanSel.addEventListener("change", function () { A.pref.set("linterScan", Number(scanSel.value)); });
      var runBtn = ui.btn("\uD83D\uDD0D scan now", async function (e) {
        var btn = e.target, old = btn.textContent; btn.disabled = true; btn.textContent = "\u23F3 checking\u2026";
        try {
          var res = await runLinter(thread, { scanCount: Number(scanSel.value) });
          if (res.error) A.snack(res.error);
          else {
            A.snack(res.issues.length ? res.issues.length + " possible issue(s) found." : "No continuity problems found.");
            if (window.waLogDecision) { try { await window.waLogDecision(thread.id, res.issues.length ? ("Continuity check flagged " + res.issues.length + " possible issue(s)") : "Continuity check clear"); } catch (e) {} }
          }
        } catch (err) { A.snack("Scan failed: " + ((err && err.message) || err)); }
        finally { btn.disabled = false; btn.textContent = old; api.show(); }
      }, { primary: true });
      body.appendChild(ui.row([scanSel, runBtn]));

      var res = A._linterResults[thread.id];
      body.appendChild(ui.head("Results" + (res ? " (" + res.issues.length + ", " + fmtDate(res.at) + ")" : "")));
      if (!res) body.appendChild(ui.el("div", { text: "No scan run yet.", style: "opacity:0.65;font-size:0.85rem;" }));
      else if (!res.issues.length) body.appendChild(ui.el("div", { text: "\u2705 Nothing flagged in the last " + res.scanned + " messages.", style: "font-size:0.85rem;" }));
      res && res.issues.forEach(function (it) {
        body.appendChild(ui.card([
          ui.el("div", { text: it.issue, style: "font-size:0.88rem;margin-bottom:0.25rem;" }),
          it.where ? ui.el("div", { text: "\uD83D\uDCCC " + it.where, style: "font-size:0.76rem;opacity:0.75;" }) : null,
          it.fix ? ui.el("div", { text: "\uD83D\uDD27 " + it.fix, style: "font-size:0.78rem;color:#2f9e63;" }) : null,
          ui.row([
            ui.btn("\uD83D\uDCCB copy fix", function () { try { navigator.clipboard.writeText(it.fix || it.issue); A.snack("Copied."); } catch (e) { A.snack("Copy failed."); } }),
            ui.btn("\u2716 dismiss", function () { res.issues = res.issues.filter(function (x) { return x.id !== it.id; }); api.show(); })
          ])
        ]));
      });

      if (res && res.issues.length) {
        body.appendChild(ui.row([
          ui.btn("\uD83D\uDCCB copy all as notes", function () {
            var txt = res.issues.map(function (i) { return "- " + i.issue + (i.fix ? " (" + i.fix + ")" : ""); }).join("\n");
            try { navigator.clipboard.writeText(txt); A.snack("Copied " + res.issues.length + " note(s)."); } catch (e) { A.snack("Copy failed."); }
          })
        ]));
      }
    }
  });

  /* auto-run: silently, once the chosen number of new messages has accumulated since the last automatic scan */
  var linterSeenByThread = {};
  var linterRetryAtByThread = {};
  A._linterAutoState = { seen: linterSeenByThread, retryAt: linterRetryAtByThread };
  A.whenReady(function () {
    setInterval(async function () {
      try {
        if (document.hidden) return;
        if (A.pref.get("linterAuto", true) === false) return;
        if (window.activeThreadId == null) return;
        if (window.waIsBotReplyingNow && window.waIsBotReplyingNow()) return;
        if (continuityLinter.isOpen()) return;
        var t = await A.getThread(window.activeThreadId);
        if (!t) return;
        var every = Number(A.pref.get("linterScan", 30));
        if ([10, 20, 30, 50].indexOf(every) === -1) every = 30;
        var msgCount = null;
        try { msgCount = await window.db.messages.where("threadId").equals(t.id).count(); } catch (e) {}
        if (msgCount == null) return;
        var seen = linterSeenByThread[t.id];
        if (seen == null) {
          /* baseline: messages already present at the last scan (or right now, on first sight) */
          var lastTotal = null;
          try { var cl = A.threadData(t, "continuityLast", null); if (cl && typeof cl.totalMsgs === "number") lastTotal = cl.totalMsgs; } catch (e) {}
          seen = (lastTotal != null && lastTotal <= msgCount) ? lastTotal : msgCount;
          linterSeenByThread[t.id] = seen;
        }
        if (msgCount < seen) { linterSeenByThread[t.id] = msgCount; return; }
        if (msgCount - seen < every) return;
        if (linterRetryAtByThread[t.id] && Date.now() < linterRetryAtByThread[t.id]) return;
        var r = null;
        try { r = await runLinter(t, { scanCount: every }); }
        catch (err) { console.error("[aht] continuity auto-scan failed", err); }
        if (r && !r.error) {
          /* only advance the baseline after a successful scan, so a failure retries next tick (after back-off) */
          linterSeenByThread[t.id] = msgCount;
          delete linterRetryAtByThread[t.id];
          if (window.waLogDecision) { try { await window.waLogDecision(t.id, r.issues && r.issues.length ? ("Continuity check flagged " + r.issues.length + " possible issue(s)") : "Continuity check clear"); } catch (e) {} }
          if (continuityLinter.isOpen()) continuityLinter.refresh();
        } else {
          linterRetryAtByThread[t.id] = Date.now() + 60000;
        }
      } catch (e) { console.error("[aht] continuity auto-poll", e); }
    }, 6000);
  });

  /* ======================================================================= *
   * 3. Chat forking
   * ======================================================================= */
  async function createBranch(thread, uptoMessageId, name) {
    var msgs = await A.messages(thread.id);
    var cut = msgs.length - 1;
    for (var i = 0; i < msgs.length; i++) if (msgs[i].id === uptoMessageId) { cut = i; break; }
    var kept = msgs.slice(0, cut + 1);

    var clone = JSON.parse(JSON.stringify(thread));
    delete clone.id;
    clone.name = name || (thread.name + " \u2014 branch");
    clone.creationTime = Date.now();
    clone.lastMessageTime = kept.length ? (kept[kept.length - 1].creationTime || Date.now()) : Date.now();
    clone.lastViewTime = Date.now();
    if (!clone.customData) clone.customData = {};
    delete clone.customData.branches;
    clone.customData.branch = {
      parentThreadId: thread.id,
      parentMessageId: uptoMessageId,
      label: name || "",
      createdAt: Date.now()
    };
    /* Give the branch its OWN lorebook. Without this the branch and its parent shared one
       bookId, so editing lore in either silently changed the other. */
    var allThreads = [];
    try { allThreads = await window.db.threads.toArray(); } catch (e) {}
    var maxBook = -1;
    try {
      var lastLore = await window.db.lore.orderBy("bookId").last();
      if (lastLore && Number.isFinite(lastLore.bookId)) maxBook = lastLore.bookId;
    } catch (e) {}
    allThreads.forEach(function (t) { if (Number.isFinite(t.loreBookId)) maxBook = Math.max(maxBook, t.loreBookId); });
    var srcBook = thread.loreBookId;
    var newBook = maxBook + 1;
    clone.loreBookId = newBook;
    var newId = await window.db.threads.add(clone);

    if (srcBook != null) {
      try {
        var lore = await window.db.lore.where("bookId").equals(srcBook).toArray();
        for (var li = 0; li < lore.length; li++) {
          var lc = JSON.parse(JSON.stringify(lore[li]));
          delete lc.id; lc.bookId = newBook;
          await window.db.lore.add(lc);
        }
      } catch (e) { console.warn("[chatops] could not copy the lorebook for the branch:", e); }
    }

    var newMsgs = kept.map(function (m) {
      var c = JSON.parse(JSON.stringify(m));
      delete c.id; c.threadId = newId;
      return c;
    });
    if (newMsgs.length) await window.db.messages.bulkAdd(newMsgs);

    await A.patchThread(thread.id, function (cd) {
      if (!Array.isArray(cd.branches)) cd.branches = [];
      cd.branches.push({ threadId: newId, label: clone.name, at: Date.now() });
    });
    return newId;
  }
  /* The one canonical branch implementation — src/powerpack.js's per-message "Branch chat from
     here" and its old branch code both go through this, so there's a single behaviour (lorebook
     copied, provenance recorded). */
  A.createBranch = createBranch;

  var chatFork = A.panel("chat-fork", {
    header: "\uD83C\uDF74 Branch this chat",
    width: 620, height: 640,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("Fork the story at any message into a separate chat, so you can play out a different \u201cwhat if\u201d without losing the original. Everything up to (and including) the chosen message is copied into the new chat."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }

      var msgs = await A.messages(thread.id);
      if (!msgs.length) { body.appendChild(ui.el("div", { text: "This chat has no messages to branch from yet.", style: "opacity:0.8;" })); return; }

      var options = msgs.map(function (m, i) {
        return { value: String(m.id), label: (i + 1) + ". " + A.messageSpeaker(m) + " \u2014 " + A.messageText(m).replace(/\s+/g, " ").slice(0, 44) };
      });
      var forkSel = ui.select(options, String(msgs[msgs.length - 1].id), { style: "max-width:100%;width:100%;" });
      var nameInput = ui.input({ value: thread.name + " \u2014 what if", style: "flex:1 1 12rem;min-width:0;padding:0.28rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.85rem;" });
      body.appendChild(ui.card([
        ui.el("div", { text: "Branch from:", style: "font-size:0.8rem;opacity:0.75;margin-bottom:0.3rem;" }),
        forkSel,
        ui.el("div", { text: "Name of the new chat:", style: "font-size:0.8rem;opacity:0.75;margin:0.5rem 0 0.3rem;" }),
        nameInput
      ]));
      body.appendChild(ui.row([
        ui.btn("\uD83C\uDF74 create branch & open it", async function (e) {
          var btn = e.target, old = btn.textContent; btn.disabled = true; btn.textContent = "\u23F3 creating\u2026";
          try {
            var newId = await createBranch(thread, Number(forkSel.value), A.clean(nameInput.value));
            A.snack("Branch created \u2014 opening it.");
            if (window.showThread) await window.showThread(newId);
          } catch (err) { A.snack("Couldn't create the branch: " + ((err && err.message) || err)); }
          finally { btn.disabled = false; btn.textContent = old; }
        }, { primary: true })
      ]));

      /* branches of this chat */
      body.appendChild(ui.head("Branches of this chat"));
      var all = [];
      try { all = await window.db.threads.toArray(); } catch (e) {}
      var mine = all.filter(function (t) { return t.customData && t.customData.branch && t.customData.branch.parentThreadId === thread.id; });
      var parents = null;
      if (thread.customData && thread.customData.branch) {
        parents = all.filter(function (t) { return t.id === thread.customData.branch.parentThreadId; });
        body.appendChild(ui.card([
          ui.el("div", { text: "\u2191 This chat was branched from:", style: "font-size:0.8rem;opacity:0.75;" }),
          ui.row([
            ui.el("b", { text: parents.length ? parents[0].name : ("#" + thread.customData.branch.parentThreadId) }),
            ui.btn("\u2197 open parent", function () { if (parents.length && window.showThread) window.showThread(parents[0].id); })
          ]),
          thread.customData.branch.label ? ui.el("div", { text: "at: " + fmtDate(thread.customData.branch.createdAt), style: "font-size:0.74rem;opacity:0.7;" }) : null
        ]));
      }
      if (!mine.length) body.appendChild(ui.el("div", { text: "No branches from this chat yet.", style: "opacity:0.65;font-size:0.85rem;" }));
      mine.forEach(function (t) {
        body.appendChild(ui.row([
          ui.el("span", { text: t.name + " \u00b7 " + fmtDate(t.creationTime), style: "flex:1 1 auto;min-width:0;font-size:0.85rem;" }),
          ui.btn("\u2197 open", function () { if (window.showThread) window.showThread(t.id); }),
          ui.btn("\uD83D\uDDD1\uFE0F", async function (e) {
            var btn = e.target;
            if (!btn.dataset.armed) { btn.dataset.armed = "1"; btn.textContent = "\uD83D\uDDD1\uFE0F?"; setTimeout(function () { delete btn.dataset.armed; btn.textContent = "\uD83D\uDDD1\uFE0F"; }, 3000); return; }
            try {
              if (window.recycleBin && window.recycleBin.trashThread) await window.recycleBin.trashThread(t.id);
              else {
                try { await window.db.messages.where("threadId").equals(t.id).delete(); } catch (err) {}
                try { await window.db.threads.delete(t.id); } catch (err) {}
              }
            } catch (err) { A.snack("Couldn't delete that branch: " + ((err && err.message) || err)); return; }
            await A.patchThread(thread.id, function (cd) {
              if (Array.isArray(cd.branches)) cd.branches = cd.branches.filter(function (b) { return b.threadId !== t.id; });
            });
            api.show();
          }, { title: "Delete this branch" })
        ]));
      });
    }
  });

  /* ======================================================================= *
   * 4. Novelize export
   * ======================================================================= */
  function markdownFor(thread, msgs, opts) {
    var lines = [];
    lines.push("# " + (thread.name || "Untitled chat"), "");
    if (opts.notes) {
      var notes = [];
      var cd = thread.customData || {};
      var themeNotes = [];
      if (Array.isArray(cd.themes) && cd.themes.length) {
        cd.themes.forEach(function (e) { if (e && e.theme) themeNotes.push(e.theme + (e.note ? " \u2014 " + e.note : "")); });
      } else if (cd.theme && cd.theme.theme) themeNotes.push(cd.theme.theme + (cd.theme.note ? " \u2014 " + cd.theme.note : ""));
      if (themeNotes.length) notes.push("**Theme" + (themeNotes.length === 1 ? "" : "s") + ":** " + themeNotes.join("; "));
      if (cd.moods) {
        var mparts = [];
        Object.keys(cd.moods).forEach(function (k) {
          var v = cd.moods[k]; if (!v || !v.moods) return;
          mparts.push(v.moods.map(function (m) { return m.mood + "(" + m.intensity + ")"; }).join(" + "));
        });
        if (mparts.length) notes.push("**Moods:** " + mparts.join("; "));
      }
      if (cd.beats && cd.beats.items && cd.beats.items.length) {
        notes.push("**Story beats:** " + cd.beats.items.map(function (b) { return (b.done ? "\u2714 " : "\u25CB ") + b.text; }).join(" \u00b7 "));
      }
      if (cd.constants && cd.constants.items && cd.constants.items.length) {
        notes.push("**Story constants:** " + cd.constants.items.map(function (x) { return x.text; }).join(" \u00B7 "));
      }
      if (notes.length) { lines.push("---", notes.join("  \n"), "---", ""); }
    }
    var lastSpeaker = null;
    msgs.forEach(function (m) {
      var speaker = A.messageSpeaker(m);
      var text = A.multiline(A.messageText(m));
      if (!text) return;
      if (opts.headings && speaker !== lastSpeaker) { lines.push("", "### " + speaker, ""); lastSpeaker = speaker; }
      else if (!opts.headings) { lines.push("**" + speaker + "**", ""); }
      lines.push(text, "");
    });
    return lines.join("\n");
  }
  function htmlFor(thread, md) {
    var body;
    try { body = window.marked ? window.marked.parse(md) : ("<pre>" + A.esc(md) + "</pre>"); }
    catch (e) { body = "<pre>" + A.esc(md) + "</pre>"; }
    try { if (window.DOMPurify) body = window.DOMPurify.sanitize(body); } catch (e) {}
    return "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>" + A.esc(thread.name || "Story") + "</title>" +
      "<style>body{max-width:42rem;margin:2rem auto;padding:0 1rem;font-family:Georgia,serif;line-height:1.6;color:#222;background:#faf8f4;}h1{font-size:1.7rem;}h3{margin-top:1.6rem;color:#555;}hr{border:0;border-top:1px solid #ddd;}</style>" +
      "</head><body>" + body + "</body></html>";
  }

  var novelizeExport = A.panel("novelize-export", {
    header: "\uD83D\uDCD6 Export as a story",
    width: 620, height: 640,
    build: async function (body, api) {
      var thread = await A.activeThread();
      body.appendChild(ui.hint("Turn this chat into a readable story file \u2014 Markdown (for editing/sharing) or a self-contained HTML page (for reading/printing). Your theme, moods and beats can be included as a notes block at the top."));
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }
      var msgs = await A.messages(thread.id);
      if (!msgs.length) { body.appendChild(ui.el("div", { text: "This chat has no messages to export yet.", style: "opacity:0.8;" })); return; }

      var includeNotes = ui.el("input", { type: "checkbox" }); includeNotes.checked = true;
      var useHeadings = ui.el("input", { type: "checkbox" }); useHeadings.checked = true;
      body.appendChild(ui.el("label", { style: "display:flex;gap:0.4rem;align-items:center;font-size:0.85rem;margin-bottom:0.3rem;" }, [includeNotes, "include theme / moods / beats as a notes block"]));
      body.appendChild(ui.el("label", { style: "display:flex;gap:0.4rem;align-items:center;font-size:0.85rem;margin-bottom:0.5rem;" }, [useHeadings, "group consecutive lines under a heading per speaker"]));

      var preview = ui.el("pre", { style: "white-space:pre-wrap;word-break:break-word;font-size:0.7rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:16rem;overflow:auto;margin:0.4rem 0;" });
      function current() { return markdownFor(thread, msgs, { notes: includeNotes.checked, headings: useHeadings.checked }); }
      function refresh() { preview.textContent = current().slice(0, 4000); }
      includeNotes.addEventListener("change", refresh);
      useHeadings.addEventListener("change", refresh);
      refresh();

      var base = A.clean(thread.name || "story").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "story";
      body.appendChild(ui.row([
        ui.btn("\u2B07\uFE0F download .md", function () { A.download(current(), base + ".md"); }),
        ui.btn("\u2B07\uFE0F download .html", function () { A.download(htmlFor(thread, current()), base + ".html"); }),
        ui.btn("\uD83D\uDCCB copy markdown", function () { try { navigator.clipboard.writeText(current()); A.snack("Copied."); } catch (e) { A.snack("Copy failed."); } })
      ]));
      body.appendChild(ui.head("Preview"));
      body.appendChild(preview);
      body.appendChild(ui.el("div", { text: msgs.length + " messages \u00b7 " + current().length.toLocaleString() + " characters of markdown", style: "font-size:0.74rem;opacity:0.7;" }));
    }
  });

  /* ======================================================================= *
   * 5. Global search
   * ======================================================================= */
  async function flashMessage(threadId, messageId) {
    if (window.showThread) { try { await window.showThread(threadId); } catch (e) {} }
    for (var i = 0; i < 40; i++) {
      var el = document.querySelector('.message[data-id="' + messageId + '"]');
      if (el) {
        try { el.scrollIntoView({ block: "center" }); } catch (e) { try { window.scrollTo(0, el.offsetTop - 120); } catch (e2) {} }
        var old = el.style.boxShadow;
        el.style.transition = "box-shadow .25s";
        el.style.boxShadow = "0 0 0 3px #d8478c";
        setTimeout(function () { el.style.boxShadow = old || "none"; }, 2200);
        return true;
      }
      await new Promise(function (r) { setTimeout(r, 200); });
    }
    return false;
  }

  var globalSearch = A.panel("global-search", {
    header: "\uD83D\uDD0E Search everything",
    width: 700, height: 680,
    build: async function (body, api) {
      body.appendChild(ui.hint("Full-text search across every chat's messages, plus your chats and characters. Click a result to jump straight to it."));

      var inp = ui.input({ placeholder: "search all chats, messages and characters\u2026", style: "flex:1 1 14rem;min-width:0;padding:0.35rem 0.5rem;border:1px solid var(--sel-border,lightgrey);border-radius:3px;background:var(--sel-bg,transparent);color:var(--sel-fg,inherit);font-size:0.9rem;" });
      var scopeSel = ui.select([{ value: "all", label: "everything" }, { value: "messages", label: "messages only" }, { value: "chats", label: "chats only" }, { value: "characters", label: "characters only" }], A.pref.get("searchScope", "all"));
      scopeSel.addEventListener("change", function () { A.pref.set("searchScope", scopeSel.value); });
      var results = ui.el("div", { style: "margin-top:0.5rem;" });
      var status = ui.el("div", { style: "font-size:0.76rem;opacity:0.7;margin:0.3rem 0;" });
      var aiRow = ui.el("div", { style: "margin:0.3rem 0;" });

      async function doSearch() {
        var q = A.clean(inp.value);
        results.innerHTML = "";
        aiRow.innerHTML = "";
        if (q.length < 2) { status.textContent = "Type at least 2 characters."; return; }
        status.textContent = "\u23F3 searching\u2026";
        var scope = scopeSel.value;
        var found = [];

        if (scope === "all" || scope === "chats") {
          try {
            var threads = await window.db.threads.toArray();
            threads.forEach(function (t) {
              if (String(t.name || "").toLowerCase().indexOf(q.toLowerCase()) !== -1) found.push({ kind: "chat", threadId: t.id, title: t.name, sub: "chat \u00b7 " + fmtDate(t.lastMessageTime || t.creationTime) });
            });
          } catch (e) {}
        }
        if (scope === "all" || scope === "characters") {
          try {
            var chars = await A.characters();
            chars.forEach(function (c) {
              var hay = (c.name + " " + (c.roleInstruction || "") + " " + (c.description || "")).toLowerCase();
              if (hay.indexOf(q.toLowerCase()) !== -1) found.push({ kind: "character", characterId: c.id, title: c.name, sub: "character \u00b7 " + snippet(c.roleInstruction || c.description || "", q) });
            });
          } catch (e) {}
        }
        if (scope === "all" || scope === "messages") {
          var all = [];
          try { all = await window.db.messages.toArray(); } catch (e) {}
          var tmap = {};
          try { (await window.db.threads.toArray()).forEach(function (t) { tmap[t.id] = t; }); } catch (e) {}
          var lq = q.toLowerCase();
          for (var i = all.length - 1; i >= 0 && found.length < 400; i--) {
            var m = all[i];
            var text = A.messageText(m);
            if (text.toLowerCase().indexOf(lq) === -1) continue;
            var t = tmap[m.threadId];
            found.push({ kind: "message", threadId: m.threadId, messageId: m.id, title: (t ? t.name : "chat") + " \u2014 " + A.messageSpeaker(m), sub: snippet(text, q) });
          }
        }
        status.textContent = found.length + " result(s)" + (found.length >= 400 ? " (showing first 400)" : "");
        if (!found.length) { results.appendChild(ui.el("div", { text: "No matches.", style: "opacity:0.7;font-size:0.85rem;" })); return; }

        found.slice(0, 120).forEach(function (r) {
          var b = ui.el("button", { type: "button", style: "display:block;width:100%;text-align:left;border:1px solid var(--border-color,#ccc);background:transparent;color:inherit;border-radius:8px;padding:0.4rem 0.5rem;margin-bottom:0.35rem;cursor:pointer;font-family:inherit;" });
          b.appendChild(ui.el("div", { text: r.title, style: "font-size:0.85rem;font-weight:bold;" }));
          b.appendChild(ui.el("div", { text: r.sub, style: "font-size:0.76rem;opacity:0.75;" }));
          b.addEventListener("click", function () {
            if (r.kind === "chat") { if (window.showThread) { window.showThread(r.threadId); } globalSearch.hide(); }
            else if (r.kind === "character") { if (window.cuOpenOrStartChat) window.cuOpenOrStartChat(r.characterId); globalSearch.hide(); }
            else { flashMessage(r.threadId, r.messageId); globalSearch.hide(); }
          });
          results.appendChild(b);
        });
        if (found.length > 120) results.appendChild(ui.el("div", { text: "\u2026and " + (found.length - 120) + " more. Narrow your search for the rest.", style: "font-size:0.76rem;opacity:0.7;" }));

        var msgHits = found.filter(function (r) { return r.kind === "message"; });
        if (msgHits.length > 3) {
          aiRow.appendChild(ui.btn("\u2728 AI: which of these matter?", async function (e) {
            var btn = e.target, old = btn.textContent; btn.disabled = true; btn.textContent = "\u23F3 reading\u2026";
            try {
              var cand = msgHits.slice(0, 20).map(function (r, i) { return (i + 1) + ". [" + r.title + "] " + r.sub; }).join("\n");
              var out = await A.ai("A user searched their chat history for: \"" + q + "\"\n\nCandidate matches:\n" + cand +
                "\n\n>>> TASK: Choose the up-to-5 matches that best answer what the user is looking for. Reply with one line per pick in the format \"PICK: <number> | <one-line reason>\". If none are really relevant, reply with exactly: NONE.", { maxTokens: 200 });
              var picks = [];
              out.split(/\n+/).forEach(function (line) {
                var m = /^\s*PICK\s*:\s*(\d+)\s*\|\s*(.+)$/i.exec(line);
                if (!m) return;
                var idx = Number(m[1]) - 1;
                if (msgHits[idx]) picks.push({ r: msgHits[idx], why: A.clean(m[2]) });
              });
              results.innerHTML = "";
              if (!picks.length) { results.appendChild(ui.el("div", { text: "The AI didn't find a strong match.", style: "opacity:0.7;font-size:0.85rem;" })); return; }
              results.appendChild(ui.el("div", { text: "AI picks:", style: "font-size:0.78rem;font-weight:bold;opacity:0.75;margin:0.3rem 0;" }));
              picks.forEach(function (p) {
                var b = ui.el("button", { type: "button", style: "display:block;width:100%;text-align:left;border:1px solid var(--border-color,#ccc);background:rgba(142,92,217,0.10);color:inherit;border-radius:8px;padding:0.4rem 0.5rem;margin-bottom:0.35rem;cursor:pointer;font-family:inherit;" });
                b.appendChild(ui.el("div", { text: p.r.title, style: "font-size:0.85rem;font-weight:bold;" }));
                b.appendChild(ui.el("div", { text: p.r.sub, style: "font-size:0.76rem;opacity:0.75;" }));
                b.appendChild(ui.el("div", { text: "\u2192 " + p.why, style: "font-size:0.76rem;color:#8e5cd9;" }));
                b.addEventListener("click", function () { flashMessage(p.r.threadId, p.r.messageId); globalSearch.hide(); });
                results.appendChild(b);
              });
            } catch (err) { A.snack("AI search failed: " + ((err && err.message) || err)); }
            finally { btn.disabled = false; btn.textContent = old; }
          }));
        }
      }

      var debounce = null;
      inp.addEventListener("input", function () { clearTimeout(debounce); debounce = setTimeout(doSearch, 260); });
      inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { clearTimeout(debounce); doSearch(); } });
      body.appendChild(ui.row([inp, scopeSel]));
      body.appendChild(status);
      body.appendChild(aiRow);
      body.appendChild(results);
      try { inp.focus(); } catch (e) {}
    }
  });

  /* ======================================================================= *
   * prompt provider (timeline)
   * ======================================================================= */


  A.addPromptProvider("timeline", 80, async function (thread) {
    var tl = timelineOf(thread);
    var items = (tl && tl.items || []).filter(function (i) { return i && A.clean(i.text); });
    if (!items.length) return null;
    return "<ignore_this_if_irrelevant>\n" +
      "STORY TIMELINE (canon chronology of what has already happened in this story \u2014 keep it consistent, never contradict it, never mention this note):\n" +
      items.map(function (i) { var w = A.clean(i.when || ""); return "- " + (w ? "(" + w + ") " : "") + A.clean(i.text); }).join("\n") + "\n</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * actions
   * ======================================================================= */
  A.registerActions([
    { id: "continuity-linter", ico: "🧪", label: "Continuity linter — catch contradictions", group: "Story tools", needsThread: true, keywords: "continuity linter check contradictions consistency mistakes errors canon verify", run: function () { A.showPanel("continuity-linter"); } }
  ]);
})();
