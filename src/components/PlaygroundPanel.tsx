import React, { useRef, useState } from 'react';
import { ExternalLink, Globe, MapPin, Mic, Send, Square, Volume2 } from 'lucide-react';
import { playAudioOrFallback } from './AudioStructuresExplorer.tsx';

interface PlaygroundPanelProps {
  activeApiKey: string;
}

interface GatewayResponse {
  ok?: boolean;
  text?: string;
  providerUsed?: string;
  modelUsed?: string;
  failoverTriggered?: boolean;
  cacheHit?: boolean;
  latencyMs?: number;
  audioBase64?: string | null;
  audioFallbackMode?: string;
  audioFallbackSpec?: { text: string; lang: string; pitch: number; rate: number };
  searchSources?: Array<{ title: string; uri: string }>;
  gpsLocations?: Array<{ title: string; uri: string; reviewSnippets?: string[] }>;
  message?: string;
}

export const PlaygroundPanel: React.FC<PlaygroundPanelProps> = ({ activeApiKey }) => {
  const [mode, setMode] = useState<'audio_chat' | 'search' | 'gps'>('audio_chat');
  const [prompt, setPrompt] = useState(
    'Qual a distância do centro de São Paulo até o Aeroporto de Guarulhos e como está o trânsito?'
  );
  const [structureId, setStructureId] = useState('AUD-0001');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<GatewayResponse | null>(null);

  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const handleGetGps = () => {
    if (!navigator.geolocation) {
      setGeoStatus('Geolocalização não suportada neste navegador.');
      return;
    }
    setGeoStatus('Obtendo coordenadas GPS do dispositivo...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoStatus(
          `GPS ativo: ${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`
        );
      },
      () => {
        setGeoStatus('Permissão de GPS negada. Você ainda pode consultar qualquer endereço por texto.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleToggleMic = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = async () => {
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.split(',')[1] || '';
          if (!base64 || !activeApiKey) return;
          setLoading(true);
          try {
            const res = await fetch('/api/v1/audio/transcribe', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-api-key': activeApiKey,
                'x-project-name': 'Playground Áudio & Voz',
                'x-site-url': window.location.origin,
                'x-user-id': 'playground-mic',
              },
              body: JSON.stringify({ audioBase64: base64, mimeType: 'audio/webm' }),
            });
            const json = (await res.json()) as { ok?: boolean; transcript?: string };
            if (json.ok && json.transcript) {
              setPrompt(json.transcript);
            }
          } finally {
            setLoading(false);
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setGeoStatus('Microfone indisponível ou permissão recusada.');
    }
  };

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || !activeApiKey) return;
    setLoading(true);
    setResponse(null);

    try {
      const res = await fetch('/api/v1/gateway', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': activeApiKey,
          'x-project-name': 'Playground Oficial Hismiler',
          'x-site-url': window.location.origin,
          'x-user-id': 'admin-playground',
        },
        body: JSON.stringify({
          mode,
          prompt: prompt.trim(),
          structureId,
          includeAudio,
          ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
        }),
      });
      const json = (await res.json()) as GatewayResponse;
      setResponse(json);
      if (json.ok && includeAudio) {
        playAudioOrFallback(json);
      }
    } catch {
      setResponse({ ok: false, message: 'Falha ao chamar o gateway unificado.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Laboratório Ao Vivo: Conversa em Áudio, Pesquisa Real & GPS Google
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Todas as consultas passam pelo Gateway Fixo (<span className="font-mono">/api/v1/gateway</span>)
              com failover anti-cota e registro em tempo real.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('audio_chat')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                mode === 'audio_chat' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Conversa em Áudio</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('search')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                mode === 'search' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Pesquisa Real</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('gps')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                mode === 'gps' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>GPS Padrão Google</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleExecute} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Estrutura de Áudio (AUD-0001 a AUD-1080)
              </label>
              <input
                type="text"
                value={structureId}
                onChange={(e) => setStructureId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>

            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAudio}
                  onChange={(e) => setIncludeAudio(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Responder falando em áudio neural</span>
              </label>
            </div>

            <div className="flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={handleGetGps}
                className="py-2 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5 text-blue-600" />
                <span>Capturar Meu GPS</span>
              </button>
              <button
                type="button"
                onClick={handleToggleMic}
                className={`py-2 px-3 text-xs font-medium rounded-lg border inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                  recording
                    ? 'bg-red-50 border-red-300 text-red-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {recording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{recording ? 'Parar Voz' : 'Falar'}</span>
              </button>
            </div>
          </div>

          {geoStatus && (
            <div className="text-xs text-slate-600 font-mono">{geoStatus}</div>
          )}

          <div className="flex gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Pergunte algo para áudio conversacional, pesquisa real ou GPS Google..."
              className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={loading || !activeApiKey}
              className="py-2.5 px-5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{loading ? 'Processando...' : 'Enviar para API'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Response View */}
      {response && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 text-xs text-slate-500">
            <div>
              Motor utilizado:{' '}
              <span className="font-semibold text-slate-900">{response.providerUsed}</span>
              {response.failoverTriggered && (
                <span className="ml-2 text-amber-700 font-medium">
                  · Failover Anti-Cota Ativado
                </span>
              )}
              {response.cacheHit && (
                <span className="ml-2 text-emerald-700 font-medium">· Cache Instantâneo</span>
              )}
            </div>
            <div className="font-mono tabular-nums">{response.latencyMs ?? 0} ms</div>
          </div>

          {response.ok === false ? (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
              {response.message}
            </div>
          ) : (
            <>
              <div className="text-sm text-slate-900 whitespace-pre-wrap leading-relaxed">
                {response.text}
              </div>

              {(response.audioBase64 || response.audioFallbackSpec) && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => playAudioOrFallback(response)}
                    className="py-1.5 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Ouvir Resposta Novamente</span>
                  </button>
                </div>
              )}

              {response.searchSources && response.searchSources.length > 0 && (
                <div className="pt-3 border-t border-slate-100">
                  <div className="text-xs font-semibold text-slate-700 mb-2">
                    Fontes Reais da Pesquisa
                  </div>
                  <div className="space-y-1.5">
                    {response.searchSources.map((src, i) => (
                      <a
                        key={`${src.uri}-${i}`}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 text-xs text-blue-600 hover:underline"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {response.gpsLocations && response.gpsLocations.length > 0 && (
                <div className="pt-3 border-t border-slate-100">
                  <div className="text-xs font-semibold text-slate-700 mb-2">
                    Locais & Links Google Maps (GPS)
                  </div>
                  <div className="space-y-2">
                    {response.gpsLocations.map((loc, i) => (
                      <div key={`${loc.uri}-${i}`} className="text-xs">
                        <a
                          href={loc.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-blue-600 font-medium hover:underline"
                        >
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span>{loc.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
