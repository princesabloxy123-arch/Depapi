import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  MapPin,
  PlugZap,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  AdminDashboardState,
  ConnectionChannel,
  CustomApiSweepMode,
  TelemetryLog,
} from '../types.ts';

interface OverviewAndLiveConnectionsProps {
  dashboard: AdminDashboardState;
  adminToken: string;
  wsConnected: boolean;
  lastSyncedAt?: string | null;
  onRefresh: () => Promise<void>;
  onNavigate: (tab: string) => void;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatTimeAgo(iso: string | null): string {
  if (!iso) return 'nunca';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return 'agora';
  if (diffSec < 60) return `${diffSec}s atrás`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m atrás`;
  return `${Math.floor(min / 60)}h atrás`;
}

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function channelLabel(ch?: ConnectionChannel): string {
  if (ch === 'robot_link') return 'Link do Robô';
  if (ch === 'custom_api') return 'API Custom';
  if (ch === 'websocket') return 'WebSocket';
  if (ch === 'playground') return 'Laboratório';
  return 'Endpoint Fixo';
}

interface SweepResponse {
  ok?: boolean;
  text?: string;
  providerUsed?: string;
  latencyMs?: number;
  enginesQueried?: string[];
  sweptLinks?: string[];
  customApisSwept?: Array<{
    id: string;
    name: string;
    slug: string;
    endpointUrl: string;
    externalResponse?: { ok: boolean; status: number; preview: string } | null;
  }>;
  photos?: Array<{ title: string; imageUrl: string; sourcePage: string }>;
  videos?: Array<{ title: string; videoUrl: string; sourcePage: string }>;
  gpsLocations?: Array<{ title: string; uri: string }>;
  searchSources?: Array<{ title: string; uri: string }>;
  message?: string;
}

export const OverviewAndLiveConnections: React.FC<OverviewAndLiveConnectionsProps> = ({
  dashboard,
  adminToken,
  wsConnected,
  lastSyncedAt,
  onRefresh,
  onNavigate,
}) => {
  const activeKeys = dashboard.apiKeys.filter((k) => k.status === 'active');
  const [selectedKeySecret, setSelectedKeySecret] = useState<string>(
    activeKeys[0]?.key || dashboard.apiKeys[0]?.key || ''
  );
  const [testSiteUrl, setTestSiteUrl] = useState('https://loja-exemplo.com.br');
  const [testProjectName, setTestProjectName] = useState('Site Externo Vercel');
  const [testUserId, setTestUserId] = useState('visitante-externo-01');
  const [pingResult, setPingResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testingHttp, setTestingHttp] = useState(false);
  const [refreshingNow, setRefreshingNow] = useState(false);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [testingAllKeys, setTestingAllKeys] = useState(false);
  const [keyDiagResults, setKeyDiagResults] = useState<
    Record<
      string,
      {
        ok: boolean;
        latencyMs: number;
        summary: string;
        checkedAt: string;
      }
    >
  >({});

  // Filters for detailed live calls inspector
  const [searchFilter, setSearchFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | ConnectionChannel>('all');
  const [keyFilterId, setKeyFilterId] = useState<string>('all');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  // Universal Search Sweeper (Links + Custom APIs)
  const [sweepQuery, setSweepQuery] = useState(
    'Praia de Copacabana Rio de Janeiro rotas, fotos, vídeos e previsão'
  );
  const [sweeping, setSweeping] = useState(false);
  const [sweepResult, setSweepResult] = useState<SweepResponse | null>(null);

  // Custom API Creator
  const [customName, setCustomName] = useState('');
  const [customSlug, setCustomSlug] = useState('');
  const [customMode, setCustomMode] = useState<CustomApiSweepMode>('sweep_all');
  const [customExternalUrl, setCustomExternalUrl] = useState('');
  const [customLinkedKeyId, setCustomLinkedKeyId] = useState('any');
  const [creatingCustom, setCreatingCustom] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const clientWsRef = useRef<WebSocket | null>(null);
  const [clientWsActive, setClientWsActive] = useState(false);

  useEffect(() => {
    if (!selectedKeySecret && activeKeys[0]?.key) {
      setSelectedKeySecret(activeKeys[0].key);
    }
  }, [activeKeys, selectedKeySecret]);

  useEffect(() => {
    return () => {
      if (clientWsRef.current) {
        clientWsRef.current.close();
      }
    };
  }, []);

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleTestHttpConnection = async () => {
    if (!selectedKeySecret) {
      setPingResult({ ok: false, message: 'Gere ou ative uma chave API antes de testar.' });
      return;
    }
    setTestingHttp(true);
    setPingResult(null);
    const t0 = performance.now();
    try {
      const res = await fetch('/api/v1/ping', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': selectedKeySecret,
          'x-project-name': testProjectName,
          'x-site-url': testSiteUrl,
          'x-user-id': testUserId,
        },
        body: JSON.stringify({
          projectName: testProjectName,
          siteUrl: testSiteUrl,
          userId: testUserId,
        }),
      });
      const data = (await res.json()) as {
        connected?: boolean;
        message?: string;
      };
      const ms = Math.round(performance.now() - t0);
      if (res.ok && data.connected) {
        setPingResult({
          ok: true,
          message: `Conexão HTTP confirmada (${ms}ms). Projeto "${testProjectName}" registrado ao vivo.`,
        });
        await onRefresh();
      } else {
        setPingResult({
          ok: false,
          message: data.message || `Falha na conexão (HTTP ${res.status}).`,
        });
      }
    } catch {
      setPingResult({ ok: false, message: 'Erro de rede ao tentar alcançar o gateway.' });
    } finally {
      setTestingHttp(false);
    }
  };

  const handleTestCustomAiSiteConnection = async () => {
    if (!selectedKeySecret) {
      setPingResult({ ok: false, message: 'Gere ou ative uma chave API antes de testar.' });
      return;
    }
    setTestingHttp(true);
    setPingResult(null);
    const t0 = performance.now();
    try {
      const res = await fetch('/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${selectedKeySecret}`,
          'x-project-name': testProjectName,
          'x-site-url': testSiteUrl,
          'x-user-id': testUserId,
        },
        body: JSON.stringify({
          model: 'gemini-4-hydrogen',
          messages: [
            {
              role: 'user',
              content: `Teste de conexão externa do site ${testSiteUrl} usando CUSTOM_AI_API_URL`,
            },
          ],
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        choices?: Array<{ message?: { content?: string } }>;
        message?: string;
      };
      const ms = Math.round(performance.now() - t0);
      if (res.ok && data.choices?.[0]?.message?.content) {
        setPingResult({
          ok: true,
          message: `Chamada estilo CUSTOM_AI_API_URL confirmada (${ms}ms). Já aparece abaixo em Quem Está Conectado e Chamados Detalhados.`,
        });
        await onRefresh();
      } else {
        setPingResult({
          ok: false,
          message: data.message || `Falha (HTTP ${res.status}).`,
        });
      }
    } catch {
      setPingResult({ ok: false, message: 'Erro de rede ao simular site externo.' });
    } finally {
      setTestingHttp(false);
    }
  };

  const handleToggleLiveWebSocketClient = () => {
    if (clientWsActive && clientWsRef.current) {
      clientWsRef.current.close();
      clientWsRef.current = null;
      setClientWsActive(false);
      return;
    }

    if (!selectedKeySecret) {
      setPingResult({ ok: false, message: 'Selecione uma chave API ativa para conectar.' });
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws?role=client&apiKey=${encodeURIComponent(
      selectedKeySecret
    )}&project=${encodeURIComponent(testProjectName)}&site=${encodeURIComponent(
      testSiteUrl
    )}&user=${encodeURIComponent(testUserId)}`;

    const ws = new WebSocket(wsUrl);
    clientWsRef.current = ws;

    ws.onopen = () => {
      setClientWsActive(true);
      setPingResult({
        ok: true,
        message: `WebSocket aberto ao vivo para "${testSiteUrl}" como "${testUserId}".`,
      });
    };

    ws.onclose = (ev) => {
      setClientWsActive(false);
      clientWsRef.current = null;
      if (ev.code === 4003) {
        setPingResult({
          ok: false,
          message: 'WebSocket recusado: chave API inválida ou bloqueada.',
        });
      }
    };
  };

  const handleRunUniversalSweep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sweepQuery.trim() || !selectedKeySecret) return;
    setSweeping(true);
    setSweepResult(null);
    try {
      const res = await fetch('/api/v1/sweep', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': selectedKeySecret,
          'x-project-name': testProjectName || 'Varredor Hismiler',
          'x-site-url': testSiteUrl || window.location.origin,
          'x-user-id': testUserId || 'admin-sweeper',
        },
        body: JSON.stringify({
          query: sweepQuery.trim(),
          includeCustomApis: true,
          includeAudio: false,
          speakerBoost: true,
        }),
      });
      const json = (await res.json()) as SweepResponse;
      setSweepResult(json);
      await onRefresh();
    } catch {
      setSweepResult({ ok: false, message: 'Falha ao executar varredura nos links.' });
    } finally {
      setSweeping(false);
    }
  };

  const handleCreateCustomApi = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomError(null);
    if (!customName.trim()) {
      setCustomError('Informe um nome para a API Custom.');
      return;
    }
    setCreatingCustom(true);
    try {
      const res = await fetch('/api/admin/custom-apis', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: customName.trim(),
          slug: (customSlug.trim() || customName.trim())
            .toLowerCase()
            .replace(/[^a-z0-9-_]/g, '-'),
          sweepMode: customMode,
          linkedKeyId: customLinkedKeyId,
          externalTargetUrl: customExternalUrl.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { message?: string };
      if (!res.ok) {
        setCustomError(data.message || 'Erro ao criar API Custom.');
        return;
      }
      setCustomName('');
      setCustomSlug('');
      setCustomExternalUrl('');
      await onRefresh();
    } catch {
      setCustomError('Erro de rede ao salvar API Custom.');
    } finally {
      setCreatingCustom(false);
    }
  };

  const handleToggleCustomApiStatus = async (id: string, nextStatus: 'active' | 'paused') => {
    await fetch(`/api/admin/custom-apis/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: nextStatus }),
    });
    await onRefresh();
  };

  const handleDeleteCustomApi = async (id: string) => {
    await fetch(`/api/admin/custom-apis/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    await onRefresh();
  };

  const connectedSitesCount = dashboard.connectedSites.filter((s) => s.status === 'connected').length;
  const totalActiveUsers = dashboard.activeUsers.length;
  const totalKeyRequests = dashboard.apiKeys.reduce((acc, k) => acc + (k.requestCount || 0), 0);
  const totalKeyTokens = dashboard.apiKeys.reduce((acc, k) => acc + (k.estimatedTokens || 0), 0);
  const totalKeyBytes = dashboard.apiKeys.reduce(
    (acc, k) => acc + (k.bytesIn || 0) + (k.bytesOut || 0),
    0
  );

  const filteredLogs = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return dashboard.telemetryLogs.filter((log) => {
      if (channelFilter !== 'all' && (log.connectionChannel || 'fixed_endpoint') !== channelFilter) {
        return false;
      }
      if (keyFilterId !== 'all' && log.apiKeyId !== keyFilterId) {
        return false;
      }
      if (!q) return true;
      return (
        log.projectName.toLowerCase().includes(q) ||
        log.siteUrl.toLowerCase().includes(q) ||
        log.userId.toLowerCase().includes(q) ||
        log.apiKeyName.toLowerCase().includes(q) ||
        log.endpoint.toLowerCase().includes(q) ||
        (log.queryPreview || '').toLowerCase().includes(q) ||
        (log.clientIp || '').toLowerCase().includes(q) ||
        (log.platformLabel || '').toLowerCase().includes(q) ||
        log.message.toLowerCase().includes(q)
      );
    });
  }, [dashboard.telemetryLogs, searchFilter, channelFilter, keyFilterId]);

  const toggleLogDetails = (log: TelemetryLog) => {
    setExpandedLogId((prev) => (prev === log.id ? null : log.id));
  };

  const handleManualRefresh = async () => {
    setRefreshingNow(true);
    try {
      await onRefresh();
    } finally {
      setRefreshingNow(false);
    }
  };

  const runBasicKeyDiagnostic = async (
    keyItem: { id: string; name: string; key: string; targetProject: string; targetSiteUrl: string },
    skipRefresh = false
  ) => {
    setTestingKeyId(keyItem.id);
    const t0 = performance.now();
    try {
      const headers = {
        Authorization: `Bearer ${keyItem.key}`,
        'x-project-name': keyItem.targetProject || 'Diagnóstico Painel',
        'x-site-url': keyItem.targetSiteUrl || window.location.origin,
      };
      const [diagRes, modelsRes] = await Promise.all([
        fetch('/api/v1/diagnose', { headers }),
        fetch('/v1/models', { headers }),
      ]);
      const diagJson = (await diagRes.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        motores?: { onlineAgora?: number };
      };
      const modelsJson = (await modelsRes.json().catch(() => ({}))) as {
        data?: unknown[];
      };
      const ms = Math.max(1, Math.round(performance.now() - t0));

      if (diagRes.ok && diagJson.ok && modelsRes.ok && Array.isArray(modelsJson.data)) {
        const motores = diagJson.motores?.onlineAgora ?? modelsJson.data.length;
        setKeyDiagResults((prev) => ({
          ...prev,
          [keyItem.id]: {
            ok: true,
            latencyMs: ms,
            summary: `Funcionando: Chave aceita · Rota /v1/models OK · ${motores} motores online (${ms} ms)`,
            checkedAt: new Date().toISOString(),
          },
        }));
      } else {
        setKeyDiagResults((prev) => ({
          ...prev,
          [keyItem.id]: {
            ok: false,
            latencyMs: ms,
            summary:
              diagJson.message || `Falha no teste (HTTP ${diagRes.status}/${modelsRes.status})`,
            checkedAt: new Date().toISOString(),
          },
        }));
      }
      if (!skipRefresh) {
        await onRefresh();
      }
    } catch {
      const ms = Math.max(1, Math.round(performance.now() - t0));
      setKeyDiagResults((prev) => ({
        ...prev,
        [keyItem.id]: {
          ok: false,
          latencyMs: ms,
          summary: 'Erro de rede ao testar esta chave no gateway.',
          checkedAt: new Date().toISOString(),
        },
      }));
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleTestAllGeneratedKeys = async () => {
    if (dashboard.apiKeys.length === 0) return;
    setTestingAllKeys(true);
    try {
      for (const k of dashboard.apiKeys) {
        await runBasicKeyDiagnostic(k, true);
      }
      await onRefresh();
    } finally {
      setTestingAllKeys(false);
    }
  };

  const connDiag = dashboard.connectionDiagnostics;
  const appConsumption = connDiag?.appConsumption || [];

  return (
    <div className="space-y-8">
      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-2">
            <span>Sites &amp; Plataformas Ligadas</span>
            <Globe className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {connectedSitesCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {dashboard.connectedSites.length} registradas · {dashboard.customApis.length} APIs Custom
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-2">
            <span>Pessoas Usando Agora</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {totalActiveUsers}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {dashboard.diagnostics.wsExternalClients} WebSocket · {dashboard.diagnostics.wsAdminClients} admin
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-2">
            <span>Consumo das APIs Geradas</span>
            <Activity className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {totalKeyRequests > 0 ? totalKeyRequests : dashboard.diagnostics.totalRequests}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {totalKeyTokens.toLocaleString('pt-BR')} tokens · {formatBytes(totalKeyBytes)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-2">
            <span>Escudo Anti-Cota &amp; Cache</span>
            <Radio className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {dashboard.diagnostics.failoversExecuted}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {dashboard.diagnostics.cacheHits} cache hits · {dashboard.diagnostics.avgLatencyMs} ms média
          </div>
        </div>
      </div>

      {/* Simple 1-Click Diagnostic Analysis for Each Generated API */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Análise Básica das Suas APIs Geradas (Teste em 1 Clique)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Teste direto e simples de cada chave gerada sem precisar configurar banco externo.
            </p>
          </div>
          {dashboard.apiKeys.length > 0 && (
            <button
              type="button"
              onClick={handleTestAllGeneratedKeys}
              disabled={testingAllKeys || Boolean(testingKeyId)}
              className="py-1.5 px-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <PlugZap className="w-3.5 h-3.5" />
              <span>{testingAllKeys ? 'Testando Todas...' : 'Testar Todas as APIs'}</span>
            </button>
          )}
        </div>

        {dashboard.apiKeys.length === 0 ? (
          <div className="px-6 py-6 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <span>Nenhuma API gerada ainda. Crie sua primeira chave para testar e acompanhar o uso.</span>
            <button
              type="button"
              onClick={() => onNavigate('keys')}
              className="py-1.5 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Gerar Nova API
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {dashboard.apiKeys.map((k) => {
              const diagRes = keyDiagResults[k.id];
              const isBusy = testingKeyId === k.id || testingAllKeys;
              const quickLink = `${window.location.origin}/api/v1/diagnose?apiKey=${encodeURIComponent(
                k.key
              )}`;
              return (
                <div key={k.id} className="px-6 py-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{k.name}</span>
                        <span
                          className={`text-[11px] font-medium ${
                            k.status === 'active'
                              ? 'text-emerald-700'
                              : k.status === 'paused'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }`}
                        >
                          {k.status === 'active'
                            ? '· Ativa e Pronta'
                            : k.status === 'paused'
                              ? '· Pausada'
                              : '· Revogada'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        {k.keyPreview} · {k.requestCount} chamada(s) · {k.errorCount ?? 0} erro(s) ·{' '}
                        {k.avgLatencyMs ?? 0} ms média
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void runBasicKeyDiagnostic(k)}
                        disabled={isBusy}
                        className="py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <PlugZap className="w-3.5 h-3.5" />
                        <span>{testingKeyId === k.id ? 'Testando...' : 'Testar API Agora'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyText(quickLink, `diag-link-${k.id}`)}
                        className="py-1.5 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {copiedId === `diag-link-${k.id}` ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Link Copiado</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copiar Link Teste</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {diagRes && (
                    <div
                      className={`px-3 py-2 rounded-lg border text-xs ${
                        diagRes.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-900'
                      }`}
                    >
                      <span className="font-semibold">{diagRes.ok ? 'OK — ' : 'Atenção — '}</span>
                      <span>{diagRes.summary}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* API Connection Diagnostics + Vercel Readiness */}
      {connDiag && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Diagnóstico da Conexão com Nossa API (Tempo Real &amp; Vercel)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Ambiente:{' '}
                <span className="font-medium text-slate-800">{connDiag.persistenceLabel}</span>
                {lastSyncedAt && (
                  <>
                    {' '}
                    · Atualizado às{' '}
                    <span className="font-mono tabular-nums">{formatClock(lastSyncedAt)}</span>
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={refreshingNow}
                className="py-1.5 px-3 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingNow ? 'animate-spin' : ''}`} />
                <span>{refreshingNow ? 'Atualizando...' : 'Atualizar Agora'}</span>
              </button>
            </div>
          </div>

          <div className="p-6 space-y-5">
            {connDiag.persistenceWarning && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 leading-relaxed">
                <span className="font-semibold">Dica Vercel: </span>
                {connDiag.persistenceWarning}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 divide-y md:divide-y-0 md:divide-x divide-slate-200">
              <div className="space-y-2 pt-2 md:pt-0">
                <div className="text-xs font-semibold text-slate-900">
                  Saúde de Chamadas Externas
                </div>
                <div className="space-y-1 text-xs text-slate-600 font-mono tabular-nums">
                  <div className="flex justify-between">
                    <span>Taxa de Sucesso:</span>
                    <span className="font-semibold text-slate-900">
                      {connDiag.summary.successRatePct}% ({connDiag.summary.successCalls}/
                      {connDiag.summary.totalCalls})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Chamadas Rejeitadas:</span>
                    <span
                      className={
                        connDiag.summary.rejectedCalls > 0
                          ? 'font-semibold text-red-700'
                          : 'text-slate-700'
                      }
                    >
                      {connDiag.summary.rejectedCalls}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Último Chamado OK:</span>
                    <span className="truncate text-slate-800">
                      {connDiag.summary.lastExternalCallAt
                        ? formatTimeAgo(connDiag.summary.lastExternalCallAt)
                        : 'aguardando'}
                    </span>
                  </div>
                </div>
                {connDiag.summary.lastExternalSite && (
                  <div className="text-[11px] text-slate-500 truncate">
                    Último site: {connDiag.summary.lastExternalSite}
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-4 md:pt-0 md:pl-6">
                <div className="text-xs font-semibold text-slate-900">
                  Variáveis &amp; Chaves no Servidor
                </div>
                <div className="space-y-1 text-xs text-slate-600">
                  <div className="flex justify-between">
                    <span>GEMINI_API_KEY:</span>
                    <span
                      className={
                        connDiag.envChecks.geminiApiKeyConfigured
                          ? 'text-emerald-700 font-medium'
                          : 'text-amber-700 font-medium'
                      }
                    >
                      {connDiag.envChecks.geminiApiKeyConfigured ? 'Configurada' : 'Usando Backup Grátis'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>SESSION_SECRET Estável:</span>
                    <span
                      className={
                        connDiag.envChecks.sessionSecretStable
                          ? 'text-emerald-700 font-medium'
                          : 'text-amber-700 font-medium'
                      }
                    >
                      {connDiag.envChecks.sessionSecretStable
                        ? 'Sim (Multisite OK)'
                        : 'Efêmero (Defina na Vercel)'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Redis / KV Compartilhado:</span>
                    <span
                      className={
                        connDiag.envChecks.sharedStoreConnected
                          ? 'text-emerald-700 font-medium'
                          : 'text-slate-600'
                      }
                    >
                      {connDiag.envChecks.sharedStoreConnected
                        ? 'Sincronizado'
                        : connDiag.runtimeEnvironment === 'vercel_serverless'
                          ? 'Não conectado'
                          : 'Modo Node Local'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Chaves no Env (Vercel):</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {connDiag.envChecks.registeredKeysEnvCount}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-4 md:pt-0 md:pl-6">
                <div className="text-xs font-semibold text-slate-900">
                  Autenticação &amp; Rotas Aceitas
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Sites externos usando <span className="font-mono">CUSTOM_AI_API_URL</span>,{' '}
                  <span className="font-mono">CUSTOM_AI_API_KEY</span> ou{' '}
                  <span className="font-mono">AI_API_KEY</span> podem chamar{' '}
                  <span className="font-mono">/api/v1</span>,{' '}
                  <span className="font-mono">/api/v1/chat/completions</span>,{' '}
                  <span className="font-mono">/v1/chat/completions</span>,{' '}
                  <span className="font-mono">/api/v1/universal</span> ou{' '}
                  <span className="font-mono">/api/v1/robot</span>.
                </p>
                <div className="text-[11px] font-mono text-slate-500">
                  Headers: Authorization Bearer · x-api-key · x-custom-api-key · api-key
                </div>
              </div>
            </div>

            {connDiag.summary.lastRejectedReason && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
                <span className="font-semibold">Última Tentativa Rejeitada: </span>
                <span className="font-mono">{connDiag.summary.lastRejectedEndpoint}</span> —{' '}
                {connDiag.summary.lastRejectedReason} (
                {formatTimeAgo(connDiag.summary.lastRejectedCallAt)})
              </div>
            )}
          </div>
        </section>
      )}

      {/* Detailed App / Site Consumption Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Consumo Detalhado por App / Site Conectado
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Detalhamento por aplicativo externo: requisições aceitas vs erros, consumo por
              modalidade (Chat/Custom, Robô, Universal, Busca, GPS, Foto, Vídeo, Áudio), endpoints e
              tráfego de entrada/saída.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {appConsumption.length} app(s) registrado(s)
          </span>
        </div>

        {appConsumption.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500">
            Nenhum consumo externo detalhado registrado ainda. Assim que seu site enviar uma
            chamada para <span className="font-mono">/api/v1</span> ou{' '}
            <span className="font-mono">/api/v1/chat/completions</span>, os dados por app e rota
            aparecerão aqui.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">App / Site Externo</th>
                  <th className="py-2.5 px-4 text-right">Chamadas (OK / Erro)</th>
                  <th className="py-2.5 px-4">Consumo por Modalidade</th>
                  <th className="py-2.5 px-4">Rotas Acessadas</th>
                  <th className="py-2.5 px-4 text-right">Tokens &amp; Tráfego (In/Out)</th>
                  <th className="py-2.5 px-6 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {appConsumption.map((app) => {
                  const mb = app.modalityBreakdown;
                  return (
                    <tr key={app.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6">
                        <div className="font-semibold text-slate-900">{app.projectName}</div>
                        <div className="font-mono text-[11px] text-slate-600 truncate max-w-[230px]">
                          {isSafeHttpUrl(app.siteUrl) ? (
                            <a
                              href={app.siteUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:underline inline-flex items-center gap-1"
                            >
                              <span className="truncate max-w-[200px]">{app.siteUrl}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            app.siteUrl
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                          {app.apiKeyName} · {app.lastPlatformLabel} · IP {app.lastClientIp}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">{app.totalRequests} req</div>
                        <div className="text-[11px] text-slate-500">
                          <span className="text-emerald-700">{app.successRequests} OK</span> ·{' '}
                          <span className={app.errorRequests > 0 ? 'text-red-600' : 'text-slate-400'}>
                            {app.errorRequests} erro
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                        Chat/Custom {mb.custom} · Robô {mb.robot} · Univ {mb.universal} · Busca{' '}
                        {mb.search} · GPS {mb.gps} · Foto {mb.photo} · Vídeo {mb.video} · Áudio{' '}
                        {mb.audio}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-700 max-w-[220px]">
                        {app.endpointsUsed.slice(0, 3).map((e) => (
                          <div key={e.endpoint} className="truncate">
                            {e.endpoint} ({e.count})
                          </div>
                        ))}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="text-slate-900">
                          {app.estimatedTokens.toLocaleString('pt-BR')} tok
                        </div>
                        <div className="text-[11px] text-slate-500">
                          In {formatBytes(app.bytesIn)} · Out {formatBytes(app.bytesOut)}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {app.avgLatencyMs} ms · {formatTimeAgo(app.lastSeenAt)}
                        </div>
                      </td>
                      <td className="py-3 px-6 text-right">
                        <button
                          type="button"
                          onClick={() => setSearchFilter(app.siteUrl)}
                          className="py-1 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                        >
                          Filtrar Chamados
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Per-Generated-Key Real Consumption */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Consumo Real por Chave API Gerada
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Veja exatamente qual chave gerada está sendo consumida, quantas chamadas fez por cada
              IA (Robô, Busca, GPS, Foto, Vídeo, Áudio, Custom) e quais sites estão ligados nela.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('keys')}
            className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Gerar / Gerenciar Chaves
          </button>
        </div>

        {dashboard.apiKeys.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500">
            Nenhuma chave API gerada ainda. Gere sua primeira chave para acompanhar o consumo real aqui.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Chave Gerada</th>
                  <th className="py-2.5 px-4">Sites Ligados Nela</th>
                  <th className="py-2.5 px-4 text-right">Chamadas</th>
                  <th className="py-2.5 px-4">Consumo por Canal</th>
                  <th className="py-2.5 px-4 text-right">Tokens / Tráfego</th>
                  <th className="py-2.5 px-4 text-right">Último Uso</th>
                  <th className="py-2.5 px-6 text-right">Inspecionar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {dashboard.apiKeys.map((k) => {
                  const linkedSites = dashboard.connectedSites.filter((s) => s.apiKeyId === k.id);
                  const bd = k.usageBreakdown;
                  const totalBytes = (k.bytesIn || 0) + (k.bytesOut || 0);
                  const isFiltered = keyFilterId === k.id;
                  return (
                    <tr key={k.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6">
                        <div className="font-semibold text-slate-900">{k.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                          {k.keyPreview} ·{' '}
                          <span
                            className={
                              k.status === 'active'
                                ? 'text-emerald-700 font-medium'
                                : 'text-amber-700 font-medium'
                            }
                          >
                            {k.status === 'active' ? 'Ativa' : 'Pausada'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {linkedSites.length === 0 ? (
                          <span className="text-slate-400">Aguardando 1ª chamada ({k.targetSiteUrl})</span>
                        ) : (
                          <div className="space-y-0.5">
                            {linkedSites.slice(0, 2).map((s) => (
                              <div key={s.id} className="font-mono text-[11px] text-slate-700 truncate max-w-[220px]">
                                {s.projectName} · {s.siteUrl}
                              </div>
                            ))}
                            {linkedSites.length > 2 && (
                              <div className="text-[11px] text-slate-500">
                                +{linkedSites.length - 2} plataforma(s)
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {k.requestCount}
                        {(k.errorCount || 0) > 0 && (
                          <div className="text-[11px] font-normal text-red-600">
                            {k.errorCount} erro(s)
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                        {bd ? (
                          <span>
                            Robô {bd.robot} · Univ {bd.universal} · Busca {bd.search} · GPS {bd.gps} · Foto {bd.photo} · Vídeo {bd.video} · Áudio {bd.audio} · Custom {bd.custom}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className="text-slate-900">
                          {(k.estimatedTokens || 0).toLocaleString('pt-BR')} tok
                        </div>
                        <div className="text-[11px] text-slate-500">{formatBytes(totalBytes)}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                        <div>{formatTimeAgo(k.lastUsedAt)}</div>
                        <div className="text-[11px] text-slate-400">{k.avgLatencyMs || 0} ms</div>
                      </td>
                      <td className="py-3 px-6 text-right">
                        <button
                          type="button"
                          onClick={() => setKeyFilterId(isFiltered ? 'all' : k.id)}
                          className={`py-1 px-2.5 text-xs font-medium rounded-md border cursor-pointer whitespace-nowrap ${
                            isFiltered
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {isFiltered ? 'Mostrar Todas' : 'Ver Chamados'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Connected Sites & Platforms Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Quem Está Ligado na Plataforma (Sites, Apps &amp; Origens Externas)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Cada plataforma externa usando <span className="font-mono">CUSTOM_AI_API_URL</span>,{' '}
              <span className="font-mono">API_URL</span>, Link do Robô ou API Custom aparece aqui em tempo real.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 shrink-0">
              {wsConnected ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
                  <span>Stream Ao Vivo</span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                  <span>Sincronizando HTTP</span>
                </>
              )}
            </div>
          </div>
        </div>

        {dashboard.connectedSites.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900 mb-1">
              Nenhuma plataforma externa conectada ainda
            </p>
            <p className="text-xs text-slate-500 mb-4 max-w-lg mx-auto">
              Assim que outro site configurado com <span className="font-mono">CUSTOM_AI_API_URL</span> e{' '}
              <span className="font-mono">CUSTOM_AI_API_KEY</span> enviar uma requisição (ou você testar no
              verificador abaixo), o domínio, IP, usuário e consumo aparecerão aqui instantaneamente.
            </p>
            <button
              type="button"
              onClick={handleTestCustomAiSiteConnection}
              className="py-2 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              Simular Conexão Externa (CUSTOM_AI_API_URL) Agora
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Projeto &amp; Site Conectado</th>
                  <th className="py-2.5 px-4">Chave / Canal</th>
                  <th className="py-2.5 px-4">Plataforma &amp; IP</th>
                  <th className="py-2.5 px-4">Última Busca / Ação</th>
                  <th className="py-2.5 px-4 text-right">Pessoas</th>
                  <th className="py-2.5 px-4 text-right">Consumo</th>
                  <th className="py-2.5 px-6 text-right">Latência / Motor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {dashboard.connectedSites.map((site) => (
                  <tr key={site.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6">
                      <div className="font-semibold text-slate-900">{site.projectName}</div>
                      <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                        {isSafeHttpUrl(site.siteUrl) ? (
                          <a
                            href={site.siteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                          >
                            <span className="truncate max-w-[220px]">{site.siteUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="truncate max-w-[220px] inline-block">{site.siteUrl}</span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{site.apiKeyName}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {channelLabel(site.lastChannel)} ·{' '}
                        <span
                          className={
                            site.status === 'connected' ? 'text-emerald-700 font-medium' : 'text-slate-500'
                          }
                        >
                          {site.status === 'connected' ? 'Conectado' : 'Inativo'}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-800">{site.lastPlatformLabel || 'Cliente HTTP'}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        IP: {site.lastClientIp || '—'}
                      </div>
                    </td>
                    <td className="py-3 px-4 max-w-[240px]">
                      <div className="text-slate-800 truncate">
                        {site.lastQueryPreview || site.lastEndpoint}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 truncate">
                        {site.lastEndpoint}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {site.activeUsersCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <div className="font-semibold text-slate-900">{site.totalRequests} req</div>
                      <div className="text-[11px] text-slate-500">
                        {(site.estimatedTokens || 0).toLocaleString('pt-BR')} tok ·{' '}
                        {formatBytes(site.bytesConsumed || 0)}
                      </div>
                    </td>
                    <td className="py-3 px-6 text-right">
                      <div className="font-mono tabular-nums text-slate-800">
                        {site.avgLatencyMs} ms · {site.lastProviderUsed}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {formatTimeAgo(site.lastSeenAt)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Detailed Real-Time Call Inspector + Active Users */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Full Call Log Inspector */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Todos os Chamados Detalhados em Tempo Real
                </h3>
                <p className="text-xs text-slate-500">
                  Cada requisição recebida por Links, API Custom, Robô ou <span className="font-mono">/chat/completions</span> com busca, origem, IP e consumo.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {filteredLogs.length} de {dashboard.telemetryLogs.length} chamado(s)
              </span>
            </div>

            {/* Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Filtrar por site, projeto, IP, busca, chave ou endpoint..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                {(
                  [
                    { id: 'all', label: 'Todos' },
                    { id: 'robot_link', label: 'Robô' },
                    { id: 'custom_api', label: 'API Custom' },
                    { id: 'fixed_endpoint', label: 'Endpoints' },
                    { id: 'websocket', label: 'WS' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setChannelFilter(tab.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      channelFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              Nenhum chamado encontrado para este filtro ainda.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {filteredLogs.slice(0, 60).map((log) => {
                const expanded = expandedLogId === log.id;
                return (
                  <div key={log.id} className="px-6 py-3.5 hover:bg-slate-50/60 transition-colors">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono tabular-nums text-slate-400">
                            {formatClock(log.timestamp)}
                          </span>
                          <span className="font-semibold text-slate-900">{log.capability}</span>
                          <span className="font-mono text-slate-600">
                            {log.httpMethod || 'POST'} {log.endpoint}
                          </span>
                        </div>

                        <div className="text-xs text-slate-600">
                          <span className="font-medium text-slate-800">{log.projectName}</span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="font-mono text-[11px]">{log.siteUrl}</span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span>Usuário: {log.userId}</span>
                          {log.platformLabel && (
                            <>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span>{log.platformLabel}</span>
                            </>
                          )}
                          {log.clientIp && (
                            <>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="font-mono text-[11px]">IP {log.clientIp}</span>
                            </>
                          )}
                        </div>

                        {log.queryPreview && (
                          <div className="text-xs text-slate-800 bg-slate-50 border border-slate-200/80 rounded px-2.5 py-1.5">
                            <span className="text-slate-500 font-medium">Busca / Prompt: </span>
                            {log.queryPreview}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          <span>Chave: {log.apiKeyName}</span>
                          <span>Motor: {log.providerUsed}</span>
                          <span className="font-mono tabular-nums">
                            {log.estimatedTokens || 0} tok ·{' '}
                            {formatBytes((log.requestBytes || 0) + (log.responseBytes || 0))}
                          </span>
                          {log.failoverTriggered && (
                            <span className="text-amber-700 font-medium">Failover Anti-Cota</span>
                          )}
                          {log.cacheHit && (
                            <span className="text-emerald-700 font-medium">Cache</span>
                          )}
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-1.5">
                        <div className="font-mono tabular-nums">
                          <div
                            className={`text-xs font-semibold ${
                              log.statusCode < 400 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            HTTP {log.statusCode}
                          </div>
                          <div className="text-[11px] text-slate-500">{log.latencyMs} ms</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleLogDetails(log)}
                          className="py-1 px-2 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>{expanded ? 'Fechar' : 'Detalhes'}</span>
                          {expanded ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="mt-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <span className="text-slate-500">Canal:</span>{' '}
                            <span className="font-medium text-slate-900">
                              {channelLabel(log.connectionChannel)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Chave (Preview):</span>{' '}
                            <span className="font-mono text-slate-900">
                              {log.apiKeyPreview || '—'}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500">Origin Header:</span>{' '}
                            <span className="font-mono text-slate-800">{log.origin || '—'}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Referer Header:</span>{' '}
                            <span className="font-mono text-slate-800">{log.referer || '—'}</span>
                          </div>
                          <div className="sm:col-span-2 truncate">
                            <span className="text-slate-500">User-Agent:</span>{' '}
                            <span className="font-mono text-slate-700">{log.userAgent || '—'}</span>
                          </div>
                        </div>

                        {log.enginesQueried && log.enginesQueried.length > 0 && (
                          <div className="text-[11px] text-slate-700 pt-1 border-t border-slate-200">
                            <span className="font-medium text-slate-900">Motores varridos: </span>
                            {log.enginesQueried.join(' · ')}
                          </div>
                        )}

                        {log.mediaSummary && (
                          <div className="text-[11px] font-mono text-slate-700">
                            Retorno: {log.mediaSummary.sources} fontes web · {log.mediaSummary.gps}{' '}
                            GPS · {log.mediaSummary.photos} fotos · {log.mediaSummary.videos} vídeos ·
                            Áudio: {log.mediaSummary.hasAudio ? 'Sim' : 'Não'}
                          </div>
                        )}

                        {log.responsePreview && (
                          <div className="text-[11px] text-slate-700 pt-1 border-t border-slate-200">
                            <span className="font-medium text-slate-900">Resposta entregue: </span>
                            {log.responsePreview}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Active Users Right Column */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Pessoas Usando Agora
              </h3>
              <p className="text-xs text-slate-500">
                Usuários e apps externos ativos em tempo real.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {dashboard.activeUsers.length}
            </span>
          </div>

          {dashboard.activeUsers.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              Nenhum usuário ativo registrado ainda.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {dashboard.activeUsers.map((usr) => (
                <div key={usr.id} className="px-5 py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {usr.displayName}
                    </div>
                    <span className="text-[11px] font-medium text-emerald-700 shrink-0">
                      {usr.connectionType === 'websocket' ? 'WS Ao Vivo' : 'HTTP'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 truncate">
                    {usr.projectName} · <span className="font-mono text-[11px]">{usr.siteUrl}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    Ação: {usr.currentAction}
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span>
                      {usr.platformLabel || 'Cliente'} {usr.clientIp ? `· ${usr.clientIp}` : ''}
                    </span>
                    <span className="tabular-nums">{formatTimeAgo(usr.lastSeenAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Universal Links & Custom API Sweeper + Custom API Manager + External Site Tester */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Universal Sweeper (Links + Custom APIs) */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Varredor Universal de Buscas (Links + APIs Custom em Tempo Real)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Varre simultaneamente todos os links da nossa API (Robô, Pesquisa Web, GPS Google,
              Fotos, Vídeos, Áudio) e todas as suas APIs Custom ativas em uma única chamada.
            </p>
          </div>

          <form onSubmit={handleRunUniversalSweep} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={sweepQuery}
                onChange={(e) => setSweepQuery(e.target.value)}
                placeholder="Digite qualquer busca para varrer todos os links e APIs Custom..."
                className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={sweeping || !selectedKeySecret}
                className="py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{sweeping ? 'Varrendo...' : 'Varrer Tudo Agora'}</span>
              </button>
            </div>
          </form>

          {sweepResult && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                <span className="font-semibold text-slate-900">
                  {sweepResult.ok ? 'Varredura Concluída' : 'Falha na Varredura'} ·{' '}
                  {sweepResult.providerUsed || ''}
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {sweepResult.latencyMs ?? 0} ms
                </span>
              </div>

              {sweepResult.enginesQueried && sweepResult.enginesQueried.length > 0 && (
                <div className="text-[11px] text-slate-600">
                  <span className="font-medium text-slate-800">Canais varridos: </span>
                  {sweepResult.enginesQueried.join(' · ')}
                </div>
              )}

              {sweepResult.text && (
                <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                  {sweepResult.text}
                </div>
              )}

              {sweepResult.customApisSwept && sweepResult.customApisSwept.length > 0 && (
                <div className="pt-2 border-t border-slate-200 space-y-1">
                  <div className="font-semibold text-slate-800">APIs Custom Varridas:</div>
                  {sweepResult.customApisSwept.map((ca) => (
                    <div key={ca.id} className="text-[11px] font-mono text-slate-700">
                      /api/v1/custom/{ca.slug} · {ca.name}
                      {ca.externalResponse
                        ? ` (Externo HTTP ${ca.externalResponse.status}: ${ca.externalResponse.preview.slice(0, 80)})`
                        : ' (Malha Interna OK)'}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-4 pt-2 border-t border-slate-200 text-[11px] font-mono text-slate-600">
                <span>Fontes Web: {sweepResult.searchSources?.length ?? 0}</span>
                <span>GPS Google: {sweepResult.gpsLocations?.length ?? 0}</span>
                <span>Fotos: {sweepResult.photos?.length ?? 0}</span>
                <span>Vídeos: {sweepResult.videos?.length ?? 0}</span>
              </div>

              {sweepResult.gpsLocations && sweepResult.gpsLocations.length > 0 && (
                <div className="space-y-1 pt-1">
                  {sweepResult.gpsLocations.slice(0, 3).map((g, idx) => (
                    <a
                      key={`${g.uri}-${idx}`}
                      href={g.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 text-blue-600 hover:underline text-[11px]"
                    >
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>{g.title}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* External Site Connection Verifier */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center gap-2">
              <PlugZap className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Testar &amp; Verificar Conexão de Outro Site (CUSTOM_AI_API_URL / Ping / WS)
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Chave API Gerada
                </label>
                <select
                  value={selectedKeySecret}
                  onChange={(e) => setSelectedKeySecret(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  {dashboard.apiKeys.length === 0 && (
                    <option value="">Nenhuma chave gerada</option>
                  )}
                  {dashboard.apiKeys.map((k) => (
                    <option key={k.id} value={k.key}>
                      {k.name} ({k.status === 'active' ? 'Ativa' : 'Bloqueada'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Nome do Projeto Externo
                </label>
                <input
                  type="text"
                  value={testProjectName}
                  onChange={(e) => setTestProjectName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Site onde a API está instalada
                </label>
                <input
                  type="text"
                  value={testSiteUrl}
                  onChange={(e) => setTestSiteUrl(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Usuário Conectado
                </label>
                <input
                  type="text"
                  value={testUserId}
                  onChange={(e) => setTestUserId(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleTestCustomAiSiteConnection}
                disabled={testingHttp}
                className="py-2 px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap"
              >
                Simular Site (CUSTOM_AI_API_URL)
              </button>
              <button
                type="button"
                onClick={handleTestHttpConnection}
                disabled={testingHttp}
                className="py-2 px-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap"
              >
                {testingHttp ? 'Testando...' : 'Testar Ping HTTP'}
              </button>
              <button
                type="button"
                onClick={handleToggleLiveWebSocketClient}
                className={`py-2 px-3 text-xs font-medium rounded-lg border cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                  clientWsActive
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>{clientWsActive ? 'Desconectar WS' : 'Conectar WS Ao Vivo'}</span>
              </button>
            </div>

            {pingResult && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  pingResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {pingResult.message}
              </div>
            )}
          </div>
        </section>

        {/* Custom APIs Manager */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Conectores de API Custom (/api/v1/custom/...)
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Crie links de API Custom sob medida para seus sites externos. Cada chamada neles varre a
            malha escolhida (ou integra com um endpoint HTTPS externo) e aparece no inspetor ao vivo.
          </p>

          <form onSubmit={handleCreateCustomApi} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Nome da API Custom
                </label>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Ex: Busca Imóveis + GPS"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Slug da Rota
                </label>
                <input
                  type="text"
                  value={customSlug}
                  onChange={(e) => setCustomSlug(e.target.value)}
                  placeholder="ex: busca-imoveis"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Modo de Varredura
                </label>
                <select
                  value={customMode}
                  onChange={(e) => setCustomMode(e.target.value as CustomApiSweepMode)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  <option value="sweep_all">Varredura Completa (Tudo)</option>
                  <option value="search">Pesquisa Real Web</option>
                  <option value="gps">GPS Google Maps</option>
                  <option value="photo">Foto &amp; Visão IA</option>
                  <option value="video">Vídeo IA</option>
                  <option value="audio_speaker">Áudio &amp; Alto-Falante</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Chave Vinculada
                </label>
                <select
                  value={customLinkedKeyId}
                  onChange={(e) => setCustomLinkedKeyId(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  <option value="any">Qualquer Chave Ativa</option>
                  {dashboard.apiKeys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                URL Externa da API Custom (Opcional · HTTPS público)
              </label>
              <input
                type="text"
                value={customExternalUrl}
                onChange={(e) => setCustomExternalUrl(e.target.value)}
                placeholder="https://api.seusite.com/dados"
                className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>

            {customError && (
              <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                {customError}
              </div>
            )}

            <button
              type="submit"
              disabled={creatingCustom}
              className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{creatingCustom ? 'Criando...' : 'Criar API Custom Conectada'}</span>
            </button>
          </form>

          <div className="pt-3 border-t border-slate-200 space-y-2 max-h-64 overflow-y-auto">
            {dashboard.customApis.length === 0 ? (
              <div className="text-xs text-slate-500 text-center py-4">
                Nenhuma API Custom criada ainda.
              </div>
            ) : (
              dashboard.customApis.map((ca) => {
                const fullUrl = `${dashboard.fixedEndpoints.customApiBase}/${ca.slug}${
                  selectedKeySecret ? `?apiKey=${encodeURIComponent(selectedKeySecret)}&q=teste` : ''
                }`;
                return (
                  <div
                    key={ca.id}
                    className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-slate-900 truncate">{ca.name}</div>
                      <span className="font-mono tabular-nums text-[11px] text-slate-500">
                        {ca.requestCount} req
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600 truncate">
                      /api/v1/custom/{ca.slug} · {ca.sweepMode}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => copyText(fullUrl, `capi-${ca.id}`)}
                        className="py-1 px-2 bg-white border border-slate-300 rounded text-[11px] text-slate-800 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === `capi-${ca.id}` ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedId === `capi-${ca.id}` ? 'Link Copiado' : 'Copiar Link'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleCustomApiStatus(
                            ca.id,
                            ca.status === 'active' ? 'paused' : 'active'
                          )
                        }
                        className="py-1 px-2 bg-white border border-slate-300 rounded text-[11px] text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        {ca.status === 'active' ? 'Pausar' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomApi(ca.id)}
                        className="py-1 px-2 bg-white border border-red-200 rounded text-[11px] text-red-700 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remover</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
