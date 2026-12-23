import { RefreshCw, RotateCcw, AlertTriangle, CheckCircle2, ArrowRight } from 'lucide-react';
import type { BridgeSettings, GenerationJob, HealthResponse } from '../../shared/types.ts';
import type { SnapshotPayload } from '../lib/api.ts';

interface OverviewViewProps {
  health: HealthResponse | null;
  snapshot: SnapshotPayload | null;
  settings: BridgeSettings | null;
  recentJobs: GenerationJob[];
  checkingBrowser: boolean;
  onCheckBrowser: () => void;
  onResetBrowser: () => void;
  onNavigate: (tab: 'settings' | 'generate' | 'history' | 'mcp') => void;
}

export function OverviewView({
  health,
  snapshot,
  settings,
  recentJobs,
  checkingBrowser,
  onCheckBrowser,
  onResetBrowser,
  onNavigate,
}: OverviewViewProps) {
  const browser = health?.browser;
  const manifest = snapshot?.manifest;

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-slate-900">Overview</h2>
          <p className="text-sm text-slate-600 mt-1">
            Live bridge runtime, Perchance browser state, and verified WaifApp snapshot configuration.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCheckBrowser}
            disabled={checkingBrowser}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingBrowser ? 'animate-spin' : ''}`} />
            Check Browser
          </button>
          <button
            type="button"
            onClick={onResetBrowser}
            disabled={checkingBrowser}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Session
          </button>
        </div>
      </div>

      {/* Honest runtime notice depending on execution mode */}
      {settings?.executionMode === 'worker_relay' ? (
        (health?.workerRelay?.onlineWorkerCount ?? 0) === 0 ? (
          <div className="bg-amber-50 border border-amber-200 rounded-md p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900 space-y-1">
              <p className="font-medium">No Android Perchance worker tab is connected</p>
              <p className="text-amber-800 text-xs leading-relaxed">
                Execution mode is <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">worker_relay</code>. Mint a device token (<code className="font-mono bg-amber-100 px-1 py-0.5 rounded">pwk_...</code>) under MCP &amp; Access, enter your relay HTTPS URL and token in the Perchance tab&apos;s bridge drawer, and enable it. This bridge never fabricates images or silently retries quota-consuming requests.
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-emerald-50 border border-emerald-200 rounded-md p-4 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="text-sm text-emerald-900 space-y-1">
              <p className="font-medium">
                Browser worker relay active ({health?.workerRelay?.onlineWorkerCount} online)
              </p>
              <p className="text-emerald-800 text-xs leading-relaxed">
                Incoming MCP generation requests dispatch serially to your open Perchance tab using the existing <code className="font-mono bg-emerald-100 px-1 py-0.5 rounded">waPreviewImageRequest()</code> and <code className="font-mono bg-emerald-100 px-1 py-0.5 rounded">textToImagePlugin()</code> pipeline.
              </p>
            </div>
          </div>
        )
      ) : (
        browser && !browser.chromiumAvailable && (
          <div className="bg-amber-50 border border-amber-200 rounded-md p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900 space-y-1">
              <p className="font-medium">Chromium is not installed in this container</p>
              <p className="text-amber-800 text-xs leading-relaxed">
                Switch execution mode to <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">worker_relay</code> in Prompt &amp; Settings to generate via your open Android Perchance tab with no PC or Chromium required, or deploy with the included Dockerfile for server-side Chromium. This bridge never returns fabricated images.
              </p>
            </div>
          </div>
        )
      )}

      {/* Key metrics grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500 font-medium">
            {settings?.executionMode === 'worker_relay' ? 'Browser Worker Relay' : 'Chromium Runtime'}
          </div>
          <div className="mt-2 flex items-center gap-2">
            {settings?.executionMode === 'worker_relay' ? (
              (health?.workerRelay?.onlineWorkerCount ?? 0) > 0 ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="text-lg font-semibold text-slate-900 tabular-nums">
                    {health?.workerRelay?.onlineWorkerCount} Online
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span className="text-lg font-semibold text-slate-900">Offline</span>
                </>
              )
            ) : browser?.chromiumAvailable ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="text-lg font-semibold text-slate-900">Ready</span>
              </>
            ) : (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span className="text-lg font-semibold text-slate-900">Missing Binary</span>
              </>
            )}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono truncate tabular-nums">
            {settings?.executionMode === 'worker_relay'
              ? `${health?.workerRelay?.activeJobCount ?? 0} active · ${health?.workerRelay?.queuedJobCount ?? 0} queued`
              : browser?.sessionActive
                ? 'Session active'
                : 'No active page'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500 font-medium">Legacy @Presets</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {manifest?.legacyStyleCount ?? 0}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {manifest?.picModeCount ?? 0} PICMODES · {manifest?.imageStyleCount ?? 0} styles
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500 font-medium">Pose Library</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {manifest?.poseCount ?? 0}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            +{manifest?.legacyPoseCount ?? 0} legacy registered poses
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500 font-medium">Stored Experiments</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {health?.storage.totalJobs ?? 0}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {health?.storage.completedJobs ?? 0} completed · {health?.storage.failedJobs ?? 0} failed
          </div>
        </div>
      </div>

      {/* Snapshot facts & active config */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-md p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">WaifApp Snapshot Facts</h3>
            <span className="text-xs text-slate-500 font-mono">FLUX backend</span>
          </div>
          <dl className="divide-y divide-slate-100 text-sm">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Detected generator URL</dt>
              <dd className="font-mono text-xs text-slate-900 text-right truncate max-w-[260px]">
                {manifest?.detectedGeneratorUrl || 'https://perchance.org/ai-character-chat'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Supported resolutions</dt>
              <dd className="font-mono text-xs text-slate-900 tabular-nums">
                512x768, 768x512 (square banned)
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Negative prompt</dt>
              <dd className="text-xs text-slate-900 text-right">
                Preserved (ignored by FLUX backend)
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Prompt truncation</dt>
              <dd className="font-mono text-xs text-slate-900 tabular-nums">
                fitMiddle() · 4,000 chars
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Guidance floors</dt>
              <dd className="font-mono text-xs text-slate-900 tabular-nums">
                default 7 · anatomy 12 · close-up 15
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="text-slate-500">Canonical test seeds</dt>
              <dd className="font-mono text-xs text-slate-900 tabular-nums">
                295839067, 1234567, 4242424
              </dd>
            </div>
          </dl>
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-slate-900">Active Bridge Settings</h3>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="text-xs font-medium text-blue-700 hover:text-blue-800 inline-flex items-center gap-1 cursor-pointer"
              >
                Edit
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <dl className="divide-y divide-slate-100 text-sm">
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Execution mode</dt>
                <dd className="font-mono text-xs text-slate-900">{settings?.executionMode}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Active prefix / style</dt>
                <dd className="font-mono text-xs text-slate-900 truncate max-w-[220px]">
                  {settings?.character.imageStyleId || settings?.character.imagePromptPrefix || '@dollTuned'}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Session seed policy</dt>
                <dd className="font-mono text-xs text-slate-900 tabular-nums">
                  {settings?.seedPolicy} ({settings?.imageSeed ?? -1})
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Orientation / upscale</dt>
                <dd className="font-mono text-xs text-slate-900 tabular-nums">
                  {settings?.render.orientation} · {settings?.render.upscale}x
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-4">
                <dt className="text-slate-500">Remote MCP endpoint</dt>
                <dd className="font-mono text-xs text-slate-900 truncate max-w-[260px]">
                  {health?.mcpEndpoint}
                </dd>
              </div>
            </dl>
          </div>
          <div className="mt-4 pt-4 border-t border-slate-100 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('generate')}
              className="h-9 px-3.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-md cursor-pointer"
            >
              Generate & Compare
            </button>
            <button
              type="button"
              onClick={() => onNavigate('mcp')}
              className="h-9 px-3.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
            >
              Connect ChatGPT MCP
            </button>
          </div>
        </div>
      </div>

      {/* Recent jobs table */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">Recent Generations</h3>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
          >
            View all history
          </button>
        </div>
        {recentJobs.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500">
            No generation jobs recorded yet. Submit one from Generate & Compare or call{' '}
            <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">generate_image</code> via MCP.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Prompt</th>
                  <th className="py-2.5 px-4 font-medium">Style</th>
                  <th className="py-2.5 px-4 font-medium">Seed</th>
                  <th className="py-2.5 px-4 font-medium">Size</th>
                  <th className="py-2.5 px-4 font-medium">Critique</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentJobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                      <span
                        className={
                          job.status === 'completed'
                            ? 'text-emerald-700'
                            : job.status === 'failed'
                              ? 'text-red-700'
                              : job.status === 'cancelled'
                                ? 'text-slate-500'
                                : 'text-blue-700'
                        }
                      >
                        {job.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-900 max-w-xs truncate">
                      {job.requestedPrompt}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {job.resolvedStyleId || 'custom'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {String(job.seedPayload)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {job.resolution}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {job.critique ? `${job.critique.verdict} (${job.critique.author})` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
