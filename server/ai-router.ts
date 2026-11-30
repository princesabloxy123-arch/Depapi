import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { getAudioStructureById } from './audio-structures.ts';
import { gatewayStore } from './store.ts';
import type { AudioStructure, ProviderStatus } from '../src/types.ts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const responseCache = new Map<string, CacheEntry<unknown>>();
const CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_CACHE_SIZE = 250;

export function getCacheSize(): number {
  return responseCache.size;
}

export function clearResponseCache(): number {
  const count = responseCache.size;
  responseCache.clear();
  return count;
}

function getCached<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCached<T>(key: string, value: T): void {
  if (responseCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function isQuotaOrRateError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  );
}

function updateProviderTelemetry(
  providerId: string,
  status: ProviderStatus,
  latencyMs: number | null,
  incrementSuccess = false,
  incrementFailover = false
): void {
  const state = gatewayStore.getState();
  const provider = state.providers.find((p) => p.id === providerId);
  if (!provider) return;
  provider.status = status;
  if (latencyMs !== null) provider.latencyMs = latencyMs;
  provider.lastCheckedAt = new Date().toISOString();
  if (incrementSuccess) provider.successCount += 1;
  if (incrementFailover) provider.failoverCount += 1;
}

function markQuotaBlocked(providerId: string): void {
  const state = gatewayStore.getState();
  state.metrics.quotaBlocksDetected += 1;
  updateProviderTelemetry(providerId, 'quota_blocked', null, false, true);
}

async function fetchPollinationsFallback(prompt: string, systemInstruction?: string): Promise<string> {
  const fullPrompt = systemInstruction
    ? `${systemInstruction}\n\nPergunta do usuário: ${prompt}`
    : prompt;
  const url = `https://text.pollinations.ai/${encodeURIComponent(fullPrompt)}?model=openai-fast`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'User-Agent': 'hismiler-ai-mesh/1.0' },
    });
    if (!res.ok) {
      throw new Error(`Pollinations HTTP ${res.status}`);
    }
    const text = (await res.text()).trim();
    if (!text) throw new Error('Resposta vazia do provedor de backup');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOpenSearchFallback(query: string): Promise<{
  answer: string;
  sources: Array<{ title: string; uri: string }>;
}> {
  const sources: Array<{ title: string; uri: string }> = [];
  const snippets: string[] = [];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const [ddgRes, wikiRes] = await Promise.allSettled([
      fetch(
        `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
        { signal: controller.signal, headers: { 'User-Agent': 'hismiler-ai-mesh/1.0' } }
      ),
      fetch(
        `https://pt.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=4&namespace=0&format=json`,
        { signal: controller.signal, headers: { 'User-Agent': 'hismiler-ai-mesh/1.0' } }
      ),
    ]);

    if (ddgRes.status === 'fulfilled' && ddgRes.value.ok) {
      const ddg = (await ddgRes.value.json()) as {
        AbstractText?: string;
        AbstractURL?: string;
        Heading?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };
      if (ddg.AbstractText) {
        snippets.push(ddg.AbstractText);
        if (ddg.AbstractURL) {
          sources.push({ title: ddg.Heading || 'DuckDuckGo Referência', uri: ddg.AbstractURL });
        }
      }
      if (Array.isArray(ddg.RelatedTopics)) {
        for (const t of ddg.RelatedTopics.slice(0, 3)) {
          if (t.Text && t.FirstURL) {
            snippets.push(t.Text);
            sources.push({ title: t.Text.slice(0, 64), uri: t.FirstURL });
          }
        }
      }
    }

    if (wikiRes.status === 'fulfilled' && wikiRes.value.ok) {
      const wiki = (await wikiRes.value.json()) as [string, string[], string[], string[]];
      const titles = wiki[1] || [];
      const descs = wiki[2] || [];
      const urls = wiki[3] || [];
      for (let i = 0; i < Math.min(3, titles.length); i++) {
        if (urls[i]) {
          sources.push({ title: `Wikipedia: ${titles[i]}`, uri: urls[i] });
        }
        if (descs[i]) snippets.push(`${titles[i]}: ${descs[i]}`);
      }
    }
  } finally {
    clearTimeout(timer);
  }

  let synthesized = snippets.join('\n\n').trim();
  if (!synthesized) {
    // Fallback to open LLM summary if instant search returned sparse results
    synthesized = await fetchPollinationsFallback(
      `Responda em português com fatos objetivos sobre: ${query}`
    );
  }

  return {
    answer: synthesized,
    sources,
  };
}

async function fetchOpenGpsFallback(
  query: string,
  lat?: number,
  lng?: number
): Promise<{
  answer: string;
  locations: Array<{ title: string; uri: string; lat?: number; lng?: number; address?: string }>;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const viewboxParam =
      typeof lat === 'number' && typeof lng === 'number'
        ? `&viewbox=${lng - 0.15},${lat + 0.15},${lng + 0.15},${lat - 0.15}`
        : '';
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=5&addressdetails=1${viewboxParam}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'HismilerAIMesh/1.0 (contact@hismiler-gateway.local)',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
    const items = (await res.json()) as Array<{
      display_name: string;
      lat: string;
      lon: string;
      type?: string;
    }>;

    const locations = items.map((item) => {
      const la = Number(item.lat);
      const lo = Number(item.lon);
      return {
        title: item.display_name.split(',')[0] || item.display_name,
        address: item.display_name,
        lat: la,
        lng: lo,
        uri: `https://www.google.com/maps/search/?api=1&query=${la},${lo}`,
      };
    });

    const summary =
      locations.length > 0
        ? locations
            .map((loc, idx) => `${idx + 1}. ${loc.address} (Coordenadas: ${loc.lat}, ${loc.lng})`)
            .join('\n')
        : 'Nenhum ponto geográfico específico encontrado para esta consulta.';

    return {
      answer: summary,
      locations,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface MeshChatResult {
  text: string;
  providerUsed: string;
  modelUsed: string;
  failoverTriggered: boolean;
  cacheHit: boolean;
  latencyMs: number;
  audioStructure?: AudioStructure;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  audioFallbackMode?: 'none' | 'browser_neural_speech';
  audioFallbackSpec?: {
    text: string;
    lang: string;
    pitch: number;
    rate: number;
    voiceHint: string;
  };
  searchSources?: Array<{ title: string; uri: string }>;
  gpsLocations?: Array<{ title: string; uri: string; reviewSnippets?: string[] }>;
}

export async function executeUnifiedChat(params: {
  prompt: string;
  systemInstruction?: string;
  structureId?: string;
  includeAudioResponse?: boolean;
}): Promise<MeshChatResult> {
  const start = Date.now();
  const state = gatewayStore.getState();
  const structure = params.structureId ? getAudioStructureById(params.structureId) : undefined;
  const cacheKey = `chat:${params.prompt}:${params.systemInstruction ?? ''}:${structure?.id ?? ''}:${Boolean(params.includeAudioResponse)}`;

  if (state.optimizer.smartCacheEnabled) {
    const cached = getCached<MeshChatResult>(cacheKey);
    if (cached) {
      return { ...cached, cacheHit: true, latencyMs: Date.now() - start };
    }
  }

  let text = '';
  let providerUsed = 'Gemini 4 Hydrogen (Principal)';
  let modelUsed = 'gemini-4-hydrogen';
  let failoverTriggered = false;

  const combinedInstruction = [structure?.systemInstruction, params.systemInstruction]
    .filter(Boolean)
    .join(' ');

  const ai = getGeminiClient();
  const forceBlock = state.optimizer.simulateGeminiQuotaBlock;

  if (ai && !forceBlock) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: params.prompt,
        config: {
          ...(combinedInstruction ? { systemInstruction: combinedInstruction } : {}),
          ...(state.optimizer.lowLatencyMode
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });
      text = (response.text ?? '').trim();
      updateProviderTelemetry('gemini-hydrogen-primary', 'online', Date.now() - start, true);
    } catch (err) {
      if (isQuotaOrRateError(err)) {
        markQuotaBlocked('gemini-hydrogen-primary');
      } else {
        updateProviderTelemetry('gemini-hydrogen-primary', 'degraded', Date.now() - start);
      }

      if (!state.optimizer.autoFailoverQuotaShield) {
        throw err;
      }

      failoverTriggered = true;
      // Try Gemini 3.1 Flash Lite first
      try {
        const liteStart = Date.now();
        const liteRes = await ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: params.prompt,
          config: combinedInstruction ? { systemInstruction: combinedInstruction } : undefined,
        });
        text = (liteRes.text ?? '').trim();
        providerUsed = 'Gemini 3.1 Flash Lite (Reserva Rápida)';
        modelUsed = 'gemini-3.1-flash-lite';
        updateProviderTelemetry('gemini-flash-lite-backup', 'online', Date.now() - liteStart, true, true);
      } catch {
        updateProviderTelemetry('gemini-flash-lite-backup', 'quota_blocked', null, false, true);
      }
    }
  } else if (forceBlock) {
    markQuotaBlocked('gemini-hydrogen-primary');
    if (!state.optimizer.autoFailoverQuotaShield) {
      throw new Error('429 RESOURCE_EXHAUSTED: Cota do Gemini bloqueada (Escudo Anti-Cota desativado).');
    }
    failoverTriggered = true;
  } else {
    if (!state.optimizer.autoFailoverQuotaShield) {
      throw new Error('GEMINI_API_KEY não configurada no servidor.');
    }
    failoverTriggered = true;
  }

  if (!text) {
    // Open zero-quota backup LLM
    const openStart = Date.now();
    text = await fetchPollinationsFallback(params.prompt, combinedInstruction || undefined);
    providerUsed = 'Pollinations Open AI Mesh (Sem Cota Paga)';
    modelUsed = 'openai-fast (Pollinations Open)';
    failoverTriggered = true;
    updateProviderTelemetry('pollinations-open-llm', 'online', Date.now() - openStart, true, true);
  }

  let audioBase64: string | null = null;
  let audioMimeType: string | null = null;
  let audioFallbackMode: 'none' | 'browser_neural_speech' = 'none';
  let audioFallbackSpec: MeshChatResult['audioFallbackSpec'];

  if (params.includeAudioResponse && text) {
    const synth = await executeAudioSynthesis({
      text: text.slice(0, 700),
      structureId: structure?.id || 'AUD-0001',
    });
    audioBase64 = synth.audioBase64;
    audioMimeType = synth.audioMimeType;
    audioFallbackMode = synth.audioFallbackMode;
    audioFallbackSpec = synth.audioFallbackSpec;
    if (synth.failoverTriggered) failoverTriggered = true;
  }

  const result: MeshChatResult = {
    text,
    providerUsed,
    modelUsed,
    failoverTriggered,
    cacheHit: false,
    latencyMs: Date.now() - start,
    audioStructure: structure,
    audioBase64,
    audioMimeType,
    audioFallbackMode,
    audioFallbackSpec,
  };

  if (state.optimizer.smartCacheEnabled) {
    setCached(cacheKey, result);
  }
  return result;
}

export async function executeAudioSynthesis(params: {
  text: string;
  structureId?: string;
}): Promise<{
  audioBase64: string | null;
  audioMimeType: string | null;
  providerUsed: string;
  modelUsed: string;
  failoverTriggered: boolean;
  cacheHit: boolean;
  latencyMs: number;
  structure: AudioStructure;
  audioFallbackMode: 'none' | 'browser_neural_speech';
  audioFallbackSpec: {
    text: string;
    lang: string;
    pitch: number;
    rate: number;
    voiceHint: string;
  };
}> {
  const start = Date.now();
  const state = gatewayStore.getState();
  const structure =
    getAudioStructureById(params.structureId || 'AUD-0001') || getAudioStructureById('AUD-0001')!;

  const cacheKey = `tts:${structure.id}:${params.text}`;
  if (state.optimizer.smartCacheEnabled) {
    const cached = getCached<Awaited<ReturnType<typeof executeAudioSynthesis>>>(cacheKey);
    if (cached) {
      return { ...cached, cacheHit: true, latencyMs: Date.now() - start };
    }
  }

  const chosenModel: AudioStructure['engineModel'] = state.optimizer.liteAudioConservation
    ? 'gemini-3.8-flash-lite-tts'
    : structure.engineModel;
  const providerId =
    chosenModel === 'gemini-3.8-flash-tts' ? 'gemini-audio-flagship-tts' : 'gemini-audio-lite-tts';

  const fallbackSpec = {
    text: params.text,
    lang: structure.language,
    pitch: structure.pitchHint,
    rate: structure.rateHint,
    voiceHint: `${structure.voice} (${structure.personaLabel})`,
  };

  const ai = getGeminiClient();
  const forceBlock = state.optimizer.simulateGeminiQuotaBlock;

  if (ai && !forceBlock) {
    try {
      const response = await ai.models.generateContent({
        model: chosenModel,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: params.text,
                speechMetadata: {
                  style: structure.stylePrompt,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: structure.voice,
              },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;

      if (base64Audio) {
        updateProviderTelemetry(providerId, 'online', Date.now() - start, true);
        const result = {
          audioBase64: base64Audio,
          audioMimeType: 'audio/wav',
          providerUsed:
            chosenModel === 'gemini-3.8-flash-tts'
              ? 'Gemini 3.8 Flash TTS (Multi-Voz)'
              : 'Gemini 3.8 Flash Lite TTS (Áudio Padrão)',
          modelUsed: chosenModel,
          failoverTriggered: false,
          cacheHit: false,
          latencyMs: Date.now() - start,
          structure,
          audioFallbackMode: 'none' as const,
          audioFallbackSpec: fallbackSpec,
        };
        if (state.optimizer.smartCacheEnabled) setCached(cacheKey, result);
        return result;
      }
    } catch (err) {
      if (isQuotaOrRateError(err)) {
        markQuotaBlocked(providerId);
      } else {
        updateProviderTelemetry(providerId, 'degraded', Date.now() - start);
      }
      if (!state.optimizer.autoFailoverQuotaShield) {
        throw err;
      }
    }
  } else if (forceBlock) {
    markQuotaBlocked(providerId);
    if (!state.optimizer.autoFailoverQuotaShield) {
      throw new Error('429 RESOURCE_EXHAUSTED: Cota de Áudio Gemini bloqueada.');
    }
  }

  // Zero-quota audio fallback specification
  updateProviderTelemetry('browser-neural-speech-bridge', 'online', 1, true, true);
  return {
    audioBase64: null,
    audioMimeType: null,
    providerUsed: 'Ponte Neural WebSpeech (Backup Áudio Zero-Cota)',
    modelUsed: 'web-speech-neural-bridge',
    failoverTriggered: true,
    cacheHit: false,
    latencyMs: Date.now() - start,
    structure,
    audioFallbackMode: 'browser_neural_speech',
    audioFallbackSpec: fallbackSpec,
  };
}

export async function executeAudioTranscription(params: {
  audioBase64: string;
  mimeType: string;
  prompt?: string;
}): Promise<{
  transcript: string;
  providerUsed: string;
  modelUsed: string;
  latencyMs: number;
}> {
  const start = Date.now();
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY não configurada para transcrição.');
  }
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: params.mimeType || 'audio/webm',
            data: params.audioBase64,
          },
        },
        { text: params.prompt || 'Transcreva este áudio com fidelidade em português.' },
      ],
    },
  });
  updateProviderTelemetry('gemini-transcribe-audio', 'online', Date.now() - start, true);
  return {
    transcript: (response.text ?? '').trim(),
    providerUsed: 'Gemini 3.5 Transcribe',
    modelUsed: 'gemini-3.5-transcribe',
    latencyMs: Date.now() - start,
  };
}

export async function executeRealSearch(params: {
  query: string;
  includeAudioResponse?: boolean;
  structureId?: string;
}): Promise<MeshChatResult> {
  const start = Date.now();
  const state = gatewayStore.getState();
  const structure = params.structureId ? getAudioStructureById(params.structureId) : undefined;
  const cacheKey = `search:${params.query}:${Boolean(params.includeAudioResponse)}:${structure?.id ?? ''}`;

  if (state.optimizer.smartCacheEnabled) {
    const cached = getCached<MeshChatResult>(cacheKey);
    if (cached) return { ...cached, cacheHit: true, latencyMs: Date.now() - start };
  }

  let text = '';
  let sources: Array<{ title: string; uri: string }> = [];
  let providerUsed = 'Gemini Hydrogen + Pesquisa Real Google';
  let modelUsed = 'gemini-4-hydrogen [googleSearch]';
  let failoverTriggered = false;

  const ai = getGeminiClient();
  const forceBlock = state.optimizer.simulateGeminiQuotaBlock;

  if (ai && !forceBlock) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Pesquise em tempo real e responda em português de forma clara e objetiva: ${params.query}`,
        config: {
          tools: [{ googleSearch: {} }],
          ...(state.optimizer.lowLatencyMode
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });
      text = (response.text ?? '').trim();
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      sources = chunks
        .map((c) => c.web)
        .filter((w): w is { uri: string; title: string } => Boolean(w?.uri))
        .map((w) => ({ title: w.title || w.uri, uri: w.uri }));
      updateProviderTelemetry('gemini-hydrogen-search', 'online', Date.now() - start, true);
    } catch (err) {
      if (isQuotaOrRateError(err)) {
        markQuotaBlocked('gemini-hydrogen-search');
      } else {
        updateProviderTelemetry('gemini-hydrogen-search', 'degraded', Date.now() - start);
      }
      if (!state.optimizer.autoFailoverQuotaShield) throw err;
      failoverTriggered = true;
    }
  } else if (forceBlock) {
    markQuotaBlocked('gemini-hydrogen-search');
    if (!state.optimizer.autoFailoverQuotaShield) {
      throw new Error('429 RESOURCE_EXHAUSTED: Cota de Pesquisa Gemini bloqueada.');
    }
    failoverTriggered = true;
  } else {
    if (!state.optimizer.autoFailoverQuotaShield) {
      throw new Error('GEMINI_API_KEY não configurada.');
    }
    failoverTriggered = true;
  }

  if (!text) {
    const openStart = Date.now();
    const fallback = await fetchOpenSearchFallback(params.query);
    text = fallback.answer;
    sources = fallback.sources;
    providerUsed = 'DuckDuckGo + Wikipedia Open Search (Sem Cota)';
    modelUsed = 'ddg-wiki-open-rest';
    failoverTriggered = true;
    updateProviderTelemetry(
      'duckduckgo-wikipedia-open-search',
      'online',
      Date.now() - openStart,
      true,
      true
    );
  }

  let audioBase64: string | null = null;
  let audioMimeType: string | null = null;
  let audioFallbackMode: 'none' | 'browser_neural_speech' = 'none';
  let audioFallbackSpec: MeshChatResult['audioFallbackSpec'];

  if (params.includeAudioResponse && text) {
    const synth = await executeAudioSynthesis({
      text: text.slice(0, 650),
      structureId: structure?.id || 'AUD-0037',
    });
    audioBase64 = synth.audioBase64;
    audioMimeType = synth.audioMimeType;
    audioFallbackMode = synth.audioFallbackMode;
    audioFallbackSpec = synth.audioFallbackSpec;
  }

  const result: MeshChatResult = {
    text,
    providerUsed,
    modelUsed,
    failoverTriggered,
    cacheHit: false,
    latencyMs: Date.now() - start,
    searchSources: sources,
    audioStructure: structure,
    audioBase64,
    audioMimeType,
    audioFallbackMode,
    audioFallbackSpec,
  };

  if (state.optimizer.smartCacheEnabled) setCached(cacheKey, result);
  return result;
}

export async function executeGoogleGps(params: {
  query: string;
  latitude?: number;
  longitude?: number;
  includeAudioResponse?: boolean;
  structureId?: string;
}): Promise<MeshChatResult> {
  const start = Date.now();
  const state = gatewayStore.getState();
  const structure = params.structureId ? getAudioStructureById(params.structureId) : undefined;
  const lat = typeof params.latitude === 'number' && !Number.isNaN(params.latitude) ? params.latitude : undefined;
  const lng = typeof params.longitude === 'number' && !Number.isNaN(params.longitude) ? params.longitude : undefined;

  const cacheKey = `gps:${params.query}:${lat ?? ''}:${lng ?? ''}:${Boolean(params.includeAudioResponse)}`;
  if (state.optimizer.smartCacheEnabled) {
    const cached = getCached<MeshChatResult>(cacheKey);
    if (cached) return { ...cached, cacheHit: true, latencyMs: Date.now() - start };
  }

  let text = '';
  let gpsLocations: Array<{ title: string; uri: string; reviewSnippets?: string[] }> = [];
  let providerUsed = 'Gemini Hydrogen + GPS Padrão Google Maps';
  let modelUsed = 'gemini-4-hydrogen [googleMaps]';
  let failoverTriggered = false;

  const ai = getGeminiClient();
  const forceBlock = state.optimizer.simulateGeminiQuotaBlock;

  if (ai && !forceBlock) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Atue como guia GPS padrão Google em português. Responda com locais exatos, distâncias ou orientações de rota para: ${params.query}`,
        config: {
          tools: [{ googleMaps: {} }],
          ...(lat !== undefined && lng !== undefined
            ? {
                toolConfig: {
                  retrievalConfig: {
                    latLng: { latitude: lat, longitude: lng },
                  },
                },
              }
            : {}),
        },
      });

      text = (response.text ?? '').trim();
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      gpsLocations = chunks
        .map((c) => c.maps)
        .filter((m): m is NonNullable<typeof m> => Boolean(m?.uri))
        .map((m) => ({
          title: m.title || 'Local no Google Maps',
          uri: m.uri!,
          reviewSnippets: m.placeAnswerSources?.reviewSnippets
            ?.map((r) => (typeof r === 'string' ? r : JSON.stringify(r)))
            .filter(Boolean),
        }));
      updateProviderTelemetry('gemini-hydrogen-google-gps', 'online', Date.now() - start, true);
    } catch (err) {
      if (isQuotaOrRateError(err)) {
        markQuotaBlocked('gemini-hydrogen-google-gps');
      } else {
        updateProviderTelemetry('gemini-hydrogen-google-gps', 'degraded', Date.now() - start);
      }
      if (!state.optimizer.autoFailoverQuotaShield) throw err;
      failoverTriggered = true;
    }
  } else if (forceBlock) {
    markQuotaBlocked('gemini-hydrogen-google-gps');
    if (!state.optimizer.autoFailoverQuotaShield) {
      throw new Error('429 RESOURCE_EXHAUSTED: Cota de GPS Google bloqueada.');
    }
    failoverTriggered = true;
  } else {
    if (!state.optimizer.autoFailoverQuotaShield) {
      throw new Error('GEMINI_API_KEY não configurada.');
    }
    failoverTriggered = true;
  }

  if (!text) {
    const openStart = Date.now();
    const fallback = await fetchOpenGpsFallback(params.query, lat, lng);
    text = fallback.answer;
    gpsLocations = fallback.locations.map((l) => ({ title: l.title, uri: l.uri }));
    providerUsed = 'OpenStreetMap Nominatim GPS (Backup Aberto)';
    modelUsed = 'osm-nominatim-v1';
    failoverTriggered = true;
    updateProviderTelemetry('osm-nominatim-open-gps', 'online', Date.now() - openStart, true, true);
  }

  let audioBase64: string | null = null;
  let audioMimeType: string | null = null;
  let audioFallbackMode: 'none' | 'browser_neural_speech' = 'none';
  let audioFallbackSpec: MeshChatResult['audioFallbackSpec'];

  if (params.includeAudioResponse && text) {
    const synth = await executeAudioSynthesis({
      text: text.slice(0, 650),
      structureId: structure?.id || 'AUD-0019',
    });
    audioBase64 = synth.audioBase64;
    audioMimeType = synth.audioMimeType;
    audioFallbackMode = synth.audioFallbackMode;
    audioFallbackSpec = synth.audioFallbackSpec;
  }

  const result: MeshChatResult = {
    text,
    providerUsed,
    modelUsed,
    failoverTriggered,
    cacheHit: false,
    latencyMs: Date.now() - start,
    gpsLocations,
    audioStructure: structure,
    audioBase64,
    audioMimeType,
    audioFallbackMode,
    audioFallbackSpec,
  };

  if (state.optimizer.smartCacheEnabled) setCached(cacheKey, result);
  return result;
}

export async function runLiveDiagnosticProbes(): Promise<{
  checkedAt: string;
  results: Array<{ id: string; name: string; status: ProviderStatus; latencyMs: number | null; detail: string }>;
}> {
  const state = gatewayStore.getState();
  const checkedAt = new Date().toISOString();
  const results: Array<{
    id: string;
    name: string;
    status: ProviderStatus;
    latencyMs: number | null;
    detail: string;
  }> = [];

  // 1. Probe Gemini 4 Hydrogen
  const ai = getGeminiClient();
  if (state.optimizer.simulateGeminiQuotaBlock) {
    for (const p of state.providers.filter((x) => x.tier === 'free_gemini')) {
      p.status = 'quota_blocked';
      p.lastCheckedAt = checkedAt;
      results.push({
        id: p.id,
        name: p.name,
        status: 'quota_blocked',
        latencyMs: null,
        detail: 'Modo de simulação de bloqueio de cota ativo · Backup automático assumindo tráfego.',
      });
    }
  } else if (ai) {
    const t0 = Date.now();
    try {
      await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: 'Responda apenas: OK',
        config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      });
      const ms = Date.now() - t0;
      for (const p of state.providers.filter((x) => x.tier === 'free_gemini')) {
        p.status = 'online';
        p.latencyMs = ms;
        p.lastCheckedAt = checkedAt;
        results.push({
          id: p.id,
          name: p.name,
          status: 'online',
          latencyMs: ms,
          detail: `Conectado via SDK servidor (${ms}ms)`,
        });
      }
    } catch (err) {
      const blocked = isQuotaOrRateError(err);
      const status: ProviderStatus = blocked ? 'quota_blocked' : 'degraded';
      for (const p of state.providers.filter((x) => x.tier === 'free_gemini')) {
        p.status = status;
        p.lastCheckedAt = checkedAt;
        results.push({
          id: p.id,
          name: p.name,
          status,
          latencyMs: null,
          detail: err instanceof Error ? err.message.slice(0, 140) : 'Falha na sonda Gemini',
        });
      }
    }
  } else {
    for (const p of state.providers.filter((x) => x.tier === 'free_gemini')) {
      p.status = 'degraded';
      p.lastCheckedAt = checkedAt;
      results.push({
        id: p.id,
        name: p.name,
        status: 'degraded',
        latencyMs: null,
        detail: 'GEMINI_API_KEY ausente · Malha operando em backup aberto gratuito.',
      });
    }
  }

  // 2. Probe Open Zero-Quota Backup Mesh in parallel
  const openProbes = await Promise.allSettled([
    (async () => {
      const t = Date.now();
      const r = await fetch('https://text.pollinations.ai/ok?model=openai-fast', {
        signal: AbortSignal.timeout(6000),
      });
      return { id: 'pollinations-open-llm', ok: r.ok, ms: Date.now() - t };
    })(),
    (async () => {
      const t = Date.now();
      const r = await fetch('https://api.duckduckgo.com/?q=brasil&format=json', {
        signal: AbortSignal.timeout(6000),
      });
      return { id: 'duckduckgo-wikipedia-open-search', ok: r.ok, ms: Date.now() - t };
    })(),
    (async () => {
      const t = Date.now();
      const r = await fetch('https://nominatim.openstreetmap.org/search?q=Sao+Paulo&format=json&limit=1', {
        signal: AbortSignal.timeout(6000),
        headers: { 'User-Agent': 'HismilerAIMesh/1.0' },
      });
      return { id: 'osm-nominatim-open-gps', ok: r.ok, ms: Date.now() - t };
    })(),
  ]);

  for (const res of openProbes) {
    if (res.status === 'fulfilled') {
      const p = state.providers.find((x) => x.id === res.value.id);
      if (p) {
        p.status = res.value.ok ? 'online' : 'degraded';
        p.latencyMs = res.value.ms;
        p.lastCheckedAt = checkedAt;
        results.push({
          id: p.id,
          name: p.name,
          status: p.status,
          latencyMs: res.value.ms,
          detail: res.value.ok ? `Backup aberto pronto (${res.value.ms}ms)` : 'Resposta degradada',
        });
      }
    }
  }

  const speechBridge = state.providers.find((x) => x.id === 'browser-neural-speech-bridge');
  if (speechBridge) {
    speechBridge.status = 'online';
    speechBridge.latencyMs = 1;
    speechBridge.lastCheckedAt = checkedAt;
    results.push({
      id: speechBridge.id,
      name: speechBridge.name,
      status: 'online',
      latencyMs: 1,
      detail: 'Ponte de síntese neural sem cota sempre disponível',
    });
  }

  gatewayStore.save();
  return { checkedAt, results };
}
