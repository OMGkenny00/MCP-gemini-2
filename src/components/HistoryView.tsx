import { useState } from 'react';
import { Trash2, Ban, X, Copy, Check } from 'lucide-react';
import type { GenerationJob } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface HistoryViewProps {
  jobs: GenerationJob[];
  onRefresh: () => void;
}

export function HistoryView({ jobs, onRefresh }: HistoryViewProps) {
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<GenerationJob | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const filtered = jobs.filter((j) => {
    if (statusFilter !== 'all' && j.status !== statusFilter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return (
        j.id.toLowerCase().includes(q) ||
        j.requestedPrompt.toLowerCase().includes(q) ||
        j.experimentTag.toLowerCase().includes(q) ||
        (j.poseId || '').toLowerCase().includes(q) ||
        (j.resolvedStyleId || '').toLowerCase().includes(q) ||
        String(j.seed).includes(q)
      );
    }
    return true;
  });

  const handleDelete = async (id: string) => {
    try {
      await api.deleteJob(id);
      if (selected?.id === id) setSelected(null);
      onRefresh();
    } catch {
      // Ignore.
    }
  };

  const handleCancel = async (id: string) => {
    try {
      await api.cancelJob(id);
      onRefresh();
    } catch {
      // Ignore.
    }
  };

  const copyUrl = async (url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1500);
  };

  return (
    <div className="space-y-5 max-w-6xl">
      <div>
        <h2 className="text-2xl font-semibold text-slate-900">History</h2>
        <p className="text-sm text-slate-600 mt-1">
          Persistent experiment log with assembled prompts, seeds, warnings, signed URLs, and critiques.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search prompt, seed, pose ID, tag, or job ID..."
          className="flex-1 min-w-[240px] h-9 px-3 text-xs bg-white border border-slate-300 rounded-md"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 px-3 text-xs bg-white border border-slate-300 rounded-md"
        >
          <option value="all">All statuses</option>
          <option value="completed">completed</option>
          <option value="running">running</option>
          <option value="queued">queued</option>
          <option value="failed">failed</option>
          <option value="cancelled">cancelled</option>
        </select>
        <span className="text-xs text-slate-500 tabular-nums">{filtered.length} jobs</span>
      </div>

      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No matching generation jobs found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Job ID</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Tag / Pose</th>
                  <th className="py-2.5 px-4 font-medium">Prompt</th>
                  <th className="py-2.5 px-4 font-medium">Seed</th>
                  <th className="py-2.5 px-4 font-medium">Size</th>
                  <th className="py-2.5 px-4 font-medium">Source</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() => setSelected(job)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                      {job.id}
                    </td>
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
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {job.experimentTag}
                      {job.poseId ? ` · ${job.poseId}` : ''}
                    </td>
                    <td className="py-2.5 px-4 text-slate-900 max-w-xs truncate">
                      {job.requestedPrompt}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {String(job.seedPayload)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {job.resolution}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {job.source}
                    </td>
                    <td
                      className="py-2.5 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {(job.status === 'queued' || job.status === 'running') && (
                        <button
                          type="button"
                          onClick={() => void handleCancel(job.id)}
                          className="p-1 text-amber-700 hover:bg-amber-50 rounded mr-1 cursor-pointer"
                          title="Cancel job"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(job.id)}
                        className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                        title="Delete job"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Job detail drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/35 flex justify-end">
          <div className="w-full max-w-xl bg-white h-full border-l border-slate-200 overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900 font-mono">{selected.id}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selected.createdAt} · {selected.source} · {selected.engineUsed}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selected.signedImageUrl && selected.status === 'completed' && (
              <div className="space-y-2">
                <img
                  src={selected.signedImageUrl}
                  alt={selected.requestedPrompt}
                  className="w-full max-h-80 object-contain bg-slate-100 border border-slate-200 rounded-md"
                />
                <button
                  type="button"
                  onClick={() => void copyUrl(selected.signedImageUrl!)}
                  className="h-8 px-3 text-xs border border-slate-300 bg-white hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedUrl ? 'Copied signed URL' : 'Copy signed image URL'}
                </button>
              </div>
            )}

            {selected.error && (
              <div className="bg-red-50 border border-red-200 rounded-md p-3 text-xs text-red-800 space-y-1">
                <div className="font-mono font-medium">{selected.errorCode || 'ERROR'}</div>
                <div>{selected.error}</div>
              </div>
            )}

            {selected.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-xs text-amber-900 space-y-1">
                {selected.warnings.map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-slate-600 mb-1">Constructed WaifApp prompt</div>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-words max-h-48 overflow-y-auto">
                {selected.constructedPrompt}
              </pre>
            </div>

            {selected.negativePrompt && (
              <div>
                <div className="text-xs font-medium text-slate-600 mb-1">
                  Negative prompt (compat preserved)
                </div>
                <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-[11px] font-mono text-slate-700 whitespace-pre-wrap break-words">
                  {selected.negativePrompt}
                </pre>
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-slate-600 mb-1">Full metadata JSON</div>
              <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-[11px] font-mono text-slate-700 whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
                {JSON.stringify(selected, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
