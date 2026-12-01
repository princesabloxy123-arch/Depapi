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
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import type { AdminDashboardState, ApiKeyRecord } from './types.ts';
import { decryptLocalKeysVault, encryptLocalKeysVault } from './utils/vaultCrypto.ts';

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
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const LEGACY_VAULT_KEY = 'hismiler_keys_vault_v1';
  const CLIENT_VAULT_KEY = 'hismiler_client_vault_v2';
  const wsRef = useRef<WebSocket | null>(null);
  const adminPasscodeRef = useRef<string>('');
  const vaultKeysRef = useRef<ApiKeyRecord[]>([]);
  const deletedIdsRef = useRef<string[]>([]);
  const observedDashboardRef = useRef<AdminDashboardState | null>(null);
  const vaultLoadedRef = useRef(false);
  const isRestoringRef = useRef(false);
  const hasTriedLegacyRestoreRef = useRef(false);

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

  const persistLocalVault = useCallback(async () => {
    const passcode = adminPasscodeRef.current;
    if (!passcode) return;
    const encrypted = await encryptLocalKeysVault(passcode, {
      keys: vaultKeysRef.current,
      deletedIds: deletedIdsRef.current,
    });
    if (encrypted) {
      try {
        localStorage.setItem(CLIENT_VAULT_KEY, encrypted);
      } catch {
        // Ignore storage quota error
      }
    }
  }, []);

  const mergeAndRehydrateDashboard = useCallback(
    async (incoming: AdminDashboardState, token: string): Promise<AdminDashboardState> => {
      // Ensure encrypted client vault is decrypted once per unlock
      if (!vaultLoadedRef.current && adminPasscodeRef.current) {
        vaultLoadedRef.current = true;
        try {
          const raw = localStorage.getItem(CLIENT_VAULT_KEY);
          if (raw) {
            const unlocked = await decryptLocalKeysVault(adminPasscodeRef.current, raw);
            if (unlocked) {
              vaultKeysRef.current = unlocked.keys.filter((k) => !k.isFixedStandard);
              deletedIdsRef.current = unlocked.deletedIds;
            }
          }
        } catch {
          // Ignore unreadable vault
        }
      }

      const deletedSet = new Set(deletedIdsRef.current);
      const serverKeys = incoming.apiKeys.filter((k) => !k.isFixedStandard && !deletedSet.has(k.id));
      const isEphemeralServerless = incoming.connectionDiagnostics?.persistenceMode === 'ephemeral_tmp';

      // Merge any server keys (e.g. from env REGISTERED_API_KEYS) into local encrypted vault
      let vaultChanged = false;
      for (const sk of serverKeys) {
        const idx = vaultKeysRef.current.findIndex((vk) => vk.id === sk.id || vk.key === sk.key);
        if (idx === -1) {
          vaultKeysRef.current.push(sk);
          vaultChanged = true;
        } else {
          const prev = vaultKeysRef.current[idx];
          const keepHigherUsage =
            isEphemeralServerless && (prev.requestCount || 0) > (sk.requestCount || 0);
          vaultKeysRef.current[idx] = keepHigherUsage
            ? {
                ...prev,
                ...sk,
                requestCount: prev.requestCount,
                bytesIn: Math.max(prev.bytesIn || 0, sk.bytesIn || 0),
                bytesOut: Math.max(prev.bytesOut || 0, sk.bytesOut || 0),
                estimatedTokens: Math.max(prev.estimatedTokens || 0, sk.estimatedTokens || 0),
                errorCount: Math.max(prev.errorCount || 0, sk.errorCount || 0),
                cacheHits: Math.max(prev.cacheHits || 0, sk.cacheHits || 0),
                failovers: Math.max(prev.failovers || 0, sk.failovers || 0),
                avgLatencyMs: prev.avgLatencyMs || sk.avgLatencyMs,
                lastUsedAt: prev.lastUsedAt || sk.lastUsedAt,
                usageBreakdown: prev.usageBreakdown || sk.usageBreakdown,
              }
            : { ...prev, ...sk };
          vaultChanged = true;
        }
      }

      // Check if any local fixed keys are missing on this serverless instance
      const missingOnServer = vaultKeysRef.current.filter(
        (vk) =>
          !deletedSet.has(vk.id) &&
          !serverKeys.some((sk) => sk.id === vk.id || sk.key === vk.key)
      );

      if (missingOnServer.length > 0 && !isRestoringRef.current) {
        isRestoringRef.current = true;
        try {
          const restoreRes = await fetch('/api/admin/keys/restore-keys', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ keys: missingOnServer }),
          });
          if (restoreRes.ok) {
            const restored = (await restoreRes.json()) as {
              restoredCount: number;
              dashboard: AdminDashboardState;
            };
            if (restored.dashboard?.apiKeys) {
              if (vaultChanged) {
                void persistLocalVault();
              }
              return {
                ...restored.dashboard,
                apiKeys: restored.dashboard.apiKeys.filter((k) => !deletedSet.has(k.id)),
              };
            }
          }
        } catch {
          // Fall through and keep missingOnServer visible on screen
        } finally {
          isRestoringRef.current = false;
        }
      }

      // Legacy v1 vault migration (only if no keys yet)
      if (
        serverKeys.length === 0 &&
        vaultKeysRef.current.length === 0 &&
        !hasTriedLegacyRestoreRef.current
      ) {
        hasTriedLegacyRestoreRef.current = true;
        try {
          const legacyRaw = localStorage.getItem(LEGACY_VAULT_KEY);
          if (legacyRaw) {
            const legacyRes = await fetch('/api/admin/keys/restore-vault', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ encryptedVault: legacyRaw }),
            });
            if (legacyRes.ok) {
              const restored = (await legacyRes.json()) as {
                restoredCount: number;
                dashboard: AdminDashboardState;
              };
              vaultKeysRef.current = restored.dashboard.apiKeys.filter(
                (k) => !k.isFixedStandard && !deletedSet.has(k.id)
              );
              await persistLocalVault();
              return restored.dashboard;
            }
          }
        } catch {
          // Ignore legacy migration failure
        }
      }

      if (vaultChanged) {
        await persistLocalVault();
      }

      // Never hide saved keys from UI even if server instance momentarily returned []
      const mergedDisplayKeys = [...serverKeys, ...missingOnServer].map((k) => {
        const cached = vaultKeysRef.current.find((vk) => vk.id === k.id);
        return cached && isEphemeralServerless && (cached.requestCount || 0) > (k.requestCount || 0)
          ? cached
          : k;
      });

      // On ephemeral multi-instance Vercel without shared Redis/KV, preserve previously seen logs/sites across polls
      const prevObs = observedDashboardRef.current;
      let mergedLogs = incoming.telemetryLogs;
      let mergedSites = incoming.connectedSites;
      let mergedUsers = incoming.activeUsers;
      let mergedAppConsumption = incoming.connectionDiagnostics?.appConsumption || [];

      if (isEphemeralServerless && prevObs) {
        const logMap = new Map(prevObs.telemetryLogs.map((l) => [l.id, l]));
        for (const l of incoming.telemetryLogs) logMap.set(l.id, l);
        mergedLogs = Array.from(logMap.values())
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
          .slice(0, 250);

        const siteMap = new Map(
          prevObs.connectedSites.map((s) => [`${s.siteUrl}::${s.projectName}`, s])
        );
        for (const s of incoming.connectedSites) {
          const key = `${s.siteUrl}::${s.projectName}`;
          const prev = siteMap.get(key);
          if (!prev || s.totalRequests >= prev.totalRequests || s.lastSeenAt > prev.lastSeenAt) {
            siteMap.set(key, s);
          }
        }
        mergedSites = Array.from(siteMap.values()).sort((a, b) =>
          b.lastSeenAt.localeCompare(a.lastSeenAt)
        );

        const userMap = new Map(
          prevObs.activeUsers.map((u) => [`${u.userId}::${u.siteUrl}`, u])
        );
        for (const u of incoming.activeUsers) userMap.set(`${u.userId}::${u.siteUrl}`, u);
        mergedUsers = Array.from(userMap.values()).sort((a, b) =>
          b.lastSeenAt.localeCompare(a.lastSeenAt)
        );

        const appMap = new Map(
          (prevObs.connectionDiagnostics?.appConsumption || []).map((a) => [
            `${a.siteUrl}::${a.projectName}`,
            a,
          ])
        );
        for (const a of mergedAppConsumption) {
          const k = `${a.siteUrl}::${a.projectName}`;
          const prev = appMap.get(k);
          if (!prev || a.totalRequests >= prev.totalRequests || a.lastSeenAt > prev.lastSeenAt) {
            appMap.set(k, a);
          }
        }
        mergedAppConsumption = Array.from(appMap.values()).sort(
          (a, b) => b.totalRequests - a.totalRequests
        );
      }

      const finalState: AdminDashboardState = {
        ...incoming,
        apiKeys: mergedDisplayKeys,
        connectedSites: mergedSites,
        activeUsers: mergedUsers,
        telemetryLogs: mergedLogs,
        connectionDiagnostics: incoming.connectionDiagnostics
          ? {
              ...incoming.connectionDiagnostics,
              appConsumption: mergedAppConsumption,
            }
          : incoming.connectionDiagnostics,
      };
      observedDashboardRef.current = finalState;
      return finalState;
    },
    [persistLocalVault]
  );

  const fetchDashboard = useCallback(async () => {
    if (!adminToken) return;
    try {
      const res = await fetch('/api/admin/dashboard', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.status === 401) {
        adminPasscodeRef.current = '';
        vaultLoadedRef.current = false;
        setAdminToken(null);
        setDashboard(null);
        return;
      }
      if (!res.ok) {
        setLoadError('Falha ao carregar dados do painel.');
        return;
      }
      const data = (await res.json()) as AdminDashboardState;
      const merged = await mergeAndRehydrateDashboard(data, adminToken);
      setDashboard(merged);
      setLastSyncedAt(new Date().toISOString());
      setLoadError(null);
    } catch {
      setLoadError('Erro de conexão ao consultar o servidor.');
    }
  }, [adminToken, mergeAndRehydrateDashboard]);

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
      }, 2500);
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
            void mergeAndRehydrateDashboard(nextDash, adminToken).then((merged) => {
              if (!cancelled) {
                setDashboard(merged);
                setLastSyncedAt(new Date().toISOString());
              }
            });
          } else if (
            msg.type === 'telemetry:event' &&
            msg.payload &&
            'dashboard' in msg.payload &&
            msg.payload.dashboard
          ) {
            const nextDash = msg.payload.dashboard;
            void mergeAndRehydrateDashboard(nextDash, adminToken).then((merged) => {
              if (!cancelled) {
                setDashboard(merged);
                setLastSyncedAt(new Date().toISOString());
              }
            });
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
  }, [adminToken, fetchDashboard, mergeAndRehydrateDashboard]);

  const handleAuthenticated = async (token: string, passcode: string) => {
    adminPasscodeRef.current = passcode;
    vaultLoadedRef.current = false;
    hasTriedLegacyRestoreRef.current = false;
    try {
      const raw = localStorage.getItem(CLIENT_VAULT_KEY);
      if (raw) {
        const unlocked = await decryptLocalKeysVault(passcode, raw);
        if (unlocked) {
          vaultKeysRef.current = unlocked.keys.filter((k) => !k.isFixedStandard);
          deletedIdsRef.current = unlocked.deletedIds;
        }
      }
      vaultLoadedRef.current = true;
    } catch {
      vaultLoadedRef.current = true;
    }
    setAdminToken(token);
  };

  const handleKeyCreated = async (key: ApiKeyRecord) => {
    deletedIdsRef.current = deletedIdsRef.current.filter((id) => id !== key.id);
    if (!vaultKeysRef.current.some((k) => k.id === key.id || k.key === key.key)) {
      vaultKeysRef.current = [key, ...vaultKeysRef.current];
    }
    await persistLocalVault();
  };

  const handleKeyUpdated = async (key: ApiKeyRecord) => {
    const idx = vaultKeysRef.current.findIndex((k) => k.id === key.id);
    if (idx !== -1) {
      vaultKeysRef.current[idx] = key;
    } else {
      vaultKeysRef.current = [key, ...vaultKeysRef.current];
    }
    await persistLocalVault();
  };

  const handleKeyDeleted = async (id: string) => {
    vaultKeysRef.current = vaultKeysRef.current.filter((k) => k.id !== id);
    if (!deletedIdsRef.current.includes(id)) {
      deletedIdsRef.current.push(id);
    }
    await persistLocalVault();
  };

  const handleLockPanel = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    adminPasscodeRef.current = '';
    vaultLoadedRef.current = false;
    vaultKeysRef.current = [];
    deletedIdsRef.current = [];
    observedDashboardRef.current = null;
    setLastSyncedAt(null);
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
      <>
        <AuthGate
          mode={authStatus.mode}
          source={authStatus.source}
          onAuthenticated={handleAuthenticated}
        />
        <OfflineIndicator />
      </>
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

        <div className="p-4 border-t border-slate-200 space-y-2">
          <PWAInstallButton />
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
            <div className="p-3 border-t border-slate-200 space-y-2">
              <PWAInstallButton />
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
                  adminToken={adminToken}
                  wsConnected={wsConnected}
                  lastSyncedAt={lastSyncedAt}
                  onRefresh={fetchDashboard}
                  onNavigate={(tab) => setActiveTab(tab as NavTab)}
                />
              )}
              {activeTab === 'keys' && (
                <ApiGeneratorPanel
                  dashboard={dashboard}
                  adminToken={adminToken}
                  onRefresh={fetchDashboard}
                  onKeyCreated={handleKeyCreated}
                  onKeyUpdated={handleKeyUpdated}
                  onKeyDeleted={handleKeyDeleted}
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
      <OfflineIndicator />
    </div>
  );
}
