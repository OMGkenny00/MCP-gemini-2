import { useState, useEffect } from 'react';
import { Sparkles, Layers, Search, Ban, Check, Copy } from 'lucide-react';
import type {
  BridgeSettings,
  GenerationJob,
  PoseRegistryEntry,
  VisualCritique,
} from '../../shared/types.ts';
import { api, type SnapshotPayload } from '../lib/api.ts';

interface GenerateViewProps {
  settings: BridgeSettings;
  snapshot: SnapshotPayload;
  jobs: GenerationJob[];
  chromiumAvailable: boolean;
  onJobsChanged: () => void;
}

export function GenerateView({
  settings,
  snapshot,
  jobs,
  chromiumAvailable,
  onJobsChanged,
}: GenerateViewProps) {
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [prompt, setPrompt] = useState('');
  const [experimentTag, setExperimentTag] = useState('pose-check');
  const [poseId, setPoseId] = useState('');
  const [style, setStyle] = useState(settings.character.imagePromptPrefix || '@dollTuned');
  const [seed, setSeed] = useState('');
  const [guidanceScale, setGuidanceScale] = useState('');
  const [handFixWording, setHandFixWording] = useState(settings.policy.handFixWording);
  const [anatomyGuard, setAnatomyGuard] = useState(settings.policy.anatomyGuard);

  // Batch controls
  const [strategy, setStrategy] = useState<
    'seed_sweep' | 'guidance_sweep' | 'preset_compare' | 'prompt_variants' | 'resolution_compare'
  >('seed_sweep');
  const [count, setCount] = useState(3);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Pose registry picker
  const [showPoses, setShowPoses] = useState(false);
  const [poseQuery, setPoseQuery] = useState('');
  const [poses, setPoses] = useState<PoseRegistryEntry[]>([]);
  const [poseTotal, setPoseTotal] = useState(0);

  // Critique drawer for selected job
  const [editingJob, setEditingJob] = useState<GenerationJob | null>(null);
  const [critique, setCritique] = useState<Omit<VisualCritique, 'updatedAt'>>({
    author: 'Human Reviewer',
    poseNotes: '',
    anatomyNotes: '',
    perspectiveNotes: '',
    framingNotes: '',
    handFootNotes: '',
    verdict: 'needs_adjustment',
    nextAdjustment: '',
    poisonedWordSuspects: [],
  });
  const [poisonInput, setPoisonInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadPoses = async (q: string) => {
    try {
      const res = await api.listPoses({ query: q, limit: 25 });
      setPoses(res.poses);
      setPoseTotal(res.total);
    } catch {
      // Ignore picker error.
    }
  };

  useEffect(() => {
    if (showPoses) {
      void loadPoses(poseQuery);
    }
  }, [showPoses, poseQuery]);

  const applyPose = (pose: PoseRegistryEntry) => {
    setPoseId(pose.id);
    setPrompt(`${pose.mechanic}, ${pose.framing} framing, wearing ${pose.dress}`);
    if (pose.seed !== undefined) setSeed(String(pose.seed));
    setShowPoses(false);
  };

  const handleSubmit = async () => {
    if (!prompt.trim()) {
      setNotice({ kind: 'err', text: 'Enter a scene or pose prompt first.' });
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const parsedSeed = seed.trim() === '' ? undefined : Number(seed);
      const parsedGuidance = guidanceScale.trim() === '' ? undefined : Number(guidanceScale);
      if (mode === 'single') {
        const job = await api.generateSingle({
          prompt: prompt.trim(),
          experimentTag: experimentTag.trim() || 'console',
          poseId: poseId.trim() || undefined,
          style: style.trim() || undefined,
          seed: parsedSeed,
          guidanceScale: parsedGuidance,
          handFixWording,
          anatomyGuard,
          waitForResult: false,
        });
        setNotice({
          kind: 'ok',
          text: `Queued job ${job.id} (seed ${String(job.seedPayload)}, ${job.resolution}).`,
        });
      } else {
        const res = await api.generateVariations({
          prompt: prompt.trim(),
          count,
          strategy,
          experimentTag: experimentTag.trim() || `batch:${strategy}`,
          poseId: poseId.trim() || undefined,
          baseSeed: parsedSeed !== undefined && parsedSeed >= 0 ? parsedSeed : undefined,
          guidanceScale: parsedGuidance,
          style: style.trim() || undefined,
          handFixWording,
          anatomyGuard,
          waitForResult: false,
        });
        setNotice({
          kind: 'ok',
          text: `Queued variation batch ${res.batchId} (${res.jobs.length} jobs).`,
        });
      }
      onJobsChanged();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to enqueue job.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (jobId: string) => {
    try {
      await api.cancelJob(jobId);
      onJobsChanged();
    } catch {
      // Ignore.
    }
  };

  const openCritique = (job: GenerationJob) => {
    setEditingJob(job);
    if (job.critique) {
      setCritique({
        author: job.critique.author,
        poseNotes: job.critique.poseNotes,
        anatomyNotes: job.critique.anatomyNotes,
        perspectiveNotes: job.critique.perspectiveNotes,
        framingNotes: job.critique.framingNotes,
        handFootNotes: job.critique.handFootNotes,
        verdict: job.critique.verdict,
        nextAdjustment: job.critique.nextAdjustment,
        poisonedWordSuspects: job.critique.poisonedWordSuspects,
      });
      setPoisonInput(job.critique.poisonedWordSuspects.join(', '));
    } else {
      setCritique({
        author: 'Human Reviewer',
        poseNotes: '',
        anatomyNotes: '',
        perspectiveNotes: '',
        framingNotes: '',
        handFootNotes: '',
        verdict: 'needs_adjustment',
        nextAdjustment: '',
        poisonedWordSuspects: [],
      });
      setPoisonInput('');
    }
  };

  const saveCritique = async () => {
    if (!editingJob) return;
    try {
      await api.saveCritique(editingJob.id, {
        ...critique,
        poisonedWordSuspects: poisonInput
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setEditingJob(null);
      setNotice({ kind: 'ok', text: `Saved visual critique for ${editingJob.id}.` });
      onJobsChanged();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save critique.' });
    }
  };

  const copySignedUrl = async (job: GenerationJob) => {
    if (!job.signedImageUrl) return;
    await navigator.clipboard.writeText(job.signedImageUrl);
    setCopiedId(job.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const displayJobs = jobs.slice(0, 12);

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-slate-900">Generate & Compare</h2>
          <p className="text-sm text-slate-600 mt-1">
            Dispatch single poses or multi-variation sweeps through Perchance and log visual inspection notes.
          </p>
        </div>
        <div className="inline-flex border border-slate-300 rounded-md overflow-hidden bg-white">
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`h-8 px-3 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              mode === 'single' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Single
          </button>
          <button
            type="button"
            onClick={() => setMode('batch')}
            className={`h-8 px-3 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer border-l border-slate-300 ${
              mode === 'batch' ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Variations
          </button>
        </div>
      </div>

      {!chromiumAvailable && (
        <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3.5 py-2.5">
          Chromium is unavailable in this sandbox container. Jobs will still run exact WaifApp prompt assembly and record an honest <code className="font-mono">BROWSER_UNAVAILABLE</code> failure instead of fake images.
        </div>
      )}

      {notice && (
        <div
          className={`text-xs rounded-md px-3.5 py-2.5 border ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Composer */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="gen-prompt" className="text-xs font-semibold text-slate-900">
            Pose / Scene Prompt
          </label>
          <button
            type="button"
            onClick={() => setShowPoses((v) => !v)}
            className="h-7 px-2.5 text-xs text-blue-700 border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded-md inline-flex items-center gap-1 cursor-pointer"
          >
            <Search className="w-3 h-3" />
            Load from POSE-REGISTRY ({snapshot.manifest.poseCount})
          </button>
        </div>

        {showPoses && (
          <div className="border border-slate-200 rounded-md bg-slate-50 p-3 space-y-2.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={poseQuery}
                onChange={(e) => setPoseQuery(e.target.value)}
                placeholder="Search ID, family, mechanic, framing..."
                className="flex-1 h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
              />
              <span className="text-xs text-slate-500 tabular-nums">{poseTotal} matches</span>
            </div>
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-200 bg-white border border-slate-200 rounded">
              {poses.map((pose) => (
                <button
                  key={pose.id}
                  type="button"
                  onClick={() => applyPose(pose)}
                  className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50/60 flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-medium text-slate-900 mr-2">{pose.id}</span>
                    <span className="text-slate-600">{pose.mechanic}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">{pose.family}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <textarea
          id="gen-prompt"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Describe the pose, camera framing, contact points, and setting..."
          className="w-full p-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">Experiment tag</label>
            <input
              type="text"
              value={experimentTag}
              onChange={(e) => setExperimentTag(e.target.value)}
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Pose ID</label>
            <input
              type="text"
              value={poseId}
              onChange={(e) => setPoseId(e.target.value)}
              placeholder="e.g. Q001"
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Style (@preset)</label>
            <input
              type="text"
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Seed (blank = policy)</label>
            <input
              type="number"
              min={-1}
              max={4294967295}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              placeholder="e.g. 295839067"
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Guidance (1–30)</label>
            <input
              type="number"
              min={1}
              max={30}
              value={guidanceScale}
              onChange={(e) => setGuidanceScale(e.target.value)}
              placeholder="auto"
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
            />
          </div>
        </div>

        {mode === 'batch' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Variation strategy</label>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as typeof strategy)}
                className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              >
                <option value="seed_sweep">seed_sweep</option>
                <option value="guidance_sweep">guidance_sweep</option>
                <option value="preset_compare">preset_compare</option>
                <option value="resolution_compare">resolution_compare</option>
                <option value="prompt_variants">prompt_variants</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Variation count (1–8)</label>
              <input
                type="number"
                min={1}
                max={8}
                value={count}
                onChange={(e) => setCount(Math.min(8, Math.max(1, Number(e.target.value))))}
                className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={anatomyGuard}
                onChange={(e) => setAnatomyGuard(e.target.checked)}
                className="rounded border-slate-300 text-blue-700"
              />
              Anatomy guard
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={handFixWording}
                onChange={(e) => setHandFixWording(e.target.checked)}
                className="rounded border-slate-300 text-blue-700"
              />
              SPEC.md hand-fix ladder
            </label>
          </div>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting}
            className="h-9 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-medium rounded-md cursor-pointer"
          >
            {submitting
              ? 'Dispatching...'
              : mode === 'single'
                ? 'Generate via Perchance'
                : `Run ${count} Variations`}
          </button>
        </div>
      </div>

      {/* Comparison grid */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">
          Recent Results & Side-by-Side Comparison
        </h3>
        {displayJobs.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-md p-10 text-center text-sm text-slate-500">
            Submitted generations appear here with full metadata and visual critique forms.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {displayJobs.map((job) => (
              <div
                key={job.id}
                className="bg-white border border-slate-200 rounded-md overflow-hidden flex flex-col"
              >
                <div className="bg-slate-100 aspect-[2/3] max-h-72 flex items-center justify-center relative border-b border-slate-200">
                  {job.signedImageUrl && job.status === 'completed' ? (
                    <img
                      src={job.signedImageUrl}
                      alt={job.requestedPrompt}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="px-4 text-center space-y-1.5">
                      <div
                        className={`text-xs font-mono font-medium ${
                          job.status === 'failed'
                            ? 'text-red-700'
                            : job.status === 'cancelled'
                              ? 'text-slate-500'
                              : 'text-blue-700'
                        }`}
                      >
                        {job.status}
                        {job.errorCode ? ` · ${job.errorCode}` : ''}
                      </div>
                      {job.error && (
                        <p className="text-[11px] text-slate-600 leading-relaxed line-clamp-4">
                          {job.error}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                      <span>{job.id}</span>
                      <span>
                        {job.resolution} · gs:{job.guidanceScale}
                      </span>
                    </div>
                    <p className="text-xs text-slate-900 line-clamp-2">{job.requestedPrompt}</p>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      seed {String(job.seedPayload)} · {job.resolvedStyleId || 'custom'}
                    </div>
                    {job.critique && (
                      <div className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1.5">
                        <span className="font-medium">{job.critique.verdict}</span> by {job.critique.author}
                        {job.critique.nextAdjustment ? ` — ${job.critique.nextAdjustment}` : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openCritique(job)}
                      className="h-7 px-2.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded cursor-pointer"
                    >
                      {job.critique ? 'Edit Critique' : 'Log Critique'}
                    </button>
                    {job.signedImageUrl && job.status === 'completed' && (
                      <button
                        type="button"
                        onClick={() => void copySignedUrl(job)}
                        className="h-7 px-2 text-[11px] text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === job.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        URL
                      </button>
                    )}
                    {(job.status === 'queued' || job.status === 'running') && (
                      <button
                        type="button"
                        onClick={() => void handleCancel(job.id)}
                        className="ml-auto h-7 px-2 text-[11px] text-red-700 hover:bg-red-50 rounded inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Ban className="w-3 h-3" />
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* External critique modal */}
      {editingJob && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-md w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Record Visual Critique</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Job <span className="font-mono">{editingJob.id}</span> — observations authored by external assistant or human reviewer (never auto-scored).
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Reviewer / Assistant</label>
                <input
                  type="text"
                  value={critique.author}
                  onChange={(e) => setCritique({ ...critique, author: e.target.value })}
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Verdict</label>
                <select
                  value={critique.verdict}
                  onChange={(e) =>
                    setCritique({ ...critique, verdict: e.target.value as VisualCritique['verdict'] })
                  }
                  className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="pass">pass</option>
                  <option value="needs_adjustment">needs_adjustment</option>
                  <option value="fail">fail</option>
                </select>
              </div>
            </div>
            {(
              [
                ['poseNotes', 'Pose observations'],
                ['anatomyNotes', 'Anatomy observations'],
                ['perspectiveNotes', 'Perspective observations'],
                ['framingNotes', 'Framing observations'],
                ['handFootNotes', 'Hands & feet observations'],
                ['nextAdjustment', 'Next prompt / setting adjustment'],
              ] as const
            ).map(([field, label]) => (
              <div key={field}>
                <label className="block text-xs text-slate-600 mb-1">{label}</label>
                <textarea
                  rows={2}
                  value={critique[field]}
                  onChange={(e) => setCritique({ ...critique, [field]: e.target.value })}
                  className="w-full p-2 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
            ))}
            <div>
              <label className="block text-xs text-slate-600 mb-1">Poisoned word suspects (comma-separated)</label>
              <input
                type="text"
                value={poisonInput}
                onChange={(e) => setPoisonInput(e.target.value)}
                placeholder="e.g. glowing, twisted"
                className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingJob(null)}
                className="h-9 px-3 text-xs text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void saveCritique()}
                className="h-9 px-4 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                Save Critique
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
