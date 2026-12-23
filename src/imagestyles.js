/* src/imagestyles.js — image styles, per-chat image subjects / composition, and visual context.
 *
 *   • A built-in collection of rendering styles. Each is a prompt "starter" + "ending" pair, so
 *     choosing one changes only the *look* of generated images — identity keywords and the chat's
 *     world image triggers are untouched. A style can be set per character (character editor) or
 *     for a whole chat (chat override wins).
 *   • Per-chat image-subject policy: keep yourself or selected characters out of the image prompt
 *     context, and a Standard / First-person-POV composition option with a viewpoint-character
 *     selector (you or any roster character) that names the POV character in the prompt.
 *   • Visual context: the most recently kept/generated image in the chat can be shown to the model
 *     so its descriptions can stay visually consistent.
 *
 * Public API: window.imgTools. Loaded eagerly — the image-prompt assembly in index.html reads it.
 */
(function () {
  if (window.__imgToolsInstalled) return;
  window.__imgToolsInstalled = true;

  /* ------------------------------------------------------------------ style registry */

  var IMAGE_STYLES = [
    { id: "illustrative-realism-2d", label: "Illustrative Realism (2D)", group: "2D", start: "A highly detailed 2D illustration in a polished, semi-realistic illustrative style, clean confident linework, soft cinematic lighting,", end: "masterful digital 2D illustration, natural proportions, subtle shading, rich detail" },
    { id: "cinematic-realism-2d", label: "Cinematic Realism (2D)", group: "2D", start: "A cinematic photorealistic still, shot on 35mm film, shallow depth of field, dramatic directional lighting,", end: "photorealistic rendering, subtle film grain, cinematic colour grading, lifelike textures" },
    { id: "vibrant-fantasy-2d", label: "Vibrant Fantasy (2D)", group: "2D", start: "A vibrant fantasy illustration in a painterly 2D style, luminous colours, sweeping brushwork, dramatic atmosphere,", end: "epic fantasy digital painting, glowing highlights, deep atmospheric perspective" },
    { id: "modern-anime-2d", label: "Modern Anime (2D)", group: "2D", start: "Modern anime key-visual art, crisp cel shading, expressive eyes, clean colour design,", end: "high-end anime illustration, consistent character design, dynamic composition" },
    { id: "bold-comic-2d", label: "Bold Comic (2D)", group: "2D", start: "Bold comic-book illustration, heavy inking, strong graphic shapes, high contrast colour,", end: "graphic-novel style artwork, halftone accents, punchy shadows" },
    { id: "gloss-comic-2d", label: "Gloss Comic (2D)", group: "2D", start: "Slick modern comic illustration with glossy rendering, smooth gradients and sharp highlights,", end: "polished comic art, glossy surfaces, clean edges, vivid palette" },
    { id: "mythic-painterly-2d", label: "Mythic Painterly (2D)", group: "2D", start: "A mythic painterly illustration, oil-on-canvas texture, chiaroscuro lighting, ornate detail,", end: "classical painting style, visible brush strokes, dramatic light and shadow" },
    { id: "noir-graphic-2d", label: "Noir Graphic (2D)", group: "2D", start: "Moody noir graphic illustration, mostly desaturated palette, hard shadow shapes, single dramatic light source,", end: "high-contrast noir artwork, deep blacks, restrained accents" },
    { id: "ink-wash-2d", label: "Ink Wash (2D)", group: "2D", start: "Traditional ink-wash artwork, loose expressive brush strokes, soft paper texture, restrained colour,", end: "sumi-e inspired ink painting, elegant negative space" },
    { id: "art-nouveau-2d", label: "Art Nouveau (2D)", group: "2D", start: "Art Nouveau illustration with decorative flowing linework, ornamental framing, muted jewel tones,", end: "elegant Art Nouveau poster art, stylised curves, gilded accents" },
    { id: "storybook-watercolor-2d", label: "Storybook Watercolour (2D)", group: "2D", start: "Gentle storybook watercolour illustration, soft washes, visible paper grain, warm inviting colour,", end: "charming children's-book artwork, delicate edges, cosy mood" },
    { id: "retro-pulp-2d", label: "Retro Pulp (2D)", group: "2D", start: "Retro pulp-magazine illustration, bold shapes, slightly faded print colours, dramatic low angle,", end: "vintage paperback cover art, grainy paper texture, mid-century palette" },
    { id: "soft-realism-3d", label: "Soft Realism (3D)", group: "3D", start: "A soft-realism 3D render, physically based materials, gentle global illumination, shallow depth of field,", end: "high-quality 3D render, subsurface scattering, realistic contact shadows, octane-style clarity" },
    { id: "expressive-fantasy-3d", label: "Expressive Fantasy (3D)", group: "3D", start: "An expressive stylised 3D fantasy render, hand-crafted sculpted forms, rich saturated lighting,", end: "stylised 3D animation look, appealing shapes, volumetric atmosphere" },
    { id: "neon-synth-3d", label: "Neon Synth (3D)", group: "3D", start: "A neon synthwave 3D render, glowing emissive edges, reflective wet surfaces, magenta and cyan rim light,", end: "retrowave 3D aesthetic, bloom, retro-futuristic atmosphere" },
    { id: "low-poly-3d", label: "Low Poly (3D)", group: "3D", start: "A clean low-poly 3D render, flat-shaded faceted geometry, minimal palette, soft studio lighting,", end: "low-poly game-art style, crisp silhouettes, ambient occlusion" }
  ];
  var STYLE_BY_ID = {};
  IMAGE_STYLES.forEach(function (s) { STYLE_BY_ID[s.id] = s; });

  var FIRST_PERSON_AFFIX = "The image is framed from the viewer's own first-person point of view — the camera sits where the viewer's eyes are, looking down past the viewer's own body — we see the scene through the viewer's eyes looking slightly down, and the viewer's own body dominates the lower foreground, large and close to the lens, attached and foreshortened as seen from above: the viewer's hands/arms reaching prominently into the frame and the viewer's torso/chest along the bottom edge, wearing the viewer's current outfit. The foreground body and any other people are separate bodies — never merged or fused. The viewer shows no face, hair, or eyes anywhere in frame — hair and eyes in the description belong to other people described, never to the viewer, and never form an additional person. The viewer is never shown as a separate person in the shot — no face, head, or full body of the viewer visible. Any other people the description names face the camera and are shown fully; never add people the description does not name.";
  var FIRST_PERSON_AFFIX_NOBODY = "The image is framed from the viewer's own first-person point of view — the camera sits where the viewer's eyes are. We see the scene through the viewer's eyes looking slightly down. No part of the viewer's own body is visible anywhere in frame — no hands, arms, torso, chest, legs, or lap, and no face, hair, or eyes of the viewer. Only the other people the description names are visible; they face the camera and are shown fully. The viewer is never shown as a separate person in the shot. Never add people the description does not name. Body parts named in the description (hands, torso, breasts, limbs) belong only to the other people described — never invent a foreground body for the viewer.";
  var SUBJECTS_Z = 2147483350;

  // Opt-in intimacy rule (povKeepNude): conditional nudity wording that applies in
  // ANY composition (standard framing included). Non-sexual scenes keep the
  // default clothed wording untouched, so prompts stay byte-identical when off.
  var POV_KEEP_NUDE_AFFIX = " Intimacy rule: when the described scene depicts sexual or intimate activity, every pictured person stays nude and bare — no clothes, outfits, underwear, or coverings reappear on anyone, and any outfit descriptions elsewhere in the prompt do not apply to such scenes. When the scene is not sexual or intimate, everyone wears their current outfit as usual.";
  var POV_KEEP_NUDE_NOTE = " Intimacy rule: when the message or scene depicts sexual or intimate activity, keep every pictured person nude and bare in the image description — describe bare bodies plainly, do not dress anyone, do not let clothes, outfits, underwear, or coverings reappear, and ignore any outfit descriptions for such scenes. When the scene is not sexual or intimate, describe everyone in their current outfit as usual.";
  // Anatomy guard (composition option, ON by default): positive coherence
  // wording + bad-anatomy negatives aimed at complicated poses where the
  // model tends to duplicate limbs/hands, fuse fingers, twist joints or
  // morph/merge bodies. The close-up variant drops the head count clause so
  // it cannot prime a head back into a tight crop.
var ANATOMY_GUARD_AFFIX = "Anatomy guard: anatomically correct, coherent bodies \u2014 exactly one head, two arms and two legs per person, each arm and each leg drawn exactly once in a single natural position, attached at the correct shoulder, hip, elbow, knee and wrist joints and bending only in anatomically possible directions, each visible hand with exactly five separate fingers, each visible foot with natural toes, hands and feet in believable contact with the surfaces the pose describes, physically possible pose with coherent weight and balance, separate people never merged, fused or duplicated. Every hand joined to its arm at the wrist and every foot joined to its leg at the ankle; no floating or disconnected hands or feet, no limb ending in a stump, no extra, missing, twisted or morphing body parts.";
var ANATOMY_GUARD_AFFIX_CLOSEUP = "Anatomy guard: every visible body part anatomically correct and coherent \u2014 each arm and leg drawn exactly once in a single natural position, attached at the correct shoulder, hip, elbow, knee and wrist joints and bending only in anatomically possible directions, each visible hand with exactly five separate fingers, each visible foot with natural toes, hands and feet in believable contact with the surfaces the pose describes, physically possible pose with coherent weight and balance, separate people never merged, fused or duplicated, parts outside the crop absent and never duplicated inside it. Every visible hand joined to its arm at the wrist and every foot to its leg at the ankle; no floating or disconnected hands or feet, no limb ending in a stump, no extra, missing, twisted or morphing body parts.";
  var ANATOMY_GUARD_NEGATIVES = "bad anatomy, anatomical errors, deformed body, malformed hands, extra hands, extra arms, extra legs, third arm, third leg, duplicated limbs, duplicated body parts, fused fingers, extra fingers, missing fingers, six fingers, four fingers, webbed fingers, twisted limbs, dislocated joints, broken joints, limbs growing from the wrong place, merged bodies, fused bodies, morphing body, extra head, two heads, missing limbs, hands emerging from the wrong place, reversed feet, impossible pose, floating limbs, disconnected limbs, extra feet, third foot, third hand, three arms, three legs, duplicate hands, duplicate feet, floating hand, floating foot, disconnected hands, disconnected feet, limb stump, truncated limbs, clone, duplicated person, two torsos, extra torso, four feet, four legs, three feet, multiple feet, extra pair of legs, duplicated legs, same limb drawn twice";
  function anatomyGuardAffix(thread, closeUp) {
    return getAnatomyGuardPolicy(thread) ? (closeUp ? ANATOMY_GUARD_AFFIX_CLOSEUP : ANATOMY_GUARD_AFFIX) : "";
  }
  function anatomyGuardNegatives(thread) {
    return getAnatomyGuardPolicy(thread) ? ANATOMY_GUARD_NEGATIVES : "";
  }

  function snack(msg) {
    try { if (window.cuSnack) { window.cuSnack(msg); return; } if (window.showTopNotification) { window.showTopNotification(msg); return; } } catch (e) {}
    console.log("[imgtools]", msg);
  }
  function whenReady(fn) {
    if (window.finishedPageLoad && window.db) { try { fn(); } catch (e) { console.error("[imgtools] init:", e); } return; }
    var n = 0;
    var iv = setInterval(function () {
      n++;
      if (window.finishedPageLoad && window.db) { clearInterval(iv); try { fn(); } catch (e) { console.error("[imgtools] init:", e); } }
      else if (n > 2400) clearInterval(iv);
    }, 250);
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]; });
  }
  function rosterIds(thread) { return window.aht.rosterIds(thread); }
  async function rosterCharacters(thread) { return window.aht.rosterCharacters(thread); }

  /* ------------------------------------------------------------------ resolution */

  function characterStyleId(character) {
    var id = character && character.imageStyleId;
    return (typeof id === "string" && STYLE_BY_ID[id]) ? id : null;
  }
  // Chat override wins over the character's own style — except in group
  // chats, where each character's own style copy wins for their images
  // (the chat style is only the fallback for characters with none set).
  function resolveStyleForThread(thread, prompterChar) {
    var own = characterStyleId(prompterChar);
    if (own && thread && thread.customData && thread.customData.waGroup) return STYLE_BY_ID[own];
    var chat = thread && thread.customData && thread.customData.imageStyleId;
    if (typeof chat === "string" && STYLE_BY_ID[chat]) return STYLE_BY_ID[chat];
    return own ? STYLE_BY_ID[own] : null;
  }
  // showBody=false => pure eye-view: no viewer body at all. Strict binding:
  // the viewpoint character is never named and never shown; body-part words bind
  // only to the named others, never to an invented viewer body.
  function povAffixForName(name, povPronouns, showBody) {
    if (showBody === false) {
      return "The image is framed from the viewer's own eyes (pure first-person eye-view: the camera sits where the viewer's eyes are, looking slightly down). No part of the viewer's own body is visible anywhere in frame — no hands, arms, torso, chest, breasts, legs, or lap, and no face, hair, or eyes of the viewer. Only the other people the description names are visible; they face the camera and are shown fully, each with only their own features and body parts — never merged or fused, never borrowing the viewer's body. The viewer is never shown as a separate person in the shot. Never add people the description does not name.";
    }
    var bodyClause = povPronouns === "he"
      ? "the viewer's torso/chest along the bottom edge, wearing the viewer's current outfit"
      : "the viewer's torso/chest — including her breasts in the viewer's current outfit — prominent along the bottom edge";
    var separateClause = povPronouns === "he"
      ? " The foreground body and the other people are separate bodies — never merged or fused. Each named other person keeps only their own features and body parts."
      : " The foreground body and the other people are separate bodies — never merged or fused; breasts appear only on the viewer's foreground torso, never on anyone else. There is no separate woman in the shot — any female body the description does not name is the viewer's own foreground body, never a second person. Each named other person keeps only their own features and body parts.";
    return "The image is framed from the viewer's own eyes (embodied first-person: the camera sits where the viewer's eyes are, looking down past the viewer's own body) — we see the scene through the viewer's eyes looking slightly down, and the viewer's own body dominates the lower foreground, large and close to the lens, attached and foreshortened as seen from above: the viewer's hands/arms reaching prominently into the frame and " + bodyClause + "." + separateClause + " The viewer shows no face, hair, or eyes anywhere in frame — hair and eyes in the description belong to the other people described, never to the viewer, and never form an additional person. The viewer is never shown as a separate person in the shot — no face, head, or full body of the viewer visible. Any other people the description names face the camera and are shown fully; never add people the description does not name.";
  }
  function compositionAffix(thread) {
    var p = getPolicy(thread);
    if (!p) return "";
    // The intimacy rule is composition-independent: it applies to standard
    // framing too, not just first-person POV.
    var nudeAffix = p.povKeepNude === true ? POV_KEEP_NUDE_AFFIX : "";
    if (p.composition !== "firstPerson") return nudeAffix;
    var show = p.povShowBody !== false;
    var affix = (p.povCharacterId === -1 || !p.povCharacterName) ? (show ? FIRST_PERSON_AFFIX : FIRST_PERSON_AFFIX_NOBODY) : povAffixForName(p.povCharacterName, p.povPronouns, show);
    if (p.povKeepNude === true) affix += POV_KEEP_NUDE_AFFIX;
    return affix;
  }
  // Instruction fragment for AI-written image descriptions (the /image command).
  // The first-person camera wording below needs first-person POV, but the intimacy
  // rule is composition-independent: standard framing + toggle on yields just the
  // nude note. Returns "" when nothing applies.
  function povImageInstructionNote(thread, effectiveUserName) {
    var p = getPolicy(thread);
    if (!p) return "";
    var nudeSuffix = p.povKeepNude === true ? POV_KEEP_NUDE_NOTE : "";
    if (p.composition !== "firstPerson") return nudeSuffix;
    var showBody = p.povShowBody !== false;
    if (p.povCharacterId === -1 || !p.povCharacterName) {
      if (!showBody) {
        return " First-person POV is on: every prompt is framed through YOUR OWN eyes (pure eye-view) — the camera sits where your eyes are, looking slightly down. Your own body is NOT visible at all: describe only what you see in front of you, never your hands, arms, torso, chest, legs, face, hair, or eyes. Do not show yourself as a separate person in the shot (never your face, head, or full body visible, never a selfie, never a third-person view of yourself). Body-part words (hands, torso, breasts, limbs) belong only to the OTHER visible people — describe each of them fully with only their own features, exactly as usual, never borrowing your body." + nudeSuffix;
      }
      return " First-person POV is on: every prompt is framed through YOUR OWN eyes — the camera sits where your eyes are, looking slightly down past your own body. Describe only what you would see, usually looking slightly down. Your own visible body — hands/arms reaching prominently into the frame, torso/chest large in the lower foreground close to the lens along the bottom edge in your current outfit, foreshortened as seen from above looking down — is ALWAYS included, described in one short clause only and never in lingering detail. Do NOT describe your own appearance and do not show yourself as a separate person in the shot (never your face, head, or full body visible, never a selfie, never a third-person view of yourself). Do NOT describe your own appearance and do not show yourself as a separate person in the shot (never your face, head, or full body visible). In the prompts themselves, refer to yourself only as \"the viewer\" — never by name, and never as \"me\", \"my\", \"I\", \"her\", \"his\", \"she\", or \"he\" for your own body (write \"the viewer's torso\", never \"my torso\" or \"her torso\"). Every OTHER visible character must still be described fully with only their own features, exactly as usual — never attach your body parts to them and never attach their features to you." + nudeSuffix;
    }
    var pn = String(p.povCharacterName).replace(/["<>]/g, "");
    if (!pn) return "";
    var un = "";
    try { un = String(effectiveUserName ?? thread?.userCharacter?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40); } catch (e) {}
    var otherClause = un
      ? ("The person " + pn + " sees is " + un + " — always name them and describe them fully, face included; every other visible character must still be described fully, exactly as usual.")
      : "Name every other visible person and describe them fully, face included; every other visible character must still be described fully, exactly as usual.";
    var ownBodyClause;
    if (!showBody) {
      ownBodyClause = pn + "'s own body is NOT visible at all — write the prompt as pure eye-view with no hands, arms, torso, chest, breasts, legs, face, hair, or eyes of " + pn + ". ";
    } else if (p.povPronouns === "he") {
      ownBodyClause = pn + "'s own visible body — hands/arms reaching prominently into the frame, torso/chest large in the lower foreground close to the lens along the bottom edge in " + pn + "'s current outfit, foreshortened as seen from above looking down — is ALWAYS included WITHOUT naming " + pn + ". ";
    } else {
      ownBodyClause = pn + "'s own visible female body — hands/arms reaching prominently into the frame, torso/chest with her breasts visible, large in the lower foreground close to the lens along the bottom edge in " + pn + "'s current outfit, foreshortened as seen from above looking down — is ALWAYS included WITHOUT naming " + pn + ". ";
    }
    var separateNote;
    if (!showBody) {
      separateNote = "Keep bodies separate: no foreground viewer body exists, so every body part named belongs only to its named owner — never invent a body for " + pn + ", never merge or fuse people. ";
    } else if (p.povPronouns === "he") {
      separateNote = "Keep bodies separate: " + pn + "'s foreground torso and the other people must never merge or fuse. Each named other person keeps only their own features and body parts. ";
    } else {
      separateNote = "Keep bodies separate: " + pn + "'s foreground torso and the other people must never merge or fuse — breasts appear only on " + pn + "'s foreground torso, never on anyone else. There is no separate woman in the shot: any female body the description does not name is " + pn + "'s own foreground body seen from " + pn + "'s own eyes, never a second person. Each named other person keeps only their own features and body parts. ";
    }
    var pronounRule = "Describe " + pn + "'s own visible body using only the words \"the viewer\" and \"the viewer's\" — never \"her\", \"his\", \"she\", or \"he\" for " + pn + "'s own body (write \"the viewer's torso\", never \"" + pn + "'s torso\" or \"her torso\"). Keep " + pn + "'s own-body description terse — one short clause giving hands/arms and torso placement only, with no lingering size, shape, or texture detail: lavish body detail makes the image model render " + pn + " as a separate posing person instead of an unseen camera. ";
    return " First-person POV is on (viewpoint: " + pn + "): " + pn + " IS the camera — write every prompt as exactly what " + pn + "'s eyes see, usually looking slightly down. NEVER name " + pn + " and NEVER describe " + pn + "'s face, hair, or eyes. " + ownBodyClause + separateNote + pronounRule + otherClause + " Do not show " + pn + " as a separate person in the shot (never " + pn + "'s face, head, or full body visible). The viewer IS " + pn + " — never declare the viewer to be anyone else, and do not put " + pn + "'s name anywhere in the prompt, not even in a POV label." + nudeSuffix;
  }
  function escRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
    function sameDisplayName(a, b) {
    return String(a && a.name || "").replace(/\s+/g, " ").trim().toLocaleLowerCase() ===
      String(b && b.name || "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
  }
  function nameCollisionAllows(c, candidates, authorId) {
    var ids = [];
    (candidates || []).forEach(function (other) {
      if (!other || !sameDisplayName(c, other)) return;
      var id = other.id;
      if (id === undefined || id === null) return;
      if (ids.indexOf(id) < 0) ids.push(id);
    });
    return ids.length <= 1 || (authorId !== undefined && authorId !== null && c.id === authorId);
  }
  // Sync list of POV-character names to depersonalize out of an assembled image prompt.
  // Pure thread-data read (no DB) so the render path can call it inline.
  function povNameList(thread, extraUserName) {
    var p = getPolicy(thread);
    if (!p || p.composition !== "firstPerson") return [];
    if (p.povCharacterId !== -1) {
      var out = [];
      var full = p.povCharacterName ? String(p.povCharacterName).replace(/\s+/g, " ").trim().slice(0, 40) : "";
      if (full) out.push(full);
      var first = full.split(/\s+/)[0] || "";
      if (first.length >= 3 && first.toLowerCase() !== full.toLowerCase()) out.push(first);
      return out;
    }
    var out = [];
    var seen = {};
    var add = function (n) {
      var s = String(n == null ? "" : n).replace(/\s+/g, " ").trim().slice(0, 40);
      if (!s || seen[s.toLowerCase()]) return;
      seen[s.toLowerCase()] = true;
      out.push(s);
    };
    try { if (thread && thread.userCharacter && thread.userCharacter.name) add(thread.userCharacter.name); } catch (e) {}
    add(extraUserName);
    return out;
  }
  // Render-time backstop: the model sometimes names the viewpoint character anyway
  // ("from Joshua's perspective...", "Joshua's jacket..."). Rewrite those mentions to
  // second-person-neutral phrasing so no identity text reaches the image model. Only the
  // POV character's names are touched; everyone else is left verbatim.
  function depersonalizePovMentions(prompt, names) {    var out = String(prompt == null ? "" : prompt);
    var list = (Array.isArray(names) ? names : [names]).map(function (n) {
      return String(n == null ? "" : n).replace(/\s+/g, " ").trim();
    }).filter(Boolean).sort(function (a, b) { return b.length - a.length; });
    list.forEach(function (n) {
      var e = escRegExp(n);
      out = out.replace(new RegExp("\\b" + e + "['\u2019]s\\b", "gi"), "the viewer's");
      out = out.replace(new RegExp("\\b" + e + "\\b", "gi"), "the viewer");
    });
    out = out.replace(/(^|[.!?]\s+)(the viewer)(?=\b)/g, function (m, p1) { return p1 + "The viewer"; });
    return out;
  }
  var POV_ENABLED = true;
  function povEnabled() {
    // Test hook: suites can force-disable to verify render/save isolation even
    // now that POV ships enabled (POV_ENABLED=true).
    try { if (window.__povTestsDisable === true) return false; } catch (e) {}
    try { if (window.__povTestsEnable === true) return true; } catch (e) {}
    return POV_ENABLED;
  }
  // ------------------------------------------------------------------
  // Policy isolation: the "image style & subjects" window and the separate
  // "character look locks" window host several independent features
  // (chat style override, image subjects / keep-out,
  // first-person POV composition, base appearance lock, per-character look locks,
  // visual context). Only the POV composition is the "main" POV feature — everything
  // else must keep working byte-identically no matter what POV does (enabled,
  // disabled, removed, or reshaped). Rules enforced here:
  //   • Field ownership: subjects own excludeUser/excludedCharacterIds, POV owns
  //     composition/povCharacterId/povCharacterName/povPronouns/povShowBody/povKeepNude,
  //     base-lock owns baseAppearanceLock, look-locks (own window) own characterLocks. Chat style
  //     (customData.imageStyleId) and visual context
  //     (customData.visualContextEnabled) already live under separate keys and must
  //     stay there — never fold them into imagePromptPolicyV1.
  //   • Render isolation: every POV render helper early-returns neutral ("" or
  //     identity) unless getPolicy() reports firstPerson, so standard prompts are
  //     byte-identical with POV on or off.
  //   • Save isolation: each window save merges per-section — a section only writes
  //     its owned fields. While POV UI is hidden/disabled, stored POV fields are
  //     preserved verbatim so editing style/subjects/base-lock/visual never wipes
  //     a stored POV choice (see mergePolicyForSave). The look-locks window only
  //     writes characterLocks and preserves every other field verbatim, and the
  //     main window never writes characterLocks (passes undefined) so it never
  //     wipes stored locks.
  //   • UI isolation: each panel section has its own [data-isec] container; hiding
  //     POV touches only [data-isec="composition"]. Never sibling-walk from an H4.
  var POLICY_KEY = "imagePromptPolicyV1";
  function getStoredPolicyRaw(thread) {
    var p = thread && thread.customData && thread.customData[POLICY_KEY];
    return (p && typeof p === "object") ? p : null;
  }
  // Subjects section: independent of POV. Reads raw storage directly so a future
  // POV change cannot alter keep-out behaviour.
  function getSubjectsPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    var out = { excludeUser: false, excludedCharacterIds: [] };
    if (p) {
      out.excludeUser = p.excludeUser === true;
      out.excludedCharacterIds = Array.isArray(p.excludedCharacterIds) ? p.excludedCharacterIds.filter(function (n) { return Number.isInteger(n); }) : [];
    }
    return out;
  }
  // Look-locks section: independent of POV and of base-lock. One user-typed fixed
  // description per character, stored under its own field.
  var CHARACTER_LOCK_MAX = 500;
  /* Save-guard for the look-locks section (see the panel save handler): the
     "You" row always renders an input, so zero inputs means the panel body
     failed to build (e.g. the roster never loaded) — the caller must then
     preserve the stored locks instead of wiping them. Rendered-but-emptied
     boxes still count as an explicit clear. */
  function readCharLockInputs(inputs) {
    var list = [];
    try { list = Array.prototype.slice.call(inputs || []); } catch (e) { list = []; }
    if (!list.length) return { rendered: false, locks: {} };
    var locks = {};
    list.forEach(function (inp) {
      var cid = Number(inp && inp.dataset ? inp.dataset.charId : NaN);
      if (!Number.isInteger(cid)) return;
      var v = String(inp.value == null ? "" : inp.value).replace(/\s+/g, " ").trim().slice(0, CHARACTER_LOCK_MAX);
      if (v) locks[cid] = v;
    });
    return { rendered: true, locks: locks };
  }
  function sanitizeCharacterLocks(raw) {
    var out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (!/^-?\d+$/.test(k)) return;
      var v = raw[k];
      if (typeof v !== "string") return;
      var s = v.replace(/\s+/g, " ").trim().slice(0, CHARACTER_LOCK_MAX);
      if (!s) return;
      out[k] = s;
    });
    return out;
  }
  function getCharacterLocksPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    var locks = sanitizeCharacterLocks(p && p.characterLocks);
    Object.keys(locks).forEach(function(id) { if (p.characterLookEnabled?.[id] === false) delete locks[id]; });
    return locks;
  }
  // Saved-look map readers (mirror of the canonical per-person blobs in
  // src/looklocks.js). looklocks.js reads these by name; when they were
  // missing the sync read {} and rewrote the policy with empty maps,
  // wiping saved looks from the thread mirror. Return sanitized copies
  // with the same caps the writers enforce; absent/garbage reads as {}.
  function getCharacterLookSetsPolicy(thread) {
    var p = getStoredPolicyRaw(thread), raw = p && p.characterLookSets, out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (!/^-?\d+$/.test(k) || !Array.isArray(raw[k])) return;
      var sets = [];
      raw[k].forEach(function (s) {
        if (sets.length >= 40 || !s || typeof s !== "object") return;
        var n = String(s.n == null ? "" : s.n).replace(/\s+/g, " ").trim().slice(0, 40);
        var t = String(s.t == null ? "" : s.t).replace(/\s+/g, " ").trim().slice(0, 500);
        if (!n || !t) return;
        if (sets.some(function (x) { return x.t.toLowerCase() === t.toLowerCase(); })) return;
        sets.push({ n: n, t: t });
      });
      if (sets.length) out[k] = sets;
    });
    return out;
  }
  function getCharacterActiveLookPolicy(thread) {
    var p = getStoredPolicyRaw(thread), raw = p && p.characterActiveLook, out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (/^-?\d+$/.test(k) && Number.isInteger(raw[k]) && raw[k] >= 0) out[k] = raw[k];
    });
    return out;
  }
  function getCharacterBaseLooksPolicy(thread) {
    var p = getStoredPolicyRaw(thread), raw = p && p.characterBaseLooks, out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (!/^-?\d+$/.test(k) || typeof raw[k] !== "string") return;
      var s = raw[k].replace(/\s+/g, " ").trim().slice(0, 500);
      if (s) out[k] = s;
    });
    return out;
  }
  function getCharacterLookEnabledPolicy(thread) {
    var p = getStoredPolicyRaw(thread), raw = p && p.characterLookEnabled, out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      if (/^-?\d+$/.test(k) && raw[k] === false) out[k] = false;
    });
    return out;
  }
  // Base-lock section: independent of POV. Single boolean under its own field.
  function getBaseLockPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !!(p && p.baseAppearanceLock === true);
  }
  // Close-up exception for base lock: ON by default (absent = on, like povShowBody).
  function getBaseCloseUpPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !(p && p.baseAppearanceCloseUp === false);
  }
  // Anatomy guard (composition option): OFF by default (absent = off); opt in per chat/character.
  function getAnatomyGuardPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !!(p && p.anatomyGuard === true);
  }
  // Anatomy auto-retry: AI-vision check + regenerate on defects. OFF by
  // default (absent = off); only fires on risky-pose captions when enabled.
  function getAnatomyRetryPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !!(p && p.anatomyRetry === true);
  }
  // Pose reference (composition option): ON by default (absent = on). A saved
  // pose-reference image's described pose is injected into new photo prompts.
  function getPoseReferencePolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !(p && p.poseReference === false);
  }
  // Mood in images: ON by default (absent = on). The pictured person's current
  // mood state (expression + body language, scaled by intensity) is added to
  // the image prompt next to the caption.
  function getMoodImagesPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !(p && p.moodInImages === false);
  }
  // Outfit lock: ON by default (absent = on). The pictured person's current
  // outfit (active saved look / lock text) is carried forward from image to
  // image and only changes when the caption undresses/redresses them.
  // Gradual undressing: ON by default — an undressing caption removes ONE
  // clothing layer per image along a fixed direct path (outerwear, then top,
  // then bra/lingerie, then bottoms, then underwear, then nude) instead of
  // jumping straight to nude. Off = an undressing caption may strip fully.
  function getOutfitLockPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return { lock: !(p && p.outfitLock === false), gradual: !(p && p.gradualUndress === false) };
  }
  // POV section: the only reader/writer of composition + pov* fields. Returns
  // standard/empty unless POV is enabled AND stored composition is firstPerson.
  function getPovPolicy(thread) {
    // povShowBody (default true) = whether the viewpoint character's own foreground
    // body (hands/arms/torso; breasts for she) is visible in frame. Missing field
    // means true so chats stored before this option behave exactly as before.
    // povKeepNude (default false) = during sexual/intimate scenes, keep pictured
    // people nude and bare instead of re-dressing them. Missing field means false
    // so chats stored before this option behave exactly as before.
    var out = { composition: "standard", povCharacterId: -1, povCharacterName: "", povPronouns: "", povShowBody: true, povKeepNude: false };
    if (!povEnabled()) return out;
    var p = getStoredPolicyRaw(thread);
    if (!p) return out;
    out.composition = p.composition === "firstPerson" ? "firstPerson" : "standard";
    if (Number.isInteger(p.povCharacterId)) out.povCharacterId = p.povCharacterId;
    if (typeof p.povCharacterName === "string") out.povCharacterName = p.povCharacterName.replace(/\s+/g, " ").trim().slice(0, 40);
    if (p.povPronouns === "she" || p.povPronouns === "he") out.povPronouns = p.povPronouns;
    if (p.povShowBody === false) out.povShowBody = false;
    if (p.povKeepNude === true) out.povKeepNude = true;
    return out;
  }
  // Solo pictures (default false): images for a replying character show only
  // that character, alone. Other roster members are treated as excluded and
  // their names are stripped from the image caption during assembly.
  function getSoloImagesPolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !!(p && p.soloImages === true);
  }
  // Hide the author's (famous) character name from the image prompt itself:
  // well-known names prime canonical anime rendering; appearance text alone
  // (triggers + locks, labelled "the pictured woman") carries the identity.
  function getHideNamePolicy(thread) {
    var p = getStoredPolicyRaw(thread);
    return !!(p && p.hideNameInImages === true);
  }
  function getPolicy(thread) {
    var s = getSubjectsPolicy(thread);
    var v = getPovPolicy(thread);
    var out = { excludeUser: s.excludeUser, excludedCharacterIds: s.excludedCharacterIds, composition: v.composition, povCharacterId: v.povCharacterId, povCharacterName: v.povCharacterName, povPronouns: v.povPronouns, povShowBody: v.povShowBody !== false, povKeepNude: v.povKeepNude === true, baseAppearanceLock: getBaseLockPolicy(thread), baseAppearanceCloseUp: getBaseCloseUpPolicy(thread), anatomyGuard: getAnatomyGuardPolicy(thread), anatomyRetry: getAnatomyRetryPolicy(thread), poseReference: getPoseReferencePolicy(thread), moodInImages: getMoodImagesPolicy(thread), soloImages: getSoloImagesPolicy(thread), hideNameInImages: getHideNamePolicy(thread), outfitLock: getOutfitLockPolicy(thread).lock, gradualUndress: getOutfitLockPolicy(thread).gradual, characterLocks: getCharacterLocksPolicy(thread) };
    if (out.composition === "firstPerson" && out.povCharacterId === -1) out.excludeUser = true;
    return out;
  }
  // Merge helper for the panel save (see renderChatImageWindow). `ui` carries what
  // the user just picked in each visible section; `storedRaw` is the existing
  // customData[POLICY_KEY] (or null). Sections never clobber each other's fields:
  // when `povEditable` is false (POV UI hidden/disabled), the stored POV fields
  // pass through untouched. Returns null when nothing needs storing (so the caller
  // can `delete customData[POLICY_KEY]`), otherwise a fresh object (never mutates
  // its inputs).
  function mergePolicyForSave(storedRaw, ui) {
    var stored = (storedRaw && typeof storedRaw === "object") ? storedRaw : null;
    var pov;
    if (ui.povEditable) {
      pov = { composition: ui.composition === "firstPerson" ? "firstPerson" : "standard", povCharacterId: ui.povCharacterId, povCharacterName: ui.povCharacterName, povPronouns: ui.povPronouns, povShowBody: ui.povShowBody !== false, povKeepNude: ui.povKeepNude === true };
    } else if (stored) {
      pov = {
        composition: stored.composition === "firstPerson" ? "firstPerson" : "standard",
        povCharacterId: Number.isInteger(stored.povCharacterId) ? stored.povCharacterId : -1,
        povCharacterName: (typeof stored.povCharacterName === "string" ? stored.povCharacterName.replace(/\s+/g, " ").trim().slice(0, 40) : ""),
        povPronouns: (stored.povPronouns === "she" || stored.povPronouns === "he") ? stored.povPronouns : "",
        povShowBody: stored.povShowBody !== false,
        povKeepNude: stored.povKeepNude === true
      };
    } else {
      pov = { composition: "standard", povCharacterId: -1, povCharacterName: "", povPronouns: "", povShowBody: true, povKeepNude: false };
    }
    var excludeUser = !!ui.excludeUser;
    // First-person "you" viewpoint forces keep-me-out at render time (see
    // getPolicy); persist that derivation only when POV itself was editable, so a
    // hidden POV section can never flip the subjects checkbox on save.
    if (ui.povEditable && pov.composition === "firstPerson" && pov.povCharacterId === -1) excludeUser = true;
    var excluded = Array.isArray(ui.excludedCharacterIds) ? ui.excludedCharacterIds.filter(function (n) { return Number.isInteger(n); }) : [];
    var baseLock = !!ui.baseAppearanceLock;
    var closeUp;
    if (ui.baseAppearanceCloseUp !== undefined) closeUp = ui.baseAppearanceCloseUp !== false;
    else if (stored && stored.baseAppearanceCloseUp === false) closeUp = false;
    else closeUp = true;
    var anatomyGuard;
    if (ui.anatomyGuard !== undefined) anatomyGuard = ui.anatomyGuard !== false;
    else if (stored && stored.anatomyGuard === true) anatomyGuard = true;
    else anatomyGuard = false;
    var anatomyRetry;
    if (ui.anatomyRetry !== undefined) anatomyRetry = ui.anatomyRetry !== false;
    else if (stored && stored.anatomyRetry === true) anatomyRetry = true;
    else anatomyRetry = false;
    var poseReference;
    if (ui.poseReference !== undefined) poseReference = ui.poseReference !== false;
    else if (stored && stored.poseReference === false) poseReference = false;
    else poseReference = true;
    var moodInImages;
    if (ui.moodInImages !== undefined) moodInImages = ui.moodInImages !== false;
    else if (stored && stored.moodInImages === false) moodInImages = false;
    else moodInImages = true;
    var soloImages;
    if (ui.soloImages !== undefined) soloImages = ui.soloImages === true;
    else if (stored && stored.soloImages === true) soloImages = true;
    else soloImages = false;
    var hideNameInImages;
    if (ui.hideNameInImages !== undefined) hideNameInImages = ui.hideNameInImages === true;
    else if (stored && stored.hideNameInImages === true) hideNameInImages = true;
    else hideNameInImages = false;
    var outfitLock;
    if (ui.outfitLock !== undefined) outfitLock = ui.outfitLock !== false;
    else if (stored && stored.outfitLock === false) outfitLock = false;
    else outfitLock = true;
    var gradualUndress;
    if (ui.gradualUndress !== undefined) gradualUndress = ui.gradualUndress !== false;
    else if (stored && stored.gradualUndress === false) gradualUndress = false;
    else gradualUndress = true;
    // Look-locks section: when the caller supplies characterLocks (the panel save
    // always does), the supplied map wins — even empty (user cleared every box).
    // Callers that predate the feature omit the key, and stored locks then pass
    // through untouched so older saves never wipe them.
    var locks;
    if (ui.characterLocks !== undefined) locks = sanitizeCharacterLocks(ui.characterLocks);
    else if (stored) locks = sanitizeCharacterLocks(stored.characterLocks);
    else locks = {};
    var hasLocks = Object.keys(locks).length > 0;
    var lookMaps = {};
    ["characterBaseLooks", "characterLookSets", "characterActiveLook", "characterLookEnabled"].forEach(function (key) {
      var map = ui[key] === undefined ? stored?.[key] : ui[key];
      if (map && Object.keys(map).length) lookMaps[key] = map;
    });
    var isEmpty = !excludeUser && !excluded.length && pov.composition !== "firstPerson" && !baseLock && pov.povKeepNude !== true && !hasLocks && !Object.keys(lookMaps).length && closeUp && anatomyGuard && anatomyRetry && poseReference && moodInImages && outfitLock && gradualUndress && !soloImages && !hideNameInImages;
    if (isEmpty) return null;
    var merged = { excludeUser: excludeUser, excludedCharacterIds: excluded, composition: pov.composition, povCharacterId: pov.povCharacterId, povCharacterName: pov.povCharacterName, povPronouns: pov.povPronouns, povShowBody: pov.povShowBody !== false, povKeepNude: pov.povKeepNude === true, baseAppearanceLock: baseLock };
    if (closeUp === false) merged.baseAppearanceCloseUp = false;
    if (anatomyGuard === false) merged.anatomyGuard = false;
    if (anatomyRetry === false) merged.anatomyRetry = false;
    if (poseReference === false) merged.poseReference = false;
    if (moodInImages === false) merged.moodInImages = false;
    if (outfitLock === false) merged.outfitLock = false;
    if (gradualUndress === false) merged.gradualUndress = false;
    if (soloImages) merged.soloImages = true;
    if (hideNameInImages) merged.hideNameInImages = true;
    if (hasLocks) merged.characterLocks = locks;
    return Object.assign(merged, lookMaps);
  }
  function isExcluded(thread, character) {
    if (!character || character.id == null) return false;
    var p = getPolicy(thread);
    if (character.id === -1) return p.excludeUser;
    if (p.excludedCharacterIds.indexOf(character.id) !== -1) return true;
    if (p.composition === "firstPerson" && p.povCharacterId === character.id) return true;
    return false;
  }
  function shouldSuppressPrompterTriggers(thread, prompterChar) {
    return !!(prompterChar && isExcluded(thread, prompterChar));
  }
  // Drop trigger lines whose trigger key names an excluded character (e.g. "Mira: Mira has ...").
  // `names` already includes the POV character when first-person composition is on (see
  // excludedNames), so the POV character's descriptive triggers are left out even when the
  // user hasn't manually excluded anyone.
  function filterTriggerLines(lines, thread, names) {
    var excludedNames = (names || []).map(function (n) { return String(n).toLowerCase(); });
    if (!excludedNames.length) return lines;
    return lines.filter(function (line) {
      var key = String(line).split(":")[0].trim().toLowerCase();
      if (!key || key.charAt(0) === "/") return true;
      return !excludedNames.some(function (n) { return n && (key === n || key.startsWith(n + " ")); });
    });
  }

  // Names of the characters the user asked to keep out of the image context (used to drop their
  // trigger lines from the assembled image prompt). Includes the POV character when
  // first-person composition is on, and the user's own name when the user is kept out
  // (which first-person POV with "you" as the viewpoint forces on) — otherwise a trigger
  // line like "Alex: Alex has ..." still fires whenever the prompt mentions them.
  async function excludedNames(thread) {
    var p = getPolicy(thread);
    var ids = p.excludedCharacterIds.slice(0);
    if (p.composition === "firstPerson" && Number.isInteger(p.povCharacterId) && p.povCharacterId !== -1 && ids.indexOf(p.povCharacterId) === -1) ids.push(p.povCharacterId);
    var names = [];
    if (ids.length) {
      var chars = await window.db.characters.where("id").anyOf(ids).toArray().catch(function () { return []; });
      names = chars.map(function (c) { return c.name; }).filter(Boolean);
    }
    if (p.excludeUser) {
      var seen = {};
      names.forEach(function (n) { seen[String(n).toLowerCase()] = true; });
      var addUserName = function (n) {
        var s = String(n == null ? "" : n).replace(/\s+/g, " ").trim();
        if (!s || seen[s.toLowerCase()]) return;
        seen[s.toLowerCase()] = true;
        names.push(s);
      };
      try { if (thread && thread.userCharacter && thread.userCharacter.name) addUserName(thread.userCharacter.name); } catch (e) {}
      try {
        if (thread && Number.isInteger(thread.characterId)) {
          var tc = await window.db.characters.get(thread.characterId).catch(function () { return null; });
          if (tc && tc.userCharacter && tc.userCharacter.name) addUserName(tc.userCharacter.name);
        }
      } catch (e) {}
      try {
        if (window.getUserCharacterObj) {
          var uc = await window.getUserCharacterObj().catch(function () { return null; });
          if (uc && uc.name) addUserName(uc.name);
        } else if (window.db && window.db.misc) {
          var un = await window.db.misc.get("userName").catch(function () { return null; });
          if (un && un.value) addUserName(un.value);
        }
      } catch (e) {}
    }
    return names;
  }

  // Words that describe a head/face. A sentence about the POV character containing one of
  // these contradicts embodied first-person (you can't see your own face) and drags the
  // image back to third-person — e.g. "Yume's manic blue eyes stare into the lens".
  var POV_FACE_WORDS = ["face", "faces", "eye", "eyes", "hair", "smile", "smiles", "smiling",
    "grin", "grins", "grinning", "gaze", "gazed", "gazing", "stare", "stares", "staring",
    "expression", "expressions", "forehead", "cheek", "cheeks", "lip", "lips", "teeth",
    "brow", "brows", "eyebrow", "eyebrows", "lash", "lashes", "bun", "buns", "ribbon",
    "ribbons", "head", "scalp", "complexion"];

  // Async context for scrubPovSentences: the POV names, the POV character's own pronouns
  // (she/her vs he/him, counted from their role text — majority wins, ties mean "unknown"
  // and skip pronoun scrubbing), and every OTHER roster person's names (plus the user's),
  // so sentences about visible people ("She looks into Joshua's eyes") survive.
  async function povScrubContext(thread, extraUserName) {
    var p = getPolicy(thread);
    var ctx = { names: povNameList(thread, extraUserName), pronouns: [], otherNames: [] };
    if (!p || p.composition !== "firstPerson") return ctx;
    try {
      var povId = p.povCharacterId;
      var roleText = "";
      var roster = [];
      try { roster = await rosterCharacters(thread).catch(function () { return []; }) || []; }
      catch (e) { roster = []; }
      if (povId === -1) {
        try { if (thread && thread.userCharacter && thread.userCharacter.roleInstruction) roleText += " " + thread.userCharacter.roleInstruction; } catch (e) {}
        try {
          if (window.getUserCharacterObj) {
            var uc = await window.getUserCharacterObj().catch(function () { return null; });
            if (uc && uc.roleInstruction) roleText += " " + uc.roleInstruction;
          }
        } catch (e) {}
        try {
          if (thread && Number.isInteger(thread.characterId)) {
            var tc0 = await window.db.characters.get(thread.characterId).catch(function () { return null; });
            if (tc0 && tc0.userCharacter && tc0.userCharacter.roleInstruction) roleText += " " + tc0.userCharacter.roleInstruction;
          }
        } catch (e) {}
        roster.forEach(function (c) {
          if (c && c.id !== -1 && c.name) addOtherName(ctx, c.name);
        });
      } else {
        var me = null;
        roster.forEach(function (c) { if (c && c.id === povId) me = c; });
        if (!me) {
          try { me = await window.db.characters.get(povId).catch(function () { return null; }); } catch (e) {}
        }
        if (me && me.roleInstruction) roleText += " " + me.roleInstruction;
        try {
          if (thread && thread.character && thread.character.roleInstruction && thread.characterId === povId) roleText += " " + thread.character.roleInstruction;
        } catch (e) {}
        roster.forEach(function (c) {
          if (c && c.id !== povId && c.name) addOtherName(ctx, c.name);
        });
        try { if (thread && thread.userCharacter && thread.userCharacter.name) addOtherName(ctx, thread.userCharacter.name); } catch (e) {}
        addOtherName(ctx, extraUserName);
      }
      var fem = (roleText.match(/\b(she|her|hers|herself)\b/gi) || []).length;
      var masc = (roleText.match(/\b(he|him|his|himself)\b/gi) || []).length;
      if (p.povPronouns === "she") ctx.pronouns = ["she", "her", "hers", "herself"];
      else if (p.povPronouns === "he") ctx.pronouns = ["he", "him", "his", "himself"];
      else if (fem > masc) ctx.pronouns = ["she", "her", "hers", "herself"];
      else if (masc > fem) ctx.pronouns = ["he", "him", "his", "himself"];
    } catch (e) { console.error("[imgtools] pov scrub ctx:", e); }
    return ctx;
  }
  function addOtherName(ctx, n) {
    var s = String(n == null ? "" : n).replace(/\s+/g, " ").trim().slice(0, 40);
    if (!s) return;
    var low = s.toLowerCase();
    var dup = ctx.otherNames.some(function (x) { return String(x).toLowerCase() === low; });
    if (!dup) ctx.otherNames.push(s);
  }
  // Drop sentences that depict the POV character's face/head (see POV_FACE_WORDS): a
  // sentence naming them plus a face-word always goes; a sentence with their own pronouns
  // plus a face-word goes unless it also names another visible person (then the face
  // belongs to them, e.g. "She looks into Joshua's eyes"). Everything else — torso,
  // hands, outfits, other people — passes through untouched.
  function scrubPovSentences(prompt, ctx) {
    var out = String(prompt == null ? "" : prompt);
    if (!ctx) return out;
    var names = (ctx.names || []).map(function (n) { return String(n == null ? "" : n).replace(/\s+/g, " ").trim(); }).filter(Boolean);
    if (!names.length) return out;
    var prons = (ctx.pronouns || []).map(function (n) { return String(n).toLowerCase(); }).filter(Boolean);
    var others = (ctx.otherNames || []).map(function (n) { return String(n == null ? "" : n).replace(/\s+/g, " ").trim(); }).filter(Boolean);
    var faceRe = new RegExp("\\b(?:" + POV_FACE_WORDS.join("|") + ")\\b", "i");
    var nameRe = new RegExp("\\b(?:" + names.map(escRegExp).join("|") + ")\\b", "i");
    var pronRe = prons.length ? new RegExp("\\b(?:" + prons.join("|") + ")\\b", "i") : null;
    var otherRe = others.length ? new RegExp("\\b(?:" + others.map(escRegExp).join("|") + ")\\b", "i") : null;
    var parts = out.split(/(?<=[.!?])\s+/);
    var kept = parts.filter(function (s) {
      if (!faceRe.test(s)) return true;
      if (nameRe.test(s)) return false;
      if (pronRe && pronRe.test(s)) {
        if (otherRe && otherRe.test(s)) return true;
        return false;
      }
      return true;
    });
    if (!kept.length) return out;
    return kept.join(" ").replace(/\s{2,}/g, " ").trim();
  }

  function povCameraPatterns(thread) {
    var p = getPolicy(thread);
    var out = [];
    if (!p || p.composition !== "firstPerson" || p.povCharacterId === -1 || !p.povCharacterName) return out;
    var full = String(p.povCharacterName).replace(/\s+/g, " ").trim().slice(0, 40);
    if (full) out.push(full);
    var first = full.split(/\s+/)[0] || "";
    if (first.length >= 3 && first.toLowerCase() !== full.toLowerCase()) out.push(first);
    out.sort(function (a, b) { return b.length - a.length; });
    return out;
  }
  function povCameraRe(thread) {
    var parts = povCameraPatterns(thread);
    if (!parts.length) return null;
    return new RegExp("\\b(?:" + parts.map(escRegExp).join("|") + ")\\b", "i");
  }
  var POV_VIEWER_IDENTITY_SRC = "\\b[Tt][Hh][Ee] [Vv][Ii][Ee][Ww][Ee][Rr] [Ii][Ss] ([A-Z][\\w\\-']*(?:\\s+[A-Z][\\w\\-']*)?)";
  function povViewerIdentityName(s) {
    var m = new RegExp(POV_VIEWER_IDENTITY_SRC).exec(String(s == null ? "" : s));
    if (!m) return null;
    return String(m[1]).replace(/[,.;:!?]+$/, "");
  }
  function povNegativeTerms(thread) {
    var p = getPolicy(thread);
    if (!p || p.composition !== "firstPerson") return "";
    var base = "fused bodies, merged people, extra limbs, viewer's face, viewer shown as a separate person, selfie, third-person view, camera-facing portrait of the viewer";
    // Body-hidden eye-view: suppress any foreground viewer body so the model does
    // not invent hands/torso for the camera. Body-visible female POV keeps the
    // extra guards against a second woman / attribute leakage.
    if (p.povShowBody === false) {
      return base + ", viewer's hands, viewer's torso, viewer's chest, foreground body, first-person body";
    }
    if (p.povCharacterId === -1 || p.povPronouns === "he") return base;
    return base + ", a separate woman facing the camera, woman's face, female face looking at viewer, extra woman, two women, breasts on the man";
  }
  function povStripViewerIdentity(prompt) {
    var out = String(prompt == null ? "" : prompt);
    out = out.replace(new RegExp(POV_VIEWER_IDENTITY_SRC, "g"), function (m) {
      return m.charAt(0) === "T" ? "The viewer" : "the viewer";
    });
    return out;
  }
  var POV_BODY_WORDS_SRC = "(?:torso|torso\\/chest|chest|breasts?|cleavage|body|hands?|arms?|thighs?|legs?|lap|figure)";
  var POV_FOREGROUND_CUES_SRC = "(?:foreground|lower edge|lower frame|bottom edge|bottom of the frame|frame bottom|close to the lens|close to lens|from the eyes of|first-person|POV|looks? down|looking down|from above|immediate foreground|through the viewer's eyes)";
  function povThirdPersonCameraTest(t) {
    var s = String(t == null ? "" : t);
    if (/\bfrom the eyes of (?:a|an|some|one)\b/i.test(s)) return true;
    if (/\bfrom (?:her|his|their) perspective\b/i.test(s)) return true;
    if (new RegExp("\\b(?:her|his)\\b[^.?!]{0,80}\\b" + POV_BODY_WORDS_SRC + "\\b", "i").test(s)) return true;
    return false;
  }
  function povNeutralizeCameraPronouns(prompt, thread) {
    var p = getPolicy(thread);
    var out = String(prompt == null ? "" : prompt);
    if (!p || p.composition !== "firstPerson") return out;
    out = out.replace(/\bfirst-person POV from the eyes of (?:a|an|some|one)(?: \w+)?/gi, "through the viewer's eyes");
    out = out.replace(/\bfrom the eyes of (?:a|an|some|one)(?: \w+)?/gi, "through the viewer's eyes");
    out = out.replace(/\bfrom (?:her|his|their) perspective\b/gi, "through the viewer's eyes");
    var bodySrc = POV_BODY_WORDS_SRC;
    var cueRe = new RegExp(POV_FOREGROUND_CUES_SRC, "i");
    var parts = out.split(/(?<=[.!?])\s+/);
    var fixed = parts.map(function (s) {
      var caps = s.match(/\b[A-Z][\w\-']*/g) || [];
      var otherNamed = false;
      for (var i = 1; i < caps.length; i++) {
        if (/^(viewer|Viewers?|I|POV)$/.test(caps[i])) continue;
        otherNamed = true;
        break;
      }
      var r = s;
      if (!otherNamed) {
        r = r.replace(new RegExp("\\b([Hh])er\\b(?=\\s+(?:[a-z]+\\s+){0,3}?" + bodySrc + "\\b)", "gi"), function (m, h) {
          return h === "H" ? "The viewer's" : "the viewer's";
        });
        r = r.replace(new RegExp("\\b([Hh])is\\b(?=\\s+(?:[a-z]+\\s+){0,3}?" + bodySrc + "\\b)", "gi"), function (m, h) {
          return h === "H" ? "The viewer's" : "the viewer's";
        });
        if (cueRe.test(r)) {
          r = r.replace(/^([Ss])he\b/, function (m, h) { return h === "S" ? "The viewer" : "the viewer"; });
          r = r.replace(/^([Hh])e\b/, function (m, h) { return h === "H" ? "The viewer" : "the viewer"; });
          r = r.replace(/\b[sS][hH][eE]\b/g, "the viewer");
          r = r.replace(/\b[hH][eE]\b/g, "the viewer");
          r = r.replace(/\b[hH](er|im)\b/g, "the viewer");
          r = r.replace(/(^|[.!?]\s+)the viewer(?=\s)/g, function (m, p1) { return p1 + "The viewer"; });
        }
      }
      return r;
    });
    return fixed.join(" ").replace(/\s{2,}/g, " ").trim();
  }
  function povTagNeedsRebuild(tag, thread) {
    var p = getPolicy(thread);
    if (!p || p.composition !== "firstPerson") return false;
    var t = String(tag == null ? "" : tag);
    if (!t.trim()) return false;
    if (p.povCharacterId !== -1 && p.povCharacterName) {
      var camRe = povCameraRe(thread);
      if (camRe && camRe.test(t)) return true;
      if (povViewerIdentityName(t)) return true;
    }
    if (povThirdPersonCameraTest(t)) return true;
    return false;
  }
  async function povRebuildCaption(tag, thread, extraUserName, rosterOpt) {
    var p = getPolicy(thread);
    var t = String(tag == null ? "" : tag);
    if (!p || p.composition !== "firstPerson") return t;
    try {
      var __names = povNameList(thread, extraUserName);
      if (__names.length) t = depersonalizePovMentions(t, __names);
    } catch (e) {}
    try { t = povNeutralizeCameraPronouns(t, thread); } catch (e) {}
    var camRe = povCameraRe(thread);
    var parts = t.split(/(?<=[.!?])\s+/);
    var kept = parts.filter(function (s) {
      if (camRe && camRe.test(s)) return false;
      if (povViewerIdentityName(s)) return false;
      return true;
    });
    var scene = kept.join(" ").replace(/\s{2,}/g, " ").trim();
    var roster = rosterOpt;
    if (!roster) {
      try { roster = await rosterCharacters(thread).catch(function () { return []; }) || []; }
      catch (e) { roster = []; }
    }
    var camId = p.povCharacterId;
    var blocks = [];
    var seen = {};
    var addBlock = function (name, roleText) {
      var n = String(name == null ? "" : name).replace(/\s+/g, " ").trim().slice(0, 40);
      if (!n || seen[n.toLowerCase()]) return;
      seen[n.toLowerCase()] = true;
      var appearance = "";
      try {
        if (window.autoImageRoleDescriptionSection) appearance = window.autoImageRoleDescriptionSection(roleText || "", 700, n, "the user") || "";
      } catch (e) {}
      if (!appearance) appearance = "(appearance not specified in character settings)";
      blocks.push("- " + n + ": " + appearance);
    };
    (roster || []).forEach(function (c) {
      if (!c || c.id === camId) return;
      if (c.id !== -1 && p.excludedCharacterIds.indexOf(c.id) !== -1) return;
      if (c.id === -1 && p.excludeUser) return;
      addBlock(c.name, c.roleInstruction);
    });
    try {
      if (!p.excludeUser && thread && thread.userCharacter && thread.userCharacter.name && thread.userCharacter.roleInstruction) {
        var un = String(thread.userCharacter.name).replace(/\s+/g, " ").trim();
        var inRoster = (roster || []).some(function (c) { return c && String(c.name || "").toLowerCase() === un.toLowerCase(); });
        if (!inRoster) addBlock(thread.userCharacter.name, thread.userCharacter.roleInstruction);
      }
    } catch (e) {}
    var out = scene;
    if (blocks.length) {
      out += (out ? "\n\n" : "") + "Visible people (depict each EXACTLY as described — precise hair and eye color, facial features, body, and outfit):\n" + blocks.join("\n");
    }
    return out.trim();
  }
  function povFinalSanitize(prompt, thread, extraUserName) {
    var out = String(prompt == null ? "" : prompt);
    try {
      var names = povNameList(thread, extraUserName);
      if (names.length) out = depersonalizePovMentions(out, names);
    } catch (e) {}
    try { out = povNeutralizeCameraPronouns(out, thread); } catch (e) {}
    try { out = povStripViewerIdentity(out); } catch (e) {}
    return out;
  }

  /* ------------------------------------------------------------------ base appearance lock */

  // Toggleable per-chat feature (checkbox in the image style & subjects panel, next to the
  // POV/composition settings): when on, every generated image in the chat gets each pictured
  // person's fixed body/appearance appended — face, hair, eyes, skin, build, distinguishing
  // marks — with clothing words stripped, so outfits can still change with the story.
  // Returns the prompt unchanged when the toggle is off, so prompts stay byte-identical
  // for chats that don't use it (prefix-cache safe).
  function baseAppearanceEnabled(thread) {
    try {
      var p = thread && thread.customData && thread.customData.imagePromptPolicyV1;
      return !!(p && p.baseAppearanceLock === true);
    } catch (e) { return false; }
  }
  // "wearing a red dress" / "dressed in black" — the whole clause goes, up to the sentence end.
  var BASE_OUTFIT_CLAUSE_RE = /\bwearing\b[^.;!?]+|\bdressed in\b[^.;!?]+|\bclad in\b[^.;!?]+|\bclothed in\b[^.;!?]+/gi;
  // Any sentence still naming a garment is dropped outright.
  var BASE_OUTFIT_WORD_RE = /\b(wears?|wore|dressed|clad|clothed|outfit|outfits|clothes|clothing|shirt|t-shirt|tee|blouse|dress|gown|skirt|pants|trousers|jeans|shorts|jacket|hoodie|coat|sweater|cardigan|uniform|armou?r|robe|cloak|suit|bikini|swimsuit|lingerie|underwear|bra|panties|shoes|boots|sneakers|heels|hat|cap|helmet|gloves|scarf|tie|belt|stockings|socks|leggings|leotard|costume|kimono|tunic|vest|blazer|attire|garb|apparel)\b/i;
  var BASE_IDENTITY_CLAUSE_RE = /\b(hair|eyes?|brows?|eyelashes|iris|skin|face|facial|cheeks?|lips?|mouth|smile|blush\w*|freckl\w*|beard|moustache|mustache|build|figure|silhouette|waist|posture|height|tall|years? old|handsome|beautiful|pretty|lean|athletic|slim|petite|curvy|slender|graceful|features?)\b/i;
  function stripOutfitFromAppearance(appearance) {
    var s = String(appearance == null ? "" : appearance).replace(/\s+/g, " ").trim();
    if (!s) return "";
    s = s.replace(BASE_OUTFIT_CLAUSE_RE, " ");
    var parts = s.split(/(?<=[.!?])\s+/);
    var kept = [];
    parts.forEach(function (sent) {
      var t = String(sent || "").trim();
      if (!t) return;
      if (!BASE_OUTFIT_WORD_RE.test(t)) { kept.push(t); return; }
      // Mixed identity+outfit sentence: salvage identity clauses, drop garment clauses.
      var salvaged = t.split(/[,;]/).map(function (c) { return String(c || "").trim(); }).filter(function (cl) {
        return cl && BASE_IDENTITY_CLAUSE_RE.test(cl) && !BASE_OUTFIT_WORD_RE.test(cl);
      });
      if (salvaged.length) kept.push(salvaged.join(", ") + ".");
    });
    if (!kept.length) return "";
    return kept.join(" ").replace(/\s{2,}/g, " ").replace(/\s+([,.])/g, "$1").replace(/,\s*\./g, ".").replace(/,\s*,/g, ",").trim();
  }
  function baseAppearanceFor(character, userName) {
    var name = character && character.name ? String(character.name) : "the character";
    var desc = "";
    try {
      if (window.autoImageRoleDescriptionSection) desc = window.autoImageRoleDescriptionSection(character.roleInstruction || "", 700, name, userName || "the user") || "";
    } catch (e) {}
    if (!desc) {
      // No structured appearance section: extract identity sentences from the
      // role text instead of dumping the first 700 chars (personality/rules
      // pollution at prompt end; the identity sentence is often lost whole
      // to outfit words).
      try {
        var roleText = String((character && character.roleInstruction) || "").replace(/\s+/g, " ").trim();
        if (roleText) {
          var sents = roleText.slice(0, 2000).match(/[^.!?]+(?:[.!?]+|$)/g) || [];
          var ident = [];
          sents.forEach(function (sent) {
            var t = String(sent || "").trim();
            if (!t || t.length < 12) return;
            if (BASE_IDENTITY_CLAUSE_RE.test(t)) ident.push(t);
          });
          desc = ident.join(" ").slice(0, 500);
          if (!desc) desc = roleText.slice(0, 350);
        }
      } catch (e) { desc = ""; }
    }
    if (desc) {
      // Cut the persona handoff tail some extractors include, drop section
      // header artifacts, and resolve template tokens to real names.
      desc = desc.split(/\bYou are \{\{/i)[0];
      desc = desc.replace(/^#+\s*Appearance:\s*/i, "").replace(/\s+#+\s*Appearance:\s*/gi, " ");
      desc = desc.replace(/\{\{\s*char\s*\}\}/gi, name).replace(/\{\{\s*user\s*\}\}/gi, userName || "the user");
    }
    return stripOutfitFromAppearance(desc);
  }
  // Append each mentioned person's outfit-stripped appearance to an assembled image prompt.
  // People the policy keeps out of the image context (keep-out subjects, the POV camera
  // character, the user when kept out) are never injected. opts reuses the in-memory
  // characters the call site already has: { threadCharacter, userCharacter, character, roster }.
  var BASE_FACE_WORD_RE = /\b(face|facial|eyes?|eyebrows?|brows?|eyelash\w*|iris|pupils?|nose|nostrils?|mouth|lips?|cheeks?|chin|jawline|jaw|makeup|mascara|lipstick|eyeshadow|forehead|ears?|gaze|expression|smile|smiling|blush\w*|freckl\w*|dimples?|teeth)\b/i;
  var BASE_HAIR_WORD_RE = /\b(hair|hairline|bangs?|fringe|ponytail|braids?|pigtails?|bun|mohawk|dreadlocks?|pixie|mullet|afro|updo|buzz\s?cut)\b/i;
  // Identity-only affix clean (all styles, all chats): affixes sit at prompt
  // end (recency) and are built from whatever a character carries — typed
  // locks, saved bases, role-derived appearance, seeded text — including
  // characters added to a chat later. Garment-only sentences duplicate the
  // outfit clause/caption, and poison phrases inside them flip or distort
  // renders; reality-anchor wording ("natural-sized eyes with realistic
  // reflections", "a real 22-year-old woman") votes against stylized
  // presets. Keep appearance sentences, drop garment-only ones, scrub
  // poison/anti-dose phrases. Eye colours/blush stay (identity + dose).
  var AFFIX_GARMENT_RE = /\b(t-shirt|tee|skirt|dress|sundress|cardigan|sweater|hoodie|blouse|tank top|jeans|shorts|leggings|trousers|pants|shoes|sneakers|slippers|socks|stockings|bra|underwear|panties|lingerie|robe|kimono|uniform|apron|headband|hat|cap|jacket|coat|blazer|suit|boots|heels|sandals|trim|hem)\b/gi;
  var AFFIX_APPEAR_RE = /\b(hair|eyes?|brows?|eyelashes|iris|skin|face|facial|cheeks?|lips?|mouth|smile|blush\w*|freckl\w*|build|figure|waist|hips?|chest|bust|curves?|woman|female|young|years? old|slim|petite|curvy|slender|expression|gaze)\b/i;
  function affixPoisonScrub(text) {
    return String(text || "")
      .replace(/\{\{\s*char\s*\}\}/gi, "they")
      .replace(/\{\{\s*user\s*\}\}/gi, "the user")
      .replace(/\btight-fitting\b/gi, "plain")
      .replace(/\bstretched across the chest\b/gi, "")
      .replace(/\bnatural-sized\b/gi, "")
      .replace(/\brealistic reflections\b/gi, "")
      .replace(/\breal-person proportions\b/gi, "proportions")
      .replace(/\ba real (\d)/gi, "$1")
      .replace(/\btrue-to-life\b/gi, "").replace(/\bwith\s+and\b/gi, "and")
      .replace(/\s+with\s*\./g, ".")
      .replace(/\s+/g, " ").replace(/\s+\./g, ".").replace(/,\s*,/g, ",").trim();
  }
  function cleanAffixIdentityText(text) {
    var s = String(text == null ? "" : text);
    if (!s.trim()) return s;
    var sents = s.match(/[^.!?]+(?:[.!?]+|$)/g) || [s];
    var kept = [];
    sents.forEach(function (segRaw) {
      var seg = String(segRaw || "").trim();
      if (!seg) return;
      if (/\b(tight-fitting|stretched across the chest)\b/i.test(seg)) return;
      AFFIX_GARMENT_RE.lastIndex = 0;
      var garments = (seg.match(AFFIX_GARMENT_RE) || []).length;
      var hasAppear = AFFIX_APPEAR_RE.test(seg);
      if (garments >= 2 && !hasAppear) return;
      if (garments >= 1 && /\b(worn|wearing|paired with|lace trim)\b/i.test(seg) && !hasAppear) return;
      kept.push(seg);
    });
    var out = affixPoisonScrub(kept.join(" "));
    // Never empty a character's identity: fall back to scrub-only original.
    return out || affixPoisonScrub(s);
  }
  // Realistic-doll look moderation (general per-character dial): when a
  // character's preset is in the human/doll family, moderate the eye wording
  // in their appearance text at assembly time so every character lands on
  // the same doll-crisp band without hand-tuning per character (tested
  // recipe: "detailed <colour> eyes with bright highlights").
  // CONSISTENCY RULE (user correction): never delete an established trait --
  // eye colour and every other identity anchor stay specified exactly as
  // written; only INTENSITY words are softened (big/large/glossy/glowing/
  // sparkling -> detailed ... with bright highlights). Removing eye colour
  // would leave it unestablished, so every image invents a new colour
  // (a fixed seed only stabilises composition, not identity across prompts).
  // Full-anime presets untouched. Outfit text never touched.
  function dollFamilyPreset(c) {
    var v = String((c && c.imagePromptPrefix) || "");
    return /^\s*@(dollTuned|doll|casualPhoto2026Male|casualPhoto2026)\b/.test(v);
  }
  function dollModerateLookText(text, c) {
    if (!text || !dollFamilyPreset(c)) return text;
    var s = String(text)
      .replace(/\b(glowing|glows|glowed|glow)\b/gi, "")
      .replace(/\banime\b/gi, "")
      .replace(/\bmanga\b/gi, "")
      .replace(/\bcute\b/gi, "")
      .replace(/\b(sweet|intense)[\s,]+blushing\b/gi, "softly blushing")
      .replace(/\b(?:(?:slightly|very|so)\s+)?intense\s+(smile|expression|gaze)\b/gi, "$1");
    // Intensity sizes -> the tested moderate wording (colour preserved).
    s = s.replace(/\b(big|large|huge|enormous|sparkling|glossy|wide)[\s,;]+((?:[A-Za-z-]+[\s,;]+){0,3}?eyes)\b/gi, "detailed $2 with bright highlights");
    // Plain specified eye colour -> same moderate wording, colour KEPT
    // (skipped when already moderated above, so no double "detailed").
    s = s.replace(/\b(violet|emerald(?:-green)?|crimson|scarlet|ruby|red|brown|blue|green|golden|amber|grey|gray|silver|pink|purple|black|dark|light|deep|ocean|jade|hazel|storm|wine|rose)(?:\s+([a-z]+))?\s+eyes(?:\s+with bright highlights)?\b/gi, function (m, p1, p2, off, str) {
      var before = String(str).slice(Math.max(0, off - 40), off);
      if (/\bdetailed\s+(?:[a-z-]+[\s,]+){0,3}$/i.test(before)) return m;
      return "detailed " + p1 + (p2 ? " " + p2 : "") + " eyes with bright highlights";
    });
    return s.replace(/\s+/g, " ").replace(/\s+\./g, ".").replace(/,\s*,/g, ",").trim();
  }
  function isExtremeCloseUpShot(text) {
    var s = String(text || "").toLowerCase();
    if (/\b(extreme close[- ]?up|close[- ]?up|closeup|macro shot)\b/.test(s)) return true;
    if (/\b(close|tight|cropped|zoomed[- ]in|focusing on|focused on)\b[^.]{0,45}\b(breasts?|nipples?|chest|thighs?|hips?|waist|butt|ass|bottom|stomach|belly|skin)\b/.test(s)) return true;
    if (/\b(breasts?|thighs?|hips?|butt|ass|waist|stomach|skin)\b[^.]{0,35}\b(fill(s|ing)? the frame|fills? the whole image|in (extreme )?focus|foreground only)\b/.test(s)) return true;
    return false;
  }
  // Lower-waist close-up: an extreme close-up whose focus is at/below the
  // waist (ass, thighs, hips, waist, stomach, legs...). Breast/chest-focused
  // shots are deliberately excluded — they keep the existing hair handling.
  // Hair-length phrases ("waist-length hair", "hair down to her waist") are
  // stripped first so a face close-up mentioning long hair is not misread.
  function isLowerWaistCloseUpShot(text) {
    var s = String(text || "").toLowerCase();
    if (!isExtremeCloseUpShot(s)) return false;
    var t = s
      .replace(/\b(waist|hip|thigh|knee)[- ]length\b[^.]{0,30}?\bhair\b/g, " ")
      .replace(/\bhair\b[^.]{0,60}\b(down to|reaches?|reaching|past|below|to)\b[^.]{0,25}\b(waist|hips?|thighs?|knees?|lower back|bottom)\b/g, " ");
    if (/\b(breasts?|chest|nipples?|cleavage)\b/.test(t)) return false;
    if (/\b(from|below|under)\s+(the\s+)?waist\s+down\b/.test(t) || /\bwaist[- ]down\b/.test(t) || /\blower\s+body\b/.test(t)) return true;
    if (/\b(ass|butt(?:ocks?)?|bottom|thighs?|hips?|waist(?![-\w])|lower\s+back|stomach|belly|abdomen|groin|crotch|legs?|knees?|calves|shins?)\b/.test(t)) return true;
    return false;
  }
  function hairLikelyVisible(appearance, caption) {
    var s = String(appearance || "") + " " + String(caption || "");
    // Only hair long enough to actually reach into a tight body-part crop
    // counts: explicitly waist/hip/thigh/knee-length hair, or hair described
    // as reaching down to the waist/hips/back. Ordinary shoulder-length hair
    // never reaches e.g. thighs in frame, so it must not appear in close-ups.
    if (/\b(very long|extremely long|waist[- ]length|hip[- ]length|thigh[- ]length|knee[- ]length|floor[- ]length)\b[^.]{0,50}\bhair\b/i.test(s)) return true;
    if (/\bhair\b[^.]{0,60}\b(down to|reaches?|reaching|past|below|to)\b[^.]{0,25}\b(waist|hips?|thighs?|knees?|lower back|bottom)\b/i.test(s)) return true;
    if (/\b(down to|reaches?|reaching|past|below)\b[^.]{0,25}\b(waist|hips?|thighs?|knees?)\b[^.]{0,40}\bhair\b/i.test(s)) return true;
    // A caption that itself places hair over the pictured part counts too.
    if (/\bhair\b[^.]{0,50}\b(spilling|falling|drap\w*|cascad\w*|over)\b[^.]{0,30}\b(chest|back|shoulders?|breasts?)\b/i.test(String(caption || ""))) return true;
    return false;
  }
  function filterAppearanceForCloseUp(appearance, keepHair) {
    var s = String(appearance == null ? "" : appearance).replace(/\s+/g, " ").trim();
    if (!s) return "";
    // Sentence-aware: a face/hair sentence is dropped whole so orphan fragments
    // ("Soft, medium length", "intense gaze") never survive. Mixed sentences
    // that also describe skin/build/marks are salvaged clause-wise.
    var segments = s.match(/[^.!?]+(?:[.!?]+|$)/g) || [s];
    var keptSegs = [];
    segments.forEach(function (segRaw) {
      var seg = String(segRaw || "").trim();
      if (!seg) return;
      var badFace = BASE_FACE_WORD_RE.test(seg);
      var badHair = !keepHair && BASE_HAIR_WORD_RE.test(seg);
      if (!badFace && !badHair) { keptSegs.push(seg); return; }
      if (seg.indexOf(",") > -1 && /\b(skin|silhouette|build|figure|body|bust|hips?|thighs?|mole|scar|mark)\b/i.test(seg)) {
        var safe = seg.split(",").map(function (c) { return c.trim(); }).filter(function (clause) {
          if (!clause) return false;
          if (BASE_FACE_WORD_RE.test(clause)) return false;
          if (!keepHair && BASE_HAIR_WORD_RE.test(clause)) return false;
          return true;
        });
        if (safe.length) {
          var joined = safe.join(", ");
          if (/[.!?]\s*$/.test(seg) && !/[.!?]$/.test(joined)) joined += ".";
          keptSegs.push(joined);
        }
      }
    });
    return keptSegs.join(" ").replace(/\s{2,}/g, " ").trim();
  }
  // Clause scrub for comma-list prompt layers (character style prefix/suffix,
  // style preset start/end, generation options) on extreme close-ups: drops
  // face/eye/expression directives and anti-crop composition phrases so those
  // layers stop fighting the close-up crop. Hair clauses go unless hair would
  // actually be visible in the shot.
  function scrubCloseUpFaceDirectives(text, keepHair) {
    var s = String(text == null ? "" : text);
    if (!s.trim()) return s;
    var badComp = /\b(varied angle|distance and crop|full visual description|portrait|bust shot|upper body|head and shoulders|full body|whole body|from the waist up)\b/i;
    var kept = s.split(",").map(function (c) { return c.trim(); }).filter(function (clause) {
      if (!clause) return false;
      if (BASE_FACE_WORD_RE.test(clause)) return false;
      if (!keepHair && BASE_HAIR_WORD_RE.test(clause)) return false;
      if (badComp.test(clause)) return false;
      return true;
    });
    return kept.join(", ");
  }
  var BASE_CLOSEUP_RULE = "Close-up rule: this picture is an extreme close-up focused entirely on the body part it is meant to show, cropped tight so that body part dominates most of the frame and is in sharp focus. The person's face is NOT showing in this picture at all: the head is completely out of frame above the crop \u2014 no face, eyes, chin or mouth anywhere in the image, and do not add, hint at or imply a face. This is not a portrait. Apply the person's description above to the visible body part exactly as described \u2014 skin, build and distinguishing marks, and hair only where it would actually fall into the frame (for example long hair over the shoulders, back or chest). The surrounding background and setting remain visible around her, softly out of focus.";
  // Same rule without the hair sentence (and without the word at all, so the
  // positive prompt carries no hair priming) for close-ups where no pictured
  // person's hair would actually be visible in the shot.
  var BASE_CLOSEUP_NOHAIR_RULE = "Close-up rule: this picture is an extreme close-up focused entirely on the body part it is meant to show, cropped tight so that body part dominates most of the frame and is in sharp focus. The person's face is NOT showing in this picture at all: the head is completely out of frame above the crop \u2014 no face, eyes, chin or mouth anywhere in the image, and do not add, hint at or imply a face. This is not a portrait. Apply the person's description above to the visible body part exactly as described \u2014 skin, build and distinguishing marks. The surrounding background and setting remain visible around her, softly out of focus.";
  // Lower-waist variant: the frame starts at/below the waist, so hair is
  // barred from the picture entirely (not even strands falling into frame).
  var BASE_CLOSEUP_LOWERWAIST_RULE = "Close-up rule: this picture is an extreme close-up focused entirely on the lower body part it is meant to show, cropped tight so that body part dominates most of the frame and is in sharp focus. The frame begins at or below the waist: the head is completely out of frame above the crop \u2014 no face, eyes, chin or mouth anywhere in the image, and no hair anywhere in the picture at all, not even strands of hair falling into the frame, and do not add, hint at or imply a face or hair. This is not a portrait. Apply the person's description above to the visible body part exactly as described \u2014 skin, build and distinguishing marks only. No hair is visible anywhere in this picture at all. The surrounding background and setting remain visible around her, softly out of focus.";
  function appendBaseAppearance(prompt, thread, opts) {
    var raw = getStoredPolicyRaw(thread), automatic = baseAppearanceEnabled(thread);
    if (!automatic && !Object.keys(raw?.characterBaseLooks || {}).length) return prompt;
    opts = opts || {};
    var p;
    try { p = getPolicy(thread); } catch (e) { return prompt; }
    var excluded = {};
    (p.excludedCharacterIds || []).forEach(function (id) { excluded[id] = true; });
    if (p.composition === "firstPerson" && Number.isInteger(p.povCharacterId) && p.povCharacterId !== -1) excluded[p.povCharacterId] = true;
    if (p.excludeUser) excluded[-1] = true;
    var candidates = [];
    var seen = {};
    var add = function (c) {
      if (!c || typeof c.name !== "string" || !c.name.trim()) return;
      var key = (c.id !== undefined && c.id !== null) ? ("id:" + c.id) : ("name:" + c.name.toLowerCase());
      if (seen[key]) return;
      seen[key] = true;
      candidates.push(c);
    };
    add(opts.threadCharacter);
    add(opts.userCharacter);
    add(opts.character);
    var roster = opts.roster;
    if (roster) {
      var list = Array.isArray(roster) ? roster : Object.keys(roster).map(function (k) { return roster[k]; });
      list.forEach(add);
    }
    if (!candidates.length) return prompt;
    var userName = "";
    try {
      if (opts.userCharacter && opts.userCharacter.name) userName = String(opts.userCharacter.name);
      else if (thread && thread.userCharacter && thread.userCharacter.name) userName = String(thread.userCharacter.name);
    } catch (e) {}
    if (p.soloImages && opts.authorId != null) candidates.forEach(function (c) { if (c.id !== undefined && c.id !== null && c.id !== opts.authorId) excluded[c.id] = true; });
    var ordered = candidates.slice().sort(function (a, b) { return b.name.length - a.name.length; });
    var mentioned = [];
    var closeUpOn = !(raw && raw.baseAppearanceCloseUp === false);
    var closeUpShot = closeUpOn && !opts.closeUpSuppressed && isExtremeCloseUpShot(String(opts.caption || "") + " " + String(prompt || ""));
    ordered.forEach(function (c) {
      if (c.id !== undefined && c.id !== null && excluded[c.id]) return;
      if (!nameCollisionAllows(c, candidates, opts.authorId)) return;
      var name = String(c.name).trim();
      var e = escRegExp(name);
      if (!e) return;
      var re;
      try { re = new RegExp("(?<![\\p{L}\\p{N}])" + e + "(?![\\p{L}\\p{N}])", "iu"); }
      catch (err) { re = new RegExp(e, "i"); }
      var caption = opts.caption || "";
      var authorPortrait = c.id === opts.authorId && /\b(selfie|self[- ]portrait|portrait|my face|myself)\b/i.test(caption) && !/\b(?:no|without) (?:any )?(?:people|person|humans?|characters?)\b/i.test(caption);
      // On an extreme close-up the assembled prompt's caption has the
      // character's name removed (see waAssembleImageRequest), so the author
      // is matched by authorId instead of by name in the prompt text.
      var authorNamed = closeUpShot && c.id === opts.authorId && !/\b(?:no|without) (?:any )?(?:people|person|humans?|characters?)\b/i.test(caption);
      var authorHidden = p.hideNameInImages && c.id === opts.authorId && !/\b(?:no|without) (?:any )?(?:people|person|humans?|characters?)\b/i.test(caption);
      if (re.test(prompt) || authorPortrait || authorNamed || authorHidden) mentioned.push(c);
    });
    if (mentioned.some(function(c) { return c.id !== opts.authorId; })) {
      mentioned = mentioned.filter(function(c) {
        if (c.id !== opts.authorId || closeUpShot || p.hideNameInImages) return true;
        var authorName = escRegExp(String(c.name || "").trim());
        if (!authorName) return false;
        try { return new RegExp("(?<![\\p{L}\\p{N}])" + authorName + "(?![\\p{L}\\p{N}])", "iu").test(prompt); }
        catch (e) { return new RegExp("(^|[^A-Za-z0-9])" + authorName + "($|[^A-Za-z0-9])", "i").test(prompt); }
      });
    }
    if (!mentioned.length) return prompt;
    var additions = [], activeLocks = getCharacterLocksPolicy(thread);
    var anyHairVisible = false;
    var closeUpOn = !(raw && raw.baseAppearanceCloseUp === false);
    var closeUpShot = closeUpOn && !opts.closeUpSuppressed && isExtremeCloseUpShot(String(opts.caption || "") + " " + String(prompt || ""));
    var lowerWaistShot = closeUpShot && isLowerWaistCloseUpShot(opts.caption || "");
    mentioned.forEach(function (c) {
      var name = String(c.name).trim();
      if (activeLocks[c.id] || raw?.characterLookEnabled?.[c.id] === false) return;
      var appearance = raw?.characterBaseLooks?.[c.id] || (automatic ? baseAppearanceFor(c, userName) : "");
      if (!appearance) return;
      // Lower-waist crops: strip face/hair clauses so no hair priming text
      // enters the prompt at all (breast close-ups keep the full text).
      if (lowerWaistShot) { appearance = filterAppearanceForCloseUp(appearance, false); if (!appearance) return; }
      appearance = cleanAffixIdentityText(appearance);
      appearance = dollModerateLookText(appearance, c);
      if (!appearance) return;
      if (hairLikelyVisible(appearance, opts.caption || "")) anyHairVisible = true;
      additions.push("- " + (closeUpShot ? "this person" : (p.hideNameInImages && c.id === opts.authorId ? "the pictured woman" : name)) + ": " + appearance);
    });
    if (!additions.length && !(closeUpOn && closeUpShot)) return prompt;
    var rule = "";
    if (additions.length) rule += (closeUpShot ? "Characters in this image (extreme close-up focused on the described body part \u2014 depict that body part's skin, build and distinguishing marks exactly as described; the person's face is not showing in this picture at all and must not be added):\n" : "Characters in this image (depict each person EXACTLY as described \u2014 same face, hair, eye color, skin, build and distinguishing marks; outfits may differ from any description when the story calls for it):\n") + additions.join("\n");
    if (closeUpOn && closeUpShot) rule += (rule ? "\n" : "") + (lowerWaistShot ? BASE_CLOSEUP_LOWERWAIST_RULE : ((!anyHairVisible && !hairLikelyVisible("", opts.caption || "")) ? BASE_CLOSEUP_NOHAIR_RULE : BASE_CLOSEUP_RULE));
    return String(prompt) + "\n\n" + rule;
  }

  // Per-character look locks (see the panel section below): user-typed fixed
  // descriptions keyed by character id, appended verbatim (never outfit-stripped)
  // so locked people render the same every time. A lock applies when the prompt
  // names them, when the image belongs to their own message (opts.authorId — an
  // image attached to someone's message depicts their scene even when the caption
  // calls them "the girl" or names no one), and — when theirs is the only lock
  // in the chat — to every image. A saved base and selected look are combined;
  // the automatic base fallback does not repeat a person who has an explicit look. Returns the prompt
  // unchanged when no locks are stored, so prompts stay byte-identical for chats
  // that don't use them. opts reuses the same in-memory characters as
  // appendBaseAppearance, plus authorId (the message author's character id).
  function appendCharacterLocks(prompt, thread, opts) {
    var locks = getCharacterLocksPolicy(thread);
    // Settings must actually reach generation: a person's ACTIVE saved look
    // is their current outfit even when the lock textbox is empty (e.g.
    // AI-seeded looks, where sets+active exist but no lock text was typed).
    // With no valid active index the first saved set is the default outfit.
    // An explicit lock text always wins over the active set.
    try {
      var __sets = getCharacterLookSetsPolicy(thread), __act = getCharacterActiveLookPolicy(thread), __en = getCharacterLookEnabledPolicy(thread);
      Object.keys(__sets).forEach(function (k) {
        if (__en[k] === false || locks[k]) return;
        var ai = __act[k];
        var set = (Number.isInteger(ai) && __sets[k][ai]) ? __sets[k][ai] : __sets[k][0];
        if (set && set.t) locks[k] = set.t;
      });
    } catch (e) {}
    if (!Object.keys(locks).length) return prompt;
    opts = opts || {};
    var p;
    try { p = getPolicy(thread); } catch (e) { return prompt; }
    var excluded = {};
    (p.excludedCharacterIds || []).forEach(function (id) { excluded[id] = true; });
    if (p.composition === "firstPerson" && Number.isInteger(p.povCharacterId) && p.povCharacterId !== -1) excluded[p.povCharacterId] = true;
    if (p.excludeUser) excluded[-1] = true;
    var candidates = [];
    var seen = {};
    var add = function (c) {
      if (!c || typeof c.name !== "string" || !c.name.trim()) return;
      var nm = String(c.name).trim();
      var key = ((c.id !== undefined && c.id !== null) ? ("id:" + c.id) : "noid") + "|n:" + nm.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      candidates.push(c);
    };
    add(opts.threadCharacter);
    add(opts.userCharacter);
    add(opts.character);
    var roster = opts.roster;
    if (roster) {
      var list = Array.isArray(roster) ? roster : Object.keys(roster).map(function (k) { return roster[k]; });
      list.forEach(add);
    }
    // The user (id -1) can hold a lock too. Their name lives in several places
    // (composer user object, thread.userCharacter, the host character's embedded
    // userCharacter) and they don't always agree, so every sync-known variant is
    // tried as its own candidate — the lock fires whichever one the prompt names.
    var pushUserVariant = function (n) {
      var s = String(n == null ? "" : n).replace(/\s+/g, " ").trim().slice(0, 40);
      if (!s) return;
      add({ id: -1, name: s, roleInstruction: "" });
    };
    try { if (opts.userCharacter && opts.userCharacter.name) pushUserVariant(opts.userCharacter.name); } catch (e) {}
    try { if (thread && thread.userCharacter && thread.userCharacter.name) pushUserVariant(thread.userCharacter.name); } catch (e) {}
    try { if (opts.threadCharacter && opts.threadCharacter.userCharacter && opts.threadCharacter.userCharacter.name) pushUserVariant(opts.threadCharacter.userCharacter.name); } catch (e) {}
    if (!candidates.length) return prompt;
    if (p.soloImages && opts.authorId != null) candidates.forEach(function (c) { if (c.id !== undefined && c.id !== null && c.id !== opts.authorId) excluded[c.id] = true; });
    var ordered = candidates.slice().sort(function (a, b) { return b.name.length - a.name.length; });
    var additions = [];
    var raw = getStoredPolicyRaw(thread);
    var closeUpOn = !(raw && raw.baseAppearanceCloseUp === false);
    var closeUpShot = closeUpOn && !opts.closeUpSuppressed && isExtremeCloseUpShot(String(opts.caption || "") + " " + String(prompt || ""));
    var lowerWaistShot = closeUpShot && isLowerWaistCloseUpShot(opts.caption || "");
    function describe(id) {
      var base = raw?.characterBaseLooks?.[id], lock = locks[id];
      var text = base ? window.waImageConfig.combinePrompt([base,lock]) : lock;
      if (lowerWaistShot && text) text = filterAppearanceForCloseUp(text, false);
      if (text) text = cleanAffixIdentityText(text);
      if (text) { var dc = ordered.find(function (x) { return String(x.id) === String(id); }); text = dollModerateLookText(text, dc); }
      return text;
    }
    var injectedIds = {};
    ordered.forEach(function (c) {
      if (c.id !== undefined && c.id !== null && excluded[c.id]) return;
      if (!nameCollisionAllows(c, candidates, opts.authorId)) return;
      var lock = locks[String(c.id)];
      if (!lock) return;
      // One line per pictured person: extra name variants of the same id (the
      // user's aliases above) must not repeat the lock.
      if (c.id !== undefined && c.id !== null && injectedIds[c.id]) return;
      var name = String(c.name).trim();
      var e = escRegExp(name);
      if (!e) return;
      var re;
      try { re = new RegExp("(?<![\\p{L}\\p{N}])" + e + "(?![\\p{L}\\p{N}])", "iu"); }
      catch (err) { re = new RegExp(e, "i"); }
      if (!re.test(prompt) && !(closeUpShot && opts.authorId !== undefined && c.id === opts.authorId)) return;
      var descText = describe(c.id);
      if (descText) additions.push("- " + (closeUpShot ? "this person" : (p.hideNameInImages && c.id === authorId ? "the pictured woman" : name)) + ": " + descText);
      if (c.id !== undefined && c.id !== null) injectedIds[c.id] = true;
    });
    var nameForId = function (id) {
      var found = null;
      ordered.forEach(function (c) { if (!found && c.id === id && c.name) found = String(c.name).trim(); });
      return found;
    };
    // Author rule: an image attached to someone's own message depicts their scene,
    // so their lock applies even when the caption calls them "the girl" or names
    // no one at all. The call sites pass the message author's id as opts.authorId.
    var authorId = (opts && Number.isInteger(opts.authorId)) ? opts.authorId : null;
    // An object or landscape photo should not acquire a person solely because a character sent it.
    var caption = opts.caption || prompt;
    var unnamedPerson = !/\b(?:no|without) (?:any )?(?:people|person|humans?|characters?)\b/i.test(caption) && (/\b(selfie|self[- ]portrait|portrait|woman|man|person|girl|boy|people|face|she|he|her|his|myself|my face)\b/i.test(caption) || (p.hideNameInImages && authorId !== null));
    if (unnamedPerson && authorId !== null && !excluded[authorId] && locks[String(authorId)] && !injectedIds[authorId]) {
      var authorName = nameForId(authorId);
      if (authorName) {
        var authorDesc = describe(authorId);
        if (authorDesc) additions.push("- " + (closeUpShot ? "this person" : (p.hideNameInImages ? "the pictured woman" : authorName)) + ": " + authorDesc);
        injectedIds[authorId] = true;
      }
    }
    // Sole-lock fallback applies only to an unnamed person/portrait, not object photos.
    // (With several locks, each stays scoped to its own names/messages above.)
    var eligible = Object.keys(locks).filter(function (k) { return !excluded[k]; });
    if (unnamedPerson && eligible.length === 1 && !injectedIds[eligible[0]]) {
      var soleId = eligible[0];
      var soleNum = Number(soleId);
      var soleKey = Number.isInteger(soleNum) ? soleNum : soleId;
      var soleName = nameForId(soleKey);
      if (soleName) {
        var soleDesc = describe(soleId);
        if (soleDesc) additions.push("- " + (closeUpShot ? "this person" : (p.hideNameInImages && Number(soleId) === authorId ? "the pictured woman" : soleName)) + ": " + soleDesc);
        injectedIds[soleKey] = true;
      }
    }
    if (!additions.length) return prompt;
    var lockRule = (closeUpShot ? "Locked-in character descriptions (extreme close-up focused on the described body part \u2014 skin, build and distinguishing marks exactly as described; the person's face is not showing in this picture at all and must not be added):\n" : "Locked-in character descriptions (depict each person EXACTLY as described):\n") + additions.join("\n");
    return String(prompt) + "\n\n" + lockRule;
  }

  /* ------------------------------------------------------------------ visual context */

  async function getVisualContextBlob(thread, messages, authorId) {
    try {
      if (!thread) return null;
      if (thread.customData && thread.customData.visualContextEnabled === false) return null;
      var list = (messages || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      var blobFrom = async function (m) {
        if (m.hiddenFrom?.includes("ai")) return null;
        var saved = m.customData && m.customData.__savedImages;
        if (!saved) return null;
        var keys = Object.keys(saved);
        for (var k = keys.length - 1; k >= 0; k--) {
          var img = saved[keys[k]];
          var src = typeof img === "string" ? img : img && (img.url || img.dataUrl);
          if (!src) continue;
          var res = await fetch(src,{signal:AbortSignal.timeout(2500),credentials:"omit"}).catch(function () { return null; });
          if (!res || !res.ok) continue;
          var blob = await res.blob().catch(function () { return null; });
          if (blob && blob.size && blob.size < 8 * 1024 * 1024 && /^(image\/png|image\/jpe?g|image\/webp)$/i.test(blob.type)) return blob;
        }
        return null;
      };
      var isOwn = function (m) { return authorId != null && (m.characterId != null ? m.characterId === authorId : m.author === authorId); };
      // Prefer the replying character's OWN last picture; fall back to the
      // newest saved image in the chat only if they have none of their own.
      if (authorId != null) {
        for (var i = list.length - 1; i >= 0; i--) { if (!isOwn(list[i])) continue; var ownBlob = await blobFrom(list[i]); if (ownBlob) return ownBlob; }
      }
      for (var j = list.length - 1; j >= 0; j--) { var anyBlob = await blobFrom(list[j]); if (anyBlob) return anyBlob; }
    } catch (e) { console.error("[imgtools] visual context:", e); }
    return null;
  }

  /* ------------------------------------------------------------------ preview gallery */

  var previewWin = null;
  var previewQueue = [];
  var previewActive = 0;

  function previewBasePrompt(character) {
    var name = character && character.name ? character.name : "the character";
    var desc = "";
    try {
      if (window.autoImageRoleDescriptionSection) desc = window.autoImageRoleDescriptionSection(character.roleInstruction || "", 500, name, "the user") || "";
    } catch (e) {}
    if (!desc) desc = String((character && character.roleInstruction) || "").replace(/\s+/g, " ").slice(0, 400);
    return { name: name, desc: desc };
  }

  async function generatePreview(character, style, imgEl, btn) {
    if (!imgEl) return;
    var base = previewBasePrompt(character);
    var prompt = (style.start ? style.start + " " : "") + "A portrait of " + base.name + (base.desc ? ": " + base.desc : "") +
      " " + (window.IMAGE_NO_TEXT_PROMPT_CLAUSE || "") + " " + (style.end ? style.end : "");
    var oldText = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "⏳"; }
    imgEl.style.opacity = "0.4";
    try {
      // Non-square images only: preview defaults to portrait; remap any square
      // (resolution:::) token a style may carry (the plugin's prompt token wins).
      var previewPrompt = prompt.replace(/\(resolution:::(\d+)x(\d+)\)/i, function (m, w, h) { return w === h ? "(resolution:::512x768)" : m; });
      var res = await window.root.textToImagePlugin(previewPrompt, { resolution: "512x768" });
      var url = res && (res.dataUrl || res.url);
      if (url) imgEl.src = url;
      else snack("The preview failed to generate.");
    } catch (e) {
      console.error("[imgtools] preview:", e);
      snack("The preview failed to generate.");
    } finally {
      imgEl.style.opacity = "1";
      if (btn) { btn.disabled = false; btn.textContent = oldText; }
    }
  }
  function pumpPreviewQueue() {
    while (previewActive < 2 && previewQueue.length) {
      var job = previewQueue.shift();
      previewActive++;
      Promise.resolve().then(function () { return generatePreview(job.character, job.style, job.imgEl, job.btn); })
        .catch(function () {}).then(function () { previewActive--; pumpPreviewQueue(); });
    }
  }
  function queuePreview(character, style, imgEl, btn) {
    previewQueue.push({ character: character, style: style, imgEl: imgEl, btn: btn });
    pumpPreviewQueue();
  }

  async function openStylePickerForCharacter(characterId) {
    var character = await window.db.characters.get(characterId).catch(function () { return null; });
    if (!character) { snack("Character not found."); return; }
    var currentId = characterStyleId(character);
    if (!previewWin) {
      previewWin = window.createFloatingWindow({
        header: "🖼️ image styles",
        initialWidth: Math.min(760, Math.max(300, window.innerWidth - 24)),
        initialHeight: Math.min(720, Math.max(360, window.innerHeight - 60)),
        closeButtonAction: "hide"
      });
      previewWin.bodyEl.style.padding = "0.6rem";
      previewWin.bodyEl.style.textAlign = "left";
    }
    previewWin.bodyEl.innerHTML =
      '<p style="margin-top:0; font-size:83%; opacity:0.78;">Each style is a reviewed <b>prompt starter + ending</b> pair — it changes only how images look. ' +
      'Choosing one sets this character\u2019s style; their identity keyword triggers and any world image triggers stay untouched. ' +
      'Press <b>👁 preview</b> on a card to generate one sample of this character in that style.</p>' +
      '<div id="isGrid" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(190px, 1fr)); gap:0.5rem;"></div>';
    var grid = previewWin.bodyEl.querySelector("#isGrid");
    var cards = IMAGE_STYLES.map(function (s) {
      return '<div class="isCard" data-style="' + s.id + '" style="border:1px solid var(--border-color,#ccc); border-radius:8px; padding:0.4rem;">' +
        '<div style="font-size:85%; font-weight:bold; margin-bottom:0.25rem;">' + esc(s.label) + ' <span style="opacity:0.6; font-weight:normal;">(' + s.group + ')</span>' + (currentId === s.id ? ' <span style="color:#2f9e63;">✓ current</span>' : '') + '</div>' +
        '<div style="width:100%; aspect-ratio:1/1; background:rgba(128,128,128,0.15); border-radius:6px; overflow:hidden; display:flex; align-items:center; justify-content:center; margin-bottom:0.3rem;">' +
        '<img class="isPreview" alt="' + esc(s.label) + ' preview" style="width:100%; height:100%; object-fit:cover; display:none;">' +
        '<span class="isPlaceholder" style="font-size:75%; opacity:0.6;">no preview yet</span>' +
        '</div>' +
        '<div style="display:flex; gap:0.3rem; flex-wrap:wrap;">' +
        '<button class="isPreviewBtn" style="max-width:max-content; font-size:80%;">👁 preview</button>' +
        '<button class="isUseBtn" style="max-width:max-content; font-size:80%;">use this style</button>' +
        '</div></div>';
    }).join("");
    grid.innerHTML = cards;
    grid.querySelectorAll(".isCard").forEach(function (card) {
      var style = STYLE_BY_ID[card.dataset.style];
      var imgEl = card.querySelector(".isPreview");
      var ph = card.querySelector(".isPlaceholder");
      card.querySelector(".isPreviewBtn").addEventListener("click", function () {
        imgEl.style.display = "block"; if (ph) ph.style.display = "none";
        queuePreview(character, style, imgEl, this);
      });
      card.querySelector(".isUseBtn").addEventListener("click", async function () {
        var c = await window.db.characters.get(characterId);
        c.imageStyleId = style.id;
        await window.db.characters.update(characterId, { imageStyleId: style.id });
        snack("Image style set to “" + style.label + "” for " + (c.name || "this character") + ".");
        grid.querySelectorAll(".isCard").forEach(function (x) { x.style.borderColor = "var(--border-color,#ccc)"; });
        card.style.borderColor = "#2f9e63";
      });
    });
    previewWin.show();
  }

  /* ------------------------------------------------------------------ per-chat window */

  var chatWin = null;
  var locksWin = null;
  function locksButtonLabel(count) {
    return count > 0 ? "🔒 Looks: " + count : "🔒 Looks";
  }
  function refreshLookLocksButtons(count) {
    try {
      var label = locksButtonLabel(count);
      var title = count > 0
        ? "Character look locks (" + count + " locked). Click to edit fixed looks."
        : "Character look locks — type a fixed look per person so they look the same every time. Opens the look-locks panel.";
      var b = document.getElementById("imageLookLocksBtn");
      if (b) { b.textContent = label; b.title = title; }
    } catch (e) {}
  }
  async function openCharLocksWindow() {
    var tid = window.activeThreadId;
    if (tid == null) { snack("Open a chat first."); return; }
    if (!locksWin) {
      locksWin = window.createFloatingWindow({
        header: "🔒 character look locks",
        initialWidth: Math.min(560, Math.max(300, window.innerWidth - 24)),
        initialHeight: Math.min(560, Math.max(380, window.innerHeight - 60)),
        closeButtonAction: "hide"
      });
      locksWin.bodyEl.style.padding = "0.6rem";
      locksWin.bodyEl.style.textAlign = "left";
    }
    await renderCharLocksWindow();
    locksWin.show();
  }
  async function renderCharLocksWindow() {
    var tid = window.activeThreadId;
    var thread = await window.db.threads.get(tid).catch(function () { return null; });
    if (!thread) { locksWin.bodyEl.innerHTML = "<p>Open a chat first.</p>"; return; }
    var chars = await rosterCharacters(thread);
    var locksNow = window.imgTools.sanitizeCharacterLocks((window.imgTools.getStoredPolicyRaw(thread) || {}).characterLocks);
    var youName = "";
    try { youName = String(await window.getThreadUserCharacterName?.(thread) ?? thread.userCharacter?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40); } catch (e) {}
    var youRow = '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin:0.15rem 0;">' +
      '<span style="min-width:5.5rem; max-width:7rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="You">You' + (youName ? ' (' + esc(youName) + ')' : '') + '</span>' +
      '<input type="text" class="isCharLock" data-char-id="-1" value="' + esc(locksNow["-1"] || "") + '" maxlength="500" placeholder="your fixed look, e.g. short black hair, blue eyes" style="flex:1; min-width:0; box-sizing:border-box;">' +
      '</label>';
    var lockRows = chars.map(function (c) {
      var cur = locksNow[String(c.id)] || "";
      return '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin:0.15rem 0;">' +
        '<span style="min-width:5.5rem; max-width:7rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="' + esc(c.name) + '">' + esc(c.name) + (c.id === thread.characterId ? ' (main)' : '') + '</span>' +
        '<input type="text" class="isCharLock" data-char-id="' + c.id + '" value="' + esc(cur) + '" maxlength="500" placeholder="fixed look, e.g. short black hair, blue eyes" style="flex:1; min-width:0; box-sizing:border-box;">' +
        '</label>';
    }).join("");
    if (!lockRows) lockRows = '<div style="font-size:82%; opacity:0.7;">No characters in this chat yet.</div>';
    locksWin.bodyEl.innerHTML =
      '<h4 data-isec="locks" style="margin:0 0 0.3rem;">Character look locks</h4>' +
      '<div style="font-size:82%; opacity:0.75; margin-bottom:0.3rem;">Type a fixed look for anyone in this chat — this exact text is added to their images so they look the same every time. A lock applies to images that name them, to images on their own messages, and to unnamed portraits when theirs is the only lock in the chat. Works with or without POV. A saved base and selected look are combined; automatic base extraction is a fallback. Skipped for people kept out of the image context and for the POV camera character.</div>' +
      '<div id="isCharLocks">' + youRow + lockRows + '</div>' +
      '<div style="display:flex; gap:0.4rem; margin-top:0.7rem;"><button id="isLocksSave" style="max-width:max-content;">save</button></div>';
    locksWin.bodyEl.querySelector("#isLocksSave").addEventListener("click", async function () {
      var existed = await window.db.threads.get(tid).catch(function () { return null; });
      if (!existed) { snack("Open a chat first."); return; }
      var lockRead = readCharLockInputs(locksWin.bodyEl.querySelectorAll(".isCharLock"));
      if (!lockRead.rendered) { snack("Couldn\u2019t load the roster — keeping existing locks."); return; }
      var newLocks = lockRead.locks;
      var hasLocks = Object.keys(newLocks).length > 0;
      var applyLocks = function (cd) {
        var storedRaw = (cd[POLICY_KEY] && typeof cd[POLICY_KEY] === "object") ? cd[POLICY_KEY] : null;
        if (!storedRaw) {
          if (!hasLocks) { delete cd[POLICY_KEY]; }
          else {
            var m = null;
            try {
              m = mergePolicyForSave(null, {
                excludeUser: false, excludedCharacterIds: [], baseAppearanceLock: false,
                composition: "standard", povCharacterId: -1, povCharacterName: "", povPronouns: "",
                povShowBody: true, povKeepNude: false, characterLocks: newLocks, povEditable: true
              });
            } catch (e) { console.error("[imgtools] locks save:", e); }
            if (m) cd[POLICY_KEY] = m; else delete cd[POLICY_KEY];
          }
        } else {
          var copy = {};
          Object.keys(storedRaw).forEach(function (k) { copy[k] = storedRaw[k]; });
          if (Array.isArray(storedRaw.excludedCharacterIds)) copy.excludedCharacterIds = storedRaw.excludedCharacterIds.slice(0);
          if (hasLocks) copy.characterLocks = newLocks;
          else delete copy.characterLocks;
          var empty = !copy.excludeUser && !(copy.excludedCharacterIds && copy.excludedCharacterIds.length) && copy.composition !== "firstPerson" && !copy.baseAppearanceLock && copy.povKeepNude !== true && !(copy.characterLocks && Object.keys(copy.characterLocks).length);
          if (empty) delete cd[POLICY_KEY];
          else cd[POLICY_KEY] = copy;
        }
        if(!cd.waPersistentTemplate){ cd.waChoiceMade=true; }
      };
      if (window.__waPatchThreadCustomData) {
        await window.__waPatchThreadCustomData(tid, applyLocks);
      } else {
        var cd = existed.customData || {};
        applyLocks(cd);
        await window.db.threads.update(tid, { customData: cd });
      }
      snack(hasLocks ? "Look locks saved." : "Look locks cleared.");
      locksWin.hide();
      refreshLookLocksButtons(Object.keys(newLocks).length);
      try { if (window.__amPlaceChatImageControls) window.__amPlaceChatImageControls(); } catch (e) {}
    });
  }
  async function openChatImageWindow() {
    var tid = window.activeThreadId;
    if (tid == null) { snack("Open a chat first."); return; }
    if (!chatWin) {
      chatWin = window.createFloatingWindow({
        header: "🖼️ image style & subjects",
        initialWidth: Math.min(560, Math.max(300, window.innerWidth - 24)),
        initialHeight: Math.min(700, Math.max(380, window.innerHeight - 60)),
        closeButtonAction: "hide"
      });
      chatWin.bodyEl.style.padding = "0.6rem";
      chatWin.bodyEl.style.textAlign = "left";
    }
    // The settings sheet may have detached this window with its old inline
    // host (category re-render after Save). Re-attach so the panel catcher
    // can see and re-embed it instead of showing a detached element.
    if (chatWin.ctn && !chatWin.ctn.isConnected) {
      chatWin.ctn.classList.remove("wa-inline-expanded-modal", "wa-inline-expanded-overlay");
      document.body.appendChild(chatWin.ctn);
    }
    await renderChatImageWindow();
    chatWin.show();
  }
  async function renderChatImageWindow() {
    var tid = window.activeThreadId;
    var thread = await window.db.threads.get(tid).catch(function () { return null; });
    if (!thread) { chatWin.bodyEl.innerHTML = "<p>Open a chat first.</p>"; return; }
    var chars = await rosterCharacters(thread);
    var policy = getPolicy(thread);
    var overrideId = (thread.customData && typeof thread.customData.imageStyleId === "string") ? thread.customData.imageStyleId : "";
    var visualOn = !(thread.customData && thread.customData.visualContextEnabled === false);
    var styleOptions = ['<option value="">— each character\u2019s own style —</option>'].concat(IMAGE_STYLES.map(function (s) {
      return '<option value="' + s.id + '"' + (overrideId === s.id ? " selected" : "") + '>' + esc(s.label) + '</option>';
    })).join("");
    var subjectRows = chars.map(function (c) {
      var checked = policy.excludedCharacterIds.indexOf(c.id) !== -1;
      return '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin:0.15rem 0;">' +
        '<input type="checkbox" class="isSubject" data-char-id="' + c.id + '"' + (checked ? " checked" : "") + '> keep ' + esc(c.name) + ' out of the image context' +
        (c.id === thread.characterId ? ' <span style="opacity:0.6; font-size:80%;">(main character)</span>' : '') + '</label>';
    }).join("");
    var povOptions = '<option value="-1"' + (policy.povCharacterId === -1 ? " selected" : "") + '>You (your viewpoint)</option>' + chars.map(function (c) {
      return '<option value="' + c.id + '"' + (policy.povCharacterId === c.id ? " selected" : "") + '>' + esc(c.name) + (c.id === thread.characterId ? " (main)" : "") + '</option>';
    }).join("");
    if (policy.povCharacterId !== -1 && !chars.some(function (c) { return c.id === policy.povCharacterId; })) {
      povOptions += '<option value="' + policy.povCharacterId + '" selected>' + esc(policy.povCharacterName || ("#" + policy.povCharacterId)) + ' (not in chat)</option>';
    }
    chatWin.bodyEl.innerHTML =
      '<h4 style="margin:0 0 0.3rem;">Style for this chat</h4>' +
      '<div style="font-size:82%; opacity:0.75; margin-bottom:0.3rem;">Overrides every character\u2019s own style for images generated in this chat (in group chats, a character\u2019s own style wins for their images). Replaces legacy style presets, not custom prompt text or matching character triggers.</div>' +
      '<select id="isChatStyle" style="width:100%; box-sizing:border-box;">' + styleOptions + '</select>' +
      '<h4 style="margin:0.8rem 0 0.3rem;">Image subjects</h4>' +
      '<div style="font-size:82%; opacity:0.75; margin-bottom:0.3rem;">Best-effort guidance for the image prompt: the unchecked people may still appear in the scene, but they are not described as subjects. Nobody is removed from the conversation, and your own captions are never rewritten. Excluded people lose their locked descriptions, triggers, mood and outfit carry in that author\u2019s images \u2014 the main group-photo consistency trap; leave everyone unchecked for consistent group photos.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%;"><input type="checkbox" id="isExcludeUser"' + (policy.excludeUser ? " checked" : "") + '> keep me out of the image context</label>' +
      subjectRows +
      '<h4 style="margin:0.8rem 0 0.3rem;">Composition</h4>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%;"><input type="radio" name="isComp" value="standard"' + (policy.composition === "standard" ? " checked" : "") + '> Standard framing</label>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%;"><input type="radio" name="isComp" value="firstPerson"' + (policy.composition === "firstPerson" ? " checked" : "") + '> First-person POV (framed from a viewpoint character\u2019s eyes)</label>' +
      '<div id="isPovRow" style="margin:0.3rem 0 0 1.4rem;' + (policy.composition === "firstPerson" ? "" : " display:none;") + '">' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%;">whose eyes: <select id="isPovChar" style="flex:1; min-width:0; box-sizing:border-box;">' + povOptions + '</select></label>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isPovShowBody"' + (policy.povShowBody !== false ? " checked" : "") + '> <span id="isPovShowBodyLabel">show viewpoint body in frame (hands / torso — breasts for she)</span></label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">Off = pure eye-view: no hands, torso, or breasts of the viewpoint character are visible. On = their foreground body (limbs, and breasts for she) is in the lower foreground, bound only to the viewer — never merged onto others.</div>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">The chosen character sees the scene through their own eyes (embodied: their hands and torso may show attached at the frame edges) and is never shown as a separate person in the shot. Their identity triggers are left out of the image prompt.</div>' +
      '</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isPovKeepNude"' + (policy.povKeepNude === true ? " checked" : "") + '> keep people nude during sex scenes</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">Works in any composition (standard framing included). Off = everyone wears their current outfit as usual. On = when the scene depicts sexual or intimate activity, pictured people stay nude and bare (no clothes reappear); other scenes stay clothed as usual. Conflicts: overrides Outfit lock and Gradual undressing in intimate scenes; per pictured person, their own setting wins in groups.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isSoloImages"' + (policy.soloImages ? " checked" : "") + '> solo pictures: only the replying character is pictured, alone</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">When on, images attached to a character\u2019s messages show only that character, alone in the frame. Other people named in the caption are left out entirely (no locked descriptions, triggers, mood or outfit clauses for them, and their names are removed from the image caption). Off = everyone named in the caption may be pictured together.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isHideNameImages"' + (policy.hideNameInImages ? " checked" : "") + '> hide character name in images (appearance only, no name in the prompt)</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">For well-known characters: their name in the prompt primes the model to draw the canonical anime version. When on (best with solo pictures), the author\u2019s name is removed from the image caption and their description is labelled \u201cthe pictured woman\u201d instead \u2014 identity still carries through appearance triggers and locked descriptions. Off = name stays in the prompt as usual.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isAnatomyGuard"' + (policy.anatomyGuard === true ? " checked" : "") + '> anatomy guard: correct limbs, hands and joints \u2014 no extra, duplicated or morphing body parts</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">Off by default (vision/repair checks slow generation down) — turn on for risky poses. Adds anatomy-coherence wording and bad-anatomy negatives to every image in this chat: correct joint placement, five-fingered hands, believable contact and weight, separate people never merged \u2014 aimed at complicated poses (bent over, legs raised or spread, gripping, intertwined limbs).</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isAnatomyRetry"' + (policy.anatomyRetry === true ? " checked" : "") + '> anatomy auto-check: AI vision repairs flawed frames (extra limbs, fused fingers)</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">Off by default. For risky poses (kneeling, bent over, legs raised or spread, gripping, straddling, intertwined) when Anatomy Guard is on. After generating, AI vision checks the finished frame; if it finds extra, duplicated or missing limbs or fused fingers, the prompt is corrected and the image regenerated once, then checked again; the best frame is kept. The \u26a7 button on any image runs the same check manually and can perform up to 2 repair attempts. Conflict: repair rewrites the prompt (keeping the same seed on every attempt), so consecutive photos stay on the chat seed \u2014 turn off if speed matters more than fixing anatomy.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isVerifyCheck" checked> reference check: verify finished images against preset style references + body pose before reveal</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">On by default. Fast on-device checks (about 0.1-0.5s): the finished frame\'s style is matched against per-preset reference images, and a pose model checks body structure (head, arms, legs) for the shot type. A hard mismatch regenerates once with a corrective prompt and the better-scoring frame is kept. Nothing is uploaded \u2014 the pose model (about 6MB) downloads once on first use and runs locally. <button type="button" id="isVerifyRefsBtn">reference images &amp; options\u2026</button> <span id="isVerifyStatus"></span></div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isPoseReference"' + (policy.poseReference !== false ? " checked" : "") + '> pose reference: give each photo a saved pose to follow</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">On by default. Save any finished image as a pose reference with its \ud83c\udf9e button (the pose is described once by AI vision and stored in this browser). New photos with people then pick one saved pose and match it, so complicated poses start from a concrete pose instead of vague wording. Skipped for close-up crops. Can impose an unrelated saved pose on a new scene and varies every photo \u2014 turn off for maximum photo-to-photo sameness. <span id="isPoseRefCount">\u2026</span> <button type="button" id="isPoseRefsClear">clear pose references</button></div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isMoodImages"' + (policy.moodInImages !== false ? " checked" : "") + '> mood in images: pictured people show their current mood</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">On by default. Each pictured person\u2019s current mood (their facial expression and body language, stronger moods weighing more) is added to the image prompt, so a playful, bashful, angry or lovesick character actually looks it. Skipped for extreme close-up crops and for the POV viewpoint character. Cost: expression drifts with mood, hurting face consistency.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isOutfitLock"' + (policy.outfitLock !== false ? " checked" : "") + '> outfit lock: keep each person\u2019s current outfit from image to image</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">On by default. Every pictured person wears their active saved look (or lock text) in every image, carried forward from the previous photo \u2014 clothing never changes on its own between photos. It only changes when the caption undresses or re-dresses them, or names another saved look. Applies per person, including every group member.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isGradualUndress"' + (policy.gradualUndress !== false ? " checked" : "") + '> gradual undressing: remove one clothing layer at a time</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">On by default. An undressing caption removes exactly one layer per photo along a direct path \u2014 outerwear, then top, then bra/lingerie, then bottoms, then underwear, then nude \u2014 never jumping straight from dressed to nude. Off = an undressing caption may strip everything at once. Re-dressing captions restore one layer at a time in reverse.</div>' +
      '<h4 style="margin:0.8rem 0 0.3rem;">Base appearance lock</h4>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%;"><input type="checkbox" id="isBaseLock"' + (policy.baseAppearanceLock ? " checked" : "") + '> lock base appearance (body stays consistent, outfits may change)</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">When on, every generated image in this chat gets each pictured person\u2019s fixed body/appearance appended \u2014 face, hair, eyes, skin, build, distinguishing marks \u2014 with clothing words stripped so outfits can still change with the story. Works with or without POV. Conflicts: excluded Image subjects (above) get no base description; a saved character lock text wins over the base description for that person.</div>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%; margin-top:0.3rem;"><input type="checkbox" id="isBaseCloseUp"' + (policy.baseAppearanceCloseUp !== false ? " checked" : "") + '> close-up shots: keep the full description, force a tight crop on the body part, and state the face is not shown</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">On by default. For very close-up shots of body parts, the person\u2019s full locked description is kept and applied to the visible body part (skin, build, distinguishing marks, and hair where it falls into frame), while the prompt is forced to focus tightly on that body part and to state clearly that the face is not showing in the picture at all \u2014 head completely out of frame, no face added.</div>' +
      '<h4 style="margin:0.8rem 0 0.3rem;">Visual context</h4>' +
      '<label style="display:flex; gap:0.4rem; align-items:center; font-size:88%;"><input type="checkbox" id="isVisual"' + (visualOn ? " checked" : "") + '> let replies inspect the most recent kept image</label>' +
      '<div style="font-size:78%; opacity:0.65; margin-top:0.15rem;">When on, the newest kept image in this chat is shown to the model so its descriptions stay visually consistent.</div>' +
      '<div style="display:flex; gap:0.4rem; margin-top:0.7rem;"><button id="isSave" style="max-width:max-content;">save</button></div>';

    // UI isolation: hiding POV touches ONLY its own composition nodes. Other
    // sections (style / subjects / base-lock / visual) are never sibling-walked:
    // we hide the Composition H4 + its two radio labels + #isPovRow explicitly,
    // and assert we never touched nodes containing other sections' controls.
    if (!povEnabled()) {
      try {
        var __allH4s = Array.prototype.slice.call(chatWin.bodyEl.querySelectorAll("h4"));
        var __compH4 = __allH4s.filter(function (h) { return /composition/i.test(h.textContent || ""); })[0];
        if (__compH4) __compH4.style.display = "none";
        Array.prototype.forEach.call(chatWin.bodyEl.querySelectorAll('input[name="isComp"]'), function (r) {
          var __lab = r.closest ? r.closest("label") : r.parentElement;
          if (__lab) __lab.style.display = "none";
        });
        var __povRow = chatWin.bodyEl.querySelector("#isPovRow");
        if (__povRow) __povRow.style.display = "none";
        // Safety assert: protected sections must stay visible.
        ["#isChatStyle", "#isExcludeUser", "#isBaseLock", "#isBaseCloseUp", "#isAnatomyGuard", "#isAnatomyRetry", "#isPoseReference", "#isVisual", "#isSave"].forEach(function (sel) {
          var __el = chatWin.bodyEl.querySelector(sel);
          if (__el && __el.style && __el.style.display === "none") {
            console.error("[imgtools] isolation: protected control hidden by POV hide:", sel);
            __el.style.display = "";
          }
        });
        if (__compH4) __compH4.setAttribute("data-isec", "composition");
      } catch (e) { console.error("[imgtools] pov hide:", e); }
    } else {
      try {
        var __compH4b = Array.prototype.slice.call(chatWin.bodyEl.querySelectorAll("h4")).filter(function (h) { return /composition/i.test(h.textContent || ""); })[0];
        if (__compH4b) __compH4b.setAttribute("data-isec", "composition");
      } catch (e) {}
    }
    chatWin.bodyEl.querySelectorAll('input[name="isComp"]').forEach(function (r) {
      r.addEventListener("change", function () {
        var row = chatWin.bodyEl.querySelector("#isPovRow");
        if (row) row.style.display = (chatWin.bodyEl.querySelector('input[name="isComp"]:checked') || {}).value === "firstPerson" ? "" : "none";
      });
    });
    // Consistent switch: changing "whose eyes" immediately relabels the body
    // toggle to the newly selected viewpoint, so the saved prompt is built for
    // the correct view (name/pronouns are resolved at save from this select).
    try {
      var __povSel = chatWin.bodyEl.querySelector("#isPovChar");
      var __bodyLab = chatWin.bodyEl.querySelector("#isPovShowBodyLabel");
      if (__povSel && __bodyLab) {
        var __updateBodyLab = function () {
          var __opt = __povSel.options && __povSel.options[__povSel.selectedIndex];
          var __nm = __opt ? (__opt.text || "").replace(/\s*\(main\)\s*$/, "").trim() : "viewpoint";
          if (__povSel.value === "-1") __nm = "my";
          __bodyLab.textContent = "show " + __nm + " body in frame (hands / torso" + " — breasts for she)";
        };
        __povSel.addEventListener("change", __updateBodyLab);
        __updateBodyLab();
      }
    } catch (e) { console.error("[imgtools] pov switch label:", e); }
    // PASS9 reference-check (waImageVerify module): sync toggle from device
    // prefs, wire the reference-manager button. Device-global prefs, not
    // thread policy (the models/refs live on this device).
    try {
      var __vEl = chatWin.bodyEl.querySelector("#isVerifyCheck");
      var __vBtn = chatWin.bodyEl.querySelector("#isVerifyRefsBtn");
      var __vSt = chatWin.bodyEl.querySelector("#isVerifyStatus");
      if (window.waImageVerify) {
        var __vp = window.waImageVerify.prefs();
        if (__vEl) __vEl.checked = __vp.enabled !== false;
        if (__vSt) __vSt.textContent = (window.waImageVerify.summary && window.waImageVerify.summary().refsLoaded) ? "\u00b7 references ready" : "\u00b7 references loading\u2026";
      } else if (__vSt) __vSt.textContent = "\u00b7 unavailable";
      if (__vBtn) __vBtn.addEventListener("click", function () { if (window.waImageVerify && window.waImageVerify.openRefManager) window.waImageVerify.openRefManager(); });
    } catch (e) {}
    // Pose-reference library: live count + clear (library itself lives in the chat app, window.waPoseRefs*).
    try {
      var __poseCountEl = chatWin.bodyEl.querySelector("#isPoseRefCount");
      var __poseClearBtn = chatWin.bodyEl.querySelector("#isPoseRefsClear");
      var __refreshPoseCount = function () {
        if (window.waPoseRefsList) window.waPoseRefsList().then(function (l) { if (__poseCountEl) __poseCountEl.textContent = (l ? l.length : 0) + " saved"; }).catch(function () {});
      };
      __refreshPoseCount();
      if (__poseClearBtn) __poseClearBtn.addEventListener("click", function () {
        if (window.waPoseRefsClear) window.waPoseRefsClear().then(__refreshPoseCount);
      });
    } catch (e) { console.error("[imgtools] pose refs panel:", e); }
    chatWin.bodyEl.querySelector("#isSave").addEventListener("click", async function () {
      var select = chatWin.bodyEl.querySelector("#isChatStyle");
      var selectVal = select ? select.value : "";
      var excluded = [];
      chatWin.bodyEl.querySelectorAll(".isSubject").forEach(function (cb) { if (cb.checked) excluded.push(Number(cb.dataset.charId)); });
      // Save isolation: each section writes only its owned fields. When POV UI is
      // hidden/disabled (povEditable === false), stored POV fields pass through
      // untouched via mergePolicyForSave, so editing style/subjects/base-lock /
      // visual never wipes a stored POV choice (look locks live in their own
      // window and are preserved via characterLocks: undefined). Chat style +
      // visual context live
      // under separate customData keys and are handled independently below.
      var povEditable = povEnabled();
      var comp = "standard";
      if (povEditable) {
        chatWin.bodyEl.querySelectorAll('input[name="isComp"]').forEach(function (r) { if (r.checked) comp = r.value; });
      }
      // When POV UI is disabled, comp stays "standard" for the label, but
      // mergePolicyForSave preserves the stored firstPerson value verbatim.
      var excludeUser = chatWin.bodyEl.querySelector("#isExcludeUser").checked;
      var povShowBodyEl = chatWin.bodyEl.querySelector("#isPovShowBody");
      // Default true (legacy chats pre-toggle). Only the POV section owns this.
      var povShowBody = povShowBodyEl ? !!povShowBodyEl.checked : true;
      var povKeepNudeEl = chatWin.bodyEl.querySelector("#isPovKeepNude");
      // Default false (legacy chats pre-toggle). Only the POV section owns this.
      var povKeepNude = !!(povKeepNudeEl && povKeepNudeEl.checked);
      var soloImagesEl = chatWin.bodyEl.querySelector("#isSoloImages");
      // Default false (legacy chats). Solo pictures is its own section.
      var soloImages = !!(soloImagesEl && soloImagesEl.checked);
      var hideNameEl = chatWin.bodyEl.querySelector("#isHideNameImages");
      // Default false (legacy chats). Hide-name is its own section.
      var hideNameInImages = !!(hideNameEl && hideNameEl.checked);
      var baseLockEl = chatWin.bodyEl.querySelector("#isBaseLock");
      var baseLock = !!(baseLockEl && baseLockEl.checked);
      var baseCloseUpEl = chatWin.bodyEl.querySelector("#isBaseCloseUp");
      var baseCloseUp = baseCloseUpEl ? !!baseCloseUpEl.checked : true;
      var anatomyGuardEl = chatWin.bodyEl.querySelector("#isAnatomyGuard");
      var anatomyGuard = anatomyGuardEl ? !!anatomyGuardEl.checked : false;
      var anatomyRetryEl = chatWin.bodyEl.querySelector("#isAnatomyRetry");
      var anatomyRetry = anatomyRetryEl ? !!anatomyRetryEl.checked : false;
      // PASS9: device-global reference-check toggle (waImageVerify prefs).
      try {
        var verifyCheckEl = chatWin.bodyEl.querySelector("#isVerifyCheck");
        if (verifyCheckEl && window.waImageVerify) window.waImageVerify.setPrefs({enabled: !!verifyCheckEl.checked});
      } catch (e) {}
      var poseReferenceEl = chatWin.bodyEl.querySelector("#isPoseReference");
      var poseReference = poseReferenceEl ? !!poseReferenceEl.checked : true;
      var moodImagesEl = chatWin.bodyEl.querySelector("#isMoodImages");
      var moodInImages = moodImagesEl ? !!moodImagesEl.checked : true;
      var outfitLockEl = chatWin.bodyEl.querySelector("#isOutfitLock");
      var outfitLock = outfitLockEl ? !!outfitLockEl.checked : true;
      var gradualUndressEl = chatWin.bodyEl.querySelector("#isGradualUndress");
      var gradualUndress = gradualUndressEl ? !!gradualUndressEl.checked : true;
      // Look locks live in their own window now: this save never writes
      // characterLocks (undefined = preserve stored locks verbatim).
      var charLocks = undefined;
      // Build the POV section of the save from the UI only when editable;
      // otherwise preserve stored POV verbatim (protection for other sections).
      var povId = -1;
      var povName = "";
      var povPronouns = "";
      if (povEditable && comp === "firstPerson") {
        var povSel = chatWin.bodyEl.querySelector("#isPovChar");
        if (povSel) {
          povId = Number(povSel.value);
          if (!Number.isInteger(povId)) povId = -1;
          if (povId !== -1) {
            var povChar = (chars || []).filter(function (c) { return c.id === povId; })[0];
            povName = povChar ? String(povChar.name || "") : String(policy.povCharacterName || "");
            povName = povName.replace(/\s+/g, " ").trim().slice(0, 40);
            if (!povName) povId = -1;
            // pronouns decide the embodied wording (breasts/torso vs neutral torso):
            var povRole = povChar ? String(povChar.roleInstruction || "") : "";
            var povFem = (povRole.match(/\b(she|her|hers|herself)\b/gi) || []).length;
            var povMasc = (povRole.match(/\b(he|him|his|himself)\b/gi) || []).length;
            povPronouns = povFem >= povMasc ? "she" : "he";
          }
        }
      }
      var visualChecked = chatWin.bodyEl.querySelector("#isVisual").checked;
      // Write through the serialized thread patcher when available so a
      // concurrent category save (seed/who/import) cannot read-modify-write
      // whole customData over this save (or vice versa). The stored policy
      // is re-read inside the patch, fresher than any panel-open snapshot.
      var applySave = function (cd) {
        if (selectVal) cd.imageStyleId = selectVal; else delete cd.imageStyleId;
        var merged = null;
        try {
          merged = mergePolicyForSave(cd[POLICY_KEY] || null, {
            excludeUser: excludeUser,
            excludedCharacterIds: excluded,
            baseAppearanceLock: baseLock,
            baseAppearanceCloseUp: baseCloseUp,
            anatomyGuard: anatomyGuard,
            anatomyRetry: anatomyRetry,
            poseReference: poseReference,
            moodInImages: moodInImages,
            outfitLock: outfitLock,
            gradualUndress: gradualUndress,
            composition: comp,
            povCharacterId: povId,
            povCharacterName: povName,
            povPronouns: povPronouns,
            povShowBody: povShowBody,
            povKeepNude: povKeepNude,
            soloImages: soloImages,
            hideNameInImages: hideNameInImages,
            characterLocks: charLocks,
            povEditable: povEditable
          });
        } catch (e) { console.error("[imgtools] merge save:", e); }
        if (merged) cd[POLICY_KEY] = merged;
        else delete cd[POLICY_KEY];
        if (visualChecked) delete cd.visualContextEnabled;
        else cd.visualContextEnabled = false;
        if(!cd.waPersistentTemplate){ cd.waChoiceMade=true; }
      };
      if (window.__waPatchThreadCustomData) {
        await window.__waPatchThreadCustomData(tid, applySave);
      } else {
        var t = await window.db.threads.get(tid);
        var cd = t.customData || {};
        applySave(cd);
        await window.db.threads.update(tid, { customData: cd });
      }
      snack("Image settings saved for this chat.");
      chatWin.hide();
      try {
        var lbl = "off";
        if (comp === "firstPerson") lbl = (povId === -1 || !povName) ? "you" : povName;
        var pb = document.getElementById("imagePovBtn");
        if (pb) {
          pb.textContent = "👁 POV: " + lbl;
          pb.title = comp === "firstPerson" ? "First-person POV is on (" + lbl + "). Click to change whose eyes images are framed through." : "Choose whose eyes generated images are framed through (first-person POV). Opens the image style & subjects panel.";
        }
      } catch (e) {}
      try { if (window.__amPlaceChatImageControls) window.__amPlaceChatImageControls(); } catch (e) {}
    });
  }

  /* ------------------------------------------------------------------ character editor entry + thread-options entry */

  function insertThreadOptionButton() {
    var popup = document.getElementById("threadOptionsPopup");
    if (!popup) return;
    if (!document.getElementById("imageStyleButton")) {
      var btn = document.createElement("button");
      btn.id = "imageStyleButton";
      btn.style.textAlign = "left";
      btn.textContent = "🖼️ image style & subjects…";
      btn.title = "Choose a shared image style for this chat, keep people out of the image context, set the composition, and manage visual context.";
      btn.addEventListener("click", function () {
        try { if (window.hideEl) window.hideEl(popup); } catch (e) {}
        openChatImageWindow();
      });
      var ref = document.getElementById("editWorldImageTriggersButton") || document.getElementById("sceneStateButton");
      if (ref && ref.parentElement === popup) ref.after(btn);
      else popup.appendChild(btn);
    }
    if (!document.getElementById("imageLocksButton")) {
      var lb = document.createElement("button");
      lb.id = "imageLocksButton";
      lb.style.textAlign = "left";
      lb.textContent = "🔒 character look locks…";
      lb.title = "Type a fixed look per person so they look the same in every image.";
      lb.addEventListener("click", function () {
        try { if (window.hideEl) window.hideEl(popup); } catch (e) {}
        openCharLocksWindow();
      });
      var sbtn = document.getElementById("imageStyleButton");
      if (sbtn && sbtn.parentElement === popup) sbtn.after(lb);
      else popup.appendChild(lb);
    }
  }

  window.imgTools = {
    IMAGE_STYLES: IMAGE_STYLES,
    STYLE_BY_ID: STYLE_BY_ID,
    FIRST_PERSON_AFFIX: FIRST_PERSON_AFFIX,
    POLICY_KEY: POLICY_KEY,
    povAffixForName: povAffixForName,
    resolveStyleForThread: resolveStyleForThread,
    characterStyleId: characterStyleId,
    getPolicy: getPolicy,
    getStoredPolicyRaw: getStoredPolicyRaw,
    getSubjectsPolicy: getSubjectsPolicy,
    getPovPolicy: getPovPolicy,
    getSoloImagesPolicy: getSoloImagesPolicy,
    getHideNamePolicy: getHideNamePolicy,
    getBaseLockPolicy: getBaseLockPolicy,
    getBaseCloseUpPolicy: getBaseCloseUpPolicy,
    getAnatomyGuardPolicy: getAnatomyGuardPolicy,
    getAnatomyRetryPolicy: getAnatomyRetryPolicy,
    getPoseReferencePolicy: getPoseReferencePolicy,
    getMoodImagesPolicy: getMoodImagesPolicy,
    anatomyGuardAffix: anatomyGuardAffix,
    anatomyGuardNegatives: anatomyGuardNegatives,
    sanitizeCharacterLocks: sanitizeCharacterLocks,
    dollModerateLookText: dollModerateLookText,
    dollFamilyPreset: dollFamilyPreset,
    getCharacterLocksPolicy: getCharacterLocksPolicy,
    getOutfitLockPolicy: getOutfitLockPolicy,
    getCharacterLookSetsPolicy: getCharacterLookSetsPolicy,
    getCharacterActiveLookPolicy: getCharacterActiveLookPolicy,
    getCharacterBaseLooksPolicy: getCharacterBaseLooksPolicy,
    getCharacterLookEnabledPolicy: getCharacterLookEnabledPolicy,
    readCharLockInputs: readCharLockInputs,
    appendCharacterLocks: appendCharacterLocks,
    mergePolicyForSave: mergePolicyForSave,
    baseAppearanceEnabled: baseAppearanceEnabled,
    stripOutfitFromAppearance: stripOutfitFromAppearance,
    appendBaseAppearance: appendBaseAppearance,
    isExtremeCloseUpShot: isExtremeCloseUpShot,
    isLowerWaistCloseUpShot: isLowerWaistCloseUpShot,
    hairLikelyVisible: hairLikelyVisible,
    filterAppearanceForCloseUp: filterAppearanceForCloseUp,
    scrubCloseUpFaceDirectives: scrubCloseUpFaceDirectives,
    povEnabled: povEnabled,
    compositionAffix: compositionAffix,
    povImageInstructionNote: povImageInstructionNote,
    povNameList: povNameList,
    depersonalizePovMentions: depersonalizePovMentions,
    povScrubContext: povScrubContext,
    scrubPovSentences: scrubPovSentences,
    povTagNeedsRebuild: povTagNeedsRebuild,
    povNeutralizeCameraPronouns: povNeutralizeCameraPronouns,
    povRebuildCaption: povRebuildCaption,
    povFinalSanitize: povFinalSanitize,
    povStripViewerIdentity: povStripViewerIdentity,
    povNegativeTerms: povNegativeTerms,
    shouldSuppressPrompterTriggers: shouldSuppressPrompterTriggers,
    filterTriggerLines: filterTriggerLines,
    excludedNames: excludedNames,
    isExcluded: isExcluded,
    getVisualContextBlob: getVisualContextBlob,
    openStylePickerForCharacter: openStylePickerForCharacter,
    openChatImageWindow: openChatImageWindow,
    openCharLocksWindow: openCharLocksWindow,
    refreshLookLocksButtons: refreshLookLocksButtons
  };

  whenReady(function () {
    setInterval(function () { if (document.hidden) return; insertThreadOptionButton(); }, 2000);
    insertThreadOptionButton();
  });
})();
