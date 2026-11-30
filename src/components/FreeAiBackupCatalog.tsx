import React, { useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { FreeAiProvider, ProviderCategory } from '../types.ts';

interface FreeAiBackupCatalogProps {
  providers: FreeAiProvider[];
  adminToken: string;
  onRefresh: () => Promise<void>;
}

const CATEGORY_LABELS: Record<ProviderCategory, string> = {
  universal_realtime: 'Busca Universal',
  text_chat: 'Texto & Diálogo',
  audio_tts: 'Áudio TTS',
  audio_speaker: 'Alto-Falante',
  audio_transcribe: 'Transcrição',
  real_search: 'Pesquisa Real',
  google_gps: 'GPS Google',
  photo_vision: 'Foto & Visão',
  video_ai: 'Vídeo IA',
};

export const FreeAiBackupCatalog: React.FC<FreeAiBackupCatalogProps> = ({
  providers,
  adminToken,
  onRefresh,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | ProviderCategory>('all');
  const [tierFilter, setTierFilter] = useState<'all' | 'free_gemini' | 'open_zero_quota'>('all');
  const [probing, setProbing] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const filtered = providers.filter((p) => {
    if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
    if (tierFilter !== 'all' && p.tier !== tierFilter) return false;
    return true;
  });

  const handleProbeAll = async () => {
    setProbing(true);
    try {
      await fetch('/api/admin/diagnostics/probe', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      await onRefresh();
    } finally {
      setProbing(false);
    }
  };

  const handleDownloadBackup = async () => {
    setDownloading(true);
    try {
      const res = await fetch('/api/admin/architecture-backup?full=1', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!res.ok) return;
      const json = await res.json();
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hismiler-gemini-hydrogen-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Backup de Inteligências Artificiais Grátis ({providers.length} Motores Integrados)
          </h2>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Estrutura completa Gemini Hydrogen na cota grátis + redundância para Busca Universal,
            Foto, GPS, Vídeo, Áudio, Alto-Falante e Texto. Se o Gemini atingir limite de cota, os
            motores reservas assumem em tempo real.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadBackup}
            disabled={downloading}
            className="py-2 px-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Exportando...' : 'Backup Gemini Hydrogen (JSON)'}</span>
          </button>
          <button
            type="button"
            onClick={handleProbeAll}
            disabled={probing}
            className="py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            <span>{probing ? 'Verificando Motores...' : 'Testar Todas as IAs Agora'}</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              categoryFilter === 'all'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Todas ({providers.length})
          </button>
          {(Object.keys(CATEGORY_LABELS) as ProviderCategory[]).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                categoryFilter === cat
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTierFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tierFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Todos os Níveis
          </button>
          <button
            type="button"
            onClick={() => setTierFilter('free_gemini')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tierFilter === 'free_gemini'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600'
            }`}
          >
            Gemini Hydrogen / Grátis
          </button>
          <button
            type="button"
            onClick={() => setTierFilter('open_zero_quota')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tierFilter === 'open_zero_quota'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600'
            }`}
          >
            Backup Aberto Sem Cota
          </button>
        </div>
      </div>

      {/* Providers Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-6">Estrutura de IA</th>
                <th className="py-2.5 px-4">Função na Malha</th>
                <th className="py-2.5 px-4">Política de Cota</th>
                <th className="py-2.5 px-4">Estado</th>
                <th className="py-2.5 px-4 text-right">Latência</th>
                <th className="py-2.5 px-6 text-right">Sucessos / Failovers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-6">
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="text-xs font-mono text-slate-500 mt-0.5">
                      {p.modelId} · {p.providerFamily}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 max-w-md">{p.description}</div>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-700">
                    <div className="font-medium text-slate-900">
                      {CATEGORY_LABELS[p.category]} · Prioridade {p.priority}
                    </div>
                    <div className="text-slate-500 mt-0.5 max-w-xs">{p.roleInMesh}</div>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-600">
                    <div>{p.tier === 'open_zero_quota' ? 'Rede Aberta Gratuita' : 'Camada Grátis Gemini'}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{p.quotaPolicy}</div>
                  </td>
                  <td className="py-3.5 px-4 text-xs font-medium whitespace-nowrap">
                    {p.status === 'online' && <span className="text-emerald-700">Online</span>}
                    {p.status === 'standby' && <span className="text-slate-600">Em Reserva</span>}
                    {p.status === 'quota_blocked' && (
                      <span className="text-amber-700">Cota Bloqueada (Failover)</span>
                    )}
                    {p.status === 'degraded' && <span className="text-red-700">Degradado</span>}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                    {p.latencyMs !== null ? `${p.latencyMs} ms` : '—'}
                  </td>
                  <td className="py-3.5 px-6 text-right font-mono tabular-nums text-xs text-slate-900">
                    {p.successCount} / {p.failoverCount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
