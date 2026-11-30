import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Cloud,
  Code2,
  Copy,
  Download,
  Key,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { AdminDashboardState, ApiKeyFunction, ApiKeyRecord, ApiKeyStatus } from '../types.ts';

interface ApiGeneratorPanelProps {
  dashboard: AdminDashboardState;
  adminToken: string;
  onRefresh: () => Promise<void>;
  onKeyCreated: (key: ApiKeyRecord) => Promise<void>;
  onKeyUpdated: (key: ApiKeyRecord) => Promise<void>;
  onKeyDeleted: (id: string) => Promise<void>;
}

const FUNCTION_OPTIONS: Array<{ id: ApiKeyFunction; label: string; desc: string }> = [
  {
    id: 'universal_realtime',
    label: 'Busca Universal em Tempo Real (Padrão em Todas)',
    desc: 'Busca por tudo simultaneamente: texto, web, foto, vídeo, GPS e voz no alto-falante.',
  },
  {
    id: 'omni_all',
    label: 'Acesso Completo à Malha (Todas as IAs)',
    desc: 'Libera Gemini Hydrogen e todos os 22+ motores de backup gratuitos sem cota.',
  },
  {
    id: 'audio_chat',
    label: 'Conversa em Áudio + Transcrição',
    desc: 'Conversação bidirecional em áudio com Gemini 3.5 Transcribe + TTS.',
  },
  {
    id: 'audio_speaker',
    label: 'Alto-Falante Neural & Saída Amplificada',
    desc: 'Voz neural com reforço de ganho para alto-falantes e fallback WebSpeech.',
  },
  {
    id: 'audio_tts_1000',
    label: '1.080+ Estruturas de Voz & Áudio',
    desc: 'Síntese neural parametrizada com 1.080 vozes, estilos e idiomas.',
  },
  {
    id: 'real_search',
    label: 'Pesquisa Real Web (Search + Clima)',
    desc: 'Busca ao vivo via Google Search Grounding + DuckDuckGo/Wikipedia/Open-Meteo.',
  },
  {
    id: 'google_gps',
    label: 'GPS Padrão Google, Lugares & Rotas',
    desc: 'Localização e rotas com Google Maps Grounding + Nominatim + OSRM.',
  },
  {
    id: 'photo_vision',
    label: 'Foto & Visão IA (Análise + Busca + Geração)',
    desc: 'Análise multimodal de fotos + Wikimedia Fotos Reais + Pollinations Flux.',
  },
  {
    id: 'video_ai',
    label: 'Vídeo IA (Vídeos Abertos + Roteiro)',
    desc: 'Busca clipes MP4/WebM reais no Archive.org/Wikimedia + análise Gemini Hydrogen.',
  },
];

const MODEL_OPTIONS = [
  { value: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Principal Texto + Busca + GPS + Foto)' },
  { value: 'universal-realtime', label: 'universal-realtime (Busca Tudo Simultânea)' },
  { value: 'gemini-3.8-flash-lite-tts', label: 'gemini-3.8-flash-lite-tts (Áudio & Alto-Falante)' },
  { value: 'AUD-0001', label: 'AUD-0001 (Estrutura Voz Brasileira)' },
];

export const ApiGeneratorPanel: React.FC<ApiGeneratorPanelProps> = ({
  dashboard,
  adminToken,
  onRefresh,
  onKeyCreated,
  onKeyUpdated,
  onKeyDeleted,
}) => {
  const [name, setName] = useState('');
  const [targetProject, setTargetProject] = useState('');
  const [targetSiteUrl, setTargetSiteUrl] = useState('');
  const [rateLimit, setRateLimit] = useState(120);
  const [selectedFns, setSelectedFns] = useState<ApiKeyFunction[]>(
    FUNCTION_OPTIONS.map((f) => f.id)
  );
  const [creating, setCreating] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetKeyId, setSnippetKeyId] = useState<string>(dashboard.apiKeys[0]?.id || '');
  const [selectedVercelModel, setSelectedVercelModel] = useState<string>('gemini-4-hydrogen');
  const [selectedVercelUrlType, setSelectedVercelUrlType] = useState<'universal' | 'gateway'>('universal');
  const [snippetLang, setSnippetLang] = useState<'fetch' | 'curl' | 'ws'>('fetch');

  const [deleteTargetKey, setDeleteTargetKey] = useState<ApiKeyRecord | null>(null);
  const [deletePasscode, setDeletePasscode] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (dashboard.apiKeys.length === 0) {
      if (snippetKeyId) setSnippetKeyId('');
      return;
    }
    const stillExists = dashboard.apiKeys.some((k) => k.id === snippetKeyId);
    if (!stillExists) {
      setSnippetKeyId(dashboard.apiKeys[0].id);
    }
  }, [dashboard.apiKeys, snippetKeyId]);

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const toggleFn = (fn: ApiKeyFunction) => {
    setSelectedFns((prev) =>
      prev.includes(fn) ? prev.filter((item) => item !== fn) : [...prev, fn]
    );
  };

  const handleDownloadArchitectureBackup = async () => {
    setDownloadingBackup(true);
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
      setDownloadingBackup(false);
    }
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Informe o nome da nova API / integração.');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/admin/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          name: name.trim(),
          targetProject: targetProject.trim() || name.trim(),
          targetSiteUrl: targetSiteUrl.trim() || 'https://meu-site.com.br',
          rateLimitPerMin: rateLimit,
          functions:
            selectedFns.length > 0 ? selectedFns : ['universal_realtime', 'omni_all'],
        }),
      });
      const data = (await res.json()) as {
        key?: ApiKeyRecord;
        message?: string;
      };
      if (!res.ok) {
        setError(data.message || 'Erro ao gerar API.');
        return;
      }
      if (data.key) {
        await onKeyCreated(data.key);
        setSnippetKeyId(data.key.id);
      }
      setName('');
      setTargetProject('');
      setTargetSiteUrl('');
      await onRefresh();
    } catch {
      setError('Falha de rede ao gerar chave.');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (id: string, status: ApiKeyStatus) => {
    setBusyKeyId(id);
    try {
      const res = await fetch(`/api/admin/keys/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        const data = (await res.json()) as { key?: ApiKeyRecord };
        if (data.key) {
          await onKeyUpdated(data.key);
        }
      }
      await onRefresh();
    } finally {
      setBusyKeyId(null);
    }
  };

  const openDeleteModal = (keyRecord: ApiKeyRecord) => {
    setDeleteTargetKey(keyRecord);
    setDeletePasscode('');
    setDeleteError(null);
  };

  const handleConfirmDeleteKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTargetKey) return;
    if (!deletePasscode.trim()) {
      setDeleteError('Digite a senha administrativa para confirmar a exclusão.');
      return;
    }

    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/admin/keys/${deleteTargetKey.id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
          'x-admin-passcode': deletePasscode.trim(),
        },
        body: JSON.stringify({ passcode: deletePasscode.trim() }),
      });
      const data = (await res.json()) as { deleted?: boolean; message?: string };
      if (!res.ok || !data.deleted) {
        setDeleteError(data.message || 'Senha incorreta. A chave permanece fixa na plataforma.');
        return;
      }
      await onKeyDeleted(deleteTargetKey.id);
      setDeleteTargetKey(null);
      setDeletePasscode('');
      await onRefresh();
    } catch {
      setDeleteError('Falha de conexão ao tentar validar a senha no servidor.');
    } finally {
      setDeleting(false);
    }
  };

  const activeSnippetKey =
    dashboard.apiKeys.find((k) => k.id === snippetKeyId) || dashboard.apiKeys[0] || null;

  const vercelApiUrlValue =
    selectedVercelUrlType === 'universal'
      ? dashboard.fixedEndpoints.universalRealtime
      : dashboard.fixedEndpoints.unifiedGateway;

  const registeredKeysJson = JSON.stringify(
    dashboard.apiKeys.map((k) => ({
      id: k.id,
      name: k.name,
      key: k.key,
      functions: k.functions,
      targetProject: k.targetProject,
      targetSiteUrl: k.targetSiteUrl,
      status: k.status,
      rateLimitPerMin: k.rateLimitPerMin,
    }))
  );

  const getSnippetCode = () => {
    const keyVal = activeSnippetKey?.key || 'GERE_UMA_CHAVE_ACIMA';
    const proj = activeSnippetKey?.targetProject || 'Meu App Externo';
    const site = activeSnippetKey?.targetSiteUrl || 'https://meu-site.com.br';

    if (snippetLang === 'curl') {
      return `curl -X POST "${dashboard.fixedEndpoints.universalRealtime}" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ${keyVal}" \\
  -H "x-project-name: ${proj}" \\
  -H "x-site-url: ${site}" \\
  -H "x-user-id: usuario-01" \\
  -d '{
    "query": "Praia de Copacabana Rio de Janeiro",
    "structureId": "AUD-0001",
    "includeAudio": true,
    "speakerBoost": true
  }'`;
    }

    if (snippetLang === 'ws') {
      return `// Conexão ao vivo em tempo real (mostra seu site e usuário no painel)
const ws = new WebSocket(
  "${dashboard.fixedEndpoints.wsEndpoint}?role=client" +
  "&apiKey=${keyVal}" +
  "&project=" + encodeURIComponent("${proj}") +
  "&site=" + encodeURIComponent(window.location.origin) +
  "&user=cliente-online"
);

ws.onmessage = (event) => {
  console.log("Conectado à Malha Hismiler:", JSON.parse(event.data));
};`;
    }

    return `// Busca Universal em Tempo Real (Texto + Foto + GPS + Vídeo + Alto-Falante)
const resposta = await fetch("${dashboard.fixedEndpoints.unifiedGateway}", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": "${keyVal}",
    "x-project-name": "${proj}",
    "x-site-url": window.location.origin,
    "x-user-id": "usuario-conectado-1"
  },
  body: JSON.stringify({
    mode: "universal", // ou "audio_speaker", "photo", "video", "gps", "search"
    structureId: "AUD-0001",
    includeAudio: true,
    speakerBoost: true,
    prompt: "Cataratas do Iguaçu rotas, fotos, vídeos e previsão"
  })
});

const dados = await resposta.json();
// dados traz: text, photos[], videos[], gpsLocations[], searchSources[], audioBase64
if (dados.audioBase64) {
  new Audio("data:audio/wav;base64," + dados.audioBase64).play();
}`;
  };

  return (
    <div className="space-y-8">
      {/* Fixed Gateway Endpoints (no auto-seeded key) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Arquitetura do Robô & Endpoints Fixos (Gemini Hydrogen Cota Grátis + Backup Completo)
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-3xl">
              Toda API gerada já sai compilada com todas as inteligências da plataforma (Gemini 4 Hydrogen,
              Gemini 3.1 Flash Lite, 1.080+ estruturas de voz, Foto, GPS, Vídeo, Busca Real e backup gratuito
              sem cota). O link do robô abaixo carrega toda essa arquitetura pronta para uso externo.
            </p>
          </div>
          <button
            type="button"
            disabled={downloadingBackup}
            onClick={handleDownloadArchitectureBackup}
            className="py-2 px-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-lg inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {downloadingBackup
                ? 'Gerando Backup...'
                : 'Baixar Backup Gemini Hydrogen (JSON)'}
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            {
              label: 'Link do Robô (Arquitetura Completa Dentro)',
              url: dashboard.fixedEndpoints.robotUniversalLink,
            },
            {
              label: 'Manifesto JSON da Arquitetura Compilada',
              url: dashboard.fixedEndpoints.architectureManifest,
            },
            {
              label: 'Busca Universal Tempo Real (Tudo Junto)',
              url: dashboard.fixedEndpoints.universalRealtime,
            },
            {
              label: 'Gateway Unificado (Todos os Modos)',
              url: dashboard.fixedEndpoints.unifiedGateway,
            },
            {
              label: 'Síntese de Áudio & Alto-Falante (1.080 Vozes)',
              url: dashboard.fixedEndpoints.audioSynthesize,
            },
            {
              label: 'Foto & Visão IA (Análise + Geração + Busca)',
              url: dashboard.fixedEndpoints.photoAi,
            },
            {
              label: 'Vídeo IA (Vídeos Reais + Roteiro)',
              url: dashboard.fixedEndpoints.videoAi,
            },
            {
              label: 'GPS Padrão Google & Rotas',
              url: dashboard.fixedEndpoints.googleGps,
            },
            {
              label: 'Pesquisa Real Web (Search Grounding)',
              url: dashboard.fixedEndpoints.realSearch,
            },
            {
              label: 'Transcrição de Voz (Áudio -> Texto)',
              url: dashboard.fixedEndpoints.audioTranscribe,
            },
            {
              label: 'Presença Tempo Real (WebSocket)',
              url: dashboard.fixedEndpoints.wsEndpoint,
            },
          ].map((ep) => (
            <div
              key={ep.label}
              className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 flex flex-col justify-between gap-2"
            >
              <div className="text-xs font-medium text-slate-700">{ep.label}</div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-slate-900 truncate">{ep.url}</span>
                <button
                  type="button"
                  onClick={() => copyText(ep.url, ep.url)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-200/60 shrink-0 cursor-pointer"
                  title="Copiar endpoint"
                >
                  {copiedId === ep.url ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* API Generator + Code Snippets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleCreateKey}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Gerar Nova Chave de API
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Todas as chaves geradas incluem automaticamente todas as inteligências compiladas (9/9
            módulos + Gemini Hydrogen cota grátis + 22+ motores abertos + 1.080+ vozes) e ficam fixas
            até exclusão com senha.
          </p>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nome da API / Cliente
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: App Delivery GPS + Voz + Foto"
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nome do Projeto Externo
              </label>
              <input
                type="text"
                value={targetProject}
                onChange={(e) => setTargetProject(e.target.value)}
                placeholder="Ex: Frota Express"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                URL do Site Conectado
              </label>
              <input
                type="text"
                value={targetSiteUrl}
                onChange={(e) => setTargetSiteUrl(e.target.value)}
                placeholder="https://app.cliente.com"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="block text-xs font-medium text-slate-700">
                Arquitetura Compilada ({selectedFns.length}/{FUNCTION_OPTIONS.length} Módulos Ativos)
              </label>
              <button
                type="button"
                onClick={() => setSelectedFns(FUNCTION_OPTIONS.map((f) => f.id))}
                className="text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
              >
                Marcar Todas
              </button>
            </div>
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {FUNCTION_OPTIONS.map((fn) => {
                const checked = selectedFns.includes(fn.id);
                return (
                  <label
                    key={fn.id}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                      checked ? 'border-blue-500 bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleFn(fn.id)}
                      className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <div>
                      <div className="text-xs font-medium text-slate-900">{fn.label}</div>
                      <div className="text-[11px] text-slate-500">{fn.desc}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Limite de Requisições / Minuto
            </label>
            <input
              type="number"
              min={10}
              max={2000}
              value={rateLimit}
              onChange={(e) => setRateLimit(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900"
            />
          </div>

          {error && (
            <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={creating}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
          >
            {creating ? 'Gerando API...' : 'Gerar e Fixar Nova API'}
          </button>
        </form>

        {/* Code Integration Snippet Box + Vercel Env Vars */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-slate-700" />
                <h3 className="text-base font-semibold text-slate-900">
                  Código Pronto para Conectar Outra Plataforma
                </h3>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(['fetch', 'curl', 'ws'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setSnippetLang(lang)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      snippetLang === lang
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {lang === 'fetch' ? 'JavaScript / App' : lang === 'curl' ? 'cURL' : 'WebSocket Ao Vivo'}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-xs text-slate-500">
              Chave selecionada no exemplo:{' '}
              <span className="font-medium text-slate-900">
                {activeSnippetKey?.name || 'Nenhuma chave gerada ainda'}
              </span>
            </div>

            <div className="relative">
              <pre className="bg-slate-950 text-slate-100 rounded-lg p-4 text-xs font-mono overflow-x-auto leading-relaxed">
                <code>{getSnippetCode()}</code>
              </pre>
              <button
                type="button"
                onClick={() => copyText(getSnippetCode(), 'snippet')}
                className="absolute top-3 right-3 py-1.5 px-2.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-[11px] font-medium rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                {copiedId === 'snippet' ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedId === 'snippet' ? 'Copiado' : 'Copiar Código'}</span>
              </button>
            </div>
          </div>

          {/* Vercel Environment Variables Helper */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-blue-600" />
                <h3 className="text-base font-semibold text-slate-900">
                  Variáveis para Cadastrar na Vercel (API, API URL e API Model)
                </h3>
              </div>
              {dashboard.apiKeys.length > 0 && (
                <select
                  value={activeSnippetKey?.id || ''}
                  onChange={(e) => setSnippetKeyId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                >
                  {dashboard.apiKeys.map((k) => (
                    <option key={k.id} value={k.id}>
                      Chave: {k.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              Copie exatamente os nomes e valores abaixo para cadastrar em{' '}
              <span className="font-medium text-slate-700">
                Vercel → Settings → Environment Variables
              </span>{' '}
              do seu app externo que vai consumir esta API:
            </p>

            <div className="space-y-3">
              {/* Robot Full-Architecture Link */}
              <div className="border border-emerald-200 rounded-lg p-3.5 bg-emerald-50/50 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Bot className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Link do Robô (Toda Arquitetura Gemini Hydrogen &amp; Backups Dentro)</span>
                  </div>
                  <button
                    type="button"
                    disabled={!activeSnippetKey}
                    onClick={() =>
                      activeSnippetKey &&
                      copyText(
                        `${dashboard.fixedEndpoints.robotUniversalLink}?apiKey=${encodeURIComponent(activeSnippetKey.key)}&full=1`,
                        'robot-full-link'
                      )
                    }
                    className="py-1.5 px-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedId === 'robot-full-link' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === 'robot-full-link'
                        ? 'Link do Robô Copiado'
                        : 'Copiar Link Completo'}
                    </span>
                  </button>
                </div>
                <div className="text-[11px] font-mono text-slate-700 truncate">
                  {activeSnippetKey
                    ? `${dashboard.fixedEndpoints.robotUniversalLink}?apiKey=${activeSnippetKey.key}&full=1`
                    : 'Gere uma chave ao lado para gerar o Link do Robô com toda a arquitetura dentro'}
                </div>
              </div>

              {/* API_KEY */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-900 font-mono">
                    API_KEY <span className="font-sans font-normal text-slate-500">(ou NEXT_PUBLIC_API_KEY / VITE_API_KEY)</span>
                  </div>
                  <div className="text-xs font-mono text-slate-700 truncate mt-1">
                    {activeSnippetKey?.key || 'Gere uma chave ao lado para preencher o valor'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!activeSnippetKey}
                  onClick={() => activeSnippetKey && copyText(activeSnippetKey.key, 'vercel-api-key')}
                  className="py-1.5 px-3 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedId === 'vercel-api-key' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedId === 'vercel-api-key' ? 'Copiada' : 'Copiar API_KEY'}</span>
                </button>
              </div>

              {/* API_URL */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 font-mono">
                    API_URL <span className="font-sans font-normal text-slate-500">(ou NEXT_PUBLIC_API_URL / VITE_API_URL)</span>
                  </div>
                  <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-md text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedVercelUrlType('universal')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        selectedVercelUrlType === 'universal'
                          ? 'bg-white text-slate-900 font-medium'
                          : 'text-slate-600'
                      }`}
                    >
                      Universal
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedVercelUrlType('gateway')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        selectedVercelUrlType === 'gateway'
                          ? 'bg-white text-slate-900 font-medium'
                          : 'text-slate-600'
                      }`}
                    >
                      Gateway Completo
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-mono text-slate-700 truncate flex-1">
                    {vercelApiUrlValue}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(vercelApiUrlValue, 'vercel-api-url')}
                    className="py-1.5 px-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedId === 'vercel-api-url' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === 'vercel-api-url' ? 'Copiada' : 'Copiar API_URL'}</span>
                  </button>
                </div>
              </div>

              {/* API_MODEL */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 font-mono">
                    API_MODEL <span className="font-sans font-normal text-slate-500">(modelo / estrutura padrão)</span>
                  </div>
                  <select
                    value={selectedVercelModel}
                    onChange={(e) => setSelectedVercelModel(e.target.value)}
                    className="px-2 py-1 text-[11px] bg-white border border-slate-300 rounded-md text-slate-800"
                  >
                    {MODEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-mono text-slate-700">{selectedVercelModel}</div>
                  <button
                    type="button"
                    onClick={() => copyText(selectedVercelModel, 'vercel-api-model')}
                    className="py-1.5 px-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedId === 'vercel-api-model' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === 'vercel-api-model' ? 'Copiado' : 'Copiar API_MODEL'}</span>
                  </button>
                </div>
              </div>

              {/* CUSTOM_AI_API_URL / CUSTOM_AI_API_KEY / CUSTOM_AI_MODEL / AI_API_KEY */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-2.5">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Compatível com Outros Sites (CUSTOM_AI_API_URL · CUSTOM_AI_API_KEY · CUSTOM_AI_MODEL · AI_API_KEY)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Aceita chamadas padrão OpenAI (<span className="font-mono">/chat/completions</span>,{' '}
                    <span className="font-mono">/models</span>) ou diretas na raiz <span className="font-mono">/api/v1</span> e registra cada acesso ao vivo no painel.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      copyText(`${dashboard.fixedEndpoints.baseUrl}/api/v1`, 'custom-ai-url')
                    }
                    className="py-1.5 px-3 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-medium rounded-lg inline-flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-mono truncate">
                      CUSTOM_AI_API_URL = {dashboard.fixedEndpoints.baseUrl}/api/v1
                    </span>
                    {copiedId === 'custom-ai-url' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={!activeSnippetKey}
                    onClick={() =>
                      activeSnippetKey &&
                      copyText(activeSnippetKey.key, 'custom-ai-key')
                    }
                    className="py-1.5 px-3 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs font-medium rounded-lg inline-flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-mono truncate">
                      {copiedId === 'custom-ai-key'
                        ? 'CUSTOM_AI_API_KEY / AI_API_KEY Copiada'
                        : 'Copiar CUSTOM_AI_API_KEY / AI_API_KEY'}
                    </span>
                    {copiedId === 'custom-ai-key' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                    )}
                  </button>
                </div>
              </div>

              {/* Permanent Server Backup on Gateway Vercel */}
              <div className="border border-blue-200 rounded-lg p-3.5 bg-blue-50/50 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 font-mono">
                      REGISTERED_API_KEYS{' '}
                      <span className="font-sans font-normal text-slate-600">
                        (Fixar chaves permanentemente no projeto deste Gateway na Vercel)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Suas chaves já são assinadas criptograficamente e salvas no cofre do navegador. Se quiser que apareçam em qualquer outro PC mesmo após reiniciar o servidor Vercel, salve também{' '}
                      <span className="font-mono">REGISTERED_API_KEYS</span>,{' '}
                      <span className="font-mono">ADMIN_ACCESS_PASSCODE</span>,{' '}
                      <span className="font-mono">GEMINI_API_KEY</span> e{' '}
                      <span className="font-mono">SESSION_SECRET</span> nas variáveis da Vercel.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={dashboard.apiKeys.length === 0}
                    onClick={() => copyText(registeredKeysJson, 'vercel-registered-keys')}
                    className="py-1.5 px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedId === 'vercel-registered-keys' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === 'vercel-registered-keys'
                        ? 'JSON Copiado'
                        : 'Copiar REGISTERED_API_KEYS'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* API Keys Control Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Suas APIs Geradas (Fixas na Tela · Protegidas por Senha)
            </h2>
            <p className="text-xs text-slate-500">
              Todas as chaves geradas ficam fixas e salvas no cofre criptografado. Só podem ser
              apagadas mediante confirmação da senha administrativa.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {dashboard.apiKeys.length} chave(s)
          </span>
        </div>

        {dashboard.apiKeys.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900 mb-1">
              Nenhuma API gerada na tela ainda
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Use o formulário &quot;Gerar Nova Chave de API&quot; acima para criar sua primeira API. Ela
              ficará fixa nesta lista com botões manuais para Ativar, Pausar ou Apagar quando quiser.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-6">Nome & Chave</th>
                  <th className="py-2.5 px-4">Projeto / Site Alvo</th>
                  <th className="py-2.5 px-4">Motores Permitidos</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Chamadas</th>
                  <th className="py-2.5 px-6 text-right">Controle Manual</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {dashboard.apiKeys.map((k) => {
                  const isBusy = busyKeyId === k.id;
                  return (
                    <tr key={k.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-6">
                        <div className="flex items-center gap-2">
                          <Key className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="font-medium text-slate-900">{k.name}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                          <span>{k.keyPreview}</span>
                          <button
                            type="button"
                            onClick={() => copyText(k.key, k.id)}
                            className="text-blue-600 hover:underline cursor-pointer"
                          >
                            {copiedId === k.id ? 'Copiada' : 'Copiar chave'}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <div className="text-slate-900 font-medium">{k.targetProject}</div>
                        <div className="font-mono text-[11px] text-slate-500">{k.targetSiteUrl}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        <div className="font-medium text-slate-800">
                          Arquitetura Completa ({k.functions.length}/9 módulos · {dashboard.providers.length} IAs · 1.080+ Vozes)
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {k.functions.join(' · ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {k.status === 'active' && <span className="text-emerald-700">Ativa</span>}
                        {k.status === 'paused' && <span className="text-amber-700">Pausada</span>}
                        {k.status === 'revoked' && <span className="text-red-700">Revogada</span>}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-900">
                        {k.requestCount}
                      </td>
                      <td className="py-3 px-6 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `${dashboard.fixedEndpoints.robotUniversalLink}?apiKey=${encodeURIComponent(k.key)}&full=1`,
                                `link-${k.id}`
                              )
                            }
                            className="py-1 px-2.5 text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50 rounded-md hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                          >
                            {copiedId === `link-${k.id}` ? 'Link Copiado' : 'Copiar Link Robô'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSnippetKeyId(k.id)}
                            className="py-1 px-2.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                          >
                            Código & Vercel
                          </button>
                          {k.status === 'active' ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStatusChange(k.id, 'paused')}
                              className="py-1 px-2.5 text-xs font-medium text-amber-800 border border-amber-200 bg-amber-50 rounded-md hover:bg-amber-100 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Lock className="w-3 h-3" />
                              <span>Pausar</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStatusChange(k.id, 'active')}
                              className="py-1 px-2.5 text-xs font-medium text-emerald-800 border border-emerald-200 bg-emerald-50 rounded-md hover:bg-emerald-100 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Unlock className="w-3 h-3" />
                              <span>Ativar</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openDeleteModal(k)}
                            className="py-1 px-2.5 text-xs font-medium text-red-700 border border-red-200 bg-red-50 rounded-md hover:bg-red-100 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            title="Apagar chave mediante senha"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Apagar</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Passcode-Protected Delete Modal */}
      {deleteTargetKey && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-key-modal-title"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div>
                  <h3
                    id="delete-key-modal-title"
                    className="text-sm font-semibold text-slate-900"
                  >
                    Retirar / Apagar Chave API Fixa
                  </h3>
                  <p className="text-xs text-slate-500">{deleteTargetKey.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDeleteTargetKey(null);
                  setDeleteError(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Esta chave permanece fixa na plataforma e protegida contra exclusão acidental. Para
              remover definitivamente{' '}
              <span className="font-mono text-slate-800">{deleteTargetKey.keyPreview}</span>, digite
              sua senha administrativa:
            </p>

            <form onSubmit={handleConfirmDeleteKey} className="space-y-3">
              <div>
                <label
                  htmlFor="confirm-delete-passcode"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Senha de autorização
                </label>
                <input
                  id="confirm-delete-passcode"
                  type="password"
                  autoFocus
                  value={deletePasscode}
                  onChange={(e) => setDeletePasscode(e.target.value)}
                  placeholder="Digite a senha para apagar"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-600 focus:border-red-600"
                />
              </div>

              {deleteError && (
                <div className="p-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {deleteError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTargetKey(null);
                    setDeleteError(null);
                  }}
                  className="py-2 px-3.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={deleting}
                  className="py-2 px-4 text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {deleting ? 'Validando senha...' : 'Confirmar e Apagar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
