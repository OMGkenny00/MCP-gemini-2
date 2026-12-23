import { useState, useEffect } from 'react';
import { Save, Download, Upload, Play } from 'lucide-react';
import type {
  AssembledPromptResult,
  BridgeSettings,
  EnhancementId,
  OrientationMode,
} from '../../shared/types.ts';
import { api, type SnapshotPayload } from '../lib/api.ts';

interface SettingsViewProps {
  settings: BridgeSettings;
  snapshot: SnapshotPayload;
  onSettingsUpdated: (next: BridgeSettings) => void;
}

export function SettingsView({ settings, snapshot, onSettingsUpdated }: SettingsViewProps) {
  const [draft, setDraft] = useState<BridgeSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [previewPrompt, setPreviewPrompt] = useState(
    'standing naturally by a sunlit window, relaxed posture, looking at camera',
  );
  const [preview, setPreview] = useState<AssembledPromptResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const legacyStyleIds = Object.keys(snapshot.legacyStyles).sort();

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const saved = await api.updateSettings(draft);
      onSettingsUpdated(saved);
      setMessage({ kind: 'ok', text: 'Settings saved to persistent bridge state.' });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save settings.' });
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async () => {
    setPreviewing(true);
    setMessage(null);
    try {
      // Save draft first so preview uses edited settings, or pass fields directly.
      const res = await api.previewPrompt({
        prompt: previewPrompt,
        style: draft.character.imagePromptPrefix,
        imageStyleId: draft.character.imageStyleId || undefined,
        prefix: draft.character.imagePromptPrefix,
        suffix: draft.character.imagePromptSuffix,
        negativePrompt: draft.character.imagePromptSufNeg,
        guidanceScale: draft.render.guidanceScale ?? undefined,
        orientation: draft.render.orientation,
        enhancement: draft.render.enhancement,
        upscale: draft.render.upscale,
        removeBackground: draft.render.removeBackground,
        anatomyGuard: draft.policy.anatomyGuard,
        handFixWording: draft.policy.handFixWording,
        poseRefText: draft.defaultPoseRefText || undefined,
        moodLabel: draft.defaultMoodLabel || undefined,
        moodIntensity: draft.defaultMoodIntensity,
        baseAppearance: draft.character.baseAppearance,
        activeOutfit: draft.character.activeOutfit,
        triggers: draft.character.imagePromptTriggers,
      });
      setPreview(res);
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Preview failed.' });
    } finally {
      setPreviewing(false);
    }
  };

  const handleExportTemplate = async () => {
    try {
      const tpl = await api.exportTemplate();
      const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'waifapp-image-config-v2.json';
      a.click();
      URL.revokeObjectURL(url);
      setMessage({ kind: 'ok', text: 'Exported WaifApp perchance-chat-image-config v2 template.' });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Export failed.' });
    }
  };

  const handleImportTemplate = async () => {
    setMessage(null);
    try {
      const parsed = JSON.parse(importText) as Record<string, unknown>;
      const res = await api.importTemplate(parsed);
      onSettingsUpdated(res.settings);
      setDraft(res.settings);
      setShowImport(false);
      setImportText('');
      setMessage({
        kind: 'ok',
        text: `Imported template. ${res.notes.join(' ')}`.trim(),
      });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Invalid template JSON.' });
    }
  };

  const applyPicMode = (styleStr: string) => {
    setDraft((prev) => ({
      ...prev,
      character: {
        ...prev.character,
        imageStyleId: '',
        imagePromptPrefix: styleStr,
        imagePromptSuffix: styleStr,
      },
    }));
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-slate-900">Prompt & Settings</h2>
          <p className="text-sm text-slate-600 mt-1">
            Configure WaifApp presets, policies, seed continuity, Perchance URL, and DOM fallback selectors.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportTemplate}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export v2 JSON
          </button>
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import v2 JSON
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="h-9 px-4 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`text-xs rounded-md px-3.5 py-2.5 border ${
            message.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {message.text}
        </div>
      )}

      {showImport && (
        <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-900">
            Paste WaifApp perchance-chat-image-config v1/v2 JSON
          </div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={5}
            placeholder='{"format":"perchance-chat-image-config","version":2,"settings":{...}}'
            className="w-full p-2.5 font-mono text-xs bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleImportTemplate}
              className="h-8 px-3 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-md cursor-pointer"
            >
              Apply Template
            </button>
            <button
              type="button"
              onClick={() => setShowImport(false)}
              className="h-8 px-3 bg-white border border-slate-300 text-slate-700 text-xs font-medium rounded-md cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* PICMODES quick fill */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">PICMODES Quick Presets</h3>
          <span className="text-xs text-slate-500">From WaifApp snapshot</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {snapshot.picModes.map((pm) => (
            <button
              key={pm.id}
              type="button"
              onClick={() => applyPicMode(pm.style)}
              className="h-8 px-2.5 text-xs border border-slate-200 hover:border-blue-700 hover:text-blue-700 bg-slate-50 text-slate-700 rounded-md transition-colors cursor-pointer"
              title={pm.style}
            >
              {pm.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main configuration grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Render & seed settings */}
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">Render, Seed & Resolution</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Orientation (square banned)</label>
              <select
                value={draft.render.orientation}
                onChange={(e) =>
                  setDraft({ ...draft, render: { ...draft.render, orientation: e.target.value as OrientationMode } })
                }
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="auto">auto (prompt hints)</option>
                <option value="portrait-default">portrait-default (512x768)</option>
                <option value="portrait">portrait (512x768)</option>
                <option value="landscape">landscape (768x512)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Enhancement</label>
              <select
                value={draft.render.enhancement}
                onChange={(e) =>
                  setDraft({ ...draft, render: { ...draft.render, enhancement: e.target.value as EnhancementId } })
                }
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                {Object.values(snapshot.enhancements).map((enh) => (
                  <option key={enh.id} value={enh.id}>
                    {enh.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Guidance scale (blank = auto)</label>
              <input
                type="number"
                min={1}
                max={30}
                value={draft.render.guidanceScale ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    render: {
                      ...draft.render,
                      guidanceScale: e.target.value === '' ? null : Number(e.target.value),
                    },
                  })
                }
                placeholder="Auto (7 / 12 / 15)"
                className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Upscale (post-render canvas)</label>
              <select
                value={draft.render.upscale}
                onChange={(e) =>
                  setDraft({ ...draft, render: { ...draft.render, upscale: Number(e.target.value) === 2 ? 2 : 1 } })
                }
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value={1}>1x (native)</option>
                <option value={2}>2x (canvas resize)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Seed (-1 random, 0 = &quot;0&quot;)</label>
              <input
                type="number"
                min={-1}
                max={4294967295}
                value={draft.imageSeed}
                onChange={(e) => setDraft({ ...draft, imageSeed: Number(e.target.value) })}
                className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Seed policy</label>
              <select
                value={draft.seedPolicy}
                onChange={(e) =>
                  setDraft({ ...draft, seedPolicy: e.target.value as BridgeSettings['seedPolicy'] })
                }
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value="fixed_chat">fixed_chat (pin first)</option>
                <option value="explicit">explicit</option>
                <option value="random">random</option>
              </select>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-y-2 gap-x-4 text-xs">
            {(
              [
                ['pinFirstSeed', 'Pin first generated seed'],
                ['sendNegativePrompt', 'Preserve negativePrompt field'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft[key]}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                  className="rounded border-slate-300 text-blue-700"
                />
                {label}
              </label>
            ))}
            <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.render.removeBackground}
                onChange={(e) =>
                  setDraft({ ...draft, render: { ...draft.render, removeBackground: e.target.checked } })
                }
                className="rounded border-slate-300 text-blue-700"
              />
              Remove background
            </label>
          </div>
        </div>

        {/* WaifApp Policy toggles */}
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900">WaifApp Generation Policies</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {(
              [
                ['anatomyGuard', 'Anatomy guard (opt-in, floor 12)'],
                ['handFixWording', 'SPEC.md hand-fix ladder wording'],
                ['dollLookModeration', 'dollModerateLookText() softener'],
                ['baseAppearanceLock', 'Base appearance lock'],
                ['baseAppearanceCloseUp', 'Keep appearance on close-ups'],
                ['poseReference', 'Pose reference clause'],
                ['moodInImages', 'Mood weight clause'],
                ['hideNameInImages', 'Hide character name in prompt'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.policy[key]}
                  onChange={(e) =>
                    setDraft({ ...draft, policy: { ...draft.policy, [key]: e.target.checked } })
                  }
                  className="rounded border-slate-300 text-blue-700"
                />
                {label}
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Default mood label</label>
              <input
                type="text"
                value={draft.defaultMoodLabel}
                onChange={(e) => setDraft({ ...draft, defaultMoodLabel: e.target.value })}
                placeholder="e.g. calm, amused"
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Mood intensity (1–5)</label>
              <input
                type="number"
                min={1}
                max={5}
                value={draft.defaultMoodIntensity}
                onChange={(e) => setDraft({ ...draft, defaultMoodIntensity: Number(e.target.value) })}
                className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Character & prompt fields */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">Character Prompt & Style Keys</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">Character name</label>
            <input
              type="text"
              value={draft.character.name}
              onChange={(e) => setDraft({ ...draft, character: { ...draft.character, name: e.target.value } })}
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Legacy @preset</label>
            <select
              value={legacyStyleIds.includes(draft.character.imagePromptPrefix) ? draft.character.imagePromptPrefix : ''}
              onChange={(e) => {
                if (e.target.value) applyPicMode(e.target.value);
              }}
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            >
              <option value="">Custom / composite</option>
              {legacyStyleIds.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">IMAGE_STYLES override</label>
            <select
              value={draft.character.imageStyleId}
              onChange={(e) =>
                setDraft({ ...draft, character: { ...draft.character, imageStyleId: e.target.value } })
              }
              className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="">None (use legacy @preset)</option>
              {snapshot.imageStyles.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label} ({st.group})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">imagePromptPrefix</label>
            <input
              type="text"
              value={draft.character.imagePromptPrefix}
              onChange={(e) =>
                setDraft({ ...draft, character: { ...draft.character, imagePromptPrefix: e.target.value } })
              }
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">imagePromptSuffix</label>
            <input
              type="text"
              value={draft.character.imagePromptSuffix}
              onChange={(e) =>
                setDraft({ ...draft, character: { ...draft.character, imagePromptSuffix: e.target.value } })
              }
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Base appearance (recency tail)</label>
            <textarea
              rows={2}
              value={draft.character.baseAppearance}
              onChange={(e) =>
                setDraft({ ...draft, character: { ...draft.character, baseAppearance: e.target.value } })
              }
              placeholder="Physical traits preserved across poses..."
              className="w-full p-2.5 text-xs bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Active outfit</label>
            <textarea
              rows={2}
              value={draft.character.activeOutfit}
              onChange={(e) =>
                setDraft({ ...draft, character: { ...draft.character, activeOutfit: e.target.value } })
              }
              placeholder="Optional clothing carried by outfit lock..."
              className="w-full p-2.5 text-xs bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              imagePromptSufNeg (compat only — FLUX ignores)
            </label>
            <textarea
              rows={2}
              value={draft.character.imagePromptSufNeg}
              onChange={(e) =>
                setDraft({ ...draft, character: { ...draft.character, imagePromptSufNeg: e.target.value } })
              }
              className="w-full p-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">
              imagePromptTriggers (keyword:text or /regex/:text)
            </label>
            <textarea
              rows={2}
              value={draft.character.imagePromptTriggers}
              onChange={(e) =>
                setDraft({ ...draft, character: { ...draft.character, imagePromptTriggers: e.target.value } })
              }
              placeholder="beach: @prepend sunlit coastal scene"
              className="w-full p-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
        </div>
      </div>

      {/* Perchance connection & fallback selectors */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">Perchance Target & Selectors</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs text-slate-600 mb-1">Generator URL (perchance.org allowlist)</label>
            <input
              type="url"
              value={draft.perchanceUrl}
              onChange={(e) => setDraft({ ...draft, perchanceUrl: e.target.value })}
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Execution mode</label>
            <select
              value={draft.executionMode}
              onChange={(e) =>
                setDraft({ ...draft, executionMode: e.target.value as BridgeSettings['executionMode'] })
              }
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            >
              <option value="worker_relay">worker_relay (Android tab)</option>
              <option value="plugin_call">plugin_call (exact)</option>
              <option value="dom_fallback">dom_fallback (selectors)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Retries</label>
            <input
              type="number"
              min={0}
              max={4}
              value={draft.retries}
              onChange={(e) => setDraft({ ...draft, retries: Number(e.target.value) })}
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Request timeout (ms)</label>
            <input
              type="number"
              min={10000}
              max={300000}
              step={5000}
              value={draft.requestTimeoutMs}
              onChange={(e) => setDraft({ ...draft, requestTimeoutMs: Number(e.target.value) })}
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">Prompt char limit</label>
            <input
              type="number"
              min={500}
              max={8000}
              value={draft.maxPromptChars}
              onChange={(e) => setDraft({ ...draft, maxPromptChars: Number(e.target.value) })}
              className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
            />
          </div>
        </div>
        {draft.executionMode === 'dom_fallback' && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Object.entries(draft.selectors).map(([key, val]) => (
              <div key={key}>
                <label className="block text-[11px] font-mono text-slate-500 mb-1">{key}</label>
                <input
                  type="text"
                  value={val}
                  onChange={(e) =>
                    setDraft({ ...draft, selectors: { ...draft.selectors, [key]: e.target.value } })
                  }
                  className="w-full h-8 px-2 text-xs font-mono bg-white border border-slate-300 rounded-md"
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Assembled Prompt Preview */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Assembled Prompt Preview</h3>
            <p className="text-xs text-slate-500">
              Runs the exact WaifApp pipeline (tokenize, combinePrompt, fitMiddle, close-up, guidance floors, seed &quot;0&quot;).
            </p>
          </div>
          <button
            type="button"
            onClick={handlePreview}
            disabled={previewing}
            className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" />
            {previewing ? 'Assembling...' : 'Preview Assembly'}
          </button>
        </div>

        <textarea
          rows={2}
          value={previewPrompt}
          onChange={(e) => setPreviewPrompt(e.target.value)}
          className="w-full p-2.5 text-xs bg-slate-50 border border-slate-300 rounded-md"
          placeholder="Test a prompt with optional tokens like (seed:::0) (guidanceScale:::12)"
        />

        {preview && (
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block">Resolution</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {preview.options.resolution} → {preview.outputSize.join('x')}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Seed payload</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {JSON.stringify(preview.options.seed)} ({preview.seedWasRandom ? 'random' : 'fixed'})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Guidance scale</span>
                <span className="font-mono text-slate-900 tabular-nums">{preview.options.guidanceScale}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Chars / trimmed</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {preview.charCount} / {preview.wasMiddleTrimmed ? 'yes' : 'no'}
                </span>
              </div>
            </div>

            {preview.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-xs text-amber-900 space-y-1">
                {preview.warnings.map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-slate-600 mb-1">Final plugin prompt</div>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 whitespace-pre-wrap break-words max-h-56 overflow-y-auto">
                {preview.options.prompt}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
