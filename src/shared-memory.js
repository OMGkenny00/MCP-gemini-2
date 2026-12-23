/* ============================================================================
   shared-memory — cross-thread shared journal ("shared memory").

   Links TWO chats (two different characters in two different threads) so
   they share ONE separate journal. Either side can add / edit / delete /
   clear entries, and every mutation is mirrored to the peer thread, so
   memories acquired from either thread persist back and forth as long as
   the link is ON on both sides.

   Deliberately SEPARATE from each chat's own long-term memory system
   (memoriesEndingHere): the shared journal is its own store, framed in the
   prompt as a third-party record both characters keep together — never a
   duplicate of native memories. Importing native memories is a ONE-TIME
   copy into the journal, never a live mirror.

   Storage: thread.customData.sharedMemory (mirrored on both threads):
     { enabled, peerThreadId, peerThreadName, peerCharacterName,
       entries: [{id, text, createdAt, originThreadId}], updatedAt }

   AI: an `aht` prompt provider ("sharedMemory", order 72) injects the
   entries when the story-tools master is ON, the block is enabled, a link
   exists, the link is enabled on BOTH sides, and entries are non-empty;
   otherwise it returns null (prefix-cache friendly). Caps: 40 entries /
   6000 chars, oldest dropped.

   Public API: window.aht.sharedMemory { blank, getLink, setLink, unlink,
   setEnabled, listEntries, addEntry, updateEntry, deleteEntry, clearEntries,
   nativeMemories, importNative, buildBlock, providerBlock, openPanel,
   ENTRY_MAX, MAX_ENTRIES, MAX_CHARS }.
   ========================================================================== */
(function () {
  "use strict";
  if (window.__smInstalled) return;
  window.__smInstalled = true;
  var A = window.aht;
  if (!A) { console.error("[shared-memory] window.aht missing — ahtools-core.js must load first"); return; }
  var ui = A.ui;

  var ENTRY_MAX = 500;   // chars per entry
  var MAX_ENTRIES = 40;  // entries kept per link
  var MAX_CHARS = 6000;  // total chars injected into the prompt

  function newId() {
    try {
      if (window.crypto && window.crypto.getRandomValues) {
        var a = new Uint32Array(2);
        window.crypto.getRandomValues(a);
        return "sm" + (a[0].toString(36) + a[1].toString(36)).replace(/[^a-z0-9]/g, "");
      }
    } catch (e) {}
    return "sm" + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  }
  function cleanText(v) {
    return String(v == null ? "" : v).replace(/\r/g, "").trim().slice(0, ENTRY_MAX);
  }
  function norm(v) {
    return String(v == null ? "" : v).toLowerCase().replace(/\s+/g, " ").trim();
  }
  function clone(o) {
    try { return JSON.parse(JSON.stringify(o)); } catch (e) { return o; }
  }

  /* ------------------------------------------------------------ data model */

  function blank() {
    return { enabled: false, peerThreadId: null, peerThreadName: "", peerCharacterName: "", entries: [], updatedAt: 0 };
  }

  /* Normalized link view of a thread (never mutates). */
  function getLink(thread) {
    var d = blank();
    try {
      var raw = thread && thread.customData && thread.customData.sharedMemory;
      if (!raw || typeof raw !== "object") return d;
      d.enabled = raw.enabled === true;
      d.peerThreadId = (raw.peerThreadId == null) ? null : raw.peerThreadId;
      d.peerThreadName = String(raw.peerThreadName || "");
      d.peerCharacterName = String(raw.peerCharacterName || "");
      d.updatedAt = Number(raw.updatedAt) || 0;
      d.entries = sanitizeEntries(raw.entries);
    } catch (e) {}
    return d;
  }

  /* Clean anything plausibly hand- or AI-made into an entry array. */
  function sanitizeEntries(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || typeof e !== "object") continue;
      var text = cleanText(e.text);
      if (!text) continue;
      out.push({
        id: (typeof e.id === "string" && e.id.trim()) ? e.id.trim().slice(0, 64) : newId(),
        text: text,
        createdAt: Number(e.createdAt) || 0,
        originThreadId: (e.originThreadId == null) ? null : e.originThreadId
      });
    }
    return out;
  }

  function listEntries(thread) {
    return getLink(thread).entries;
  }

  async function charNameFor(thread) {
    try {
      if (thread && thread.characterId != null && window.db) {
        var c = await window.db.characters.get(thread.characterId);
        if (c && c.name) return String(c.name);
      }
    } catch (e) {}
    return "";
  }

  /* Write `data` to the local thread and mirror it to the peer (last writer
     wins). The peer's copy names THIS side as its peer. Entries are kept on
     both sides even when the peer thread is gone (then only the local side
     is written). */
  async function writeBoth(threadId, data) {
    data = clone(data);
    data.entries = sanitizeEntries(data.entries);
    // Oldest-first; drop the oldest beyond the cap.
    data.entries.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
    while (data.entries.length > MAX_ENTRIES) data.entries.shift();
    data.updatedAt = Date.now();
    await A.patchThread(threadId, function (cd) { cd.sharedMemory = clone(data); });
    var peerId = data.peerThreadId;
    if (peerId != null && peerId !== threadId) {
      var peer = null, local = null;
      try { peer = await A.getThread(peerId); } catch (e) {}
      if (peer) {
        try { local = await A.getThread(threadId); } catch (e) {}
        var mirrored = clone(data);
        mirrored.peerThreadId = threadId;
        try {
          mirrored.peerThreadName = String((local && local.name) || "chat");
          mirrored.peerCharacterName = await charNameFor(local);
        } catch (e) {}
        await A.patchThread(peerId, function (cd) { cd.sharedMemory = mirrored; });
      }
    }
    return getLink(await A.getThread(threadId));
  }

  /* Link two threads (union-merge entries by id, enable on both sides). */
  async function setLink(threadId, peerThreadId) {
    var local = await A.getThread(threadId);
    var peer = await A.getThread(peerThreadId);
    if (!local) throw new Error("Chat not found.");
    if (!peer) throw new Error("The other chat was not found.");
    var a = getLink(local), b = getLink(peer);
    var seen = {}, merged = [];
    a.entries.concat(b.entries).forEach(function (e) {
      if (seen[e.id]) return;
      seen[e.id] = true;
      merged.push(e);
    });
    var data = {
      enabled: true,
      peerThreadId: peerThreadId,
      peerThreadName: String(peer.name || "chat"),
      peerCharacterName: await charNameFor(peer),
      entries: merged,
      updatedAt: Date.now()
    };
    await writeBoth(threadId, data);
    // Automatic: seed the journal with each side's recent native memories
    // (one-shot, deduped) so the shared context is populated immediately.
    try { await importNative(threadId, "mine"); } catch (e) {}
    try { await importNative(threadId, "peer"); } catch (e) {}
    return getLink(await A.getThread(threadId));
  }

  /* Unlink: clears the link on both sides but KEEPS the entries on each. */
  async function unlink(threadId) {
    var local = await A.getThread(threadId);
    if (!local) return null;
    var link = getLink(local);
    var peerId = link.peerThreadId;
    var keepLocal = { enabled: false, peerThreadId: null, peerThreadName: "", peerCharacterName: "", entries: link.entries, updatedAt: Date.now() };
    await A.patchThread(threadId, function (cd) { cd.sharedMemory = clone(keepLocal); });
    if (peerId != null && peerId !== threadId) {
      var peer = null;
      try { peer = await A.getThread(peerId); } catch (e) {}
      if (peer) {
        var pl = getLink(peer);
        var keepPeer = { enabled: false, peerThreadId: null, peerThreadName: "", peerCharacterName: "", entries: pl.entries.length ? pl.entries : link.entries, updatedAt: Date.now() };
        await A.patchThread(peerId, function (cd) { cd.sharedMemory = clone(keepPeer); });
      }
    }
    return getLink(await A.getThread(threadId));
  }

  async function setEnabled(threadId, on) {
    var local = await A.getThread(threadId);
    if (!local) return null;
    var link = getLink(local);
    link.enabled = on === true;
    return writeBoth(threadId, link);
  }

  async function mutateEntries(threadId, fn) {
    var local = await A.getThread(threadId);
    if (!local) throw new Error("Chat not found.");
    var link = getLink(local);
    var entries = sanitizeEntries(link.entries);
    var res = fn(entries) || entries;
    link.entries = sanitizeEntries(res);
    return writeBoth(threadId, link);
  }

  async function addEntry(threadId, text) {
    text = cleanText(text);
    if (!text) throw new Error("Write something first.");
    return mutateEntries(threadId, function (entries) {
      entries.push({ id: newId(), text: text, createdAt: Date.now(), originThreadId: threadId });
      return entries;
    });
  }

  async function updateEntry(threadId, id, text) {
    text = cleanText(text);
    if (!text) throw new Error("Write something first.");
    var found = false;
    var out = await mutateEntries(threadId, function (entries) {
      return entries.map(function (e) {
        if (e.id === id) { found = true; return { id: e.id, text: text, createdAt: e.createdAt, originThreadId: e.originThreadId }; }
        return e;
      });
    });
    if (!found) throw new Error("That entry is gone — the list changed underneath.");
    return out;
  }

  async function deleteEntry(threadId, id) {
    return mutateEntries(threadId, function (entries) {
      return entries.filter(function (e) { return e.id !== id; });
    });
  }

  async function clearEntries(threadId) {
    return mutateEntries(threadId, function () { return []; });
  }

  /* ------------------------------------------------- native memory import */

  /* Up to `limit` most recent native memory texts of a thread (chronological).
     Read-only: walks that thread's own messages' memoriesEndingHere — the
     same shape index.html's reply path assembles (an object keyed by level,
     each value an array of {text, embedding}). */
  async function nativeMemories(threadId, limit) {
    limit = Math.max(1, Math.min(50, Number(limit) || 15));
    var out = [];
    try {
      var msgs = await A.messages(threadId);
      for (var i = msgs.length - 1; i >= 0 && out.length < limit; i--) {
        var m = msgs[i] || {};
        var mems = m.memoriesEndingHere || {};
        var levels = Object.keys(mems);
        for (var li = levels.length - 1; li >= 0 && out.length < limit; li--) {
          var arr = mems[levels[li]] || [];
          for (var k = arr.length - 1; k >= 0 && out.length < limit; k--) {
            var t = cleanText(arr[k] && arr[k].text);
            if (t) out.push(t);
          }
        }
      }
    } catch (e) { console.error("[shared-memory] native read", e); }
    return out.reverse();
  }

  /* One-shot copy of native memory texts into the shared journal (deduped
     against existing entries by normalized text). `which` is "mine" (this
     thread) or "peer" (the linked thread). Returns the number added. */
  async function importNative(threadId, which) {
    var local = await A.getThread(threadId);
    if (!local) throw new Error("Chat not found.");
    var link = getLink(local);
    var srcId = which === "peer" ? link.peerThreadId : threadId;
    if (srcId == null) throw new Error(which === "peer" ? "Link a chat first." : "Chat not found.");
    var texts = await nativeMemories(srcId, 15);
    if (!texts.length) return 0;
    var have = {};
    link.entries.forEach(function (e) { have[norm(e.text)] = true; });
    var fresh = [];
    texts.forEach(function (t) {
      if (have[norm(t)]) return;
      have[norm(t)] = true;
      fresh.push({ id: newId(), text: t, createdAt: Date.now(), originThreadId: srcId });
    });
    if (!fresh.length) return 0;
    await mutateEntries(threadId, function (entries) { return entries.concat(fresh); });
    return fresh.length;
  }

  /* --------------------------------------------------------------- AI block */

  /* Pure block builder (db-free, so tests can call it directly). */
  function buildBlock(ownName, peerName, entries) {
    entries = sanitizeEntries(entries);
    if (!entries.length) return null;
    entries.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
    var capped = entries.slice();
    while (capped.length > MAX_ENTRIES) capped.shift();
    var total = 0, lines = [];
    for (var i = capped.length - 1; i >= 0; i--) {
      var t = capped[i].text;
      if (total + t.length > MAX_CHARS && lines.length) break;
      total += t.length;
      lines.unshift("- " + t);
    }
    if (!lines.length) lines = ["- " + capped[capped.length - 1].text];
    var who = String(ownName || "this character") + " and " + String(peerName || "the linked character");
    return "<ignore_this_if_irrelevant>\n" +
      "SHARED MEMORIES (a separate journal that " + who + " keep together across their two chats — treat it as a third-party record both characters remember, not as either chat's own long-term memory):\n" +
      lines.join("\n") + "\n" +
      "</ignore_this_if_irrelevant>\n";
  }

  async function providerBlock(thread) {
    try {
      if (!thread) return null;
      var link = getLink(thread);
      if (link.peerThreadId == null) return null;
      if (!link.enabled) return null;
      if (!link.entries.length) return null;
      // The peer side must still have the link ON; a deleted peer thread
      // can't object, so its entries still apply (labelled honestly).
      var peer = null;
      try { peer = await A.getThread(link.peerThreadId); } catch (e) {}
      var peerName = link.peerCharacterName || link.peerThreadName || "the linked chat";
      if (peer) {
        var pl = getLink(peer);
        if (pl.peerThreadId === thread.id && !pl.enabled) return null;
        if (!link.peerCharacterName && !link.peerThreadName) peerName = "the linked chat";
      } else {
        peerName += " (thread not found)";
      }
      var ownName = await charNameFor(thread);
      return buildBlock(ownName, peerName, link.entries);
    } catch (e) { console.error("[shared-memory] prompt block:", e); return null; }
  }

  /* ----------------------------------------------------------------- panel */

  function snack(msg) {
    try {
      if (window.cuSnack) { window.cuSnack(msg); return; }
      if (window.showTopNotification) { window.showTopNotification(msg); return; }
    } catch (e) {}
    try { console.log("[shared-memory]", msg); } catch (e2) {}
  }

  async function threadChoices(exceptId) {
    var out = [];
    try {
      var threads = await window.db.threads.toArray();
      var byId = {};
      try {
        ((await A.characters()) || []).forEach(function (c) { if (c) byId[c.id] = c.name; });
      } catch (e) {}
      threads.forEach(function (t) {
        if (!t || t.id === exceptId) return;
        var cn = byId[t.characterId] || "";
        var tn = String(t.name || "chat");
        out.push({ id: t.id, label: (cn ? cn + " — " : "") + tn });
      });
      out.sort(function (a, b) { return String(a.label).localeCompare(String(b.label)); });
    } catch (e) {}
    return out;
  }

  var panel = A.panel("shared-memory", {
    header: "🧠 Shared memory — link chats",
    width: 620, height: 700,
    build: async function (body, api) {
      var thread = await A.activeThread();
      if (!thread) { body.appendChild(ui.el("div", { text: "Open a chat first.", style: "opacity:0.8;" })); return; }
      thread = await A.getThread(thread.id) || thread;
      var link = getLink(thread);
      var ownName = await charNameFor(thread);

      body.appendChild(ui.hint("Link this chat with another character's chat so the two share ONE journal. Either side can add to it, and everything syncs both ways while the link is ON. This journal is separate from each chat's own long-term memory — nothing here is duplicated into it."));

      /* ---- status card ---- */
      (function () {
        var peerLabel = link.peerThreadId == null
          ? "Not linked."
          : ("Linked with " + (link.peerCharacterName || link.peerThreadName || "the other chat") +
             (link.peerThreadName ? " (" + link.peerThreadName + ")" : "") + ".");
        var kids = [
          ui.row([
            ui.el("b", { text: "Link status", style: "flex:1 1 auto;min-width:0;font-size:0.86rem;" }),
            ui.el("span", { text: link.peerThreadId == null ? "OFF" : (link.enabled ? "ON" : "PAUSED"), style: "font-size:0.72rem;opacity:0.65;" })
          ]),
          ui.el("div", { text: peerLabel, style: "font-size:0.84rem;margin:0.25rem 0;" })
        ];
        if (link.peerThreadId != null) {
          var armed = null;
          kids.push(ui.row([
            ui.check("Shared journal ON (both chats remember it)", link.enabled, async function (v) {
              try { await setEnabled(thread.id, v); snack(v ? "Shared memory ON — both chats remember it." : "Shared memory paused — nothing is sent either way."); }
              catch (e) { snack("Couldn't save: " + ((e && e.message) || e)); }
              api.show();
            }),
            ui.btn("⛓ unlink", function (btnOrEvt, btn) {
              var b = btn || (btnOrEvt && btnOrEvt.target) || null;
              if (!armed) {
                armed = true;
                if (b) b.textContent = "⛓ click again to unlink (entries stay on both sides)";
                setTimeout(function () { armed = false; if (b && b.isConnected) b.textContent = "⛓ unlink"; }, 4000);
                return;
              }
              unlink(thread.id).then(function () { snack("Unlinked — each side keeps its entries."); api.show(); })
                .catch(function (e) { snack("Couldn't unlink: " + ((e && e.message) || e)); });
            })
          ]));
        }
        body.appendChild(ui.card(kids));
      })();

      /* ---- link setup ---- */
      if (link.peerThreadId == null) {
        var choices = await threadChoices(thread.id);
        var selWrap = ui.el("div", {});
        if (!choices.length) {
          selWrap.appendChild(ui.el("div", { text: "No other chats yet — start a second chat first, then link it here.", style: "font-size:0.84rem;opacity:0.75;" }));
        } else {
          var sel = ui.select(choices.map(function (c) { return { value: c.id, label: c.label }; }), choices[0].id, { style: "width:100%;box-sizing:border-box;" });
          var armedLink = false;
          var linkBtn = ui.btn("🔗 link chats", async function () {
            if (!choices.length) return;
            var peerId = sel.value;
            if (peerId == null || peerId === "") return;
            if (link.peerThreadId != null && !armedLink) {
              armedLink = true;
              linkBtn.textContent = "🔗 click again to replace the current link";
              setTimeout(function () { armedLink = false; if (linkBtn.isConnected) linkBtn.textContent = "🔗 link chats"; }, 4000);
              return;
            }
            linkBtn.disabled = true;
            try {
              await setLink(thread.id, (typeof peerId === "string" && /^\d+$/.test(peerId)) ? Number(peerId) : peerId);
              snack("Chats linked — the shared journal is ON.");
            } catch (e) { snack("Couldn't link: " + ((e && e.message) || e)); }
            api.show();
          }, { primary: true });
          selWrap.appendChild(ui.el("div", { text: "Link with:", style: "font-size:0.78rem;opacity:0.75;margin-bottom:0.25rem;" }));
          selWrap.appendChild(sel);
          selWrap.appendChild(ui.el("div", { style: "height:0.4rem;" }));
          selWrap.appendChild(linkBtn);
        }
        body.appendChild(ui.card([ui.el("b", { text: "🔗 Link another chat", style: "font-size:0.86rem;" }), selWrap]));
      }

      /* ---- entries editor ---- */
      (function () {
        var kids = [
          ui.row([
            ui.el("b", { text: "📝 Shared entries (" + link.entries.length + ")", style: "flex:1 1 auto;min-width:0;font-size:0.86rem;" })
          ])
        ];
        var ta = ui.textarea({ rows: "2", placeholder: "Add a memory both characters share… (e.g. how they met, a promise they made)" });
        var addBtn = ui.btn("➕ add", async function () {
          var t = ta.value;
          addBtn.disabled = true;
          try {
            await addEntry(thread.id, t);
            snack("Added to the shared journal (synced to both chats).");
          } catch (e) { snack("Couldn't add: " + ((e && e.message) || e)); addBtn.disabled = false; return; }
          api.show();
        }, { primary: true });
        kids.push(ta);
        kids.push(ui.row([addBtn]));

        var sorted = link.entries.slice().sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
        if (!sorted.length) {
          kids.push(ui.el("div", { text: "Nothing shared yet.", style: "font-size:0.82rem;opacity:0.7;margin-top:0.3rem;" }));
        }
        sorted.forEach(function (e) {
          var origin = e.originThreadId === thread.id ? "this chat" : "linked chat";
          var row = ui.el("div", { style: "border-top:1px solid var(--border-color,#ccc);padding:0.4rem 0;margin-top:0.4rem;" });
          var txt = ui.el("div", { text: e.text, style: "font-size:0.84rem;white-space:pre-wrap;word-break:break-word;" });
          var meta = ui.el("div", { text: "from " + origin, style: "font-size:0.7rem;opacity:0.6;margin:0.15rem 0;" });
          var btns = ui.row([]);
          var editBtn = ui.btn("✏️ edit", function () {
            row.innerHTML = "";
            var eta = ui.textarea({ rows: "3", value: e.text });
            var save = ui.btn("💾 save", async function () {
              save.disabled = true;
              try { await updateEntry(thread.id, e.id, eta.value); snack("Saved (synced to both chats)."); }
              catch (err) { snack("Couldn't save: " + ((err && err.message) || err)); save.disabled = false; return; }
              api.show();
            }, { primary: true });
            var cancel = ui.btn("cancel", function () { api.show(); });
            row.appendChild(eta);
            row.appendChild(ui.row([save, cancel]));
          });
          var delBtn = ui.btn("🗑", async function () {
            delBtn.disabled = true;
            try { await deleteEntry(thread.id, e.id); snack("Deleted (synced to both chats)."); }
            catch (err) { snack("Couldn't delete: " + ((err && err.message) || err)); delBtn.disabled = false; return; }
            api.show();
          });
          delBtn.title = "Delete this entry (both chats)";
          btns.appendChild(editBtn);
          btns.appendChild(delBtn);
          row.appendChild(txt);
          row.appendChild(meta);
          row.appendChild(btns);
          kids.push(row);
        });

        if (sorted.length) {
          var armedClear = false;
          var clearBtn = ui.btn("🧹 clear all", async function () {
            if (!armedClear) {
              armedClear = true;
              clearBtn.textContent = "🧹 click again to delete ALL shared entries (both chats)";
              setTimeout(function () { armedClear = false; if (clearBtn.isConnected) clearBtn.textContent = "🧹 clear all"; }, 4000);
              return;
            }
            try { await clearEntries(thread.id); snack("Shared journal cleared on both sides."); }
            catch (e) { snack("Couldn't clear: " + ((e && e.message) || e)); return; }
            api.show();
          });
          kids.push(ui.el("div", { style: "height:0.35rem;" }));
          kids.push(ui.row([clearBtn]));
        }
        body.appendChild(ui.card(kids));
      })();

      /* ---- one-shot native import ---- */
      (function () {
        var mineBtn = ui.btn("⤓ import up to 15 recent memories from this chat", async function () {
          mineBtn.disabled = true;
          try {
            var n = await importNative(thread.id, "mine");
            snack(n ? ("Imported " + n + " memor" + (n === 1 ? "y" : "ies") + " (synced to both chats).") : "Nothing new to import — the rest are already in the journal.");
          } catch (e) { snack("Couldn't import: " + ((e && e.message) || e)); }
          api.show();
        });
        var kids = [ui.el("b", { text: "⤓ One-shot import from long-term memory", style: "font-size:0.86rem;" }),
          ui.el("div", { text: "Copies recent native memories into the shared journal once (skips ones already there). Never a live duplicate — later memory changes stay private to each chat.", style: "font-size:0.78rem;opacity:0.75;margin:0.25rem 0;" }),
          ui.row([mineBtn])];
        if (link.peerThreadId != null) {
          var peerBtn = ui.btn("⤓ import up to 15 recent memories from the linked chat", async function () {
            peerBtn.disabled = true;
            try {
              var n2 = await importNative(thread.id, "peer");
              snack(n2 ? ("Imported " + n2 + " memor" + (n2 === 1 ? "y" : "ies") + " (synced to both chats).") : "Nothing new to import — the rest are already in the journal.");
            } catch (e) { snack("Couldn't import: " + ((e && e.message) || e)); }
            api.show();
          });
          kids.push(ui.row([peerBtn]));
        }
        body.appendChild(ui.card(kids));
      })();

      /* ---- live preview ---- */
      var prev = null;
      try { prev = await providerBlock(thread); } catch (e) {}
      body.appendChild(ui.head("What the AI is told"));
      body.appendChild(ui.el("pre", { text: prev || "(nothing sent — link a chat, add entries, and switch the journal ON on both sides)", style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:16rem;overflow:auto;margin:0;" }));
      void ownName;
    }
  });

  /* ---------------------------------------------------------------- wiring */

  A.addPromptProvider("sharedMemory", 72, providerBlock);

  A.registerActions([
    { id: "shared-memory", ico: "🧠", label: "Shared memory — link chats…", group: "Story tools", needsThread: true, keywords: "shared memory link chats remember together cross-thread journal sync memories both characters", run: function () { A.showPanel("shared-memory"); } }
  ]);

  A.sharedMemory = {
    blank: blank,
    getLink: getLink,
    sanitizeEntries: sanitizeEntries,
    listEntries: listEntries,
    setLink: setLink,
    unlink: unlink,
    setEnabled: setEnabled,
    addEntry: addEntry,
    updateEntry: updateEntry,
    deleteEntry: deleteEntry,
    clearEntries: clearEntries,
    nativeMemories: nativeMemories,
    importNative: importNative,
    buildBlock: buildBlock,
    providerBlock: providerBlock,
    openPanel: function () { A.showPanel("shared-memory"); },
    ENTRY_MAX: ENTRY_MAX, MAX_ENTRIES: MAX_ENTRIES, MAX_CHARS: MAX_CHARS
  };
})();
