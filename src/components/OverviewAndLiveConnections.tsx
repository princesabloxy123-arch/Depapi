import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ExternalLink,
  Globe,
  PlugZap,
  Radio,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { AdminDashboardState } from '../types.ts';

interface OverviewAndLiveConnectionsProps {
  dashboard: AdminDashboardState;
  wsConnected: boolean;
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

function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return 'agora';
  if (diffSec < 60) return `${diffSec}s atrás`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m atrás`;
  return `${Math.floor(min / 60)}h atrás`;
}

export const OverviewAndLiveConnections: React.FC<OverviewAndLiveConnectionsProps> = ({
  dashboard,
  wsConnected,
  onNavigate,
}) => {
  const activeKeys = dashboard.apiKeys.filter((k) => k.status === 'active');
  const [selectedKeySecret, setSelectedKeySecret] = useState<string>(
    activeKeys[0]?.key || dashboard.apiKeys[0]?.key || ''
  );
  const [testSiteUrl, setTestSiteUrl] = useState('https://loja-exemplo.com.br');
  const [testProjectName, setTestProjectName] = useState('App Vendas & Atendimento');
  const [testUserId, setTestUserId] = useState('usuario-cliente-01');
  const [pingResult, setPingResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);
  const [testingHttp, setTestingHttp] = useState(false);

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
        keyName?: string;
      };
      const ms = Math.round(performance.now() - t0);
      if (res.ok && data.connected) {
        setPingResult({
          ok: true,
          latencyMs: ms,
          message: `Conexão confirmada (${ms}ms). Projeto "${testProjectName}" e usuário "${testUserId}" registrados em tempo real.`,
        });
      } else {
        setPingResult({
          ok: false,
          latencyMs: ms,
          message: data.message || `Falha na conexão (HTTP ${res.status}).`,
        });
      }
    } catch {
      setPingResult({ ok: false, message: 'Erro de rede ao tentar alcançar o gateway.' });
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
        message: `Sessão WebSocket em tempo real aberta para "${testSiteUrl}" como "${testUserId}".`,
      });
    };

    ws.onclose = (ev) => {
      setClientWsActive(false);
      clientWsRef.current = null;
      if (ev.code === 4003) {
        setPingResult({
          ok: false,
          message: 'Conexão WebSocket recusada: chave API inválida ou bloqueada pelo admin.',
        });
      }
    };
  };

  const connectedSitesCount = dashboard.connectedSites.filter((s) => s.status === 'connected').length;
  const totalActiveUsers = dashboard.activeUsers.length;

  return (
    <div className="space-y-8">
      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-2">
            <span>Sites & Projetos Conectados</span>
            <Globe className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {connectedSitesCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {dashboard.connectedSites.length} registrados no histórico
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
          <div className="mt-1 text-xs text-slate-500 flex items-center gap-1.5">
            <span>{dashboard.diagnostics.wsExternalClients} em WebSocket ao vivo</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-2">
            <span>Requisições & Latência</span>
            <Activity className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {dashboard.diagnostics.totalRequests}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Média {dashboard.diagnostics.avgLatencyMs} ms · {dashboard.diagnostics.cacheHits} cache hits
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 mb-2">
            <span>Escudo Anti-Cota (Failover)</span>
            <Radio className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {dashboard.diagnostics.failoversExecuted}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {dashboard.optimizer.autoFailoverQuotaShield
              ? 'Proteção ativa · Backup grátis pronto'
              : 'Proteção pausada no otimizador'}
          </div>
        </div>
      </div>

      {/* Connection Architecture + Live Verifier */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Arquitetura da API Fixa Conectada à Malha de IAs
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  As plataformas externas nunca dependem direto do Gemini: conectam na sua API fixa e o roteador alterna automaticamente se houver bloqueio de cota.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 shrink-0">
                {wsConnected ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
                    <span>Stream Ao Vivo</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                    <span>Reconectando</span>
                  </>
                )}
              </div>
            </div>

            {/* Clean architectural flow */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
              <div className="border border-slate-200 rounded-lg p-4 bg-slate-50">
                <div className="text-xs font-semibold text-slate-900 mb-1">
                  1. Sites & Apps Externos
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Qualquer plataforma web, mobile ou backend chama o endereço fixo com sua chave{' '}
                  <span className="font-mono text-slate-800">hmk_...</span>
                </p>
              </div>

              <div className="border border-blue-200 rounded-lg p-4 bg-blue-50/50">
                <div className="text-xs font-semibold text-blue-900 mb-1">
                  2. Gateway Fixo Hismiler
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Valida senha/chave, aplica cache de baixa latência, registra site e usuário ao vivo e protege contra erro 429.
                </p>
              </div>

              <div className="border border-slate-200 rounded-lg p-4 bg-slate-50">
                <div className="text-xs font-semibold text-slate-900 mb-1">
                  3. Malha de IAs Grátis
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Gemini Hydrogen + 1.080 Vozes + Pesquisa Real + GPS Google + Backup Aberto Sem Cota.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Endpoint Fixo Principal:{' '}
              <span className="font-mono text-slate-900 select-all">
                {dashboard.fixedEndpoints.unifiedGateway}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('keys')}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Gerenciar Chaves e Códigos
            </button>
          </div>
        </div>

        {/* Real Connection Verifier */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-2 mb-1">
            <PlugZap className="w-4 h-4 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Verificar se Haverá Conexão
            </h2>
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Simule o handshake de um site externo real para validar chave, CORS e presença ao vivo.
          </p>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Chave API</label>
              <select
                value={selectedKeySecret}
                onChange={(e) => setSelectedKeySecret(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {dashboard.apiKeys.length === 0 && (
                  <option value="">Nenhuma chave gerada ainda</option>
                )}
                {dashboard.apiKeys.map((k) => (
                  <option key={k.id} value={k.key}>
                    {k.name} ({k.status === 'active' ? 'Ativa' : 'Bloqueada'})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nome do Projeto
                </label>
                <input
                  type="text"
                  value={testProjectName}
                  onChange={(e) => setTestProjectName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Usuário Conectado
                </label>
                <input
                  type="text"
                  value={testUserId}
                  onChange={(e) => setTestUserId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Site onde a API está instalada
              </label>
              <input
                type="text"
                value={testSiteUrl}
                onChange={(e) => setTestSiteUrl(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={handleTestHttpConnection}
                disabled={testingHttp}
                className="flex-1 py-2 px-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {testingHttp ? 'Testando...' : 'Testar Conexão HTTP'}
              </button>
              <button
                type="button"
                onClick={handleToggleLiveWebSocketClient}
                className={`py-2 px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                  clientWsActive
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>{clientWsActive ? 'Desconectar WS' : 'Conectar WS Ao Vivo'}</span>
              </button>
            </div>

            {pingResult && (
              <div
                className={`p-3 rounded-lg border text-xs leading-relaxed ${
                  pingResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {pingResult.message}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Connected Sites Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Sites e Plataformas Conectadas na Nossa API
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Monitoramento em tempo real de todos os domínios e projetos onde sua API está operando.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {dashboard.connectedSites.length} plataforma(s)
          </span>
        </div>

        {dashboard.connectedSites.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900 mb-1">
              Nenhuma plataforma externa conectada ainda
            </p>
            <p className="text-xs text-slate-500 mb-4 max-w-md mx-auto">
              Use o verificador acima ou gere sua primeira chave na aba &quot;Gerador &amp; Chaves de API&quot; para conectar um site externo. Assim
              que a primeira requisição chegar, o projeto e o site aparecerão aqui em tempo real.
            </p>
            <button
              type="button"
              onClick={handleTestHttpConnection}
              className="py-2 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              Testar Primeira Conexão Agora
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Projeto</th>
                  <th className="py-2.5 px-4">Site Conectado</th>
                  <th className="py-2.5 px-4">Chave / Status</th>
                  <th className="py-2.5 px-4 text-right">Pessoas</th>
                  <th className="py-2.5 px-4 text-right">Requisições</th>
                  <th className="py-2.5 px-4 text-right">Latência</th>
                  <th className="py-2.5 px-6 text-right">Último Motor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {dashboard.connectedSites.map((site) => (
                  <tr key={site.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-6 font-medium text-slate-900">{site.projectName}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">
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
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <span>{site.apiKeyName}</span>
                      <span className="mx-1.5 text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={
                          site.status === 'connected'
                            ? 'text-emerald-700 font-medium'
                            : 'text-slate-500'
                        }
                      >
                        {site.status === 'connected' ? 'Conectado' : 'Inativo'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-900">
                      {site.activeUsersCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-900">
                      {site.totalRequests}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                      {site.avgLatencyMs} ms
                    </td>
                    <td className="py-3 px-6 text-right text-xs text-slate-600">
                      <div>{site.lastProviderUsed}</div>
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

      {/* Active Users + Recent Live Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Pessoas Usando Nossa API em Tempo Real
              </h3>
              <p className="text-xs text-slate-500">
                Usuários ativos e em qual projeto estão operando agora.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {dashboard.activeUsers.length} ativo(s)
            </span>
          </div>
          {dashboard.activeUsers.length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-slate-500">
              Nenhum usuário ativo registrado ainda.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {dashboard.activeUsers.map((usr) => (
                <div key={usr.id} className="px-6 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {usr.displayName}{' '}
                      <span className="font-mono font-normal text-slate-500">({usr.userId})</span>
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {usr.projectName} · <span className="font-mono">{usr.siteUrl}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 truncate">
                      Ação: {usr.currentAction}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[11px] font-medium text-emerald-700">
                      {usr.connectionType === 'websocket' ? 'WebSocket Ao Vivo' : 'HTTP API'}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400">
                      {formatTimeAgo(usr.lastSeenAt)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Fluxo de Requisições em Tempo Real
              </h3>
              <p className="text-xs text-slate-500">
                Histórico imediato de chamadas, cache e failover automático.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              Últimas {dashboard.telemetryLogs.length}
            </span>
          </div>
          {dashboard.telemetryLogs.length === 0 ? (
            <div className="px-6 py-8 text-center text-xs text-slate-500">
              Aguardando requisições nos endpoints fixos.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {dashboard.telemetryLogs.slice(0, 30).map((log) => (
                <div key={log.id} className="px-6 py-3 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">
                      {log.capability} · <span className="font-mono">{log.endpoint}</span>
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {log.projectName} · {log.providerUsed}
                      {log.failoverTriggered ? ' · Failover Anti-Cota' : ''}
                      {log.cacheHit ? ' · Cache' : ''}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">{log.message}</div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums">
                    <div
                      className={`text-xs font-medium ${
                        log.statusCode < 400 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      HTTP {log.statusCode}
                    </div>
                    <div className="text-[11px] text-slate-500">{log.latencyMs} ms</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
