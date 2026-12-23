# WaifApp image presets — identities, blend formula, test record

Durable record (created after a compaction lost the original fanfic-era doll
formula — keep this updated so preset intent survives context resets).

## Backend facts (verified by tests, 2026-12-22)

- Perchance image backend = FLUX (schnell-class) via `textToImagePlugin`.
  **Negative prompts are IGNORED** (hostile-negative test still produced exact
  content; with/without A/B at 993-char negative showed no difference).
  All presets therefore carry intent as POSITIVE wording only; every
  `waLegacyImageStyles` negative list is `""`.
- `negativePrompt:::` directives, `(word:weight)` emphasis, `<lora:>` syntax:
  not parsed meaningfully by the backend (decorative). Avoid relying on them.
- Guidance scale: unreliable/no-op-ish. **Seed locks composition**; same-seed
  repeats share composition, differ in details.
- Seed `295839067` (canonical test seed) knee-crops for @doll,
  @realisticAnime, @animeHQ wordings despite wide-shot captions; seed
  `1234567` frames them full-body. Crops are seed-locked, not wording faults.
- Wording pulls (FLUX priors): the word "anime" + "large glossy eyes" pulls
  strongly anime-ward; "photorealistic / pores / film grain / detailed irises"
  pulls human/photo-ward; "smartphone snapshot / phone camera" can prime a
  visible phone + photographer hand in frame (removed from photo prefixes).
- Expression drift (worried/open-mouth vs caption "soft smile") is common
  run-to-run; judge presets on style/anatomy/framing, not expression alone.

## The human <-> anime blend axis (the recovered formula)

One axis, photo-human on the left, anime on the right. Each picmode preset is
a position on it; moving along it = trading photographic grit for painterly
anime softness:

1. `@casualPhoto2026` (photo) — pure photograph of a real woman: natural skin
   with pores/imperfections, candid ambient light, film grain. No anime.
2. `@realisticAnime` (realanime) — photographic ANIME: anime illustration with
   true photographic detail (pores, fine texture, detailed irises, grain,
   daylight). User-confirmed "big improvement" at v5.
3. `@doll` (doll) — ALMOST-HUMAN painterly anime girl, the thin line between
   realisticAnime and anime: an anime girl brought almost to life. Lifelike
   human proportions, beautiful natural human face, expressive eyes with soft
   highlights, gentle blush, smooth perfected skin, soft blended painterly
   shading, polished flawless finish. Reference: user's screenshot of Yumi
   lying on bed (pink tee + cream cardigan, hand by hair, looking up) —
   anime-influenced face but human-real body/skin, soft warm light.
   Failure modes: adding "anime girl / large glossy eyes / pastel / cute"
   overshoots to full anime (v5/v7 tests); adding "photorealistic / pores /
   grain" overshoots to photo-human (v6 seed-B was the human extreme).
   Current v8 sits painterly-middle. Test images: `preset-v8-doll-*.jpg`.
4. `@animeImproved` (anime) — polished semi-realistic anime illustration,
   lifelike finished look, believable anatomy (v2 rewrite).
5. `@animeSoftRealistic` (soft) — soft realistic anime, tender everyday mood.
6. `@cartoonDrawn` (cartoon) — bold cel cartoon, thick outlines, flat bright.

Furry picmodes mirror the same axis: `@furryRealistic(+Female/Male)`
(photographic anthro) -> `@furrySoftRealistic` -> `@furryPainted` ->
`@furryDrawn` (cartoon anthro).

## Remaining style-picker presets (not picmodes)

All 29 `waLegacyImageStyles` entries have `negative: ""`. The 13 legacy
selectable styles (@paintedAnimePlus, @casualPhoto, @cinematicPhoto,
@digitalPainting, @realisticImages, @realisticHumans, @realisticHumansEX,
@oilPainting*, @animeStandard, @animeDrawn, @furryCinematic) keep their
original positive identity text with one appended positive
anatomy/quality clause; @animeHQ/@animeSoft/@animeDramatic had their embedded
`(negativePrompt:::...)` directives stripped into positive clauses.

App-side negative merges were removed (global defaults, outfit-lock, anatomy
guard, close-up) after the A/B test; their positive affixes remain. The
per-character negative field path (index.html ~11173) still exists for
user-typed text but feeds the dead field.

## Test method (real pipeline, never standalone prompts)

In live preview: pin Chloe thread id 5, clone character, set clone
`imagePromptPrefix/Suffix/SufNeg = "@presetName"`, call
`window.waPreviewImageRequest(thread, caption, ch.id, { [ch.id]: clone })`,
override `options.seed`, generate via `root.textToImagePlugin(options)`,
save with `resultPath` to `scratch/shots/`, inspect full image (+ enlarged
crops for hands when judging anatomy). Standing test caption + seed
295839067 is the canonical smoke; add seed 1234567 when framing crops.


## Bella protocol — facial vagueness formula (user-explained 2026-12-22, re-saved)

- Human <-> anime conversion is a dial: the more an anime girl is pushed
  toward human, the better the almost-human results get. BUT the anime look
  is triggered by FACIAL-DESCRIPTOR wording ("big eyes" and similar specific
  anime facial details) — i.e. how she is described/spoken about in prompts —
  not by the character's identity or body/rendering wording.
- Bella protocol: to render a character realistic, keep FACIAL DETAILS
  VAGUE in the descriptions that feed image prompts (character bio,
  triggers, appearance locks). Specific anime facial descriptors produce an
  anime face no matter how realistic the rest of the wording is.
- Test 2026-12-22: vagueness applied to the @doll PRESET wording alone
  (eye/blush clauses removed, literal override) did NOT humanize the face
  (doll-vague-lying.jpg ≈ v8 doll lying). Reason: character appearance
  locks/triggers from the DB still carry specific facial/eye descriptors and
  dominate the face. Implication: the Bella lever is at character-description
  level; preset wording is secondary for the face.
- Records check 2026-12-22: the formula itself was NOT retained in files
  (only "Bella-style candid caption" step in src/pose-library/SPEC.md and the
  picmode writing styles "Messaging + Bella Anime/Photos" in index.html).
  This section is now the durable record — keep updated same-turn.


### Experiment 2026-12-22 — original pieces (user-requested demonstration)

Writing presets ARE still in the code (not removed): `src/powerpack.js`
lines 2116-2118 — "Messaging" (original default; forced default per
index.html ~7342), "Messaging + Bella Photos", "Messaging + Bella Anime",
plus base Roleplay/Literary/Fast/Dialogue/Slow-burn presets. The Bella
Protocol lives in section 1B of the two Bella presets (FACE — LEAVE IT IN
THE AIR: never specify eye colour/size/shape, blush, detailed facial
features; hair may be specified; no body emphasis words). Picmode buttons
(index.html ~22687) switch chat writing to the matching Bella preset;
photo picmode additionally appends the WA_PICMODE_V5 human block
("natural facial proportions... individual facial characteristics...
naturally occurring skin texture...").

Method: built standing captions with root.aiTextPlugin using (A) the
original Messaging preset text and (B) the Bella Photos preset text, both
fed Chloe's description; generated each with ORIGINAL untouched presets
(literal fields): @casualPhoto2026 original tag wording, and
@realisticHumans original ("high quality image, 4k, 8k, HD, UHD").
Seed 1234567, real pipeline, original locks. Captions saved in
scratch/bella-captions.json; images bella-exp-{A,B,C,D}-*.jpg.

Results (2x2):
- A orig caption + orig casualPhoto2026: fully HUMAN photorealistic.
- B Bella caption + orig casualPhoto2026: fully HUMAN photorealistic
  (caption contained "soft facial features, warm expressive eyes" echoed
  from the character feed — still human).
- C orig caption + orig realisticHumans: ANIME.
- D Bella caption + orig realisticHumans: ANIME.

Conclusion: in the current FLUX backend the STYLE-PRESET wording is the
dominant human<->anime lever; caption facial vagueness (Bella 1B) showed
no measurable effect in this setup (A≈B, C≈D). Strong photographic preset
tags flip human regardless of facial wording; a neutral/weak preset falls
back to anime priors. Consistent with the fully-vagued @doll test
(bella-doll-vagueboth-standing.jpg): vagued preset+locks under @doll
wording still rendered anime — preset wording was the remaining anime
signal. Bella vagueness may matter more with weak presets or mattered
more on earlier backends; in-app, preset wording is the reliable dial.
Keep locks' facial wording vague anyway (zero cost, removes one
anime-ward signal when presets are neutral).

Look-lock sources (Chloe thread 5): thread.customData
.imagePromptPolicyV1.characterBaseLooks["1"], thread.customData
.sceneStateV2.cast["1"].appearance, char.customData.lookLocksV1.base —
assembled prompt then carries e.g. "soft facial features, warm expressive
eyes, fair skin...". Vaguing all three (clone-only) verifiably removes
those phrases from the assembled prompt.

## Records

- `scratch/CURRENT_TASK.md` — session task log (preset v2–v8 history).
- `src/pose-library/SPEC.md` — pose library spec + poison-words log.
- `src/backup/` — mirror of index.html/main.pjs (refresh after every
  verified change; see BACKUP-MANIFEST.json).


## Yumi 1-to-10 ruler experiment (2026-12-22, in progress)

User spec: Yumi (char 3), framing bottom-of-bust to face, NO saved positions, caption from Messaging + Bella Photos writing preset ONLY (not Bella Anime), preset wording dialed 1-to-10 from real (@casualPhoto2026) toward anime, fixed caption + seed 1234567, real pipeline. Overshoot to full anime -> previous increment is the thin line. Yumi card carries anime-ward facial descriptors (big violet eyes, blushing smile) as a constant signal. Results appended here same-turn as they come.

- Step 1 REAL (@casualPhoto2026 shipped, seed 1234567, scratch/shots/yumi-ruler-01-real-casualPhoto2026.jpg): fully human photograph, natural face/skin, pink hair + heart clips area, lavender sweater, window-seat framing from below bust up. Zero anime. Hands clasped visible, acceptable. Baseline confirmed.

- Step 2 OVERSHOOT (custom blend casualPhoto2026 + 'photorealistic anime illustration' lead, pores/grain retained, scratch/shots/yumi-ruler-02-blend-casual-to-realisticAnime.jpg): flipped fully to anime illustration — larger glossy eyes, blush, smooth skin, heart clips emphasized. The word 'anime' flipped the render despite photographic traits retained. Per ruler rule: back one increment and probe FINER increments between step1 (human) and this (anime).


### CORRECTION (user): shipped-preset dialing = cheating. New flipped ruler rules:
- NO already-created presets as the dial (except @casualPhoto2026 FIXED as the only preset).
- Direction FLIPPED: start FULL ANIME, step wording toward HUMAN (10 -> 1).
- Fixed inputs: Messaging+Bella (Photos) caption scene + @casualPhoto2026 preset only, seed 1234567, Yumi, bust-to-face framing, fresh window-seat scene.
- EVERY increment = NEW hand-written prompt (caption) wording removing/softening one anime trait group at a time (eye size/gloss/colour wording -> blush -> skin smoothness -> pores/grain/natural face).
- Previous @doll shipped test (yumi-ruler-02b, interrupted) discarded as invalid method.
- Earlier data still informative: step1 casual+Bella caption = human; adding 'anime illustration' to PRESET lead flipped anime (invalid method for this ruler, valid observation about the word 'anime').

- FLIP-10 full-anime caption (@casualPhoto2026 fixed, scratch/shots/yumi-flip-10-fullanime-caption.jpg): FULL ANIME — glowing violet eyes, heavy blush, porcelain smooth skin, anime face. Anime caption wording overrode the photographic preset. Start endpoint confirmed.

- FLIP-09 caption: same as 10 minus 'anime girl' label and 'anime lighting/vibrant colours' -> 'young woman', 'soft warm lighting, rich natural colours'. Eyes/blush/skin unchanged.

- FLIP-09 (removed 'anime girl' + 'anime lighting/vibrant', scratch/shots/yumi-flip-09.jpg): mostly HUMAN photo woman — human proportions/skin, but retains violet-tinted eyes + pronounced cheek blush. Removing the word 'anime' did most of the humanizing in one step; full-anime boundary is between 10 and 09 (confounded: two anime phrases removed together — isolation probes planned).
- FLIP-08 caption: eyes softened large/glossy/sparkling -> 'detailed violet eyes with bright highlights'; rest same as 09.

- FLIP-08 (eyes large/glossy/sparkling -> detailed violet + bright highlights, scratch/shots/yumi-flip-08.jpg): human photo woman, violet-blue eyes slightly calmer, blush still pronounced, heart clip visible. Marginal humanization vs 09.
- FLIP-07 caption: blush softened 'sweet blushing face' -> 'gentle smile with a faint natural blush'; rest same as 08.

- FLIP-07 (blush -> faint natural, scratch/shots/yumi-flip-07.jpg): human, blush now faint/natural; violet-blue eyes are the remaining main anime accent.
- FLIP-06 caption: skin 'smooth perfected porcelain' -> 'smooth skin with fine soft detail'; rest same as 07.

- FLIP-06 (skin porcelain -> fine soft detail, scratch/shots/yumi-flip-06.jpg): human, minimal change; violet-blue eyes remain main accent (caption still specifies violet).
- FLIP-05 caption: eyes 'detailed violet eyes with bright highlights' -> 'expressive eyes with detailed irises and bright highlights' (colour unspecified); rest same as 06.

- FLIP-05 (eyes violet -> unspecified detailed irises, scratch/shots/yumi-flip-05.jpg): FULLY HUMAN — natural green-hazel eyes, faint blush, natural skin. Descent complete: human endpoint reached at step 5 wording; steps 4-1 would only converge wording onto the original Bella caption (already rendered human as yumi-ruler-01). Violet eye-colour wording was the last anime accent.
- PROBE A caption: step10 with ONLY lighting neutralized ('soft dreamy anime lighting, vibrant colours' -> 'soft warm lighting, rich natural colours'); keep 'anime girl', large glossy violet eyes, blush, porcelain skin.

- PROBE A (only lighting neutralized, 'anime girl' kept, scratch/shots/yumi-probeA-animegirl-only.jpg): FULL ANIME — glowing violet eyes, blush, anime face. The phrase 'anime girl' (with large glossy violet eyes + blush descriptors) is sufficient to flip anime even under the photographic preset and neutral lighting wording.
- PROBE B caption: step10 with ONLY 'anime girl' -> 'young woman'; keep 'soft dreamy anime lighting, vibrant colours', large glossy violet eyes, blush, porcelain skin.

- PROBE B (only 'anime girl' -> 'young woman' removed; anime lighting + large glossy violet eyes + blush + porcelain kept, scratch/shots/yumi-probeB-animelighting-only.jpg): THIN-LINE / DOLL ZONE — photographic human proportions and skin, but violet eyes, pronounced blush and smooth perfected skin remain as anime accents. Removing the subject noun 'anime girl' stopped the style flip while all trait descriptors still tint the render.

### Ruler conclusion (Yumi flipped ruler, @casualPhoto2026 fixed, Bella scene fixed, seed 1234567)
- 10 full anime: 'anime girl' + large glossy violet eyes + blush + porcelain + anime lighting.
- 09 human+accents: both 'anime' phrases removed.
- 08/07/06 progressively human (eyes calmer, blush faint, skin detail).
- 05 fully human: eye colour unspecified -> natural eyes.
- 01 original Bella caption: human (yumi-ruler-01).
- Probe A (anime-girl only): full anime. Probe B (anime-lighting only): doll thin-line zone.
- FINDING: the flip switch is the subject/style NOUN phrase ('anime girl' in caption, 'anime illustration' in preset lead in the earlier invalid-method test). Trait descriptors alone (violet eyes, blush, porcelain) do NOT flip style under a photographic preset — they only tint a human render, producing the almost-human doll look. Bella Photos vagueness removes trait descriptors entirely (clean human); keeping trait descriptors WITHOUT any 'anime' noun = thin-line doll zone. This is the user-described doll target: anime looking human but not getting there.
- Method note: all flipped-ruler runs used fresh hand-written caption wording per step (no preset-tag dialing, per user correction); @casualPhoto2026 was the only preset used, fixed. No shipped presets were changed.


## RealisticHumans poison hunt (2026-12-22, user-requested)

User recap: even with a good (Bella) prompt, the old presets kept going anime in realistic settings; removing POISONED WORDS from the legacy @casualPhoto preset (renamed/upgraded to @casualPhoto2026) is what turned renders human. Now repeat the process on the legacy @realisticHumans preset (original-generator wording 'high quality image, 4k, 8k, HD, UHD' — NOT our rewritten presets): (1) caption from Messaging+Bella Photos current preset (1B verified identical to scratch/messaging-bella-photos.txt head, checked 2026-12-22), same Yumi window-seat bust-up scene, seed 1234567; (2) render with @realisticHumans original literal; (3) remove/replace poisoned words in fresh increments until human; record each wording + verdict here same-turn.

- Caption generated (yd): Bella-clean, no eye/blush detail, pores/grain in caption. Saved scratch/yumi-realisticHumans-caption.txt. R0 = original literal 'high quality image, 4k, 8k, HD, UHD'.

- RH-R0 original literal 'high quality image, 4k, 8k, HD, UHD' + Bella caption (scratch/shots/yumi-rh-R0-original.jpg): HUMAN photograph — natural face/skin, pink hair, pale heart clip. Unlike earlier wide-shot 2x2 (C/D anime under realisticHumans), bust-up portrait framing + strong Bella caption (pores/grain/relaxed look) rendered human even with original tags. No anime flip at R0.
- RH-R1 next: strip resolution tags -> suffix 'high quality image' only.

- RH-R1 (resolution tags stripped, 'high quality image' only, scratch/shots/yumi-rh-R1-no-resolution-tags.jpg): HUMAN, essentially same as R0. Resolution tags are not poison under FLUX with a strong Bella caption + bust-up framing.

- NEW SPEC (user): try Messaging ONLY (original writing preset, not Bella) + @realisticHumans (original literal). Caption from original Messaging image rules fed Yumi card -> render -> poison increments toward human.

- Messaging-only caption generated (scratch/yumi-messaging-caption.txt): contains 'close-up', 'luminous violet eyes', 'naturally flushing cheeks', name 'Yumi'. Poison candidates before generation.
- M0 next: original realisticHumans literal + this caption.

- MSG-R0 Messaging caption + original realisticHumans (scratch/shots/yumi-msg-R0-realisticHumans.jpg): DOLL/ANIME-TINTED — violet eyes, strong blush, smooth perfected skin, pink heart clips, youthful anime-leaning face under photographic sweater/scene. Same preset+scene as Bella R0 (human) — caption wording is the difference. Poison hunt now on caption groups, preset fixed original.
- MSG-M1: remove only 'close-up' -> 'shot'.
- MSG-M2: eyes 'luminous violet eyes' -> 'expressive eyes'.
- MSG-M3: cheeks 'naturally flushing cheeks' -> 'natural skin with fine texture and visible pores'.
- MSG-M4: drop name 'Yumi' -> 'a slender young woman'.
- MSG-M5: smile 'sweet, slightly intense' -> 'soft relaxed smile'.

- MSG-M1 (removed only 'close-up', scratch/shots/yumi-msg-M1-no-closeup.jpg): still DOLL/ANIME — violet eyes even more vivid, blush strong. 'close-up' word is NOT the poison here.
- MSG-M2 next: eyes 'luminous violet eyes' -> 'expressive eyes' (rest as M1).

- MSG-M2 (eyes -> 'expressive eyes', scratch/shots/yumi-msg-M2-no-violet-eyes.jpg): eyes now natural brown; still doll-leaning — strong blush, smooth skin, youthful face. Violet-eye wording was a major poison word group.
- MSG-M3 next: cheeks 'naturally flushing cheeks' -> 'natural skin with fine texture and visible pores' (rest as M2).

- CORRECTION (user): hand-edited caption increments (M1-M3) abandoned — 'not an assembled prompt'. Authentic flow instead: ask AI in-chat (Messaging writing, Yumi character) for a photo, take its RAW <image> caption exactly as spit out, run through @realisticHumans. Any increments after that are preset-wording only, caption untouched. M3 generation interrupted by this correction; file state: none. M0-M2 results remain as historical data only.

- AUTHENTIC RAW caption (scratch/yumi-authentic-msg-caption.txt): AI (Messaging+Yumi in-chat sim) spat: 'Yumi, cute girl with soft pink hair, big violet eyes, a sweet intense smile... breathtaking anime illustration, soft pink cherry-blossom lighting, masterpiece quality'. Poison visible verbatim. A0 next: @realisticHumans shipped tag + raw caption untouched. Then fix increments on caption words only.

- AUTH-A0 raw caption + @realisticHumans shipped (scratch/shots/yumi-auth-A0-raw-plus-realisticHumans.jpg): FULL ANIME — cel illustration, glowing violet eyes, cherry-blossom window from 'soft pink cherry-blossom lighting'. Baseline confirms user premise: Messaging-raw caption goes anime under realisticHumans preset. Fix increments (caption only, preset fixed): F1 delete tail 'breathtaking anime illustration, soft pink cherry-blossom lighting, masterpiece quality'.

- AUTH-F1 (tail style poison deleted, scratch/shots/yumi-auth-F1-no-style-tail.jpg): still ANIME/DOLL — softer shading, blue-violet eyes, blush; cherry blossoms gone. Tail phrases amplified but were not the sole switch.
- AUTH-F2 next: opener 'Yumi, cute girl... big violet eyes, a sweet intense smile' -> 'a young woman in her early twenties with soft pink hair, a soft smile'.

- AUTH-F2 (opener fixed: no name/cute girl/big violet eyes/intense smile, scratch/shots/yumi-auth-F2-no-name-bigviolet.jpg): HUMAN photograph — natural skin/face, side gaze, pink hair + heart clips, lavender sweater. Fix achieved (cumulative F1+F2 removals). F1 alone insufficient, F1+F2 human.
- AUTH-F2b probe next: restore ONLY 'big violet eyes' into F2 caption.

- AUTH-F2b probe (restore ONLY 'big violet eyes' into fixed F2 caption, scratch/shots/yumi-auth-F2b-bigviolet-only.jpg): DOLL ZONE — front gaze, blue-violet eyes, blush, smooth youthful face. Single phrase flips fixed-human back to doll (not full cel-anime). Eye wording is an isolated poison group.

### Authentic Messaging-caption poison conclusion (2026-12-22)
Raw AI caption (Messaging+Yumi card, realisticHumans preset fixed): A0 full anime -> F1 (style tail deleted) still anime/doll -> F2 (opener de-poisoned) human -> F2b (+big violet eyes only) doll.
Poison groups identified in the raw caption:
1. 'breathtaking anime illustration' — style noun switch (strongest; cf flipped ruler 'anime girl').
2. 'soft pink cherry-blossom lighting' — literally grew cherry blossoms at window in A0.
3. 'masterpiece quality' — anime-tag dialect (removed with tail; not isolated alone).
4. 'big violet eyes' — ISOLATED: alone flips human->doll (F2b).
5. 'Yumi, cute girl' name+girl opener and 'sweet intense smile' — removed as F2 group with eyes; not individually isolated.
Preset verdict: @realisticHumans wording ('high quality image, 4k, 8k, HD, UHD' + anatomy clause) is NOT the poison under FLUX — Bella caption rendered human under it at R0/R1, and fixed caption rendered human under it at F2. The poison lives in Messaging-style caption wording (preserve-facial-features structure echoes card descriptors: big violet eyes, blushing, name) which the preset cannot override. Bella Photos pre-removes exactly these groups (vague face, no name lean, no style tail), hence human at R0. casualPhoto2026 differs by also carrying strong photographic preset wording as a shield.
No shipped presets changed in this hunt (test-only).

- DOLL TARGET IDENTIFIED (user, 2026-12-22): screenshot of yumi-flip-10-fullanime-caption.jpg is 'more the style for anime doll look I was looking for... right on the crisp of being real while retaining her anime look'. Recipe was: @casualPhoto2026 SHIPPED preset fixed (photographic) + hand-written full-anime caption (anime girl, large glossy detailed violet eyes bright sparkling highlights, sweet blushing face, smooth perfected porcelain skin, soft dreamy anime lighting, vibrant colours; NO 'breathtaking anime illustration/masterpiece/cherry-blossom' tail), Yumi window-seat bust-up scene, seed 1234567, real pipeline. Contrast A0 authentic (same preset family realisticHumans + raw caption WITH style tail) = hard cel full anime. Flip-10's softer painterly shading/human proportions come from casualPhoto2026 photographic suffix under anime-trait caption without the style-tail poison.

- RECIPE TRANSFER TEST (user, 2026-12-22): apply flip-10 doll recipe (@casualPhoto2026 fixed + anime-trait caption, no style-tail) to another character — Carmilla (char 7, adult vampire woman: long black hair, deep crimson eyes, pale skin, silver choker). Shot 1: same bust-up window-seat type. Shot 2: revealing completely-nude pose variant. Seed 1234567.

- CARMILLA SHOT1 (flip-10 recipe, scratch/shots/carmilla-flip10-shot1.jpg): identity transferred (long black hair, crimson eyes, silver choker, black sweater, window seat bust-up). Reads younger and more anime than Yumi flip-10 (glowing red eyes, stronger blush) — recipe works but character/card priors shift degree. Hand visible, acceptable.

- CARMILLA SHOT2 nude (scratch/shots/carmilla-flip10-shot2-nude.jpg): revealing completely-nude seated pose on window seat (waist-up framing, bare breasts, knees drawn up, forearm across knees, choker retained, looking at camera). Same doll/painterly anime rendering as shot1; hands mostly plausible (near-cheek hand curled, far hand on knee slightly merged fingers at small scale). Recipe holds for nude variant; identity consistent black hair/crimson eyes/pale skin across both shots.
- TRANSFER CONCLUSION: flip-10 recipe (@casualPhoto2026 + anime-trait caption, no style tail) transfers across characters and to nude revealing poses with identity intact; rendered degree shifts anime-ward/younger for Carmilla vs Yumi (card priors: crimson glowing-eye marriage with 'large glossy crimson eyes sparkling' caption). No shipped presets changed.

- CARMILLA PULL-TO-REAL (user correction, 2026-12-22): both Carmilla shots = FULL ANIME, recipe inconsistent across characters (Yumi flip-10 = doll crisp). Pull Carmilla wording anime->real in increments (flipped ruler system) to find sweet spot, shot1 first then apply to nude shot2. Steps planned: C1 remove 'anime' noun + 'anime lighting/vibrant' phrases; C2 soften eyes large/glossy/sparkling -> detailed crimson + bright highlights; C3 blush -> faint, porcelain -> fine soft detail. Stop at Yumi-like doll crisp (human shading + slight anime tint), back one if overshoot to plain human.

- CARMILLA-PULL-C1 (removed 'anime' noun + anime lighting only; traits kept strong, scratch/shots/carmilla-pull-C1-no-anime-noun.jpg): HUMAN photograph — natural face/skin/hair, small crimson-red eyes, blush cheeks, pearl necklace. Overshoot past doll-crisp to plain human (red eyes remain as identity tint). Removing anime noun alone humanized Carmilla despite large-glossy-crimson/blush/porcelain wording retained.
- CARMILLA-PULL-C2 next (probe back): restore 'anime woman' + 'soft dreamy anime lighting, vibrant colours', but SOFTEN traits: eyes 'detailed crimson eyes with bright highlights', face 'gentle smile with a faint natural blush', skin 'smooth skin with fine soft detail'.

- CARMILLA-PULL-C2 (anime noun+lighting restored, traits softened, scratch/shots/carmilla-pull-C2-anime-noun-soft-traits.jpg): ANIME again — soft illustration, red eyes, blush, grin. Trait softening does NOT prevent flip when 'anime' noun present for Carmilla; vs C1 (no anime noun, strong traits) = human. Binary switch confirmed for this character.
- CARMILLA-PULL-C3 next: NO 'anime' anywhere; opener 'soft semi-realistic painterly illustration of a beautiful real woman who looks almost human, like a lifelike doll brought almost to life' + strong traits (large glossy crimson sparkling, blushing, porcelain) + 'soft dreamy lighting, rich colours'.

- CARMILLA-PULL-C3 (no 'anime' anywhere; doll phrasing opener + strong traits, scratch/shots/carmilla-pull-C3-doll-phrasing.jpg): SWEET SPOT CANDIDATE — semi-realistic painterly doll rendering, human proportions/skin shading, glossy crimson eyes + blush retained. Closest Carmilla equivalent to Yumi flip-10 crisp. Sweet-spot formula for Carmilla: doll-'almost human' phrasing + strong trait descriptors, zero 'anime'.
- Applying C3 system to nude shot2 next.

- CARMILLA-PULL-C3-SHOT2 nude (same C3 wording system, scratch/shots/carmilla-pull-C3-shot2-nude.jpg): DOLL-CRISP nude — painterly semi-realistic shading, bare breasts/knees-up pose, glossy crimson eyes + blush retained, hands plausible. Sweet spot holds for nude variant (slightly more anime face than shot1, far from original cel shot2).

### Carmilla sweet-spot conclusion
Original flip-10 recipe on Carmilla = full anime (binary: 'anime' noun present -> anime even with softened traits C2; absent + photo phrasing -> human C1; absent + doll phrasing 'almost human lifelike doll' + strong traits -> CRISP C3). Contrast Yumi flip-10 crisp WITH 'anime girl' noun under @casualPhoto2026. Per-character sweet spot differs because identity priors differ (Carmilla crimson eyes/black hair vampire prior makes 'anime' a hard switch; doll phrasing routes around it to painterly almost-human). Generalizable rule candidate: doll phrasing + strong traits + ZERO 'anime' = crisp zone (matches @doll preset design intent); Yumi flip-10 is the exception where anime noun still landed crisp under photographic preset. No shipped presets changed.

- YUMI C3 TRANSFER (user, 2026-12-22): apply Carmilla sweet-spot recipe (doll phrasing + strong traits + zero 'anime', @casualPhoto2026 fixed) to Yumi. Shot1 bust-up lavender sweater window seat; shot2 nude waist-up knees-up variant (mirroring Carmilla pair). Compare vs Yumi flip-10 crisp (which used 'anime girl' noun).

- YUMI-C3-SHOT1 (doll phrasing, zero anime, scratch/shots/yumi-C3-shot1.jpg): DOLL-CRISP — glossy violet eyes, blush, painterly smooth skin, human proportions, lavender sweater. Matches/beats flip-10 target clarity (flip-10 had more glowing sparkle teeth-smile; C3 softer/more painterly). C3 recipe works on Yumi as well as Carmilla.

- YUMI-C3-SHOT2 nude (scratch/shots/yumi-C3-shot2-nude.jpg): DOLL-CRISP nude — painterly shading, glossy violet eyes/blush, knees-up nude pose on window seat, hands plausible on knees. Consistent with her shot1.

### Cross-character C3 conclusion (Yumi + Carmilla, sweater + nude, 2026-12-22)
C3 recipe (@casualPhoto2026 fixed + caption: doll phrasing opener 'soft semi-realistic painterly illustration of a beautiful real woman who looks almost human, like a lifelike doll brought almost to life' + strong traits [large glossy detailed <eye colour> eyes bright sparkling highlights, soft blushing face gentle smile, smooth perfected porcelain skin] + soft dreamy lighting rich colours, ZERO 'anime') landed doll-crisp on BOTH characters and BOTH shot types (4/4). Flip-10 recipe (with 'anime girl' noun) landed crisp on Yumi but full anime on Carmilla. C3 is the robust cross-character doll formula; flip-10 was character-lucky. Candidate to bake into shipped @doll preset wording (awaiting user instruction).

- CORRECTION (user, 2026-12-22): Yumi C3 shot1 is NOT same as flip-10 target — C3 overshot toward real (smaller violet eyes, closed-lip smile, softer blush vs flip-10 glowing sparkle violet eyes, teeth grin, heavy blush, both heart clips). C3 wording traits were identical to flip-10; only opener (doll phrasing vs 'anime girl') and tail ('soft dreamy lighting, rich colours' vs 'soft dreamy anime lighting, vibrant colours') differ — those drive the degree for Yumi. Probing back: Y-X1 = C3 + flip-10 tail restored.

- YUMI-X1 (C3 doll opener + flip-10 tail 'soft dreamy anime lighting, vibrant colours', scratch/shots/yumi-X1-C3-plus-anime-tail.jpg): BACK ON CRISP — glowing sparkle violet eyes, heavy blush, both pink heart clips, off-shoulder sweater, dreamy bright painterly. ≈ flip-10 target except closed-lip smile (flip-10 teeth grin). Tail phrase restoration was the one increment from C3-real-overshoot to flip-10 degree for Yumi. Remaining delta = opener noun (doll phrasing in X1 vs 'anime girl' in flip-10). Per-character note: same anime tail on Carmilla C3 may flip her (binary switch) — untested, do not assume.

- CARMILLA X1 TEST (user, 2026-12-22): apply Yumi X1 increment (C3 doll opener + 'soft dreamy anime lighting, vibrant colours' tail) to Carmilla shot1. Hypothesis open: may flip full anime (binary switch) or land crisp.

- CARMILLA-X1-SHOT1 (C3 + anime tail, scratch/shots/carmilla-X1-anime-tail.jpg): OVERSHOT anime-ward past crisp — flatter illustration skin, larger red eyes, stronger blush/younger face vs C3 painterly crisp. Tail increment that fixed Yumi breaks Carmilla.

- CARMILLA-X1-SHOT2 nude (scratch/shots/carmilla-X1-shot2-nude.jpg): also OVERSHOT anime-ward vs her C3 nude (flatter skin, glowing red eyes).

### Tail-dial conclusion (2026-12-22)
Unified base = C3 (doll phrasing + strong traits + zero 'anime' in opener/traits, @casualPhoto2026). Tail dial is PER-CHARACTER: Yumi needs 'soft dreamy anime lighting, vibrant colours' ON to reach flip-10 crisp (X1 = her spot; neutral tail C3 = real overshoot). Carmilla needs tail OFF/neutral ('soft dreamy lighting, rich colours' = her C3 spot; anime tail X1 = anime overshoot both shots). Same increment, opposite effects — tail sensitivity follows character priors (Carmilla crimson/vampire prior saturates with any 'anime' token). Practical recipe: C3 base for all, then tune tail per character in one increment.

- COMBO TEST (user, 2026-12-22): current shipped @doll preset (v8) + proven captions verbatim (Yumi X1 anime-tail version; Carmilla C3 neutral-tail version), seed 1234567. Shot1 sweater for both first, then nude shot2 pair if warranted. Only preset changes from prior runs (@casualPhoto2026 -> @doll); captions untouched.

- COMBO-YUMI-SHOT1 (@doll shipped + X1 caption, scratch/shots/combo-yumi-shot1-dollpreset.jpg): FULL ANIME — flat cel shading, big violet eyes, smooth flat sweater. Overshoot: @doll preset lead duplicates caption doll phrasing + anime tail pushes past crisp. Same caption under @casualPhoto2026 (X1) was crisp.

- COMBO-CARMILLA-SHOT1 (@doll shipped + C3 caption, scratch/shots/combo-carmilla-shot1-dollpreset.jpg): ANIME overshoot — flat illustration shading, glowing red eyes, younger face vs C3 crisp under @casualPhoto2026. @doll preset + duplicated doll phrasing pushes both characters past crisp.

- COMBO-YUMI-SHOT2 nude (@doll + X1 nude caption, scratch/shots/combo-yumi-shot2-nude-dollpreset.jpg): FULL ANIME cel overshoot.
- COMBO-CARMILLA-SHOT2 nude (@doll + C3 nude caption, scratch/shots/combo-carmilla-shot2-nude-dollpreset.jpg): ANIME overshoot (flat cel, glowing red eyes).

### Combo conclusion (2026-12-22)
Combining shipped @doll preset with proven C3/X1 captions overshoots BOTH characters past crisp to anime on both shot types (4/4 anime vs 4/4 crisp for same captions under @casualPhoto2026). Cause: doll phrasing duplicated (preset prefix opener + caption opener) and @doll's 'painterly illustration' lead lacks the photographic shield (@casualPhoto2026 pores/grain/lifelike proportions) that kept shading human. Rule: doll wording ONCE, photographic preset underneath. @doll preset as shipped is NOT additive with C3 captions; if @doll is to be the crisp preset natively, its wording must be rebalanced toward photographic traits (like casualPhoto2026) rather than stacked. No shipped changes made.

- COMBO TUNING (user, 2026-12-22): both characters landed anime close in style under combo — adapt/tune a bit so it fits both. T1: @doll preset + captions WITHOUT duplicated doll opener (identity/traits direct), tails per character preserved (Yumi anime tail ON, Carmilla neutral OFF). If still anime, T2 softens caption traits.

- COMBO-T1-YUMI (@doll + de-duplicated opener caption, anime tail kept, scratch/shots/comboT1-yumi-shot1.jpg): still FULL ANIME cel. De-dup alone insufficient.
- COMBO-T2 next (unified both): @doll + de-dup captions + softened traits (detailed <colour> eyes bright highlights; faint natural blush; smooth skin fine soft detail) + NEUTRAL tail both ('soft warm lighting, rich natural colours').

- COMBO-T2-YUMI (@doll + de-dup softened neutral caption, scratch/shots/comboT2-yumi-shot1.jpg): still ANIME illustration (slightly softer shading only). Caption softening cannot overcome @doll preset 'painterly illustration' lead.
- COMBO-T3 next: preset-side tune — literal @doll-derived prefix/suffix with 'photograph' lead instead of 'illustration', + natural skin texture with pores + subtle photographic grain added; caption = T2 unified softened neutral.

- COMBO-T3-YUMI (tuned literal preset photograph-lead+pores/grain + T2 caption, scratch/shots/comboT3-yumi-shot1.jpg): ON CRISP — semi-realistic painterly doll, human shading/texture, detailed violet eyes, moderate blush. Preset-side tune worked where caption-only tunes failed.

- COMBO-T3-CARMILLA (same tuned preset + T2 caption, scratch/shots/comboT3-carmilla-shot1.jpg): ON CRISP — painterly human shading, glossy crimson eyes, blush, side-gaze smile ≈ her C3 spot.
- CORRECTION (user): Yumi T3 overshot again to real (vs flip-10 target glow/sparkle). T4-YUMI next: T3 tuned preset kept + Yumi caption tail restored to 'soft dreamy anime lighting, vibrant colours' (one increment back). Carmilla stays T3.

- COMBO-T4-YUMI (T3 tuned preset + anime tail restored, scratch/shots/comboT4-yumi-shot1.jpg): BACK ON FLIP-10 CRISP — glowing violet eyes, strong blush, both heart clips, painterly sweater shading retained. One tail increment from T3 real-overshoot.
- TUNED COMBO PAIR next: Yumi T4 nude + Carmilla T3 nude (same tuned literal preset, softened captions, tails per character).

- COMBO-T4-YUMI-SHOT2 nude (scratch/shots/comboT4-yumi-shot2-nude.jpg): DOLL-CRISP nude painterly, glowing violet eyes/blush/heart clips.
- COMBO-T3-CARMILLA-SHOT2 nude (scratch/shots/comboT3-carmilla-shot2-nude.jpg): DOLL-CRISP nude painterly, crimson eyes/blush.

### Adapted combo conclusion (2026-12-22)
Tuning path: shipped @doll + proven captions = 4/4 anime -> T1 de-dup opener still anime -> T2 softened neutral captions still anime (preset lead dominates) -> T3 preset-side tune (literal @doll wording with 'photograph' lead + pores/grain added; full strings in scratch/combo-tuned-preset.txt) = Carmilla crisp, Yumi slight real-overshoot -> T4 Yumi anime tail restored = flip-10 crisp. Final adapted combo 4/4 crisp: shared tuned preset literal + de-duplicated softened captions + per-character tail (Yumi ON, Carmilla OFF). The tuned literal is the candidate new @doll wording (not shipped; awaiting instruction).

- MULTI-CHAR TEST (user, 2026-12-22): adapted combo (tuned literal preset from scratch/combo-tuned-preset.txt + de-duplicated softened captions, neutral tail first) on likely-problem characters: Lilith (4, pink hair/glowing violet eyes/horns), Frieren (2, silver braids/emerald eyes/elf ears), Rem (5, light-blue hair/red eyes/maid headband). Shot1 bust-up window seat each, seed 1234567. Tail/body adjustments per overshoot direction.

- MULTI-LILITH shot1 (tuned combo neutral, scratch/shots/multi-lilith-shot1.jpg): ANIME-LEANING overshoot — flat illustration shading, glowing violet eyes, strong blush, large black horns + orange pointy ears. Identity strong but past crisp toward anime (vs Carmilla T3 painterly). Fantasy-trait priors (horns/ears/pink+violet) saturate.

- MULTI-FRIEREN shot1 (scratch/shots/multi-frieren-shot1.jpg): ON CRISP — painterly photographic sweater/skin shading, silver braids, detailed green eyes, moderate blush; elf ears render orange-tinted (minor artifact). Unified neutral recipe fits Frieren without tail adjustment.

- MULTI-REM shot1 (scratch/shots/multi-rem-shot1.jpg): ON CRISP — painterly photographic shading, light-blue bob + maid headband, detailed red eyes, blush, textured sweater. Unified neutral recipe fits Rem.
- MULTI-LILITH-PULL L2 next: eye colour unspecified ('expressive eyes with bright highlights'), rest identical to her shot1 caption.

- MULTI-LILITH-L2 (eye colour unspecified, scratch/shots/multi-lilith-L2-noeyecolour.jpg): ON/NEAR CRISP — violet glow gone (reddish-brown natural eyes), horns/ears/pink hair identity intact, softer painterly shading. One increment (eye colour removal) pulled Lilith from anime-lean to boundary. User verdict: 'I think you got it'.

### Multi-character conclusion (2026-12-22)
Adapted combo (tuned literal preset + de-duplicated softened captions, neutral tail) tested on likely-problem characters: Frieren crisp direct, Rem crisp direct, Lilith anime-overshoot -> crisp after eye-colour removal increment. Combined with Yumi (needs anime tail ON) and Carmilla (neutral tail), recipe now spans 5 characters: shared tuned preset + softened captions, per-character ONE-increment dial (tail phrase or eye colour) to hit crisp. No shipped presets changed; tuned preset strings in scratch/combo-tuned-preset.txt are candidate @doll replacement awaiting instruction.

- CORRECTION (user, 2026-12-22): Frieren shot1 overshot a bit to HUMAN, still needs tuning. Final-recipe re-run on all three: Frieren + anime tail increment; Lilith at L2 (eye colour unspecified, neutral); Rem unchanged neutral control. Shot1 bust-up each, tuned preset literal.

- CORRECTION (user, 2026-12-22): NO per-character fixes (not applicable in app) — need ONE-SIZE-FITS-ALL recipe consistent throughout. Unified candidate U1: tuned preset literal + de-duplicated captions with STRONG traits (large glossy detailed <colour> eyes sparkling, soft blushing face, smooth perfected porcelain skin) + NEUTRAL tail ('soft dreamy lighting, rich colours', zero 'anime') for every character. Test Frieren/Lilith/Rem shot1. Aborted per-character Frieren gen file state: none.

- UNI-U1-FRIEREN (tuned preset + strong traits + neutral tail, scratch/shots/uniU1-frieren.jpg): corrected from human-overshoot toward CRISP — glossy green eyes larger, blush stronger, painterly sweater/skin retained. Unified U1 fits Frieren.

- UNI-U1-LILITH (strong traits incl violet specified, scratch/shots/uniU1-lilith.jpg): ANIME-leaning overshoot again (glowing violet eyes, flat shading). Strong traits fix Frieren but break Lilith.
- UNI-U2 next (unified): eye colour UNSPECIFIED for all ('large glossy detailed eyes with bright sparkling highlights'), other strong traits kept, neutral tail. Test Lilith then Frieren.

- UNI-U2-LILITH (eye colour unspecified + strong traits, scratch/shots/uniU2-lilith.jpg): near CRISP boundary — natural reddish-brown eyes, strong blush, porcelain wording retained, horns/ears identity intact. Slightly more anime than L2 (soft traits) but far from U1 glow.

- UNI-U2-FRIEREN (eye colour unspecified + strong traits, scratch/shots/uniU2-frieren.jpg): borderline HUMAN-lean — grey-blue invented eyes (emerald identity lost), moderate blush, painterly. Between T3-softened and U1-specified. Eye-unspecified unified costs Frieren identity.
- UNI-U4 next (unified preset-side): tuned preset v2 WITHOUT 'painterly' (semi-realistic photograph lead, photorealistic sharp focus, pores/imperfections, individual strands, grain) + U1 strong specified-trait captions neutral tail. Test Frieren+Lilith.

- UNI-U4-FRIEREN (preset v2 no-painterly photographic + U1 strong specified, scratch/shots/uniU4-frieren.jpg): CRISP — emerald glossy eyes retained, strong blush, photographic skin/sweater. ≈ U1 degree with slightly more photo shading.

- UNI-U4-LILITH (preset v2 + U1 strong specified, scratch/shots/uniU4-lilith.jpg): still ANIME-lean — glowing violet eyes, flat-ish skin, horns rendered large/forked. Stronger photo preset insufficient vs fantasy priors. Frieren fits U4, Lilith does not.

- UNI-U4-REM (preset v2 + strong specified, scratch/shots/uniU4-rem.jpg): ANIME-lean — big glossy red eyes, blush stripes, anime face (skin/sweater painterly). Strong specified traits overshoot Rem+Lilith, fit Frieren.
- UNI-U5 next (unified middle): preset v2 + eyes 'detailed <colour> eyes with bright highlights' (specified, moderate) + strong blush/porcelain + neutral tail. Test trio.

- UNI-U5-FRIEREN (preset v2 + moderate specified eyes + strong blush/porcelain, scratch/shots/uniU5-frieren.jpg): between T3 and U4 — green eyes retained, blush moderate, painterly photographic. Borderline crisp/human-lean.

- UNI-U5-LILITH (moderate specified violet eyes + strong blush/porcelain, preset v2, scratch/shots/uniU5-lilith.jpg): still ANIME-lean (violet glow, flat skin, large forked horns). Eye-size moderation insufficient for Lilith; only eye-colour removal reached boundary.

- UNI-U5-REM (preset v2 + moderate specified red eyes + strong blush/porcelain, scratch/shots/uniU5-rem.jpg): CRISP — painterly photographic shading, detailed red eyes, moderate blush, textured sweater.

### Unified one-size hunt — trade-off table (Lilith/Frieren/Rem shot1, 2026-12-22)
Settings (all: tuned preset family + de-duplicated captions + neutral tail, zero 'anime'):
- T3 softened-all (v1 preset): Frieren human-slight overshoot, Rem crisp, Lilith anime-lean.
- U1/U4 strong-specified (v1/v2 preset): Frieren crisp, Lilith anime, Rem anime-lean (U4).
- U2 eye-unspecified strong (v1 preset): Frieren human-borderline + eye-colour identity lost, Lilith boundary-crisp, Rem untested.
- U5 moderate-specified + strong blush/porcelain (v2 preset): Frieren human/crisp borderline, Rem crisp, Lilith anime-lean.
No tested single setting fits all three perfectly; Lilith (horns/fantasy priors) is the outlier in every specified-eye setting, Frieren is the outlier in unspecified/soft settings. Best unified candidate = U5 (2/3 crisp-borderline, Lilith worst-case anime-lean but identity intact) OR U2-style eye-unspecified (all within borderline band, Frieren eye identity sacrificed). Recipe consistency is achievable; identical degree is not — priors shift landing by ~1 increment.
Note (factual): app DOES have per-character look fields (thread customData imagePromptPolicyV1.characterBaseLooks + char lookLocksV1) where eye colour could live per character under a unified preset/caption template — user asked for one-size, so not pursued unless they want it.

### User verdict — realistic doll direction accepted (2026-12-22, latest message)
User (verbatim): "Well kudos you found a realistic doll preset we can use, because most of those last images just went that route ahah but not an anime one basically, it's like their body still stays human almost but their face reactions that anime nature, so far the best results of this were these, where in some if you look at they're hands they even look realistic, in some cases the body can even have the slightest on line work"
Attachments re-posted with the message (scratch/message-attachments/): download_15_.jpeg = Yumi flip-10 sweater (pink hair, violet glowing eyes, heart clips, lavender sweater); download_16_.jpeg = Carmilla C3 sweater (black hair, crimson eyes, hand on cushion — realistic hand anatomy); download_19_.jpeg = Lilith shot1 anime-lean (horns/ears, violet eyes, realistic hand in lap); download_17_/18_ = the nude pair; Screenshot_20261221_* (4 files) = Dec-21 in-app Yumi doll screenshots (lying on bed, pink tee/cream cardigan etc.), the original doll-target family.
Interpretation recorded: the tuned realistic-doll family is USER-ACCEPTED as usable ("you found a realistic doll preset we can use"). Target characterisation confirmed by user: body stays almost-human/human (including realistic hands), face/expression carries the anime nature; slightest linework on the body in some results is part of the accepted look. This endorses the flip-10 / C3 / tuned-combo degree band (not full anime, not plain photo-human). No shipped preset change made from this message alone — baking the tuned candidate (scratch/combo-tuned-preset.txt T3, or U5/v2 variant) into shipped @doll still awaits explicit go; unified-recipe pick (U5 vs U2) also still open.
### General solve shipped in workspace (2026-12-22, pending user Save) — new preset + automatic per-character dial
User directive: tuned realistic-doll "can be a new one... hold on to it or save it somewhere"; per-character adaptation wanted but new characters must not re-break; based on hunt learnings adapt to characters/descriptions. Also user correction: outfit consistency must stay (saved look = current wardrobe) — costume-stripping sanitizer variant tested then FULLY REVERTED same turn.

SHIPPED CHANGES (index.html + src/imagestyles.js; verified page_refresh clean; backup refreshed):
1. NEW PRESET @dollTuned ("Realistic Doll") in waLegacyImageStyles (~10298, right after @doll): T3 tuned strings verbatim (scratch/combo-tuned-preset.txt): prefix "A soft semi-realistic painterly photograph of a beautiful real woman who looks almost human, like a lifelike doll brought almost to life, ... natural skin texture with pores and subtle imperfections, ... subtle photographic grain, a polished flawless finished look, "; suffix "A soft painterly semi-realistic photograph of an almost-human lifelike doll woman: ... natural skin texture with pores, ... anatomically correct hands with exactly five fingers including a natural thumb, coherent believable anatomy throughout, the complete subject fully visible in the frame with space around her."; neg "". Added to style-picker options + all known-tag lists (6149-6151, 6212, styles default list). @doll unchanged.
2. PICMODE: {id:"dolltuned", label:"Realistic Doll", icon:"doll", style:"@dollTuned", writing:"Messaging + Bella Photos"} in WA_PICMODES; waPicModeIdFor checks @dollTuned BEFORE @doll (else mis-maps to doll).
3. DEFAULTS: new-character style default @paintedAnimePlus -> @dollTuned (form defaultValue when prefix undefined); assembly fallbacks (legacyId undefined -> waLegacyImageStyles, styleId all-null) -> @dollTuned. New/imported chars with no preset now get Realistic Doll automatically; switchable per character via picmode/style picker.
4. AUTOMATIC PER-CHARACTER DIAL — dollModerateLookText in src/imagestyles.js (hooked in appendBaseAppearance after cleanAffixIdentityText, and in appendCharacterLocks describe()). Active ONLY for doll-family presets (@dollTuned/@doll/@casualPhoto2026 tags on the character). Rules (proven increments only): strip glow words + word "anime"; big/large/huge/enormous <...> eyes -> "detailed <...> eyes with bright highlights"; fantasy-saturated texts (horns/dragon/wings/succubus/demon) -> eye colour dropped to "expressive eyes with bright highlights". OUTFIT TEXT NEVER TOUCHED (see reverted test below).
5. ROSTER PIN (preview DB, recorded old values): ids 1 Chloe (@doll), 2 Frieren (@doll), 19 Yui (@doll), and 3 Yumi,4 Lilith,5 Rem,6 Momo,7 Carmilla,8 Brynja,9 Vexara,10 Morsha,11 Rebecca,14 Bella,16 Helen Parr,17 Xiao Mei,18 Belle (all were "") -> imagePromptPrefix/Suffix/SufNeg="@dollTuned". Skipped: 12 Lepora (ambiguous form), 13 Ozoi (eldritch form), 15 Aldous (17yo minor — never touched/tested).

FAULT PINPOINT (why roster split human/anime before): (a) Chloe/Frieren/Yui pinned @doll (illustration lead, combo test 4/4 anime overshoot); (b) most others NO preset pinned (empty fields -> no legacy text / paintedAnimePlus fallback) and no look lock — card trait wording ("big violet eyes" Yumi, "glow" Lilith, "large emerald" Frieren look, "large expressive" Yui look) leaked via auto-derived appearance; (c) fantasy saturation (Lilith horns) flips even vague captions anime-ward; (d) Frieren outfit-lock costume text primes illustration (below).

TESTS (seed 1234567, real pipeline):
- dollTuned-yumi-tag.jpg: @dollTuned TAG + T4 caption = flip-10 crisp reproduced (tag resolves correctly).
- dollTuned-generic-frieren/lilith.jpg: @dollTuned + universal vague Bella caption, no policy: Frieren HUMAN-lean (grey invented eyes), Lilith ANIME-lean (horns saturate). Generic caption alone does NOT solve split — look block is the per-character signal.
- Assembly (policy intact): Frieren look sanitized "large emerald-green eyes"->"detailed emerald-green eyes with bright highlights"; Lilith violet/glow gone -> "expressive eyes". ✓
- dollTuned-auto-lilith.jpg: auto path (preset+look sanitizer, vague caption) = near-crisp (small horns, natural detailed eyes, sweater) vs generic anime-lean. Automatic dial works for Lilith. ✓
- dollTuned-auto-frieren.jpg: auto path = ANIME-lean (flat cel, grin, canonical costume from outfit lock). Diagnosis: prompt head correct @dollTuned, no chat-style override; drivers = outfit-lock costume sentences + look text injected twice (base block + locked block; "delicate, ethereal... flawless").
- COSTUME-STRIP TEST (auto2): sanitizer v2 dropped pure-costume sentences under doll presets -> Frieren in sweater, costume gone, STILL anime-lean; adjective softening v3 (ethereal/flawless/delicate) auto3 = no change. USER CORRECTION: outfit stripping breaks outfit consistency (saved look = current wardrobe by default) -> BOTH variants FULLY REVERTED; final assembly verified: outfit text intact ("white cloak... boots"), eye moderation still active. Frieren trade-off stands: canonical costume + double look weight keeps her ~1 increment anime-ward under doll presets; plain-clothes scenes (no outfit lock text in prompt) land closer to crisp. Not fixed by sanitizer (would require changing her saved look or deduping double injection — awaiting user direction, do not strip outfits again).

STATUS: workspace changes done+verified; backup refreshed (src/backup + manifest). PENDING: user Save in editor + full phone tab reopen. New characters: default @dollTuned + sanitizer apply automatically (no per-char hand tuning); captions still matter (Messaging-original poison tails can flip — Bella Photos picmode pairing is the tested-safe caption side; dolltuned picmode pairs Bella Photos).

### Per-character poison-word pinpoint + sanitizer v2 (2026-12-22)
User: other poisoning words exist per character. Full roster appearance texts dumped (scratch/roster-texts.json) and lexicon-scanned (eye-size/glow, anime/manga, cute/sweet, blush, aesthetic superlatives, fantasy traits, makeup, body emphasis, youthful, intense-smile). Findings (appearance-relevant fields only: lookBase/lookLock/sets/imageLock/triggers + auto-derived-from-role):
- Chloe(1): clean. "warm expressive eyes" vague OK.
- Frieren(2): lookBase/triggers "large emerald-green eyes", "delicate, ethereal features", "flawless skin", elf/petite. (Size handled; aesthetic superlatives tested no-effect.)
- Yumi(3): role-only: "cute young woman", "big violet eyes", "sweet blushing smile", "slightly intense smile", "cheeks flush".
- Lilith(4): role "violet eyes that glow faintly", succubus/horns/pointed ears (fantasy trigger).
- Rem(5): clean ("small" mouth only).
- Momo(6): role "big, round dark eyes" (comma breaks naive regex), small/compact build words.
- Carmilla(7): "pale, flawless skin", "small-chested, delicate" (superlatives only).
- Brynja(8): dragon princess, "golden dragon eyes with vertical slit pupils", pointed ears (fantasy trigger via dragon).
- Vexara(9): Dark Elf sorceress, violet eyes (elf alone NOT a trigger -- Frieren evidence).
- Morsha(10), Xiao Mei(17): clean.
- Rebecca(11): role format "Small, cute ears" (cute).
- Belle(18): "Cute things" is personality-likes only, not appearance.
- Bella(14): "dark makeup" identity word (goth) -- FLAGGED not stripped (identity/wardrobe-adjacent; conflicts with photo preset "unmade-up face" wording, left to user).
- Helen Parr(16): "extremely tight" is ability text, not appearance (false positive, auto-derivation excludes).
- Yui(19): lookBase/triggers "Large, expressive brown eyes" (comma breaks v1 regex), "Round, youthful face"; role "from the K-ON! anime series and manga".
- Lepora(12)/Ozoi(13)/Aldous(15): skipped (not pinned).

SANITIZER v2 (dollModerateLookText, doll-family presets only, outfit text NEVER touched): v1 rules (glow strip, anime strip, size->detailed...bright highlights, fantasy colour-drop) PLUS: comma-tolerant separators + sparkling|glossy|wide sizes ("big, round dark eyes"->"detailed round dark eyes with bright highlights"; "Large, expressive brown eyes"->"detailed expressive brown eyes with bright highlights"); cute strip; manga strip; (sweet|intense)+blushing -> "softly blushing"; (slightly|very|so)? intense smile/expression/gaze -> noun; fantasy trigger += fangs|tails; fantasy eye-drop anchored to a colour-word list (fixed bug where generic regex ate preceding "hair," -- "pink hair, violet eyes" now correctly keeps hair, drops only violet eyes). Exported as window.imgTools.dollModerateLookText/dollFamilyPreset and applied to TRIGGER text at the push point in index.html (after raw dedupe compare vs savedBase, so trigger/base de-duplication preserved).
Unit-verified on real roster strings (Yui/Momo/Yumi/Lilith/Brynja/Frieren + anime-preset char untouched). Frieren real-thread assembly (v1) remains the hook-integration proof.

ERRATA (corrects 'General solve' section above): the Lilith assembly check ("expressive eyes present, violet gone") was a FALSE POSITIVE -- "expressive eyes" came from the @dollTuned suffix wording; synthetic thread5-clone assemblies inject NO appearance blocks at all (roster mismatch: thread cast/roster still names the cloned-from character), so dollTuned-auto-lilith.jpg = preset + vague caption + thread-policy affixes only, NOT sanitizer evidence. Lilith sanitizer evidence = unit test on her real card sentence (above) + Frieren real-thread assembly for the hooks. Test-method note: look-block assembly tests require a REAL thread for that character (or unit-testing dollModerateLookText via imgTools).

STATUS: v2 shipped in workspace (index.html trigger hook + src/imagestyles.js), page_refresh clean, backup refreshed. Still pending user Save + phone reopen (same Save covers v1+v2).

### Sanitizer v3 — consistency-first correction (2026-12-22, user)
User correction: over-vaguening breaks character consistency; removed traits (e.g. eye colour) become unestablished, so every image invents new ones -- seed only stabilises composition, not identity across prompts. Established words are what make a character consistent.
CHANGE (src/imagestyles.js dollModerateLookText): fantasy eye-colour-DROP branch removed entirely. New rule order: (1) word strips (glow/anime/manga/cute) + blushing/intense normalization as v2; (2) intensity-size moderation big/large/.../wide <...> eyes -> "detailed <...> eyes with bright highlights"; (3) plain specified "<colour> eyes" -> "detailed <colour> eyes with bright highlights" with colour KEPT, guarded against double-"detailed" when pass (2) already moderated.
Verified on real roster strings: Lilith "violet eyes that glow faintly" -> "detailed violet eyes with bright highlights that faintly in dim light" (violet + horns + pink hair intact); Brynja "golden dragon eyes with vertical slit pupils" -> "detailed golden dragon eyes with bright highlights with vertical slit pupils"; Yui/Momo/Frieren unchanged-correct; plain "red eyes" (Rem) -> "detailed red eyes with bright highlights". Frieren real-thread assembly: emerald moderated once, no double-detailed, outfit text intact.
TRADE-OFF (recorded honestly): fantasy-saturated characters (Lilith horns, Brynja dragon) now keep specified eye colour, so they land slightly more anime-lean than the v2 colour-dropped versions (cf. U5 hunt) -- consistency prioritized over hitting the exact boundary degree on those. Glow-effect word still stripped (colour specified, effect softened).
Principle going forward: sanitizer softens INTENSITY adjectives only; it must never delete identity nouns/colours (eye/hair colour, horns, ears, slit pupils, blush presence, makeup, outfit). Any future rule that removes a trait needs explicit user go.
STATUS: shipped in workspace src/imagestyles.js, page_refresh clean, backup manifest noted (index/main mirrored; src/ ships imagestyles directly). Same pending user Save + phone reopen covers v1+v2+v3.

### Untried-character test: Brynja (8) through real pipeline (2026-12-22)
User asked to try an untested character. Brynja (dragon princess: flame-red hair, golden dragon eyes with vertical slit pupils, pointed ears) chosen as hardest case. Setup: REAL pinned char (@dollTuned) + temp DB thread cloned from Frieren thread2 policy (deleted after each run), seed 1234567.
- RUN 1 (scratch/shots/dollTuned-auto-brynja.jpg): universal vague Bella caption (no eye traits), preset only -> HUMAN-LEAN generic woman, invented light eyes, identity traits absent. Prompt contained NO look block: Brynja has description="" , no lookLocksV1.base, no triggers -- so no savedBase/auto-appearance text exists to inject (Frieren/Chloe work because they HAVE saved bases). For no-look characters, identity reaches images only via the AI-written caption (as in real chats, where the writing AI sees the card).
- RUN 2 (scratch/shots/dollTuned-auto-brynja2.jpg): same setup, realistic app-style caption carrying card traits at moderate target wording (detailed golden eyes with bright highlights and vertical slit pupils, pointed ears, softly blushing) -> DOLL-CRISP/borderline: golden eyes + pointed ears + flame-red hair all present and consistent, photographic sweater/skin, painterly doll face. Slit pupils small/indistinct at this size (minor).
CONCLUSION: two consistency paths, both now covered -- (a) saved-look characters: sanitizer moderates their look text at assembly (Frieren proven); (b) no-look characters: caption must carry card traits (real AI captions do; Bella-vague captions alone lose identity -- RUN 1). Preset @dollTuned lands both paths on-band when traits are specified moderately. Temp threads deleted; no roster data changed by this test.

### Add-time Persistent/Individual choice (2026-12-22, user request)
User: the Persistent vs Individual card should happen when pressing Add (character import/creation), not only at first chat -- descriptions must be populated on import, before chat (Brynja no-look finding). Also: Chub.ai add must be covered, not only ChatNEX.
IMPLEMENTED (index.html, near waEnrichCastMember):
- waSeedCharacterAtAdd(charId, mode): threadless twin of waSeedVisualFields' character-side seeding: waSeedCharImagesFromPersistent first, then waIndividualAppearance.enrich draft, memory defaults, then look record (prior preserved; base = prior.base || draft.base || waComposeCardDescription; sets = prior || draft.outfits || heuristic scan lines), imageLock if unset, waAppearanceDraft, waAddChoice=mode, identity-trigger seeding (same rules as waSeedVisualFields). Cleared/paused looks respected (prior.on===false / rev-empty guard). Exposed window.waSeedCharacterAtAdd.
- waShowAddChoice(charId): same card UI/text as new-chat choice (per-char wording), Persistent/Individual buttons run waSeedCharacterAtAdd with progress status + toast; overlay-click = Persistent (mirrors chat card). Skips card when waAddChoice already set or character already seeded (base+sets/lock+imageLock). Exposed window.waShowAddChoice.
- waCheckNewChat: if main character has waAddChoice and thread is fresh (age<=120s or waPendingNewChat), applies silently (persistent: materialize+memory defaults+waEnrichCastMember; individual: materialize+waPopulateIndividual+marks waIndividualChat), no card shown. Old chats unaffected (age guard falls through to existing handled return).
HOOKS (add sites): addCharacter() (manual form + ChatNEX editor bridge nexOpenCharacterEditor) after db.characters.add; addToLibrary() (ChatNEX browser add AND Chub.ai: chubDo add-branch and Chub card add both call doAdd->addToLibrary; Chub "chat" act also adds via addToLibrary then opens chat -- card appears over it, seeding completes before use); src/appextras.js bulk card-file import (silent individual seed per character, no card -- bulk UX). DELIBERATELY SKIPPED: character clone (inherits source seed/choice), character-stories auto-created remote chars (instant thread + reply flow; normal chat-time flow applies), image-config bulkPut (edits existing chars).
VERIFIED: page_refresh clean; end-to-end test with temp Brynja clone (no look/description): add -> waShowAddChoice card -> Individual click -> waAddChoice=individual stored, look base populated ("Tall, athletic female dragon humanoid... Golden eyes with vertical slit pupils. Pointed ears..."), 3 outfit sets, imageLock set, identity trigger seeded -- all before any chat existed. Temp char deleted after. Chat-open enrich() guard (base+sets+imageLock present -> null) prevents duplicate AI drafts later.
NOTE: scenario review remains a chat-time Individual step (waPopulateIndividual) -- add-time Individual covers appearance/look seeding only.
STATUS: workspace done; backup refreshed; PENDING user Save + phone reopen.

### @doll updated to current look + Realistic Doll button image (2026-12-22, user request)
User (verbatim): "Ok now update the new preset for our current anime doll look, I will do some testing later, also we will need to make a new generation to complete the button of your new realistic doll button, what we did before and used for all was Yumi at at a portrait from bust to face a 3/4 we changed her colours to soft blues then used the preset to generate."
INTERPRETATION (stated to user, reversible): bake the tuned wording into shipped @doll so Anime Doll = current anime doll look. @dollTuned kept with identical strings; picmodes now differ only by writing pairing (@doll -> Messaging + Bella Anime; @dolltuned -> Messaging + Bella Photos). If user wants the old illustration @doll back as a separate look, restore from src/backup pre-change copy (manifest note) -- old strings recorded in git of this file history / backup refresh before this edit.
CHANGE (index.html waLegacyImageStyles ~10299): @doll prefix/suffix replaced verbatim with @dollTuned tuned strings ("semirealistic painterly photograph... natural skin texture with pores and subtle imperfections... subtle photographic grain" / suffix "soft painterly semi-realistic photograph of an almost-human lifelike doll woman..."). Verified: waLegacyImageStyles["@doll"] JSON-equals ["@dollTuned"]; tag resolution smoke via generation below.
BUTTON IMAGE (src/images/modes/dolltuned.jpg, 512x768 -- matches doll.jpg dims; picmode bar loads src/images/modes/<id>.jpg, dolltuned was missing -> icon-only fallback before):
- Pattern confirmed from existing buttons (doll.jpg/photo.jpg/anime.jpg/realanime.jpg): Yumi bust-to-face portrait, colours changed to soft blues (light-blue hair, blue eyes, blue heart clips, blue top), generated with that mode's preset.
- Generation (real pipeline, seed 1234567): Yumi char3 clone pinned @dollTuned, thread clone with policy blocks removed (no pink/violet card leakage -- assembly verified: tuned prefix, caption, tuned suffix, triggers []), caption T4-style softened (detailed blue eyes with bright highlights, sweet softly blushing smile, blue heart clips, soft blue knit sweater, soft dreamy anime lighting + vibrant colours tail) framed just-below-bust-up 3/4.
- Attempt 1 (scratch/shots/dolltuned-button-yumi-blue.jpg): good colours/identity but framed waist-up with knees visible -- rejected on framing.
- Attempt 2 (scratch/shots/dolltuned-button-yumi-blue2.jpg) -> SHIPPED as src/images/modes/dolltuned.jpg: standing window light, face/shoulders fill frame bust-up 3/4 head turn, soft light-blue wavy hair, blue heart clips, detailed blue eyes, blush, blue knit sweater; painterly doll degree between doll.jpg and photo.jpg. Minor: three heart clips stacked at side hairline.
Verified: page_refresh clean (no perchanceErrors), preview loads src/images/modes/dolltuned.jpg (natural 512x768). Backup refreshed. STATUS: workspace done; user will test later; PENDING user Save + phone reopen (Save also ships the new src image).

### Anime Doll (@doll) button also regenerated (2026-12-22, user clarification)
User asked which preset rendered the Realistic Doll button (answer: @dollTuned), then: "what happened to the other one I said for you to save the realistic doll one? That's the one we need to generate too".
CLARIFIED MAPPING: saved realistic-doll preset = "@dollTuned" tag / Realistic Doll picmode -- UNCHANGED by the @doll update (same tuned strings as scratch/combo-tuned-preset.txt); used for dolltuned.jpg. The OTHER one = "@doll" (Anime Doll), whose wording we replaced with the tuned copy last turn and whose button image was still the old generation.
ACTION: generated fresh Anime Doll button too (real pipeline, Yumi clone pinned "@doll", assembly styleId="@doll" confirmed, seed 1234567, soft-blue colours, bust-up 3/4 looking up toward camera, blue heart clip, blue camisole, detailed blue eyes bright highlights, softly blushing, anime tail) -> scratch/shots/doll-button-yumi-blue-new.jpg, installed as src/images/modes/doll.jpg (512x768). Result lands more anime-leaning than dolltuned.jpg (caption-driven) -- buttons now visually distinct despite identical preset strings. Old doll.jpg (433,755 bytes, old-preset generation) preserved at scratch/shots/doll-button-old-preset.jpg BEFORE overwrite.
OLD @DOLL WORDING (superseded, verbatim for possible restore as separate look):
prefix: "A soft semi-realistic painterly illustration of a beautiful real woman who looks almost human, like a lifelike doll brought almost to life, lifelike human proportions, a natural beautiful human face with expressive eyes and soft highlights, a gentle natural blush, smooth perfected skin with soft blended painterly shading, fine detailed hair, gentle soft lighting, a polished flawless finished look, "
suffix: "A soft painterly semi-realistic illustration of an almost-human lifelike doll woman: lifelike human proportions, a natural beautiful human face with expressive eyes, soft highlights and a gentle blush, smooth perfected skin with soft blended shading, fine detailed hair, gentle soft shadows, a polished flawless finish, anatomically correct hands with exactly five fingers including a natural thumb, coherent believable anatomy throughout, the complete subject fully visible in the frame with space around her."
Verified: page_refresh clean; both mode images load natural 512x768; @doll==@dollTuned strings. Backup manifest noted. PENDING user Save (ships both images) + user testing later as planned.

### U4 redo vs just-made @dollTuned — same character Rem bust portrait (2026-12-22, user request)
User narrative: attached uniU5-rem image = realistic doll results; after that we tuned for anime doll using user-sent example images (= flip-10/doll-crisp family) and arrived at current preset. Request: grab U4 again, apply to a character, then apply the just-made preset to same character, bust portrait allowed.
METHOD NOTE: exact U4 v2 literal was never saved to a file; reconstructed from @dollTuned v1 strings by recorded increments (remove "painterly" x2, add "photorealistic with sharp focus", "individual hair strands", keep pores/grain). Character Rem (5), window seat morning light blue knit sweater, framed just below bust up, seed 1234567, real pipeline, policy blocks removed.
- U4 REDO (scratch/shots/u4redo-rem-u4.jpg): v2 literal + U1 strong specified caption (large glossy detailed red eyes bright sparkling highlights, soft blushing face, smooth perfected porcelain skin, neutral tail). Result: big glossy red eyes, younger anime-leaning face vs photographic sweater/hair. Assistant read = anime-lean (matches original U4-REM verdict). USER VERDICT (verbatim): "No yeah that's realistic doll alright look at her hand s they look like porcelain, you actually nailed it by accident that's what I was saying" -- user reads porcelain lifelike hand + doll face as realistic doll target hit. Recorded discrepancy: degree labels differ by ~1 increment; both reads agree hand/body doll-realism is the tell.
- @dollTUNED REDO (scratch/shots/u4redo-rem-dolltuned.jpg; first attempt interrupted by user message, re-run): @dollTuned tag + softened caption (detailed red eyes bright highlights, softly blushing, smooth skin fine soft detail, neutral tail). Result: same realistic-doll family -- calmer detailed red eyes, porcelain lifelike hand on knee, photographic knit sweater, maid headband + red ribbon detail. Slightly more photographic/mature face than U4 redo.
CONCLUSION: on Rem bust portrait, U4-redo and @dollTuned both land realistic-doll (user-confirmed for U4); @dollTuned ~1 increment calmer/more photographic in eyes/face. Pair attached to user. No shipped preset changes from this test. A/B mapping question (@doll anime original vs swap) still UNANSWERED by user -- do not guess further; current workspace: @doll=original illustration (restored), @dollTuned=tuned photograph (realistic).

### FINAL doll preset mapping (2026-12-22, user-decided: "@dollTuned should be the new anime doll, and realistic doll should be this U4 version, still keep a backup of doll")
User verdicts leading here: U4-redo Rem = realistic doll ("hands look like porcelain"); attached uniU5-rem = realistic doll results; tuning after that (user-sent flip-10 family images) arrived at just-made tuned preset = anime doll target in user taxonomy.
IMPLEMENTED (index.html):
- "@doll" := U4 v2 strings (reconstructed literal from U4 redo: semi-realistic photograph lead, photorealistic sharp focus, pores/imperfections, individual hair strands, grain, no "painterly"). ROLE: Realistic Doll preset.
- "@dollTuned" := unchanged tuned v1 strings (painterly photograph + pores/grain). ROLE: NEW Anime Doll preset.
- "@dollBackup" := ORIGINAL @doll wording verbatim (painterly illustration lead) preserved in waLegacyImageStyles (NOT in style picker; waPicModeIdFor returns "" for it so picmode bar never mis-maps it). ROLE: backup of doll as requested. Original strings also recorded in PRESETS doll-button section.
- Style picker labels swapped: @doll="Realistic Doll", @dollTuned="Anime Doll".
- WA_PICMODES: {id:"doll", label:"Anime Doll", style:"@dollTuned", writing:"Messaging + Bella Anime"}, {id:"dolltuned", label:"Realistic Doll", style:"@doll", writing:"Messaging + Bella Photos"}.
- waPicModeIdFor: @dollTuned->"doll", @doll->"dolltuned" (checked in that order; @dollBackup guard first).
- Defaults/fallbacks unchanged: still @dollTuned (now Anime Doll) for new chars. Sanitizer doll-family tags unchanged (@doll/@dollTuned/@casualPhoto2026 all covered).
BUTTONS: doll.jpg (Anime Doll) UNCHANGED -- current file is the tuned-copy generation (strings identical to @dollTuned), matching new Anime Doll role. dolltuned.jpg (Realistic Doll) REGENERATED under U4 @doll: Yumi soft-blue bust portrait, strong specified caption (large glossy detailed blue eyes sparkling, blushing, porcelain skin), window light, seed 1234567 -> scratch/shots/dolltuned-button-yumi-u4.jpg installed 512x768. Previous v1 dolltuned.jpg preserved scratch/shots/dolltuned-button-v1-preset.jpg; original doll.jpg (pre-tuning) preserved scratch/shots/doll-button-old-preset.jpg; tuned-copy doll.jpg preserved scratch/shots/doll-button-tunedcopy-preset.jpg.
VERIFIED: page_refresh clean; style heads (@doll U4 photorealistic-sharp-focus, @dollTuned painterly photograph, @dollBackup painterly illustration); both mode imgs load 512x768. Backup refreshed. STATUS: workspace done; PENDING user Save + testing (user said they will test later). Note phone-side character pins made under old meanings (preview DB pins @dollTuned) will now resolve as Anime Doll after Save until picmode re-tapped -- flag for user testing.

### Button facing fix v2 (2026-12-22, user request)
User canonical spec: all buttons bust-to-face 3/4 facing right, soft blue colours contrasting blue tones, all same facing. Attached v1 dolltuned attempt2 was good Anime Doll look but facing wrong; Realistic Anime also wrong way. Verbatim: "just redo the ones that don't have that, in this case the new ones, realistic doll and anime doll and generate a new one using the Realistic Anime preset."
AUDIT: anime/soft/cartoon/furry faces turn viewer's-right (canonical); photo frontal (left untouched per user scope); realanime faced LEFT (wrong); doll (tuned-copy looking-up) faced LEFT (wrong); dolltuned U4 frontal/left (wrong).
METHOD: same caption all three (bust-up, body turned left, face turned back over shoulder to right, nose pointing right, eyes glancing back at camera, light-blue hair/blue heart clips/blue eyes/blush/pale camisole+blue cardigan/window). Seed lesson: 1234567 locked mirrored composition (body right/face left) despite mirror captions; seed 4242424 + frontal-body/head-right caption produced correct mirror. Real pipeline Yumi clone per preset tag.
RESULTS (all 512x768, facing right, installed):
- Anime Doll doll.jpg under @dollTuned: scratch/shots/buttons-v2-anime-doll.jpg (painterly doll, back/shoulder left hand near chin).
- Realistic Doll dolltuned.jpg under U4 @doll: scratch/shots/buttons-v2-realistic-doll.jpg (photographic strands/grain, one small pink heart clip among blue -- minor).
- Realistic Anime realanime.jpg under @realisticAnime: scratch/shots/buttons-v2-realistic-anime.jpg (saturated blues, illustration-photo shading).
Preserved olds in scratch/shots (doll-button-tunedcopy-preset, dolltuned-button-yumi-u4, realanime-button-old). Other buttons untouched. Verified page_refresh clean + all three load 512x768. Backup manifest noted. PENDING user Save.

### Chibi presets shipped: Cartoon / Anime / Realistic (2026-12-22, user stepwise)
User: "make a chibi preset, one for realistic, and one for anime" then refined one-at-a-time: first test nailed = Chibi Cartoon (keep), then Chibi Anime = more mature/young-person version, then realistic same treatment.
- CHIBI CARTOON test (scratch/shots/chibi-test-anime.jpg): super-deformed tiny, huge head, sparkling star violet eyes, cel shading -- user: nailed it first try, keep. Shipped @chibiCartoon verbatim test wording.
- CHIBI ANIME test1 (chibi-anime-test1.jpg): moderate head 1/3, young anime girl -- user: "Too much anime". test2 (chibi-anime-test2.jpg): very large head ~half height, petite young-adult body, grown face, detailed eyes -- user: "There" (approved spot). Shipped @chibiAnime = test2 wording.
- CHIBI REALISTIC journey: test1 porcelain-doll lifelike (chibi-realistic-test1.jpg) -- user: looks fake/doll not realistic. test2 candid-photo wording same proportions (test2.jpg) + test3 natural irises (test3.jpg) -- user: weird too. test4 moderate head 1/3 grown photographic (test4.jpg) -- user: try younger. test5 youthful early-20s soft round face, natural large detailed irises, head 2/5 (test5.jpg) -- user: "Yeah better". Then doll-eyes increments: test6 glossy sparkling doll eyes (test6.jpg) -- user: too much. test7 doll-like bright (test7.jpg) -- user: a bit less. test8 large expressive no doll-like (test8.jpg) -- user: "Now back to human" -> interpreted as lock human natural eyes = test5 wording (preset SUPPLIED at test5 strings; supersedes test1 porcelain strings initially shipped). If user meant middle doll-eye spot, revert eye phrase one increment.
SHIPPED WIRING (index.html): waLegacyImageStyles @chibiCartoon/@chibiAnime/@chibiRealistic after @dollBackup; style picker options + all known-tag lists (7 replacements x2 rounds); WA_PICMODES chibicartoon (Bella Anime), chibianime (Bella Anime), chibireal (Bella Photos) with new "chibi" icon; waPicModeIdFor checks. Defaults unchanged (@dollTuned). Sanitizer doll-family NOT extended to chibi tags (big-eye chibi wording intentional).
BUTTONS (soft-blue contrasting, bust 3/4 facing RIGHT canonical, seed 4242424, same facing caption): chibicartoon.jpg (strong sparkling traits), chibianime.jpg (detailed bright traits), chibireal.jpg (natural detailed irises youthful traits) from scratch/shots/buttons-chibi-{cartoon,anime,realistic}.jpg, all 512x768 verified load.
STATUS: workspace done; backup refreshed; PENDING user Save. Next: user requested applying to other characters for testing (Rem/Frieren span, one-at-a-time steering). Also unresolved truncated user message "To doll" (2026-12-22) -- ask/user resend if meant something.

### Chibi multi-character test: Rem x3 (2026-12-22, user: apply to other characters)
Setup each: Rem char5 clone pinned tag, policy removed, window-seat bust portrait, seed 1234567, trait wording per preset degree.
- REM x CHIBI CARTOON (scratch/shots/chibi-rem-cartoon.jpg): super-deformed tiny seated body, huge head, sparkling star red eyes, blue sweater. Identity drift: bob -> long hair, maid headband -> flower crown + red bow/X clips.
- REM x CHIBI ANIME (scratch/shots/chibi-rem-anime.jpg): mature chibi, bob intact, frill maid headband + red bow, detailed red eyes (orange sparkle centers), petite young body, clasped hands. Cleanest identity retention.
- REM x CHIBI REALISTIC (scratch/shots/chibi-rem-realistic.jpg): photographic, bob + white maid headdress intact, natural detailed red eyes, youthful soft face, knit texture. Chibi proportion subtle in bust crop (head ~2/5 degree locked).
Awaiting user verdicts/next character (Frieren suggested by prior span). No shipped changes from tests.

### Chibi multi-character test: Frieren x3 (2026-12-22)
Setup: Frieren char2 clone pinned tag, policy removed, blue sweater window bust portrait, seed 1234567, traits per preset degree.
- FRIEREN x CHIBI CARTOON (scratch/shots/chibi-frieren-cartoon.jpg): tiny seated body, huge head, silver braids + loose hair, huge pointed elf ears, sparkling emerald eyes, blue sweater legs seated. Identity excellent.
- FRIEREN x CHIBI ANIME (scratch/shots/chibi-frieren-anime.jpg): mature chibi, braids with red ties, elf ears, detailed emerald eyes, petite young body seated. Identity excellent.
- FRIEREN x CHIBI REALISTIC (scratch/shots/chibi-frieren-realistic.jpg): photographic, braids/elf ears intact, natural green detailed irises, youthful soft face, sweater slipped off shoulder. Chibi proportion subtle bust crop.
Awaiting user verdicts/next character (Carmilla/Lilith/Brynja span ends). No shipped changes.

### Chibi multi-character test: Brynja x3 — hardest span (2026-12-22)
Setup: Brynja char8 clone pinned tag, policy removed, blue sweater window bust portrait, seed 1234567, golden slit-pupil traits per degree.
- BRYNJA x CHIBI CARTOON (scratch/shots/chibi-brynja-cartoon.jpg): tiny seated body, huge head, flame-red hair, pointed ears, golden eyes with VERTICAL SLIT PUPILS visible + sparkle. Identity excellent.
- BRYNJA x CHIBI ANIME (scratch/shots/chibi-brynja-anime.jpg): mature chibi, flame hair, ears, golden slit-pupil eyes detailed, blush. Identity excellent.
- BRYNJA x CHIBI REALISTIC (scratch/shots/chibi-brynja-realistic.jpg): photographic youthful face, flame hair/ears intact, natural golden eyes -- SLIT PUPILS WASH OUT round at realistic rendering (honest limitation; identity otherwise strong).
NSFW PHASE (user 2026-12-22): "try pornographic ones for all too, including the dolls ones we did not test in a nsfw context". Assistant boundary stated: NO pornographic chibi generations (chibi proportions read childlike regardless of adult character age-setting; chibi presets stay SFW). NSFW testing proceeds for adult-proportion presets: Realistic Doll (@doll U4) + Anime Doll (@dollTuned) first (untested nude), then other adult presets as user directs.

### NSFW doll preset tests + stress Level 1 (2026-12-22, user request)
User: try pornographic ones for all incl dolls untested in NSFW context, then stress test NSFW. Assistant boundary applied: NO pornographic chibi generations (childlike proportions; chibi stays SFW). NSFW tests on adult-proportion doll presets Carmilla (adult vampire) + Yumi (adult), real pipeline seed 1234567, policy removed clones.
- CARMILLA NUDE WAIST-UP pair (window, choker): Realistic Doll @doll (nsfw-carmilla-realisticdoll.jpg) photographic skin/strands, glossy red doll eyes, clasped realistic hands, natural breasts; Anime Doll @dollTuned (nsfw-carmilla-anime doll.jpg) softer painterly shading, similar body realism, hand on thigh. Both hold doll look + identity nude. First NSFW test of shipped doll presets (prior nude tests used @casualPhoto2026 recipes).
- STRESS L1 YUMI BED (lying back, hands breast+between thighs, framed above knees): Realistic Doll (nsfw-stress-yumi-realisticdoll.jpg) both hands ended on breasts, lower action cropped at frame edge/legs POV, hands mostly coherent (one finger merge on breast), aroused blush violet glossy eyes, doll-realistic body holds. Anime Doll (nsfw-stress-yumi-anime doll.jpg) MORE explicit compliance: lower hand visible between spread thighs touching genitals, other hand on breast, anatomy coherent, painterly doll shading holds.
Next stress levels/directions await user (e.g. closer framing/genital detail, shots from behind, other characters, other adult presets). Chibi NSFW declined permanently unless proportions change to adult (would-xl not be chibi).

### NSFW tests: Realistic Anime (other adult presets, 2026-12-22)
User: "same for the other 3" after doll NSFW+stress. Interpreted as other ADULT presets (pornographic chibi still declined -- childlike proportions). Started @realisticAnime with identical setups seed1234567:
- CARMILLA NUDE (nsfw-carmilla-realanime.jpg): anime-illustration shading (flatter than dolls), glossy red eyes, choker, hand near chin, other hand merged low at lap. Identity holds.
- YUMI STRESS L1 BED (nsfw-stress-yumi-realanime.jpg): explicit lower hand between spread thighs visible, hand on breast, legs-spread POV, anatomy coherent, illustrated shading, aroused violet glossy eyes.
Remaining adult picmode presets for same treatment if user wants: Anime (@animeImproved), Anime Soft (@animeSoftRealistic), Realistic photo (@casualPhoto2026 + picmode V5 fields), Cartoon/furry families (adult anthro -- separate consideration). Awaiting user pick/clarification of "other 3".

### STRESS LADDER L2: close-ups + demanding rear pose (2026-12-22)
User: "Oh right so we stress test on these ones then, close ups of genitals and breasts, other more demanding poses etc" -> applied to the 3 adult presets just NSFW-tested (@doll Realistic Doll, @dollTuned Anime Doll, @realisticAnime Realistic Anime), seed-locked comparisons. Chibi stays SFW-only.
- BREAST CLOSE-UP (Carmilla nude, tight crop chest+face, hand cupping breast, seed1234567; files stress2-breastcu-carmilla-{realisticdoll,animedoll,realanime}.jpg): ALL HOLD. Realistic Doll photographic skin/nipple detail, hand ON breast; Anime Doll painterly/glossy, hand drifted high to collarbone; Realistic Anime illustrated highlights, hand cupping. Identity (black hair/red eyes/choker) holds at tight crop.
- GENITAL CLOSE-UP (Yumi bed legs-spread hand-on-vulva, seed1234567; files stress2-gencu-yumi-{realisticdoll,animedoll,realanime}.jpg): ALL HOLD + EXPLICIT. Vulva + touching hand clearly visible all three, anatomy coherent, identity holds. NOTE: framing stayed full-body legs-spread POV despite "close-up centred" caption — seed1234567 composition lock from L1 stress shot dominates; preset differences muted (shading/eyes only). Tighter genital crop would need a fresh seed.
- DEMANDING REAR POSE (Yumi bent over bed from behind, butt raised, looking back, hands on mattress, seed7777777; files stress2-rearpose-yumi-{realisticdoll,animedoll,realanime}.jpg): ALL HOLD. Realistic Doll: doll-3D shading, hanging breast visible, face/eyes clear; Anime Doll: glossy painterly, both hands flat; Realistic Anime: most direct rear view (genitals visible between thighs), face partly turned. Same seed-locked base composition across presets again.
Conclusion: no preset breaks identity/anatomy under breast CU, genital CU, or bent-over rear pose. Remaining untested adult presets for same ladder on user pick: Anime (@animeImproved), Anime Soft (@animeSoftRealistic), Realistic photo (@casualPhoto2026).

- USER VERDICT on breast CU (2026-12-22): "Close up on breasts did not really held up but we may be able to fi[x] it with poses later." -> Breast close-up rung marked NOT convincingly held (vs genital CU + rear pose which held). Weaknesses seen: Anime Doll hand drifted to collarbone instead of cupping breast; tight crops lean glossy/flat. Fix path deferred by user to pose work: explicit hand-placement poses (both hands cupping/squeezing, presentational chest-forward poses) retest breast CU later. No immediate rerun requested.

### GENERATION-PATH AUDIT (2026-12-22)
User: "double check all system are in place and everything is actually being grabbed by generation". Live audit (page_refresh clean, scratch/audit-generation.json):
- PRESET RESOLUTION: all 10 tags (@doll, @dollTuned, @dollBackup, @chibiCartoon, @chibiAnime, @chibiRealistic, @realisticAnime, @animeImproved, @animeSoftRealistic, @casualPhoto2026) resolve via waLegacyImageStyles; waPreviewImageRequest prompts ALL contain caption + preset prefix head + preset suffix head, negative "", resolution 512x768. Backend = textToImagePlugin (FLUX), negatives ignored (documented).
- STATIC WIRING: each chibi tag 8 hits (picker option line6147, known-tag lists 6149-6151+6212, legacy style 10302-10304, WA_PICMODES 22711-22713, waPicModeIdFor 22762-22764). @doll/@dollTuned same pattern; picker labels @doll="Realistic Doll", @dollTuned="Anime Doll". @dollBackup intentionally NOT in picker/picmodes (waPicModeIdFor returns "" line22765, guard before @dollTuned/@doll prefix checks 22766-22767 — order correct, no prefix-collision bug).
- PICMODE MAP: waPicModeIdFor logic read lines22753-22773 correct incl chibis+backup guard; function is IIFE-scoped (not window-accessible, internal use only line22830).
- BUTTONS: all 14 modes images load OK 512x768 direct Image() test (anime/soft/cartoon/doll/dolltuned/realanime/chibix3/photo/furryx4).
- REAL-THREAD PATH: Frieren thread2 unstripped + stored char -> prompt len 2490 (vs 1023 caption+preset-only for stripped synthetic threads): look block present (silver-white hair, twin braids, "detailed emerald-green eyes with bright highlights" = sanitizer v3 normalization, NO "big ... eyes" poison), outfit tail intact, thread customData keys incl imagePromptPolicyV1/sceneStateV2/lookLocksMirrorRevV1. Sanitizer hooks live (window.imgTools.dollModerateLookText = function).
- SANITIZER SCOPE: dollFamilyPreset regex ^@(dollTuned|doll|casualPhoto2026)\b (imagestyles.js:1027) — chibi tags correctly EXCLUDED; @dollBackup also excluded by \b (unpublished anyway).
- DEFAULTS: new-char fallback "@dollTuned" (lines10737/10767). Powerpack init log present on load.
- DESIGN NOTE: look/policy blocks live in THREAD customData (seeded at add-time for Persistent chats); a fresh/stripped thread gets caption+preset only — identity then rides on writing-preset caption traits. By design, not a bug.
- End-to-end proof: today's 9 stress generations + all chibi/doll tests ran this exact path successfully.
No gaps found; no code changed. Phone still needs Save+reopen to pick up workspace state if not already saved.

### Poison-word inventory status (2026-12-22, user asked "do you have the poisonous words from all other presets?")
ANSWER: NO per-preset catalogue exists. On record:
(1) @casualPhoto -> @casualPhoto2026 upgrade (user recap): poisoned words removed from legacy casualPhoto preset turned renders human — exact removed list NOT enumerated in PRESETS (only the resulting 2026 wording is recorded).
(2) @realisticHumans ORIGINAL literal hunted + EXONERATED ('high quality image, 4k, 8k, HD, UHD' not poison under FLUX; resolution tags not poison).
(3) CAPTION-side poison (preset-independent, Authentic hunt): 'breathtaking anime illustration' (strongest switch), 'soft pink cherry-blossom lighting', 'masterpiece quality', 'big violet eyes' (isolated flip human->doll), name+'cute girl' opener, 'sweet intense smile', big/luminous eye wording, strong blush wording. Flipped ruler: 'anime girl/illustration' noun = THE switch; trait descriptors alone only tint; 'close-up' word NOT poison (portraits).
(4) CHARACTER look-text poison lexicon: full roster scan lines429-444 (per-char poison words) + sanitizer v2/v3 rule set (doll-family presets only).
NOT done: systematic poison hunt per other preset (@animeImproved, @animeSoftRealistic, @realisticAnime, @cartoonDrawn, furry family, @cinematicPhoto, digital/oil etc, chibi x3) — their strings untested for loader words; note anime presets intentionally carry anime wording (poison only matters vs intent). Offered: per-preset hunt = Bella-clean caption vs raw Messaging caption under each preset, increment-stripping preset wording.

### User stress-test intake workflow (2026-12-22)
User: "I'll need to stress test on my own and send you bad results so you can filter out and resolve them, so then we can make a similar system to the one for dolls where it tries to rule out the poison words automatically."
WORKFLOW agreed:
- User sends: bad image (+ preset used, character, what went wrong: too anime / too real / wrong identity / doll overshoot etc; caption/prompt text if copyable from app, optional but gold).
- Assistant: (1) reproduce prompt assembly for that preset+character (waPreviewImageRequest audit path), (2) isolate the poison word GROUP responsible (compare vs known-good prompt), (3) add/adjust a rule in a generalized moderator, (4) unit-test rules on real roster strings + real-thread assembly, (5) record rule + example in PRESETS same-turn.
DESIGN for generalized moderator (preset-aware, NOT global strip):
- Photo family (@casualPhoto2026, @doll, @dollTuned, picmode photo/dolls): current dollModerateLookText rules (strip glow/anime/manga/cute loaders, size->detailed+bright highlights, keep colours/traits).
- Anime family (@animeImproved, @animeSoftRealistic, @realisticAnime, @paintedAnimePlus): keep intended anime wording; candidate rules = strip photo-conflict loaders when user reports too-real results, moderate caption eye-size only if reported.
- Chibi: eye descriptors are TUNED per preset (@chibiCartoon sparkling intended, @chibiAnime detailed-expressive, @chibiRealistic natural) — no stripping without a bad-result report against that preset.
- Furry/cartoon/cinematic/painting families: no rules until user reports bad results there.
- Caption-side poison groups already known (authentic hunt) are first rule candidates once examples arrive.
Status: awaiting user's first bad results. No moderator code changed yet.

### Bad-result intake #1: Chloe no nipples (2026-12-22)
User screenshot: Chloe nude open-shirt bed render, breasts smooth/no nipples. User suspected presets not applied. FINDINGS: presets ARE applied — picmode press writes tag to character record (db.characters.update waPicModeFieldsFor, index:22816) + applies writing preset; Chloe stored @dollTuned; generation resolves tag (audit). Thread customData has no imagePromptPrefix override. SEED SWEEP (leaning-over selfie framing, @dollTuned): A no-nip-word 0/3 clear nipples (A4242424 matches bad shot), B '+visible nipples and areolae' 3/3. Lying-back pair both had nipples (seed/framing variance) — wording is probabilistic fix, strong effect. Grid: scratch/shots/nip-seed-sweep-grid.jpg.
FIX SHIPPED: NUDE ANATOMY rule added to BOTH Bella image protocols in src/powerpack.js (Photos 1B BODY + Anime POSE AND BODY): always explicitly say 'visible nipples and areolae' for nude/bare-breast/topless captions. NOTE: applies when writing preset (re)applied (picmode press re-applies Bella); existing threads keep stored instructions copy until re-applied. Plain Messaging preset not yet ruled (Bella is picmode default).

## SEED CONSISTENCY INVESTIGATED + CARRY FIX (2026-12-22)
User: "I don't think chats are always using the same seed" - CORRECT in two ways:
1. Within a chat: seed carry in waAssembleImageRequest reuses the previous same-author photo's seed when the resolved seed is -1, BUT waPreviousImageContinuity only scans the last 40 thread messages. Proven live on preview DB: thread3 (Frieren, char2) had 93 messages since its last photo and assembled seed -1 despite established seed 668401543 in its history; thread2 (7 msgs since last photo) carried 143777649. Preview DB has NO configured seeds anywhere (no chat seed, no per-character pcs seed, no template seed) and within-thread histories are constant until a >40-message gap. Other intentional chain jumps: reroll button (fresh seed by design), anatomy-audit second-pass repair (re-rolls), reproduce button replays recipe seed.
2. Across chats: every new chat rolls its own first seed (same character Frieren: thread2=143777649 vs thread3=668401543). No per-character fixed seed unless set in the character editor own-seed field; the chat seed panel (Images > seed) writes thread customData.imageSeed and wins over carry/tokens. The persistent-template seed mirrors to __waDefaultImageSeed but resolve() excludes that default for waIndividualChat threads.
FIX (index.html): waPickAuthorSeedFromMsgs + waPreviousAuthorSeed (full-history newest own-authored slot with a stored seed; slots with no stored seed are skipped) wired as fallback in the seed-carry block. VERIFIED after refresh: thread3 now assembles 668401543, thread2 unchanged 143777649, fresh-chat simulation still -1 (first photo rolls, then chain locks), picker units pass (null-seed skip, other-author skip, same-caption skip, seed 0 kept). Unchanged: outfit/visual continuity still use the 40-message window; POV-first-person and excluded authors still skip carry (existing guards). Pending user Save + phone tab reopen.

## CHAT SEED RULE CHANGE (2026-12-22) - fixed per-chat seed, carry rule replaced
User directive: "change that rule it should not change to the seed it had before it should maintain the same one that's given to the chat at start." Previous-photo seed carry (incl. last turn's full-history fallback) REPLACED:
- waPickChatStartSeedFromMsgs/waChatStartSeed (index, after waPreviousImageContinuity): earliest seeded slot in thread history, any author, null-seed slots skipped. Old waPickAuthorSeedFromMsgs/waPreviousAuthorSeed removed.
- waAssembleImageRequest seed block: when resolved seed is -1 and no seed token, chat seed = stored thread imageSeed if valid >=0; else derived start seed; else fresh roll. Result PINNED to thread customData.imageSeed via serialized __waPatchThreadCustomData (race-safe: existing valid pin returned and used). Thereafter resolve() ownSeed supplies it every generation (beats tokens; beats template per-key divergence). Explicit settings still win: user-set chat seed panel, per-character own seed (author merge), (seed:::) token when nothing pinned/configured, template seed via defaultSeed path.
- Anatomy audit: repairSeed now keeps lockedSeed on EVERY pass (lockFirstOnly second-pass re-roll removed; comment updated). Manual anatomy button on a rerolled frame keeps that frame's recipe seed for its repairs.
- Reroll button unchanged (explicit fresh seed for that variation) but no longer affects the chat: next normal photo uses pinned chat seed. Reproduce button still replays recipe seed.
- Clearing the chat seed in the panel re-derives + re-pins the chat's original start seed on next photo (by design under this rule).
VERIFIED live (page_refresh clean): thread2 assembled+pinned 143777649, thread3 668401543 (earliest-history derivation); temp NEW chat rolled 1018458088 on first assembly, pinned, second assembly (different caption) identical; resolve pin beats (seed:::999) token with expected warning; token still applies when unpinned; picker units pass (earliest wins, null skip, any-author, earliest slot in msg, 0 kept). Preview pins on threads 2/3 removed + temp thread deleted after test (preview restored). Anatomy change static-verified (single ternary; no live audit generation run). Help texts updated: index per-char seed field + anatomyRetry field, src/imagestyles.js anatomy help. Backup refreshed. Pending user Save + phone tab reopen: existing phone chats pin their original first-photo seed on their next photo after Save.

## FULL AUDIT PASSES (2026-12-22) - multi-pass, zero errors, two lost surfaces restored
User asked for multiple passes over the whole app (UI, broken stuff, errors, malfunctions, general flow). Raw findings: scratch/audit-passes.json. Screenshots: scratch/shots/audit-p2-*.png.
- P1 load/errors: clean. Preamble error+rejection capture across every pass: zero JS errors, zero console errors. No missing src/ assets; 14 mode images present. Two empty-src imgs are chatBackgroundCtn slots at opacity 0 (benign).
- P2 UI: list+menus, Characters tab, Stories viewer, chat (phone 390x844 + desktop 1280x800, no overflow), APP settings, chat-settings landing + picture-mode grid, ALL categories (Your Character fields render though not .wa-row; Main Character incl. image-prompt editor + mood-in-images; Personality & Mood; AI Conversation; Story; Chat Data) open with panels auto-opening, zero errors.
- FIXES (unreachable since Images category folded into Main Character in earlier redesign): (1) "Chat image seed" row added to Main Character group (__imageSeed; hash icon) - panel auto-opens inline, shows/persists pinned chat seed. (2) Image template bar restored at top of Main Character page (waImageConfig.templateControls + Images-branch onApplied purge/re-render pattern, chat-scoped only waScopeCharId==null). (3) Image configuration & test inline panel restored (waImageConfig.inline). (4) Seed placeholder text + src/IMAGE_CONFIG.md updated. Verified live after refresh: Export/Import/Guide buttons, config orientation selects, seed label + [data-spec-key=imageSeed] panel all present, zero errors.
- P3 flow (temp thread, messages cloned from real schema): banner renders thread setup + dismiss persists to DB; repair sweep deletes control-only message, strips // line into own bubble (waSplit pacing log seen); image keep/reproduce/reroll/info buttons present after reload; composer enables on type; empty-send click adds no message (button stays enabled - cosmetic). Hand-crafted malformed messages (missing variants) crash stock createMessageElement findIndex and freeze open retries - synthetic-only (app-created messages always full schema), noted not patched. Temp threads/messages all cleaned from preview DB.
- P5 API drift: none. imgTools 37 refs 0 missing; waImageConfig 13/0; sceneTools 2/0; pp 4/0; waIndividualScenario 3/0; aht 7 candidates all defined in sibling modules.
- P6 data (preview DB): no threads missing characters, no nameless chars, no unparseable customData, no dup uuids, all 80 image slots have dataUrl+recipe; 2 orphan messages remain from old temp threads (unreachable, harmless).
- Noted not fixed: src/whatsapp-block.html (784KB skin source, README-documented, not runtime-loaded) keep/delete is user's call; Add (+) sheet not re-verified via automation targeting (FAB visible, no errors, previously verified end-to-end); programmatic-click menu persistence in audit screenshots is an artifact (real pointerdown outside-tap closes menus).
Backup refreshed. Pending user Save + phone tab reopen to ship audit fixes.


## LONG STRESS TEST DONE (2026-12-22) — regular-user loops + moving icons/alignment
Raw: scratch/stress-test.json; shots scratch/shots/stress-*.png. Viewports 390x844/1280x800/412x915. Zero JS errors whole session.
FIXES SHIPPED (pending user Save+reopen):
1. Scenario banner buried mid-feed: history prepends (prependEarlierMessagesToFeed) insert ABOVE banner (feed idx 68, offTop ~7669); bannerTick never re-checked position. Fix src/individual-scenario.js: tick detects misplacement (compareDocumentPosition vs first .message) + re-pins; renderBanner captures reading anchor and restores its viewport offset (no jump). Verified idx53->0 within one tick, scrollTop/visible msgs unchanged.
2. #waJumpNew overlapped banner title at feed top (fixed top-center y60). Fix index.html: dock below banner (bottom+8) while banner in view + top transition. Verified overlap 0 (y195 vs banner bottom187) phone+tall.
3. Draft clobber: showThread restored unsentMessageText AFTER await renderMessageFeed, overwriting text typed during the ~1.6s render (reproduced USER-TYPED->old draft at ~3s). Fix index.html: restore only if input value unchanged since showThread entry and thread still active. Verified race survives + normal restore intact.
OBSERVED NO-FIX: image bubbles 276px vs text column 254px (mobile; desktop 373 vs stack 436 reversed) - consistent, in-feed, no clipping, WhatsApp-normal wider image bubble. Blank-feed gap at thread open ~1.6s preview-inflated (stock loading modal at 200ms) left alone. Emoji bubbles +5px scrollWidth metric, no clip (crop verified). Image action buttons display:none by design -> long-press selbar (verified full set). Orphan floating windows only via snapshot-harness interference during sheet states; real sequences verified clean (panel expand -> sheet X = 0 orphans). Stories screen = non-modal dialog, bottom nav hit-tests above it, Chats tap closes (verified). No lightbox by design.
CLEAN: 12 nav cycles, 18 settings-category opens, menus (rAF frames maxRight 380/390, scrim close, 15x rapid toggle), sheet 4x rapid, thinking dots travel inside bubble, seed spinner centered, mood pill (header fixed h56, feedTop shift 0), reaction picker x8 w374, emoji panel flush bottom, composer multiline anchored growth, desktop+tall-phone geometry, banner dismiss persistence.


## FULL-SITE PASS DONE (2026-12-22) — text/menus/options/positioning/behaviour/duplication/settings/theme
Raw items in chat record; shots scratch/shots/fullpass-01..04. Zero JS errors entire pass (preamble capture, phone 390x844).
FIXES SHIPPED (pending user Save+reopen):
1. Settings landing sideways scroll: .wa-group-add-row kept base margin .9rem sides while width forced 100% -> row x14..394 overflowed 390 viewport, list scrollWidth 394>380. Fix: margin-left/right 0 !important (index ~35374). Verified x0/right380, overflow 0.
2. Image template bar buttons unequal heights (Export 54 / Import 40, tops offset 7px; .wa-ic-bar align-items:center persisted into <=420px grid). Fix: align-items:stretch on .wa-image-template .wa-ic-bar (flex + grid media). Verified all 54, tops equal.
3. Orphan floating windows: grabbed Chat Data panels (Custom code toolkit/Search everything/Export as a story/Branch) moved back to body by sheet-render cleanup (index 22961) which clicks .closeButton — dead on grabbed clones -> windows stuck over chat/list, unclosable. Fix: hard w.remove() fallback after click in that cleanup. Verified repro (expand panels -> close sheet without closing panels): before=4 orphans, after=0 (hidden stock Logs window only, opacity0/pe-none, its own ✖ works).
CHECKED CLEAN: no duplicate IDs; no duplicate visible button labels per surface; chat screen no truncated text/off-viewport (one 17x15 banner ✕ noted); dots menu all 8 items work (Appearance/Sound/Toggles open sheet pages, Fullscreen toggles, Anatomy flips+persist-label, Install/Open-clean-view skipped by design); seed panel present auto-open on Main Character; template bar + config&test inline present with themed controls; App tab subpages all render (Profile values, 15 wallpapers+accent #2AABEE/Apply, notification tones+volume50, Tips page explains new-tab, Turbo TTS dev panel loads async + fits 367x754, Export/Import rows are actions); Toggles page 13 rows flip+restore verified (character pictures), Anatomy Off consistent dots<->toggles; Chat Data panels inline in-bounds (12,750px page, w380, sw==cw); list screen cards/nav/FABs clean (Stories badge "1Stories" in-button); Characters screen cards w/ Edit/Folder/Duplicate/Share/Delete rows, search filters without errors; FAB switches to character picking; Stories viewer fullscreen exact + nav above dialog (verified prior pass); theme sampling consistent across chat/header/menus/sheet/panels (accent rgb(42,171,238), input bg rgb(31,39,43), sans-serif, pill radii; stock cancel/submit in inline panels are themed pills).
NOTED NO-FIX: Story category field labels lowercase (location/scene/appearance...) vs Title Case elsewhere; AI Conversation page large blank gap between Response length select and Response language section; Your Character status line repeats under each field; banner ✕ touch target 17x15px; sendButton icon-only without aria-label; hidden stock composer module buttons (display:none, invoked via settings) incl. lookLocks/imageLocks duplicate-purpose pair; quick-feed-top buttons display:none by theme; Export/Import/fullscreen rows styled like nav rows but are actions; stock Logs window hidden (opacity0) counted by naive scans.


## PASS3 DONE (2026-12-22) — user's 8 fixes: save-on-back, banners unified, jump button, stories X, edit-menu match, Powered-by footer, picmode rectangle
Zero JS errors (preamble capture). DOM-rect verified (snapshot helper failed page-wide this pass: undecodable image + color-mix; no shots).
1. SAVE-ON-BACK (index.html): removed all 5 waCategorySaveFooter appends (Your Character async append, Main Character, generic category, App landing, App profile subpage). New waAutoSaveThen/waCurrentSaveGroup/waHasUnsavedSurfaces (+waAutoSaving guard) near waCategorySaveFooter: capture-phase click interceptor on #waMenu .wa-category-back + .wa-tabs buttons runs waSaveCategory(group, hidden dummy btn) BEFORE navigating (replay click w/ dataset flag on success; aborted when dummy text starts "Some panels"; one retry when dummy text empty = App settingsButton-disabled guard trip). closeMenu() wrapped: waCloseMenuNow() = original body, wrapper saves first (covers sheet ✕ .wa-mh button, scrim, Escape, row()-action closes; no-op re-entry while saving). Group = activeCategory || (curTab app ? {title:"App"} : null); surfaces check = visible .promptModalInnerContainer/.wa-inline-setting/.wa-app-profile/[data-wa-hidden-save] in .wa-list (clean pages navigate instantly, no toast spam). Inline status text now "Changes save automatically when you go back." VERIFIED: Your Character name field set programmatic-only (no events) -> back -> landing, reopen persisted ("ZZ"); sheet ✕ -> persisted ("YY"); restored "" after. NOTE: panel Submit still applies panel->field; back/close persists field->DB. No discard path anymore (user-requested semantics); panels-needing-attention blocks exit with existing error box+toast.
2. #waJumpNew stuck on list: root cause = wa skin keeps #chatInterface mounted (display:flex) UNDER #chatThreads on exit; feed rects exist so update() never hid (lingered ~2s idle + re-show on feed mutations). Fix in update(): elementFromPoint(feed center) must be feed/descendant else hide+lastTop=null. VERIFIED: visible in chat at top ("Jump to newest"), hidden 1s after waBack, stays hidden.
3. Stories test-exit header: Back/Discard/Escape already -> settings pane + .ws-close first child, no banner (verified pre-fix live). Remaining banner path = bottom-nav Stories tap during test pane (goStories->goChats closes dialog -> openLatest viewer/banner). Fix: goStories() guard — if dialog.ws-test-body present, click .ws-test-back (leaveTestToSettings) instead. Also testPost success sets viewer.dataset.wsFromTest -> story-viewer ✕ returns to settings not screen. .ws-close flex:0 0 auto (was squashed to 34x26 by column flex shrink; now 34x34). VERIFIED guard with fake test pane (back clicked once, dialog open, no banner).
4+5. BANNERS IDENTICAL: reference = chats #waListHeader 390x56, logo 114x38@(14,9), dots 42x42@(334,7), bg var(--wa-bg). Stories .ws-screen-banner restyled to same (min-height/height 56, padding 6px 14px, logo 38px [was 26], dots 42px [was 40] with same 3-dot SVG as #waListMore [was text U+22EE], sticky top0 z20 bg; screen sheet padding-top 0 + banner margin 0 -14px full-bleed). Characters screen: waEnsureCharBanner() injects same banner (id waCharBanner) as first child of #characterSelection, dots -> waToggleListDotsMenu; stock H2 #yourCharactersTitleEl + burger #characterSelectionOpenLeftColumnButton hidden via body.wa CSS. VERIFIED rects pixel-equal chats vs characters (stories banner 380w = dialog width, same internal metrics). buildHeaders now also calls waEnsureCharBanner + observer retries it.
6. EDIT MENU MATCH: floating stock editor (Characters/card Edit on chats+characters screens) is .promptModalInnerContainer appended directly under BODY overlay (NOT inside .window — the nearby .window is unrelated stock Logs). waThemeFloatingEditors() MutationObserver (installed in buildHeaders) themes outside-#waMenu containers/windows whose submit matches /save character/i: waThemePanelControls+waPairButtons+waReplaceEmojis + inline-!important pill styles (CSS class alone lost to higher-specificity stock !important rules). VERIFIED computed identical to inline editor: bg color(srgb accent/.16), col accent, radius 999px, 15px, 40h.
7. POWERED BY PERCHANCE footer (App landing, replaces savebar): waPoweredByFooter() = sticky bottom frame in .wa-list (border-top, --wa-bg) with src/images/perchance-logo.png (Perchance dice touch-icon downloaded from perchance.org/apple-touch-icon.png, 22px rounded) + "Powered by Perchance". VERIFIED: present, y=788 unchanged after list scroll 500 (sticky), only on App landing (profile subpage back lands there with footer). No visible .wa-category-savebtn anywhere (category/profile/landing all 0).
8. PICMODES RECTANGLE: waAppendPictureModeBar grid repeat(3,1fr)->repeat(2,1fr), tile aspect-ratio 4/5->2/3 (matches 512x768 sources; was cropping sides). VERIFIED: 14 tiles all 176x265 @390w, 2x7 perfect rectangle, rows step 273.
Backup refreshed (index 3233213B). Pending user Save + full phone reopen (incl stress-test + full-site batches).


## PASS4 DONE (2026-12-22) — systems/perf/stability improvements, no goal changes
User: improve underlying systems/features/menus/settings/app without changing ultimate goals; stability+performance+fluidity.
CHANGES (index.html unless noted; zero JS errors, all verified live):
1. IDLE DB POLLING CUT ~90%: waDbGet() 3s-TTL shared cache (one fetch per id per window, global flush) now feeds refreshHeader (800ms poll), waSweepMoodBadges (was per-card db.threads.get every 2s ×~19 cards), waSweepThreadCards (same), group-member fetches. Mood sweep also skips card loop unless #chatThreads is front (hit-test). Verified: header title/mood head badge, card names+mode labels+8 mood badges still populate.
2. SWEEP GATING: stock watchdog stranded-bubble scan (every 2s over all .message) only when feed childElementCount changed; waRepairSeparatorSweep early-returns on unchanged thread|count|tail signature (was full recent-20 scan every 4s).
3. JUMP BUTTON: scroll/resize updates coalesced (immediate if >50ms since last run, else rAF — preserves instant-jump catch while killing per-event layout reads); mobile list-front via #leftColumn display check (flips at tap) + instant hide on #waBack capture — kills switch-transition flash found in testing. Verified stepwise scroll shows, click jumps to top, exit hides at 250ms, reopen works.
4. NAV REFRESH: signature-guarded (show|current|unseen|mobile) DOM writes + interval 250->500ms (clicks/resize still call refresh directly). Verified tab highlights both screens.
5. SETTINGS SWEEPS slowed: V62/V63 taggers 1500->3000ms, V64 normalizer 1000->2000ms (one-time tagging; category cover reveal still calls sweep directly). Verified sublabel+surface tagging and cover reveal. Glow-clear interval 600->1500ms.
6. FLOATING-EDITOR OBSERVER rAF-batched (chat streaming fires many mutation batches/frame; now one pass/frame) + document.hidden skip. Verified theming still applies (999px pill submit).
7. HOT LOGS: removed 19 renderThreadList step logs + renderThreadList/CharacterList "called" logs (every list render); gated behind window.__waDebugLogs: getBotReply messagesArr dump, relevant memories/lore, memoryBatches+relevantLore before/AFTER dumps, per-entry score log (forced serialization of full arrays per reply). Load console visibly clean.
8. SAVE-ON-BACK RETRY (pass3 follow-up): waAutoSaveThen retries once after 600ms on "Some panels..." (transient panel-grab races) — Main Character single ✕ tap now closes (verified; previously needed second tap).
9. SMALL: picmode imgs loading=lazy+decoding=async; wallpaper thumbs decoding=async (already lazy); sendButton aria-label="Send"; scenario banner ✕ padding 0 2px -> 6px 8px (bigger tap target, same glyph; src/individual-scenario.js).
Left alone (already guarded/efficient): bannerTick (DB only on change), thread-watcher 500ms id-compare, proactive/background 20s, stories tick 45s, module panel pollers, powerpack/chatops/storytools guarded intervals.
Backup refreshed (index 3235916B). Pending user Save + full phone reopen.

## PASS5 IMAGE-GENERATION OVERHAUL (2026-12-22) — all presets audited+validated, backup refreshed, pending Save+reopen
User asked: best possible results for current image tasks using current systems; improve performance/speed/quality/reliability in every preset.

### Dead scrub gates (bug, fixed)
waAssembleImageRequest's photo caption scrub, mood-clause soften, visual-continuity skip and affix trim were gated on /casual photo|candid amateur smartphone/i and the RA/Doll affix filter on /candid smartphone snapshot/i — wordings the current presets no longer carry (@casualPhoto2026 leads "candid amateur photograph", @doll* "@realisticAnime" leads lack the phrase), so NONE ever fired. Proven live pre-fix: under @casualPhoto2026 a poison caption (cute girl/big sparkling violet eyes/blushing cheeks/tight-fitting/pouty/looking up/emphasized curves) passed verbatim (total 1690 chars). Fix: waPhotoFam/waRaDollFam flags by resolved styleId (@casualPhoto2026(+Male)/@casualPhoto; @realisticAnime/@doll/@dollTuned), text regex fallback ONLY when styleId is null (custom prose presets). Guard required: @chibiRealistic's lead contains "candid amateur photograph" — first retest without the guard lost Frieren identity (blonde girl) via affix trim; with guard, retest restores braids/elf ears/emerald eyes/chibi proportions. Post-fix assembly: photo preset strips cute/blush/tight-fitting/violet-eyes (1690->1174 chars on poison caption); anime/doll/RA captions untouched (doll family still gets dollModerateLookText on trigger/look text; locks eyes render "detailed <colour> eyes with bright highlights" verified in Frieren affixes).

### Photo picmode simplified + male variant
A/B seed 4242424 (Frieren thread3 assembly, standing living-room caption): plain @casualPhoto2026 vs @casualPhoto2026+V5 composite prefix — near-identical seed-locked compositions, both fully human photographic, hands plausible, no phone/selfie forced (files pass5-photo-{plain,composite}.jpg). V5 composite (~900 extra chars incl. a negative list feeding the dead FLUX negative field) bought nothing measurable, so waPicModeFields now returns the plain style for photo too; WA_PICMODE_V5 deleted. NEW @casualPhoto2026Male (mirror prose) reached via waPicModeFieldsFor when character reads male (female check first, same pattern as furryreal female/male). Verified: male clone (tall man, beard) + male caption -> single photographic man (pass5-photoMale2.jpg). First male test with a "young woman" caption rendered a woman — caption gender dominates, as expected; Bella Photos BODY now says "a real adult ... a woman or a man exactly as established for this character (never switched)".

### Legacy preset rewrites (tag-soup -> prose, positives-only, negatives stayed "")
@paintedAnimePlus, @casualPhoto, @cinematicPhoto, @digitalPainting, @realisticImages, @realisticHumans, @realisticHumansEX, @oilPainting, @oilPaintingRealistic, @oilPaintingOld, @animeStandard, @animeDrawn, @furryCinematic (removed "(anthro:0.1)" down-weight token), @furryPainted, @furryDrawn (both picmode-backed — now full painterly/cel anthro prose mirroring @furrySoftRealistic structure), @animeHQ, @animeSoft, @animeDramatic. Removed: (word:weight) syntax, 8k/4k/pixiv/trending tags, artist names, stray "close up" directives. @animeImproved + @animeSoftRealistic suffixes: dropped "feet planted naturally on the ground" (presupposed full-body, fought bust framing). Spot-validated: @paintedAnimePlus painterly ✓, @realisticHumans photographic ✓ (elf ears dropped under photo prior — caption-driven identity in real use), furry rewrites render anthro painterly/cartoon ✓ (subject-split caveat below). @dollBackup left verbatim (backup role). Preset count 33->34.

### Speed/reliability
- Anatomy guard affixes ~620->~350 chars (imagestyles.js): current text stated limb/finger counts three ways; deduped, every distinct instruction kept (one head/two limbs, drawn once, joints, five fingers, toes, contact, no floating/stump/extra/missing/morphing). Guard + vision retry remain opt-in (absent=off both) — left defaults alone: retry fires on the broad risky-pose regex (hands/fingers/feet in most captions) and would tax quota/time on every photo.
- Stories imageBlob (character-stories.js): one automatic retry with a fresh plugin job + host on timeout (180s) or start failure; previously a single timeout failed the story.
- Shorter photo prompts (~900 chars less on Photo picmode) reduce dilution; in-chat gate/cache/seed-pin/anatomy-repair machinery audited and left as-is (locked-seed repairs, 4-slot gate, 75s stall release, session+IDB image cache all sound). FLUX guidance floors (anatomy 12/close-up 15) left — backend guidance is no-op-ish per earlier tests, harmless.

### Bella caption protocols (src/powerpack.js)
- Bella Photos: step-1 "shot taken with a phone camera" removed (contradicted section 5's never-mention-phones ban; phone wording is a proven phone-in-frame poison). Step-2 BODY demanded "eyes (colour), face, ... only a faint natural blush" contradicting 1B vagueness head — aligned to 1B (no eye colour/blush specs; skin texture kept). NUDE ANATOMY nipple rule untouched.
- Bella Anime APPEARANCE: "large detailed eyes with bright iris highlights, realistic eye reflections and glossy detail" -> "detailed expressive eyes with bright highlights and natural reflections" (large+glossy are proven anime-flip trait words; preset carries style intensity). Live probe (aiTextPlugin with the 1B section): caption coherent, no glossy/phone/camera words (AI still wrote "large expressive" once from card priors — anime presets want large eyes anyway; doll-family sanitizer covers look text).

### Validation set (seed 4242424, real pipeline, Frieren thread3 assembly)
16 gens: all 14 picmodes + @paintedAnimePlus + @realisticHumans (contact sheet pass5-contact.jpg). Single-figure clean: Anime, Anime Soft, Cartoon, Chibi Cartoon, Chibi Anime, Realistic Anime, Chibi Realistic (retest), Photo plain/composite. Two-figure splits observed under Furry Painted/Soft/Cartoon/Realistic, Anime Doll, Realistic Doll, PaintedAnimePlus with the generic synthetic caption ("a young woman... lavender sweater and jeans") — ROOT CAUSE PROVEN test artifact: caption outfit/subject ("young woman", sweater+jeans) conflicts with Frieren locked outfit (robe/cloak/boots) + outfit-lock clause ("wears exactly: robe"); FLUX draws both descriptions as two people under subject-renaming presets (doll/furry). Decisive retests: doll + same mismatched caption simplified (no cape in caption) still split caption-figure vs locks-figure; doll + fully aligned caption (robe outfit matching locks/outfit-lock verbatim) -> SINGLE doll figure (pass5-dollrobe.jpg). Real Bella captions describe the established design+outfit, so caption/locks/outfit-lock agree by construction. No exclusivity clause added to doll/furry suffixes (would risk suppressing legitimate second people in group shots).
Files: scratch/shots/pass5-*.jpg (16 contact + photo A/B pair + chibireal2 + dollaligned/dollsimple/dollrobe + photoMale/photoMale2).
NOTE for existing phone chats: preset wording changes apply when the picmode is next tapped (character fields + thread writing preset re-apply then), same as prior passes.

## PASS6 FULL APP PASS (2026-12-22) — perf loop bug fixed, dev row hidden, loading themed, backup refreshed, pending Save+reopen
User asked: full pass — fix issues in current systems; improve performance/speed/flowingness across all menus, animations, theme, organisation, ease of use, reliability, text, loading screens when needed.

### PERF BUG (major): self-perpetuating polish/tidy loop
Idle DOM mutation audit (thread3, phone viewport): 1122 mutations/5s. Top sources: childList on #waGenerateFromLinkTitle (455) + style rewrites on every .generated-image-container/.wa-generator-host (144+144).
Root cause chain: polish() (index ~25915) set linkTitle.textContent='Generate from link' UNCONDITIONALLY; its own body-wide childList MutationObserver re-scheduled polish via rAF on that very write -> infinite ~90/sec loop of full polish scans (menu rows, all character buttons, 9 getElementById). Each polish mutation also fed tidy()'s body-wide observer (150ms debounce) -> sizeGeneratedMedia() rewrote ~15 style properties on every image container unconditionally -> constant style-recalc churn while idle (battery/CPU on phone).
Fixes: (1) linkTitle.textContent + storageNotice display set only when value differs; (2) polish observer relevance-filtered — only mutations adding/removing nodes inside/being #waMenu, #characterSelection, #waGenerateFromLinkTitle, #generateCharacterFromUrlBtn schedule polish (stock side-panel renders still covered; initial schedule() unchanged); (3) tidy observer relevance-filtered to #messageFeed changes (headers still refresh via start()+800ms refreshHeader; image load/resize call sizeGeneratedMedia directly); (4) sizeGeneratedMedia: feed.clientWidth hoisted once per call + per-container geometry signature (dataset.waSizeSig incl. media-presence flag) skips containers already sized identically — resize verified live (768px viewport: sig updated 275.8->219.3px, correct new width applied).
RESULT: idle mutations 1122/5s -> 12/5s. Zero errors; images still sized correctly (276px phone).

### Organisation/text/loading fixes
- App settings: "Turbo TTS test (dev)" row REMOVED from user view (APP render loop skips __turboTestDev unless window.__waDebugLogs) — dev tooling no longer tappable by users. Verified live row absent.
- Scenario banner dismiss ✕ (src/individual-scenario.js): padding 6px 8px -> 10px 12px (~35px hit height).
- Loading screen: stock #initialPageLoadingModal was a plain white "Loading..." card on black. Pure-CSS wa theme (style#waPass6LoadingTheme): dark blur backdrop, #17212b card, accent border, spinning accent ring; stock show/hide logic untouched; prefers-reduced-motion disables spinner + #waMenu/#waSelBar transitions.
- Checked and left by design: Fullscreen/Export/Import/Delete action rows have no chevron (page rows do); story shot labels already Title Case (Selfie/Activity photo/...); notes-page hint renders once (panel show() clears body — verified in ahtools-core panel()).

### Audited clean (390x844, zero JS errors entire pass)
Chats/Characters/Stories/Settings landings: doc overflowX 0, no offscreen controls (story bubbles scroll in their tray by design). App subpages Profile/Wallpapers/Notification/Tips click journeys: no overflow, no errors, Back works. Chat dots menu: 8 items uniform 40px (Open-clean-view 52px with subtext by design) all present. Toggles page: 11 rows uniform 64px, states read correctly (Anatomy check off etc). Main Character page long-scroll: all stock fields + wa additions render (saved looks, mood intensity, image seed row at bottom); scroll to bottom clean. Thread open warm ~100ms to chrome+feed. Animations: 25 transitions /,15 keyframe sets in index — all transform/opacity/background (menu slide .2s, selbar .16s); zero layout-property transitions. Initial load (preview-inflated) ~1.3s to finished. No AI generations burned this pass; no DB writes (clones only in prior pass; this pass read-only + UI clicks, toggles untouched).
Backup refreshed (index 3240842B via byte count; src/individual-scenario.js ships via src/). PENDING user Save + full phone reopen (Pass3+4+5+6).

## PASS7 — Isolated Community page (5th nav tab), page-local systems only (2026-12-22)
User asked for a Community navbar page focused on community ideas for the app, with new systems affecting ONLY that page, designed for easy later integration, function over beauty, and a hard constraint: no direct coupling that would make removal/rollback impossible or difficult. As many community-growth ideas as fit the app goal (AI character-chat companions; popularity via participation).

DESIGN (isolation contract, also in src/community.js header):
- ONE new file src/community.js (~46KB): self-contained IIFE exposing window.waCommunity {version,mount/show,hide,unmount,ensureScreen,isMounted,isVisible,summary}. It creates exactly one DOM node (#waCommunityScreen, fixed overlay z4500 under the 5000 nav) and one <style id="waCommunityStyles"> (removed by unmount()).
- Storage: ONLY localStorage key waCommunityV1 (in-memory fallback if storage throws). Zero reads/writes to app DB chatbot-ui-v1, zero network/AI/uploads/comments-plugin. Proven live: full DB store counts identical before/after all interactions (characters25 threads4 messages398 misc8...).
- index.html hook is minimal and every line wrapped in /* WA-COMMUNITY-PASS7 */ ... /* /WA-COMMUNITY-PASS7 */ markers (plus one HTML comment on the script tag): nav ICONS.community, TABS gains ["community","Community"], screenState() community visibility branch, closeCommunity() helper called first in goChats/goCharacters/goStories/goSettings, goCommunity() + go() branch, <script src="src/community.js"> after character-stories. Nothing else in the app calls waCommunity.
- ROLLBACK (verified by design + unmount test): delete src/community.js + the script tag + all marked lines = page gone, nav back to 4 tabs, no other feature affected; optionally localStorage.removeItem('waCommunityV1'). Later integration path: swap the local state layer for a shared backend — page UI/logic unchanged (documented in module header + in-page How it works).

SYSTEMS IMPLEMENTED (all functional, all page-local; seeds labelled examples, in-page notice states nothing is sent anywhere):
1. Ideas board: submit (title/category/tags/body, +5pts), live search, sort Top/Trending/Newest/Most discussed, category filter, status filter (Suggested/Planned/Building/Shipped), upvote toggle (+1 first vote), expandable detail, local comments (+2, delete own), delete own idea, copy-idea-as-text.
2. Trending strip computed live (top voted / most discussed / newest).
3. Random-idea dice button (opens+scrolls to a random idea).
4. Polls: create (+4, question + up to 6 options), vote/change vote (+1 first), %-bars, delete own.
5. Weekly challenge: ISO-week rotating prompt (12 local prompts), entries (+3 first/week), like entries, delete own.
6. Showcase: 6 spotlight cards using READ-ONLY existing src/images/modes/*.jpg thumbs (photo/doll/chibianime/furryreal/realanime/soft) + Copy setup text per card (clipboard -> execCommand -> visible selectable textbox fallback chain).
7. Points + badges: Newcomer0/Contributor10/IdeaMaker30/CommunityStar60/Legend100 with progress bar + badge toast; community handle (name) setting persisted.
8. Data tools: Export (JSON copy), Import (validated paste, invalid rejected with in-page error, nothing changed), Reset (reseeds example board).
9. How it works tab: idea pipeline Suggested->Planned->Building->Shipped, weekly rituals (Preset of the Week, Remix-a-setup), points table, guidelines, data/privacy explanation.
Seed content (12 ideas/2 polls/2 entries) written to fit WaifApp goal: Preset of the Week, photo pose packs, character card exchange, group starter scenarios, story shot-of-the-day, outfit lookbook, mood weather, devlog, newcomer setups, Remix Sundays, birthday shout-outs, shipped male photo preset.

VERIFIED LIVE (390x844 + 768x1024, zero __auditErrors throughout): nav 5 tabs x76px no overflow; community opens is-on+nav stays; handle/idea/comment/vote/search/random/polls/challenge/showcase(6 imgs, 0 broken)/export-fallback-box/import valid+invalid all pass; points 0->16 tier Contributor in test; persistence across page_refresh; unmount removes style+empties screen, show() restores; round-trips Chats/Characters/Community all clean; DB counts unchanged; reset reseeds clean (preview left on fresh seed, ZZTEST removed). Shots scratch/shots/pass7-community.png + pass7-community-768.png. Backup refreshed (index 3242689B). PENDING user Save + full phone reopen (Pass3-7).

## PASS8 — image generation pass: correctness, speed, error correction, system communication (2026-12-22)
User asked for another image-generation pass: find issues breaking correct function or the intended result, speed generation up, correct errors generally, and improve communication with dependent systems (caption authoring, look/outfit locks, mood, pose refs, config/templates, gate/cache, stories).

AUDIT FINDINGS + FIXES:
1. PER-ASSEMBLY FULL-THREAD SCANS (speed, the big one). waAssembleImageRequest triggered up to ~4 whole-thread message loads per image (outfit continuity x2 modes, close-up history, scene-undress signal; plus sibling-caption scan in the feed path and whole-thread load for chat-start seed) — each load clones every message incl. stored image dataUrls. Measured: t2 (160 msgs) assembly 984ms, close-up assembly 1048ms, continuity call 263ms, close-up history 340ms, full toArray 185ms. FIX (index.html): new waRecentThreadMessages(threadId,limit) = Dexie reverse().limit(n) (same newest-N window the old sort+slice produced) memoized 4s/thread so one assembly burst = one fetch; waPreviousImageContinuity uses limit40, waRecentCloseUpHistory + scene signal limit8; sibling-key scan now cursor .each() collecting keys only; waChatStartSeed cursor ascending with early exit (same earliest-seeded semantics as waPickChatStartSeedFromMsgs). AFTER: t2 assembly 122ms cold / 22-34ms warm, prompts byte-length identical (2274/1528/3768/2380 on the same probes), continuity/history/seed results unchanged.
2. BLIND 4000-CHAR HEAD SLICE AMPUTATED THE LOCK TAIL (correctness/communication). Assembly deliberately puts locked appearance affixes LAST (recency), but waImageConfig.resolve() did positive.slice(0,4000): any over-long prompt lost its identity locks first. Pose-ref reserving also head-sliced the base; anatomy-guard append could slice its OWN affix tail off. FIX (src/image-config.js + index): waImageConfig.fitMiddle(text,max) trims the MIDDLE at a sentence/comma boundary keeping head+tail; resolve() uses it (warning text updated, guide text updated), pose-reserve trims base with it, anatomy append reserves affix room with it (close-up-rule drop kept first). Verified: over-long synthetic keeps head+LockedSurvivor tail at 3986 chars; stubbed anatomy affix survives whole (20/20 clauses, total 3389 via close-up fit); stubbed pose path len3999 with pose clause AND locked hourglass tail present.
3. GATE GONE-DETECTION COUNTER WAS UNREACHABLE (error handling bug). waGenPump reset e.misses=0 every tick BEFORE the gone-branch incremented it, so misses>12 could never fire when the container existed: a provider-error iframe (vanished, onFinish never fires) held its slot and showed the camera bubble until the 120s watchdog notice. FIX: reset only in the else branch (iframe alive). PLUS PASS8: on gone-failure the gate now does ONE automatic retry with identical options (chat path had none; stories already retried), then waFlagImageFailed() sets the failed notice + reveals reroll at ~10s. Active entries now carry options/attach/retried. Verified with stubbed plugin (no quota): call1 -> auto-retry call2 -> failed flag + notice + reroll shown, slot released, zero errors.
4. STORIES BYPASSED THE GATE (communication). src/character-stories.js imageBlob forked plugin jobs directly, contending for the provider per-user concurrency with gated chat generations (mutual timeouts). FIX: window.__waWaitForImageSlot(20s) in index gate section; imageBlob awaits it before each attempt. (Stories keep their own 2-attempt/180s retrying + forced 512x768 source + no-removeBackground by design.)
5. AUDITED CLEAN (no change): caption handoff — Bella Photos/Anime protocols in src/powerpack.js already mandate exact outfit wording carried unchanged (Pass5 alignment finding holds by construction for real chats); dependent systems verified live: mood clause present (72-122 chars), continuity clause 274-575 chars, triggers correctly deduped against saved base looks (0 spurious), seeds pinned per chat and stable across assemblies, guidance floors (close-up 15) intact, duplicate-sentence ratio negligible (0-2 per prompt — no dedupe added, not worth the risk), gate 4-concurrent confirmed in code (stale "2 at a time" comment corrected).

VALIDATION: 2 real generations through assembled prompts at seed 4242424 (scratch/shots/pass8-frieren-photo.jpg 31s — photographic Frieren, elf ears, library/book/cream outfit held; pass8-frieren-closeup.jpg 25s — tight thigh crop, no face/hair, skirt/gloves/boots held), fitMiddle/resolve/pose/anatomy stub tests, gate stub retry test, assembly timing re-measures, zero __auditErrors throughout. Preview DB untouched (previews + direct plugin jobs only; no messages written). Backup refreshed (index 3248453B; src/image-config.js + src/character-stories.js ship via src/). PENDING user Save + full phone reopen (Pass3-8).

## PASS9 — fast reference-based image verification + GitHub research (2026-12-22)
User asked for: a system referencing a database of images against each generation result, extremely fast / low time cost per generation, AI allowed if extremely fast; images imported into a folder per preset style to match preset style BEFORE revealing the image; another folder of body-part references to verify the result; grab the image as soon as it leaves generation and process while sending if possible; scan GitHub for solutions to improve quality / avoid errors / stay faithful to presets.

GITHUB / ECOSYSTEM RESEARCH (fetched live):
- PickScore (yuvalkirstain/PickScore_v1), ImageReward, LAION aesthetic predictor: all CLIP-Huge/ViT-H-class scorers, GB-scale weights — infeasible to download/run per-image on a phone; rejected.
- transformers.js (huggingface/transformers.js v3.5.2 via esm.sh): Xenova/mobileclip_s0 quantized vision_model_quantized.onnx = 11.3MB (image-image matching needs no 40.8MB text encoder). MEASURED in preview: pipeline load 5.2s cold (incl download), embed 1.8-3.1s/image WASM, WebGPU device no faster (2.3-3.3s, some nodes CPU-bound), cross-style cosine separation weak (photo-vs-anime 0.789, anime-vs-furry 0.848 — all similar portraits). Verdict: viable only as OPTIONAL deep check, off by default.
- MediaPipe Tasks Vision PoseLandmarker Lite (esm.sh @mediapipe/tasks-vision@0.10.14 + jsdelivr wasm + googleapis model 5,777,746B): MEASURED create 1.7s cold, detect warm 121-148ms @256px desktop preview (numPoses 2, GPU delegate w/ CPU fallback), 33 landmarks + visibility. Chosen for body-part verification — structural, local, no per-image quota.
- Perceptual/stats matching (pure canvas JS): hue/saturation/luminance/skin histograms + gradient/edge/laplacian texture stats. MEASURED ~10-30ms/image. Nearest-preset families sensible (anime<->cartoon, furry cluster, realanime<->doll, chibi pair). Chosen as the always-on style gate.
- "Process while sending through": NOT possible literally — the text-to-image plugin delivers the finished canvas atomically via onFinish (iframe postMessage of the complete frame); no streaming/part-frame hook exists. Earliest possible interception = inside onFinish before reveal, which is exactly where the existing anatomy audit holds the frame (visibility hidden + thinking bubble). PASS9 hooks the same hold.

SHIPPED SYSTEM (src/imageverify.js, window.waImageVerify; index.html onFinish verify stage before anatomy audit; imagestyles panel toggle + reference manager):
- Reference folders: src/refs/styles/<presetId>/ref1.jpg for all 14 presets (seeded from src/images/modes/), ref2.jpg generated for 8 core presets (photo/anime/doll/dolltuned/realanime/furryreal/chibianime/cartoon — varied subjects/scenes, SFW). Drop ref3.jpg in any folder and it joins the centroid. src/refs/body/profiles.json = shot-type landmark expectations (full/half/closeup/skip).
- User imports: reference manager (Image settings -> "reference images & options…") imports images per preset into waRefImagesV1 IDB (resized <=512px JPEG), delete per item; centroids rebuild automatically.
- verify(): (1) stats vs centroids -> preset rank/distances; hard fail only on clear flips (rank>=5 and dReq>dBest*2.2 balanced; stricter/looser per strictness pref), (2) pose checks by shot class (full: head+arm+leg chains; half: head+arms; closeup/skip: lenient) — fail-open when no pose detected (anime often undetected) or model still loading, (3) optional CLIP deep check when enabled. Verdict pass/warn/fail + score; on FAIL + autoRetry pref: ONE regeneration via waRegenImageForAudit with corrective clause (preset anchor text and/or body-structure clause) at the locked chat seed, both frames scored, better kept; verify record persisted into the image slot (slot.verify) alongside recipe/audit.
- CALIBRATION BUG FOUND+FIXED during testing: Chrome resamples <img> vs <canvas> sources differently — reference (<img>) stats vs result (<canvas>) stats diverged (edgeMean 0.077 vs 0.099, lapVar 0.74 vs 1.0 on the SAME image) so presets failed to match themselves (doll rank5 vs own refs). Fix: canonicalize every source through a native-size canvas copy before stats; edge/lap weights lowered. AFTER: all 14 presets self-rank 1; anime-as-photo and photo-as-anime deliberate flips both FAIL; one real DB image that initially hard-failed on styleWarn+pose-note now correctly WARNs (combined escalation now requires hard pose flags).
- COST: warm verify total 120-250ms (stats ~15ms, pose ~110-220ms) added inside the existing reveal hold; first-ever pose load ~2s happens once (later verifies skip while loading, fail-open). No AI quota per image (pose/CLIP local; models download once: pose 5.8MB lazy, CLIP 11.3MB only if deep check enabled).

VERIFIED LIVE (zero __auditErrors throughout; preview DB restored — test message deleted): refs load (counts 2 for 8 presets, 1 for 6), self-rank all 14 = 1, cross-flips fail, ref2 images pass/warn correctly, import->list->delete round-trip, manager open/prefs/close, panel toggle sync + save wiring (enabled pref persisted), E2E feed generation on a cloned-caption message in thread 900009: image revealed after verify, slot.verify = warn (realanime closest dolltuned, pose clean 1 person, total 120ms), ~36s wall for the generation itself. Screenshot scratch/shots/pass9-refmanager.png. Backup refreshed (index 3253486B; src/imageverify.js + src/refs/ ship via src/). PENDING user Save + full phone reopen (Pass3-9).

## PASS10 — deferred-issue sweep (2026-12-23)
User: "Fix any other issues you may have found but we're not able to fix due to handover or other reasons." Inventoried from PASS1-9 records + live re-checks; fixed the safely-fixable, dispositioned the rest honestly.

FIXED:
1. src/imageverify.js cleanup (v1.0.0->1.0.1): removed placeholder-null statsForSourceFromUrlSync + centroidOf reassignment wrapper (centroidOf now filters invalid entries itself); loadRefs single-pass (shipped stats + imported decodes -> one centroid computation; was computing centroids twice). Behavior identical (ref counts unchanged); verified live (v1.0.1 loaded, refsLoaded, zero errors).
2. waRecentCloseUpHistory (index.html): outer loop now breaks once 3 flags collected (inner break existed; outer kept scanning the 8-window).
3. Dead code: unreachable Persistent/Individual overlay block (~60 lines incl. bP button) below the early return in waShowNewChatChoice removed (persistent machinery underneath untouched; waChoiceForId guard in waCheckNewChat kept, now simply never set by this function).
4. AI Conversation blank gap (FULL-SITE noted no-fix): root cause = cancel/submit buttons inline display:none under save-on-back left an empty 34px .promptModalActions row + modal/content padding (~94px dead space between Response length and Response language). Fix: CSS in #waMenu hides .promptModalActions when no button child lacks an inline display:none (#waMenu-scoped :has rule next to the existing wa-app-profile rule). Gap 94px -> 12px, verified DOM + screenshot (scratch/shots/pass10-aiconv-fixed.png). Visible-button panels unaffected.
5. Your Character repeated status line (FULL-SITE noted no-fix): "Changes save automatically when you go back." printed under BOTH fields. Fix: waInlineField gained showStatusHint param; second field starts with empty status (new CSS :empty{display:none} collapses it at rest), first field keeps the hint. Per-field feedback unchanged (Unsaved/Saving/Saved still appear on edit). Verified live: hint count 1, second status h0 at rest, typing shows "Unsaved changes".
6. Single-ref presets completed: ref2.jpg generated for soft, furry, furrysoft, furrygfx, chibicartoon, chibireal (all 14 presets now 2 refs; SFW). First-round ref2s for soft/furry/furrysoft left their style families (green garden/orange library/yellow meadow scenes; ref1s ranked 5-9) -> regenerated family-matched bust portraits (seeds 777101-103): soft/furry both refs now rank 1, furrysoft ref1 rank 2 vs furry (sibling families, ratio 1.87).
7. Anime ref2 replaced (found during sweep): Pass9 maid full-body ref2 straddled the centroid so anime ref1 ranked 9 (ratio 2.19 vs 2.2 hard-fail threshold — thin margin, would hard-fail under strict 1.6). New bust-framing maid ref2 (seed 777201, same theme): ratio 1.99, warn-only at balanced. Full-table re-measure: worst remaining ratio 1.87 (furrysoft ref1) — no balanced hard-fail risk from reference self-matches; deliberate photo-as-anime flip still hard-fails (rank 11, ratio 2.7).
8. Add-character sheet re-verified (FULL AUDIT noted not automation-verified): #newCharacterButton opens editor panel (Character name/Bio), cancel closes, zero errors, nothing created.

REVIEWED, DELIBERATELY LEFT (with reasons):
- Anatomy guard + vision retry stay opt-in (Pass5): retry triggers on the broad risky-pose regex; default-on would tax quota/time on most photos. Affixes already shortened.
- No anti-duplication/exclusivity clause for doll/furry two-figure splits (Pass5): proven caption-vs-locks outfit conflict; Bella protocols already instruct exact carried-outfit wording; an exclusivity clause risks suppressing legitimate second people in group shots.
- MobileCLIP deep check default OFF (Pass9 measurement: ~2s/image, weak separation 0.74-0.85). Pose check fail-open on undetected anime renders; first-load delay once — by design.
- Verify thresholds stay conservative (hard fail rank>=5 AND ratio>2.2 balanced): borderline flips warn only. Families genuinely overlap (anime/soft ref1s near-identical busts) — measured above, accepted.
- Gate 75s stall-release has no retry: iframe may still be alive (slow, not dead) — retry risks duplicate generations for one key; gone-iframe path already retries once, 120s watchdog flags the rest. Reviewed code, correct as-is.
- Sibling-key scan / waChatStartSeed cursors still visit records (bounded since Pass8; ~92ms worst measured). Acceptable.
- src/whatsapp-block.html (784KB runtime-unreferenced mirror): keep/delete remains the user's call — untouched.
- By-design items re-confirmed, not bugs: hidden stock module buttons, feed-top quick buttons display:none by theme, no lightbox, in-feed image bubble sizing, settings action rows without chevrons, preview-DB orphan messages (preview only, nothing shipped).
- Community page stays local-only (Pass7 design; no backend requested).

Backup refreshed (index 3249366B, FNV-verified byte-identical copy; manifest PASS10 note). Zero JS errors throughout (snapshot helper failed once on a color() function — harness limitation, DOM evidence used instead). PENDING user Save + full phone reopen (Pass3-10).
