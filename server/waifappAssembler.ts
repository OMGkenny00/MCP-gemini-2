import type {
  AssembledPromptResult,
  BridgeSettings,
  GenerateRequestInput,
  NativeResolution,
  OrientationMode,
  ParsedToken,
} from '../shared/types.ts';
import type { LoadedWaifappSnapshot } from './waifappLoader.ts';

const NATIVE_SIZES: Record<'portrait' | 'landscape', NativeResolution> = {
  portrait: '512x768',
  landscape: '768x512',
};

const ALLOWED_TOKENS = new Set([
  'seed',
  'guidancescale',
  'resolution',
  'negativeprompt',
  'removebackground',
  'width',
  'height',
  'style',
  'savetitle',
  'savedescription',
]);

// Exact mood adverbs/weights from index.html lines 10320-10321
const WA_MOOD_ADVERBS: Record<number, string> = {
  1: 'faintly',
  2: 'subtly',
  3: 'clearly',
  4: 'strongly',
  5: 'overwhelmingly',
};
const WA_MOOD_WEIGHTS: Record<number, number> = {
  1: 0.75,
  2: 0.9,
  3: 1.05,
  4: 1.25,
  5: 1.5,
};

/** Exact port of tokenize() from src/image-config.js lines 38-53. */
export function tokenizePrompt(
  text: string,
  tokens: ParsedToken[],
  source: string,
): string {
  const lead = /\(([a-z][\w-]*):::/gi;
  let result = '';
  let offset = 0;
  let m: RegExpExecArray | null;
  while ((m = lead.exec(text))) {
    let depth = 1;
    let end = lead.lastIndex;
    for (; depth && end < text.length; end++) {
      if (text[end] === '(') depth++;
      else if (text[end] === ')') depth--;
    }
    if (depth) {
      lead.lastIndex = m.index + m[0].length;
      continue;
    }
    result += text.slice(offset, m.index);
    tokens.push({
      key: m[1].toLowerCase(),
      value: text.slice(lead.lastIndex, end - 1).trim(),
      source,
    });
    offset = lead.lastIndex = end;
  }
  return result + text.slice(offset);
}

/** Exact port of combinePrompt() from src/image-config.js lines 59-79. */
export function combinePrompt(layers: Array<string | undefined | null>, negatives = false): string {
  const seen = new Set<string>();
  const chunks: string[] = [];
  for (const layer of layers) {
    let depth = 0;
    let start = 0;
    const text = String(layer || '').trim();
    for (let i = 0; i <= text.length; i++) {
      const c = text[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
      if (i !== text.length && (c !== ',' || depth || text[i - 1] === '\\')) continue;
      const term = text.slice(start, i).trim();
      start = i + 1;
      if (!term) continue;
      const key = term.toLowerCase().replace(/\s+/g, ' ');
      const dedupe = negatives || !/[()\[\]{}]/.test(term);
      if (dedupe && seen.has(key)) continue;
      if (dedupe) seen.add(key);
      chunks.push(term);
    }
  }
  return chunks.join(', ');
}

/** Exact port of fitMiddle() from src/image-config.js lines 85-105. */
export function fitMiddle(text: string, max: number): string {
  const str = String(text || '');
  const limit = Number(max) || 0;
  if (limit <= 0) return '';
  if (str.length <= limit) return str;
  if (limit < 300) return str.slice(0, limit);
  const headBudget = Math.floor(limit * 0.62);
  let head = str.slice(0, headBudget);
  const hb = Math.max(head.lastIndexOf('. '), head.lastIndexOf(', '), head.lastIndexOf('\n'));
  if (hb > headBudget * 0.55) head = head.slice(0, hb + 1);
  const tailBudget = limit - head.length - 2;
  if (tailBudget <= 40) return str.slice(0, limit);
  let tail = str.slice(str.length - tailBudget);
  let cut = -1;
  const lim = Math.min(240, tail.length);
  for (let i = 0; i < lim; i++) {
    if (tail[i] === '\n') {
      cut = i + 1;
      break;
    }
    if (tail[i] === '.' && tail[i + 1] === ' ') {
      cut = i + 2;
      break;
    }
  }
  if (cut > 0) tail = tail.slice(cut);
  const out = `${head.trimEnd()} ${tail.trim()}`;
  return out.length <= limit ? out : out.slice(0, limit);
}

/** Port of dollModerateLookText() from src/imagestyles.js lines 1025-1048. */
export function dollModerateLookText(text: string, presetValue: string): string {
  if (!text) return text;
  if (!/^\s*@(dollTuned|doll|casualPhoto2026Male|casualPhoto2026)\b/.test(presetValue || '')) {
    return text;
  }
  let s = String(text)
    .replace(/\b(glowing|glows|glowed|glow)\b/gi, '')
    .replace(/\banime\b/gi, '')
    .replace(/\bmanga\b/gi, '')
    .replace(/\bcute\b/gi, '')
    .replace(/\b(sweet|intense)[\s,]+blushing\b/gi, 'softly blushing')
    .replace(/\b(?:(?:slightly|very|so)\s+)?intense\s+(smile|expression|gaze)\b/gi, '$1');
  s = s.replace(
    /\b(big|large|huge|enormous|sparkling|glossy|wide)[\s,;]+((?:[A-Za-z-]+[\s,;]+){0,3}?eyes)\b/gi,
    'detailed $2 with bright highlights',
  );
  s = s.replace(
    /\b(violet|emerald(?:-green)?|crimson|scarlet|ruby|red|brown|blue|green|golden|amber|grey|gray|silver|pink|purple|black|dark|light|deep|ocean|jade|hazel|storm|wine|rose)(?:\s+([a-z]+))?\s+eyes(?:\s+with bright highlights)?\b/gi,
    (m, p1: string, p2: string | undefined, off: number, str: string) => {
      const before = String(str).slice(Math.max(0, off - 40), off);
      if (/\bdetailed\s+(?:[a-z-]+[\s,]+){0,3}$/i.test(before)) return m;
      return `detailed ${p1}${p2 ? ` ${p2}` : ''} eyes with bright highlights`;
    },
  );
  return s
    .replace(/\s+/g, ' ')
    .replace(/\s+\./g, '.')
    .replace(/,\s*,/g, ',')
    .trim();
}

export function isExtremeCloseUpShot(text: string): boolean {
  const s = String(text || '').toLowerCase();
  return /\b(extreme\s+close[- ]?up|macro\s+shot|close[- ]?up\s+(?:of|on)\s+(?:her|his|their)?\s*(?:breasts?|chest|nipples?|ass|butt(?:ocks?)?|thighs?|hips?|waist|stomach|belly|legs?|hands?|feet))\b/i.test(
    s,
  );
}

export function isLowerWaistCloseUpShot(text: string): boolean {
  const s = String(text || '').toLowerCase();
  if (/\b(breasts?|chest|nipples?|cleavage|face|eyes?|lips?)\b/i.test(s)) return false;
  return /\b(ass|butt(?:ocks?)?|bottom|thighs?|hips?|waist|stomach|belly|abdomen|legs?|knees?|calves|shins?|feet|toes?)\b/i.test(
    s,
  );
}

function validInt(v: unknown, min: number, max: number): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (!/^-?\d+$/.test(String(v))) return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || n > max) return null;
  return n;
}

function getEffectiveLegacyStyle(
  snapshot: LoadedWaifappSnapshot,
  settings: BridgeSettings,
  styleId: string,
) {
  const base = snapshot.legacyStyles[styleId];
  const ov = settings.presetOverrides[styleId];
  if (!base && !ov) return null;
  return {
    id: styleId,
    prefix: ov?.prefix !== undefined ? ov.prefix : base?.prefix || '',
    suffix: ov?.suffix !== undefined ? ov.suffix : base?.suffix || '',
    negative: ov?.negative !== undefined ? ov.negative : base?.negative || '',
  };
}

/**
 * Exact port of composite legacy style resolution from index.html lines 10774-10809.
 */
function findCompositePresetId(
  value: string,
  allIds: string[],
): string | null {
  if (!value || allIds.includes(value)) return null;
  const sorted = [...allIds].sort((a, b) => b.length - a.length);
  for (const pid of sorted) {
    if (value.startsWith(pid)) {
      const rest = value.slice(pid.length);
      if (/^[\s,;|]/.test(rest) && rest.trim()) return pid;
    }
  }
  return null;
}

function matchTriggers(
  triggerLinesRaw: string,
  triggerCaption: string,
  charName: string,
  hideName: boolean,
): { prepend: string[]; append: string[]; matched: string[] } {
  const prepend: string[] = [];
  const append: string[] = [];
  const matched: string[] = [];
  const seen = new Set<string>();
  const lines = String(triggerLinesRaw || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const regexLine = line.match(/^\s*\/(.+)\/([gimsuvy]*):(.+)$/);
      const colon = line.indexOf(':');
      if (colon < 1) continue;
      const keyword = line.slice(0, colon).trim();
      if (!keyword) continue;
      const escapedKw = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const isMatch = regexLine
        ? new RegExp(regexLine[1], regexLine[2]).test(triggerCaption)
        : (` ${triggerCaption.toLowerCase()} `.includes(keyword.toLowerCase()) &&
            new RegExp(`(?<![\\p{L}\\p{N}])${escapedKw}(?![\\p{L}\\p{N}])`, 'iu').test(triggerCaption)) ||
          (hideName && keyword.toLowerCase() === charName.trim().toLowerCase());
      if (!isMatch) continue;
      let text = (regexLine ? regexLine[3] : line.slice(colon + 1)).trim();
      const isPrepend = /^@prepend\s+/i.test(text);
      text = text
        .replace(/^@prepend\s+/i, '')
        .replace(/\{\{char\}\}/g, charName)
        .replace(/\{\{user\}\}/g, 'the user');
      const norm = text.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      matched.push(keyword);
      if (isPrepend) prepend.push(text);
      else append.push(text);
    } catch {
      // Skip malformed regex trigger lines.
    }
  }
  return { prepend, append, matched };
}

/**
 * Assembles a full Perchance textToImagePlugin request matching WaifApp's
 * waAssembleImageRequest() + waImageConfig.resolve() pipeline verbatim.
 */
export function assembleWaifappRequest(
  input: GenerateRequestInput,
  settings: BridgeSettings,
  snapshot: LoadedWaifappSnapshot,
): AssembledPromptResult {
  const warnings: string[] = [];
  const char = settings.character;
  const charName = char.name || 'character';
  const hideName = input.hideNameInImages ?? settings.policy.hideNameInImages;
  const maxChars = Math.max(500, Math.min(8000, settings.maxPromptChars || 4000));

  let corePrompt = String(input.prompt || '').trim();
  if (hideName && charName.length >= 3) {
    const esc = charName.replace(/[.*+?()|[\]\\]/g, '\\$&');
    corePrompt = corePrompt
      .replace(new RegExp(`\\b${esc}\\b`, 'gi'), '')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.;!?])/g, '$1')
      .trim();
  }

  // Split tokens from caption first so trigger matching sees clean caption text.
  const tokens: ParsedToken[] = [];
  const triggerCaption = tokenizePrompt(
    corePrompt.replace(/\{\{char\}\}/g, charName).replace(/\{\{user\}\}/g, 'the user'),
    tokens,
    'caption',
  ).trim();

  // Resolve explicit IMAGE_STYLES override (wins over legacy @preset).
  const requestedImageStyleId = (input.imageStyleId ?? char.imageStyleId ?? '').trim();
  const explicitImageStyle = requestedImageStyleId
    ? snapshot.imageStyles.find((s) => s.id === requestedImageStyleId) || null
    : null;

  const allLegacyIds = Object.keys({
    ...snapshot.legacyStyles,
    ...settings.presetOverrides,
  });

  // Determine raw prefix/suffix/negative fields (matching index.html line 10774).
  const rawPrefix =
    input.prefix !== undefined
      ? input.prefix
      : input.style !== undefined
        ? input.style
        : char.imagePromptPrefix || settings.defaultLegacyStyleId || '@dollTuned';
  const rawSuffix =
    input.suffix !== undefined
      ? input.suffix
      : input.style !== undefined
        ? input.style
        : char.imagePromptSuffix || settings.defaultLegacyStyleId || '@dollTuned';
  const rawSufNeg =
    input.negativePrompt !== undefined
      ? input.negativePrompt
      : input.style !== undefined
        ? input.style
        : char.imagePromptSufNeg || '';

  const values = [rawPrefix, rawSuffix, rawSufNeg];
  const exactLegacyId = values.find((v) => allLegacyIds.includes(v));
  const compositeLegacyId = values.map((v) => findCompositePresetId(v, allLegacyIds)).find(Boolean) || null;
  const legacyId = exactLegacyId || compositeLegacyId || undefined;
  const fallbackStyleId = settings.defaultLegacyStyleId || '@dollTuned';
  const fallbackLegacy = getEffectiveLegacyStyle(snapshot, settings, fallbackStyleId);

  const expandField = (idx: 0 | 1 | 2): string => {
    const val = values[idx];
    const key = idx === 0 ? 'prefix' : idx === 1 ? 'suffix' : 'negative';
    const isExactPreset = allLegacyIds.includes(val);
    const compId = findCompositePresetId(val, allLegacyIds);
    if (compId) {
      const rest = val.slice(compId.length).replace(/^[\s,;|]+/, '').trim();
      const custom = rest.replace(/\{\{char\}\}/g, charName).replace(/\{\{user\}\}/g, 'the user');
      if (explicitImageStyle) return custom;
      const preset = getEffectiveLegacyStyle(snapshot, settings, compId);
      const pre = preset ? preset[key].trim() : '';
      return [pre, custom].filter(Boolean).join(', ');
    }
    if (isExactPreset) {
      if (explicitImageStyle) return '';
      const preset = getEffectiveLegacyStyle(snapshot, settings, val);
      return (preset ? preset[key] : '').trim();
    }
    if (!val && idx !== 2 && !explicitImageStyle && !legacyId) {
      return (fallbackLegacy ? fallbackLegacy[key] : '').trim();
    }
    return String(val || '').replace(/\{\{char\}\}/g, charName).replace(/\{\{user\}\}/g, 'the user').trim();
  };

  let prefixUsed = expandField(0);
  let suffixUsed = expandField(1);
  let sufNegUsed = expandField(2);

  let resolvedStyleId: string | null = null;
  let resolvedStyleSource: AssembledPromptResult['resolvedStyleSource'] = 'custom';
  if (explicitImageStyle) {
    resolvedStyleId = explicitImageStyle.id;
    resolvedStyleSource = 'image_style';
    prefixUsed = combinePrompt([explicitImageStyle.start, prefixUsed]);
    suffixUsed = combinePrompt([suffixUsed, explicitImageStyle.end]);
  } else if (legacyId) {
    resolvedStyleId = legacyId;
    resolvedStyleSource = 'legacy_preset';
  } else if (!rawPrefix && !rawSuffix) {
    resolvedStyleId = fallbackStyleId;
    resolvedStyleSource = 'default';
  }

  // Trigger lines (matching index.html lines 10826-10845).
  const triggersRaw = input.triggers !== undefined ? input.triggers : char.imagePromptTriggers;
  const triggerRes = matchTriggers(triggersRaw, triggerCaption, charName, hideName);

  // Mood clause (matching WA_MOOD_ADVERBS/WA_MOOD_WEIGHTS).
  const moodLabel = (input.moodLabel ?? settings.defaultMoodLabel ?? '').trim();
  const moodIntensity = Math.min(5, Math.max(1, Math.round(input.moodIntensity ?? settings.defaultMoodIntensity ?? 3)));
  const closeUpActive = isExtremeCloseUpShot(triggerCaption);
  const lowerWaistCloseUp = closeUpActive && isLowerWaistCloseUpShot(triggerCaption);
  let moodClause = '';
  if (settings.policy.moodInImages && moodLabel && !closeUpActive) {
    const adv = WA_MOOD_ADVERBS[moodIntensity] || 'clearly';
    const wt = WA_MOOD_WEIGHTS[moodIntensity] || 1.05;
    moodClause = `(${adv} ${moodLabel} expression, matching natural body language:${wt})`;
  }

  // Appearance / Look lock affixes (recency tail, matching index.html line 11238).
  const baseAppearanceRaw = input.baseAppearance !== undefined ? input.baseAppearance : char.baseAppearance;
  const activeOutfitRaw = input.activeOutfit !== undefined ? input.activeOutfit : char.activeOutfit;
  const appearanceNotesRaw = char.appearanceNotes;
  const dollModerateTarget = resolvedStyleId || rawPrefix;
  let dollModerationApplied = false;

  const formatAppearance = (raw: string): string => {
    let t = raw.trim();
    if (!t) return '';
    if (settings.policy.dollLookModeration && dollModerateTarget) {
      const modded = dollModerateLookText(t, dollModerateTarget);
      if (modded !== t) dollModerationApplied = true;
      t = modded;
    }
    return t;
  };

  const appearanceParts: string[] = [];
  if (settings.policy.baseAppearanceLock && (!closeUpActive || settings.policy.baseAppearanceCloseUp)) {
    const b = formatAppearance(baseAppearanceRaw);
    if (b) {
      const cleaned = lowerWaistCloseUp
        ? b.replace(/[^.!?]*\b(hair|face|eyes?|lips?|blush|smile|brows?)\b[^.!?]*[.!?]?/gi, '').trim()
        : b;
      if (cleaned) appearanceParts.push(cleaned);
    }
  }
  const outfitClean = formatAppearance(activeOutfitRaw);
  if (outfitClean) appearanceParts.push(`Wearing: ${outfitClean}`);
  const notesClean = formatAppearance(appearanceNotesRaw);
  if (notesClean && !lowerWaistCloseUp) appearanceParts.push(notesClean);
  const appearanceAffixes = appearanceParts.join(' ').trim();

  // Enhancement text from src/image-config.js.
  const enhancementId = input.enhancement ?? settings.render.enhancement ?? 'none';
  const enhancementText = snapshot.enhancements[enhancementId]?.promptText || '';

  // Also parse tokens inside prefix/suffix/options.
  const cleanPrefix = tokenizePrompt(prefixUsed, tokens, 'prefix');
  const cleanSuffix = tokenizePrompt(suffixUsed, tokens, 'suffix');
  if (char.imagePromptOptions?.trim()) {
    tokenizePrompt(char.imagePromptOptions, tokens, 'options');
  }
  if (sufNegUsed) {
    sufNegUsed = tokenizePrompt(sufNegUsed, tokens, 'negative');
  }

  // Warn about unsupported tokens (exact check from src/image-config.js line 111).
  const ignoredTokens = [...new Set(tokens.filter((t) => !ALLOWED_TOKENS.has(t.key)).map((t) => t.key))];
  if (ignoredTokens.length) {
    warnings.push(
      `Unsupported options ignored: ${ignoredTokens.join(', ')}. Sampler and steps are provider-controlled.`,
    );
  }

  const takeToken = (key: string, validate: (v: string) => boolean = () => true): string | undefined => {
    const matching = tokens.filter((t) => t.key === key);
    for (const item of [...matching].reverse()) {
      if (validate(item.value)) return item.value;
      warnings.push(`Invalid ${key} token ignored: ${item.value.slice(0, 50)}`);
    }
    return undefined;
  };

  // Resolution resolution (exact WaifApp square ban: ONLY 512x768 or 768x512).
  const orientationMode: OrientationMode = input.orientation ?? settings.render.orientation ?? 'auto';
  const fixed = orientationMode === 'portrait' || orientationMode === 'landscape';
  const explicitRes = String(
    takeToken('resolution', (v) => /^\d+x\d+$/i.test(v)) ?? input.resolution ?? '',
  ).trim();
  const pair = /^(\d+)x(\d+)$/i.exec(explicitRes);
  let orientation: 'portrait' | 'landscape';
  if (fixed) {
    orientation = orientationMode;
    if (pair && NATIVE_SIZES[orientation] !== explicitRes.toLowerCase()) {
      warnings.push('Fixed orientation overrides the requested resolution.');
    }
  } else if (pair && Number(pair[1]) === Number(pair[2])) {
    orientation = 'portrait';
    warnings.push(`${explicitRes} normalized to 512x768 portrait (square resolutions are forbidden in WaifApp).`);
  } else if (pair) {
    orientation = Number(pair[1]) > Number(pair[2]) ? 'landscape' : 'portrait';
  } else if (/\b(square|1:1)\b/i.test(triggerCaption)) {
    orientation = 'portrait';
    warnings.push('Square/1:1 hint normalized to 512x768 portrait (square resolutions are forbidden in WaifApp).');
  } else if (/\b(landscape|wide[ -]?angle|wide shot|horizontal framing|horizontal|panorama)\b/i.test(triggerCaption)) {
    orientation = 'landscape';
  } else {
    orientation = 'portrait';
  }
  const resolution: NativeResolution = NATIVE_SIZES[orientation];
  if (explicitRes && explicitRes.toLowerCase() !== resolution && !(pair && Number(pair[1]) === Number(pair[2]))) {
    warnings.push(`${explicitRes} normalized to the supported ${resolution} ${orientation} size.`);
  }

  // Seed resolution (matches WaifApp seed=0 -> "0" workaround).
  const explicitSeedToken = validInt(takeToken('seed', (v) => validInt(v, -1, 4294967295) !== null), -1, 4294967295);
  const inputSeed = validInt(input.seed, -1, 4294967295);
  const settingsSeed = validInt(settings.imageSeed, -1, 4294967295);

  let resolvedSeedNumeric: number;
  let seedWasRandom = false;
  if (inputSeed !== null && inputSeed >= 0) {
    resolvedSeedNumeric = inputSeed;
  } else if (inputSeed === -1) {
    resolvedSeedNumeric = Math.floor(Math.random() * 2147483647);
    seedWasRandom = true;
  } else if (explicitSeedToken !== null && explicitSeedToken >= 0) {
    resolvedSeedNumeric = explicitSeedToken;
  } else if (settings.seedPolicy === 'fixed_chat' && settingsSeed !== null && settingsSeed >= 0) {
    resolvedSeedNumeric = settingsSeed;
  } else if (settings.seedPolicy === 'explicit' && settingsSeed !== null && settingsSeed >= 0) {
    resolvedSeedNumeric = settingsSeed;
  } else {
    resolvedSeedNumeric = Math.floor(Math.random() * 2147483647);
    seedWasRandom = true;
  }
  const seedPayload: number | string = resolvedSeedNumeric === 0 ? '0' : resolvedSeedNumeric;

  // Guidance resolution (explicit wins over implicit floors 12 for anatomy / 15 for close-up).
  const guidanceToken = validInt(takeToken('guidancescale', (v) => validInt(v, 1, 30) !== null), 1, 30);
  const inputGuidance = validInt(input.guidanceScale, 1, 30);
  const settingsGuidance = validInt(settings.render.guidanceScale, 1, 30);
  const hasExplicitGuidance = inputGuidance !== null || settingsGuidance !== null || guidanceToken !== null;
  let guidanceScale = inputGuidance ?? settingsGuidance ?? guidanceToken ?? 7;

  // Compose base prompt before pose/anatomy/closeup clauses.
  const beforeAppearance = combinePrompt([
    enhancementText,
    cleanPrefix,
    ...triggerRes.prepend,
    triggerCaption,
    moodClause,
    ...triggerRes.append,
    char.imagePromptGuidance,
  ]);
  const baseWithTail = appearanceAffixes
    ? `${combinePrompt([beforeAppearance, cleanSuffix])}\n\n${appearanceAffixes}`
    : combinePrompt([beforeAppearance, cleanSuffix]);

  // Pose reference clause (skipped on extreme close-ups, matching index.html line 11275).
  const poseRefText = (input.poseRefText ?? settings.defaultPoseRefText ?? '').trim();
  const poseRefEnabled = settings.policy.poseReference && !closeUpActive && Boolean(poseRefText);
  const poseRefClause = poseRefEnabled ? `, pose reference - match this pose exactly: ${poseRefText}` : '';

  // Hand-fix ladder wording (SPEC.md lines 30-38).
  const handFixApplied = Boolean(input.handFixWording ?? settings.policy.handFixWording);

  // Anatomy guard affix (opt-in in WaifApp snapshot).
  const anatomyGuardApplied = Boolean(input.anatomyGuard ?? settings.policy.anatomyGuard);
  const anatomyAffix = anatomyGuardApplied
    ? closeUpActive
      ? snapshot.anatomyGuardAffixCloseup
      : snapshot.anatomyGuardAffix
    : '';
  if (anatomyGuardApplied && !hasExplicitGuidance && !closeUpActive) {
    guidanceScale = Math.max(guidanceScale, 12);
  }

  let workingPrompt = baseWithTail;
  let wasMiddleTrimmed = false;

  // Reserve room for poseRef + handFix + anatomyGuard so middle-trim preserves tail!
  const trailingAddons = [
    poseRefClause,
    handFixApplied ? `, ${snapshot.handFixPositive}` : '',
    anatomyAffix ? `, ${anatomyAffix}` : '',
  ]
    .filter(Boolean)
    .join('');

  if (workingPrompt.length + trailingAddons.length > maxChars) {
    const budget = Math.max(300, maxChars - trailingAddons.length);
    workingPrompt = fitMiddle(workingPrompt, budget);
    wasMiddleTrimmed = true;
    warnings.push(`Prompt shortened to ${maxChars} characters (middle trimmed; head and locked tail kept).`);
  }
  workingPrompt = `${workingPrompt}${trailingAddons}`.slice(0, maxChars);

  // Close-up framing rules (exact port of index.html lines 11335-11352).
  if (closeUpActive) {
    const cuHairClause = lowerWaistCloseUp
      ? ', (no hair anywhere in the picture at all, no strands of hair falling into the frame:1.5)'
      : '';
    const cuLead = `(extreme close-up only:1.5), (cropped tight on the described body part filling the whole frame:1.45), (head and face completely out of frame:1.5)${lowerWaistCloseUp ? ', (no hair anywhere in the picture at all:1.5)' : ''}, `;
    const cuSuffix = `, extreme close-up focused entirely on the described body part, cropped tight so that body part dominates the frame in sharp focus${cuHairClause}, no face visible anywhere, not a portrait`;
    const candidate = `${cuLead}${workingPrompt}${cuSuffix}`;
    if (candidate.length > maxChars) {
      workingPrompt = fitMiddle(candidate, maxChars);
      wasMiddleTrimmed = true;
    } else {
      workingPrompt = candidate;
    }
    if (!hasExplicitGuidance) {
      guidanceScale = Math.max(guidanceScale, 15);
    }
  }

  // Negative prompt preserved (though flagged in warnings that FLUX backend ignores it).
  const negativeParts = [
    settings.sendNegativePrompt ? sufNegUsed : '',
    settings.sendNegativePrompt
      ? tokens.filter((t) => t.key === 'negativeprompt').map((t) => t.value).join(', ')
      : '',
    settings.sendNegativePrompt && handFixApplied ? snapshot.handFixNegative : '',
  ];
  const negativePrompt = combinePrompt(negativeParts, true);
  if (negativePrompt) {
    warnings.push(
      'Negative prompt preserved for compatibility, though PRESETS.md verified the current Perchance FLUX backend ignores negativePrompt.',
    );
  }

  const removeBgToken = takeToken('removebackground', (v) => /^(true|false)$/i.test(v));
  const removeBackground =
    input.removeBackground ??
    (removeBgToken !== undefined ? removeBgToken.toLowerCase() === 'true' : settings.render.removeBackground);

  const upscale: 1 | 2 = (input.upscale ?? settings.render.upscale) === 2 ? 2 : 1;
  const [w, h] = resolution.split('x').map(Number) as [number, number];

  const options: AssembledPromptResult['options'] = {
    prompt: workingPrompt,
    negativePrompt,
    seed: seedPayload,
    guidanceScale,
    resolution,
    removeBackground,
    ...settings.customPluginOptions,
  };

  for (const [tokKey, optKey] of [
    ['savetitle', 'saveTitle'],
    ['savedescription', 'saveDescription'],
    ['width', 'width'],
    ['height', 'height'],
    ['style', 'style'],
  ] as const) {
    const val = takeToken(tokKey);
    if (val !== undefined) options[optKey] = val;
  }

  return {
    requestedPrompt: input.prompt,
    options,
    resolvedSeedNumeric,
    seedWasRandom,
    orientation,
    nativeSize: [w, h],
    outputSize: [w * upscale, h * upscale],
    upscale,
    enhancement: enhancementId,
    enhancementText,
    resolvedStyleId,
    resolvedStyleSource,
    prefixUsed: cleanPrefix,
    suffixUsed: cleanSuffix,
    triggersMatched: triggerRes.matched,
    moodClause,
    appearanceAffixes,
    poseRefClause,
    closeUpActive,
    lowerWaistCloseUp,
    anatomyGuardApplied,
    handFixApplied,
    dollModerationApplied,
    tokens,
    warnings,
    charCount: workingPrompt.length,
    wasMiddleTrimmed,
  };
}

/** Exports current settings as a WaifApp-compatible perchance-chat-image-config v2 JSON template. */
export function exportWaifappTemplateV2(settings: BridgeSettings) {
  return {
    format: 'perchance-chat-image-config',
    version: 2,
    settings: {
      render: {
        orientation: settings.render.orientation,
        enhancement: settings.render.enhancement,
        upscale: settings.render.upscale,
        removeBackground: settings.render.removeBackground,
        guidanceScale: settings.render.guidanceScale,
      },
      chat: {
        imageSeed: settings.imageSeed,
        imageStyleId: settings.character.imageStyleId || null,
        visualContextEnabled: true,
        __autoImageEnabled: false,
        __autoImageWho: { main: true, user: false, narrator: false, others: false },
        imageLock: null,
      },
      policy: {
        excludeUser: false,
        excludedCharacterIds: [],
        composition: settings.policy.composition,
        povCharacterId: null,
        povPronouns: '',
        povShowBody: settings.policy.povShowBody,
        povKeepNude: settings.policy.povKeepNude,
        soloImages: false,
        hideNameInImages: settings.policy.hideNameInImages,
        baseAppearanceLock: settings.policy.baseAppearanceLock,
        baseAppearanceCloseUp: settings.policy.baseAppearanceCloseUp,
        anatomyGuard: settings.policy.anatomyGuard,
        anatomyRetry: false,
        poseReference: settings.policy.poseReference,
        moodInImages: settings.policy.moodInImages,
        outfitLock: true,
        gradualUndress: true,
        characterLocks: null,
        characterBaseLooks: null,
        characterLookSets: null,
        characterActiveLook: null,
        characterLookEnabled: null,
      },
      characters: [
        {
          id: 0,
          role: 'main',
          prompt: {
            imagePromptPrefix: settings.character.imagePromptPrefix || null,
            imagePromptSuffix: settings.character.imagePromptSuffix || null,
            imagePromptSufNeg: settings.character.imagePromptSufNeg || null,
            imagePromptTriggers: settings.character.imagePromptTriggers || null,
            imagePromptGuidance: settings.character.imagePromptGuidance || null,
            imagePromptOptions: settings.character.imagePromptOptions || null,
            imageStyleId: settings.character.imageStyleId || null,
            appearanceNotes: null,
          },
        },
      ],
    },
  };
}

/** Imports a WaifApp perchance-chat-image-config v1/v2 JSON template into BridgeSettings patch. */
export function parseWaifappTemplateV2(raw: unknown): {
  patch: Partial<BridgeSettings>;
  notes: string[];
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Template must be a JSON object.');
  }
  const file = raw as Record<string, unknown>;
  if (file.format !== 'perchance-chat-image-config') {
    throw new Error(`Expected format "perchance-chat-image-config", got ${String(file.format)}.`);
  }
  if (file.version !== 1 && file.version !== 2) {
    throw new Error(`Expected template version 1 or 2, got ${String(file.version)}.`);
  }
  const s = file.settings as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object') {
    throw new Error('Template is missing "settings" object.');
  }

  const notes: string[] = [];
  const patch: Partial<BridgeSettings> = {};

  if (s.render && typeof s.render === 'object') {
    const r = s.render as Record<string, unknown>;
    const orientation =
      r.orientation === 'square'
        ? 'portrait-default'
        : ['auto', 'portrait-default', 'portrait', 'landscape'].includes(String(r.orientation))
          ? (r.orientation as OrientationMode)
          : undefined;
    if (r.orientation === 'square') {
      notes.push('Normalized legacy "square" orientation to "portrait-default" (square sizes forbidden).');
    }
    patch.render = {
      orientation: orientation || 'auto',
      enhancement: (typeof r.enhancement === 'string' ? r.enhancement : 'none') as BridgeSettings['render']['enhancement'],
      upscale: r.upscale === 2 ? 2 : 1,
      removeBackground: typeof r.removeBackground === 'boolean' ? r.removeBackground : false,
      guidanceScale:
        typeof r.guidanceScale === 'number' && Number.isInteger(r.guidanceScale) && r.guidanceScale >= 1 && r.guidanceScale <= 30
          ? r.guidanceScale
          : null,
    };
  }

  if (s.chat && typeof s.chat === 'object') {
    const c = s.chat as Record<string, unknown>;
    const seed = validInt(c.imageSeed, -1, 4294967295);
    if (seed !== null) patch.imageSeed = seed;
    if (typeof c.imageStyleId === 'string') {
      patch.character = {
        ...(patch.character || ({} as BridgeSettings['character'])),
        imageStyleId: c.imageStyleId,
      };
    }
  }

  if (s.policy && typeof s.policy === 'object') {
    const p = s.policy as Record<string, unknown>;
    patch.policy = {
      baseAppearanceLock: Boolean(p.baseAppearanceLock),
      baseAppearanceCloseUp: p.baseAppearanceCloseUp !== false,
      anatomyGuard: Boolean(p.anatomyGuard),
      handFixWording: false,
      dollLookModeration: true,
      poseReference: p.poseReference !== false,
      moodInImages: p.moodInImages !== false,
      hideNameInImages: Boolean(p.hideNameInImages),
      composition: p.composition === 'firstPerson' ? 'firstPerson' : 'standard',
      povShowBody: p.povShowBody !== false,
      povKeepNude: Boolean(p.povKeepNude),
    };
  }

  if (Array.isArray(s.characters)) {
    const main = s.characters.find(
      (c) => c && typeof c === 'object' && (c as Record<string, unknown>).role === 'main',
    ) as Record<string, unknown> | undefined;
    const prompt = main?.prompt as Record<string, unknown> | undefined;
    if (prompt && typeof prompt === 'object') {
      patch.character = {
        name: 'character',
        imagePromptPrefix: typeof prompt.imagePromptPrefix === 'string' ? prompt.imagePromptPrefix : '',
        imagePromptSuffix: typeof prompt.imagePromptSuffix === 'string' ? prompt.imagePromptSuffix : '',
        imagePromptSufNeg: typeof prompt.imagePromptSufNeg === 'string' ? prompt.imagePromptSufNeg : '',
        imagePromptTriggers: typeof prompt.imagePromptTriggers === 'string' ? prompt.imagePromptTriggers : '',
        imagePromptGuidance: typeof prompt.imagePromptGuidance === 'string' ? prompt.imagePromptGuidance : '',
        imagePromptOptions: typeof prompt.imagePromptOptions === 'string' ? prompt.imagePromptOptions : '',
        imageStyleId: typeof prompt.imageStyleId === 'string' ? prompt.imageStyleId : patch.character?.imageStyleId || '',
        baseAppearance: '',
        activeOutfit: '',
        appearanceNotes: '',
      };
      notes.push('Imported main character prompt keys (appearance/looks intentionally excluded per WaifApp v2 spec).');
    }
  }

  return { patch, notes };
}
