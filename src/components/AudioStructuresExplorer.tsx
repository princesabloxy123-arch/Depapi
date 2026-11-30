import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Play, Search, Volume2 } from 'lucide-react';
import type { AudioStructure } from '../types.ts';

interface AudioStructuresExplorerProps {
  adminToken: string;
  activeApiKey: string;
}

interface StructuresResponse {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: AudioStructure[];
  facets: {
    voices: string[];
    languages: Array<{ code: string; label: string }>;
    personas: Array<{ key: string; label: string }>;
    acoustics: string[];
  };
}

export function playAudioOrFallback(
  payload: {
    audioBase64?: string | null;
    audioFallbackMode?: string;
    audioFallbackSpec?: {
      text: string;
      lang: string;
      pitch: number;
      rate: number;
      speakerBoostRecommended?: boolean;
    };
  },
  speakerBoost = false
): void {
  if (payload.audioBase64) {
    const audio = new Audio(`data:audio/wav;base64,${payload.audioBase64}`);
    if (speakerBoost && typeof window !== 'undefined' && 'AudioContext' in window) {
      try {
        const ctx = new AudioContext();
        const src = ctx.createMediaElementSource(audio);
        const gain = ctx.createGain();
        gain.gain.value = 1.65;
        src.connect(gain);
        gain.connect(ctx.destination);
      } catch {
        // Fallback to standard playback if AudioContext routing is blocked
      }
    }
    void audio.play();
    return;
  }
  if (
    payload.audioFallbackSpec &&
    typeof window !== 'undefined' &&
    'speechSynthesis' in window
  ) {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(payload.audioFallbackSpec.text);
    utter.lang = payload.audioFallbackSpec.lang || 'pt-BR';
    utter.pitch = payload.audioFallbackSpec.pitch || 1;
    utter.rate = payload.audioFallbackSpec.rate || 1;
    utter.volume = 1;
    window.speechSynthesis.speak(utter);
  }
}

export const AudioStructuresExplorer: React.FC<AudioStructuresExplorerProps> = ({
  adminToken,
  activeApiKey,
}) => {
  const [data, setData] = useState<StructuresResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [voice, setVoice] = useState('');
  const [lang, setLang] = useState('');
  const [persona, setPersona] = useState('');
  const [acoustic, setAcoustic] = useState('');
  const [page, setPage] = useState(1);

  const [sampleText, setSampleText] = useState(
    'Olá! Esta é uma demonstração em tempo real da nossa estrutura de inteligência em áudio operando pelo gateway Hismiler.'
  );
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playStatus, setPlayStatus] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchStructures = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (voice) qs.set('voice', voice);
      if (lang) qs.set('lang', lang);
      if (persona) qs.set('persona', persona);
      if (acoustic) qs.set('acoustic', acoustic);
      qs.set('page', String(page));
      qs.set('limit', '24');

      const res = await fetch(`/api/admin/audio-structures?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.ok) {
        const json = (await res.json()) as StructuresResponse;
        setData(json);
      }
    } finally {
      setLoading(false);
    }
  }, [adminToken, q, voice, lang, persona, acoustic, page]);

  useEffect(() => {
    void fetchStructures();
  }, [fetchStructures]);

  const handleTestAudio = async (structure: AudioStructure) => {
    if (!activeApiKey) {
      setPlayStatus('Nenhuma chave API ativa disponível para testar síntese.');
      return;
    }
    setPlayingId(structure.id);
    setPlayStatus(null);
    try {
      const res = await fetch('/api/v1/audio/synthesize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': activeApiKey,
          'x-project-name': 'Explorador 1.080 Estruturas',
          'x-site-url': window.location.origin,
          'x-user-id': 'admin-audio-preview',
        },
        body: JSON.stringify({
          structureId: structure.id,
          text: sampleText,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        providerUsed?: string;
        failoverTriggered?: boolean;
        latencyMs?: number;
        audioBase64?: string | null;
        audioFallbackMode?: string;
        audioFallbackSpec?: { text: string; lang: string; pitch: number; rate: number };
        message?: string;
      };
      if (!res.ok || !json.ok) {
        setPlayStatus(json.message || 'Erro ao sintetizar estrutura de áudio.');
        return;
      }
      playAudioOrFallback(json);
      setPlayStatus(
        `${structure.id} reproduzida via ${json.providerUsed} (${json.latencyMs}ms)${
          json.failoverTriggered ? ' · Failover automático aplicado' : ''
        }`
      );
    } catch {
      setPlayStatus('Falha ao conectar no endpoint de síntese de áudio.');
    } finally {
      setPlayingId(null);
    }
  };

  const handleCopyPayload = async (structure: AudioStructure) => {
    const snippet = JSON.stringify(
      {
        endpoint: '/api/v1/audio/synthesize',
        structureId: structure.id,
        voice: structure.voice,
        language: structure.language,
        text: sampleText,
      },
      null,
      2
    );
    await navigator.clipboard.writeText(snippet);
    setCopiedId(structure.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="space-y-6">
      {/* Header & Sample Text */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Catálogo de 1.080 Estruturas de Inteligência em Áudio
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Cada estrutura possui ID fixo (<span className="font-mono">AUD-0001</span> a{' '}
              <span className="font-mono">AUD-1080</span>), timbre neural, persona, idioma e perfil
              acústico prontos para sua API gerar voz conversacional.
            </p>
          </div>
          <div className="text-right font-mono tabular-nums text-xs text-slate-700">
            {data ? `${data.total.toLocaleString('pt-BR')} resultados encontrados` : 'Carregando...'}
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Texto para testar qualquer estrutura em áudio
          </label>
          <input
            type="text"
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
          />
        </div>

        {playStatus && (
          <div className="px-3.5 py-2.5 bg-blue-50 border border-blue-200 text-blue-900 rounded-lg text-xs flex items-center gap-2">
            <Volume2 className="w-4 h-4 shrink-0" />
            <span>{playStatus}</span>
          </div>
        )}
      </div>

      {/* Search & Facet Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Buscar ID, persona ou idioma..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <select
          value={voice}
          onChange={(e) => {
            setVoice(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
        >
          <option value="">Todas as Vozes (5)</option>
          {data?.facets.voices.map((v) => (
            <option key={v} value={v}>
              Voz {v}
            </option>
          ))}
        </select>

        <select
          value={persona}
          onChange={(e) => {
            setPersona(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
        >
          <option value="">Todas as Personas (12)</option>
          {data?.facets.personas.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>

        <select
          value={lang}
          onChange={(e) => {
            setLang(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
        >
          <option value="">Todos os Idiomas (6)</option>
          {data?.facets.languages.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>

        <select
          value={acoustic}
          onChange={(e) => {
            setAcoustic(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
        >
          <option value="">Todos os Perfis Acústicos (3)</option>
          {data?.facets.acoustics.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </div>

      {/* Results Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-5">Código</th>
                <th className="py-2.5 px-4">Estrutura & Persona</th>
                <th className="py-2.5 px-4">Voz / Idioma / Acústica</th>
                <th className="py-2.5 px-4">Motor Base</th>
                <th className="py-2.5 px-5 text-right">Testar / Copiar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading && !data ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                    Carregando estruturas de áudio...
                  </td>
                </tr>
              ) : data && data.items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-500">
                    Nenhuma estrutura encontrada para os filtros selecionados.
                  </td>
                </tr>
              ) : (
                data?.items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5 font-mono text-xs font-semibold text-blue-700 whitespace-nowrap">
                      {item.id}
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-xs font-semibold text-slate-900">{item.personaLabel}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 max-w-md">
                        {item.stylePrompt}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <span>{item.voice}</span>
                      <span className="mx-1.5 text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span>{item.languageLabel}</span>
                      <span className="mx-1.5 text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-slate-500">{item.acousticProfile}</span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {item.engineModel}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleTestAudio(item)}
                          disabled={playingId === item.id}
                          className="py-1.5 px-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          <span>{playingId === item.id ? 'Gerando...' : 'Ouvir'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyPayload(item)}
                          className="py-1.5 px-2.5 border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-md inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === item.id ? 'Copiado' : 'JSON'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Página {data.page} de {data.totalPages} ({data.total} opções)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-100 cursor-pointer"
              >
                Anterior
              </button>
              <button
                type="button"
                disabled={page >= data.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-md disabled:opacity-40 hover:bg-slate-100 cursor-pointer"
              >
                Próxima
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
