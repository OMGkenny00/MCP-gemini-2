import fs from 'node:fs';
import path from 'node:path';
import type {
  EnhancementDef,
  EnhancementId,
  ImageStyleDef,
  LegacyStyleDef,
  PicModeDef,
  PoseRegistryEntry,
  SnapshotManifest,
} from '../shared/types.ts';

export interface LoadedWaifappSnapshot {
  manifest: SnapshotManifest;
  legacyStyles: Record<string, LegacyStyleDef>;
  picModes: PicModeDef[];
  imageStyles: ImageStyleDef[];
  enhancements: Record<EnhancementId, EnhancementDef>;
  anatomyGuardAffix: string;
  anatomyGuardAffixCloseup: string;
  handFixPositive: string;
  handFixNegative: string;
  poseRegistry: PoseRegistryEntry[];
  bodyProfiles: Record<string, unknown>;
}

const DEFAULT_ANATOMY_GUARD_AFFIX =
  'Anatomy guard: anatomically correct, coherent bodies — exactly one head, two arms and two legs per person, each arm and each leg drawn exactly once in a single natural position, attached at the correct shoulder, hip, elbow, knee and wrist joints and bending only in anatomically possible directions, each visible hand with exactly five separate fingers, each visible foot with natural toes, hands and feet in believable contact with the surfaces the pose describes, physically possible pose with coherent weight and balance, separate people never merged, fused or duplicated. Every hand joined to its arm at the wrist and every foot joined to its leg at the ankle; no floating or disconnected hands or feet, no limb ending in a stump, no extra, missing, twisted or morphing body parts.';

const DEFAULT_ANATOMY_GUARD_AFFIX_CLOSEUP =
  'Anatomy guard: every visible body part anatomically correct and coherent — each arm and leg drawn exactly once in a single natural position, attached at the correct shoulder, hip, elbow, knee and wrist joints and bending only in anatomically possible directions, each visible hand with exactly five separate fingers, each visible foot with natural toes, hands and feet in believable contact with the surfaces the pose describes, physically possible pose with coherent weight and balance, separate people never merged, fused or duplicated, parts outside the crop absent and never duplicated inside it. Every visible hand joined to its arm at the wrist and every foot to its leg at the ankle; no floating or disconnected hands or feet, no limb ending in a stump, no extra, missing, twisted or morphing body parts.';

// Verbatim deform-retry ladder wording from src/pose-library/SPEC.md lines 30-38
export const SPEC_HAND_FIX_POSITIVE =
  'anatomically correct hands: exactly five fingers on each hand including a thumb, natural finger lengths and thickness, fingers clearly separated from each other, relaxed natural hand pose, clean correct hand anatomy';

export const SPEC_HAND_FIX_NEGATIVE =
  'deformed hands, bad hand anatomy, fused fingers, merged fingers, extra fingers, missing fingers, too many fingers, too few fingers, long spindly fingers, claw-like fingers, crooked fingers, deformed thumbs, missing thumb, extra thumb, webbed fingers, mitten hands, deformed feet, fused toes, extra toes, missing toes';

const DEFAULT_ENHANCEMENTS: Record<EnhancementId, EnhancementDef> = {
  none: { id: 'none', label: 'None', promptText: '' },
  hdr: { id: 'hdr', label: 'HDR', promptText: 'HDR look, balanced highlights and shadows, vivid tonal range' },
  soft: { id: 'soft', label: 'Soft focus', promptText: 'soft focus, dreamy diffused light' },
  sharp: { id: 'sharp', label: 'Sharp detail', promptText: 'crisp focus, clear fine detail' },
  bokeh: { id: 'bokeh', label: 'Bokeh', promptText: 'shallow depth of field, soft background bokeh' },
  glow: { id: 'glow', label: 'Glow', promptText: 'subtle glow, soft luminous highlights' },
  contrast: { id: 'contrast', label: 'Contrast', promptText: 'high contrast, deep blacks' },
  vibrant: { id: 'vibrant', label: 'Vibrant', promptText: 'vibrant colors, rich saturation' },
  grain: { id: 'grain', label: 'Film grain', promptText: 'subtle film grain, analog texture' },
  detailed: { id: 'detailed', label: 'Intricate detail', promptText: 'intricate detail, finely resolved textures' },
};

function parseJsStringLiteral(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try {
      if (s.startsWith('"')) return JSON.parse(s) as string;
      // Safely convert single-quoted literal without eval.
      const inner = s.slice(1, -1).replace(/\\'/g, "'").replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      return inner;
    } catch {
      return s.slice(1, -1);
    }
  }
  return s;
}

/** Parses `const waLegacyImageStyles = { "@id": ["prefix","suffix","neg"], ... }` safely without eval. */
function parseLegacyImageStyles(html: string): Record<string, LegacyStyleDef> {
  const result: Record<string, LegacyStyleDef> = {};
  const blockMatch = /const waLegacyImageStyles\s*=\s*\{([\s\S]*?)\n  \};/.exec(html);
  if (!blockMatch) return result;
  const body = blockMatch[1];
  const entryRe = /"(@[a-zA-Z0-9_]+)"\s*:\s*\[((?:[^\]\\]|\\.|"[^"\\]*(?:\\.[^"\\]*)*")*)\]/g;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(body)) !== null) {
    const id = m[1];
    const arrStr = `[${m[2]}]`;
    try {
      const tuple = JSON.parse(arrStr) as string[];
      if (Array.isArray(tuple) && tuple.length >= 2) {
        result[id] = {
          id,
          prefix: String(tuple[0] ?? ''),
          suffix: String(tuple[1] ?? ''),
          negative: String(tuple[2] ?? ''),
        };
      }
    } catch {
      // Fallback: match three quoted strings.
      const strMatches = m[2].match(/"(?:\\.|[^"\\])*"/g);
      if (strMatches && strMatches.length >= 2) {
        result[id] = {
          id,
          prefix: parseJsStringLiteral(strMatches[0]),
          suffix: parseJsStringLiteral(strMatches[1]),
          negative: strMatches[2] ? parseJsStringLiteral(strMatches[2]) : '',
        };
      }
    }
  }
  return result;
}

/** Parses `var WA_PICMODES = [ { id: "...", label: "...", icon: "...", style: "...", writing: "..." }, ... ]`. */
function parsePicModes(html: string): PicModeDef[] {
  const out: PicModeDef[] = [];
  const blockMatch = /var WA_PICMODES\s*=\s*\[([\s\S]*?)\n  \];/.exec(html);
  if (!blockMatch) return out;
  const objRe = /\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(blockMatch[1])) !== null) {
    const chunk = m[1];
    const pick = (field: string): string => {
      const fm = new RegExp(`${field}\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`).exec(chunk);
      return fm ? parseJsStringLiteral(fm[1]) : '';
    };
    const id = pick('id');
    const style = pick('style');
    if (id && style) {
      out.push({
        id,
        label: pick('label') || id,
        icon: pick('icon') || 'sparkle',
        style,
        writing: pick('writing'),
      });
    }
  }
  return out;
}

/** Parses `var IMAGE_STYLES = [ { id: "...", label: "...", group: "...", start: "...", end: "..." }, ... ]`. */
function parseImageStyles(source: string): ImageStyleDef[] {
  const out: ImageStyleDef[] = [];
  const blockMatch = /var IMAGE_STYLES\s*=\s*\[([\s\S]*?)\n  \];/.exec(source);
  if (!blockMatch) return out;
  const objRe = /\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = objRe.exec(blockMatch[1])) !== null) {
    const chunk = m[1];
    const pick = (field: string): string => {
      const fm = new RegExp(`${field}\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`).exec(chunk);
      return fm ? parseJsStringLiteral(fm[1]) : '';
    };
    const id = pick('id');
    if (id) {
      out.push({
        id,
        label: pick('label') || id,
        group: pick('group') || '2D',
        start: pick('start'),
        end: pick('end'),
      });
    }
  }
  return out;
}

/** Parses `const enhancements = { none:["None",""], ... }` from src/image-config.js. */
function parseEnhancements(source: string): Record<EnhancementId, EnhancementDef> {
  const out: Record<EnhancementId, EnhancementDef> = { ...DEFAULT_ENHANCEMENTS };
  const blockMatch = /const enhancements\s*=\s*\{([\s\S]*?)\n  \};/.exec(source);
  if (!blockMatch) return out;
  const entryRe = /([a-z]+)\s*:\s*\[("(?:\\.|[^"\\])*")\s*,\s*("(?:\\.|[^"\\])*")\]/g;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(blockMatch[1])) !== null) {
    const id = m[1] as EnhancementId;
    if (id in out) {
      out[id] = {
        id,
        label: parseJsStringLiteral(m[2]),
        promptText: parseJsStringLiteral(m[3]),
      };
    }
  }
  return out;
}

function extractConstString(source: string, name: string, fallback: string): string {
  const m = new RegExp(`var\\s+${name}\\s*=\\s*("(?:\\\\.|[^"\\\\])*")\\s*;`).exec(source);
  if (!m) return fallback;
  return parseJsStringLiteral(m[1]);
}

function parsePoseRegistry(text: string): PoseRegistryEntry[] {
  const entries: PoseRegistryEntry[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^L-\d+\s+/.test(line)) {
      const [left, statusPart = 'REGISTERED-LEGACY'] = line.split('|').map((s) => s.trim());
      const spaceIdx = left.indexOf(' ');
      const id = spaceIdx > 0 ? left.slice(0, spaceIdx) : left;
      const mechanic = spaceIdx > 0 ? left.slice(spaceIdx + 1).trim() : left;
      const seedMatch = /seed\s+(\d+)/i.exec(statusPart);
      entries.push({
        id,
        family: 'LEGACY',
        mechanic,
        dress: 'clothed',
        framing: 'full-body',
        status: statusPart.split(' ')[0] || 'REGISTERED-LEGACY',
        seed: seedMatch ? Number(seedMatch[1]) : undefined,
        notes: statusPart,
      });
      continue;
    }
    if (/^Q\d{3}\s*\|/.test(line)) {
      const parts = line.split('|').map((s) => s.trim());
      if (parts.length >= 6) {
        const dress = parts[3].replace(/^dress=/i, '').trim();
        const seedMatch = /seed\s+(\d+)/i.exec(parts[5]);
        entries.push({
          id: parts[0],
          family: parts[1],
          mechanic: parts[2],
          dress,
          framing: parts[4],
          status: parts[5],
          seed: seedMatch ? Number(seedMatch[1]) : undefined,
        });
      }
    }
  }
  return entries;
}

export function loadWaifappSnapshot(snapshotRootInput?: string): LoadedWaifappSnapshot {
  const snapshotRoot = path.resolve(snapshotRootInput || process.env.SNAPSHOT_ROOT || '.');

  const backupIndexPath = path.join(snapshotRoot, 'src', 'backup', 'index.html');
  const mainPjsPath = path.join(snapshotRoot, 'main.pjs');
  const backupMainPjsPath = path.join(snapshotRoot, 'src', 'backup', 'main.pjs');
  const imageConfigPath = path.join(snapshotRoot, 'src', 'image-config.js');
  const imageStylesPath = path.join(snapshotRoot, 'src', 'imagestyles.js');
  const poseRegistryPath = path.join(snapshotRoot, 'src', 'pose-library', 'POSE-REGISTRY.txt');
  const bodyProfilesPath = path.join(snapshotRoot, 'src', 'refs', 'body', 'profiles.json');
  const styleRefsDir = path.join(snapshotRoot, 'src', 'refs', 'styles');

  const foundBackupIndex = fs.existsSync(backupIndexPath);
  const foundMainPjs = fs.existsSync(mainPjsPath) || fs.existsSync(backupMainPjsPath);
  const foundImageConfig = fs.existsSync(imageConfigPath);
  const foundImageStyles = fs.existsSync(imageStylesPath);
  const foundPoseRegistry = fs.existsSync(poseRegistryPath);
  const foundBodyProfiles = fs.existsSync(bodyProfilesPath);

  const html = foundBackupIndex ? fs.readFileSync(backupIndexPath, 'utf8') : '';
  const mainPjs = fs.existsSync(mainPjsPath)
    ? fs.readFileSync(mainPjsPath, 'utf8')
    : fs.existsSync(backupMainPjsPath)
      ? fs.readFileSync(backupMainPjsPath, 'utf8')
      : '';
  const imageConfigSrc = foundImageConfig ? fs.readFileSync(imageConfigPath, 'utf8') : '';
  const imageStylesSrc = foundImageStyles ? fs.readFileSync(imageStylesPath, 'utf8') : '';
  const poseRegistryText = foundPoseRegistry ? fs.readFileSync(poseRegistryPath, 'utf8') : '';

  const legacyStyles = html ? parseLegacyImageStyles(html) : {};
  const picModes = html ? parsePicModes(html) : [];
  const imageStyles = imageStylesSrc ? parseImageStyles(imageStylesSrc) : [];
  const enhancements = imageConfigSrc ? parseEnhancements(imageConfigSrc) : { ...DEFAULT_ENHANCEMENTS };
  const anatomyGuardAffix = imageStylesSrc
    ? extractConstString(imageStylesSrc, 'ANATOMY_GUARD_AFFIX', DEFAULT_ANATOMY_GUARD_AFFIX)
    : DEFAULT_ANATOMY_GUARD_AFFIX;
  const anatomyGuardAffixCloseup = imageStylesSrc
    ? extractConstString(imageStylesSrc, 'ANATOMY_GUARD_AFFIX_CLOSEUP', DEFAULT_ANATOMY_GUARD_AFFIX_CLOSEUP)
    : DEFAULT_ANATOMY_GUARD_AFFIX_CLOSEUP;
  const poseRegistry = poseRegistryText ? parsePoseRegistry(poseRegistryText) : [];

  let bodyProfiles: Record<string, unknown> = {};
  if (foundBodyProfiles) {
    try {
      bodyProfiles = JSON.parse(fs.readFileSync(bodyProfilesPath, 'utf8')) as Record<string, unknown>;
    } catch {
      bodyProfiles = {};
    }
  }

  let styleRefFolders: string[] = [];
  if (fs.existsSync(styleRefsDir)) {
    try {
      styleRefFolders = fs
        .readdirSync(styleRefsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
    } catch {
      styleRefFolders = [];
    }
  }

  const urlMatch = /https:\/\/perchance\.org\/[a-zA-Z0-9_-]+/.exec(mainPjs);
  const detectedGeneratorUrl = urlMatch?.[0] || 'https://perchance.org/ai-character-chat';

  const legacyPoseCount = poseRegistry.filter((p) => p.family === 'LEGACY').length;

  const manifest: SnapshotManifest = {
    snapshotRoot,
    foundBackupIndex,
    foundMainPjs,
    foundImageConfig,
    foundImageStyles,
    foundPoseRegistry,
    foundBodyProfiles,
    detectedGeneratorUrl,
    legacyStyleCount: Object.keys(legacyStyles).length,
    picModeCount: picModes.length,
    imageStyleCount: imageStyles.length,
    enhancementCount: Object.keys(enhancements).length,
    poseCount: poseRegistry.length - legacyPoseCount,
    legacyPoseCount,
    styleRefFolders,
    loadedAt: new Date().toISOString(),
    backendFacts: {
      backend: 'FLUX (schnell-class) via Perchance text-to-image-plugin',
      negativePromptsIgnored: true,
      squareResolutionsForbidden: true,
      supportedResolutions: ['512x768', '768x512'],
      maxPromptChars: 4000,
      truncationMode: 'fitMiddle',
      canonicalTestSeeds: [295839067, 1234567, 4242424],
      seedZeroAsString: true,
      defaultGuidanceScale: 7,
      anatomyGuardGuidanceFloor: 12,
      closeUpGuidanceFloor: 15,
    },
  };

  return {
    manifest,
    legacyStyles,
    picModes,
    imageStyles,
    enhancements,
    anatomyGuardAffix,
    anatomyGuardAffixCloseup,
    handFixPositive: SPEC_HAND_FIX_POSITIVE,
    handFixNegative: SPEC_HAND_FIX_NEGATIVE,
    poseRegistry,
    bodyProfiles,
  };
}
