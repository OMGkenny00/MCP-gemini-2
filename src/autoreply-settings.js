/* Auto-reply rotation and target picker migrated from OLDAichat.zip.
   Keeps the engine separate from the checked multi-character launcher. */
(function () {
  "use strict";
  if (window.autoReplySettings) return;

  function rosterIds(thread) {
    var ids = [], seen = new Set();
    function add(id) {
      if (typeof id !== "number" || !Number.isInteger(id) || id < 0 || seen.has(id)) return;
      seen.add(id); ids.push(id);
    }
    add(thread && thread.characterId);
    (Array.isArray(thread && thread.participantCharacterIds) ? thread.participantCharacterIds : []).forEach(add);
    (Array.isArray(thread && thread.replyAsCharacterIds) ? thread.replyAsCharacterIds : []).forEach(add);
    return ids;
  }
  function stateOf(thread) {
    var cd = thread && thread.customData || {};
    if (cd.autoReplyRotation && cd.autoReplyRotation.enabled === true) return { mode: "rotation" };
    if (typeof cd.autoReplyCharacterId === "number") return { mode: "character", characterId: cd.autoReplyCharacterId };
    return { mode: "main" };
  }
  async function setTarget(thread, mode, characterId) {
    if (!thread) return;
    var cd = Object.assign({}, thread.customData || {});
    if (mode === "rotation") {
      var rot = Object.assign({}, cd.autoReplyRotation || {}, { enabled: true });
      if (typeof rot.nextCharacterId !== "number") rot.nextCharacterId = thread.characterId;
      cd.autoReplyRotation = rot; delete cd.autoReplyCharacterId;
    } else {
      delete cd.autoReplyRotation;
      if (mode === "character" && typeof characterId === "number") cd.autoReplyCharacterId = characterId;
      else delete cd.autoReplyCharacterId;
    }
    await db.threads.update(thread.id, { customData: cd });
    thread.customData = cd;
  }
  async function toggleRotation() {
    var tid = window.activeThreadId;
    if (tid == null) return;
    var thread = await db.threads.get(tid);
    if (!thread) return;
    var on = stateOf(thread).mode === "rotation";
    if (!on && rosterIds(thread).length < 2) {
      var msg = "Add at least one extra character to this chat before enabling auto-reply rotation.";
      if (window.showTopNotification) (window.waV29Toast || window.showTopNotification)(msg); else alert(msg);
      return;
    }
    await setTarget(thread, on ? "main" : "rotation");
    var label = on ? "Auto-reply rotation is off." : "Auto-reply rotation is on.";
    if (window.showTopNotification) (window.waV29Toast || window.showTopNotification)(label); else alert(label);
  }
  async function openTargetPicker() {
    var tid = window.activeThreadId;
    if (tid == null) return;
    var thread = await db.threads.get(tid);
    if (!thread) return;
    var ids = rosterIds(thread);
    var chars = await Promise.all(ids.map(function (id) { return db.characters.get(id).catch(function () { return null; }); }));
    chars = chars.filter(Boolean);
    var current = stateOf(thread);
    var options = [{ value: "main", content: "🧍 Main character" }, { value: "rotation", content: "🔄 Rotate between characters" }];
    chars.filter(function (c) { return c.id !== thread.characterId; }).forEach(function (c) {
      options.push({ value: "character:" + c.id, content: "🎭 " + (c.name || ("Character #" + c.id)) });
    });
    var result = await window.prompt2({ target: { label: "Choose who automatic replies should come from:", type: "select", options: options, defaultValue: current.mode === "rotation" ? "rotation" : current.mode === "character" ? "character:" + current.characterId : "main" } }, { submitButtonText: "save" });
    if (!result) return;
    if (result.target === "rotation") {
      if (ids.length < 2) { alert("Add at least one extra character before enabling rotation."); return; }
      await setTarget(thread, "rotation");
    } else if (String(result.target).indexOf("character:") === 0) {
      await setTarget(thread, "character", Number(String(result.target).slice(10)));
    } else await setTarget(thread, "main");
    if (window.showTopNotification) (window.waV29Toast || window.showTopNotification)("Automatic reply source updated.");
  }
  async function pickNext(thread, avoidCharacterId) {
    if (stateOf(thread).mode !== "rotation") return null;
    var ids = rosterIds(thread);
    if (ids.length < 2) return null;
    var rot = Object.assign({}, thread.customData.autoReplyRotation || {});
    var idx = ids.indexOf(rot.nextCharacterId);
    if (idx < 0) idx = ids.length - 1;
    var picked = null;
    for (var i = 0; i < ids.length; i++) {
      idx = (idx + 1) % ids.length;
      if (avoidCharacterId !== undefined && ids[idx] === avoidCharacterId) continue;
      picked = ids[idx]; break;
    }
    if (picked == null) picked = ids[(idx + 1) % ids.length];
    var c = await db.characters.get(picked).catch(function () { return null; });
    if (!c) return null;
    rot.nextCharacterId = picked;
    var cd = Object.assign({}, thread.customData || {}); cd.autoReplyRotation = rot;
    await db.threads.update(thread.id, { customData: cd }); thread.customData = cd;
    return c;
  }
  async function resolveCharacter(thread, messages) {
    var target = stateOf(thread);
    if (target.mode === "character") return await db.characters.get(target.characterId).catch(function () { return null; });
    if (target.mode === "rotation") return await pickNext(thread, messages && messages.length ? messages[messages.length - 1].characterId : undefined);
    return null;
  }
  window.autoReplySettings = { stateOf: stateOf, setTarget: setTarget, toggleRotation: toggleRotation, openTargetPicker: openTargetPicker, pickNext: pickNext, resolveCharacter: resolveCharacter, rosterIds: rosterIds };
})();
