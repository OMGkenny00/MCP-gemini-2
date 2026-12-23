/* WaifApp Community (PASS7) — fully isolated, page-only system.
   ------------------------------------------------------------------
   ISOLATION CONTRACT (do not break):
   - This file is the ONLY community code. It touches nothing in the app:
     no reads/writes to the app database (chatbot-ui-v1), no network,
     no AI plugins, no uploads, no comments-plugin.
   - All state lives under the single localStorage key "waCommunityV1"
     (with an in-memory fallback if storage is unavailable).
   - Its styles are injected as one <style id="waCommunityStyles"> and
     removed by unmount(). Its DOM is one <div id="waCommunityScreen">.
   - The single integration point is window.waCommunity {show, hide,
     mount, unmount, ensureScreen, version}, called from the small
     marked hook in index.html's bottom-nav script.
   ROLLBACK: delete this file + the <script src="src/community.js"> tag
   + the lines marked WA-COMMUNITY-PASS7 in index.html. Nothing else in
   the app references any of this, so removal leaves zero trace.
   Data note for visitors: everything here is stored only on this
   device in this browser; seeded entries are labelled examples. */
(function () {
  "use strict";
  if (window.waCommunity) return; // double-load guard

  var VERSION = "1.0.0";
  var STORE_KEY = "waCommunityV1";
  var CATEGORIES = ["Images", "Characters", "Stories", "Chat", "App", "Events"];
  var STATUSES = ["Suggested", "Planned", "Building", "Shipped"];
  var TIERS = [
    [0, "Newcomer"], [10, "Contributor"], [30, "Idea Maker"],
    [60, "Community Star"], [100, "Legend"]
  ];
  var CHALLENGES = [
    "Describe one photo your favourite character would never post publicly — then write the caption they'd use anyway.",
    "Invent a preset pose pack: name it, list 5 poses, and say which style it suits best.",
    "Write a 3-message story opening where your character starts the conversation for once.",
    "Design a group-chat scene: name the members and the first thing each of them says.",
    "Describe a perfect lazy Sunday morning for your character, photo by photo.",
    "Pick an outfit look and describe it so another fan could recreate it in a new chat.",
    "Write your character's most-used emoji and what it secretly means.",
    "Invent a seasonal event idea: what changes in chats, photos and stories that week?",
    "Describe the photo that would break your character's own camera roll record.",
    "Write a starter setup guide for a brand-new fan: 3 settings, in order, and why.",
    "Give your character a holiday tradition nobody has written about yet.",
    "Describe a duet moment: two characters, one scene, written as chat messages."
  ];

  var memFallback = null;
  var storageOK = true;
  try { localStorage.setItem("waCommunityV1_probe", "1"); localStorage.removeItem("waCommunityV1_probe"); }
  catch (e) { storageOK = false; }

  function save() {
    try {
      if (storageOK) localStorage.setItem(STORE_KEY, JSON.stringify(state));
      else memFallback = JSON.stringify(state);
    } catch (e) { memFallback = JSON.stringify(state); }
  }
  function loadRaw() {
    try { return storageOK ? localStorage.getItem(STORE_KEY) : memFallback; }
    catch (e) { return memFallback; }
  }

  function uid(p) { return p + "_" + Date.now().toString(36) + "_" + Math.floor(Math.random() * 1e6).toString(36); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function ago(ts) {
    var d = Math.max(0, Date.now() - ts), m = Math.floor(d / 60000);
    if (m < 1) return "just now";
    if (m < 60) return m + "m ago";
    var h = Math.floor(m / 60); if (h < 24) return h + "h ago";
    var days = Math.floor(h / 24); if (days < 30) return days + "d ago";
    return Math.floor(days / 30) + "mo ago";
  }
  function weekKey(ts) { // ISO-ish week number for the rotating challenge
    var d = new Date(ts || Date.now());
    var onejan = new Date(d.getFullYear(), 0, 1);
    return d.getFullYear() + "-W" + Math.ceil((((d - onejan) / 86400000) + onejan.getDay() + 1) / 7);
  }
  function challengeNow() {
    var n = parseInt(weekKey().split("-W")[1], 10) || 1;
    return { week: weekKey(), prompt: CHALLENGES[(n - 1) % CHALLENGES.length] };
  }

  function seed(now) {
    var H = 3600000, D = 86400000;
    function cm(author, text, daysAgo, mine) {
      return { id: uid("c"), author: author, text: text, ts: now - daysAgo * D - Math.floor(Math.random() * H), mine: !!mine };
    }
    function idea(title, body, cat, tags, status, author, votes, daysAgo, comments) {
      return { id: uid("i"), title: title, body: body, cat: cat, tags: tags, status: status, author: author, votes: votes, ts: now - daysAgo * D, mine: false, comments: comments || [] };
    }
    var ideas = [
      idea("Preset of the Week spotlight",
        "Every week, feature one image preset with a before/after example, the exact setup words, and a short why-it-works. Rotating hosts pick it, everyone else tries it in their own chats and posts their favourite result in the showcase.",
        "Images", ["presets", "showcase"], "Planned", "MiraFrames", 48, 6,
        [cm("LensLark", "This is how people actually learn what the presets DO. Yes please.", 5), cm("NocturnePixel", "Vote: pick a less-used preset each time so hidden gems get a turn.", 4)]),
      idea("Pose packs for the photo presets",
        "Handy pose-pack bundles (morning routine, cafe date, rainy day, gym, festival...) written as ready-to-paste photo descriptions for the photoreal presets, so people stop reinventing the same shots.",
        "Images", ["poses", "photo"], "Suggested", "ShutterSana", 41, 9,
        [cm("DollhouseDan", "Add a male-preset section too — the new male photo preset deserves packs.", 7)]),
      idea("Character card exchange shelf",
        "A community shelf where fans share character cards they built: name, one-line pitch, style they shine in, and 2 example messages. Browse, copy the ones you like, make them yours.",
        "Characters", ["sharing", "cards"], "Suggested", "CardCatalogue", 37, 12,
        [cm("RemixRae", "With a 'remix this card' button conceptually — copy setup, change the vibe.", 10)]),
      idea("Group chat starter scenarios",
        "Ready-made group setups: who is in the group, how they know each other, and an opening exchange. Great for people who open a group and freeze at the blank first message.",
        "Chat", ["groups", "starters"], "Suggested", "PartyStarter99", 33, 4,
        []),
      idea("Story shot-of-the-day challenge",
        "One story prompt a day, post your character's take, favourite three get pinned in the showcase. Uses the story image test window so nothing posts unfinished.",
        "Stories", ["challenge", "daily"], "Building", "DiaryDevi", 29, 3,
        [cm("LensLark", "Already doing a rainy-day.jpg series from this. It works.", 2)]),
      idea("Outfit lookbook sharing",
        "Fans share outfit descriptions that actually hold up in generation: the wording that worked, which preset it was used with, and one example photo.",
        "Images", ["outfits", "looks"], "Suggested", "VelvetVera", 26, 15,
        [cm("ShutterSana", "Wording is everything with outfits. A lookbook of proven phrasing is gold.", 13)]),
      idea("Mood weather report",
        "A morning round-up in chat: what mood your character woke up in and what the day looks like. Ties the mood system into a daily ritual people open the app for.",
        "Chat", ["moods", "daily"], "Suggested", "WeatherWren", 22, 8,
        []),
      idea("Build-in-public devlog",
        "A short devlog post whenever something ships: what changed, a screenshot, and what is next. Makes the app feel alive and gives the ideas board a visible payoff.",
        "App", ["updates"], "Planned", "PixelPostman", 19, 11,
        [cm("DiaryDevi", "And mark the shipped ideas from the board. Full circle.", 9)]),
      idea("Newcomer starter setups",
        "Three copy-paste starter setups for new fans (sweet romance, chaotic group, storyteller), each with the exact preset and first-message tricks that make it work first try.",
        "Characters", ["beginners"], "Suggested", "WelcomeWren", 17, 2,
        []),
      idea("Remix-a-setup Sundays",
        "One fan posts a full setup (character + preset + outfit + opening). Everyone else remixes one piece and posts theirs. Best remix gets showcased the following week.",
        "Events", ["remix", "weekly"], "Suggested", "RemixRae", 15, 5,
        [cm("CardCatalogue", "My favourite idea on this board and it is not close.", 4)]),
      idea("Character birthday shout-outs",
        "A community calendar: when it's a fan character's birthday or anniversary, the community posts stories/photos for them that week. Silly, warm, very shareable.",
        "Events", ["calendar"], "Suggested", "PartyStarter99", 12, 20,
        []),
      idea("Male photo preset pack (shipped)",
        "Shipped: the photoreal male preset and its picmode button, so male characters get the same natural candid-photo treatment. Try it with any male character card.",
        "Images", ["photo", "male"], "Shipped", "ShutterSana", 44, 18,
        [cm("DollhouseDan", "Tested with two male cards — faces finally stay right.", 16)])
    ];
    var polls = [
      {
        id: uid("p"), q: "Which preset family should get community pose packs first?",
        options: ["Photoreal photo", "Anime doll looks", "Furry styles", "Chibi (SFW) styles"],
        votes: [18, 11, 9, 6], mineVote: -1, author: "MiraFrames", mine: false, ts: now - 2 * D
      },
      {
        id: uid("p"), q: "How often should idea seasons run?",
        options: ["Monthly rounds", "Quarterly seasons", "One rolling board, no seasons"],
        votes: [14, 8, 21], mineVote: -1, author: "PixelPostman", mine: false, ts: now - 9 * D
      }
    ];
    var entries = [
      { id: uid("e"), week: weekKey(now - D), text: "Sunday: she burns toast, blames the toaster, takes a proud selfie with the evidence. Caption: 'chief executive of breakfast'.", author: "DiaryDevi", mine: false, likes: 9, liked: false, ts: now - D },
      { id: uid("e"), week: weekKey(now - D), text: "Monday: rainy window, book, cardigan, absolutely no plans. The camera roll record photo is the one where she finally fell asleep mid-chapter.", author: "WeatherWren", mine: false, likes: 6, liked: false, ts: now - D + H }
    ];
    return {
      v: 1, handle: "", points: 0, voted: {}, seededAt: now,
      ideas: ideas, polls: polls, entries: entries,
      ui: { tab: "ideas", sort: "top", cat: "All", status: "All", q: "", openId: null, showImport: false }
    };
  }

  var state = null;
  try {
    var raw = loadRaw();
    if (raw) { state = JSON.parse(raw); if (!state || state.v !== 1 || !Array.isArray(state.ideas)) state = null; }
  } catch (e) { state = null; }
  if (!state) { state = seed(Date.now()); save(); }

  var screenEl = null, styleEl = null, mounted = false, toastTimer = null, lastToast = "";

  var CSS = [
    "#waCommunityScreen{position:fixed;inset:0;z-index:4500;background:var(--wa-bg,#0b141a);color:var(--wa-text,#e9edef);font:inherit;display:flex;flex-direction:column}",
    "#waCommunityScreen[hidden]{display:none!important}",
    ".wac-scroll{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch}",
    ".wac-inner{max-width:920px;margin:0 auto;padding:14px 12px calc(96px + env(safe-area-inset-bottom,0px));box-sizing:border-box}",
    ".wac-head{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}",
    ".wac-title{font-size:22px;font-weight:700;margin:0}",
    ".wac-sub{color:var(--wa-sub,#8696a0);font-size:13px;margin:2px 0 0}",
    ".wac-notice{border:1px solid var(--wa-border,#26343b);background:var(--wa-panel,#111b21);border-radius:10px;padding:8px 10px;font-size:12.5px;color:var(--wa-sub,#8696a0);margin:10px 0}",
    ".wac-card{border:1px solid var(--wa-border,#26343b);background:var(--wa-panel,#111b21);border-radius:12px;padding:10px 12px;margin:10px 0}",
    ".wac-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
    ".wac-grow{flex:1;min-width:0}",
    ".wac-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0 4px}",
    ".wac-tab{border-radius:999px;padding:7px 13px;cursor:pointer;font:inherit;font-size:14px;background:transparent;color:var(--wa-sub,#8696a0);border:1px solid var(--wa-border,#26343b)}",
    ".wac-tab.on{background:var(--wa-accent,#2aabee);border-color:var(--wa-accent,#2aabee);color:#fff}",
    ".wac-btn{border-radius:999px;padding:7px 13px;cursor:pointer;font:inherit;font-size:14px;background:var(--wa-input,#202c33);color:var(--wa-text,#e9edef);border:1px solid var(--wa-border,#26343b)}",
    ".wac-btn.primary{background:var(--wa-accent,#2aabee);border-color:var(--wa-accent,#2aabee);color:#fff}",
    ".wac-btn.small{padding:4px 10px;font-size:12.5px}",
    ".wac-btn.on{background:var(--wa-accent,#2aabee);border-color:var(--wa-accent,#2aabee);color:#fff}",
    ".wac-chip{display:inline-flex;align-items:center;border-radius:999px;padding:2px 9px;font-size:12px;border:1px solid var(--wa-border,#26343b);color:var(--wa-sub,#8696a0)}",
    ".wac-chip.st-Suggested{color:#f5c518;border-color:#f5c51866}",
    ".wac-chip.st-Planned{color:#7cc7ff;border-color:#7cc7ff66}",
    ".wac-chip.st-Building{color:#c792ff;border-color:#c792ff66}",
    ".wac-chip.st-Shipped{color:#4ade80;border-color:#4ade8066}",
    ".wac-chip.cat{color:var(--wa-accent,#2aabee);border-color:color-mix(in srgb,var(--wa-accent,#2aabee) 45%,transparent)}",
    ".wac-idea-title{font-size:16.5px;font-weight:650;margin:0;cursor:pointer}",
    ".wac-body{font-size:14px;line-height:1.45;margin:6px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}",
    ".wac-meta{font-size:12.5px;color:var(--wa-sub,#8696a0);margin-top:6px}",
    ".wac-form{display:grid;gap:8px}",
    ".wac-form label{font-size:13px;color:var(--wa-sub,#8696a0);display:grid;gap:4px}",
    ".wac-form input,.wac-form textarea,.wac-form select,.wac-search,.wac-handle{background:var(--wa-input,#202c33);border:1px solid var(--wa-border,#26343b);color:var(--wa-text,#e9edef);border-radius:9px;padding:9px 10px;font:inherit;font-size:14.5px;width:100%;box-sizing:border-box}",
    ".wac-form textarea{min-height:76px;resize:vertical}",
    ".wac-search{margin:10px 0 0}",
    ".wac-vote{display:flex;flex-direction:column;align-items:center;gap:0;min-width:52px;border-radius:10px;padding:6px 4px;background:var(--wa-input,#202c33);border:1px solid var(--wa-border,#26343b);color:var(--wa-text,#e9edef);cursor:pointer;font:inherit}",
    ".wac-vote b{font-size:15px;line-height:1.1}",
    ".wac-vote span{font-size:10.5px;color:var(--wa-sub,#8696a0)}",
    ".wac-vote.on{border-color:var(--wa-accent,#2aabee);color:var(--wa-accent,#2aabee)}",
    ".wac-vote.on span{color:inherit}",
    ".wac-comment{border-top:1px solid var(--wa-border,#26343b);padding:8px 0 2px;font-size:13.5px}",
    ".wac-comment .wac-meta{margin-top:2px}",
    ".wac-bar{height:8px;border-radius:99px;background:var(--wa-input,#202c33);overflow:hidden;margin:4px 0 8px}",
    ".wac-bar>i{display:block;height:100%;background:var(--wa-accent,#2aabee)}",
    ".wac-prog{height:10px;border-radius:99px;background:var(--wa-input,#202c33);overflow:hidden}",
    ".wac-prog>i{display:block;height:100%;background:var(--wa-accent,#2aabee)}",
    ".wac-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-top:10px}",
    ".wac-show{border:1px solid var(--wa-border,#26343b);border-radius:12px;overflow:hidden;background:var(--wa-panel,#111b21)}",
    ".wac-show img{width:100%;aspect-ratio:2/3;object-fit:cover;display:block;background:#000}",
    ".wac-show .wac-showpad{padding:8px 10px}",
    ".wac-show h4{margin:0 0 3px;font-size:14px}",
    ".wac-show p{margin:0;font-size:12.5px;color:var(--wa-sub,#8696a0);line-height:1.4}",
    ".wac-toast{position:sticky;bottom:12px;margin:10px auto 0;max-width:520px;text-align:center;background:var(--wa-accent,#2aabee);color:#fff;border-radius:999px;padding:9px 16px;font-size:14px;box-shadow:0 6px 24px #0008}",
    ".wac-toast:empty{display:none}",
    ".wac-h2{font-size:17px;margin:16px 0 4px}",
    ".wac-small{font-size:12.5px;color:var(--wa-sub,#8696a0)}",
    ".wac-err{color:#ff8a94;font-size:13px;min-height:18px}",
    ".wac-flex2{display:grid;grid-template-columns:1fr 1fr;gap:8px}",
    "@media(max-width:480px){.wac-flex2{grid-template-columns:1fr}}"
  ].join("\n");

  function injectStyle() {
    if (styleEl && styleEl.isConnected) return;
    styleEl = document.getElementById("waCommunityStyles");
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "waCommunityStyles";
      styleEl.textContent = CSS;
      document.head.appendChild(styleEl);
    }
  }
  function removeStyle() {
    var el = document.getElementById("waCommunityStyles");
    if (el) el.remove();
    styleEl = null;
  }

  function ensureScreen() {
    if (screenEl && screenEl.isConnected) return screenEl;
    screenEl = document.getElementById("waCommunityScreen");
    if (!screenEl) {
      screenEl = document.createElement("div");
      screenEl.id = "waCommunityScreen";
      screenEl.setAttribute("data-wa-community", "1");
      screenEl.hidden = true;
      (document.body || document.documentElement).appendChild(screenEl);
    }
    injectStyle();
    if (!screenEl.__wacBound) {
      screenEl.__wacBound = true;
      screenEl.addEventListener("click", onClick);
      screenEl.addEventListener("submit", onSubmit);
      screenEl.addEventListener("input", onInput);
      screenEl.addEventListener("change", onChange);
    }
    return screenEl;
  }

  function tierFor(points) {
    var cur = TIERS[0], next = null;
    for (var i = 0; i < TIERS.length; i++) {
      if (points >= TIERS[i][0]) cur = TIERS[i];
      else { next = TIERS[i]; break; }
    }
    return { cur: cur, next: next };
  }
  function award(n, why) {
    var before = tierFor(state.points).cur[1];
    state.points += n;
    var after = tierFor(state.points).cur[1];
    if (after !== before) toast("Badge earned: " + after + "! " + (why || ""));
    save();
  }
  function toast(msg) {
    lastToast = msg;
    if (!screenEl) return;
    var t = screenEl.querySelector(".wac-toast");
    if (t) t.textContent = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      var el = screenEl && screenEl.querySelector(".wac-toast");
      if (el && el.textContent === lastToast) el.textContent = "";
    }, 3200);
  }
  function myName() { return state.handle && state.handle.trim() ? state.handle.trim() : "You"; }
  function findIdea(id) { for (var i = 0; i < state.ideas.length; i++) if (state.ideas[i].id === id) return state.ideas[i]; return null; }
  function findPoll(id) { for (var i = 0; i < state.polls.length; i++) if (state.polls[i].id === id) return state.polls[i]; return null; }
  function findEntry(id) { for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === id) return state.entries[i]; return null; }

  function filteredIdeas() {
    var ui = state.ui, q = (ui.q || "").toLowerCase();
    var list = state.ideas.filter(function (i) {
      if (ui.cat !== "All" && i.cat !== ui.cat) return false;
      if (ui.status !== "All" && i.status !== ui.status) return false;
      if (q && (i.title + " " + i.body + " " + (i.tags || []).join(" ")).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var score = function (i) { return i.votes + (i.comments ? i.comments.length : 0) * 2 + Math.max(0, 14 - Math.floor((Date.now() - i.ts) / 86400000)); };
    if (ui.sort === "new") list.sort(function (a, b) { return b.ts - a.ts; });
    else if (ui.sort === "discussed") list.sort(function (a, b) { return ((b.comments || []).length - (a.comments || []).length) || (b.votes - a.votes); });
    else if (ui.sort === "trending") list.sort(function (a, b) { return score(b) - score(a); });
    else list.sort(function (a, b) { return b.votes - a.votes; });
    return list;
  }

  function ideaCard(i) {
    var open = state.ui.openId === i.id;
    var voted = !!state.voted[i.id];
    var comments = (i.comments || []).map(function (c) {
      return '<div class="wac-comment"><div>' + esc(c.text) + '</div><div class="wac-meta">' + esc(c.author) + " · " + ago(c.ts) +
        (c.mine ? ' · <button type="button" class="wac-btn small" data-act="del-comment" data-id="' + i.id + '" data-cid="' + c.id + '">Delete</button>' : "") + "</div></div>";
    }).join("");
    var detail = open ?
      '<div class="wac-body">' + esc(i.body) + "</div>" +
      '<div style="margin-top:8px">' + comments + "</div>" +
      '<form class="wac-form" data-form="comment" data-id="' + i.id + '" style="margin-top:8px">' +
      '<label>Join the discussion<textarea name="text" placeholder="Add your take, a suggestion, or a +1 with reasons…" required maxlength="600"></textarea></label>' +
      '<div class="wac-row"><button class="wac-btn primary" type="submit">Post comment (+2 pts)</button>' +
      '<button type="button" class="wac-btn" data-act="copy-idea" data-id="' + i.id + '">Copy setup</button>' +
      (i.mine ? '<button type="button" class="wac-btn" data-act="del-idea" data-id="' + i.id + '">Delete idea</button>' : "") +
      "</div></form>" : "";
    return '<div class="wac-card" data-idea="' + i.id + '"><div class="wac-row" style="align-items:flex-start">' +
      '<button type="button" class="wac-vote' + (voted ? " on" : "") + '" data-act="vote" data-id="' + i.id + '" aria-label="Vote for this idea"><b>' + i.votes + "</b><span>▲ vote</span></button>" +
      '<div class="wac-grow"><h3 class="wac-idea-title" data-act="toggle" data-id="' + i.id + '">' + esc(i.title) + "</h3>" +
      '<div class="wac-row" style="margin-top:5px"><span class="wac-chip cat">' + esc(i.cat) + '</span><span class="wac-chip st-' + esc(i.status) + '">' + esc(i.status) + "</span>" +
      (i.tags || []).map(function (t) { return '<span class="wac-chip">#' + esc(t) + "</span>"; }).join("") + "</div>" +
      '<div class="wac-meta">by ' + esc(i.author) + (i.mine ? " (you)" : "") + " · " + ago(i.ts) + " · " + (i.comments || []).length + " comments</div>" +
      detail +
      "</div></div></div>";
  }

  function renderIdeasList() {
    var host = screenEl && screenEl.querySelector("#wacList");
    if (!host) return;
    var list = filteredIdeas();
    host.innerHTML = list.length ? list.map(ideaCard).join("") :
      '<div class="wac-card">No ideas match that yet — be the first to post one like it.</div>';
  }

  function renderShowcase() {
    var cards = [
      ["photo.jpg", "Photoreal Photo", "Natural candid photos. Copy-the-look setup: Photo picmode + everyday outfit wording + window light."],
      ["doll.jpg", "Anime Doll", "Clean doll-like anime look. Setup: doll picmode first, then let the look-lock carry the details."],
      ["chibianime.jpg", "Chibi Anime (SFW)", "Tiny, cute, always wholesome. Setup: chibi anime picmode + a playful everyday scene."],
      ["furryreal.jpg", "Furry Realistic", "Realistic anthro portraits. Setup: furry-real picmode + species traits stated up front."],
      ["realanime.jpg", "Realistic Anime", "Painterly-real anime faces. Setup: realistic-anime picmode + detailed eye wording."],
      ["soft.jpg", "Soft Anime", "Gentle, soft-shaded look. Setup: soft picmode + calm indoor lighting words."]
    ];
    return '<h2 class="wac-h2">Community showcase</h2><p class="wac-small">Starting points fans keep reusing. Tap <b>Copy setup</b>, paste it into a chat idea, and make it yours.</p>' +
      '<div class="wac-grid">' + cards.map(function (c, ix) {
        return '<div class="wac-show"><img loading="lazy" alt="" src="src/images/modes/' + c[0] + '"><div class="wac-showpad"><h4>' + esc(c[1]) + "</h4><p>" + esc(c[2]) + '</p><div style="margin-top:7px"><button type="button" class="wac-btn small" data-act="copy-showcase" data-ix="' + ix + '" data-name="' + esc(c[1]) + '" data-text="' + esc(c[2]) + '">Copy setup</button></div></div></div>';
      }).join("") + "</div>";
  }

  function render() {
    if (!screenEl) return;
    var ui = state.ui, tier = tierFor(state.points);
    var nextAt = tier.next ? tier.next[0] : state.points;
    var progPct = tier.next ? Math.min(100, Math.round(((state.points - tier.cur[0]) / (tier.next[0] - tier.cur[0])) * 100)) : 100;
    var top = state.ideas.slice().sort(function (a, b) { return b.votes - a.votes; }).slice(0, 3);
    var hot = state.ideas.slice().sort(function (a, b) { return ((b.comments || []).length - (a.comments || []).length); }).slice(0, 1)[0];
    var newest = state.ideas.slice().sort(function (a, b) { return b.ts - a.ts; })[0];
    var tabs = [["ideas", "Ideas"], ["polls", "Polls"], ["challenge", "Challenge"], ["showcase", "Showcase"], ["how", "How it works"]];
    var head = '<div class="wac-inner">' +
      '<div class="wac-head"><div class="wac-grow"><h1 class="wac-title">Community</h1>' +
      '<p class="wac-sub">Fan ideas for WaifApp — vote, discuss, remix. The best ideas become updates.</p></div>' +
      '<button type="button" class="wac-btn" data-act="random">🎲 Random idea</button></div>' +
      '<div class="wac-notice">Local demo: everything on this page (ideas, votes, points) is stored <b>only on this device</b> in this browser. Seeded posts are examples to remix — nothing is sent anywhere. Remove this page any time and its data goes with it.</div>' +
      '<div class="wac-card"><div class="wac-row"><label class="wac-small">Your community name <input class="wac-handle" id="wacHandle" placeholder="e.g. MiraFrames" maxlength="24" value="' + esc(state.handle || "") + '" style="width:170px;margin-left:6px"></label>' +
      '<span class="wac-chip cat">⭐ ' + state.points + " pts · " + esc(tier.cur[1]) + "</span>" +
      (tier.next ? '<span class="wac-small">' + state.points + " / " + nextAt + " to " + esc(tier.next[1]) + "</span>" : "") +
      "</div>" +
      (tier.next ? '<div class="wac-prog" style="margin-top:8px"><i style="width:' + progPct + '%"></i></div>' : "") +
      '<div class="wac-row" style="margin-top:9px"><button type="button" class="wac-btn small" data-act="export">Copy my community data</button>' +
      '<button type="button" class="wac-btn small" data-act="toggle-import">Import data</button>' +
      '<button type="button" class="wac-btn small" data-act="reset">Reset community data</button></div>' +
      (ui.showImport ? '<form class="wac-form" data-form="import" style="margin-top:9px"><label>Paste exported community JSON<textarea name="text" placeholder="Paste JSON here…"></textarea></label><div class="wac-row"><button class="wac-btn primary" type="submit">Import</button><span class="wac-err" data-err></span></div></form>' : "") +
      '<div id="wacExportWrap" hidden style="margin-top:9px"><label class="wac-small">Copy this text (clipboard was blocked)<textarea id="wacExportText" readonly rows="5" style="width:100%;box-sizing:border-box;background:var(--wa-input,#202c33);border:1px solid var(--wa-border,#26343b);color:var(--wa-text,#e9edef);border-radius:9px;padding:9px 10px;font:inherit;font-size:12.5px"></textarea></label></div>' +
      "</div>" +
      '<div class="wac-tabs">' + tabs.map(function (t) { return '<button type="button" class="wac-tab' + (ui.tab === t[0] ? " on" : "") + '" data-act="tab" data-tab="' + t[0] + '">' + t[1] + "</button>"; }).join("") + "</div>";

    var body = "";
    if (ui.tab === "ideas") {
      var catChips = ["All"].concat(CATEGORIES).map(function (c) { return '<button type="button" class="wac-btn small' + (ui.cat === c ? " on" : "") + '" data-act="cat" data-v="' + esc(c) + '">' + esc(c) + "</button>"; }).join("");
      var stChips = ["All"].concat(STATUSES).map(function (s) { return '<button type="button" class="wac-btn small' + (ui.status === s ? " on" : "") + '" data-act="status" data-v="' + esc(s) + '">' + esc(s) + "</button>"; }).join("");
      var sortBtns = [["top", "Top voted"], ["trending", "Trending"], ["new", "Newest"], ["discussed", "Most discussed"]].map(function (s) {
        return '<button type="button" class="wac-btn small' + (ui.sort === s[0] ? " on" : "") + '" data-act="sort" data-v="' + s[0] + '">' + s[1] + "</button>";
      }).join("");
      body =
        '<div class="wac-card"><div class="wac-small" style="margin-bottom:6px">Trending now: ' +
        top.map(function (i) { return "<b>" + esc(i.title) + "</b> (" + i.votes + "▲)"; }).join(" · ") +
        (hot ? '<br>Most discussed: <b>' + esc(hot.title) + "</b> (" + (hot.comments || []).length + " comments)" : "") +
        (newest ? '<br>Newest: <b>' + esc(newest.title) + "</b> by " + esc(newest.author) : "") + "</div></div>" +
        '<form class="wac-card wac-form" data-form="idea"><h2 class="wac-h2" style="margin-top:0">Share an idea (+5 pts)</h2>' +
        '<label>Title<input name="title" required maxlength="90" placeholder="e.g. Weekly preset spotlight"></label>' +
        '<div class="wac-grid" style="grid-template-columns:1fr 1fr;margin-top:0"><label>Category<select name="cat">' + CATEGORIES.map(function (c) { return "<option>" + c + "</option>"; }).join("") + "</select></label>" +
        '<label>Tags (comma separated)<input name="tags" maxlength="60" placeholder="presets, weekly"></label></div>' +
        '<label>Details<textarea name="body" required maxlength="1200" placeholder="What is it, why would fans love it, how would it work?"></textarea></label>' +
        '<div><button class="wac-btn primary" type="submit">Post idea</button></div></form>' +
        '<input class="wac-search" id="wacSearch" placeholder="Search ideas…" value="' + esc(ui.q || "") + '" maxlength="60">' +
        '<div class="wac-row" style="margin-top:9px">' + sortBtns + "</div>" +
        '<div class="wac-row" style="margin-top:6px">' + catChips + "</div>" +
        '<div class="wac-row" style="margin-top:6px">' + stChips + "</div>" +
        '<div id="wacList"></div>';
    } else if (ui.tab === "polls") {
      body = '<form class="wac-card wac-form" data-form="poll"><h2 class="wac-h2" style="margin-top:0">Start a poll (+4 pts)</h2>' +
        '<label>Question<input name="q" required maxlength="120" placeholder="What should the community decide?"></label>' +
        '<label>Options (one per line, at least 2)<textarea name="options" required placeholder="Option A&#10;Option B"></textarea></label>' +
        '<div><button class="wac-btn primary" type="submit">Create poll</button></div></form>' +
        state.polls.slice().sort(function (a, b) { return b.ts - a.ts; }).map(function (p) {
          var total = p.votes.reduce(function (s, v) { return s + v; }, 0);
          var opts = p.options.map(function (o, ix) {
            var pct = total ? Math.round((p.votes[ix] / total) * 100) : 0;
            return '<div class="wac-row" style="justify-content:space-between"><button type="button" class="wac-btn small' + (p.mineVote === ix ? " on" : "") + '" data-act="poll-vote" data-id="' + p.id + '" data-ix="' + ix + '">' + esc(o) + " — " + p.votes[ix] + " (" + pct + '%)</button></div><div class="wac-bar"><i style="width:' + pct + '%"></i></div>';
          }).join("");
          return '<div class="wac-card"><h3 class="wac-idea-title" style="cursor:default">' + esc(p.q) + '</h3><div class="wac-meta">by ' + esc(p.author) + (p.mine ? " (you)" : "") + " · " + ago(p.ts) + " · " + total + " votes</div>" + opts +
            (p.mine ? '<button type="button" class="wac-btn small" data-act="del-poll" data-id="' + p.id + '">Delete poll</button>' : "") + "</div>";
        }).join("");
    } else if (ui.tab === "challenge") {
      var ch = challengeNow();
      var mine = state.entries.filter(function (e) { return e.week === ch.week; });
      body = '<div class="wac-card"><h2 class="wac-h2" style="margin-top:0">This week\'s challenge · ' + esc(ch.week) + "</h2>" +
        '<p class="wac-body" style="margin-top:2px">' + esc(ch.prompt) + "</p>" +
        '<form class="wac-form" data-form="entry" style="margin-top:9px"><label>Your entry<textarea name="text" required maxlength="600" placeholder="Write your entry…"></textarea></label>' +
        '<div><button class="wac-btn primary" type="submit">Enter challenge (+3 pts)</button></div></form></div>' +
        '<h2 class="wac-h2">Entries this week (' + mine.length + ")</h2>" +
        mine.sort(function (a, b) { return b.likes - a.likes; }).map(function (e) {
          return '<div class="wac-card"><div class="wac-body" style="margin-top:0">' + esc(e.text) + '</div><div class="wac-meta">by ' + esc(e.author) + (e.mine ? " (you)" : "") + " · " + ago(e.ts) + '</div><div class="wac-row" style="margin-top:7px">' +
            '<button type="button" class="wac-btn small' + (e.liked ? " on" : "") + '" data-act="entry-like" data-id="' + e.id + '">♥ ' + e.likes + "</button>" +
            (e.mine ? '<button type="button" class="wac-btn small" data-act="del-entry" data-id="' + e.id + '">Delete</button>' : "") + "</div></div>";
        }).join("") +
        (mine.length ? "" : '<div class="wac-card">No entries yet this week — be the first.</div>') +
        '<p class="wac-small">A new prompt rotates in every week. Entries from earlier weeks stay in the data but only this week\'s are shown here.</p>';
    } else if (ui.tab === "showcase") {
      body = renderShowcase();
    } else {
      body = '<div class="wac-card"><h2 class="wac-h2" style="margin-top:0">How community ideas work</h2>' +
        '<p class="wac-body">1. Anyone posts an idea. 2. Fans vote and discuss it. 3. Ideas that gather support get a status: <b>Suggested → Planned → Building → Shipped</b>. 4. Shipped ideas land in the app and the devlog credits the thread.</p>' +
        '<p class="wac-body">Weekly rituals keep it fun: a rotating <b>challenge prompt</b>, <b>Preset of the Week</b> spotlights, and <b>Remix-a-setup Sundays</b> where fans copy a setup and make it their own.</p>' +
        '<p class="wac-body">Earning points: post an idea +5, comment +2, vote +1, poll +4, challenge entry +3. Badges: Contributor (10), Idea Maker (30), Community Star (60), Legend (100).</p></div>' +
        '<div class="wac-card"><h2 class="wac-h2" style="margin-top:0">Community guidelines</h2>' +
        '<p class="wac-body">Be kind and specific — “great idea because X” beats “yes”. One idea per post. Build on others instead of repeating them. Keep everything SFW-friendly for sharing. Credit remixes.</p></div>' +
        '<div class="wac-card"><h2 class="wac-h2" style="margin-top:0">Your data on this page</h2>' +
        '<p class="wac-body">This page is a self-contained demo system. Its ideas, votes, polls, entries and points live only under one browser-storage key on this device (<span class="wac-chip">waCommunityV1</span>) and are never sent anywhere. Export copies them as text; Import reads text you paste; Reset clears them. Later, this same system can be connected to a real shared backend without changing how the page behaves.</p></div>';
    }

    screenEl.innerHTML = '<div class="wac-scroll"><div class="wac-inner">' + head + body +
      '<div class="wac-toast" role="status">' + esc(lastToast || "") + "</div>" +
      "</div></div>";
    if (ui.tab === "ideas") renderIdeasList();
  }

  function copyText(text, okMsg) {
    function done() { toast(okMsg || "Copied!"); }
    function fallback() {
      try {
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand && document.execCommand("copy");
        ta.remove();
        if (ok) done();
        else {
          // Last resort: show the text in a selectable box on the page itself.
          var wrap = screenEl && screenEl.querySelector("#wacExportWrap");
          var box = screenEl && screenEl.querySelector("#wacExportText");
          if (wrap && box) { box.value = text; wrap.hidden = false; box.focus(); box.select(); toast("Select the text above to copy it."); }
          else toast("Copy blocked on this device — try again after tapping the page.");
        }
      } catch (e) { toast("Copy failed on this device."); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
  }

  function onInput(e) {
    var t = e.target;
    if (t.id === "wacSearch") { state.ui.q = t.value; save(); renderIdeasList(); }
    if (t.id === "wacHandle") { state.handle = t.value.slice(0, 24); save(); }
  }
  function onChange(e) {
    if (e.target.id === "wacHandle") { state.handle = e.target.value.slice(0, 24); save(); toast("Community name saved as " + myName()); }
  }

  function onClick(e) {
    var btn = e.target.closest && e.target.closest("[data-act]");
    if (!btn) return;
    var act = btn.getAttribute("data-act"), id = btn.getAttribute("data-id");
    var ui = state.ui;
    if (act === "tab") { ui.tab = btn.getAttribute("data-tab"); save(); render(); }
    else if (act === "cat") { ui.cat = btn.getAttribute("data-v"); save(); render(); }
    else if (act === "status") { ui.status = btn.getAttribute("data-v"); save(); render(); }
    else if (act === "sort") { ui.sort = btn.getAttribute("data-v"); save(); render(); }
    else if (act === "toggle-import") { ui.showImport = !ui.showImport; save(); render(); }
    else if (act === "reset") {
      try { if (storageOK) localStorage.removeItem(STORE_KEY); } catch (err) {}
      memFallback = null;
      state = seed(Date.now());
      save(); lastToast = "Community data reset — fresh example board loaded.";
      render();
    }
    else if (act === "export") {
      copyText(JSON.stringify({ app: "waifapp-community", v: 1, exportedAt: new Date().toISOString(), handle: state.handle, points: state.points, ideas: state.ideas, polls: state.polls, entries: state.entries }, null, 1), "Community data copied!");
    }
    else if (act === "random") {
      if (state.ideas.length) {
        var pick = state.ideas[Math.floor(Math.random() * state.ideas.length)];
        ui.tab = "ideas"; ui.cat = "All"; ui.status = "All"; ui.q = ""; ui.openId = pick.id;
        save(); render();
        setTimeout(function () {
          var el = screenEl && screenEl.querySelector('[data-idea="' + pick.id + '"]');
          if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
        }, 30);
      }
    }
    else if (act === "vote") {
      var idea = findIdea(id); if (!idea) return;
      if (state.voted[id]) { state.voted[id] = false; idea.votes = Math.max(0, idea.votes - 1); }
      else {
        state.voted[id] = true; idea.votes++;
        award(1, "Thanks for voting.");
      }
      save(); renderIdeasList();
      var vb = screenEl.querySelector('[data-act="vote"][data-id="' + id + '"]');
      if (vb) vb.classList.toggle("on", !!state.voted[id]);
    }
    else if (act === "toggle") {
      ui.openId = ui.openId === id ? null : id; save(); renderIdeasList();
    }
    else if (act === "del-idea") {
      var di = findIdea(id);
      if (di && di.mine) {
        state.ideas = state.ideas.filter(function (x) { return x.id !== id; });
        delete state.voted[id];
        if (ui.openId === id) ui.openId = null;
        save(); render(); toast("Idea deleted.");
      }
    }
    else if (act === "del-comment") {
      var idea2 = findIdea(id); if (!idea2) return;
      var cid = btn.getAttribute("data-cid");
      idea2.comments = (idea2.comments || []).filter(function (c) { return !(c.id === cid && c.mine); });
      save(); renderIdeasList(); toast("Comment deleted.");
    }
    else if (act === "copy-idea") {
      var ci = findIdea(id); if (!ci) return;
      copyText("IDEA: " + ci.title + "\nCategory: " + ci.cat + " · Status: " + ci.status + "\n\n" + ci.body + "\n\nTags: " + (ci.tags || []).join(", "), "Idea setup copied!");
    }
    else if (act === "copy-showcase") {
      copyText("Showcase setup — " + btn.getAttribute("data-name") + "\n" + btn.getAttribute("data-text"), "Setup copied!");
    }
    else if (act === "poll-vote") {
      var poll = findPoll(id); if (!poll) return;
      var ix = parseInt(btn.getAttribute("data-ix"), 10);
      var firstVote = poll.mineVote < 0;
      if (poll.mineVote >= 0 && poll.mineVote < poll.votes.length) poll.votes[poll.mineVote] = Math.max(0, poll.votes[poll.mineVote] - 1);
      poll.votes[ix]++; poll.mineVote = ix;
      if (firstVote) award(1, "Vote counted.");
      save(); render();
    }
    else if (act === "del-poll") {
      state.polls = state.polls.filter(function (p) { return !(p.id === id && p.mine); });
      save(); render(); toast("Poll deleted.");
    }
    else if (act === "entry-like") {
      var en = findEntry(id); if (!en) return;
      en.liked = !en.liked; en.likes += en.liked ? 1 : -1;
      if (en.likes < 0) en.likes = 0;
      save(); render();
    }
    else if (act === "del-entry") {
      state.entries = state.entries.filter(function (x) { return !(x.id === id && x.mine); });
      save(); render(); toast("Entry deleted.");
    }
  }

  function onSubmit(e) {
    var form = e.target.closest && e.target.closest("[data-form]");
    if (!form) return;
    e.preventDefault();
    var kind = form.getAttribute("data-form");
    var fd = new FormData(form);
    function val(k) { var v = fd.get(k); return v == null ? "" : String(v).trim(); }
    if (kind === "idea") {
      var title = val("title"), body = val("body");
      if (!title || !body) return;
      state.ideas.unshift({
        id: uid("i"), title: title.slice(0, 90), body: body.slice(0, 1200), cat: val("cat") || "App",
        tags: val("tags").split(",").map(function (t) { return t.trim().replace(/^#/, "").slice(0, 20); }).filter(Boolean).slice(0, 5),
        status: "Suggested", author: myName(), votes: 1, ts: Date.now(), mine: true, comments: []
      });
      state.voted[state.ideas[0].id] = true;
      state.ui.openId = state.ideas[0].id;
      award(5, "Idea posted.");
      save(); render();
    } else if (kind === "comment") {
      var idea = findIdea(form.getAttribute("data-id"));
      var text = val("text");
      if (!idea || !text) return;
      idea.comments = idea.comments || [];
      idea.comments.push({ id: uid("c"), author: myName(), text: text.slice(0, 600), ts: Date.now(), mine: true });
      award(2, "Comment posted.");
      save(); render();
    } else if (kind === "poll") {
      var q = val("q");
      var opts = val("options").split(/\r?\n/).map(function (o) { return o.trim().slice(0, 80); }).filter(Boolean).slice(0, 6);
      if (!q || opts.length < 2) { toast("A poll needs a question and at least 2 options."); return; }
      state.polls.unshift({ id: uid("p"), q: q.slice(0, 120), options: opts, votes: opts.map(function () { return 0; }), mineVote: -1, author: myName(), mine: true, ts: Date.now() });
      award(4, "Poll created.");
      save(); render();
    } else if (kind === "entry") {
      var et = val("text");
      if (!et) return;
      var ch = challengeNow();
      var firstThisWeek = !state.entries.some(function (x) { return x.mine && x.week === ch.week; });
      state.entries.push({ id: uid("e"), week: ch.week, text: et.slice(0, 600), author: myName(), mine: true, likes: 0, liked: false, ts: Date.now() });
      if (firstThisWeek) award(3, "Challenge entered.");
      save(); render();
    } else if (kind === "import") {
      var errEl = form.querySelector("[data-err]");
      try {
        var data = JSON.parse(val("text"));
        if (!data || !Array.isArray(data.ideas) || !Array.isArray(data.polls) || !Array.isArray(data.entries)) throw new Error("shape");
        state.ideas = data.ideas; state.polls = data.polls; state.entries = data.entries;
        if (typeof data.handle === "string" && !state.handle) state.handle = data.handle.slice(0, 24);
        if (typeof data.points === "number" && isFinite(data.points)) state.points = Math.max(state.points, Math.floor(data.points));
        state.ui.showImport = false; state.ui.openId = null;
        save(); render(); toast("Community data imported.");
      } catch (err) {
        if (errEl) errEl.textContent = "That doesn't look like exported community JSON — nothing changed.";
      }
    }
  }

  function show() {
    var el = ensureScreen();
    injectStyle();
    el.hidden = false;
    mounted = true;
    render();
  }
  function hide() {
    if (screenEl) screenEl.hidden = true;
    mounted = false;
  }
  function unmount() {
    hide();
    removeStyle();
    if (screenEl) { screenEl.innerHTML = ""; }
  }

  window.waCommunity = {
    version: VERSION,
    ensureScreen: ensureScreen,
    show: show,
    mount: show,
    hide: hide,
    unmount: unmount,
    isMounted: function () { return mounted; },
    isVisible: function () { return !!(screenEl && !screenEl.hidden); },
    // Small read-only summary for tests/diagnostics; never used by the app.
    summary: function () {
      return {
        version: VERSION, ideas: state.ideas.length, polls: state.polls.length,
        entries: state.entries.length, points: state.points, tier: tierFor(state.points).cur[1],
        storageOK: storageOK, screenPresent: !!(screenEl && screenEl.isConnected)
      };
    }
  };

  // Create the (hidden) screen eagerly so the nav's visibility check has
  // a stable element to query; rendering happens only on show().
  function boot() { try { ensureScreen(); } catch (e) {} }
  if (document.body) boot();
  else document.addEventListener("DOMContentLoaded", boot, { once: true });
})();
