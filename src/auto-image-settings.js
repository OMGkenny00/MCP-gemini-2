/* Automatic one-image-per-AI-reply feature, migrated and adapted for the current renderer. */
(function () {
  "use strict";
  if (window.autoImageSettings) return;
  var DEFINITIONS = [
    { key: "main", name: "Main character" },
    { key: "user", name: "Your character" },
    { key: "narrator", name: "Narrator" },
    { key: "others", name: "Other characters" }
  ];
  function enabled(thread) { return !!(thread && thread.customData && thread.customData.__autoImageEnabled); }
  function who(thread) {
    var raw = thread && thread.customData && thread.customData.__autoImageWho || {}, out = {};
    DEFINITIONS.forEach(function (d) { out[d.key] = typeof raw[d.key] === "boolean" ? raw[d.key] : true; });
    return out;
  }
  function authorKey(thread, message) {
    if (message.characterId === -1) return "user";
    if (message.characterId === -2) return "narrator";
    if (message.characterId === thread.characterId) return "main";
    return "others";
  }
  async function saveCustomData(thread, patch) {
    if (window.__waPatchThreadCustomData) {
      // Serialized patch: never write a whole customData snapshot captured
      // earlier, or concurrent category saves (seed/style/import) get lost.
      await window.__waPatchThreadCustomData(thread.id, function (cd) { Object.assign(cd, patch || {}); });
      var fresh = await db.threads.get(thread.id); if (fresh) thread.customData = fresh.customData;
      return;
    }
    var cd = Object.assign({}, thread.customData || {}, patch || {});
    if(!cd.waPersistentTemplate){ cd.waChoiceMade=true; }
    await db.threads.update(thread.id, { customData: cd });
    thread.customData = cd;
  }
  async function toggle() {
    var tid = window.activeThreadId; if (tid == null) return;
    var thread = await db.threads.get(tid); if (!thread) return;
    var next = !enabled(thread);
    await saveCustomData(thread, { __autoImageEnabled: next });
    if (window.showTopNotification) (window.waV29Toast || window.showTopNotification)(next ? "Auto-image is on for this chat." : "Auto-image is off for this chat.");
  }
  async function openWhoPicker() {
    var tid = window.activeThreadId; if (tid == null) return;
    var thread = await db.threads.get(tid); if (!thread) return;
    var current = who(thread), fields = {};
    DEFINITIONS.forEach(function (d) {
      fields[d.key] = { label: d.name, type: "select", options: [{ value: "yes", content: "Include" }, { value: "no", content: "Exclude" }], defaultValue: current[d.key] ? "yes" : "no" };
    });
    var result = await window.prompt2(fields, { submitButtonText: "save" });
    if (!result) return;
    var next = {};
    DEFINITIONS.forEach(function (d) { next[d.key] = result[d.key] === "yes"; });
    // Re-read the thread at save time: this picker may sit open while other
    // panels (seed, style, template import) save in the same category Save.
    // Writing the object captured at open would clobber those changes.
    var fresh = await db.threads.get(tid); if (!fresh) return;
    await saveCustomData(fresh, { __autoImageWho: next });
    if (window.showTopNotification) (window.waV29Toast || window.showTopNotification)("Auto-image author filters updated.");
  }
  function stripMarkup(value) {
    return String(value || "").replace(/<image>[\s\S]*?<\/image>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }
  async function makeCaption(messageObj, thread, character) {
    var text = stripMarkup(messageObj.message).slice(0, 1500);
    if (!text) return "";
    var charName = character && character.name || "the speaker";
    var state = window.sceneTools?.normalize(thread);
    var scene = state ? [...new Set([state.location,state.scene])].filter(Boolean).join(" — ") : window.sceneTools?.getLegacyText(thread) || thread.customData?.sceneState || "";
    var composition = window.imgTools?.povImageInstructionNote(thread);
    var id=character?.id, policy=window.imgTools?.getStoredPolicyRaw(thread);
    var visual=id>=0 && policy?.characterLookEnabled?.[id]!==false && !window.imgTools?.isExcluded(thread,{id}) && (character.customData?.imageLock || policy?.characterBaseLooks?.[id]);
    var instruction = [
      "Create one concise image-generation prompt for a single still image illustrating the visible moment in the chat reply below.",
      "Describe only visible people, actions, expressions, clothing, setting, props, camera framing and lighting. Keep character identities and appearances consistent with the conversation; do not invent extra people or events.",
      "Return only the image prompt, with no explanation, quotes, markdown, or <image> tags. Aim for 50–100 words.",
      "Speaker: " + charName,
      scene ? "Current scene note: " + scene : "",
      composition || "",
      "Reply: " + text
    ].filter(Boolean).join("\n\n");
    try {
      var plugin = window.root && window.root.aiTextPlugin;
      if (!plugin) return text.slice(0, 650);
      var result = await plugin({ instruction: instruction, startWith: "" });
      var caption = String(result && (result.generatedText || result.text) || "").trim();
      return caption.replace(/^<image>|<\/image>$/gi, "").slice(0, 1400) || text.slice(0, 650);
    } catch (e) {
      console.warn("[v28] auto-image caption generation failed:", e);
      return text.slice(0, 650);
    }
  }
  function charChatOverrides(ch) {
    try { var d = ch && ch.customData; if (typeof d === "string") d = JSON.parse(d); var s = d && typeof d === "object" ? d.waImageSettings : null; var c = s && typeof s === "object" && s.chat && typeof s.chat === "object" ? s.chat : null; return c && Object.keys(c).length ? c : null; } catch (e) { return null; }
  }
  async function effAuto(thread, messageObj, character) {
    var ch = (character && character.id != null && character.id === messageObj.characterId) ? character : null;
    if (!ch && messageObj.characterId >= 0 && window.db) { try { ch = await db.characters.get(messageObj.characterId); } catch (e) {} }
    var ov = charChatOverrides(ch);
    var en = enabled(thread), whoMap = who(thread);
    if (ov) {
      if (typeof ov.__autoImageEnabled === "boolean") en = ov.__autoImageEnabled;
      if (ov.__autoImageWho && typeof ov.__autoImageWho === "object") { var m = {}; DEFINITIONS.forEach(function (d) { m[d.key] = typeof ov.__autoImageWho[d.key] === "boolean" ? ov.__autoImageWho[d.key] : whoMap[d.key]; }); whoMap = m; }
    }
    return { enabled: en, who: whoMap };
  }
  async function maybeGenerate(messageObj, character) {
    try {
      if (!messageObj || messageObj.id == null || !window.db) return;
      if (/<image>[\s\S]*?<\/image>/i.test(String(messageObj.message || ""))) return;
      var thread = await db.threads.get(messageObj.threadId); if (!thread) return;
      var ea1 = await effAuto(thread, messageObj, character);
      if (!ea1.enabled || !ea1.who[authorKey(thread, messageObj)]) return;
      var caption = await makeCaption(messageObj, thread, character);
      if (!caption) return;
      // Re-read settings and message before committing; the user may have disabled auto-image meanwhile.
      thread = await db.threads.get(messageObj.threadId); if (!thread) return;
      var ea2 = await effAuto(thread, messageObj, character);
      if (!ea2.enabled || !ea2.who[authorKey(thread, messageObj)]) return;
      var fresh = await db.messages.get(messageObj.id); if (!fresh || /<image>[\s\S]*?<\/image>/i.test(String(fresh.message || ""))) return;
      fresh.message = String(fresh.message || "").trimEnd() + "\n\n<image>" + caption.replace(/[<>]/g, "") + "</image>";
      await db.messages.put(fresh);
      if (window.activeThreadId === fresh.threadId && window.renderMessageFeed) {
        // Incremental render: only the changed message (and anything after it)
        // is rebuilt; a forced full re-render recreates every image element.
        await window.renderMessageFeed(fresh.threadId, { triggerBotReply: false });
      }
    } catch (e) { console.error("[v28] auto-image generation:", e); }
  }
  window.isAutoImageEnabledForThread = enabled;
  window.getAutoImageWhoForThread = who;
  window.autoImageSettings = { toggle: toggle, openWhoPicker: openWhoPicker, maybeGenerate: maybeGenerate, enabled: enabled, who: who, effAuto: effAuto, definitions: DEFINITIONS };
  window.maybeGenerateAutoImageForMessage = maybeGenerate;
})();
