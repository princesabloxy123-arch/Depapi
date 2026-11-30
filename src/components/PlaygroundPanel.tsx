import React, { useRef, useState } from 'react';
import {
  Camera,
  ExternalLink,
  Film,
  Globe,
  MapPin,
  Mic,
  Send,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react';
import { playAudioOrFallback } from './AudioStructuresExplorer.tsx';

interface PlaygroundPanelProps {
  activeApiKey: string;
}

type PlaygroundMode = 'universal' | 'audio_speaker' | 'search' | 'gps' | 'photo' | 'video';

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
  audioFallbackSpec?: {
    text: string;
    lang: string;
    pitch: number;
    rate: number;
    speakerBoostRecommended?: boolean;
  };
  searchSources?: Array<{ title: string; uri: string }>;
  gpsLocations?: Array<{ title: string; uri: string; reviewSnippets?: string[] }>;
  photos?: Array<{ title: string; imageUrl: string; sourcePage: string; origin: string }>;
  videos?: Array<{ title: string; videoUrl: string; sourcePage: string; origin: string }>;
  enginesQueried?: string[];
  message?: string;
}

export const PlaygroundPanel: React.FC<PlaygroundPanelProps> = ({ activeApiKey }) => {
  const [mode, setMode] = useState<PlaygroundMode>('universal');
  const [prompt, setPrompt] = useState(
    'Cristo Redentor Rio de Janeiro rotas, fotos, vídeos e previsão em tempo real'
  );
  const [structureId, setStructureId] = useState('AUD-0001');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [speakerBoost, setSpeakerBoost] = useState(true);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [uploadedPhoto, setUploadedPhoto] = useState<{
    base64: string;
    mimeType: string;
    name: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<GatewayResponse | null>(null);

  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.split(',')[1] || '';
      if (base64) {
        setUploadedPhoto({ base64, mimeType: file.type || 'image/jpeg', name: file.name });
      }
    };
    reader.readAsDataURL(file);
  };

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
        setGeoStatus(
          'Permissão de GPS negada. Você ainda pode consultar qualquer endereço por texto.'
        );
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
                'x-project-name': 'Playground Universal Hismiler',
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
          speakerBoost,
          ...(coords ? { latitude: coords.lat, longitude: coords.lng } : {}),
          ...(uploadedPhoto
            ? { imageBase64: uploadedPhoto.base64, mimeType: uploadedPhoto.mimeType }
            : {}),
        }),
      });
      const json = (await res.json()) as GatewayResponse;
      setResponse(json);
      if (json.ok && includeAudio) {
        playAudioOrFallback(json, speakerBoost);
      }
    } catch {
      setResponse({ ok: false, message: 'Falha ao chamar o gateway unificado.' });
    } finally {
      setLoading(false);
    }
  };

  const tabs: Array<{
    id: PlaygroundMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'universal', label: 'Busca Universal', icon: Sparkles },
    { id: 'audio_speaker', label: 'Áudio & Alto-Falante', icon: Volume2 },
    { id: 'search', label: 'Pesquisa Real', icon: Globe },
    { id: 'gps', label: 'GPS Google', icon: MapPin },
    { id: 'photo', label: 'Foto & Visão', icon: Camera },
    { id: 'video', label: 'Vídeo IA', icon: Film },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Laboratório Universal: Busca por Tudo, Foto, GPS, Vídeo, Alto-Falante & Texto
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Teste o motor universal que já opera em todas as suas APIs geradas e na API Padrão
              Fixa.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {tabs.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMode(t.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap ${
                    mode === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <form onSubmit={handleExecute} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Estrutura de Voz (AUD-0001 a 1080)
              </label>
              <input
                type="text"
                value={structureId}
                onChange={(e) => setStructureId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900"
              />
            </div>

            <div className="flex flex-col justify-end gap-1.5">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAudio}
                  onChange={(e) => setIncludeAudio(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Responder em Áudio</span>
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={speakerBoost}
                  onChange={(e) => setSpeakerBoost(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Amplificar Alto-Falante (1.6x)</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Anexar Foto p/ Visão IA (Opcional)
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={handlePhotoUpload}
                className="w-full text-[11px] text-slate-600 file:mr-2 file:py-1.5 file:px-2.5 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
              />
            </div>

            <div className="flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={handleGetGps}
                className="py-2 px-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5 text-blue-600" />
                <span>Meu GPS</span>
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

          {(geoStatus || uploadedPhoto) && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 font-mono">
              {geoStatus && <span>{geoStatus}</span>}
              {uploadedPhoto && (
                <span>
                  Foto anexada: {uploadedPhoto.name}{' '}
                  <button
                    type="button"
                    onClick={() => setUploadedPhoto(null)}
                    className="text-red-600 hover:underline ml-1 cursor-pointer"
                  >
                    Remover
                  </button>
                </span>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Pergunte ou busque qualquer coisa em tempo real..."
              className="flex-1 px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={loading || !activeApiKey}
              className="py-2.5 px-5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium rounded-lg inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{loading ? 'Consultando...' : 'Executar Busca'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Response View */}
      {response && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 text-xs text-slate-500">
            <div>
              Motor principal:{' '}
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

          {response.enginesQueried && response.enginesQueried.length > 0 && (
            <div className="text-xs text-slate-500">
              Motores acionados em paralelo: {response.enginesQueried.join(' · ')}
            </div>
          )}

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
                <div>
                  <button
                    type="button"
                    onClick={() => playAudioOrFallback(response, speakerBoost)}
                    className="py-1.5 px-3 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Tocar no Alto-Falante</span>
                  </button>
                </div>
              )}

              {/* Photos Grid */}
              {response.photos && response.photos.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  <div className="text-xs font-semibold text-slate-700 mb-3">
                    Fotos & Imagens Retornadas em Tempo Real
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {response.photos.map((photo, idx) => (
                      <a
                        key={`${photo.imageUrl}-${idx}`}
                        href={photo.sourcePage}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 hover:border-blue-400 transition-colors block"
                      >
                        <img
                          src={photo.imageUrl}
                          alt={photo.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-36 object-cover bg-slate-100"
                        />
                        <div className="p-2.5">
                          <div className="text-xs font-medium text-slate-900 truncate">
                            {photo.title}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {photo.origin}
                          </div>
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* Videos Grid */}
              {response.videos && response.videos.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
                  <div className="text-xs font-semibold text-slate-700 mb-3">
                    Vídeos Abertos Retornados em Tempo Real
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {response.videos.map((vid, idx) => (
                      <div
                        key={`${vid.videoUrl}-${idx}`}
                        className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50"
                      >
                        <video
                          controls
                          preload="metadata"
                          src={vid.videoUrl}
                          className="w-full h-44 bg-slate-900"
                        />
                        <div className="p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-900 truncate">
                              {vid.title}
                            </div>
                            <div className="text-[11px] text-slate-500">{vid.origin}</div>
                          </div>
                          <a
                            href={vid.sourcePage}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-blue-600 hover:underline shrink-0 inline-flex items-center gap-1"
                          >
                            <span>Abrir</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Search Sources */}
              {response.searchSources && response.searchSources.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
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

              {/* GPS Locations */}
              {response.gpsLocations && response.gpsLocations.length > 0 && (
                <div className="pt-4 border-t border-slate-100">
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
