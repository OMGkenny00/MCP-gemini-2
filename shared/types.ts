export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export type JobSource = 'mcp' | 'console';

export type OrientationMode = 'auto' | 'portrait-default' | 'portrait' | 'landscape';

export type EnhancementId =
  | 'none'
  | 'hdr'
  | 'soft'
  | 'sharp'
  | 'bokeh'
  | 'glow'
  | 'contrast'
  | 'vibrant'
  | 'grain'
  | 'detailed';

export type NativeResolution = '512x768' | '768x512';

export type ExecutionMode = 'worker_relay' | 'plugin_call' | 'dom_fallback';

export type SeedPolicy = 'fixed_chat' | 'random' | 'explicit';

export interface LegacyStyleDef {
  id: string;
  prefix: string;
  suffix: string;
  negative: string;
}

export interface PicModeDef {
  id: string;
  label: string;
  icon: string;
  style: string;
  writing: string;
}

export interface ImageStyleDef {
  id: string;
  label: string;
  group: string;
  start: string;
  end: string;
}

export interface EnhancementDef {
  id: EnhancementId;
  label: string;
  promptText: string;
}

export interface PoseRegistryEntry {
  id: string;
  family: string;
  mechanic: string;
  dress: string;
  framing: string;
  status: string;
  seed?: number;
  notes?: string;
}

export interface SnapshotManifest {
  snapshotRoot: string;
  foundBackupIndex: boolean;
  foundMainPjs: boolean;
  foundImageConfig: boolean;
  foundImageStyles: boolean;
  foundPoseRegistry: boolean;
  foundBodyProfiles: boolean;
  detectedGeneratorUrl: string;
  legacyStyleCount: number;
  picModeCount: number;
  imageStyleCount: number;
  enhancementCount: number;
  poseCount: number;
  legacyPoseCount: number;
  styleRefFolders: string[];
  loadedAt: string;
  backendFacts: {
    backend: string;
    negativePromptsIgnored: boolean;
    squareResolutionsForbidden: boolean;
    supportedResolutions: NativeResolution[];
    maxPromptChars: number;
    truncationMode: 'fitMiddle';
    canonicalTestSeeds: number[];
    seedZeroAsString: boolean;
    defaultGuidanceScale: number;
    anatomyGuardGuidanceFloor: number;
    closeUpGuidanceFloor: number;
  };
}

export interface CharacterPromptConfig {
  name: string;
  /** Accepts @preset id (e.g. "@dollTuned"), composite "@preset, custom words", or raw text. */
  imagePromptPrefix: string;
  imagePromptSuffix: string;
  /** Preserved for snapshot compatibility (ignored by FLUX backend unless backend changes). */
  imagePromptSufNeg: string;
  /** Line-delimited keyword:text or /regex/flags:text trigger lines (@prepend supported). */
  imagePromptTriggers: string;
  imagePromptGuidance: string;
  imagePromptOptions: string;
  /** Optional explicit IMAGE_STYLES id (wins over legacy @preset expansion, matching WaifApp). */
  imageStyleId: string;
  /** Base physical identity text (outfit stripped when baseAppearanceLock enabled). */
  baseAppearance: string;
  /** Active outfit text carried by outfit lock when enabled. */
  activeOutfit: string;
  appearanceNotes: string;
}

export interface PolicySettings {
  baseAppearanceLock: boolean;
  baseAppearanceCloseUp: boolean;
  /** Opt-in in WaifApp snapshot (default false). Adds positive anatomy coherence wording. */
  anatomyGuard: boolean;
  /** Opt-in hand-fix retry ladder wording from src/pose-library/SPEC.md. */
  handFixWording: boolean;
  /** Applies dollModerateLookText() for @doll/@dollTuned/@casualPhoto2026 family. */
  dollLookModeration: boolean;
  poseReference: boolean;
  moodInImages: boolean;
  hideNameInImages: boolean;
  composition: 'standard' | 'firstPerson';
  povShowBody: boolean;
  povKeepNude: boolean;
}

export interface RenderSettings {
  orientation: OrientationMode;
  enhancement: EnhancementId;
  /** 1 = native 512x768/768x512; 2 = canvas 2x resize post-render. */
  upscale: 1 | 2;
  removeBackground: boolean;
  /** Null = follow prompt tokens / default 7 (with anatomy/closeup implicit floors). */
  guidanceScale: number | null;
}

export interface BrowserSelectorsConfig {
  generatorIframe: string;
  pluginIframe: string;
  promptInput: string;
  negativePromptInput: string;
  seedInput: string;
  guidanceInput: string;
  shapeSelect: string;
  generateButton: string;
  imageOutput: string;
  errorOutput: string;
}

export interface BridgeSettings {
  profileName: string;
  perchanceUrl: string;
  executionMode: ExecutionMode;
  /** Default fixed seed for chat/session continuity (-1 = random until pinned). */
  imageSeed: number;
  seedPolicy: SeedPolicy;
  /** Pin the first generated seed as the default session seed (matches WaifApp waChatStartSeed). */
  pinFirstSeed: boolean;
  /** Exact WaifApp default character style ("@dollTuned" in snapshot). */
  defaultLegacyStyleId: string;
  /** Preserve negative prompt field even though FLUX ignores it (configurable if backend changes). */
  sendNegativePrompt: boolean;
  /** Strict WaifApp 4,000-char prompt budget with fitMiddle() preserving locked tail. */
  maxPromptChars: number;
  render: RenderSettings;
  policy: PolicySettings;
  character: CharacterPromptConfig;
  retries: number;
  retryBackoffMs: number;
  requestTimeoutMs: number;
  navigationTimeoutMs: number;
  /** Custom pose reference text (used when poseReference=true and not close-up). */
  defaultPoseRefText: string;
  /** Optional mood label + intensity (1..5) matching WA_MOOD_WEIGHTS. */
  defaultMoodLabel: string;
  defaultMoodIntensity: number;
  /** Configurable selectors/overrides if live Perchance layout drifts from snapshot. */
  selectors: BrowserSelectorsConfig;
  /** Extra configurable parameters merged into plugin options. */
  customPluginOptions: Record<string, string | number | boolean>;
  /** Allowlist overrides for legacy @preset prefix/suffix/negative without editing snapshot files. */
  presetOverrides: Record<string, Partial<Pick<LegacyStyleDef, 'prefix' | 'suffix' | 'negative'>>>;
  updatedAt: string;
}

export interface ParsedToken {
  key: string;
  value: string;
  source: string;
}

export interface AssembledPromptResult {
  requestedPrompt: string;
  options: {
    prompt: string;
    negativePrompt: string;
    /** String "0" when seed is 0, matching textToImagePlugin workaround in snapshot. */
    seed: number | string;
    guidanceScale: number;
    resolution: NativeResolution;
    removeBackground: boolean;
    width?: string;
    height?: string;
    style?: string;
    saveTitle?: string;
    saveDescription?: string;
    [key: string]: unknown;
  };
  resolvedSeedNumeric: number;
  seedWasRandom: boolean;
  orientation: 'portrait' | 'landscape';
  nativeSize: [number, number];
  outputSize: [number, number];
  upscale: 1 | 2;
  enhancement: EnhancementId;
  enhancementText: string;
  resolvedStyleId: string | null;
  resolvedStyleSource: 'image_style' | 'legacy_preset' | 'custom' | 'default';
  prefixUsed: string;
  suffixUsed: string;
  triggersMatched: string[];
  moodClause: string;
  appearanceAffixes: string;
  poseRefClause: string;
  closeUpActive: boolean;
  lowerWaistCloseUp: boolean;
  anatomyGuardApplied: boolean;
  handFixApplied: boolean;
  dollModerationApplied: boolean;
  tokens: ParsedToken[];
  warnings: string[];
  charCount: number;
  wasMiddleTrimmed: boolean;
}

export interface VisualCritique {
  /** Strictly authored by external assistant (ChatGPT) or human reviewer — never auto-scored. */
  author: string;
  poseNotes: string;
  anatomyNotes: string;
  perspectiveNotes: string;
  framingNotes: string;
  handFootNotes: string;
  verdict: 'pass' | 'needs_adjustment' | 'fail';
  nextAdjustment: string;
  poisonedWordSuspects: string[];
  updatedAt: string;
}

export interface GenerationJob {
  id: string;
  batchId: string | null;
  status: JobStatus;
  source: JobSource;
  experimentTag: string;
  poseId: string | null;
  requestedPrompt: string;
  constructedPrompt: string;
  negativePrompt: string;
  seed: number;
  seedPayload: number | string;
  seedWasRandom: boolean;
  resolution: NativeResolution;
  nativeSize: [number, number];
  outputSize: [number, number];
  upscale: 1 | 2;
  guidanceScale: number;
  removeBackground: boolean;
  resolvedStyleId: string | null;
  enhancement: EnhancementId;
  handFixWording: boolean;
  anatomyGuard: boolean;
  closeUpActive: boolean;
  variationLabel: string | null;
  warnings: string[];
  assemblyDetails: {
    prefixUsed: string;
    suffixUsed: string;
    triggersMatched: string[];
    moodClause: string;
    poseRefClause: string;
    appearanceAffixes: string;
    charCount: number;
    wasMiddleTrimmed: boolean;
    dollModerationApplied: boolean;
    lowerWaistCloseUp: boolean;
  };
  imageId: string | null;
  imageMimeType: string | null;
  imageSizeBytes: number | null;
  imageWidth: number | null;
  imageHeight: number | null;
  imageUrl: string | null;
  signedImageUrl: string | null;
  error: string | null;
  errorCode: string | null;
  attempts: number;
  maxAttempts: number;
  engineUsed: string;
  durationMs: number | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  critique: VisualCritique | null;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  scope: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface BrowserHealthStatus {
  playwrightPackageAvailable: boolean;
  chromiumAvailable: boolean;
  chromiumExecutablePath: string | null;
  sessionActive: boolean;
  currentPageUrl: string | null;
  pluginDetected: boolean;
  profileDir: string;
  headless: boolean;
  activeJobCount: number;
  queuedJobCount: number;
  lastError: string | null;
  lastCheckedAt: string;
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
  mcpEndpoint: string;
  perchanceUrl: string;
  snapshotLoaded: boolean;
  legacyStyleCount: number;
  poseCount: number;
  browser: BrowserHealthStatus;
  workerRelay?: WorkerRelaySummary;
  storage: {
    dataDir: string;
    totalJobs: number;
    completedJobs: number;
    failedJobs: number;
    cancelledJobs: number;
    totalImages: number;
  };
  auth: {
    envTokenConfigured: boolean;
    adminClaimed: boolean;
    activeApiKeys: number;
    activeWorkerTokens?: number;
  };
}

export interface WorkerThreadSummary {
  id: number | string;
  title: string;
  characterId: number | string | null;
  characterName: string;
}

export interface WorkerCharacterSummary {
  id: number | string;
  name: string;
}

/** online/busy: heard from within 60s. stale: silent for up to 5 minutes. offline: silent for longer. */
export type WorkerConnectionState = 'online' | 'busy' | 'stale' | 'offline';

export interface WorkerDeviceStatus {
  workerId: string;
  deviceLabel: string;
  online: boolean;
  state: WorkerConnectionState;
  bridgeVersion: string | null;
  busy: boolean;
  currentJobId: string | null;
  previewReady: boolean;
  pluginReady: boolean;
  upscaleReady: boolean;
  activeThreadId: number | string | null;
  threads: WorkerThreadSummary[];
  characters: WorkerCharacterSummary[];
  lastHeartbeatAt: string;
  userAgent: string | null;
  lastError: string | null;
  completedCount: number;
  failedCount: number;
}

export interface WorkerRelaySummary {
  onlineWorkerCount: number;
  busyWorkerCount: number;
  queuedJobCount: number;
  activeJobCount: number;
  workers: WorkerDeviceStatus[];
}

export interface WorkerStatusResponse extends WorkerRelaySummary {
  executionMode: BridgeSettings['executionMode'];
  serverStartedAt: string;
  storageTemporary: boolean;
  durableSigningSecret: boolean;
  lastAuthFailure: { code: string; at: string; count: number } | null;
}

export interface WorkerDispatchJob {
  jobId: string;
  idempotencyKey: string | null;
  prompt: string;
  characterId: number | string | null;
  characterName: string | null;
  threadId: number | string | null;
  seed: number | null;
  guidanceScale: number | null;
  resolution: string | null;
  orientation: OrientationMode | null;
  upscale: 1 | 2 | null;
  removeBackground: boolean | null;
  timeoutMs: number;
  createdAt: string;
}

export interface ApiKeySummary {
  id: string;
  label: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface AuthStatusResponse {
  setupRequired: boolean;
  envTokenConfigured: boolean;
  adminClaimed: boolean;
  authenticated: boolean;
  authMethod: 'none' | 'env_token' | 'session' | 'api_key';
}

export interface GenerateRequestInput {
  prompt: string;
  experimentTag?: string;
  poseId?: string;
  style?: string;
  imageStyleId?: string;
  prefix?: string;
  suffix?: string;
  negativePrompt?: string;
  seed?: number;
  guidanceScale?: number;
  orientation?: OrientationMode;
  resolution?: string;
  enhancement?: EnhancementId;
  upscale?: 1 | 2;
  removeBackground?: boolean;
  anatomyGuard?: boolean;
  handFixWording?: boolean;
  poseRefText?: string;
  moodLabel?: string;
  moodIntensity?: number;
  hideNameInImages?: boolean;
  baseAppearance?: string;
  activeOutfit?: string;
  triggers?: string;
  variationLabel?: string;
  batchId?: string;
  source?: JobSource;
  characterId?: number | string;
  characterName?: string;
  threadId?: number | string;
  idempotencyKey?: string;
}

export interface VariationBatchInput {
  prompt: string;
  count: number;
  strategy: 'seed_sweep' | 'guidance_sweep' | 'preset_compare' | 'prompt_variants' | 'resolution_compare';
  seeds?: number[];
  guidanceValues?: number[];
  styles?: string[];
  promptVariants?: string[];
  resolutions?: NativeResolution[];
  experimentTag?: string;
  poseId?: string;
  baseSeed?: number;
  guidanceScale?: number;
  style?: string;
  handFixWording?: boolean;
  anatomyGuard?: boolean;
  upscale?: 1 | 2;
  source?: JobSource;
  characterId?: number | string;
  characterName?: string;
  threadId?: number | string;
}

export interface BridgeState {
  version: number;
  settings: BridgeSettings;
  jobs: GenerationJob[];
  logs: LogEntry[];
}
