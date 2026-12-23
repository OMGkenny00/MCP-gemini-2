import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { BridgeSettings, GenerationJob, OrientationMode, EnhancementId } from '../shared/types.ts';
import type { PerchanceEngine } from './perchanceEngine.ts';
import { isValidSafeFilename, resolveSafeChildPath, validatePerchanceUrl } from './security.ts';
import type { BridgeStore } from './store.ts';
import {
  assembleWaifappRequest,
  exportWaifappTemplateV2,
  parseWaifappTemplateV2,
} from './waifappAssembler.ts';
import type { LoadedWaifappSnapshot } from './waifappLoader.ts';
import type { WorkerRelay } from './workerRelay.ts';

interface McpDeps {
  store: BridgeStore;
  snapshot: LoadedWaifappSnapshot;
  engine: PerchanceEngine;
  workerRelay: WorkerRelay;
  signImageUrl: (imageId: string, baseUrl: string) => string;
  getPublicBaseUrl: () => string;
}

function summarizeJob(job: GenerationJob, deps: McpDeps) {
  const signedImageUrl = job.imageId
    ? deps.signImageUrl(job.imageId, deps.getPublicBaseUrl())
    : job.signedImageUrl;
  return {
    id: job.id,
    batchId: job.batchId,
    status: job.status,
    source: job.source,
    experimentTag: job.experimentTag,
    poseId: job.poseId,
    variationLabel: job.variationLabel,
    requestedPrompt: job.requestedPrompt,
    constructedPrompt: job.constructedPrompt,
    negativePrompt: job.negativePrompt,
    seed: job.seed,
    seedPayload: job.seedPayload,
    seedWasRandom: job.seedWasRandom,
    resolution: job.resolution,
    nativeSize: job.nativeSize,
    outputSize: job.outputSize,
    upscale: job.upscale,
    guidanceScale: job.guidanceScale,
    removeBackground: job.removeBackground,
    resolvedStyleId: job.resolvedStyleId,
    enhancement: job.enhancement,
    handFixWording: job.handFixWording,
    anatomyGuard: job.anatomyGuard,
    closeUpActive: job.closeUpActive,
    warnings: job.warnings,
    assemblyDetails: job.assemblyDetails,
    imageId: job.imageId,
    imageMimeType: job.imageMimeType,
    imageSizeBytes: job.imageSizeBytes,
    imageWidth: job.imageWidth,
    imageHeight: job.imageHeight,
    signedImageUrl,
    error: job.error,
    errorCode: job.errorCode,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    engineUsed: job.engineUsed,
    durationMs: job.durationMs,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
    critique: job.critique,
  };
}

function jobToContentBlocks(job: GenerationJob, deps: McpDeps, includeBase64 = true) {
  const content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  > = [];

  if (includeBase64 && job.imageId) {
    const img = deps.store.readImage(job.imageId);
    if (img) {
      content.push({
        type: 'image',
        data: img.buffer.toString('base64'),
        mimeType: img.mimeType,
      });
    }
  }

  content.push({
    type: 'text',
    text: JSON.stringify(summarizeJob(job, deps), null, 2),
  });
  return content;
}

export function createBridgeMcpServer(deps: McpDeps): McpServer {
  const server = new McpServer({
    name: 'perchance-waifapp-mcp-bridge',
    version: '1.0.0',
  });

  // 1. generate_image
  server.tool(
    'generate_image',
    'Generate a single image through the actual Perchance WaifApp generator. Returns the actual base64 image content block (for direct visual inspection by the assistant), a signed HTTPS URL, and the exact assembled prompt, seed, resolution, guidanceScale, and warnings. In worker_relay mode, seed, guidance_scale, resolution, and remove_background tokens are advisory where the chat settings in the open WaifApp tab take precedence; warnings and actual applied values are returned. Never invents quality scores.',
    {
      prompt: z.string().min(1).max(6000).describe('Desired scene/pose prompt (may include WaifApp inline tokens like (seed:::12345) or (guidanceScale:::12)).'),
      experiment_tag: z.string().max(100).optional(),
      pose_id: z.string().max(32).optional().describe('Optional pose ID from POSE-REGISTRY.txt (e.g. Q001, L-03).'),
      style: z.string().max(500).optional().describe('Legacy @preset ID (e.g. @dollTuned, @doll, @casualPhoto2026) or composite "@preset, custom words".'),
      image_style_id: z.string().max(64).optional().describe('Explicit IMAGE_STYLES id (wins over legacy @preset expansion).'),
      prefix: z.string().max(1500).optional(),
      suffix: z.string().max(1500).optional(),
      negative_prompt: z.string().max(2000).optional().describe('Preserved for snapshot compatibility (note: current FLUX backend ignores negativePrompt).'),
      seed: z.number().int().min(-1).max(4294967295).optional().describe('Use -1 for random, 0 (sent as string "0"), or 1..4294967295. In worker_relay mode this is advisory where chat settings take precedence; warnings and actual seed are returned.'),
      guidance_scale: z.number().int().min(1).max(30).optional().describe('Explicit guidance overrides implicit floors (default 7, anatomyGuard floor 12, close-up floor 15). In worker_relay mode this is advisory where chat settings take precedence; warnings and actual guidanceScale are returned.'),
      orientation: z.enum(['auto', 'portrait-default', 'portrait', 'landscape']).optional(),
      resolution: z.string().max(32).optional().describe('WaifApp supports 512x768 or 768x512 only. Square resolutions normalize to 512x768 with warning. In worker_relay mode this is advisory where chat settings take precedence.'),
      enhancement: z.enum(['none', 'hdr', 'soft', 'sharp', 'bokeh', 'glow', 'contrast', 'vibrant', 'grain', 'detailed']).optional(),
      upscale: z.union([z.literal(1), z.literal(2)]).optional().describe('Explicit 1 or 2 overrides chat upscale; omit to fall back to the chat configured upscale.'),
      remove_background: z.boolean().optional().describe('In worker_relay mode this token is advisory where chat settings take precedence; warnings and actual setting are returned.'),
      anatomy_guard: z.boolean().optional(),
      hand_fix_wording: z.boolean().optional().describe('Adds the deform-retry ladder hand-fix wording from src/pose-library/SPEC.md.'),
      pose_ref_text: z.string().max(1000).optional(),
      mood_label: z.string().max(64).optional(),
      mood_intensity: z.number().int().min(1).max(5).optional(),
      base_appearance: z.string().max(2000).optional(),
      active_outfit: z.string().max(1000).optional(),
      character_id: z.union([z.number().int(), z.string().max(64)]).optional().describe('Optional WaifApp character ID for worker_relay mode.'),
      character_name: z.string().max(80).optional().describe('Optional WaifApp character name resolved from browser IndexedDB in worker_relay mode.'),
      thread_id: z.union([z.number().int(), z.string().max(64)]).optional().describe('Optional WaifApp thread ID for worker_relay mode.'),
      idempotency_key: z.string().max(100).optional().describe('Optional key to deduplicate repeat requests and prevent double-spending Perchance quota.'),
      wait_for_result: z.boolean().optional().describe('Defaults to true. Set false to enqueue and poll via check_generation_status.'),
      include_base64: z.boolean().optional().describe('Defaults to true so ChatGPT can inspect the actual image directly.'),
    },
    async (args) => {
      const input = {
        prompt: args.prompt,
        experimentTag: args.experiment_tag,
        poseId: args.pose_id,
        style: args.style,
        imageStyleId: args.image_style_id,
        prefix: args.prefix,
        suffix: args.suffix,
        negativePrompt: args.negative_prompt,
        seed: args.seed,
        guidanceScale: args.guidance_scale,
        orientation: args.orientation as OrientationMode | undefined,
        resolution: args.resolution,
        enhancement: args.enhancement as EnhancementId | undefined,
        upscale: args.upscale,
        removeBackground: args.remove_background,
        anatomyGuard: args.anatomy_guard,
        handFixWording: args.hand_fix_wording,
        poseRefText: args.pose_ref_text,
        moodLabel: args.mood_label,
        moodIntensity: args.mood_intensity,
        baseAppearance: args.base_appearance,
        activeOutfit: args.active_outfit,
        characterId: args.character_id,
        characterName: args.character_name,
        threadId: args.thread_id,
        idempotencyKey: args.idempotency_key,
      };

      const wait = args.wait_for_result !== false;
      const includeBase64 = args.include_base64 !== false;
      const useWorkerRelay = deps.store.getSettings().executionMode === 'worker_relay';
      const job = useWorkerRelay
        ? wait
          ? await deps.workerRelay.generateSingleAndWait(input, 'mcp')
          : deps.workerRelay.enqueueSingle(input, 'mcp')
        : wait
          ? await deps.engine.generateSingleAndWait(input, 'mcp')
          : deps.engine.enqueueSingle(input, 'mcp');

      return {
        isError: job.status === 'failed',
        content: jobToContentBlocks(job, deps, includeBase64 && wait),
      };
    },
  );

  // 2. generate_variations
  server.tool(
    'generate_variations',
    'Generate multiple variations (1-8) through Perchance to compare seeds, guidance scales, presets, prompt rewrites, or portrait vs landscape framing. In worker_relay mode, seed, guidance, resolution, and removeBackground tokens are advisory where chat settings take precedence; warnings and actual applied values are returned.',
    {
      prompt: z.string().min(1).max(6000),
      count: z.number().int().min(1).max(8).default(3),
      strategy: z.enum(['seed_sweep', 'guidance_sweep', 'preset_compare', 'prompt_variants', 'resolution_compare']).default('seed_sweep'),
      seeds: z.array(z.number().int().min(0).max(4294967295)).max(8).optional(),
      guidance_values: z.array(z.number().int().min(1).max(30)).max(8).optional(),
      styles: z.array(z.string().max(200)).max(8).optional(),
      prompt_variants: z.array(z.string().max(6000)).max(8).optional(),
      resolutions: z.array(z.enum(['512x768', '768x512'])).max(8).optional(),
      experiment_tag: z.string().max(100).optional(),
      pose_id: z.string().max(32).optional(),
      base_seed: z.number().int().min(0).max(4294967295).optional(),
      guidance_scale: z.number().int().min(1).max(30).optional(),
      style: z.string().max(500).optional(),
      hand_fix_wording: z.boolean().optional(),
      anatomy_guard: z.boolean().optional(),
      upscale: z.union([z.literal(1), z.literal(2)]).optional(),
      character_id: z.union([z.number().int(), z.string().max(64)]).optional(),
      character_name: z.string().max(80).optional(),
      thread_id: z.union([z.number().int(), z.string().max(64)]).optional(),
      wait_for_result: z.boolean().optional(),
      include_base64: z.boolean().optional(),
    },
    async (args) => {
      const wait = args.wait_for_result !== false;
      const includeBase64 = args.include_base64 !== false;
      const input = {
        prompt: args.prompt,
        count: args.count,
        strategy: args.strategy,
        seeds: args.seeds,
        guidanceValues: args.guidance_values,
        styles: args.styles,
        promptVariants: args.prompt_variants,
        resolutions: args.resolutions,
        experimentTag: args.experiment_tag,
        poseId: args.pose_id,
        baseSeed: args.base_seed,
        guidanceScale: args.guidance_scale,
        style: args.style,
        handFixWording: args.hand_fix_wording,
        anatomyGuard: args.anatomy_guard,
        upscale: args.upscale,
        characterId: args.character_id,
        characterName: args.character_name,
        threadId: args.thread_id,
      };
      const useWorkerRelay = deps.store.getSettings().executionMode === 'worker_relay';
      const result = useWorkerRelay
        ? wait
          ? await deps.workerRelay.generateBatchAndWait(input, 'mcp')
          : deps.workerRelay.enqueueBatch(input, 'mcp')
        : wait
          ? await deps.engine.generateBatchAndWait(input, 'mcp')
          : deps.engine.enqueueBatch(input, 'mcp');

      const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [];
      for (const job of result.jobs) {
        if (includeBase64 && wait && job.imageId) {
          const img = deps.store.readImage(job.imageId);
          if (img) {
            content.push({ type: 'image', data: img.buffer.toString('base64'), mimeType: img.mimeType });
          }
        }
      }
      content.push({
        type: 'text',
        text: JSON.stringify(
          {
            batchId: result.batchId,
            count: result.jobs.length,
            completed: result.jobs.filter((j) => j.status === 'completed').length,
            failed: result.jobs.filter((j) => j.status === 'failed').length,
            jobs: result.jobs.map((j) => summarizeJob(j, deps)),
          },
          null,
          2,
        ),
      });
      return { content };
    },
  );

  // 3. get_generated_image
  server.tool(
    'get_generated_image',
    'Retrieve a previously generated image by job_id or image_id as a base64 MCP image block for visual inspection, plus its signed URL, exact prompt, seed, settings, and any recorded critique.',
    {
      job_id: z.string().max(64).optional(),
      image_id: z.string().max(64).optional(),
      include_base64: z.boolean().optional().default(true),
    },
    async (args) => {
      const job = args.job_id
        ? deps.store.getJob(args.job_id)
        : args.image_id
          ? deps.store.getJobByImageId(args.image_id)
          : null;
      if (!job) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Provide a valid job_id or image_id matching an existing generation.' }],
        };
      }
      return { content: jobToContentBlocks(job, deps, args.include_base64 !== false) };
    },
  );

  // 4. get_generation_history
  server.tool(
    'get_generation_history',
    'Search and retrieve persistent experiment generation history across sessions.',
    {
      status: z.enum(['all', 'queued', 'running', 'completed', 'failed', 'cancelled']).optional(),
      experiment_tag: z.string().max(100).optional(),
      batch_id: z.string().max(64).optional(),
      pose_id: z.string().max(32).optional(),
      query: z.string().max(200).optional(),
      limit: z.number().int().min(1).max(100).optional().default(20),
      offset: z.number().int().min(0).optional().default(0),
    },
    async (args) => {
      const res = deps.store.listJobs({
        status: args.status,
        experimentTag: args.experiment_tag,
        batchId: args.batch_id,
        poseId: args.pose_id,
        query: args.query,
        limit: args.limit,
        offset: args.offset,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                total: res.total,
                count: res.jobs.length,
                jobs: res.jobs.map((j) => summarizeJob(j, deps)),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 5. get_generation_settings
  server.tool(
    'get_generation_settings',
    'Read active Perchance WaifApp bridge settings, snapshot manifest, backend constraints, and available @presets, PICMODES, IMAGE_STYLES, and enhancements.',
    {},
    async () => {
      const settings = deps.store.getSettings();
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                settings,
                snapshot: deps.snapshot.manifest,
                legacyStyleIds: Object.keys(deps.snapshot.legacyStyles).sort(),
                picModes: deps.snapshot.picModes.map((m) => ({ id: m.id, label: m.label, style: m.style })),
                imageStyles: deps.snapshot.imageStyles.map((s) => ({ id: s.id, label: s.label, group: s.group })),
                enhancements: Object.values(deps.snapshot.enhancements),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 6. update_generation_settings
  server.tool(
    'update_generation_settings',
    'Update persistent bridge generation settings (render, policy, character prompts, seed policy, Perchance URL, executionMode, DOM selectors, or presetOverrides). URLs are strictly allowlisted to perchance.org.',
    {
      perchance_url: z.string().url().optional(),
      execution_mode: z.enum(['worker_relay', 'plugin_call', 'dom_fallback']).optional(),
      image_seed: z.number().int().min(-1).max(4294967295).optional(),
      seed_policy: z.enum(['fixed_chat', 'random', 'explicit']).optional(),
      pin_first_seed: z.boolean().optional(),
      default_legacy_style_id: z.string().max(64).optional(),
      send_negative_prompt: z.boolean().optional(),
      max_prompt_chars: z.number().int().min(500).max(8000).optional(),
      default_pose_ref_text: z.string().max(1000).optional(),
      default_mood_label: z.string().max(64).optional(),
      default_mood_intensity: z.number().int().min(1).max(5).optional(),
      retries: z.number().int().min(0).max(4).optional(),
      request_timeout_ms: z.number().int().min(10000).max(300000).optional(),
      render: z
        .object({
          orientation: z.enum(['auto', 'portrait-default', 'portrait', 'landscape']).optional(),
          enhancement: z.enum(['none', 'hdr', 'soft', 'sharp', 'bokeh', 'glow', 'contrast', 'vibrant', 'grain', 'detailed']).optional(),
          upscale: z.union([z.literal(1), z.literal(2)]).optional(),
          removeBackground: z.boolean().optional(),
          guidanceScale: z.number().int().min(1).max(30).nullable().optional(),
        })
        .optional(),
      policy: z
        .object({
          baseAppearanceLock: z.boolean().optional(),
          baseAppearanceCloseUp: z.boolean().optional(),
          anatomyGuard: z.boolean().optional(),
          handFixWording: z.boolean().optional(),
          dollLookModeration: z.boolean().optional(),
          poseReference: z.boolean().optional(),
          moodInImages: z.boolean().optional(),
          hideNameInImages: z.boolean().optional(),
          composition: z.enum(['standard', 'firstPerson']).optional(),
          povShowBody: z.boolean().optional(),
          povKeepNude: z.boolean().optional(),
        })
        .optional(),
      character: z
        .object({
          name: z.string().max(100).optional(),
          imagePromptPrefix: z.string().max(2000).optional(),
          imagePromptSuffix: z.string().max(2000).optional(),
          imagePromptSufNeg: z.string().max(2000).optional(),
          imagePromptTriggers: z.string().max(4000).optional(),
          imagePromptGuidance: z.string().max(1000).optional(),
          imagePromptOptions: z.string().max(1000).optional(),
          imageStyleId: z.string().max(64).optional(),
          baseAppearance: z.string().max(3000).optional(),
          activeOutfit: z.string().max(1500).optional(),
          appearanceNotes: z.string().max(1500).optional(),
        })
        .optional(),
      selectors: z.record(z.string(), z.string().max(500)).optional(),
      preset_overrides: z
        .record(
          z.string(),
          z.object({
            prefix: z.string().max(2000).optional(),
            suffix: z.string().max(2000).optional(),
            negative: z.string().max(2000).optional(),
          }),
        )
        .optional(),
    },
    async (args) => {
      const current = deps.store.getSettings();
      const patch: Partial<BridgeSettings> = {};
      if (args.perchance_url !== undefined) {
        patch.perchanceUrl = validatePerchanceUrl(args.perchance_url).toString();
      }
      if (args.execution_mode !== undefined) patch.executionMode = args.execution_mode;
      if (args.image_seed !== undefined) patch.imageSeed = args.image_seed;
      if (args.seed_policy !== undefined) patch.seedPolicy = args.seed_policy;
      if (args.pin_first_seed !== undefined) patch.pinFirstSeed = args.pin_first_seed;
      if (args.default_legacy_style_id !== undefined) patch.defaultLegacyStyleId = args.default_legacy_style_id;
      if (args.send_negative_prompt !== undefined) patch.sendNegativePrompt = args.send_negative_prompt;
      if (args.max_prompt_chars !== undefined) patch.maxPromptChars = args.max_prompt_chars;
      if (args.default_pose_ref_text !== undefined) patch.defaultPoseRefText = args.default_pose_ref_text;
      if (args.default_mood_label !== undefined) patch.defaultMoodLabel = args.default_mood_label;
      if (args.default_mood_intensity !== undefined) patch.defaultMoodIntensity = args.default_mood_intensity;
      if (args.retries !== undefined) patch.retries = args.retries;
      if (args.request_timeout_ms !== undefined) patch.requestTimeoutMs = args.request_timeout_ms;
      if (args.render) patch.render = { ...current.render, ...args.render };
      if (args.policy) patch.policy = { ...current.policy, ...args.policy };
      if (args.character) patch.character = { ...current.character, ...args.character };
      if (args.selectors) patch.selectors = { ...current.selectors, ...args.selectors };
      if (args.preset_overrides) {
        patch.presetOverrides = { ...current.presetOverrides, ...args.preset_overrides };
      }

      const updated = deps.store.updateSettings(patch);
      deps.store.log('info', 'settings', 'Updated generation settings via MCP.');
      return { content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }] };
    },
  );

  // 7. check_generation_status
  server.tool(
    'check_generation_status',
    'Check status of a single job, a variation batch, or overall queue and Chromium browser health.',
    {
      job_id: z.string().max(64).optional(),
      batch_id: z.string().max(64).optional(),
    },
    async (args) => {
      if (args.job_id) {
        const job = deps.store.getJob(args.job_id);
        if (!job) {
          return { isError: true, content: [{ type: 'text', text: `Job not found: ${args.job_id}` }] };
        }
        return { content: [{ type: 'text', text: JSON.stringify(summarizeJob(job, deps), null, 2) }] };
      }
      if (args.batch_id) {
        const res = deps.store.listJobs({ batchId: args.batch_id, limit: 200 });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  batchId: args.batch_id,
                  total: res.total,
                  completed: res.jobs.filter((j) => j.status === 'completed').length,
                  running: res.jobs.filter((j) => j.status === 'running').length,
                  queued: res.jobs.filter((j) => j.status === 'queued').length,
                  failed: res.jobs.filter((j) => j.status === 'failed').length,
                  cancelled: res.jobs.filter((j) => j.status === 'cancelled').length,
                  jobs: res.jobs.map((j) => summarizeJob(j, deps)),
                },
                null,
                2,
              ),
            },
          ],
        };
      }
      const browser = await deps.engine.checkBrowserHealth();
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                executionMode: deps.store.getSettings().executionMode,
                workerRelay: deps.workerRelay.getSummary(),
                browser,
                storage: deps.store.getStorageStats(),
                recentJobs: deps.store.listJobs({ limit: 5 }).jobs.map((j) => ({
                  id: j.id,
                  status: j.status,
                  experimentTag: j.experimentTag,
                  seed: j.seed,
                  createdAt: j.createdAt,
                })),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // 8. cancel_generation_job
  server.tool(
    'cancel_generation_job',
    'Cancel a queued or running generation job or entire variation batch.',
    {
      job_id: z.string().max(64).optional(),
      batch_id: z.string().max(64).optional(),
    },
    async (args) => {
      if (args.batch_id) {
        const engineRes = deps.engine.cancelBatch(args.batch_id);
        let relayCancelled = 0;
        const batchJobs = deps.store.listJobs({ batchId: args.batch_id, limit: 200 }).jobs;
        for (const bj of batchJobs) {
          if (bj.engineUsed.startsWith('worker_relay') && deps.workerRelay.cancelJob(bj.id).cancelled) {
            relayCancelled++;
          }
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                { batchId: args.batch_id, cancelledCount: engineRes.cancelledCount + relayCancelled },
                null,
                2,
              ),
            },
          ],
        };
      }
      if (args.job_id) {
        const existing = deps.store.getJob(args.job_id);
        const res = existing?.engineUsed.startsWith('worker_relay')
          ? deps.workerRelay.cancelJob(args.job_id)
          : deps.engine.cancelJob(args.job_id);
        return {
          isError: !res.job,
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                { cancelled: res.cancelled, job: res.job ? summarizeJob(res.job, deps) : null },
                null,
                2,
              ),
            },
          ],
        };
      }
      return {
        isError: true,
        content: [{ type: 'text', text: 'Provide job_id or batch_id to cancel.' }],
      };
    },
  );

  // 9. preview_assembled_prompt
  server.tool(
    'preview_assembled_prompt',
    'Run the exact WaifApp prompt assembly pipeline without generating an image, to verify tokens, fitMiddle truncation, close-up/lower-waist rules, doll look moderation, seed "0" string coercion, and guidance floors.',
    {
      prompt: z.string().min(1).max(6000),
      style: z.string().max(500).optional(),
      image_style_id: z.string().max(64).optional(),
      seed: z.number().int().min(-1).max(4294967295).optional(),
      guidance_scale: z.number().int().min(1).max(30).optional(),
      resolution: z.string().max(32).optional(),
      anatomy_guard: z.boolean().optional(),
      hand_fix_wording: z.boolean().optional(),
      mood_label: z.string().max(64).optional(),
      mood_intensity: z.number().int().min(1).max(5).optional(),
    },
    async (args) => {
      const assembled = assembleWaifappRequest(
        {
          prompt: args.prompt,
          style: args.style,
          imageStyleId: args.image_style_id,
          seed: args.seed,
          guidanceScale: args.guidance_scale,
          resolution: args.resolution,
          anatomyGuard: args.anatomy_guard,
          handFixWording: args.hand_fix_wording,
          moodLabel: args.mood_label,
          moodIntensity: args.mood_intensity,
        },
        deps.store.getSettings(),
        deps.snapshot,
      );
      return { content: [{ type: 'text', text: JSON.stringify(assembled, null, 2) }] };
    },
  );

  // 10. record_visual_critique
  server.tool(
    'record_visual_critique',
    'Persist the external assistant visual inspection critique for a generated image (pose, anatomy, perspective, framing, hands/feet, poisoned-word suspects, next adjustment). No hardcoded scores.',
    {
      job_id: z.string().max(64),
      author: z.string().max(64).default('ChatGPT'),
      pose_notes: z.string().max(2000).default(''),
      anatomy_notes: z.string().max(2000).default(''),
      perspective_notes: z.string().max(2000).default(''),
      framing_notes: z.string().max(2000).default(''),
      hand_foot_notes: z.string().max(2000).default(''),
      verdict: z.enum(['pass', 'needs_adjustment', 'fail']),
      next_adjustment: z.string().max(2000).default(''),
      poisoned_word_suspects: z.array(z.string().max(80)).max(20).optional().default([]),
    },
    async (args) => {
      const updated = deps.store.saveCritique(args.job_id, {
        author: args.author,
        poseNotes: args.pose_notes,
        anatomyNotes: args.anatomy_notes,
        perspectiveNotes: args.perspective_notes,
        framingNotes: args.framing_notes,
        handFootNotes: args.hand_foot_notes,
        verdict: args.verdict,
        nextAdjustment: args.next_adjustment,
        poisonedWordSuspects: args.poisoned_word_suspects || [],
        updatedAt: new Date().toISOString(),
      });
      if (!updated) {
        return { isError: true, content: [{ type: 'text', text: `Job not found: ${args.job_id}` }] };
      }
      deps.store.log('info', 'critique', `Recorded ${args.verdict} critique on ${args.job_id}`, {
        author: args.author,
      });
      return { content: [{ type: 'text', text: JSON.stringify(summarizeJob(updated, deps), null, 2) }] };
    },
  );

  // 11. list_pose_registry
  server.tool(
    'list_pose_registry',
    'Browse and filter the 500 queued/registered poses and L-01..L-07 legacy passes from src/pose-library/POSE-REGISTRY.txt.',
    {
      family: z.string().max(40).optional(),
      status: z.string().max(40).optional(),
      query: z.string().max(120).optional(),
      limit: z.number().int().min(1).max(100).optional().default(25),
      offset: z.number().int().min(0).optional().default(0),
    },
    async (args) => {
      let items = deps.snapshot.poseRegistry;
      if (args.family) {
        const f = args.family.toLowerCase();
        items = items.filter((p) => p.family.toLowerCase().includes(f));
      }
      if (args.status) {
        const s = args.status.toLowerCase();
        items = items.filter((p) => p.status.toLowerCase().includes(s));
      }
      if (args.query) {
        const q = args.query.toLowerCase();
        items = items.filter(
          (p) =>
            p.id.toLowerCase().includes(q) ||
            p.mechanic.toLowerCase().includes(q) ||
            p.family.toLowerCase().includes(q) ||
            p.framing.toLowerCase().includes(q),
        );
      }
      const total = items.length;
      const slice = items.slice(args.offset, args.offset + args.limit);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ total, count: slice.length, poses: slice }, null, 2),
          },
        ],
      };
    },
  );

  // 12. get_style_reference_images
  server.tool(
    'get_style_reference_images',
    'Retrieve WaifApp target style reference images from src/refs/styles/<preset>/ (when available) as base64 image blocks so the assistant can compare generated outputs against the target look.',
    {
      preset: z.string().max(64).describe('Folder name inside src/refs/styles/ (e.g. anime, photo, painting).'),
    },
    async (args) => {
      const folderName = args.preset.replace(/^@/, '').trim();
      if (!isValidSafeFilename(folderName)) {
        return { isError: true, content: [{ type: 'text', text: 'Invalid preset folder name.' }] };
      }
      const baseRefsDir = path.join(deps.snapshot.manifest.snapshotRoot, 'src', 'refs', 'styles');
      let targetDir: string;
      try {
        targetDir = resolveSafeChildPath(baseRefsDir, folderName);
      } catch {
        return { isError: true, content: [{ type: 'text', text: 'Preset folder escapes style references directory.' }] };
      }
      if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Style reference folder not found: "${folderName}". Available folders: ${deps.snapshot.manifest.styleRefFolders.join(', ')}`,
            },
          ],
        };
      }
      const files = fs
        .readdirSync(targetDir)
        .filter((f) => /\.(jpe?g|png|webp)$/i.test(f) && isValidSafeFilename(f))
        .sort()
        .slice(0, 4);

      const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [];
      for (const file of files) {
        const filePath = resolveSafeChildPath(targetDir, file);
        const buf = fs.readFileSync(filePath);
        const mimeType = file.toLowerCase().endsWith('.png')
          ? 'image/png'
          : file.toLowerCase().endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg';
        content.push({ type: 'image', data: buf.toString('base64'), mimeType });
      }
      content.push({
        type: 'text',
        text: JSON.stringify({ preset: folderName, files, count: files.length }, null, 2),
      });
      return { content };
    },
  );

  // 13. export_waifapp_template
  server.tool(
    'export_waifapp_template',
    'Export the current bridge configuration as a WaifApp-compatible perchance-chat-image-config v2 JSON template.',
    {},
    async () => {
      return {
        content: [{ type: 'text', text: JSON.stringify(exportWaifappTemplateV2(deps.store.getSettings()), null, 2) }],
      };
    },
  );

  // 14. import_waifapp_template
  server.tool(
    'import_waifapp_template',
    'Import a WaifApp perchance-chat-image-config v1/v2 JSON template into active bridge settings.',
    {
      template_json: z.record(z.string(), z.unknown()),
    },
    async (args) => {
      const { patch, notes } = parseWaifappTemplateV2(args.template_json);
      const current = deps.store.getSettings();
      if (patch.character) {
        patch.character = {
          ...current.character,
          ...patch.character,
          // Preserve existing appearance/look text since WaifApp v2 excludes it intentionally.
          baseAppearance: current.character.baseAppearance,
          activeOutfit: current.character.activeOutfit,
          appearanceNotes: current.character.appearanceNotes,
        };
      }
      const updated = deps.store.updateSettings(patch);
      deps.store.log('info', 'settings', 'Imported WaifApp template via MCP.', { notes });
      return { content: [{ type: 'text', text: JSON.stringify({ notes, settings: updated }, null, 2) }] };
    },
  );

  // 15. list_connected_workers
  server.tool(
    'list_connected_workers',
    'List connected Android/browser Perchance worker tabs, their readiness (waPreviewImageRequest, textToImagePlugin, upscale), active thread ID, and synced IndexedDB threads and characters.',
    {},
    async () => {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                executionMode: deps.store.getSettings().executionMode,
                ...deps.workerRelay.getSummary(),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return server;
}

export function createMcpHttpHandler(deps: McpDeps) {
  return async (req: Request, res: Response): Promise<void> => {
    if (req.method === 'DELETE' || req.method === 'GET') {
      // Stateless JSON-response Streamable HTTP server returns 405 on standalone GET/DELETE.
      res.status(405).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed. Use HTTP POST with MCP Streamable HTTP JSON-RPC payload.',
        },
        id: null,
      });
      return;
    }

    const server = createBridgeMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close().catch(() => {});
      void server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      deps.store.log('error', 'mcp', 'MCP request handling error', {
        message: err instanceof Error ? err.message : String(err),
      });
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal MCP server error' },
          id: null,
        });
      }
    }
  };
}
