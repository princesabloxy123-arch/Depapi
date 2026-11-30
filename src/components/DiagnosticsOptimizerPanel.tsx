import React, { useState } from 'react';
import { Activity, Cpu, Eraser, RotateCcw, ShieldAlert, Zap } from 'lucide-react';
import type { AdminDashboardState, OptimizerConfig } from '../types.ts';

interface DiagnosticsOptimizerPanelProps {
  dashboard: AdminDashboardState;
  adminToken: string;
  onRefresh: () => Promise<void>;
}

export const DiagnosticsOptimizerPanel: React.FC<DiagnosticsOptimizerPanelProps> = ({
  dashboard,
  adminToken,
  onRefresh,
}) => {
  const [probing, setProbing] = useState(false);
  const [probeResults, setProbeResults] = useState<Array<{
    id: string;
    name: string;
    status: string;
    latencyMs: number | null;
    detail: string;
  }> | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const toggleOptimizer = async (key: keyof OptimizerConfig) => {
    const nextValue = !dashboard.optimizer[key];
    await fetch('/api/admin/optimizer', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ [key]: nextValue }),
    });
    await onRefresh();
  };

  const runProbe = async () => {
    setProbing(true);
    setActionMsg(null);
    try {
      const res = await fetch('/api/admin/diagnostics/probe', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const json = (await res.json()) as {
        checkedAt: string;
        results: Array<{
          id: string;
          name: string;
          status: string;
          latencyMs: number | null;
          detail: string;
        }>;
      };
      if (res.ok) {
        setProbeResults(json.results);
        setActionMsg('Diagnóstico completo concluído com sucesso.');
        await onRefresh();
      }
    } finally {
      setProbing(false);
    }
  };

  const clearCache = async () => {
    const res = await fetch('/api/admin/diagnostics/clear-cache', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const json = (await res.json()) as { cleared?: number };
    setActionMsg(`Cache do servidor limpo (${json.cleared ?? 0} entradas removidas).`);
    await onRefresh();
  };

  const resetCircuit = async () => {
    await fetch('/api/admin/diagnostics/reset-circuit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    setActionMsg('Circuit breaker resetado e motores restaurados.');
    await onRefresh();
  };

  const optItems: Array<{
    key: keyof OptimizerConfig;
    title: string;
    description: string;
    danger?: boolean;
  }> = [
    {
      key: 'autoFailoverQuotaShield',
      title: 'Escudo Anti-Bloqueio de Cota (Failover Automático)',
      description:
        'Quando a cota do Gemini bloqueia (429 / upgrade), desvia automaticamente para a malha gratuita sem interromper os apps conectados.',
    },
    {
      key: 'smartCacheEnabled',
      title: 'Cache Inteligente de Respostas em Memória',
      description:
        'Armazena consultas repetidas de busca, GPS e síntese de áudio, reduzindo a latência para ~2 ms e economizando cota gratuita.',
    },
    {
      key: 'lowLatencyMode',
      title: 'Modo Baixa Latência (Gemini Hydrogen Thinking LOW)',
      description:
        'Configura o Gemini 4 Hydrogen para raciocínio acelerado em tempo real nas conversas de áudio e APIs de resposta imediata.',
    },
    {
      key: 'liteAudioConservation',
      title: 'Otimização de Cota de Áudio (Flash Lite TTS)',
      description:
        'Prioriza o motor gemini-3.8-flash-lite-tts para maximizar a quantidade de áudios gratuitos gerados por minuto.',
    },
    {
      key: 'globalApiGateOpen',
      title: 'Portão Global de APIs Aberto',
      description:
        'Chave geral do administrador: quando desligada, bloqueia imediatamente todas as conexões externas em todas as APIs.',
    },
    {
      key: 'simulateGeminiQuotaBlock',
      title: 'Teste de Resiliência: Simular Bloqueio de Cota Gemini (429)',
      description:
        'Força o gateway a tratar o Gemini como bloqueado para você comprovar agora que seus apps continuam operando via backup grátis.',
      danger: true,
    },
  ];

  const d = dashboard.diagnostics;

  return (
    <div className="space-y-8">
      {/* Live System Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">Uptime & Memória</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums">
            {d.uptimeSeconds}s · {d.memoryMb} MB
          </div>
          <div className="text-xs text-slate-500 mt-1">Servidor Express + WebSocket</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">Gemini Hydrogen</div>
          <div
            className={`text-xl font-semibold ${
              d.geminiHydrogenHealth === 'online'
                ? 'text-emerald-700'
                : d.geminiHydrogenHealth === 'quota_blocked'
                  ? 'text-amber-700'
                  : 'text-red-700'
            }`}
          >
            {d.geminiHydrogenHealth === 'online'
              ? 'Operacional'
              : d.geminiHydrogenHealth === 'quota_blocked'
                ? 'Cota Bloqueada'
                : 'Degradado'}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {d.quotaBlocksDetected} bloqueio(s) detectado(s)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">Malha Backup Grátis</div>
          <div className="text-xl font-semibold text-emerald-700">
            {d.freeBackupMeshHealth === 'online' ? 'Pronta & Ativa' : 'Em Verificação'}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {d.failoversExecuted} failover(s) executados
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 mb-1">Cache & Conexões WS</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums">
            {d.cacheEntries} itens · {d.wsAdminClients + d.wsExternalClients} WS
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {d.cacheHits} acertos de cache
          </div>
        </div>
      </div>

      {/* Diagnostic Actions + Live Optimizer */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Otimizações do Sistema em Tempo Real
            </h2>
          </div>

          <div className="divide-y divide-slate-100">
            {optItems.map((item) => {
              const active = dashboard.optimizer[item.key];
              return (
                <div
                  key={item.key}
                  className="py-4 first:pt-1 last:pb-1 flex items-start justify-between gap-4"
                >
                  <div>
                    <div
                      className={`text-sm font-medium ${
                        item.danger ? 'text-amber-900' : 'text-slate-900'
                      }`}
                    >
                      {item.title}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                      {item.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    onClick={() => toggleOptimizer(item.key)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                      active
                        ? item.danger
                          ? 'bg-amber-600'
                          : 'bg-blue-600'
                        : 'bg-slate-200'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        active ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Diagnóstico Ativo & Ações de Manutenção
            </h2>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Execute uma sonda real agora para medir a latência de cada inteligência conectada e
            confirmar se há conexão ativa em todos os endpoints.
          </p>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={runProbe}
              disabled={probing}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Activity className="w-4 h-4" />
              <span>{probing ? 'Executando Sonda...' : 'Executar Sonda de Diagnóstico Real'}</span>
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={clearCache}
                className="py-2 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Limpar Cache</span>
              </button>
              <button
                type="button"
                onClick={resetCircuit}
                className="py-2 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Resetar Circuito</span>
              </button>
            </div>
          </div>

          {actionMsg && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800">
              {actionMsg}
            </div>
          )}

          {dashboard.optimizer.simulateGeminiQuotaBlock && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Simulação de bloqueio Gemini ativa: todas as novas chamadas estão desviando em
                tempo real para o backup gratuito sem cota.
              </span>
            </div>
          )}

          {probeResults && (
            <div className="border-t border-slate-100 pt-4 space-y-2.5 max-h-72 overflow-y-auto">
              <div className="text-xs font-semibold text-slate-700">Resultado da Última Sonda</div>
              {probeResults.map((r) => (
                <div
                  key={r.id}
                  className="p-2.5 border border-slate-200 rounded-lg bg-slate-50 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">{r.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{r.detail}</div>
                  </div>
                  <div className="text-right shrink-0 font-mono tabular-nums text-[11px]">
                    <div
                      className={
                        r.status === 'online'
                          ? 'text-emerald-700 font-medium'
                          : r.status === 'quota_blocked'
                            ? 'text-amber-700 font-medium'
                            : 'text-red-700 font-medium'
                      }
                    >
                      {r.status}
                    </div>
                    {r.latencyMs !== null && <div className="text-slate-500">{r.latencyMs}ms</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
