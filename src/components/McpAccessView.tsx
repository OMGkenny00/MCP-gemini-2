import { useState, useEffect, useCallback } from 'react';
import { KeyRound, Copy, Check, Trash2, TerminalSquare, RefreshCw, Smartphone } from 'lucide-react';
import type {
  ApiKeySummary,
  AuthStatusResponse,
  HealthResponse,
  LogEntry,
  WorkerDeviceStatus,
  WorkerStatusResponse,
} from '../../shared/types.ts';
import { api } from '../lib/api.ts';

interface McpAccessViewProps {
  health: HealthResponse | null;
  authStatus: AuthStatusResponse;
  onSessionExpired: () => void;
}

const WORKER_STATUS_POLL_MS = 10_000;

const WORKER_STATE_STYLE: Record<WorkerDeviceStatus['state'], string> = {
  online: 'text-emerald-700',
  busy: 'text-blue-700',
  stale: 'text-amber-700',
  offline: 'text-slate-400',
};

const AUTH_FAILURE_TEXT: Record<string, string> = {
  WORKER_TOKEN_INVALID: 'its device token is not recognized. Paste a current token into the Perchance panel.',
  WORKER_TOKEN_REVOKED: 'its device token was revoked.',
  WORKER_OWNERSHIP_DENIED: 'its worker ID belongs to a different device token.',
};

export function McpAccessView({ health, authStatus, onSessionExpired }: McpAccessViewProps) {
  const [keys, setKeys] = useState<ApiKeySummary[]>([]);
  const [newKeyLabel, setNewKeyLabel] = useState('ChatGPT MCP Connector');
  const [newlyCreatedToken, setNewlyCreatedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);

  const [workerTokens, setWorkerTokens] = useState<ApiKeySummary[]>([]);
  const [newWorkerLabel, setNewWorkerLabel] = useState('Android Perchance Tab');
  const [newlyCreatedWorkerToken, setNewlyCreatedWorkerToken] = useState<string | null>(null);
  const [copiedWorkerToken, setCopiedWorkerToken] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatusResponse | null>(null);
  const [workerStatusError, setWorkerStatusError] = useState<{ expired: boolean; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [logs, setLogs] = useState<LogEntry[]>([]);

  // Passcode rotation
  const [currentPass, setCurrentPass] = useState('');
  const [nextPass, setNextPass] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Live MCP Tester
  const [toolName, setToolName] = useState('get_generation_settings');
  const [toolArgsJson, setToolArgsJson] = useState('{}');
  const [mcpOutput, setMcpOutput] = useState<string>('');
  const [testing, setTesting] = useState(false);

  // On failure the last known worker list stays on screen, with the reason shown above it.
  const loadWorkerStatus = useCallback(async () => {
    try {
      setWorkerStatus(await api.getWorkerStatus());
      setWorkerStatusError(null);
    } catch (err) {
      const expired = (err as { status?: number }).status === 401;
      setWorkerStatusError({
        expired,
        text: expired
          ? 'Your dashboard sign-in has expired, so worker status cannot be refreshed.'
          : 'Could not reach the server for worker status. Trying again automatically.',
      });
    }
  }, []);

  // Each list loads on its own, so one failing request cannot blank the others.
  const loadKeysAndLogs = useCallback(async () => {
    const results = await Promise.allSettled([
      api.listApiKeys().then((k) => setKeys(k.keys)),
      api.listWorkerTokens().then((wt) => setWorkerTokens(wt.tokens)),
      api.getLogs(60).then((l) => setLogs(l.logs)),
      loadWorkerStatus(),
    ]);
    const failed = results.find((r) => r.status === 'rejected');
    setLoadError(failed ? 'Some lists on this page could not be refreshed.' : null);
  }, [loadWorkerStatus]);

  useEffect(() => {
    void loadKeysAndLogs();
    const timer = setInterval(() => {
      if (!document.hidden) void loadWorkerStatus();
    }, WORKER_STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [loadKeysAndLogs, loadWorkerStatus]);

  const recentAuthFailure =
    workerStatus?.lastAuthFailure && Date.now() - Date.parse(workerStatus.lastAuthFailure.at) < 10 * 60_000
      ? workerStatus.lastAuthFailure
      : null;

  const mcpEndpoint = health?.mcpEndpoint || `${window.location.origin}/mcp`;
  const embedSnippet = '<script src="src/mcp-worker-bridge.js"></script>';

  const handleCreateKey = async () => {
    setNotice(null);
    try {
      const res = await api.createApiKey(newKeyLabel);
      setNewlyCreatedToken(res.rawToken);
      setKeys((prev) => [res.key, ...prev]);
      setNotice({ kind: 'ok', text: `Created API key "${res.key.label}". Copy it now — it will not be shown again.` });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to create API key.' });
    }
  };

  const handleRevokeKey = async (id: string) => {
    try {
      await api.revokeApiKey(id);
      await loadKeysAndLogs();
    } catch {
      // Ignore.
    }
  };

  const handleCreateWorkerToken = async () => {
    setNotice(null);
    try {
      const res = await api.createWorkerToken(newWorkerLabel);
      setNewlyCreatedWorkerToken(res.rawToken);
      setWorkerTokens((prev) => [res.key, ...prev]);
      setNotice({
        kind: 'ok',
        text: `Created device worker token "${res.key.label}". Paste it only into your browser bridge drawer — never into generator source.`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to create worker token.' });
    }
  };

  const handleRevokeWorkerToken = async (id: string) => {
    try {
      await api.revokeWorkerToken(id);
      await loadKeysAndLogs();
    } catch {
      // Ignore.
    }
  };

  const handleRotatePasscode = async () => {
    setNotice(null);
    try {
      await api.rotatePasscode(currentPass, nextPass);
      setCurrentPass('');
      setNextPass('');
      setNotice({ kind: 'ok', text: 'Admin passcode rotated.' });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : 'Could not rotate passcode.' });
    }
  };

  const runListTools = async () => {
    setTesting(true);
    try {
      const res = await api.callMcpRpc('tools/list');
      setMcpOutput(JSON.stringify(res.body, null, 2));
    } catch (err) {
      setMcpOutput(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const runCallTool = async () => {
    setTesting(true);
    try {
      const args = JSON.parse(toolArgsJson || '{}') as Record<string, unknown>;
      const res = await api.callMcpRpc('tools/call', { name: toolName, arguments: args });
      setMcpOutput(JSON.stringify(res.body, null, 2));
    } catch (err) {
      setMcpOutput(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const presetToolArgs: Record<string, string> = {
    get_generation_settings: '{}',
    check_generation_status: '{}',
    list_connected_workers: '{}',
    preview_assembled_prompt: JSON.stringify(
      { prompt: 'close-up of her thigh with sunlight', seed: 0, hand_fix_wording: true },
      null,
      2,
    ),
    list_pose_registry: JSON.stringify({ limit: 5 }, null, 2),
    get_generation_history: JSON.stringify({ limit: 10 }, null, 2),
    get_style_reference_images: JSON.stringify({ preset: 'anime' }, null, 2),
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h2 className="text-2xl font-semibold text-slate-900">MCP & Access</h2>
        <p className="text-sm text-slate-600 mt-1">
          Connect ChatGPT over Streamable HTTP, manage revocable Bearer keys, test live MCP tools, and inspect logs.
        </p>
      </div>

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

      {loadError && (
        <div className="text-xs rounded-md px-3.5 py-2.5 border bg-amber-50 border-amber-200 text-amber-900">
          {loadError}
        </div>
      )}

      {/* Connection info */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Remote MCP Endpoint</h3>
        <div className="flex flex-wrap items-center gap-2">
          <code className="flex-1 min-w-[260px] h-9 px-3 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-900 flex items-center truncate">
            {mcpEndpoint}
          </code>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(mcpEndpoint);
              setCopiedEndpoint(true);
              setTimeout(() => setCopiedEndpoint(false), 1500);
            }}
            className="h-9 px-3 text-xs border border-slate-300 bg-white hover:bg-slate-50 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copiedEndpoint ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            Copy
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Configure your ChatGPT MCP connector with Streamable HTTP pointing to the endpoint above and header{' '}
          <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">Authorization: Bearer &lt;API_KEY_OR_MCP_AUTH_TOKEN&gt;</code>.
        </p>
      </div>

      {/* API Keys */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">Revocable MCP API Keys</h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={newKeyLabel}
            onChange={(e) => setNewKeyLabel(e.target.value)}
            placeholder="Key label"
            className="flex-1 min-w-[200px] h-9 px-3 text-xs bg-white border border-slate-300 rounded-md"
          />
          <button
            type="button"
            onClick={() => void handleCreateKey()}
            className="h-9 px-3.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-medium rounded-md cursor-pointer"
          >
            Create API Key
          </button>
        </div>

        {newlyCreatedToken && (
          <div className="bg-blue-50 border border-blue-200 rounded-md p-3 space-y-1.5">
            <div className="text-xs font-medium text-blue-900">
              Copy this key now (shown once; stored only as SHA-256 hash):
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-xs font-mono text-blue-950 bg-white border border-blue-200 px-2.5 py-1.5 rounded truncate">
                {newlyCreatedToken}
              </code>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(newlyCreatedToken);
                  setCopiedKey(true);
                  setTimeout(() => setCopiedKey(false), 1500);
                }}
                className="h-8 px-2.5 text-xs bg-blue-700 text-white rounded inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                Copy
              </button>
            </div>
          </div>
        )}

        {keys.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-md">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-medium">Label</th>
                  <th className="py-2 px-3 font-medium">Prefix</th>
                  <th className="py-2 px-3 font-medium">Last used</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium text-right">Revoke</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-2 px-3 text-slate-900">{k.label}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{k.prefix}</td>
                    <td className="py-2 px-3 font-mono text-slate-500">
                      {k.lastUsedAt ? k.lastUsedAt.slice(0, 19).replace('T', ' ') : 'never'}
                    </td>
                    <td className="py-2 px-3 font-mono">
                      {k.revokedAt ? (
                        <span className="text-slate-400">revoked</span>
                      ) : (
                        <span className="text-emerald-700">active</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {!k.revokedAt && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeKey(k.id)}
                          className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Browser Worker Device Tokens (Phase 1 Browser-as-Worker) */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900">
              Browser Worker Device Tokens (<code className="font-mono text-xs">pwk_...</code>)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void loadKeysAndLogs()}
            className="text-xs text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          Device tokens are strictly scoped to <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">/api/worker/*</code> and cannot access <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">/mcp</code> or admin settings. Store the relay URL and token only in browser <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">localStorage</code> via the bridge drawer.
        </p>

        <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-md p-2.5">
          <span className="text-[11px] font-medium text-slate-600">Embed tag (no secrets):</span>
          <code className="flex-1 min-w-[220px] text-[11px] font-mono text-slate-900 truncate">
            {embedSnippet}
          </code>
          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(embedSnippet);
              setCopiedSnippet(true);
              setTimeout(() => setCopiedSnippet(false), 1500);
            }}
            className="h-7 px-2.5 text-[11px] border border-slate-300 bg-white hover:bg-slate-50 rounded inline-flex items-center gap-1 cursor-pointer"
          >
            {copiedSnippet ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            Copy
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={newWorkerLabel}
            onChange={(e) => setNewWorkerLabel(e.target.value)}
            placeholder="Device label (e.g. Pixel 8 Perchance Tab)"
            className="flex-1 min-w-[200px] h-9 px-3 text-xs bg-white border border-slate-300 rounded-md"
          />
          <button
            type="button"
            onClick={() => void handleCreateWorkerToken()}
            className="h-9 px-3.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md cursor-pointer"
          >
            Create Worker Token
          </button>
        </div>

        {newlyCreatedWorkerToken && (
          <div className="bg-amber-50 border border-amber-200 rounded-md p-3 space-y-1.5">
            <div className="text-xs font-medium text-amber-900">
              Copy this device token now (shown once; stored only as SHA-256 hash):
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-xs font-mono text-amber-950 bg-white border border-amber-200 px-2.5 py-1.5 rounded truncate">
                {newlyCreatedWorkerToken}
              </code>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(newlyCreatedWorkerToken);
                  setCopiedWorkerToken(true);
                  setTimeout(() => setCopiedWorkerToken(false), 1500);
                }}
                className="h-8 px-2.5 text-xs bg-amber-800 text-white rounded inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedWorkerToken ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                Copy
              </button>
            </div>
          </div>
        )}

        {workerTokens.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 rounded-md">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-medium">Label</th>
                  <th className="py-2 px-3 font-medium">Prefix</th>
                  <th className="py-2 px-3 font-medium">Last used</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 px-3 font-medium text-right">Revoke</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workerTokens.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 px-3 text-slate-900">{t.label}</td>
                    <td className="py-2 px-3 font-mono text-slate-600">{t.prefix}</td>
                    <td className="py-2 px-3 font-mono text-slate-500">
                      {t.lastUsedAt ? t.lastUsedAt.slice(0, 19).replace('T', ' ') : 'never'}
                    </td>
                    <td className="py-2 px-3 font-mono">
                      {t.revokedAt ? (
                        <span className="text-slate-400">revoked</span>
                      ) : (
                        <span className="text-emerald-700">active</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {!t.revokedAt && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeWorkerToken(t.id)}
                          className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100 space-y-2">
          <div className="text-xs font-medium text-slate-700">
            Connected Perchance Worker Tabs (
            {workerStatus ? `${workerStatus.onlineWorkerCount} online` : workerStatusError ? 'unknown' : 'checking'})
          </div>
          {workerStatusError && (
            <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              {workerStatusError.text}
              {workerStatus && ' The list below is the last known state.'}
              {workerStatusError.expired && (
                <button type="button" onClick={onSessionExpired} className="ml-2 underline font-medium cursor-pointer">
                  Sign in again
                </button>
              )}
            </div>
          )}
          {recentAuthFailure && (
            <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
              A device was rejected at {new Date(recentAuthFailure.at).toLocaleTimeString()}:{' '}
              {AUTH_FAILURE_TEXT[recentAuthFailure.code] || recentAuthFailure.code}
            </div>
          )}
          {workerStatus && workerStatus.onlineWorkerCount > 0 && workerStatus.executionMode !== 'worker_relay' && (
            <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
              A worker is online, but execution mode is {workerStatus.executionMode}, so image requests will not reach
              it. Choose worker_relay in Prompt &amp; Settings.
            </div>
          )}
          {workerStatus?.storageTemporary && (
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
              This server has no permanent disk: settings, minted API keys and job history reset when it restarts.{' '}
              {workerStatus.durableSigningSecret
                ? 'Your sign-in and new device tokens (starting pwk_v2) keep working.'
                : 'Set MCP_AUTH_TOKEN on the server so sign-ins and device tokens keep working.'}
            </div>
          )}
          {!workerStatus ? null : workerStatus.workers.length === 0 ? (
            <div className="text-xs text-slate-500">
              No worker has registered since the server started at{' '}
              {new Date(workerStatus.serverStartedAt).toLocaleTimeString()}.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-medium">Device</th>
                    <th className="py-2 px-3 font-medium">State</th>
                    <th className="py-2 px-3 font-medium">Hooks</th>
                    <th className="py-2 px-3 font-medium">Synced Data</th>
                    <th className="py-2 px-3 font-medium">Jobs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workerStatus.workers.map((w) => (
                    <tr key={w.workerId}>
                      <td className="py-2 px-3 text-slate-900">
                        <div>{w.deviceLabel}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {w.workerId} · {w.bridgeVersion ? `script v${w.bridgeVersion}` : 'older script'}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono">
                        <span className={WORKER_STATE_STYLE[w.state]}>{w.state}</span>
                        <div className="text-[10px] text-slate-500">
                          seen {new Date(w.lastHeartbeatAt).toLocaleTimeString()}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                        preview:{w.previewReady ? 'ok' : 'no'} plugin:{w.pluginReady ? 'ok' : 'no'} up:{w.upscaleReady ? 'ok' : 'no'}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-600 tabular-nums">
                        {w.characters.length} chars · {w.threads.length} threads
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-600 tabular-nums">
                        {w.completedCount} ok / {w.failedCount} err
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Live MCP Tool Tester */}
      <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TerminalSquare className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900">Live MCP Endpoint Tester</h3>
          </div>
          <button
            type="button"
            onClick={() => void runListTools()}
            disabled={testing}
            className="h-8 px-3 text-xs bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-md cursor-pointer disabled:opacity-60"
          >
            Run tools/list
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select
            value={toolName}
            onChange={(e) => {
              const name = e.target.value;
              setToolName(name);
              if (presetToolArgs[name]) setToolArgsJson(presetToolArgs[name]);
            }}
            className="sm:col-span-2 h-9 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
          >
            <option value="get_generation_settings">get_generation_settings</option>
            <option value="check_generation_status">check_generation_status</option>
            <option value="list_connected_workers">list_connected_workers</option>
            <option value="preview_assembled_prompt">preview_assembled_prompt</option>
            <option value="list_pose_registry">list_pose_registry</option>
            <option value="get_generation_history">get_generation_history</option>
            <option value="get_style_reference_images">get_style_reference_images</option>
            <option value="export_waifapp_template">export_waifapp_template</option>
          </select>
          <button
            type="button"
            onClick={() => void runCallTool()}
            disabled={testing}
            className="h-9 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-md cursor-pointer disabled:opacity-60"
          >
            {testing ? 'Calling...' : 'Call /mcp Tool'}
          </button>
        </div>

        <textarea
          rows={3}
          value={toolArgsJson}
          onChange={(e) => setToolArgsJson(e.target.value)}
          className="w-full p-2.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md"
        />

        {mcpOutput && (
          <pre className="p-3 bg-slate-50 border border-slate-200 rounded-md text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-words max-h-72 overflow-y-auto">
            {mcpOutput}
          </pre>
        )}
      </div>

      {/* Passcode rotation (when not env-controlled) */}
      {!authStatus.envTokenConfigured && (
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Rotate Admin Passcode</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="password"
              value={currentPass}
              onChange={(e) => setCurrentPass(e.target.value)}
              placeholder="Current passcode"
              className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
            />
            <input
              type="password"
              value={nextPass}
              onChange={(e) => setNextPass(e.target.value)}
              placeholder="New passcode (8+ chars)"
              className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
            />
            <button
              type="button"
              onClick={() => void handleRotatePasscode()}
              className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Rotate Passcode
            </button>
          </div>
        </div>
      )}

      {/* Server logs */}
      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">Recent Server Logs</h3>
          <button
            type="button"
            onClick={() => void loadKeysAndLogs()}
            className="text-xs text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 font-mono text-[11px]">
          {logs.map((entry) => (
            <div key={entry.id} className="px-4 py-2 flex items-start gap-3">
              <span className="text-slate-400 shrink-0 tabular-nums">
                {entry.timestamp.slice(11, 19)}
              </span>
              <span
                className={`shrink-0 w-10 ${
                  entry.level === 'error'
                    ? 'text-red-700'
                    : entry.level === 'warn'
                      ? 'text-amber-700'
                      : 'text-slate-500'
                }`}
              >
                {entry.level}
              </span>
              <span className="text-slate-500 shrink-0">{entry.scope}</span>
              <span className="text-slate-800 break-words">{entry.message}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
