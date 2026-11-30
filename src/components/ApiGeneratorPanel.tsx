import React, { useState } from 'react';
import { Check, Code2, Copy, Key, Lock, Plus, Trash2, Unlock } from 'lucide-react';
import type { AdminDashboardState, ApiKeyFunction, ApiKeyRecord, ApiKeyStatus } from '../types.ts';

interface ApiGeneratorPanelProps {
  dashboard: AdminDashboardState;
  adminToken: string;
  onRefresh: () => Promise<void>;
}

const FUNCTION_OPTIONS: Array<{ id: ApiKeyFunction; label: string; desc: string }> = [
  {
    id: 'omni_all',
    label: 'Acesso Completo à Malha (Todas as IAs)',
    desc: 'Libera Gemini Hydrogen, backup sem cota, áudio, pesquisa real e GPS.',
  },
  {
    id: 'audio_chat',
    label: 'Conversa em Áudio + Transcrição',
    desc: 'Conversação bidirecional em áudio com Gemini 3.5 Transcribe + TTS.',
  },
  {
    id: 'audio_tts_1000',
    label: '1.080+ Estruturas de Voz & Áudio',
    desc: 'Síntese neural parametrizada com fallback WebSpeech ilimitado.',
  },
  {
    id: 'real_search',
    label: 'Pesquisa Real Web (Search Grounding)',
    desc: 'Busca ao vivo via Google Search Grounding + DuckDuckGo/Wikipedia.',
  },
  {
    id: 'google_gps',
    label: 'GPS Padrão Google & Lugares',
    desc: 'Localização e rotas com Google Maps Grounding + OpenStreetMap.',
  },
];

export const ApiGeneratorPanel: React.FC<ApiGeneratorPanelProps> = ({
  dashboard,
  adminToken,
  onRefresh,
}) => {
  const [name, setName] = useState('');
  const [targetProject, setTargetProject] = useState('');
  const [targetSiteUrl, setTargetSiteUrl] = useState('');
  const [rateLimit, setRateLimit] = useState(120);
  const [selectedFns, setSelectedFns] = useState<ApiKeyFunction[]>(['omni_all']);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetKey, setSnippetKey] = useState<ApiKeyRecord | null>(
    dashboard.apiKeys[0] || null
  );
  const [snippetLang, setSnippetLang] = useState<'fetch' | 'curl' | 'ws'>('fetch');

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
          functions: selectedFns.length > 0 ? selectedFns : ['omni_all'],
        }),
      });
      const data = (await res.json()) as { key?: ApiKeyRecord; message?: string };
      if (!res.ok) {
        setError(data.message || 'Erro ao gerar API.');
        return;
      }
      setName('');
      setTargetProject('');
      setTargetSiteUrl('');
      if (data.key) setSnippetKey(data.key);
      await onRefresh();
    } catch {
      setError('Falha de rede ao gerar chave.');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (id: string, status: ApiKeyStatus) => {
    await fetch(`/api/admin/keys/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status }),
    });
    await onRefresh();
  };

  const handleDeleteKey = async (id: string) => {
    await fetch(`/api/admin/keys/${id}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });
    await onRefresh();
  };

  const fixedKey = dashboard.apiKeys.find((k) => k.isFixedStandard);
  const activeSnippetKey = snippetKey || fixedKey || dashboard.apiKeys[0];

  const getSnippetCode = () => {
    const keyVal = activeSnippetKey?.key || 'SUA_CHAVE_HMK';
    const proj = activeSnippetKey?.targetProject || 'Meu App Externo';
    const site = activeSnippetKey?.targetSiteUrl || 'https://meu-site.com.br';

    if (snippetLang === 'curl') {
      return `curl -X POST "${dashboard.fixedEndpoints.unifiedGateway}" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ${keyVal}" \\
  -H "x-project-name: ${proj}" \\
  -H "x-site-url: ${site}" \\
  -H "x-user-id: usuario-01" \\
  -d '{
    "mode": "audio_chat",
    "structureId": "AUD-0001",
    "prompt": "Faça uma pesquisa rápida sobre energia solar e responda em áudio."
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

    return `// Integração padrão para qualquer site, app React, Next.js ou Node.js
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
    mode: "audio_chat", // opções: "chat", "audio_chat", "search", "gps"
    structureId: "AUD-0001", // qualquer uma das 1.080 estruturas de áudio
    includeAudio: true,
    prompt: "Olá! Onde fica o aeroporto mais próximo e qual a previsão de hoje?"
  })
});

const dados = await resposta.json();
// Reproduz áudio WAV retornado pelo Gemini ou aciona fallback WebSpeech automaticamente
if (dados.audioBase64) {
  new Audio("data:audio/wav;base64," + dados.audioBase64).play();
}`;
  };

  return (
    <div className="space-y-8">
      {/* Fixed Standard Platform API */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              API Padrão Fixa da Plataforma (Gateway Central)
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              Estes são os endereços fixos que seus aplicativos e sites externos devem chamar. Eles
              estão ligados à nossa malha unificada de IAs grátis, nunca direto a uma cota única do
              Gemini.
            </p>
          </div>
          {fixedKey && (
            <button
              type="button"
              onClick={() => copyText(fixedKey.key, 'fixed-key')}
              className="py-2 px-3.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              {copiedId === 'fixed-key' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedId === 'fixed-key' ? 'Chave Padrão Copiada' : 'Copiar Chave Padrão Fixa'}
              </span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            { label: 'Gateway Unificado (Chat / Áudio / Busca / GPS)', url: dashboard.fixedEndpoints.unifiedGateway },
            { label: 'Síntese de Áudio (1.080+ Estruturas)', url: dashboard.fixedEndpoints.audioSynthesize },
            { label: 'Pesquisa Real Web (Search Grounding)', url: dashboard.fixedEndpoints.realSearch },
            { label: 'GPS Padrão Google & Locais', url: dashboard.fixedEndpoints.googleGps },
            { label: 'Transcrição de Voz (Áudio -> Texto)', url: dashboard.fixedEndpoints.audioTranscribe },
            { label: 'Presença Tempo Real (WebSocket)', url: dashboard.fixedEndpoints.wsEndpoint },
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
              Gerador de APIs por Função
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            Crie chaves dedicadas escolhendo exatamente quais inteligências artificiais o projeto
            externo poderá acionar.
          </p>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nome da API / Cliente
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: App Delivery GPS + Voz"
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
            <label className="block text-xs font-medium text-slate-700 mb-2">
              Funções na Estrutura de Inteligências Artificiais
            </label>
            <div className="space-y-2">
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
            {creating ? 'Gerando API...' : 'Gerar e Liberar Nova API'}
          </button>
        </form>

        {/* Code Integration Snippet Box */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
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
              {activeSnippetKey?.name || 'Nenhuma'}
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
      </div>

      {/* API Keys Control Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Controle Administrativo de Chaves Liberadas
            </h2>
            <p className="text-xs text-slate-500">
              Libere, pause ou revogue instantaneamente qualquer API gerada para seus projetos.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {dashboard.apiKeys.length} chave(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-6">Nome & Chave</th>
                <th className="py-2.5 px-4">Projeto / Site Alvo</th>
                <th className="py-2.5 px-4">Funções Permitidas</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Chamadas</th>
                <th className="py-2.5 px-6 text-right">Ações Admin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {dashboard.apiKeys.map((k) => (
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
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {k.functions.join(' · ')}
                  </td>
                  <td className="py-3 px-4 text-xs font-medium">
                    {k.status === 'active' && <span className="text-emerald-700">Liberada</span>}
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
                        onClick={() => setSnippetKey(k)}
                        className="py-1 px-2.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                      >
                        Código
                      </button>
                      {k.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(k.id, 'paused')}
                          className="py-1 px-2.5 text-xs font-medium text-amber-800 border border-amber-200 bg-amber-50 rounded-md hover:bg-amber-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Lock className="w-3 h-3" />
                          <span>Pausar</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStatusChange(k.id, 'active')}
                          className="py-1 px-2.5 text-xs font-medium text-emerald-800 border border-emerald-200 bg-emerald-50 rounded-md hover:bg-emerald-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Unlock className="w-3 h-3" />
                          <span>Liberar</span>
                        </button>
                      )}
                      {!k.isFixedStandard && (
                        <button
                          type="button"
                          onClick={() => handleDeleteKey(k.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 cursor-pointer"
                          title="Remover chave"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
