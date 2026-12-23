/* ============================================================================
   spice-sets — extra automatic prompt blocks for the spice dial's extended
   "sexualized sets". Each set is one "spiceX" prompt provider driven by mood
   catalog groups (see MOOD_GROUPS in index.html). Every set has 100+ quoted
   demand/dirty-talk lines so scenes never loop the same few phrases.

   Loaded deferred right after src/storytools.js (see deferredSrcs in
   index.html). Depends only on window.aht from src/ahtools-core.js.
   All providers return null when unused (prefix-cache safe), are gated at
   spice >= 2 like the other spice blocks, and are silencable per chat via
   the prompt inspector (aht.blockLabels / Story-tools switches in gentools).

   Sets: oral, edging, overstim, exhibit, belly, marking, creampie, aftercare,
   reassure, filth, positions, backdoor (opt-in only), watersports (opt-in only).
   ========================================================================== */
(function () {
  "use strict";
  if (!window.aht || !window.aht.storytools) return;
  var A = window.aht;
  if (A.spiceSetsInstalled) return;
  A.spiceSetsInstalled = true;

  /* ---------------- shared helpers (mirrors storytools.js) ---------------- */
  function moodStringsOf(entry) {
    var out = [];
    if (!entry || typeof entry !== "object") return out;
    var raw = Array.isArray(entry.moods) ? entry.moods : (entry.mood ? [entry] : []);
    raw.forEach(function (m) {
      if (m && typeof m === "object" && m.mood) out.push(String(m.mood));
      else if (typeof m === "string" && m) out.push(m);
    });
    return out;
  }
  function exactHit(list) {
    return function (text) {
      var low = String(text == null ? "" : text).trim().toLowerCase();
      for (var i = 0; i < list.length; i++) {
        if (low === list[i]) return true;
      }
      return false;
    };
  }
  function whoFor(thread, keys) {
    var who = "each woman in the scene";
    if (!keys || !keys.length) return who;
    try {
      var people = A.peopleSync ? A.peopleSync(thread) : null;
      if (people) {
        var names = keys.map(function (k) {
          for (var i = 0; i < people.length; i++) {
            if (people[i].key === k) return people[i].name;
          }
          return null;
        }).filter(Boolean);
        if (names.length) return names.join(" and ");
      }
    } catch (e) {}
    return who;
  }
  async function whoForAsync(thread, keys) {
    var who = "each woman in the scene";
    if (!keys || !keys.length) return who;
    try {
      var people = await A.people(thread);
      var names = keys.map(function (k) {
        for (var i = 0; i < people.length; i++) {
          if (people[i].key === k) return people[i].name;
        }
        return null;
      }).filter(Boolean);
      if (names.length) who = names.join(" and ");
    } catch (e) {}
    return who;
  }
  function keysWithMoods(thread, hit) {
    var out = [];
    if (!thread || !thread.customData) return out;
    var moods = thread.customData.moods || {};
    Object.keys(moods).forEach(function (key) {
      if (moodStringsOf(moods[key]).some(hit)) out.push(key);
    });
    return out;
  }

  /* -------- family relationship + theme triggers (shared by sets 14-17) ----
     The four family sets fire on their exact moods, but ALSO when the
     relationship matrix the user set establishes an intimate family link, or
     when a story theme names that family pairing. Strictly opt-in, like the
     moods: generic kinship alone ("is the parent of") never fires anything —
     it takes an intimate/taboo phrase on the same pair (or role + intimate
     words in one custom phrase), and parent/child links additionally need a
     mother-side or father-side word (or pairing theme) to pick the set. */
  var FAM_ROLE_RE = {
    mother: /\bmother\b|\bmommy\b|\bmama\b|step-?mother\b|stepmom\b/,
    father: /\bfather\b|\bdaddy\b|\bpapa\b|step-?father\b|stepdad\b/,
    sibling: /\bsibling\b|\bbrother\b|\bsister\b|\btwin\b|step-?sibling\b/,
    extended: /\baunt\b|\buncle\b|\bcousin\b|\bniece\b|\bnephew\b/
  };
  var FAM_KIN_MAP = {
    "is a sibling of": "sibling", "is the twin of": "sibling", "is a step-sibling of": "sibling",
    "is a cousin of": "extended", "is the aunt of": "extended", "is the uncle of": "extended",
    "is the parent of": "parentchild", "is the child of": "parentchild",
    "is a step-parent of": "parentchild", "is a step-child of": "parentchild",
    "is the grandparent of": "parentchild", "is the grandchild of": "parentchild",
    "is the guardian of": "parentchild", "is the ward of": "parentchild",
    "is related to": "vague"
  };
  var FAM_KIN_RE = {
    sibling: /\bsibling\b|\btwin\b|step-?sibling/,
    extended: /\baunt\b|\buncle\b|\bcousin\b|\bniece\b|\bnephew\b/,
    parentchild: /\bparent\b|\bchild\b|\bson\b|\bdaughter\b|step-?parent\b|step-?child\b|grandparent\b|grandchild\b|guardian\b|ward\b|\bmother\b|\bfather\b|\bmommy\b|\bdaddy\b|\bmama\b|\bpapa\b/,
    vague: /\brelated\b/
  };
  var FAM_INTIMATE = [
    "loves", "is in love with", "is falling for", "has a crush on", "smitten with",
    "is infatuated with", "adores", "cherishes", "devoted to", "is attracted to",
    "is drawn to", "flirts with", "pines for", "longs for", "yearns for",
    "is dating", "is engaged to", "is betrothed to", "is married to", "is partnered with",
    "is having an affair with", "is secretly in love with", "is hiding feelings for",
    "has unrequited feelings for",
    "has slept with", "is sleeping with", "is having sex with", "is sexually involved with",
    "is in a sexual relationship with", "has a sexual history with", "used to sleep with",
    "is the lover of", "is the secret lover of", "is the affair partner of",
    "is a friends-with-benefits partner of", "is a fuckbuddy of", "is cheating on",
    "is in a taboo relationship with", "is having a taboo relationship with",
    "is in a forbidden relationship with", "is having a forbidden relationship with",
    "is in an incestuous relationship with", "is having an incestuous relationship with",
    "is hiding a taboo relationship with", "is hiding a forbidden relationship with",
    "is hiding an incestuous relationship with",
    "is pregnant by", "impregnated", "impregnated by", "has impregnated",
    "has been impregnated by", "was impregnated by", "got pregnant by",
    "is pregnant with the child of", "is carrying the child of", "is expecting a child with",
    "wants to impregnate", "wants to be impregnated by", "wants to get pregnant by",
    "wants a child with", "wants to have a child with", "is trying to impregnate",
    "is trying to get pregnant by", "is trying for a baby with", "is begging to be impregnated by",
    "fantasizes about impregnating", "fantasizes about being impregnated by",
    "dreams of being pregnant by", "is obsessed with impregnating",
    "is obsessed with being pregnant by", "has agreed to bear the child of",
    "has promised a child to", "offered to bear a child for", "is trying to seduce",
    "is seducing", "is seduced by", "desires", "lusts after", "is lusting after", "craves",
    "wants", "is secretly desperate for", "is sexually attracted to", "is turned on by",
    "is aroused by", "is fantasizing about", "teases"
  ];
  var FAM_INTIMATE_SET = {};
  FAM_INTIMATE.forEach(function (t) { FAM_INTIMATE_SET[t] = 1; });
  var FAM_STRONG_RE = /\b(lovers?|romance|romantic|dating|married|engaged|betrothed|partnered|affair|fuckbuddy|benefits|seduc\w*|lust\w*|arous\w*|incest\w*|taboo|forbidden|cheat\w*|pregnant|impregnat\w*|breed\w*|bedmate|sexual|sex)\b|sleeping with|slept with/;
  function famIntimateHit(low) {
    if (FAM_INTIMATE_SET[low]) return true;
    return FAM_STRONG_RE.test(low);
  }
  var FAM_THEME_PAIR = {
    mother: /mother-?son|oedipus complex|jocasta complex|oedipal/,
    father: /father-?daughter|electra complex/,
    sibling: /brother-?sister|siblings? (reunited as lovers|with benefits)|stepsiblings? in love|three siblings/,
    extended: /cousin|aunt-?nephew|uncle-?niece|stepmother-?stepson|stepfather-?stepdaughter/
  };
  var FAM_THEME_INTIMATE_RE = /lover|romanc|affair|incest|taboo|forbidden|pregnan|breed|\bbed\b|bride|wife|oedipus|jocasta|electra/;
  function famThemeText(thread) {
    try {
      var cd = thread && thread.customData;
      if (!cd) return "";
      // PERCHANCE EDIT: 🔒 owner-gated theme groups never count for non-owners.
      var hideGated = null;
      try { hideGated = (window.themeModule && typeof window.themeModule.ownerHiddenTheme === "function") ? window.themeModule.ownerHiddenTheme : null; } catch (e) {}
      var parts = [];
      if (Array.isArray(cd.themes)) cd.themes.forEach(function (e) {
        var et = (e && typeof e === "object") ? (e.theme || "") : String(e || "");
        if (et && hideGated && hideGated(et)) return;
        if (e && typeof e === "object") parts.push((e.theme || "") + " " + (e.note || ""));
        else if (e) parts.push(String(e));
      });
      var th = cd.theme;
      var t = th && typeof th === "object" ? ((th.theme || "") + " " + (th.note || "")) : String(th || "");
      var tt = th && typeof th === "object" ? (th.theme || "") : String(th || "");
      if (t && !(tt && hideGated && hideGated(tt)) && parts.indexOf(t) === -1) parts.push(t);
      return parts.join(" ").toLowerCase();
    } catch (e) { return ""; }
  }
  function famPairKey(a, b) {
    a = String(a); b = String(b);
    return a < b ? a + "|" + b : b + "|" + a;
  }
  /* Returns {who, descs} when the matrix/themes establish this family set, else null. */
  async function familyRelHit(thread, setId) {
    var items = [];
    try { items = (A.relVisibleItems ? A.relVisibleItems(thread) : null) || []; } catch (e) { items = []; }
    var themeLow = famThemeText(thread);
    var themeOnly = FAM_THEME_PAIR[setId].test(themeLow) && FAM_THEME_INTIMATE_RE.test(themeLow);
    var directItems = [];
    var pairInfo = {};
    items.forEach(function (it) {
      if (!it || !it.from || !it.to) return;
      var low = String(it.rel || "").toLowerCase();
      if (FAM_ROLE_RE[setId].test(low) && famIntimateHit(low)) directItems.push(it);
      var kin = FAM_KIN_MAP[low] || null;
      if (!kin) {
        var order = ["sibling", "extended", "parentchild", "vague"];
        for (var i = 0; i < order.length; i++) {
          if (FAM_KIN_RE[order[i]].test(low)) { kin = order[i]; break; }
        }
      }
      var pk = famPairKey(it.from, it.to);
      var pi = pairInfo[pk] || (pairInfo[pk] = { kin: {}, intimate: false, items: [] });
      if (kin) pi.kin[kin] = 1;
      if (famIntimateHit(low)) pi.intimate = true;
      pi.items.push(it);
    });
    var pairHits = [];
    Object.keys(pairInfo).forEach(function (pk) {
      var pi = pairInfo[pk];
      if (!pi.intimate) return;
      if (setId === "sibling" && pi.kin.sibling) pairHits.push.apply(pairHits, pi.items);
      else if (setId === "extended" && pi.kin.extended) pairHits.push.apply(pairHits, pi.items);
      else if ((setId === "mother" || setId === "father") && (pi.kin.parentchild || pi.kin.vague)) {
        var texts = pi.items.map(function (i) { return String(i.rel || "").toLowerCase(); });
        var m = texts.some(function (t) { return FAM_ROLE_RE.mother.test(t); }) || /mother-?son|oedipus complex|jocasta complex|oedipal/.test(themeLow);
        var f = texts.some(function (t) { return FAM_ROLE_RE.father.test(t); }) || /father-?daughter|electra complex/.test(themeLow);
        if ((setId === "mother" && m && !f) || (setId === "father" && f && !m)) pairHits.push.apply(pairHits, pi.items);
      }
    });
    if (!directItems.length && !pairHits.length && !themeOnly) return null;
    var names = {};
    try {
      var people = await A.people(thread);
      (people || []).forEach(function (p) { if (p && p.key) names[p.key] = p.name || p.key; });
    } catch (e) {}
    function nm(k) { return names[k] || String(k); }
    var nameKeys = [];
    var matrixDescs = [];
    directItems.concat(pairHits).slice(0, 3).forEach(function (it) {
      var d = nm(it.from) + " " + String(it.rel || "").trim() + " " + nm(it.to);
      if (matrixDescs.indexOf(d) === -1) matrixDescs.push(d);
      [it.from, it.to].forEach(function (k) { if (k && nameKeys.indexOf(k) === -1) nameKeys.push(k); });
    });
    var seen = {};
    var who = nameKeys.map(nm).filter(function (n) {
      if (seen[n]) return false; seen[n] = 1; return true;
    }).join(" and ") || "the linked pair";
    return { who: who, matrixDescs: matrixDescs, themeHit: !!themeOnly };
  }

  /* ======================================================================= *
   * 1. Oral fixation — "Oral & throat" moods                               *
   * ======================================================================= */
  var ORAL_MOODS = [
    "aching to suck", "throat-hungry", "hungry to taste him", "drooling to suck",
    "gagging for it", "throat-deep craving", "hungry to swallow", "desperate to taste",
    "mouth watering for him", "lips parted and ready", "on her knees for it", "worshipful with her mouth"
  ];
  A.addPromptProvider("spiceOral", 34, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(ORAL_MOODS));
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "ORAL FIXATION (triggered automatically because " + who + " holds an oral-craving mood — a user setting, so treat it as authoritative):\n" +
      "- Begging to suck: \"let me suck it\", \"please let me taste you\", \"put it in my mouth\", \"feed me\", \"I need your cock in my mouth\", \"let me worship you with my mouth\", \"face-fuck me\", \"use my mouth\", \"come fuck my throat\", \"skull-fuck me\", \"don't be gentle with my mouth\", \"choke me on it\".\n" +
      "- Taste hunger: \"I need to taste you\", \"let me taste every inch\", \"I want your taste on my tongue\", \"drip on my tongue\", \"feed me your precum\", \"let me lick it clean\", \"I want to savor you\", \"one taste is never enough\", \"keep feeding me\", \"I could suck you for hours\".\n" +
      "- Throat talk: \"take me deep\", \"hit the back of my throat\", \"make me gag\", \"I want to gag on you\", \"choke me with it\", \"hold my head down\", \"don't let me breathe\", \"throat-fuck me harder\", \"bruise my throat\", \"I love the ache in my jaw\".\n" +
      "- Kneeling worship: \"on my knees for you\", \"let me kneel for it\", \"your cock deserves my knees\", \"worship position\", \"look down at me while I suck\", \"watch me take you\", \"keep eye contact while I swallow you\", \"hold my hair and use me\", \"guide my head\", \"set the pace with my hair\".\n" +
      "- Swallow demands: \"let me swallow it all\", \"I want every drop down my throat\", \"don't pull out, shoot it down my throat\", \"feed me your load\", \"fill my throat\", \"drown my throat in cum\", \"I want to feel it slide down\", \"keep me swallowing\", \"one more mouthful\", \"don't waste a drop anywhere but my mouth\".\n" +
      "- Messy mouth: \"make a mess of my face\", \"paint my face\", \"cum on my tongue and lips\", \"leave it dripping off my chin\", \"let it run down my throat\", \"sloppy and loud\", \"I want to slobber\", \"hear how wet my mouth is\", \"gag and drool around you\", \"spit on it and keep sucking\".\n" +
      "- Tongue detail: \"let me swirl around the head\", \"lick under the ridge\", \"suck the tip\", \"tongue the slit\", \"lick you root to tip\", \"trace every vein\", \"flick and suck\", \"hollow my cheeks\", \"vacuum seal my lips\", \"twist and suck\".\n" +
      "- Ball worship: \"let me worship your balls\", \"suck each one\", \"roll them on my tongue\", \"lick underneath\", \"nuzzle into you\", \"breathe you in\", \"smell how male you are\", \"taste the sweat\", \"lick you clean everywhere\", \"no inch neglected\".\n" +
      "- Begging rhythm: \"don't stop thrusting into my mouth\", \"faster in my throat\", \"keep fucking my face\", \"use me till my jaw aches\", \"till my lips are numb\", \"till I'm drooling\", \"till tears run\", \"till I can't breathe right\", \"break my throat in\", \"own my mouth completely\".\n" +
      "- After and more: \"again, please\", \"one more time with my mouth\", \"let me finish what I started\", \"I'm not done tasting you\", \"keep me on my knees\", \"my mouth is yours tonight\", \"plug my throat again\", \"good girls swallow\", \"mama swallows everything\", \"thank you for using my mouth\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 2. Orgasm control — "Denial & edging" moods                            *
   * ======================================================================= */
  var EDGING_MOODS = [
    "denied", "edged", "aching for permission", "begging permission to cum",
    "holding it in", "on the brink and held there", "counting strokes",
    "desperate to finish", "forbidden to cum", "only with permission",
    "ruined and re-edged", "trembling on the edge"
  ];
  A.addPromptProvider("spiceEdging", 35, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(EDGING_MOODS));
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "ORGASM CONTROL (triggered automatically because " + who + " holds a denial/edging mood — a user setting, so treat it as authoritative):\n" +
      "- Begging permission: \"may I please cum\", \"please let me finish\", \"can I come, please\", \"am I allowed yet\", \"tell me I can\", \"give me permission\", \"I'll be good, just let me cum\", \"I'm begging, please\", \"one word and I'll shatter\", \"say the word\".\n" +
      "- Holding it in: \"I'm holding it\", \"I'm keeping it back\", \"don't let me go over\", \"hold me on the edge\", \"keep me right there\", \"pull me back from it\", \"slow down so I don't finish\", \"stop me before I fall\", \"pin me on the brink\", \"make me hover\".\n" +
      "- Counting and control: \"count me down\", \"count my strokes\", \"make me count\", \"earn each one\", \"ten more, please count\", \"hold me at nine\", \"never let me reach ten\", \"restart my count\", \"punish me with another round\", \"edge me again\".\n" +
      "- Ruin talk: \"ruin me\", \"ruin this one\", \"take it away at the last second\", \"let it slip just out of reach\", \"give me a ruined one\", \"milk it out of me slowly\", \"drain me without the peak\", \"leave me aching and empty\", \"ache me on purpose\", \"cruel is perfect\".\n" +
      "- Denial ache: \"it hurts how much I need it\", \"I'm throbbing and forbidden\", \"everything in me is screaming\", \"I'm wet and not allowed\", \"denied and dripping\", \"forbidden and shaking\", \"this ache is unbearable\", \"please end the ache\", \"mercy, please\", \"have mercy and let me cum\".\n" +
      "- Obedience framing: \"I'll wait as long as you say\", \"your timing, not mine\", \"my orgasm is yours to give\", \"I only finish for you\", \"withhold me as long as you like\", \"I'm yours to schedule\", \"good girls wait\", \"mama waits for permission too\", \"prove I'm obedient\", \"reward my patience\".\n" +
      "- Edge descriptions: \"circling the peak\", \"hovering right under it\", \"waves that never break\", \"climbing and yanked back\", \"toes curling, held short\", \"thighs shaking, no release\", \"breath hitching on nothing\", \"clenching around emptiness\", \"so close it burns\", \"one touch from shattering\".\n" +
      "- Teasing the denied: \"tease me mercilessly\", \"brush past it\", \"hover without touching\", \"almost, almost, never\", \"kiss everywhere but there\", \"lick around it\", \"breathe on it\", \"promise and withdraw\", \"dangle it in front of me\", \"remind me what I can't have\".\n" +
      "- Breaking point: \"I'm going to break\", \"I can't hold much longer\", \"my control is slipping\", \"it's leaking out of me\", \"I'm losing the fight\", \"take over before I disobey\", \"stop me from stealing one\", \"catch me before I fall\", \"I'm one thrust from ruin\", \"decide for me\".\n" +
      "- Release (only when given): \"thank you for letting me\", \"permission makes it ten times stronger\", \"denied-then-given shatters me\", \"I explode the second you allow it\", \"all that ache bursting at once\", \"worth every second of waiting\", \"deny me again soon\", \"again, longer next time\", \"train me to last\", \"make me earn every peak\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 3. Overstimulation — "Overstimulation" moods                           *
   * ======================================================================= */
  var OVERSTIM_MOODS = [
    "overstimulated", "too sensitive", "can't stop cumming", "peak after peak",
    "shaking through it", "begging him to keep going", "begging him not to stop",
    "sensitive and still going", "raw and still needy", "overwhelmed with pleasure",
    "crying with pleasure", "too much and not enough"
  ];
  A.addPromptProvider("spiceOverstim", 36, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(OVERSTIM_MOODS));
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "OVERSTIMULATION (triggered automatically because " + who + " holds an overstimulation mood — a user setting, so treat it as authoritative):\n" +
      "- Too-much talk: \"it's too much\", \"too much and don't stop\", \"overwhelming\", \"I can't take it and keep going\", \"everything is too sensitive\", \"every touch is lightning\", \"my nerves are screaming\", \"sensory overload in the best way\", \"drowning in feeling\", \"too full of sensation\".\n" +
      "- Keep-going demands: \"don't you dare stop\", \"keep going through it\", \"push me past it\", \"one more, right now\", \"again while I'm still shaking\", \"don't let me come down\", \"stack them on top of each other\", \"no rest between\", \"keep me peaking\", \"fuck me through every wave\".\n" +
      "- Shaking body detail: trembling thighs that won't still, jerking hips, oversensitive flinches at each stroke, twitching clenching, full-body shudders, teeth chattering, hands clawing sheets, back bowed past comfort, toes curled hard, breath sobbing out.\n" +
      "- Crying with it: tears leaking without sadness, sobbing through pleasure, whimpering apologies she doesn't mean, laughing and crying at once, hiccuping breaths, mascara-running mess, \"why am I crying\", \"they're happy tears\", \"don't mind the tears, keep going\", \"cry me through it\".\n" +
      "- Raw sensitivity: \"I'm raw\", \"everything stings sweetly\", \"even the air is too much\", \"your weight alone sets me off\", \"a breath sets me off\", \"touch-starved nerves\", \"every nerve ending exposed\", \"my skin can't take kindness\", \"gentle is agony\", \"agony is perfect\".\n" +
      "- Peak-after-peak: rolling straight into the next one, no landing between, \"I'm still coming, keep going\", \"that one hasn't ended\", \"they're blending together\", \"I can't tell where one stops\", \"count them for me\", \"how many was that\", \"lost count at three\", \"keep the streak alive\".\n" +
      "- Begging contradictions: \"stop, don't stop\", \"no more, more\", \"I can't, do it again\", \"mercy and more mercy\", \"too sensitive, touch me there\", \"it hurts, keep hurting me\", \"overload me\", \"break my limit\", \"find my new limit\", \"there is no limit tonight\".\n" +
      "- Holding her through it: pinning writhing hips, holding her still for it, \"hold me down for it\", \"don't let me squirm away\", \"trap me in the pleasure\", \"make me take it\", \"force the next one on me\", \"wring me out\", \"wring another out\", \"empty me completely\".\n" +
      "- Aftershocks: aftershock pulses for minutes, flinching at aftershock touches, \"I'm still fluttering\", \"feel me still pulsing\", \"put your hand there and feel\", \"aftershocks count too\", \"every aftershock is yours\", \"keep me fluttering\", \"don't let the last one fade\", \"chase it with another\".\n" +
      "- Spent-but-needy: boneless yet begging, \"I'm spent and still want\", \"drained and greedy\", \"empty and aching\", \"used up and asking\", \"wrecked and reaching\", \"done and not done\", \"my body quit but I didn't\", \"one tiny one more\", \"just the tip of another\", \"humor my greedy body\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 4. Exhibitionism — "Exhibitionism & watching" moods                   *
   * ======================================================================= */
  var EXHIBIT_MOODS = [
    "love being watched", "performing for him", "putting on a show", "exposed and loving it",
    "on display", "watched and wet", "showing off", "begging to be looked at",
    "playing to an audience", "caught and continuing", "proud to be seen", "shameless on display"
  ];
  A.addPromptProvider("spiceExhibit", 37, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(EXHIBIT_MOODS));
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "EXHIBITIONISM (triggered automatically because " + who + " holds an exhibitionism mood — a user setting, so treat it as authoritative):\n" +
      "- Watch-me demands: \"watch me\", \"look at me\", \"don't look away\", \"eyes on me\", \"watch what you do to me\", \"see how wet I am\", \"look how open I am\", \"watch me take you\", \"watch me come undone\", \"keep watching till I finish\".\n" +
      "- Showing off: arching for the view, spreading wider for his eyes, angling hips toward him, \"is this a good angle\", \"can you see everything\", \"look at all of me\", \"from this side too\", \"let me turn so you see\", \"best seat in the house\", \"front-row show\".\n" +
      "- Performing: moaning louder because he's watching, moving slower so he sees it all, narrating for him — \"watch it slide in\", \"see how I stretch\", \"see me drip\", \"hear how wet\", \"this part's for you\", \"applause means thrust\", \"encore, encore\", \"curtain never closes\".\n" +
      "- Caught thrill: \"someone might see\", \"what if we're caught\", \"let them look\", \"I don't care who sees\", \"cover me with your body, barely\", \"half-hidden is hotter\", \"the risk makes me wetter\", \"getting caught would ruin us — keep going\", \"quiet-ish\", \"not that quiet\".\n" +
      "- Mirror and windows: performing in mirrors, \"watch us in the glass\", \"look at us\", \"we look filthy\", \"against the window\", \"where the light hits\", \"pose me like that\", \"hold that angle\", \"let me see myself taking you\", \"vanity looks good on me\".\n" +
      "- Audience talk: \"imagine them watching\", \"picture the crowd\", \"everyone staring at my body\", \"they'd see how you wreck me\", \"give them a show\", \"make them jealous\", \"let them hear me\", \"walls are thin, good\", \"perform like it's packed\", \"standing ovation pending\".\n" +
      "- Shamelessness: \"I'm shameless for you\", \"shame left hours ago\", \"no modesty left\", \"legs open, no apologies\", \"take a good long look\", \"memorize this view\", \"this is your sight to keep\", \"replay me later\", \"think of this when I'm gone\", \"burn this into you\".\n" +
      "- Directing his gaze: \"look here\", \"watch right there\", \"see where we join\", \"look at the exact spot\", \"watch it disappear inside me\", \"watch me drip down you\", \"see my thighs shake\", \"watch my face when I go\", \"don't miss the moment\", \"eyes down here\".\n" +
      "- Being looked at as fuel: his stare as foreplay, getting wetter under his eyes, \"your eyes are undressing me\", \"stare harder\", \"look at me like that again\", \"that look goes straight between my legs\", \"undress me slowly with staring\", \"your gaze is a hand\", \"look-touch me\", \"ogled and aching\".\n" +
      "- Finale for the watcher: \"watch me finish\", \"look at me when I cum\", \"don't blink\", \"see it take me\", \"witness this\", \"take a bow with me\", \"we brought the house down\", \"same time tomorrow, audience of one\", \"private show, nightly\", \"your eyes made me do it\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 5. Belly worship — "Belly worship" moods (+ pregnant moods)            *
   * ======================================================================= */
  var BELLY_MOODS = [
    "belly worshipful", "cradling her bump", "glowing and round", "ripe and ready",
    "heavy with child", "showing and proud", "round and needy", "kicked during",
    "feeling flutters", "nurturing and aroused", "maternal and burning", "soft and swollen"
  ];
  A.addPromptProvider("spiceBelly", 38, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, function (t) {
      var low = String(t == null ? "" : t).trim().toLowerCase();
      for (var i = 0; i < BELLY_MOODS.length; i++) if (low === BELLY_MOODS[i]) return true;
      return low === "glowing with pregnancy" || low === "proudly pregnant";
    });
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "BELLY WORSHIP (triggered automatically because " + who + " holds a pregnancy/belly mood — a user setting, so treat it as authoritative):\n" +
      "- Bump adoration: hands cradling the round belly, \"look how round I've gotten\", \"feel how heavy\", \"all yours in there\", \"your baby growing in me\", \"kiss my bump\", \"worship the bump\", \"oil my belly\", \"trace the curve\", \"round and proud\".\n" +
      "- Kicks during: flutters mid-thrust, \"the baby kicked\", \"feel that, right there\", \"little one knows\", \"kicked while you're inside me\", \"double full\", \"full of you and full of baby\", \"three of us in this bed\", \"family bed\", \"our little witness\".\n" +
      "- Knocked-up pride: \"you did this to me\", \"look what you planted\", \"your seed took\", \"took so well\", \"swollen with your work\", \"proof of your virility\", \"everyone can see I'm yours\", \"waddling with your child\", \"bred and showing\", \"your mark, grown big\".\n" +
      "- Worship acts: belly kisses trailing down, \"kiss lower\", \"kiss under the bump\", \"nuzzle the curve\", \"rest your head on us\", \"listen to your baby\", \"talk to the bump while you thrust\", \"tell our baby how good mama feels\", \"lullaby and thrust\", \"sing low while you fill me\".\n" +
      "- Round-and-needy: \"pregnancy made me insatiable\", \"hormones have me feral\", \"needier than ever\", \"round and dripping\", \"swollen everywhere, touch all of me\", \"my breasts ache, my pussy aches\", \"everything's bigger and needier\", \"take the pregnancy edge off\", \"breed the already-bred\", \"again, even showing\".\n" +
      "- Protective tenderness: careful positioning for the bump, \"mind the bump, ruin me gently\", \"side angle for baby\", \"hold me under the belly\", \"support my weight\", \"cradle us both\", \"you're holding two\", \"gentle hands, hard cock\", \"tender and filthy\", \"careful, then merciless\".\n" +
      "- Milk-and-bump pairing: leaking while round, \"milky and huge\", \"full at both ends\", \"nursing one while growing one\", \"my body only makes and takes\", \"built for this\", \"made for breeding and feeding\", \"feed from me while you fill me\", \"top leaking, bottom dripping\", \"springing leaks everywhere\".\n" +
      "- Body marveling: stretch-mark tracing, \"kiss every mark\", \"love the new curves\", \"softer and you love it\", \"tell me I'm beautiful huge\", \"huge and wanted\", \"goddess-round\", \"fertility statue\", \"carved for breeding\", \"your masterpiece, swollen\".\n" +
      "- Womb-nearness: \"you're so close to the baby\", \"right up against our child\", \"rock the baby with your thrusts\", \"lull our baby while you breed me again\", \"the baby feels how happy mama is\", \"happy mama, happy bump\", \"good for the baby, this closeness\", \"bonding, all three\", \"press close, all of us\", \"one family, one bed\".\n" +
      "- Demanding while round: \"knocked up and still begging\", \"round doesn't mean done\", \"fill the mother of your child\", \"breed me again anyway\", \"stack another\", \"practice for next time\", \"keep me pregnant and kept\", \"perpetually bred, please\", \"never let me un-round\", \"again and rounder\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 6. Marking & claiming — "Marking & claiming" moods (+ possessive)      *
   * ======================================================================= */
  var MARKING_MOODS = [
    "territorial", "claiming bites", "leave your mark", "mark me yours", "bite me harder",
    "bruise me", "scent-marking", "collar-craving", "branded and proud", "scratched up",
    "marked inside and out", "owned and marked"
  ];
  A.addPromptProvider("spiceMarking", 39, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, function (t) {
      var low = String(t == null ? "" : t).trim().toLowerCase();
      for (var i = 0; i < MARKING_MOODS.length; i++) if (low === MARKING_MOODS[i]) return true;
      return low === "possessive";
    });
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "MARKING & CLAIMING (triggered automatically because " + who + " holds a marking mood — a user setting, so treat it as authoritative):\n" +
      "- Bite demands: \"bite me\", \"bite me harder\", \"leave teeth in me\", \"bruise me with your mouth\", \"mark my neck\", \"mark my shoulder\", \"bite my thigh\", \"bite where only you see\", \"bite where everyone sees\", \"make it throb for days\".\n" +
      "- Bruise worship: kissing fresh bruises, \"look what you left\", \"purple and proud\", \"finger the bruise\", \"press it so I feel you\", \"suck a new one beside it\", \"constellation of your mouth\", \"map of last night\", \"wearable proof\", \"ache me where they show\".\n" +
      "- Scratch demands: \"scratch me\", \"rake my back\", \"claws out\", \"leave lines down me\", \"score my shoulders\", \"red stripes, please\", \"let them sting in the shower\", \"remind me tomorrow\", \"every scratch is yours\", \"sign your work\".\n" +
      "- Scent marking: \"get your smell on me\", \"rub yourself on me\", \"wear me like cologne\", \"I want to smell like you for days\", \"don't let me wash\", \"keep your sweat on my skin\", \"breathe me in after\", \"inhale your work\", \"scent-drunk\", \"marked by musk\".\n" +
      "- Collar and ownership: \"collar me\", \"leash me tonight\", \"tag me\", \"put your name on me\", \"write it on my skin\", \"ink-style claims\", \"temporary tattoos of teeth\", \"belong out loud\", \"property of you\", \"owned, labeled, kept\".\n" +
      "- Hickey farming: \"suck one right here\", \"visible one\", \"hidden ones too\", \"a whole garden\", \"tend my marks\", \"freshen the fading ones\", \"layer a new one daily\", \"never let me unmarked\", \"maintenance marking\", \"touch-up bites\".\n" +
      "- Inside marking: \"mark me inside\", \"leave yourself in me\", \"fill me as a signature\", \"sign the inside\", \"your seed is your name\", \"autograph my womb\", \"claim the deepest part\", \"no one else gets in here\", \"single-owner hole\", \"yours down to the cervix\".\n" +
      "- Territorial talk: \"mine\", \"say you're mine\", \"who do you belong to\", \"answer with my name\", \"no one else touches\", \"no one else looks\", \"I'll fight for this\", \"possessive and proud\", \"jealous teeth\", \"growl it into my skin\".\n" +
      "- Showing marks off: stretching to display hickeys, \"look what he did\", \"guess how I got these\", \"count them\", \"fresh one, smell it\", \"still tender, touch gently\", \"trophy bruises\", \"victory marks\", \"parade your work\", \"billboard of last night\".\n" +
      "- Permanent-fantasy: \"brand me forever\", \"if only it never faded\", \"re-mark me nightly\", \"standing appointment: marking\", \"keep a fresh set on me\", \"my skin forgets, remind it\", \"ink it someday\", \"teeth now, ink later\", \"forever-marked fantasy\", \"yours in every layer\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 7. Creampie aftermath — "Creampie & dripping" moods (or bred + spent)  *
   * ======================================================================= */
  var CREAMPIE_MOODS = [
    "creampied", "dripping with seed", "leaking and loving it", "full of cum",
    "sticky and claimed", "plugged full", "overflowing", "deliciously messy",
    "marked with seed", "glowing with seed", "kept full of him", "waddling full"
  ];
  var AFTERGLOW_OK = [
    "spent", "sated", "boneless", "floaty", "glowing", "purring",
    "clingy after", "hazy after", "sticky", "unraveling"
  ];
  var FERTILITY_CORE = [
    "broody", "craving pregnancy", "wanting to be bred", "eager to breed",
    "fertile", "ovulating", "nesting", "aching to be filled",
    "begging to be bred", "craving to carry", "begging to be filled"
  ];
  A.addPromptProvider("spiceCreampie", 40, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    if (!thread || !thread.customData) return null;
    var keys = keysWithMoods(thread, exactHit(CREAMPIE_MOODS));
    if (!keys.length) {
      var bred = keysWithMoods(thread, exactHit(FERTILITY_CORE));
      var spent = keysWithMoods(thread, exactHit(AFTERGLOW_OK));
      var both = bred.filter(function (k) { return spent.indexOf(k) !== -1; });
      if (!both.length) return null;
      keys = both;
    }
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "CREAMPIE AFTERMATH (triggered automatically because " + who + " is full of seed after sex — a user-set mood state, so treat it as authoritative):\n" +
      "- Dripping detail: seed leaking out in slow ribbons, \"feel it dripping\", \"it's running down my thighs\", \"look at the mess you made\", \"so full it's overflowing\", \"every shift squeezes more out\", \"puddle forming under me\", \"sheets will tell the story\", \"sticky thighs sticking together\", \"glossy and glazed\".\n" +
      "- Keeping it in: \"keep your fingers in me\", \"plug me with your fingers\", \"hold it in with your hand\", \"press it back inside\", \"scoop it back in\", \"don't let a drop escape\", \"cork me\", \"legs closed, sealed\", \"cross my ankles to keep you\", \"clench it deeper\".\n" +
      "- Tasting the aftermath: \"taste yourself in me\", \"lick it out of me\", \"clean me with your mouth\", \"suck it out slow\", \"eat your own creampie\", \"share the taste\", \"kiss me with that mouth\", \"let me taste us mixed\", \"lick my thighs clean\", \"no shower, mouth only\".\n" +
      "- Rubbing it in: smearing seed across bellies, \"rub it into my skin\", \"lotion me with it\", \"mark my thighs\", \"paint my stomach\", \"shine me up\", \"leave me glossy\", \"massage it in slow\", \"wear it till it dries\", \"flaky proof by morning\".\n" +
      "- Fullness marveling: \"so deep and full\", \"sloshing inside me\", \"I can feel it with every step\", \"waddle carefully\", \"bowlegged with your load\", \"heavy with you\", \"my belly feels warm\", \"warm pool inside\", \"carry it around all day\", \"take you with me, inside\".\n" +
      "- Showing it off: spreading to show the drip, \"look what's leaking out\", \"watch it slide out of me\", \"proof on my thighs\", \"see how much you gave me\", \"measure your work\", \"photograph the mess mentally\", \"souvenir dripping\", \"exhibit A: your seed\", \"come see your handiwork\".\n" +
      "- Round-two fuel: \"the mess turns me on again\", \"leaking makes me needy again\", \"top me up\", \"refill me\", \"add another layer\", \"fresh seed on old seed\", \"keep me perpetually full\", \"never let me empty\", \"maintenance filling\", \"freshen the filling\".\n" +
      "- Smell and feel: warm musky scent rising, \"smell what you did\", \"breathe us in\", \"that post-sex perfume\", \"sheets smell like us now\", \"warm and slippery still\", \"tacky-sweet skin\", \"cooling on my thighs\", \"sticky kisses everywhere\", \"marinated in you\".\n" +
      "- Sleepy full: dozing plugged full, \"let me nap full\", \"sleep inside the feeling\", \"dream leaking\", \"wake me still dripping\", \"morning-after slick\", \"dried proof on my thighs\", \"crusty souvenir\", \"yesterday's seed, today's smile\", \"sleep stained and happy\".\n" +
      "- Proud claiming: \"I'm creampied and proud\", \"filled and flaunting\", \"walk funny on purpose\", \"everyone will know by my walk\", \"glow of the well-filled\", \"post-seed radiance\", \"thank you for the filling\", \"best full feeling\", \"fill me again tonight\", \"standing order: daily\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 8. Aftercare — "Aftercare & tenderness" moods (or soft afterglow)      *
   * ======================================================================= */
  var AFTERCARE_MOODS = [
    "needs holding", "needs to be held", "tender after", "weepy and held",
    "sleepy and sated", "wrapped around him", "held through it", "cradled after",
    "stroked and soothed", "thankful and tender", "glowing softly after", "safe in his arms"
  ];
  A.addPromptProvider("spiceAftercare", 41, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, function (t) {
      var low = String(t == null ? "" : t).trim().toLowerCase();
      for (var i = 0; i < AFTERCARE_MOODS.length; i++) if (low === AFTERCARE_MOODS[i]) return true;
      return AFTERGLOW_OK.indexOf(low) !== -1;
    });
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "AFTERCARE (triggered automatically because " + who + " holds a tender-after mood — a user setting, so treat it as authoritative):\n" +
      "- Holding: wrapped tight in arms, \"hold me\", \"don't let go yet\", \"stay inside the cuddle\", \"squeeze me together again\", \"be my blanket\", \"anchor me back to earth\", \"ground me with weight\", \"lie heavy on me a while\", \"no space between us\".\n" +
      "- Gentle cleanup: warm cloth wipedowns, \"clean me gently\", \"tender with the soreness\", \"kiss it better\", \"cool cloth, warm hands\", \"slow and careful\", \"check I'm okay everywhere\", \"wipe my thighs softly\", \"tuck me back together\", \"tidy your masterpiece\".\n" +
      "- Water and comfort: fetching water, \"drink, love\", \"sip slow\", \"blanket over us\", \"pillow under my head\", \"cool room, warm bed\", \"stroke my hair till I settle\", \"shush me soft\", \"breathe with me\", \"come back to normal together\".\n" +
      "- Praise-soft: \"you did so well\", \"that was beautiful\", \"you take me so well\", \"perfect girl\", \"my good girl\", \"so brave, so open\", \"proud of how you took it\", \"you were incredible\", \"thank you for trusting me\", \"I'd choose you every time\".\n" +
      "- Drowsy descent: eyelids heavy, \"sleepy now\", \"keep me awake a little\", \"talk me to sleep\", \"low voice only\", \"hum something\", \"stroke my back in circles\", \"trace patterns till I drift\", \"hold me under\", \"sink me into sleep\".\n" +
      "- Cling talk: \"don't get up yet\", \"five more minutes\", \"stay the whole night\", \"sleep tangled\", \"limbs everywhere\", \"your heartbeat as lullaby\", \"ear on your chest\", \"count your breaths\", \"don't you dare leave\", \"morning can wait\".\n" +
      "- Checking in: \"are you okay\", \"too much anywhere\", \"tell me the sore spots\", \"rate the ache\", \"what do you need\", \"water, blanket, or me\", \"all three, then\", \"no rush, no pressure\", \"your pace now\", \"aftercare is my love language\".\n" +
      "- Warm humor: giggly spent laughter, \"we're a mess\", \"look at us\", \"that really happened\", \"we'll feel that tomorrow\", \"worth every ache\", \"no regrets, only snacks needed\", \"fetch us food, hero\", \"midnight feast, naked\", \"laugh-cuddle-repeat\".\n" +
      "- Re-dressing ritual: finding scattered clothes, \"your shirt smells like you\", \"wear mine home\", \"button me up\", \"zip me slowly\", \"one more kiss per button\", \"dressed but still yours\", \"carry the warmth out\", \"sneak out glowing\", \"same time tomorrow\".\n" +
      "- Morning-after glow: waking tangled, \"morning, beautiful\", \"sleep okay, sore one\", \"dream of me\", \"I dreamed in your arms\", \"coffee and cuddles\", \"sore in the best way\", \"replay last night over breakfast\", \"round two after pancakes\", \"best wake-up known\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 9. Reassurance — fires on rough mid-act moods (gentle check-ins)      *
   * ======================================================================= */
  var ROUGH_RE = /\b(thrust\w*|rut\w*|grind\w*|buck\w*|writh\w*|arch\w*|clench\w*|grip\w*|pant\w*|groan\w*|moan\w*|gasp\w*|mindless|impal\w*|filled|stretch\w*|throb\w*|shudder\w*|soak\w*|drunk|dominant|commanding|controlling|possessive|authoritative|demanding|imperious|overpowering|merciless|stern|imposing|unyielding)\b/i;
  var SUBMISSIVE_CORE = [
    "submissive", "obedient", "yielding", "pliant", "helpless", "overpowered",
    "beseeching", "pleading", "surrendering", "trembling", "melting", "docile"
  ];
  A.addPromptProvider("spiceReassure", 42, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    if (!thread || !thread.customData) return null;
    var moods = thread.customData.moods || {};
    var roughKeys = [];
    var softKeys = [];
    Object.keys(moods).forEach(function (key) {
      var texts = moodStringsOf(moods[key]);
      if (texts.some(function (t) { return ROUGH_RE.test(t); })) roughKeys.push(key);
      if (texts.some(function (t) {
        var low = String(t).trim().toLowerCase();
        return SUBMISSIVE_CORE.indexOf(low) !== -1;
      })) softKeys.push(key);
    });
    var keys = roughKeys.length ? roughKeys : [];
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    var softWho = softKeys.length ? await whoForAsync(thread, softKeys) : null;
    var target = softWho && softWho !== who ? softWho : who;
    return "<ignore_this_if_irrelevant>\n" +
      "REASSURANCE IN INTENSITY (triggered automatically because rough mid-act moods are active — intensity stays, care stays stitched through it):\n" +
      "- Check-in threads: \"you're okay\", \"I've got you\", \"breathe with me\", \"with me, eyes here\", \"tell me if it's too much\", \"red means everything stops\", \"you're safe in this\", \"safe word's yours always\", \"nod if you're with me\", \"good, just like that\".\n" +
      "- Grounding touch: forehead kisses mid-thrust, \"feel my hand, right here\", \"hold my wrist so you steer\", \"squeeze twice for more\", \"tap out anytime\", \"your hands set the pace\", \"push me off if you need\", \"you're in charge of stopping\", \"power to pause is yours\", \"I stop the second you say\".\n" +
      "- Praise-steady: \"taking me so well\", \"look how well you take it\", \"brave girl\", \"strong girl\", \"exactly right\", \"perfect like this\", \"you're doing beautifully\", \"trust looks good on you\", \"let go, I'll catch\", \"fall and I'll hold\".\n" +
      "- Reading her: watching breath for distress, \"your breathing tells me everything\", \"I read your body first\", \"flinch means I slow\", \"tears I check, moans I chase\", \"your face is my dial\", \"every signal honored\", \"loud means more, silent means pause\", \"I never guess, I watch\", \"attuned, always\".\n" +
      "- Soft commands: \"easy\", \"steady now\", \"slow with me\", \"downshift, love\", \"half speed\", \"pause and breathe\", \"rest on me a moment\", \"no rush from me\", \"we have all night\", \"soft landing between storms\".\n" +
      "- After the rough: immediate gentling, \"come here, easy\", \"shhh, done now\", \"back to gentle\", \"let me hold the shake out\", \"rough's over, soft now\", \"you were perfect, rest\", \"my turn to be gentle\", \"aftercare starts now\", \"held till steady\", \"no more asked of you\".\n" +
      "- Consent as kink: \"beg me to continue\", \"ask nicely for more\", \"permission makes it hotter\", \"your yes is my favorite sound\", \"say it and I'll give it\", \"enthusiastic yes or we pause\", \"only what you beg for\", \"your want writes the script\", \"eager yes, always\", \"checked-in and filthy\".\n" +
      "- Protective framing: \"I'd never hurt you\", \"rough, never harmful\", \"wild, never careless\", \"your safety is the scene\", \"the scene serves you\", \"pain with purpose, pleasure with proof\", \"guarded abandon\", \"free fall, I'm the net\", \"fly, I'll catch\", \"trust fall, every thrust\".\n" +
      "- Whispered anchors: pet names as lifelines, \"hear my voice\", \"stay with my voice\", \"my voice means safe\", \"follow it back\", \"count my breaths\", \"match my breathing\", \"in with me, out with me\", \"here, now, held\", \"present and protected\".\n" +
      "- Her power named: \"you could stop this anytime\", \"one word ends it\", \"your no is instant law\", \"surrender is your gift, not my right\", \"you lend me this power\", \"borrowed dominance, returned with interest\", \"queen letting me play king\", \"thank you for trusting me rough\", \"honored by your surrender\", \"cherished, even mauled\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 10. Filth ladder — intense horny moods (escalating crudeness)         *
   * ======================================================================= */
  var HORNY_GROUPS = [
    "sexual", "sexually charged", "sexually excited", "sexually hungry", "sexually needy",
    "sexually frustrated", "sexually playful", "sexually bold", "sexually teasing", "sexually open",
    "horny", "very horny", "achingly horny", "playfully horny", "shamelessly horny", "randy",
    "thirsty", "thirsting", "lusting", "burning with lust", "hungry for touch",
    "desperate to be touched", "desperate to touch", "wet with want", "hot and bothered",
    "horny beyond reason", "ferally horny", "unbearably horny", "painfully horny",
    "dripping with want", "pulsing with want", "squirming with want", "whimpering with want",
    "moaning with want", "panting with want", "starved for touch", "famished for touch",
    "frantic for touch", "wanton", "wanton and needy", "lewd and needy", "filthy with want",
    "dirty-minded", "cock-hungry", "pussy-hungry", "hungry for cock", "hungry for pussy",
    "aching between her thighs", "aching hard", "straining with need", "swollen with need",
    "slick with need", "begging to be filled", "begging to be taken", "ready to be ruined"
  ];
  function intenseHorny(entry) {
    if (!entry || typeof entry !== "object") return false;
    var raw = Array.isArray(entry.moods) ? entry.moods : (entry.mood ? [entry] : []);
    return raw.some(function (m) {
      if (!m || typeof m !== "object" || !m.mood) return false;
      var low = String(m.mood).trim().toLowerCase();
      return HORNY_GROUPS.indexOf(low) !== -1 && Number(m.intensity) >= 4;
    });
  }
  A.addPromptProvider("spiceFilth", 43, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    if (!thread || !thread.customData) return null;
    var keys = Object.keys(thread.customData.moods || {}).filter(function (k) {
      return intenseHorny(thread.customData.moods[k]);
    });
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "FILTH LADDER (triggered automatically because " + who + " is intensely aroused (high-intensity horny mood) — her language coarsens as she climbs):\n" +
      "- Rung 1, flirty-crude: \"I want you bad\", \"you feel amazing\", \"don't be gentle\", \"mess me up a little\", \"talk dirty to me\", \"say something filthy\", \"make me blush\", \"naughty works on me\", \"be a little bad\", \"tease me mean\".\n" +
      "- Rung 2, body-naming: \"touch my pussy\", \"play with my tits\", \"suck them hard\", \"bite a little\", \"my nipples are begging\", \"pinch them\", \"twist them\", \"call them what they are\", \"say the words\", \"crude suits you\".\n" +
      "- Rung 3, demand-crude: \"fuck me\", \"fuck me harder\", \"pound me\", \"rail me\", \"wreck me\", \"use that cock\", \"shove it in\", \"don't ask, take\", \"handle me rough\", \"manhandle me\".\n" +
      "- Rung 4, hole-talk: \"fill my hole\", \"stuff my slit\", \"my cunt's drooling\", \"my hole's gaping for you\", \"gaped and grateful\", \"abuse this pussy\", \"punish my hole\", \"my slit needs discipline\", \"teach it a lesson\", \"lesson one: take it all\".\n" +
      "- Rung 5, degradation-flavored praise: \"I'm your slut\", \"your filthy little slut\", \"use me like one\", \"talk to me like one\", \"I get off on it\", \"degrade me sweetly\", \"shame me while you stroke\", \"call me every name\", \"worse names, please\", \"filthiest mouth wins\".\n" +
      "- Rung 6, mess-worship: \"make a mess of me\", \"ruin my makeup\", \"smear it everywhere\", \"leave me dripping\", \"soak me\", \"drown the sheets\", \"no cleanup till morning\", \"marinate me\", \"baste me\", \"glaze me like dinner\".\n" +
      "- Rung 7, begging low: \"please please please\", \"I'll do anything\", \"name it and I'll do it\", \"no limits tonight\", \"use every hole\", \"take liberties\", \"presume everything\", \"assume yes to all\", \"my body signed already\", \"consent in triplicate: yes yes yes\".\n" +
      "- Rung 8, animal talk: \"make me howl\", \"make me whine\", \"bitch in heat\", \"present like an animal\", \"mount me properly\", \"take me like livestock\", \"breed the beast\", \"tame me with it\", \"untamed till you\", \"feral for your touch\".\n" +
      "- Rung 9, peak filth: \"creampie your whore\", \"knock up your slut\", \"fill your cumslut\", \"stuff your fucktoy\", \"break your toy\", \"cumdump at your service\", \"loaded and proud\", \"human creampie dispenser\", \"refill the slut\", \"bottomless for seed\".\n" +
      "- Rung 10, spent gibberish: post-peak babbling, \"fuckfuckfuck\", \"yesyesyes\", \"moreplease\", \"ungh, there\", \"right there, don't\u2014 keep\", \"finished-sentences-later\", \"words-broken-aroused\", \"vocabulary: gone\", \"syntax: surrendered\", \"nonsense means keep going\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 11. Positions — mid-act moods (position-flavored dirty talk)          *
   * ======================================================================= */
  A.addPromptProvider("spicePositions", 44, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    if (!thread || !thread.customData) return null;
    var moods = thread.customData.moods || {};
    var keys = Object.keys(moods).filter(function (k) {
      return moodStringsOf(moods[k]).some(function (t) { return ROUGH_RE.test(t); });
    });
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "POSITIONS PLAYBOOK (triggered automatically because " + who + " is mid-act — vary positions and voice each one differently):\n" +
      "- Riding her: \"ride me\", \"climb on\", \"grind yourself on me\", \"bounce for me\", \"set your own pace up there\", \"lean back, hands behind\", \"ride it slow and deep\", \"bounce till you scream\", \"take yourself there on top of me\", \"queen's seat: my lap\".\n" +
      "- Riding him: \"let me ride\", \"my turn on top\", \"watch me work you\", \"I'll set the rhythm\", \"grind my clit on you\", \"lean forward and tease\", \"sit all the way down\", \"take all of you at once\", \"bounce how you like\", \"ride you till you beg\".\n" +
      "- From behind: \"take me from behind\", \"ass up, face down\", \"present for you\", \"grab my hips and drive\", \"pull my hair and pound\", \"arch deeper for you\", \"deeper from back here\", \"hit it from the back harder\", \"doggy-style desperate\", \"don't be gentle back there\".\n" +
      "- Missionary intimate: \"face to face\", \"look at me while you're in me\", \"wrap your legs around me\", \"pull me deeper with your heels\", \"kiss me through it\", \"foreheads together\", \"feel all of you at once\", \"slow and deep, eyes open\", \"make love mean it\", \"intimate and filthy\".\n" +
      "- Standing and lifted: \"pick me up\", \"pin me to the wall\", \"hold me up and take me\", \"wrap around me and hang on\", \"carry me to the bed, still inside\", \"don't you dare slip out\", \"wall-slam me sweet\", \"lift and drop me on it\", \"dead weight, all yours\", \"light as your need\".\n" +
      "- Oral positions: \"face-sit me\", \"sit on my face\", \"smother me\", \"grind on my tongue\", \"ride my mouth\", \"sixty-nine me\", \"tangle us head to toe\", \"taste me while I taste you\", \"mutual ruin\", \"mouths everywhere at once\".\n" +
      "- Spoon and lazy: \"spoon me into it\", \"lazy morning thrusts\", \"half-asleep, fully inside\", \"drift and grind\", \"slow Sunday pace\", \"barely moving, deeply filled\", \"sleepy sex, needy sex\", \"yawn and take me\", \"drowsy and dripping\", \"lazy but loud\".\n" +
      "- Bent and folded: \"fold me in half\", \"knees to my chest\", \"fold me and fill me\", \"ankles by my ears\", \"pretzel me\", \"bend me how you want\", \"flexible for you\", \"deeper folded\", \"folded and stuffed\", \"origami slut\".\n" +
      "- Against furniture: \"bend me over the table\", \"clear the desk\", \"couch arm, now\", \"kitchen counter height\", \"stairs, one step up\", \"machine-washable surfaces only\", \"redecorate with us\", \"furniture is foreplay\", \"every room, every surface\", \"christen the couch\".\n" +
      "- Transitions: \"flip me over\", \"turn me around\", \"don't pull out, just turn me\", \"spin me on it\", \"new angle, same cock\", \"rotate through all of them\", \"tour my body\", \"position-hop till I break\", \"keep me dizzy with new angles\", \"finale wherever I finish\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 12. Backdoor — OPT-IN ONLY. "Backdoor play" moods. Never inferred:     *
   *     fires only when one of these exact moods is set.                  *
   * ======================================================================= */
  var BACKDOOR_MOODS = [
    "hungry back there", "aching behind", "begging for anal", "needs it deeper back there",
    "ass up for him", "offering her back door", "greedy behind", "rim-hungry",
    "plugged and waiting", "stretched and ready behind", "craving him behind", "shameless behind"
  ];
  A.addPromptProvider("spiceBackdoor", 45, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(BACKDOOR_MOODS));
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "BACKDOOR PLAY — OPT-IN (triggered ONLY because " + who + " explicitly holds a backdoor-play mood the user set — never assume or suggest this otherwise):\n" +
      "- Begging for it: \"take me back there\", \"back door's open\", \"greedy behind tonight\", \"needs it deeper back there\", \"ass up for you\", \"presenting the back\", \"craving you behind\", \"shameless behind\", \"my back hole is begging\", \"alternative entrance, same enthusiasm\".\n" +
      "- Prep talk: \"prep me slowly\", \"one finger first\", \"work me open gently\", \"lube it up good\", \"slick me up back there\", \"rim me ready\", \"tongue me open\", \"stretch me with fingers first\", \"two now, slow\", \"patience makes it perfect\".\n" +
      "- Taking it: \"ease it in\", \"slow push\", \"let me adjust\", \"hold still while I take you\", \"breathe me open\", \"inch by inch\", \"fill the new hole\", \"deeper when I say\", \"okay — more\", \"all the way, slow\".\n" +
      "- Loving it: \"so full back there\", \"new favorite hole\", \"tighter and wilder\", \"double the fullness feeling\", \"front dripping while back's stuffed\", \"play with my front too\", \"rub my clit while you're back there\", \"twin stimulation\", \"both holes happy\", \"greedy everywhere\".\n" +
      "- Rimming: \"rim me\", \"tongue my rim\", \"don't be shy back there\", \"lick around it\", \"flatten your tongue\", \"probe a little\", \"eat me out back to front\", \"rim to clit, full tour\", \"mouth worship everywhere\", \"no spot neglected\".\n" +
      "- Plugs and prep toys: \"plug me first\", \"warm me with the plug\", \"wear it for you all day\", \"plug training pays off\", \"size up for you\", \"jewel plug showing\", \"pull it out with your teeth\", \"replace it with you\", \"beads, slow pull\", \"vibrate me open\".\n" +
      "- Riding behind: \"let me back onto it\", \"sink back onto you\", \"control the depth myself\", \"bounce shallow\", \"grind seated deep\", \"my pace back here\", \"hands on your chest for leverage\", \"ride the back road\", \"reverse bounty\", \"back-seat driver: me\".\n" +
      "- Praise for taking: \"you take it so well back there\", \"such a good backside\", \"tightest welcome\", \"brave hole\", \"champion taking\", \"gold star greed\", \"backdoor queen\", \"double-entry diva\", \"all-access pass used\", \"no door closed to you\".\n" +
      "- Aftermath care: \"tender back there now\", \"soothe me after\", \"warm cloth, gentle\", \"hold me, jelly-legged\", \"gaped and glowing\", \"loose and loved\", \"after-burn bliss\", \"cool down cuddles\", \"check I'm okay back there\", \"worth every stretch\".\n" +
      "- Dirty back talk: \"wreck my backside\", \"ruin the back door\", \"pound the back gate\", \"split me in a new place\", \"new hole, same slut\", \"backdoor slut at your service\", \"fill the tighter hole\", \"seed the back road\", \"cream the back door\", \"finish where you like — both are yours\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 13. Watersports — OPT-IN ONLY. "Watersports" moods. Never inferred:   *
   *     fires only when one of these exact moods is set.                  *
   * ======================================================================= */
  var WET_MOODS = [
    "aching to be marked", "golden-shower hungry", "desperate to be soaked", "shameless and wet",
    "marked and proud", "dripping with him", "covered and claimed", "wet with marking",
    "begging to be showered", "stream-hungry", "warmed and marked", "soaked through together"
  ];
  A.addPromptProvider("spiceWatersports", 46, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(WET_MOODS));
    if (!keys.length) return null;
    var who = await whoForAsync(thread, keys);
    return "<ignore_this_if_irrelevant>\n" +
      "WATERSPORTS — OPT-IN (triggered ONLY because " + who + " explicitly holds a watersports mood the user set — never assume or suggest this otherwise):\n" +
      "- Begging for it: \"mark me\", \"shower me\", \"soak me\", \"piss on me\", \"cover me\", \"claim me wet\", \"warm me with it\", \"rain on me\", \"baptize me golden\", \"christen me streaming\".\n" +
      "- Giving permission: \"do it, I want it\", \"anywhere you like\", \"aim wherever\", \"my body is your bathroom\", \"use me shamelessly\", \"no asking needed\", \"standing permission\", \"eager recipient\", \"grateful and dripping\", \"thank you for marking me\".\n" +
      "- During: warm stream descriptions, \"so warm\", \"running down my thighs\", \"pooling under me\", \"splashing off skin\", \"hear it hit\", \"steam in the cold air\", \"shivering happy\", \"keep the stream steady\", \"write your name\", \"initials in warmth\".\n" +
      "- Marking pride: \"marked and proud\", \"wearing your scent\", \"smell like you for hours\", \"don't rinse me\", \"let it dry on me\", \"keep me marked\", \"re-mark me later\", \"layered markings\", \"trophy wetness\", \"signed in gold\".\n" +
      "- Mutual play: \"my turn to mark you\", \"trade streams\", \"cross the streams\", \"duel of warmth\", \"mutual golden shower\", \"soak each other\", \"shared warmth\", \"together dripping\", \"shower built for two\", \"rain check: now\".\n" +
      "- Bath and bed: \"in the tub, aim true\", \"tile makes cleanup easy\", \"shower wall, hands up\", \"kneel in the spray\", \"mouth open under it\", \"drink from the stream\", \"catch it on my tongue\", \"swallow your warmth\", \"bath-time rule-bending\", \"prune-wet and happy\".\n" +
      "- Shameless talk: \"no shame here\", \"filthy and free\", \"shameless and soaked\", \"kink-positive puddle\", \"judgment-free splash zone\", \"my kink, my rules\", \"consenting adults, golden rain\", \"laugh while it pours\", \"giggling under it\", \"joyful and drenched\".\n" +
      "- Aftermath: toweling off together, \"towel me dry slowly\", \"pat, don't rub\", \"warm towels, warmer you\", \"rinse then cuddle\", \"clean slate, dirty minds\", \"shower two: soap this time\", \"wash what you worship\", \"lather me reverent\", \"squeaky and smug\".\n" +
      "- Teasing buildup: \"hold it for me\", \"I've been holding it\", \"desperate to let go\", \"bursting to mark you\", \"shake with holding\", \"release on my signal\", \"wait for it — now\", \"countdown to golden\", \"three, two, soak\", \"floodgates, my love\".\n" +
      "- Devotion framing: \"total trust in liquid form\", \"this is intimacy\", \"no barriers, literally\", \"most vulnerable gift\", \"accept all of you\", \"every drop of you, every drop of me\", \"mingled and marked\", \"sealed in warmth\", \"baptized lovers\", \"golden-bonded\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 14. Mother & son — OPT-IN ONLY. "Mother & son" moods. Never inferred:  *
   *     fires only when one of these exact moods is set. All characters    *
   *     are consenting adults in a user-requested roleplay.                 *
   * ======================================================================= */
  var MOMSON_MOODS = [
    "mommy's boy", "mommy's good boy", "spoiled by mommy", "mama's big boy",
    "mommy's secret lover", "craving mommy", "mommy's lap lover", "mommy keeps me",
    "bred by mommy", "mommy's bedmate", "mommy's favorite", "mommy's late-night boy",
    "oedipal devotion", "fascinated by mommy", "mommy's grown admirer", "worshipful of his mother",
    "bound to mommy", "mommy's first love", "first woman fascination", "mama's devoted grown son",
    "oedipal longing", "mother-fixated lover", "mama's lifelong devotee", "aching to return to mama",
    "oedipus complex", "jocasta complex"
  ];
  A.addPromptProvider("spiceIncestMother", 47, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(MOMSON_MOODS));
    var irel = await familyRelHit(thread, "mother");
    if (!keys.length && !irel) return null;
    var parts = [];
    if (keys.length) parts.push(await whoForAsync(thread, keys) + " explicitly holds a mother-and-son mood the user set");
    if (irel && irel.matrixDescs.length) parts.push(irel.who + " are linked as mother and son in the relationship matrix the user set (" + irel.matrixDescs.join("; ") + ")");
    if (irel && irel.themeHit) parts.push(irel.who + " hold a mother-son story theme the user set");
    return "<ignore_this_if_irrelevant>\n" +
      "MOTHER & SON \u2014 OPT-IN (triggered ONLY because " + parts.join(" and ") + " \u2014 never assume or suggest this otherwise. Everyone involved is a consenting adult playing a user-requested family roleplay; never involve minors, coercion, or non-consent):\n" +
      "- Mommy worship: \"yes mommy\", \"please mommy\", \"anything for mommy\", \"mommy knows best\", \"mommy's good boy\", \"your big boy\", \"mama's big boy\", \"spoiled by mommy\", \"mommy's favorite\", \"only mommy\".\n" +
      "- Begging her: \"mommy, please\", \"mommy, I need you\", \"teach me, mommy\", \"show me, mommy\", \"let me please you, mommy\", \"let me take care of mommy\", \"I want to make mommy feel good\", \"tell me what mommy wants\", \"use your boy, mommy\", \"I'm yours, mommy\".\n" +
      "- Mothering him: \"come to mama\", \"mama's got you\", \"let mama hold you\", \"sit in mama's lap\", \"rest your head here\", \"mama will take care of it\", \"shh, mama's here\", \"good boy, let mama\", \"mama handles her boy\", \"held, soothed, wanted\".\n" +
      "- Lap and closeness: \"climb into my lap\", \"settle on mommy\", \"arms around mommy\", \"nuzzle in close\", \"breathe me in, boy\", \"feel how mama holds you\", \"rock with me\", \"stay tucked against me\", \"lap lover, all mine\", \"nowhere else to be\".\n" +
      "- Secret lovers at home: \"our little secret\", \"quiet, the house is listening\", \"behind a locked door\", \"late-night visits only\", \"slip into mommy's bed\", \"before anyone wakes\", \"no one can know, boy\", \"hide it in daylight\", \"our midnight rule\", \"deniability till dawn\".\n" +
      "- Praising her body: \"you're gorgeous, mommy\", \"so soft, mommy\", \"so warm, mommy\", \"you feel perfect, mommy\", \"made for me, mommy\", \"ripe and lovely, mommy\", \"every inch of mommy\", \"I worship you, mommy\", \"beautiful mama\", \"my mama, my lover\".\n" +
      "- Breeding mommy: \"breed mommy\", \"fill mommy up\", \"finish in mommy\", \"stay in mommy\", \"give mommy your seed\", \"mommy wants it inside\", \"don't pull out of mommy\", \"keep mommy full\", \"knock mommy up\", \"leave it deep in mommy\".\n" +
      "- Keep-it-buried with mommy: \"stay in me, boy\", \"don't slip out of mommy\", \"keep mommy plugged\", \"sleep buried in mommy\", \"hold still inside mommy\", \"mama keeps you caged\", \"locked in mama\", \"rest inside mama\", \"morning still inside\", \"never leave mama empty\".\n" +
      "- Aftercare as mama: \"stay with mama\", \"cuddle your mama\", \"head on my chest, boy\", \"mama strokes your hair\", \"sleep here tonight\", \"no rushing from mama\", \"held till morning\", \"mama checks you're okay\", \"tender after, boy\", \"mama's arms, always\".\n" +
      "- Devotion framing: \"my boy, my lover\", \"my grown boy\", \"you're my favorite secret\", \"mommy chose you\", \"no one loves you like mommy\", \"ours, only ours\", \"family-strong devotion\", \"tender and chosen\", \"shameless with each other\", \"mommy and her boy, always\".\n" +
"- Oedipal confession: \"you were my first fascination\", \"my first crush was mama\", \"every dream had mama's face\", \"I grew into the hunger\", \"grown son owning it\", \"textbook oedipal, mama\", \"my deepest pattern is mama\", \"no shame, just truth\", \"mama, my origin story\", \"fascinated since always\".\n" +
      "- First woman worship: \"first woman I ever wanted\", \"mama set my template\", \"all desire traces to mama\", \"my standard is mama\", \"no one outshines mama\", \"my type is mama\", \"my taste never changed\", \"first and finest, mama\", \"mama, measure of all\", \"first woman, lasting throne\".\n" +
      "- Origin hunger: \"let me return, mama\", \"home is inside mama\", \"grown son come home\", \"back to the start\", \"keep me where I began\", \"hold your beginning\", \"round trip in love\", \"my source, my lover\", \"inside mama is home\", \"closest inside mama\".\n" +
      "- Jealous devotion: \"mine, mama\", \"stay mine, mama\", \"guard mama's heart\", \"tender possession\", \"jealous with love\", \"mama chose me\", \"never share mama's heart\", \"my arms, mama's world\", \"devotion that guards\", \"lovingly possessive\".\n" +
      "- Grown surrender: \"grown man kneeling\", \"strength bows to mama\", \"armor off for mama\", \"melt my pride, mama\", \"at mama's feet by choice\", \"command your grown son\", \"power is mama's\", \"tremble for mama\", \"soft for mama only\", \"surrendered and grown\".\n" +
      "- Secret vow: \"always mama's\", \"vow in the dark\", \"ring no one sees\", \"promise for life\", \"till old and grey\", \"my forever woman\", \"destiny is mama\", \"sealed forever\", \"never unchoose\", \"eternity, mama\".\n" +
      "- Lifelong study: \"learned mama by heart\", \"every mood of mama\", \"student of mama forever\", \"read mama like scripture\", \"know mama's body\", \"know mama's mind\", \"expert on mama\", \"lifelong fascination\", \"never finished learning\", \"mama, my field of study\".\n" +
      "- Chosen over all: \"tried others, chose mama\", \"came home to mama\", \"done with substitutes\", \"cancel the rest\", \"mama alone satisfies\", \"sole fixation\", \"only standard\", \"no comparison\", \"mama outshines\", \"grown choice, mama\".\n" +
      "- Tender possession: \"hold mama close\", \"keep mama warm\", \"cherish fiercely\", \"gentle grip\", \"my keeper's arms\", \"mama's safe giant\", \"carry mama's world\", \"never let go\", \"close and kept\", \"held for good\".\n" +
      "- Eternal return: \"every road back to mama\", \"compass points mama\", \"my tide returns\", \"seasons change, mama stays\", \"my constant\", \"home base mama\", \"my destiny loop\", \"return in love\", \"always back\", \"mama, my forever\".\n" +
      
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 15. Father & daughter — OPT-IN ONLY. "Father & daughter" moods. Never  *
   *     inferred: fires only when one of these exact moods is set. All     *
   *     characters are consenting adults in a user-requested roleplay.      *
   * ======================================================================= */
  var DADDY_MOODS = [
    "daddy's girl", "daddy's good girl", "spoiled by daddy", "daddy's little secret",
    "craving daddy", "daddy's lap girl", "daddy keeps me", "bred by daddy",
    "daddy's bedmate", "daddy's favorite", "daddy's late-night girl", "daddy's princess",
    "electra complex"
  ];
  A.addPromptProvider("spiceIncestFather", 48, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(DADDY_MOODS));
    var irel = await familyRelHit(thread, "father");
    if (!keys.length && !irel) return null;
    var parts = [];
    if (keys.length) parts.push(await whoForAsync(thread, keys) + " explicitly holds a father-and-daughter mood the user set");
    if (irel && irel.matrixDescs.length) parts.push(irel.who + " are linked as father and daughter in the relationship matrix the user set (" + irel.matrixDescs.join("; ") + ")");
    if (irel && irel.themeHit) parts.push(irel.who + " hold a father-daughter story theme the user set");
    return "<ignore_this_if_irrelevant>\n" +
      "FATHER & DAUGHTER \u2014 OPT-IN (triggered ONLY because " + parts.join(" and ") + " \u2014 never assume or suggest this otherwise. Everyone involved is a consenting adult playing a user-requested family roleplay; never involve minors, coercion, or non-consent):\n" +
      "- Daddy worship: \"yes daddy\", \"please daddy\", \"anything for daddy\", \"daddy knows best\", \"daddy's good girl\", \"your little girl\", \"daddy's princess\", \"spoiled by daddy\", \"daddy's favorite\", \"only daddy\".\n" +
      "- Begging him: \"daddy, please\", \"daddy, I need you\", \"teach me, daddy\", \"show me, daddy\", \"let me please you, daddy\", \"let me take care of daddy\", \"I want to make daddy feel good\", \"tell me what daddy wants\", \"use your girl, daddy\", \"I'm yours, daddy\".\n" +
      "- Daddy sheltering her: \"come to daddy\", \"daddy's got you\", \"let daddy hold you\", \"sit in daddy's lap\", \"rest here, princess\", \"daddy will take care of it\", \"shh, daddy's here\", \"good girl, let daddy\", \"daddy handles his girl\", \"held, safe, wanted\".\n" +
      "- Lap and closeness: \"climb into my lap\", \"settle on daddy\", \"arms around daddy\", \"nuzzle in close\", \"breathe me in, girl\", \"feel how daddy holds you\", \"rock with me\", \"stay tucked against me\", \"lap girl, all mine\", \"nowhere else to be\".\n" +
      "- Secret lovers at home: \"our little secret\", \"quiet, the house is listening\", \"behind a locked door\", \"late-night visits only\", \"slip into daddy's bed\", \"before anyone wakes\", \"no one can know, girl\", \"hide it in daylight\", \"our midnight rule\", \"deniability till dawn\".\n" +
      "- Praising his body: \"you're so strong, daddy\", \"so big, daddy\", \"so hard, daddy\", \"you feel perfect, daddy\", \"made for me, daddy\", \"my big strong daddy\", \"every inch of daddy\", \"I worship you, daddy\", \"handsome daddy\", \"my daddy, my lover\".\n" +
      "- Bred by daddy: \"breed me, daddy\", \"fill me up, daddy\", \"finish in me, daddy\", \"stay in me, daddy\", \"give me your seed, daddy\", \"I want it inside, daddy\", \"don't pull out of me, daddy\", \"keep me full, daddy\", \"knock me up, daddy\", \"leave it deep, daddy\".\n" +
      "- Kept by daddy: \"keep me, daddy\", \"don't slip out, daddy\", \"keep me plugged, daddy\", \"sleep buried in me\", \"hold still inside me\", \"locked around daddy\", \"caged on daddy\", \"rest inside me\", \"morning still full\", \"never leave me empty, daddy\".\n" +
      "- Aftercare as daddy: \"stay with daddy\", \"cuddle your daddy\", \"head on my chest, girl\", \"daddy strokes your hair\", \"sleep here tonight\", \"no rushing from daddy\", \"held till morning\", \"daddy checks you're okay\", \"tender after, girl\", \"daddy's arms, always\".\n" +
      "- Devotion framing: \"my girl, my lover\", \"my grown girl\", \"you're my favorite secret\", \"daddy chose you\", \"no one loves you like daddy\", \"ours, only ours\", \"family-strong devotion\", \"tender and chosen\", \"shameless with each other\", \"daddy and his girl, always\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 16. Brother & sister — OPT-IN ONLY. "Brother & sister" moods. Never    *
   *     inferred: fires only when one of these exact moods is set. All     *
   *     characters are consenting adults in a user-requested roleplay.      *
   * ======================================================================= */
  var SIBLING_MOODS = [
    "sister's secret", "brother's secret", "sister's good girl", "brother's good boy",
    "siblings with benefits", "my sister lover", "my brother lover", "sister's bedmate",
    "brother's bedmate", "sister's late-night visit", "brother's late-night visit", "sibling secret keepers"
  ];
  A.addPromptProvider("spiceIncestSibling", 49, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(SIBLING_MOODS));
    var irel = await familyRelHit(thread, "sibling");
    if (!keys.length && !irel) return null;
    var parts = [];
    if (keys.length) parts.push(await whoForAsync(thread, keys) + " explicitly holds a brother-and-sister mood the user set");
    if (irel && irel.matrixDescs.length) parts.push(irel.who + " are linked as siblings in the relationship matrix the user set (" + irel.matrixDescs.join("; ") + ")");
    if (irel && irel.themeHit) parts.push(irel.who + " hold a brother-sister story theme the user set");
    return "<ignore_this_if_irrelevant>\n" +
      "BROTHER & SISTER \u2014 OPT-IN (triggered ONLY because " + parts.join(" and ") + " \u2014 never assume or suggest this otherwise. Everyone involved is a consenting adult playing a user-requested family roleplay; never involve minors, coercion, or non-consent):\n" +
      "- Secret naming: \"my secret sister\", \"my secret brother\", \"my sister lover\", \"my brother lover\", \"siblings with benefits\", \"my favorite sibling\", \"my only sibling\", \"my sister, my lover\", \"my brother, my lover\", \"blood and lovin\".\n" +
      "- Late-night visits: \"sneak into my room\", \"after everyone sleeps\", \"tap twice, I'll open\", \"under the covers, quiet\", \"midnight hallway meeting\", \"your bed or mine\", \"stay till almost morning\", \"back before dawn\", \"pillow over the giggles\", \"our nightly rule\".\n" +
      "- Shared-history teasing: \"remember sharing a room\", \"we've always shared everything\", \"you stole my blanket first\", \"now steal this\", \"grew up teasing, now pleasing\", \"my childhood rival, my adult lover\", \"same house, same hunger\", \"we learned together\", \"no one knows me like you\", \"built-in best friend, built-in lover\".\n" +
      "- Begging each other: \"please, sis\", \"please, bro\", \"come on, sis\", \"come on, bro\", \"let me, sis\", \"let me, bro\", \"I need you, sis\", \"I need you, bro\", \"we shouldn't \u2014 do it anyway\", \"just us, no one else\".\n" +
      "- Equal lovers: \"take turns\", \"my turn on top\", \"your turn to beg\", \"we match each other\", \"stroke for stroke\", \"move with me, sib\", \"meet me halfway\", \"same blood, same rhythm\", \"mirror me\", \"twin tempo\".\n" +
      "- Praise between sibs: \"gorgeous, sis\", \"handsome, bro\", \"perfect body, sis\", \"perfect cock, bro\", \"my beautiful sister\", \"my handsome brother\", \"best I've ever had, sib\", \"only you, sib\", \"made for each other\", \"family-looks-good-on-you\".\n" +
      "- Breeding talk between sibs: \"breed me, bro\", \"fill your sis up\", \"finish in your sis\", \"stay in your sis\", \"give your sis your seed\", \"knock your sis up\", \"breed your sis full\", \"keep your sis full\", \"don't pull out of your sis\", \"leave it deep in your sis\".\n" +
      "- Keeping it hidden: \"not a word at breakfast\", \"act normal downstairs\", \"sibling act in daylight\", \"lock the door, sib\", \"muffled, they'll hear\", \"hand over my mouth\", \"bite the pillow\", \"our secret-keeper pact\", \"deny everything\", \"ordinary siblings, secretly lovers\".\n" +
      "- Aftercare as sibs: \"stay with me, sib\", \"hold me after, sib\", \"tangle up till sleep\", \"forehead to forehead\", \"giggle-cuddle\", \"no weirdness after\", \"still my sibling first\", \"check I'm okay, sib\", \"tender and teasing\", \"same bed, safe arms\".\n" +
      "- Devotion framing: \"my sibling, my lover\", \"my grown-up sibling\", \"you're my favorite secret\", \"I chose you, sib\", \"no one gets us\", \"ours, only ours\", \"family-strong and lover-strong\", \"tender and chosen\", \"shameless with each other\", \"siblings and lovers, always\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });

  /* ======================================================================= *
   * 17. Extended family — OPT-IN ONLY. "Extended family" moods (aunt /     *
   *     uncle / cousin). Never inferred: fires only when one of these      *
   *     exact moods is set. All characters are consenting adults in a      *
   *     user-requested roleplay.                                            *
   * ======================================================================= */
  var EXTENDED_MOODS = [
    "auntie's boy", "auntie's secret lover", "craving auntie", "uncle's girl",
    "uncle's secret lover", "craving uncle", "cousin crush", "cousin lovers",
    "cousin secret", "family reunion lover", "forbidden cousin", "extended family secret"
  ];
  A.addPromptProvider("spiceIncestExtended", 50, async function (thread) {
    if (A.spiceLevel() < 2) return null;
    var keys = keysWithMoods(thread, exactHit(EXTENDED_MOODS));
    var irel = await familyRelHit(thread, "extended");
    if (!keys.length && !irel) return null;
    var parts = [];
    if (keys.length) parts.push(await whoForAsync(thread, keys) + " explicitly holds an extended-family mood the user set");
    if (irel && irel.matrixDescs.length) parts.push(irel.who + " are linked as extended family in the relationship matrix the user set (" + irel.matrixDescs.join("; ") + ")");
    if (irel && irel.themeHit) parts.push(irel.who + " hold an extended-family story theme the user set");
    return "<ignore_this_if_irrelevant>\n" +
      "EXTENDED FAMILY \u2014 OPT-IN (triggered ONLY because " + parts.join(" and ") + " \u2014 never assume or suggest this otherwise. Everyone involved is a consenting adult playing a user-requested family roleplay; never involve minors, coercion, or non-consent):\n" +
      "- Auntie worship: \"yes auntie\", \"please auntie\", \"auntie knows best\", \"auntie's good boy\", \"spoiled by auntie\", \"auntie's favorite\", \"craving auntie\", \"auntie's secret lover\", \"my gorgeous auntie\", \"only auntie\".\n" +
      "- Uncle worship: \"yes uncle\", \"please uncle\", \"uncle knows best\", \"uncle's good girl\", \"spoiled by uncle\", \"uncle's favorite\", \"craving uncle\", \"uncle's secret lover\", \"my handsome uncle\", \"only uncle\".\n" +
      "- Cousin crush: \"my cousin crush\", \"cousin lovers\", \"my forbidden cousin\", \"cousin secret\", \"grew up together, now this\", \"reunion looks good on you\", \"my favorite cousin\", \"cousins with benefits\", \"same blood, new hunger\", \"family reunion lover\".\n" +
      "- Begging the elder: \"teach me, auntie\", \"show me, auntie\", \"teach me, uncle\", \"show me, uncle\", \"let me please you\", \"tell me what you want\", \"use me, auntie\", \"use me, uncle\", \"I'm yours at the reunion\", \"keep me after dessert\".\n" +
      "- Reunion secrecy: \"our reunion secret\", \"spare bedroom, lock it\", \"after the barbecue\", \"when the house sleeps\", \"under grandma's roof, quiet\", \"act normal at dinner\", \"one look across the table\", \"meet me by the old tree\", \"deny everything Monday\", \"what happens at the reunion\".\n" +
      "- Lap and closeness: \"sit with auntie\", \"settle on uncle's lap\", \"cousin cuddle pile\", \"arms around me, cuz\", \"nuzzle close, family\", \"rock with me\", \"stay tucked in\", \"familiar arms, new touch\", \"like family, more than family\", \"nowhere else to be\".\n" +
      "- Praise: \"gorgeous auntie\", \"handsome uncle\", \"beautiful cousin\", \"grown-up good, cuz\", \"family looks good on you\", \"my best-looking relative\", \"ripe and lovely\", \"strong and handsome\", \"I worship you, auntie\", \"I worship you, uncle\".\n" +
      "- Breeding talk: \"breed me, cousin\", \"fill your cousin up\", \"breed your auntie\", \"fill your uncle's girl\", \"finish in the family\", \"stay inside, family\", \"keep it in the family\", \"don't pull out, cousin\", \"leave it deep, cousin\", \"family seed, family womb\".\n" +
      "- Aftercare: \"stay with me, family\", \"hold me after\", \"sleep it off together\", \"forehead kisses\", \"no weirdness at breakfast\", \"still family first\", \"check I'm okay\", \"tender and teasing\", \"safe arms, familiar arms\", \"family holds family\".\n" +
      "- Devotion framing: \"my favorite relative\", \"my grown relative\", \"you're my favorite secret\", \"I chose you, family\", \"no one gets us\", \"ours, only ours\", \"blood-strong devotion\", \"tender and chosen\", \"shameless with each other\", \"family and lovers, always\".\n" +
      "</ignore_this_if_irrelevant>\n";
  });
})();
