import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  BookOpen,
  Cpu,
  KeyRound,
  Layers,
  Lock,
  Menu,
  Mic,
  Plus,
  X,
} from 'lucide-react';
import { ActivationGuidePanel } from './components/ActivationGuidePanel.tsx';
import { ApiGeneratorPanel } from './components/ApiGeneratorPanel.tsx';
import { AudioStructuresExplorer } from './components/AudioStructuresExplorer.tsx';
import { AuthGate } from './components/AuthGate.tsx';
import { DiagnosticsOptimizerPanel } from './components/DiagnosticsOptimizerPanel.tsx';
import { FreeAiBackupCatalog } from './components/FreeAiBackupCatalog.tsx';
import { OverviewAndLiveConnections } from './components/OverviewAndLiveConnections.tsx';
import { PlaygroundPanel } from './components/PlaygroundPanel.tsx';
import type { AdminDashboardState } from './types.ts';

type NavTab =
  | 'overview'
  | 'keys'
  | 'providers'
  | 'audio1000'
  | 'diagnostics'
  | 'playground'
  | 'guide';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Conexões em Tempo Real', icon: Activity },
  { id: 'keys', label: 'Gerador & Chaves de API', icon: KeyRound },
  { id: 'providers', label: 'Backup de IAs Grátis', icon: Layers },
  { id: 'audio1000', label: '1.080+ Estruturas Áudio', icon: AudioLines },
  { id: 'diagnostics', label: 'Diagnóstico & Otimização', icon: Cpu },
  { id: 'playground', label: 'Universal, Foto, GPS & Voz', icon: Mic },
  { id: 'guide', label: 'Como Fazer e Ativar', icon: BookOpen },
];

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    mode: 'claim' | 'login';
    source: 'env' | 'claimed' | 'unclaimed';
  }>({ loaded: false, mode: 'login', source: 'unclaimed' });

  // Session token kept strictly in JS memory
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<AdminDashboardState | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const VAULT_STORAGE_KEY = 'hismiler_keys_vault_v1';
  const wsRef = useRef<WebSocket | null>(null);
  const hasTriedVaultRestoreRef = useRef(false);

  const checkAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/auth-status');
      const data = (await res.json()) as {
        mode: 'claim' | 'login';
        source: 'env' | 'claimed' | 'unclaimed';
      };
      setAuthStatus({
        loaded: true,
        mode: data.mode || 'login',
        source: data.source || 'unclaimed',
      });
    } catch {
      setAuthStatus({ loaded: true, mode: 'login', source: 'unclaimed' });
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  const syncVault = useCallback((nextDashboard: AdminDashboardState) => {
    if (typeof nextDashboard.encryptedVault === 'string') {
      try {
        localStorage.setItem(VAULT_STORAGE_KEY, nextDashboard.encryptedVault);
      } catch {
        // Ignore storage quota errors
      }
    }
  }, []);

  const fetchDashboard = useCallback(async () => {
    if (!adminToken) return;
    try {
      const res = await fetch('/api/admin/dashboard', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.status === 401) {
        hasTriedVaultRestoreRef.current = false;
        setAdminToken(null);
        setDashboard(null);
        return;
      }
      if (!res.ok) {
        setLoadError('Falha ao carregar dados do painel.');
        return;
      }
      const data = (await res.json()) as AdminDashboardState;

      if (!hasTriedVaultRestoreRef.current) {
        hasTriedVaultRestoreRef.current = true;
        let savedVault: string | null = null;
        try {
          savedVault = localStorage.getItem(VAULT_STORAGE_KEY);
        } catch {
          savedVault = null;
        }
        if (data.apiKeys.length === 0 && savedVault) {
          try {
            const restoreRes = await fetch('/api/admin/keys/restore-vault', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${adminToken}`,
              },
              body: JSON.stringify({ encryptedVault: savedVault }),
            });
            if (restoreRes.ok) {
              const restored = (await restoreRes.json()) as {
                restoredCount: number;
                dashboard: AdminDashboardState;
              };
              setDashboard(restored.dashboard);
              syncVault(restored.dashboard);
              setLoadError(null);
              return;
            }
          } catch {
            // Continue with current dashboard state if restore fails
          }
        }
      }

      setDashboard(data);
      syncVault(data);
      setLoadError(null);
    } catch {
      setLoadError('Erro de conexão ao consultar o servidor.');
    }
  }, [adminToken, syncVault]);

  useEffect(() => {
    if (!adminToken) return;
    void fetchDashboard();

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let wsFailures = 0;

    const startHttpFallbackPolling = () => {
      if (pollTimer || cancelled) return;
      pollTimer = setInterval(() => {
        if (!cancelled) void fetchDashboard();
      }, 4000);
    };

    const connectWs = () => {
      if (cancelled || wsFailures >= 2) {
        startHttpFallbackPolling();
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${proto}//${window.location.host}/ws?role=admin&token=${encodeURIComponent(adminToken)}`
      );
      wsRef.current = ws;

      ws.onopen = () => {
        wsFailures = 0;
        if (!cancelled) setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type: string;
            payload?: AdminDashboardState | { dashboard?: AdminDashboardState };
          };
          if (msg.type === 'dashboard:sync' && msg.payload) {
            const nextDash = msg.payload as AdminDashboardState;
            setDashboard(nextDash);
            if (hasTriedVaultRestoreRef.current) {
              syncVault(nextDash);
            }
          } else if (
            msg.type === 'telemetry:event' &&
            msg.payload &&
            'dashboard' in msg.payload &&
            msg.payload.dashboard
          ) {
            setDashboard(msg.payload.dashboard);
            if (hasTriedVaultRestoreRef.current) {
              syncVault(msg.payload.dashboard);
            }
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        wsFailures += 1;
      };

      ws.onclose = () => {
        if (!cancelled) {
          setWsConnected(false);
          wsFailures += 1;
          if (wsFailures >= 2) {
            startHttpFallbackPolling();
          } else {
            reconnectTimer = setTimeout(connectWs, 2500);
          }
        }
      };
    };

    connectWs();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [adminToken, fetchDashboard, syncVault]);

  const handleLockPanel = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    hasTriedVaultRestoreRef.current = false;
    setWsConnected(false);
    setAdminToken(null);
    setDashboard(null);
    void checkAuthStatus();
  };

  if (!authStatus.loaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Inicializando gateway de inteligências...
      </div>
    );
  }

  if (!adminToken) {
    return (
      <AuthGate
        mode={authStatus.mode}
        source={authStatus.source}
        onAuthenticated={(token) => setAdminToken(token)}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const primaryActiveKey =
    dashboard?.apiKeys.find((k) => k.status === 'active')?.key || dashboard?.apiKeys[0]?.key || '';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-20">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            Hismiler AI Mesh
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors text-left whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200">
          <button
            type="button"
            onClick={handleLockPanel}
            className="w-full py-2 px-3 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Bloquear Painel</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white border-r border-slate-200 flex flex-col z-50">
            <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">Hismiler AI Mesh</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Fechar menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-medium rounded-lg text-left cursor-pointer ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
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
                onClick={handleLockPanel}
                className="w-full py-2 px-3 border border-slate-300 text-slate-700 text-xs font-medium rounded-lg flex items-center justify-center gap-2 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Bloquear Painel</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb left, 1 primary action right */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-6 sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Abrir navegação"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-500 truncate">
              <span>Plataforma</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="text-slate-900 font-semibold">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('keys')}
              className="py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Gerar Nova API</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {loadError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800">
              {loadError}
            </div>
          )}

          {!dashboard ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Carregando telemetria e estruturas de inteligência...
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewAndLiveConnections
                  dashboard={dashboard}
                  wsConnected={wsConnected}
                  onNavigate={(tab) => setActiveTab(tab as NavTab)}
                />
              )}
              {activeTab === 'keys' && (
                <ApiGeneratorPanel
                  dashboard={dashboard}
                  adminToken={adminToken}
                  onRefresh={fetchDashboard}
                />
              )}
              {activeTab === 'providers' && (
                <FreeAiBackupCatalog
                  providers={dashboard.providers}
                  adminToken={adminToken}
                  onRefresh={fetchDashboard}
                />
              )}
              {activeTab === 'audio1000' && (
                <AudioStructuresExplorer
                  adminToken={adminToken}
                  activeApiKey={primaryActiveKey}
                />
              )}
              {activeTab === 'diagnostics' && (
                <DiagnosticsOptimizerPanel
                  dashboard={dashboard}
                  adminToken={adminToken}
                  onRefresh={fetchDashboard}
                />
              )}
              {activeTab === 'playground' && (
                <PlaygroundPanel activeApiKey={primaryActiveKey} />
              )}
              {activeTab === 'guide' && <ActivationGuidePanel dashboard={dashboard} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
