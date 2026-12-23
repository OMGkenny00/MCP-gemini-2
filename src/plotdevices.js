/* ============================================================================
   plotdevices — "character as plot device" entities, per chat.

   Entities that are NOT full characters but still shape the story: a haunted
   house, a cursed sword, a faction, a storm, a god, a corporation — anything
   with some degree of will, or none at all, as specified per entity.

   Very similar system to the other per-chat story tools (moods / traits /
   relationships): per-thread storage, a floating panel, one prompt block.

   Storage: thread.customData.plotDevices = { items: [...], off: false }
     item = { id, name, kind, will, desc, agenda, means, active }
     kind: object | place | creature | force | faction | other
     will: none | faint | partial | full
       none    — inert. No will at all. A pure prop / set dressing.
       faint   — faint stirrings only. Atmosphere and reaction, never intent.
       partial — partial will. Urges and reactions with apparent preference.
                 Can nudge events, never speaks, never schemes.
       full    — full will. A character in all but name: goals, voice (if it
                 has a medium), schemes, acts.

   Prompt: window.aht provider "plotdevices" (order 75). Null when empty,
   section off, or block disabled — so the prompt is byte-identical when
   unused (prefix-cache safe).

   Public API: window.plotDevices = { open, getPromptBlock, getDevices,
     setDevices, exportToFile, importFile, copyToThread, copyTargets,
     _test: { normalize, blockText, exportPayload, parseImportPayload, copyOf } }.
   Guarded by window.__plotDevicesInstalled. Needs window.aht (story-tools
   plumbing) — boots via aht.whenReady.
   ========================================================================== */
(function () {
  "use strict";
  if (window.__plotDevicesInstalled) return;
  window.__plotDevicesInstalled = true;

  var KINDS = [
    { value: "object", label: "Object — a thing (sword, letter, machine)" },
    { value: "place", label: "Place — a location (house, forest, ship)" },
    { value: "creature", label: "Creature — a beast or monster" },
    { value: "force", label: "Force — weather, curse, god, phenomenon" },
    { value: "faction", label: "Faction — a group acting as one" },
    { value: "other", label: "Other" }
  ];
  var WILLS = [
    { value: "none", label: "None — inert", hint: "No will at all. Never acts, speaks, wants or schemes. Pure set dressing for others to use." },
    { value: "faint", label: "Faint — stirs", hint: "Atmosphere and reaction only: creaks, flickers, chills, leans toward or away. No intent, no plans, no words." },
    { value: "partial", label: "Partial — urges", hint: "Apparent preferences and nudges: sticks, thirsts, resists, welcomes. Reacts, never speaks, never schemes." },
    { value: "full", label: "Full — acts", hint: "A character in all but name: goals, a voice if it has a medium, schemes, takes action." }
  ];
  function willOf(v) {
    for (var i = 0; i < WILLS.length; i++) if (WILLS[i].value === v) return WILLS[i];
    return WILLS[0];
  }

  function clean(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }
  function cleanMulti(s) {
    return String(s == null ? "" : s).replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  /* Normalize stored data. Accepts the current {items, off} shape, a legacy
     bare array, or garbage — always returns { items, off }. */
  function normalize(raw) {
    var items = [], off = false;
    if (Array.isArray(raw)) items = raw;
    else if (raw && typeof raw === "object") {
      if (Array.isArray(raw.items)) items = raw.items;
      off = raw.off === true;
    }
    var out = [];
    items.forEach(function (r) {
      if (!r || typeof r !== "object") return;
      var name = clean(r.name).slice(0, 60);
      if (!name) return;
      var kind = "other";
      for (var i = 0; i < KINDS.length; i++) if (KINDS[i].value === r.kind) kind = r.kind;
      var will = "none";
      for (var j = 0; j < WILLS.length; j++) if (WILLS[j].value === r.will) will = r.will;
      out.push({
        id: typeof r.id === "string" && r.id ? r.id : ("pd-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
        name: name,
        kind: kind,
        will: will,
        desc: cleanMulti(r.desc).slice(0, 800),
        agenda: clean(r.agenda).slice(0, 400),
        means: clean(r.means).slice(0, 400),
        active: r.active !== false
      });
    });
    return { items: out, off: off };
  }
  function devicesOf(thread) {
    try { return normalize(thread && thread.customData && thread.customData.plotDevices); }
    catch (e) { return { items: [], off: false }; }
  }
  function saveDevices(mutator, threadId) {
    var A = window.aht;
    if (!A) return Promise.resolve(null);
    return A.patchThread(threadId == null ? null : threadId, function (cd) {
      var d = normalize(cd.plotDevices);
      mutator(d);
      if (!d.items.length && !d.off) delete cd.plotDevices;
      else cd.plotDevices = d;
    });
  }

  /* One prompt line per active device, plus the standing will-ladder rules. */
  function blockText(d) {
    var actives = d.items.filter(function (i) { return i.active !== false; });
    if (!actives.length) return "";
    var lines = actives.map(function (i) {
      var bits = [];
      var art = i.kind === "object" ? "an" : "a";
      bits.push(i.name + " (" + art + " " + i.kind + "; will: " + willOf(i.will).value + ")");
      if (i.desc) bits.push(i.desc);
      if (i.agenda) bits.push("Agenda: " + i.agenda);
      if (i.means) bits.push("Acts through: " + i.means);
      return "- " + bits.join(" ");
    });
    return lines.join("\n");
  }

  async function getPromptBlock(thread) {
    try {
      var A = window.aht;
      if (A && !A.blockEnabled("plotdevices")) return null;
      var d = devicesOf(thread);
      if (d.off) return null;
      var body = blockText(d);
      if (!body) return null;
      return "<ignore_this_if_irrelevant>\n" +
        "PLOT DEVICES (entities the user defined for this chat — NOT full characters; treat each exactly as specified):\n" +
        body + "\n" +
        "- Respect each entity's will strictly: NONE never acts, speaks, wants or schemes — it is only described and used. FAINT only stirs (atmosphere and reaction, never intent or words). PARTIAL may show urges and nudge events but never speaks or schemes. FULL may pursue goals, speak through whatever medium it has, and act.\n" +
        "- Never upgrade an entity's will on your own, and never announce these notes — they are private direction, not text to quote.\n" +
        "</ignore_this_if_irrelevant>\n";
    } catch (e) { console.error("[plotdevices] prompt block:", e); return null; }
  }

   /* ------------------------------------------------- .json import/export */

   var EXPORT_TYPE = "plot-devices-backup";

   /* Lossless backup payload. Ids are deliberately dropped (fresh ones are
      minted on import) so one file can seed many chats without collisions. */
   function exportPayload(d) {
     d = d || { items: [], off: false };
     return {
       type: EXPORT_TYPE,
       generator: (typeof window !== "undefined" && window.generatorName) || undefined,
       exportedAt: new Date().toISOString(),
       off: d.off === true,
       items: (d.items || []).map(function (i) {
         return { name: i.name, kind: i.kind, will: i.will, desc: i.desc, agenda: i.agenda, means: i.means, active: i.active !== false };
       })
     };
   }

   /* Parse an import file. Accepts our backup shape or a bare items array;
      anything else (and valid JSON with zero usable devices) is rejected
      with a human-readable error — never throws. */
   function parseImportPayload(text) {
     var raw;
     try { raw = JSON.parse(String(text)); }
     catch (e) { return { ok: false, error: "That file isn't valid JSON." }; }
     if (raw && typeof raw === "object" && !Array.isArray(raw)) {
       if (raw.type && raw.type !== EXPORT_TYPE) {
         return { ok: false, error: "That JSON isn't a plot-devices backup" + (raw.type ? " (type: " + String(raw.type).slice(0, 60) + ")." : ".") };
       }
       if (!Array.isArray(raw.items)) return { ok: false, error: "No plot devices found in that file." };
     }
     var d = normalize(raw);
     if (!d.items.length) return { ok: false, error: "No plot devices found in that file." };
     return { ok: true, devices: d };
   }

   function exportToFile() {
     var A = window.aht;
     var threadId = window.activeThreadId;
     if (threadId == null) { if (A) A.snack("Open a chat first — plot devices belong to one chat."); return Promise.resolve(null); }
     return A.getThread(threadId).then(function (thread) {
       var d = devicesOf(thread);
       var json = JSON.stringify(exportPayload(d), null, 2);
       var fname = "plot-devices-" + new Date().toISOString().slice(0, 10) + ".json";
       A.download(new Blob([json], { type: "application/json" }), fname);
       A.snack(d.items.length ? ("Exported " + d.items.length + " plot device" + (d.items.length === 1 ? "" : "s") + ".") : "Exported an empty plot-devices file.");
       return d;
     });
   }

   function importFromFile(file) {
     var A = window.aht;
     var threadId = window.activeThreadId;
     if (threadId == null) { if (A) A.snack("Open a chat first — plot devices belong to one chat."); return Promise.resolve(null); }
     function readText(f) {
       if (f.text) return f.text();
       return new Promise(function (res, rej) {
         var r = new FileReader();
         r.onload = function () { res(String(r.result || "")); };
         r.onerror = function () { rej(r.error || new Error("read failed")); };
         r.readAsText(f);
       });
     }
     return readText(file).then(function (text) {
       var parsed = parseImportPayload(text);
       if (!parsed.ok) { A.snack(parsed.error); return null; }
       return A.getThread(threadId).then(function (thread) {
         var cur = devicesOf(thread);
         if (cur.items.length) {
           if (!window.confirm("Replace the " + cur.items.length + " plot device" + (cur.items.length === 1 ? "" : "s") + " in this chat with the " + parsed.devices.items.length + " from the file?")) return null;
         }
         return saveDevices(function (dd) {
           dd.items = parsed.devices.items;
           dd.off = parsed.devices.off;
         }).then(function () {
           A.snack("Imported " + parsed.devices.items.length + " plot device" + (parsed.devices.items.length === 1 ? "" : "s") + ".");
           return parsed.devices;
         });
       });
     }).catch(function (e) { console.error("[plotdevices] import:", e); A.snack("Couldn't read that file."); return null; });
   }

   function importFile(onDone) {
     var inp = document.createElement("input");
     inp.type = "file";
     inp.accept = ".json,application/json";
     inp.style.display = "none";
     inp.addEventListener("change", function () {
       var f = inp.files && inp.files[0];
       inp.remove();
       if (!f) return;
       importFromFile(f).then(function (res) { if (onDone) onDone(res); });
     });
     document.body.appendChild(inp);
     inp.click();
   }

   /* ---------------------------------------------------- copy to a chat */

   /* Fresh-id copy of one device record (own copy for the destination chat). */
   function copyOf(item) {
     return {
       id: "pd-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
       name: item.name, kind: item.kind, will: item.will, desc: item.desc,
       agenda: item.agenda, means: item.means, active: item.active !== false
     };
   }

   /* Other chats, most recently active first, for the copy chooser. Read-only. */
   async function listCopyTargets(exceptThreadId) {
     var threads = [];
     try { threads = await window.db.threads.toArray(); } catch (e) { return []; }
     threads = threads.filter(function (t) { return t && t.id !== exceptThreadId; });
     threads.sort(function (a, b) { return ((b && b.lastMessageTime) || 0) - ((a && a.lastMessageTime) || 0); });
     var byCharId = {};
     try {
       var chars = await window.aht.characters();
       chars.forEach(function (c) { if (c) byCharId[c.id] = c; });
     } catch (e) {}
     return threads.map(function (t) {
       var short = t.name || "Unnamed Thread";
       var cname = byCharId[t.characterId] && byCharId[t.characterId].name;
       var n = 0;
       try { n = (t.customData && t.customData.plotDevices && t.customData.plotDevices.items || []).length; } catch (e) {}
       return { id: t.id, short: short, label: short + (cname ? " — " + cname : "") + (n ? " (" + n + " device" + (n === 1 ? "" : "s") + ")" : "") };
     });
   }

   /* Core copy: appends a fresh-id duplicate of one device to another chat. */
   async function copyToThread(destThreadId, itemId, srcThreadId) {
     var A = window.aht;
     if (!A || destThreadId == null || itemId == null) return null;
     if (srcThreadId == null) srcThreadId = window.activeThreadId;
     if (destThreadId === srcThreadId) return null;
     var t = await A.getThread(srcThreadId);
     var item = devicesOf(t).items.filter(function (x) { return x.id === itemId; })[0];
     if (!item) return null;
     var fresh = copyOf(item);
     await A.patchThread(destThreadId, function (cd) {
       var dd = normalize(cd.plotDevices);
       dd.items.push(fresh);
       cd.plotDevices = dd;
     });
     return fresh;
   }

   function openCopyChooser(api, item) {
     var A = window.aht, ui = A.ui;
     var body = api.body;
     body.innerHTML = "";
     body.appendChild(ui.head("Copy to another chat"));
     body.appendChild(ui.hint("Send a copy of \u201c" + item.name + "\u201d to another chat. That chat gets its own copy — editing it there won't affect this one."));
     var threadId = window.activeThreadId;
     listCopyTargets(threadId).then(function (targets) {
       if (!targets.length) {
         body.appendChild(ui.el("div", { text: "No other chats yet — create another chat first.", style: "opacity:0.65;font-size:0.85rem;margin:0.4rem 0;" }));
         body.appendChild(ui.row([ui.btn("\u2716 back", function () { api.show(); })], "margin-top:0.5rem;"));
         return;
       }
       body.appendChild(ui.el("div", { text: "Chat", style: "font-size:0.78rem;opacity:0.7;margin:0.5rem 0 0.2rem;" }));
       var sel = ui.select(targets.map(function (t) { return { value: String(t.id), label: t.label }; }), String(targets[0].id), { style: "width:100%;box-sizing:border-box;padding:0.25rem;font-size:0.85rem;" });
       body.appendChild(sel);
       body.appendChild(ui.row([
         ui.btn("\uD83D\uDCCB copy", function () {
           var dest = targets[0], i;
           for (i = 0; i < targets.length; i++) if (String(targets[i].id) === String(sel.value)) dest = targets[i];
           copyToThread(dest.id, item.id, threadId).then(function (fresh) {
             if (fresh) A.snack("Copied \u201c" + item.name + "\u201d to \u201c" + dest.short + "\u201d.");
             api.show();
           });
         }, { primary: true }),
         ui.btn("\u2716 cancel", function () { api.show(); })
       ], "margin-top:0.7rem;"));
     }).catch(function (e) {
       console.error("[plotdevices] copy targets:", e);
       body.appendChild(ui.hint("Couldn't list your chats."));
       body.appendChild(ui.row([ui.btn("\u2716 back", function () { api.show(); })], "margin-top:0.5rem;"));
     });
   }

   /* ---------------------------------------------------------------- panel */

  function kindShort(v) {
    return { object: "Object", place: "Place", creature: "Creature", force: "Force", faction: "Faction", other: "Other" }[v] || "Other";
  }
  function willShort(v) {
    return { none: "inert", faint: "stirs", partial: "urges", full: "acts" }[v] || "inert";
  }

  function openEditor(api, existing, onDone) {
    var A = window.aht, ui = A.ui;
    var body = api.body;
    body.innerHTML = "";
    var isNew = !existing;
    body.appendChild(ui.head(isNew ? "New plot device" : "Edit plot device"));
    body.appendChild(ui.hint("A character in all but name — or no will at all. Name it, say what it is, then set exactly how much will it has."));

    var nameInp = ui.input({ placeholder: "name (e.g. \u201cthe Black Bell\u201d)", value: existing ? existing.name : "", style: "width:100%;box-sizing:border-box;" });
    var kindSel = ui.select(KINDS.map(function (k) { return { value: k.value, label: k.label }; }), existing ? existing.kind : "object", {});
    var willSel = ui.select(WILLS.map(function (w) { return { value: w.value, label: w.label }; }), existing ? existing.will : "partial", {});
    var willHint = ui.hint(willOf(existing ? existing.will : "partial").hint);
    willSel.addEventListener("change", function () { willHint.textContent = willOf(willSel.value).hint; });
    var descInp = ui.textarea({ rows: "3", placeholder: "what is it? (appearance, nature, history…)", style: "width:100%;box-sizing:border-box;" });
    descInp.value = existing ? existing.desc : "";
    var agendaInp = ui.input({ placeholder: "agenda / what it wants (if anything)", value: existing ? existing.agenda : "", style: "width:100%;box-sizing:border-box;" });
    var meansInp = ui.input({ placeholder: "how it can act (if at all) — e.g. \u201cslams doors, chills rooms\u201d", value: existing ? existing.means : "", style: "width:100%;box-sizing:border-box;" });
    var activeChk = ui.check("active in this chat", existing ? existing.active !== false : true, function () {});

    body.appendChild(ui.el("div", { text: "Name", style: "font-size:0.78rem;opacity:0.7;margin:0.5rem 0 0.2rem;" }));
    body.appendChild(nameInp);
    body.appendChild(ui.el("div", { text: "Kind", style: "font-size:0.78rem;opacity:0.7;margin:0.5rem 0 0.2rem;" }));
    body.appendChild(kindSel);
    body.appendChild(ui.el("div", { text: "Will", style: "font-size:0.78rem;opacity:0.7;margin:0.5rem 0 0.2rem;" }));
    body.appendChild(willSel);
    body.appendChild(willHint);
    body.appendChild(ui.el("div", { text: "Description", style: "font-size:0.78rem;opacity:0.7;margin:0.5rem 0 0.2rem;" }));
    body.appendChild(descInp);
    body.appendChild(ui.el("div", { text: "Agenda", style: "font-size:0.78rem;opacity:0.7;margin:0.5rem 0 0.2rem;" }));
    body.appendChild(agendaInp);
    body.appendChild(ui.el("div", { text: "Means", style: "font-size:0.78rem;opacity:0.7;margin:0.5rem 0 0.2rem;" }));
    body.appendChild(meansInp);
    body.appendChild(ui.row([activeChk], "margin-top:0.5rem;"));

    body.appendChild(ui.row([
      ui.btn(isNew ? "\u2795 add" : "\uD83D\uDCBE save", function () {
        var name = clean(nameInp.value);
        if (!name) { A.snack("Give it a name first."); try { nameInp.focus(); } catch (e) {} return; }
        var row = {
          id: existing ? existing.id : ("pd-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)),
          name: name.slice(0, 60),
          kind: kindSel.value,
          will: willSel.value,
          desc: cleanMulti(descInp.value).slice(0, 800),
          agenda: clean(agendaInp.value).slice(0, 400),
          means: clean(meansInp.value).slice(0, 400),
          active: activeChk.querySelector("input").checked
        };
        saveDevices(function (d) {
          if (isNew) d.items.push(row);
          else d.items = d.items.map(function (x) { return x.id === row.id ? row : x; });
        }).then(function () { onDone(); });
      }, { primary: true }),
      ui.btn("\u2716 cancel", function () { onDone(); })
    ], "margin-top:0.7rem;"));
    try { nameInp.focus(); } catch (e) {}
  }

  function buildPanel(body, api) {
    var A = window.aht, ui = A.ui;
    var threadId = window.activeThreadId;
    if (threadId == null) {
      body.appendChild(ui.hint("Open a chat first — plot devices belong to one chat."));
      return Promise.resolve();
    }
    return A.getThread(threadId).then(async function (thread) {
      var d = devicesOf(thread);
      body.appendChild(ui.hint("Entities that are not full characters — objects, places, creatures, forces, factions — each with its own degree of will (or none). Active ones are sent to the AI as private direction."));

      body.appendChild(ui.row([
        ui.check("send plot devices to the AI in this chat", !d.off, function (v) {
          saveDevices(function (dd) { dd.off = !v; }).then(function () { api.show(); });
        })
      ]));

      if (!d.items.length) {
        body.appendChild(ui.el("div", { text: "No plot devices yet.", style: "opacity:0.65;font-size:0.85rem;margin:0.4rem 0;" }));
      }
      d.items.forEach(function (item) {
        var badge = ui.el("span", {
          text: kindShort(item.kind) + " · " + willShort(item.will),
          style: "font-size:0.72rem;opacity:0.75;border:1px solid var(--border-color,#ccc);border-radius:999px;padding:0.05rem 0.45rem;white-space:nowrap;"
        });
        var title = ui.el("span", { text: item.name, style: "font-weight:bold;font-size:0.88rem;flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" + (item.active === false ? "opacity:0.5;text-decoration:line-through;" : "") });
        var card = ui.card([
          ui.row([title, badge]),
          item.desc ? ui.el("div", { text: item.desc, style: "font-size:0.8rem;opacity:0.8;margin-top:0.25rem;line-height:1.35;" }) : null,
          ui.row([
            ui.btn(item.active === false ? "\u25CB activate" : "\u25CF active", function () {
              saveDevices(function (dd) {
                dd.items = dd.items.map(function (x) { return x.id === item.id ? Object.assign({}, x, { active: x.active === false }) : x; });
              }).then(function () { api.show(); });
            }, { title: "Toggle whether this device is sent to the AI" }),
            ui.btn("\u270F\uFE0F edit", function () {
              openEditor(api, item, function () { api.show(); });
            }),
            ui.btn("\u2191", function () {
              saveDevices(function (dd) {
                var i = dd.items.findIndex(function (x) { return x.id === item.id; });
                if (i > 0) { var t = dd.items[i - 1]; dd.items[i - 1] = dd.items[i]; dd.items[i] = t; }
              }).then(function () { api.show(); });
            }, { title: "Move up" }),
            ui.btn("\u2193", function () {
              saveDevices(function (dd) {
                var i = dd.items.findIndex(function (x) { return x.id === item.id; });
                if (i !== -1 && i < dd.items.length - 1) { var t = dd.items[i + 1]; dd.items[i + 1] = dd.items[i]; dd.items[i] = t; }
              }).then(function () { api.show(); });
            }, { title: "Move down" }),
             ui.btn("\uD83D\uDCCB", function () {
               openCopyChooser(api, item);
             }, { title: "Copy to another chat" }),
             ui.btn("\u2716", function () {
               if (!window.confirm("Remove \u201c" + item.name + "\u201d from this chat?")) return;
               saveDevices(function (dd) { dd.items = dd.items.filter(function (x) { return x.id !== item.id; }); }).then(function () { api.show(); });
             }, { title: "Remove" })
          ], "margin-top:0.4rem;")
        ], "margin-top:0.45rem;");
        body.appendChild(card);
      });

       body.appendChild(ui.row([
         ui.btn("\u2795 add a plot device", function () {
           openEditor(api, null, function () { api.show(); });
         }, { primary: true })
       ], "margin-top:0.6rem;"));

       body.appendChild(ui.row([
         ui.btn("\u2B07\uFE0F export .json", function () { exportToFile(); }, { title: "Download this chat's plot devices as a .json backup file" }),
         ui.btn("\u2B06\uFE0F import .json", function () {
           importFile(function (imported) { if (imported) api.show(); });
         }, { title: "Import plot devices from a .json backup (replaces this chat's devices)" })
       ], "margin-top:0.4rem;"));

      body.appendChild(ui.head("What the AI is told"));
      /* Show exactly what this chat's provider emits (null when the section
         is off, everything is inactive, or the block is disabled), so the
         preview can never disagree with the prompt. */
      var preview = null;
      try { preview = await getPromptBlock(thread); } catch (e) { preview = null; }
      var previewNote;
      if (preview) previewNote = preview;
      else if (!d.items.length) previewNote = "(nothing set — nothing is added to the prompt)";
      else previewNote = "(suppressed — nothing is added to the prompt: section off, all devices inactive, or the block is disabled)";
      body.appendChild(ui.el("pre", {
        text: previewNote,
        style: "white-space:pre-wrap;word-break:break-word;font-size:0.72rem;line-height:1.4;background:rgba(128,128,128,0.12);border-radius:6px;padding:0.45rem;max-height:14rem;overflow:auto;margin:0;"
      }));
    });
  }

  /* ------------------------------------------------------------------ boot */

  function boot() {
    var A = window.aht;
    if (!A) return;
    A.addPromptProvider("plotdevices", 75, getPromptBlock);
    A.registerActions([
      { id: "plot-devices", ico: "\uD83C\uDFAD", label: "Plot devices — objects & forces with a will of their own", group: "Story tools", needsThread: true, keywords: "plot device object place creature force faction will inert prop haunted sword entity", run: function () { A.showPanel("plot-devices"); } }
    ]);
    A.panel("plot-devices", { header: "\uD83C\uDFAD Plot devices", width: 620, height: 640, build: buildPanel });
  }

  function panelOpen() { var A = window.aht; if (A) A.showPanel("plot-devices"); }

  window.plotDevices = {
    open: panelOpen,
    close: function () { try { var A = window.aht; if (A && A.panels["plot-devices"]) A.panels["plot-devices"].hide(); } catch (e) {} },
    isOpen: function () { try { var A = window.aht; return !!(A && A.panels["plot-devices"] && A.panels["plot-devices"].isOpen()); } catch (e) { return false; } },
    getPromptBlock: getPromptBlock,
    getDevices: async function (threadId) {
      var A = window.aht;
      if (!A) return { items: [], off: false };
      var t = await A.getThread(threadId == null ? window.activeThreadId : threadId);
      return devicesOf(t);
    },
     setDevices: async function (items, threadId) {
       var norm = normalize({ items: items });
       await saveDevices(function (d) { d.items = norm.items; }, threadId);
       return norm;
     },
     exportToFile: exportToFile,
     importFile: importFile,
     copyToThread: copyToThread,
     copyTargets: listCopyTargets,
     _test: { normalize: normalize, blockText: blockText, willOf: willOf, exportPayload: exportPayload, parseImportPayload: parseImportPayload, copyOf: copyOf }
  };

  if (window.aht) boot();
  else {
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (window.aht) { clearInterval(iv); try { boot(); } catch (e) { console.error("[plotdevices] boot:", e); } }
      else if (n > 240) clearInterval(iv);
    }, 250);
  }
})();
