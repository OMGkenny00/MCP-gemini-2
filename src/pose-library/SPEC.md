# Pose Library — Spec

Goal: a pre-established series of correctly-posed, anatomically safe pose options
the AI can draw from (via the existing Pose-reference system), so complicated
poses start concrete instead of deforming. Poses are built and tested **exactly
the way the app builds images**: real character + real picmode preset +
`waPreviewImageRequest` assembly (appearance locks, mood, outfit lock, anatomy
guard) + `textToImagePlugin` generation, in real-world candid scenarios —
never isolated studio prompts. Every test image is inspected for anatomy
defects, and suspect preset wording ("poisoned words") is logged.

## How a pose becomes a library entry

1. Write a Bella-style candid caption (scene + outfit + pose mechanics +
   framing) for a real character under a picmode preset.
2. Assemble with `waPreviewImageRequest` (character clone with the picmode's
   prefix/suffix/negative fields), log the full assembled prompt, hunt for
   poisoned words (see log below).
3. Generate with `root.textToImagePlugin(assembled.options)`, inspect the
   image: PASS only if every visible limb/hand/foot/face is correct, the
   intended framing actually happened, and contacts (chair/floor/table)
   are believable. **Pick poses with the least deformation risk first**
   (clear separated limbs, simple contacts, whole limbs in frame).
   Failures are **tried again a different way** (changed caption wording,
   angle, or distance) and **re-run to confirm** before cataloguing;
   a pose that keeps deforming is dropped or marked preset-specific
   with the problem noted. Only confirmed survivors enter the library.
   **Deform-retry ladder (user):** when a deformity occurs, retry with
   stronger hand-specific wording before giving up — append to the
   assembled prompt positives `anatomically correct hands: exactly five
   fingers on each hand including a thumb, natural finger lengths and
   thickness, fingers clearly separated from each other, relaxed natural
   hand pose, clean correct hand anatomy`, and append to the negative
   prompt `deformed hands, bad hand anatomy, fused fingers, merged
   fingers, extra fingers, missing fingers, too many fingers, too few
   fingers, long spindly fingers, claw-like fingers, crooked fingers,
   deformed thumbs, missing thumb, extra thumb, webbed fingers, mitten
   hands, deformed feet, fused toes, extra toes, missing toes`. Judge
   by enlarged crops; improvement is not a pass unless the deformity is
   actually gone.
   **Seed rule (user): log the seed of every attempt in the catalogue
   (`{id, preset, category, caption, poseText, seed, image}`). The
   assembled request's default seed is constant per character (Chloe
   thread 5: 295839067 on every batch-1/restart attempt), which repeats
   the same deform patterns — changing the seed is a retry lever:
   override `options.seed` per attempt, discard deforming seeds, record
   the passing seed with the pose.**
   **Regen-confirm rule (user): after a PASS, regenerate the identical
   request once (same caption/options/seed — a Regen) and inspect it
   just as strictly; a seed can come back deformed on the second pass.
   Only catalogue when BOTH the pass and its regen are clean. If the
   regen deforms, that seed is unreliable — discard it and resume the
   retry loop on a new seed.**
   **Fixed-seed + guidance protocol (user revision):** changing seeds
   changes the whole composition, so it is a blunt retry lever. Going
   forward use ONE canonical seed for every character and preset
   (explicitly set `options.seed = 295839067` — the previous Chloe
   default — on every test) so cross-character/cross-preset comparisons
   hold the seed constant, and instead play with `guidanceScale`
   (plugin-supported, whole number 1–30; assembled Anime default 7) as
   the retry lever: sweep lower (3–5, looser prompt adherence) and
   higher (10–14, stronger adherence) values on deforming poses and log
   `{seed, guidanceScale}` per attempt/entry. Regen-confirm uses the
   identical seed+guidance. **Seed blending/interpolation is NOT
   supported** by text-to-image-plugin (verified in its source: single
   seed + guidanceScale only, no XYZ/latent-blend parameters; adjacent
   seed numbers do not interpolate compositions). Past passes keep
   their recorded seeds (valid passes); parked poses (toe-tap, overhead)
   should be retried later with guidance sweeps at the canonical seed.
   **Strict attachment rule (user-caught false pass): every visible hand
   must visibly connect to its forearm; a hand emerging from behind the
   body holding a prop with no visible forearm is a FAIL, even if the
   rest of the pose is clean. Hands simply occluded (tucked behind back,
   folded under a crossed arm) are only acceptable when the arms visibly
   converge into that occlusion.**
   **Intent/contact rule (user, latest): PASS only with NO deformities
   under meticulous inspection — no detached/floating limbs, no merged
   or missing digits, no duplicated/missing limbs. The intended action
   must actually happen in the image: holding a mug means a hand is
   actually holding the mug (not the mug resting on a counter), sitting
   means the body is actually seated on the couch/chair surface with
   believable contact (not floating/sitting on air), hand-on-hip means
   a hand is actually on the hip, toe-tap means the heel is actually
   raised with toe planted. NEVER award a pass by relabelling the pose
   as "whatever the image shows" — an intent mismatch is a FAIL for
   that entry (it may only become a candidate for a different entry if
   the user explicitly accepts it as that other pose).**
4. Extract the pose text by vision exactly like the Pose button does
   (`waDescribePose`: who, where arms/legs/hands/feet/head are, contacts;
   no appearance/background). That text (≤55 words) is what generation
   actually follows later: `, pose reference - match this pose exactly: …`.
5. Catalog entry: `{id, preset, category, caption, poseText, seed, image}`.
   Same pose across presets must convert cleanly, or it becomes
   preset-specific with the conversion problem noted.

## Variation axes (apply to every base pose)

User direction: make the list as extensive as possible; go wild with angles
and poses per category. Each base pose gets variations across all axes:

- **A. Mechanics** — limb/body arrangement variants of the same base pose
  (e.g. standing: weight even / hip cocked / one foot forward / crossed
  ankles / back arch / chest lifted / hands behind back / hair play…).
- **B. Presentation** — how the body is shown off in that pose: emphasis
  (chest, hips, legs, back, face), gaze (at camera / away / down / over
  shoulder), outfit state via caption (everyday, home-casual, revealing,
  undressed — outfit lock still applies), hair spread/tossed.
  **Undressing variants (user, for later): some poses also need
  undressing-part versions — include outfit-removal states as later
  variations of validated mechanics (e.g. topless/nude variants where
  the app's outfit lock allows), tested per preset like everything
  else. Do not block the mechanics passes on these; schedule them after
  the base mechanics for each category are validated.**
- **C. Angle** — front, three-quarter, profile, back/over-shoulder,
  slightly low (looking up), slightly high (looking down), dutch tilt.
- **D. Distance/framing** — far full-body (head-to-feet with space),
  full-body, knees-up, waist-up, portrait, close-up. (Note: the live pose
  clause is skipped on extreme close-ups; close framings still catalogued.)
- **E. Scene/contact** — the real-world support that makes the pose
  believable: doorway, sofa edge, kitchen chair, table, stairs, bed,
  counter, wall, floor cushion, grass, window light, etc.

## Categories (pose families) — extensive starter lists

### Standing
Even weight arms-at-sides · hip cocked, one knee soft-bent · one foot
forward toe-tap · ankles crossed relaxed · legs apart confident stance ·
chest lifted, shoulders back, chin up · gentle back arch (side view) ·
hands behind back · arms overhead stretch · one arm up bent behind head ·
hands clasped low in front · holding mug/book/phone at waist · hands on
hips · leaning shoulder against doorframe/wall · standing in doorway ·
by a window in sunlight · mid-turn over-shoulder look · walking toward
camera mid-stride · descending/ascending stairs · stretching on tiptoes ·
squinting into sun, hand shading eyes · laughing head tilted back.

More standing additions (user said "add more"):

One-leg / footwork: weight on one leg, free leg crossed in front with toe
pointing · free leg crossed behind (tendu) · both feet together, knees
soft · small ballet-like turnout feet · one foot forward, heel raised ·
one foot up on a stair step / chair rung / stool (levels) · standing on
a step-stool reaching high · wide stance leaning forward hands on knees
(catching breath).

Presentation / emphasis: hands behind head elbows wide, chest lifted ·
arms crossed under chest lifting · one hand tugging shirt hem · holding
dress/skirt hem out slightly · palms up deep-breath chest expansion ·
self-hug arms crossed (cold) · hands in hair, lifting/tossing it · chin
tucked shy, hands clasped in front · back-to-camera over-shoulder look ·
profile arch, hand sliding down thigh (side emphasis) · hands on thighs
leaning slightly forward (leg emphasis) · superhero stance, hands on
hips chin up · presenting/pointing at whiteboard (arm extended, high-risk
hand, test later).

Props / one-hand busy: holding umbrella · tote/bag on one shoulder ·
mug/cup in one hand other hand on hip · phone held low at waist ·
holding a book against chest with both hands · carrying a small box/tray
with both hands (two-hand object, contact test) · holding a jacket over
one arm.

Stretch / twist: side bend, one arm overhead reaching away · torso twist
stretch, arms relaxed · neck/shoulder stretch hand behind head gently ·
calf stretch against wall, heel down · pushing against a wall stretch.

Scene-embedded standing: elevator waiting, arms relaxed · crosswalk
waiting at curb · beach shoreline, feet in shallow water · market stall
browsing · leaning by a car · gym post-workout stretch by equipment ·
office presenting · doorway peeking half-hidden behind frame · under an
awning in rain · at a bus stop with a bag · kitchen waiting by a kettle,
one hip against counter.

Angles/distances for standing (axis C/D, applies to all above): front ·
three-quarter · true profile · back over-shoulder · low angle · high
angle · dutch tilt · far full-body · full-body · knees-up · waist-up ·
portrait close · extreme close-up (catalogued; pose clause skipped live
on extreme close-ups).

Mega-batch standing additions (user: "as many as you possibly can"):

Orientation/head: facing camera chin level · head tilted left/right ·
chin tucked shy · chin lifted proud · head back laughing · gaze sideways
sidelong · gaze down shy · gaze up at sun/sky · eyes closed serene ·
hair tossed mid-motion · hair pulled over one shoulder · body front,
head turned full profile · body profile, head turned to camera · back to
camera head straight · back to camera over-shoulder (already listed,
both sides) · three-quarter twist, hips front shoulders turned.

Weight/legs exhaustive: even · left-loaded/right-loaded hip cocked ·
one knee soft-bent · both knees soft · feet wide · feet narrow ·
toes out · toes in · one foot ahead · one foot behind toe-tap · ankles
crossed front · ankles crossed back · feet together · frozen mid-step
(walking stance, both feet grounded) · calf raise tiptoe both feet ·
one heel raised · knee lifted march-freeze (high risk, later) · free
leg extended back toe-tap balance (later) · free leg extended to side
toe-tap · scissor stance relaxed · standing on one foot brushing teeth
context · impatient foot tap heel grounded toe bouncing.

Arms/hands exhaustive: one hand on hip other hanging · hands on hips
both · one hand rubbing opposite shoulder · arms crossed high under
chest · arms crossed low at waist · hands clasped front (fingers laced) ·
hands clasped behind back · one wrist held by other hand low · one hand
in jeans pocket · both thumbs in front pockets · hands in hoodie pocket ·
one arm overhead bent behind head · both arms overhead stretch fingers
laced palms up · one hand in hair · both hands lifting hair · hand on
own thigh/shin/knee · hand flat on wall/doorframe beside her · hand
shading eyes · phone-to-ear one hand, other on hip · phone low looking
down at it · selfie arm extended high (poison-test candidate) · waving
mid-wave · beckoning one finger · palms-up shrug · prayer hands at chest ·
cheek resting on hand · fist under chin thinking · covering mouth
laughing/yawning · hugging a book/bag to chest · pulling sleeve cuff ·
adjusting necklace/earring touch · smoothing skirt front · smoothing
skirt behind (hands back) · dusting palms off · mid-clap (later, blur
risk) · extended arm handing something · both hands receiving a bag ·
arms wide slight T relaxed · arms spread wide stretch yawn · self-hug
crossed arms (already) · hands on lower back arch stretch.

Torso/presentation: chest lifted shoulders back · shoulders rolled
forward relaxed · natural slouch · straight upright · slight forward
lean · slight backward lean · waist twist · side bend (already) · belly
relaxed natural · arch profile hand on thigh · presenting chest three-
quarter (emphasis) · presenting hips profile hand on hip · presenting
legs long line (one foot ahead, straight back leg) · presenting back
(shape via sundress/backless caption outfit) · hair-over-shoulder face
emphasis · laughing candid head-back hair fall.

Outfit-context standing (caption-driven coverage/presentation rungs):
sundress · jeans and tee · skirt and blouse · shorts summer top ·
sweater and leggings · office blazer and pants · formal evening dress ·
gym sportswear · pajamas/home clothes · swimsuit at beach/pool ·
apron over clothes (kitchen/garden) · coat and scarf (cold) · raincoat ·
robe at home (tasteful, closed) · yukata/kimono-style robe formal ·
towel after shower wrapped (tasteful) · costume/festival outfit ·
business suit · maid-style uniform · sporty tracksuit · barefoot home ·
heels standing formal (footwear adds foot-contact clarity variants:
barefoot / flats / heels / boots).

Scene-embedded standing exhaustive: bedroom doorway · closet holding
hanger choosing outfit · shoe rack trying one shoe (foot raised on
rack edge) · bathroom sink steam · vanity makeup standing · hairbrush
mirror standing · kitchen by kettle hip on counter · cooking at stove
spoon in hand · washing up at sink · carrying laundry basket on hip ·
holding watering can by plants · balcony railing city view · rooftop
wind · park path · cafe standing by table · restaurant hostess stand ·
library stacks reaching shelf · bookstore ladder foot on rung reaching ·
grocery aisle cart beside · checkout queue holding basket · train
platform with rolling suitcase handle · airport with suitcase · beach
standing on towel · shoreline wet feet (already) · pool edge standing ·
snow street coat/scarf/boots · rain under awning (already) · autumn
path leaves · bicycle holding handlebar standing astride beside bike ·
car door open hand on roof · elevator (already) · mid-stairs standing
on a step · escalator handrail standing · classroom presenting ·
office whiteboard (already) · gym by equipment stretching · dog-walk
holding leash · playground watching · museum looking at painting hands
behind back · gallery statue-mimic playful · protest/sign holding up
(without readable text demands blurred sign, later) · flag/banner pole.

Moment/action standing: waiting impatient · checking watch · blowing
on hot mug · sneezing into elbow · coughing into hand · rubbing nose
cold · applying lipstick compact mirror · powdering face · brushing
hair · blow-drying hair one hand lift · putting on coat (arms sliding
sleeves) · wrapping scarf · adjusting hat · clasping necklace behind
neck (arms-up-back, later risk) · pulling sweater hem down · tying
shoe standing one foot back against curb/step heel-up · drying hands
on towel standing · stretching after waking tiptoe overhead (already
family) · sunbathing face-up eyes closed arms relaxed out (beach towel
standing variant: standing eyes closed face to sun).

Angle/distance exhaustive for standing: front eye-level · 3/4-L · 3/4-R ·
profile-L · profile-R · back · over-shoulder-L · over-shoulder-R ·
low at knee height · low at waist height · high at chest height looking
down · overhead top-down (later) · dutch tilt L/R · shot through doorway ·
shot past foreground edge (blurred frame-within-frame) · backlit window
silhouette · golden-hour side light · night streetlight · flash-lit
candid · extreme-wide environmental (figure small) · far full-body with
space above head/below feet · standard full-body · knees-up · waist-up ·
chest-up · portrait · face close-up · extreme close-up detail (catalogue
only). Mirror-reflection shots are catalogue candidates only as poison
tests (preset negatives fight reflections).

Exhaustive standing variation engine (user: "think of every possible
variation", add more as we go during testing):

Every standing entry = Base mechanics × Orientation × Weight/legs ×
Arms/hands × Head/gaze × Torso × Presentation × Outfit × Scene/contact ×
Angle × Distance × Light. Axis values enumerated exhaustively below;
named combos follow. Any combination not named is still a valid future
entry by crossing values — cataloguing picks survivors only.

- Orientation: front · 3/4-L · 3/4-R · profile-L · profile-R · back ·
  back-3/4-L · back-3/4-R · front hips / profile shoulders · profile
  hips / front shoulders · front body head turned away · back body head
  turned to camera.
- Weight: even · L-loaded · R-loaded · hip-cocked-L · hip-cocked-R ·
  one-knee-soft · both-knees-soft · feet wide · feet narrow · feet
  together · toes-out · toes-in · parallel · staggered (one ahead) ·
  crossed front · crossed back · tiptoe both · heel-up one · toe-tap ·
  frozen step · foot on step/rung (levels L1/L2) · standing on stool.
- Arms/hands (each side independent): hang · hand-on-hip · hand-on-thigh ·
  hand-on-knee · hand-on-wall/frame · hands-on-hips · crossed arms ·
  clasped front · clasped back · wrist-hold · pocket(s) · overhead-L/R/
  both · behind-head-L/R/both · in-hair-L/R/both · holding prop (mug,
  phone, book, bag, umbrella, bottle, jacket, tray, leash, handle) ·
  extended handing · both-hands receiving · shielding eyes · phone-ear ·
  waving · beckoning · shrug · prayer · chin/cheek rest · covering mouth ·
  hugging object to chest · tugging hem/sleeve · smoothing skirt ·
  dusting hands · clapping (later).
- Head/gaze: into camera · sidelong · down · up · closed eyes · tilt
  L/R · chin up/down · head back · hair toss · hair over shoulder ·
  face partially hair-framed · looking at prop (phone/book/cup).
- Torso: upright · chest lifted · shoulders back · shoulders forward
  relaxed · slouch · slight forward lean · slight back lean · arch ·
  twist-L/R · side-bend-L/R · deep-breath expansion · belly relaxed ·
  catching-breath lean on knees (legs axis partner).
- Presentation emphasis: neutral · chest (lift/arch/3-4) · hips (cock/
  profile hand-on-hip) · legs (long-line stance/heel-up/skirt hem) ·
  back (back angles/outfit) · face/hair (close angles/hair play) ·
  full-figure silhouette (profile/backlight) · outfit showcase (formal
  dress turn) · casual candid unposed · playful candid (laugh/mid-turn).
- Outfit: sundress · jeans+tee · skirt+blouse · shorts set · sweater+
  leggings · blazer office · evening dress · gym wear · pajamas · robe
  closed · swimsuit · apron layer · coat+scarf · raincoat · uniform ·
  costume · tracksuit · towel-wrap tasteful · barefoot/flats/heels/
  boots footwear axis.
- Scene/contact: living-room center · doorway · window light · kitchen
  counter/stove/sink · bedroom/closet/vanity · bathroom sink · balcony/
  rooftop · stairs (on step) · escalator · elevator · street curb ·
  crosswalk · cafe · restaurant · library/bookstore · grocery · station/
  airport · park · beach/pool · snow/rain shelter · museum/gallery ·
  classroom/office · gym · garden · by car/bicycle · bus stop · market.
- Angle: eye-level · low-knee · low-waist · high-chest · overhead ·
  dutch-L/R · doorway-framed · foreground-blur framed · backlit.
- Distance: extreme-wide · far-full · full · knees-up · waist-up ·
  chest-up · portrait · face-close · extreme-close (catalogue only).
- Light/time: morning window · noon · golden hour · lamp evening ·
  streetlight night · flash candid · soft overcast · backlit rim.

Named standing combos (starters, cross more as we go): far-wide doorway
even-weight arms-hang sundress morning · hip-cocked-L hand-on-hip other
hanging jeans tee 3/4 eye-level full · profile arch hand-on-thigh
evening dress low angle · back over-shoulder hair toss window backlit
far-full · tiptoe reach high shelf bookstore low angle · one-foot-on-
step reaching classroom high angle · hands-behind-head elbows-wide
chest-lift sundress front full · crossed-ankles clasped-hands shy gaze
down knees-up · mug-in-hand hip-on-counter kitchen waist-up ·
phone-to-ear other-on-hip street 3/4 waist-up · umbrella held overhead
rain street far-full · towel-wrap standing after shower bathroom
full-body tasteful · heels formal dress hand-on-hip low angle ·
gym stretch side-bend by equipment profile · swimwear beach stance
hands-on-hips far-full · pajamas morning stretch tiptoe bedroom far ·
apron kitchen spoon-in-hand 3/4 waist-up · coat scarf snow street
hands-in-pockets full · presenting whiteboard pointing (later risk) ·
mid-turn over-shoulder walking hallway far · laughing head-back hands
clasped low cafe knees-up · eyes-closed face-to-sun beach arms relaxed
full · peeking doorframe half-body (framing variant) · superhero stance
low angle · catching-breath hands-on-knees gym full · self-hug cold
bus-stop coat full · hair-toss mid-motion 3/4 golden hour waist-up ·
backpack strap one-shoulder station far-full · holding tray both hands
restaurant waist-up (contact test) · leash dog-walk hand low park
knees-up (dog later/optional) · suitcase handle platform far-full ·
bookstore ladder foot-on-rung reaching (later) · eyes-down phone-low
elevator waist-up (later) · shielding-eyes sun beach profile full ·
deep-breath palms-up rooftop far-wide · prayer-hands grateful window
light waist-up · chin-rest thinking library knees-up.

### Sitting
Upright chair, feet flat, hands on thighs · sofa edge leaning forward
elbows on knees · sideways on chair, legs to one side · legs crossed at
knees · cross-legged on floor/cushion · side-saddle on chair · knees up
hugging legs (floor/sofa) · leaning back, arm along sofa top · leaning
forward over table, chin on hands · sitting at desk/table writing/typing ·
on stairs, one knee up, arm resting on it · on bed edge, feet flat ·
on countertop, legs dangling · on floor back against sofa · stool,
one foot on rung · kneeling on chair turned around (backwards chair) ·
sitting with one leg extended straight, other bent.

### Kneeling / crouching / squatting
Kneeling upright both knees, hands on thighs · kneeling leaning forward,
hands on floor · one-knee proposal kneel · side-sit kneel (both legs folded
to one side) · crouching low, heels down · squatting resting elbows on
knees · sitting back on heels (seiza-style) · kneeling on bed/sofa leaning
on cushions · gardening kneel reaching forward.

### Lying / reclining
On back on bed, arms by sides · on back, one knee bent up · on side,
head propped on hand, legs stacked/bent · stomach down, chin on folded
arms · stomach down, lower legs bent up crossed · reclining on sofa,
legs along sofa, one arm behind head · on grass blanket, one arm shading
eyes · curled on side hugging pillow · sprawled star-shaped on bed ·
sitting up in bed leaning on headboard, knees bent under blanket edge.

### Leaning / bending
Bent over at waist, hands on knees (straight back) · bent over table/counter
reaching · leaning back against wall, one foot up on wall · leaning on
counter, hip cocked · leaning over bed · bending to pick something up ·
leaning out of a window · slouched shoulders-to-wall slide · leaning on
a railing/balcony · torso twist stretch leaning on doorframe.

### Movement / action
Walking mid-stride toward/away/sideways · turning back over shoulder ·
jogging/hiking step · dancing spin · reaching up for a shelf · carrying
a tray/bag/box · playful jump landing · stretching after waking · yoga:
tree pose, warrior II, downward dog (clear limbs), seated twist.

Within **every** category, axes B–E variations multiply the list
(presentation × angle × distance × scene). Catalog grows by tested
survivors only.

## Workflow rules (user-set)

- Work preset by preset: **Anime (@animeImproved) first**, then the other
  picmodes; test cross-preset conversion of the same pose, or make it
  preset-specific and note why.
- **List-first protocol (user-corrected):** for each pose category, present
  the full candidate list first and **ask whether to continue adding more
  poses to that list** — the user can say yes and name additions (e.g.
  "add this one") before any testing pass on that category starts.
- **After finishing a pass of a pose category, always ask the user if
  there are any other poses in that category they want added** before
  moving on.
- Deformation rule: prefer the least-deformation poses; if a test image
  shows deformity, retry it another way and re-run to make sure before
  it counts as a library pose (see step 3).
- Stepwise: one test generation at a time, inspect, report, stop.
- Keep a lookout for poisoned words in assembled prompts and log them
  with the exact phrase + the artifact it caused.

## Poisoned-words log

### @animeImproved (Anime picmode) — standing test, Chloe, living-room sundress
Result: anatomy/hands clean, but frame cropped at the shins despite the
caption demanding "full body visible head to feet".

Suspects in the assembled prompt:

1. `Spontaneous personal-photo feel, plausible self-captured viewpoint
   with believable perspective.` (preset prefix) — prime suspect for
   arm's-length selfie framing that crops the body.
2. `Natural self-captured perspective, no mirror-selfie or reflection
   composition…` (preset suffix) — repeats "self-captured".
3. `Never show any camera or capture equipment.` — negation mentioning
   the camera may prime camera concepts anyway.
4. `photographic realism` (prefix) on an illustration preset — may pull
   framing toward candid-photo crops.
5. Negative prompt gap: **no** cropped-feet / cut-off / out-of-frame terms
   in @animeImproved's negative list, so nothing fights the crop.
6. Mood clause `(distant dreamy gaze…:1.5)` fought the caption's
   "facing the camera" (minor; gaze in result still read fine).

Hypothesis to test next standing passes: a far/full-body caption variant
(and later a preset-wording variant without "self-captured") — compare
framing. Do not edit preset text until the comparison confirms it.

Standing re-run (different way, same seed/scene/character): caption
changed to "seen from across the room in a wide full-body shot, her
whole figure … small in the frame with wooden floor clearly visible
beneath her feet and empty wall space above her head". Result PASS:
entire figure head-to-bare-feet in frame, arms/hands/legs/feet correct.
Conclusion so far: explicit wide-shot distance + floor/ceiling space
phrasing in the caption counteracts the self-captured framing poison
well enough for full-body refs. Preset text left untouched.

## Standing batch 1 results (Anime preset, Chloe, real pipeline)

Every result shown to the user as generated. Verdicts strict (attachment
rule above). Signature scribble bottom-right appears in most images —
logged poison suspect (artist-signature affinity; preset negatives
already include signature, still leaking).

- standing-wide (v2 re-run): **PASS (strict re-audit)** — even weight,
  arms hanging with hands attached at sides, feet flat, full body; no
  obvious deformity, detached limb, or intent mismatch found on enlarged
  crop inspection. Catalogued.
- hipcocked v1: **FAIL** — duplicated person (two figures).
- hipcocked v2: **FAIL (intent, strict re-audit)** — weight-shift
  bent-knee stance but both arms hang; no hand on hip (hand-on-hip never
  landed in 3 tries). Bent leg's foot is pointed/dangling rather than
  planted. Not catalogued.
- hipcocked v3: mechanics miss (arm flung out, expression off) — parked
  with the hand-on-hip variant.
- hand-on-hip (one hand, restart with hand-fix wording): 4 attempts
  **FAIL** — #1 jeans leg vanishes into white cloth flap + hanging claw
  hand (hip hand itself clean); #2 sundress shrug arm with fused
  fingertips (hip hand clean); #3 hanging forearm vanishes behind skirt
  (missing hand); #4 free hand pinky bends backward (hip hand clean).
  Pattern: spread-on-hip hands render clean; free hanging/extended
  hands deform. Resolved by mechanics change:
- both hands on hips: **PASS** — sundress, weight cocked, both feet flat
  parallel, both hands planted spread over hip bones (fingers separated,
  thumbs readable, forearms attached, elbows flared both sides), dress
  intact, no deformities on enlarged crops. Catalogued (standing, both
  hands on hips). One-hand-on-hip with free hanging hand remains parked.
- toe-tap (restart): attempts 1–2 **FAIL** at default seed 295839067
  (duplicate person; third leg). Seed 731904555 **FAIL intent** (both
  feet flat, legs apart). Seed 118273645 **FAIL (user-caught hands)** —
  toe-tap legs/feet were correct (weight foot flat, front crossed foot
  heel raised toes on floor, exactly two legs), but both hip hands show
  too many finger segments (extra fingers). Initially mislabelled PASS;
  downgraded. Retrying toe-tap with hands-behind-back arms (no visible
  fingers) on a fresh seed.
  Hands-behind retries: seed 555021987 **FAIL** (tapping foot extended,
  floating off floor); seed 864209137 **FAIL** (duplicate person); seed
  246813579 **FAIL** (third leg); seed 118273645 hands-behind **FAIL**
  (third bent leg behind crossed leg); seed 975318642 sneakers
  uncrossed **FAIL** (tapping sneaker dangling off floor). Toe-tap
  **PARKED later-risk** after 9 attempts — needs a different solution
  (e.g. foot planted on a low step/rung, profile angle pass) before it
  can PASS.
- legs apart confident stance: seed 528461937 **FAIL intent** (feet
  together). Seed **739284156 PASS + regen-confirm clean** — feet wide
  apart with clear floor gap, sneakers flat, legs straight angled out,
  both hands planted spread on hips (fingers separated, forearms
  attached), chin up. Catalogued (standing legs apart, both hands on
  hips, seed 739284156, regen-confirmed).
- armscrossed: default-seed attempt **FAIL (strict re-audit)** — one hand
  visibly grips the opposite arm, but the other hand shows only a
  severed-looking fingertip sliver at the sleeve edge (detached
  fragment) and toes are fused. Restart attempts: seed 342987561
  **FAIL** (four people); seed 675128943 **FAIL** (duplicate person);
  seed **135792468 PASS per user verdict** (agent initially called the
  viewer-right grip hand a fused mitten — user overruled: PASS).
  Regen-confirm (identical request, same seed) regenerated clean —
  near-identical composition, no new deformities. **Catalogued
  (standing arms crossed, seed 135792468, regen-confirmed).**
- handsbehind: **PASS (strict re-audit)** — hands occluded behind back
  by design, upper arms visibly converge behind torso/dress (no floating
  or severed hand fragment), chest lifted, feet flat with believable
  floor contact on enlarged crop inspection.
- claspedtoetap v1: **TEST CONTAMINATION** — preview active thread had
  switched to Frieren; wrong character (pose itself clean). Harness fix:
  pin Chloe thread (id 5) in tests.
- claspedtoetap v2: **FAIL (intent + hands, strict re-audit)** — hands
  clasped low but fingers read as fused fists; both feet flat in shoes,
  no heel-raised toe-tap. Not catalogued.
- overhead v1: **FAIL (hands)** — laced fingers merged at top.
- overhead v2: **FAIL** — splayed/fused hands, cropped below knees.
  Overhead-stretch parked as later-risk (needs a safer hand solution).
- mug v1: **FAIL — FALSE PASS CORRECTED BY USER.** Mug hand emerged
  from behind body with no visible forearm (looked detached). Originally
  mislabelled PASS by agent; user caught it. Strict attachment rule added.
- mug v2: **FAIL (intent, strict re-audit)** — mug rests on the counter
  behind her, not held in any hand (holding-the-mug never landed).
  Counter hand also has merged-looking fingertips and the rear foot is
  mostly occluded/pointed behind the front leg. Not catalogued.
- standing mug held (restart, hand-fix wording): attempt 1 **FAIL
  (framing)** — mug truly held both hands, but frame crops below knees;
  attempt 2 **FAIL (thumbs)** — extreme-wide full body correct but hands
  too small/thumbs unreadable on mug front; attempt 3 **PASS** — standard
  full-body framing, sneakers flat, mug actually held with both hands
  (fingers curled around both sides, thumbs/fingers at top sides,
  forearms fully visible attached), no claw/spindly/fused fingers on
  enlarged crops. Catalogued (standing, holding coffee mug both hands).
- sitting sofa-edge v2: **FAIL (user-caught hand deformity)** — seat
  contact itself was correct (bottom pressed into cushion, thighs on
  seat, feet planted), but both hands show big deformities: fingers
  long/spindly/uneven, fingertips merging into knees, thumbs unclear.
  Agent initially mislabelled PASS; user caught it. Retry v3 with flat
  palms-down hands spread on thighs.
- sitting sofa-edge v3: **FAIL (hands)** — seat contact correct (bottom
  in cushion, thighs on seat, feet flat on rug), but hands still show
  long/spindly/uneven fingers with fused bases curling over knees,
  unclear thumbs, plus a stray gold ring artifact on one finger.
  Pose mechanics/contact validated; hand placement needs a different
  solution (e.g. palms flat on the cushion beside hips, or hands in lap
  holding a mug) before sitting can PASS.
- sitting sofa-edge v4: **FAIL (hands, improved)** — first retry with
  hand-fix positives/negatives appended to the assembled prompt (see
  deform-retry ladder). Model put hands back on knees/thighs instead of
  cushion beside hips. Hands improved vs v2/v3 (fingers separated, no
  claw curl, no ring artifact) but crop still shows thin/uneven fingers
  and thumbs not clearly readable. Seat contact and feet correct. Not
  catalogued; sitting hand placement still unresolved.
- sitting holding mug in lap: **PASS** — resolved by changing the hand
  solution (mug-in-lap with hand-fix positives/negatives): bottom firmly
  in sofa cushion, thighs resting on seat cushion, feet flat on rug,
  mug actually held (right fingers curled around handle, left fingertips
  wrapped on far side of mug, both forearms fully visible attached, mug
  resting on lap), no claw/fused/spindly fingers on enlarged crops.
  Catalogued as its own entry (sitting + mug held); hands-on-thighs
  sitting remains unresolved/parked.

## Test assets

- `scratch/shots/pose-anime-standing-real.jpg` — Anime/Chloe standing
  sundress living room (limbs PASS, framing FAIL: shins cropped).
- `scratch/shots/pose-anime-standing-wide.jpg` — same test re-run with
  wide-shot caption (framing PASS: full body head-to-feet, floor +
  wall space visible; anatomy PASS). First catalogued poseText candidate:
  "One woman standing upright facing the camera, weight even on both
  feet flat on the floor, legs straight and parallel, arms hanging
  relaxed at her sides with open hands by her thighs, head straight
  facing forward." (to be re-extracted by vision at seeding time.)
- Standing test assembled prompt: `scratch/pose-prompts-anime-full.json`.
- Abandoned studio-background pair (plain grey backdrop, generic model)
  was generated first and **deleted** — wrong context; everything now goes
  through the real pipeline with a real character.
