# Character reply protocol audit

The chat provider accepts a text prompt and completion prefix, not a native tool-call schema. The app validates compact controls extracted from the completion and applies its existing UI/database operations; no fake actions are substituted.

| Surface | Model interface | Execution and state |
| --- | --- | --- |
| Mood and intensity | Main generation is primed with `(mood: `; the model supplies its own word and 1–5. Continue can use a trailing tag. | Stored in `thread.customData.moods` via `moodModule.setMood`. Header, card, Moods and Info read the state. One fallback can infer only the missing mood; invalid replies leave mood unchanged. |
| Reactions | `(react: 😂)` or another single emoji; `(react: none)` removes. | Stored in the contextual user message's `customData.waReaction`, with the existing chip cache invalidation. This is the existing single reaction slot shared with manual reactions, not a new second slot. |
| Relationship | `(relationship: is dating)` or another short phrase, only for an actual change. | Updates the character → user relationship in `thread.customData.relationships`, read by the next reply and Info. |
| Spice | `(spice: N)`, 0–5, only when appropriate. | Uses the existing **global** spice preference via `aht.setSpiceLevel`; this is not a per-chat tool. |
| Inline emoji | Literal emoji in the reply, informed by Emoji Style when enabled. | Normal reply text, not a reaction chip. |
| Pacing | Blank lines or standalone `///` separators; compatible with the old `***` and `|||` separators. | The Split setting converts text-only new replies into separate DB messages. Image-bearing replies keep their existing grouped rendering. Regeneration preserves the message's variant structure. |
| Photo | `<image>detailed visual prompt</image>`; syntax now included at the task regardless of keywords. | Existing text-to-image pipeline applies prompt settings and renders the generated asset. Independent auto-illustration, when enabled, is separate from intentional photo sharing. |
| Spontaneous/background turn | Existing scheduler asks for an in-character turn or `[no message]`; not a tag that can schedule jobs. | Accepted turns use the same reply path. `[no message]` does not classify or mutate character state. Background delivery and unread effects remain owned by the scheduler/skin. |
| Memory / continuity / story tooling | Reply context gets relevant memory/lore, summaries, linter guidance and enabled prompt providers (manual mood, traits, emoji, scene, beats, timeline, relationships, language, group director, etc.). | These are context and/or separate app workflows, not writable reply controls. Custom-code events remain available. No invented tags for them. |

## Verification

Eight live scripted scenarios (real model, isolated character and chats) supplied valid mood controls in the first generation. Humor produced `amused 4` and 😂, affection `touched 5` and ❤️, embarrassment `bashful 4`, and bad news `sympathetic 4`. The jacket scenario produced a rendered 512×768 photo, a visible reaction chip, and a mood badge. The mutual commitment stored `dating`; the studio celebration stored three bubbles. A routine delivery update still got 👍, so reaction selection remains model judgment, not a guarantee. Live replies tested did not change the spice dial; a synthetic reply proved the actual write path. The test preference was restored.

Synthetic completion tests separately exercised rejection of malformed reaction and mood, disabled self-management, and regeneration (including retention of the previous variant). With a simulated missing main tag, the real fallback generated `longing 4` and preserved the reply, including its original internal spacing. A malformed fallback did not save mood or replace the reply. These are scoped tests, not a guarantee for all model outputs. The lengthy Messaging preset is unchanged; the plugin still trims the middle of large contexts, but the compact execution contract is at the tail and mood is primed at the completion boundary.

## Asterisk-action enforcement

Generated character replies are staged and checked before rendering or dispatch to custom code, including regeneration and continuation. Asterisk-delimited spans (including Markdown emphasis) are blocked, regardless of the dynamic mood toggle. The app tries one rewrite to express the removed action as natural texting, emoji, enabled bubble pacing, or an actual reaction tag. If the rewrite repeats the notation or changes an existing photo prompt, the app uses the stripped original dialogue instead; empty output is not sent. The validator preserves existing image blocks and the standalone three-asterisk bubble separator. Saved messages and manually typed user messages are not retroactively edited. The staged character turn is delivered as one sanitized final chunk to custom-code listeners.

Verified a simulated \*laughs softly\* draft through a real rewrite call: the DB and UI showed plain dialogue, inline emoji, and an actual reaction chip. Also tested repeated notation, a narration-only failure, split separators, and the dynamic toggle off. A separate live reply used a mood, reaction, and split bubbles without action notation.
