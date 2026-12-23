import { useState, useEffect, useCallback } from 'react';
import {
  LayoutGrid,
  Sliders,
  Sparkles,
  History,
  KeyRound,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import type {
  AuthStatusResponse,
  BridgeSettings,
  GenerationJob,
  HealthResponse,
} from '../shared/types.ts';
import { api, setMemoryAuthToken, type SnapshotPayload } from './lib/api.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { GenerateView } from './components/GenerateView.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { McpAccessView } from './components/McpAccessView.tsx';

type TabId = 'overview' | 'settings' | 'generate' | 'history' | 'mcp';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof LayoutGrid }> = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'settings', label: 'Prompt & Settings', icon: Sliders },
  { id: 'generate', label: 'Generate & Compare', icon: Sparkles },
  { id: 'history', label: 'History', icon: History },
  { id: 'mcp', label: 'MCP & Access', icon: KeyRound },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotPayload | null>(null);
  const [settings, setSettings] = useState<BridgeSettings | null>(null);
  const [jobs, setJobs] = useState<GenerationJob[]>([]);
  const [checkingBrowser, setCheckingBrowser] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [h, snap, s, j] = await Promise.all([
        api.getHealth(),
        api.getSnapshot(),
        api.getSettings(),
        api.listJobs({ limit: 100 }),
      ]);
      setHealth(h);
      setSnapshot(snap);
      setSettings(s);
      setJobs(j.jobs);
    } catch {
      // If auth expired, refresh auth status.
      const st = await api.getAuthStatus().catch(() => null);
      if (st && !st.authenticated) {
        setMemoryAuthToken(null);
        setAuthStatus(st);
      }
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    setLoading(true);
    // Only the server's own answer may show the sign-in screen. A failed request usually means it is
    // restarting or waking, so keep trying instead of treating the visitor as signed out.
    let status: AuthStatusResponse | null = null;
    for (let attempt = 1; !status; attempt++) {
      try {
        status = await api.getAuthStatus();
      } catch {
        setConnectAttempt(attempt);
        await new Promise((resolve) => setTimeout(resolve, Math.min(8000, 1000 * attempt)));
      }
    }
    setConnectAttempt(0);
    setAuthStatus(status);
    if (status.authenticated) await loadAll();
    setLoading(false);
  }, [loadAll]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  // Poll jobs lightly while any job is active.
  useEffect(() => {
    if (!authStatus?.authenticated) return;
    const hasActive = jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!hasActive) return;
    const timer = setInterval(() => {
      void loadAll();
    }, 2500);
    return () => clearInterval(timer);
  }, [authStatus?.authenticated, jobs, loadAll]);

  // Keep worker counts current without reloading the page.
  useEffect(() => {
    if (!authStatus?.authenticated) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      api.getHealth().then(setHealth, () => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [authStatus?.authenticated]);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setMemoryAuthToken(null);
    await refreshAuth();
  };

  const handleCheckBrowser = async () => {
    setCheckingBrowser(true);
    try {
      await api.checkBrowser();
      await loadAll();
    } finally {
      setCheckingBrowser(false);
    }
  };

  const handleResetBrowser = async () => {
    setCheckingBrowser(true);
    try {
      await api.resetBrowser();
      await loadAll();
    } finally {
      setCheckingBrowser(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        {connectAttempt > 0
          ? 'Server is waking up or restarting. Reconnecting — this can take a minute...'
          : 'Loading Perchance MCP Bridge...'}
      </div>
    );
  }

  if (!authStatus || !authStatus.authenticated) {
    return (
      <AuthGate
        authStatus={
          authStatus || {
            setupRequired: true,
            envTokenConfigured: false,
            adminClaimed: false,
            authenticated: false,
            authMethod: 'none',
          }
        }
        onAuthenticated={() => void refreshAuth()}
      />
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-14 px-5 border-b border-slate-200 flex items-center justify-between">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 truncate">Perchance MCP</div>
          <div className="text-[11px] text-slate-500 font-mono truncate">WaifApp v41</div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setSidebarOpen(false);
              }}
              className={`w-full h-9 px-3 rounded-md text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200">
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="w-full h-9 px-3 rounded-md text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 flex items-center gap-2.5 cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile sidebar drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-60 bg-white border-r border-slate-200 h-full z-50">
            {sidebarContent}
          </div>
          <div
            className="flex-1 bg-slate-900/30"
            onClick={() => setSidebarOpen(false)}
          />
        </div>
      )}

      {/* Main content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-sm font-medium text-slate-900 truncate">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-4 text-xs font-mono text-slate-500 shrink-0">
            <span className="hidden sm:inline truncate max-w-[260px]">
              {health?.perchanceUrl || settings?.perchanceUrl}
            </span>
            <span
              className={
                health?.browser.chromiumAvailable ? 'text-emerald-700' : 'text-amber-700'
              }
            >
              {health?.browser.chromiumAvailable ? 'chromium:ready' : 'chromium:missing'}
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          {activeTab === 'overview' && (
            <OverviewView
              health={health}
              snapshot={snapshot}
              settings={settings}
              recentJobs={jobs.slice(0, 8)}
              checkingBrowser={checkingBrowser}
              onCheckBrowser={() => void handleCheckBrowser()}
              onResetBrowser={() => void handleResetBrowser()}
              onNavigate={(tab) => setActiveTab(tab)}
            />
          )}
          {activeTab === 'settings' && settings && snapshot && (
            <SettingsView
              settings={settings}
              snapshot={snapshot}
              onSettingsUpdated={(next) => {
                setSettings(next);
                void loadAll();
              }}
            />
          )}
          {activeTab === 'generate' && settings && snapshot && (
            <GenerateView
              settings={settings}
              snapshot={snapshot}
              jobs={jobs}
              chromiumAvailable={Boolean(health?.browser.chromiumAvailable)}
              onJobsChanged={() => void loadAll()}
            />
          )}
          {activeTab === 'history' && (
            <HistoryView jobs={jobs} onRefresh={() => void loadAll()} />
          )}
          {activeTab === 'mcp' && authStatus && (
            <McpAccessView
              health={health}
              authStatus={authStatus}
              onSessionExpired={() => void refreshAuth()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
