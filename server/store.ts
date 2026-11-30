import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createSignedApiKey, verifySignedApiKey } from './auth.ts';
import {
  getSharedKvCredentials,
  getSharedKvRuntimeStatus,
  pullSharedKvJson,
  pushSharedKvJson,
} from './shared-kv.ts';
import type {
  ActiveUserSession,
  ApiKeyFunction,
  ApiKeyRecord,
  ApiKeyUsageBreakdown,
  ConnectedSiteSession,
  ConnectionChannel,
  CustomApiEndpoint,
  CustomApiSweepMode,
  FreeAiProvider,
  OptimizerConfig,
  TelemetryLog,
} from '../src/types.ts';

export interface PersistentStoreData {
  adminPasscodeHash: string | null;
  adminPasscodeSalt: string | null;
  apiKeys: ApiKeyRecord[];
  revokedKeyIds: string[];
  customApis: CustomApiEndpoint[];
  optimizer: OptimizerConfig;
  providers: FreeAiProvider[];
  connectedSites: ConnectedSiteSession[];
  activeUsers: ActiveUserSession[];
  telemetryLogs: TelemetryLog[];
  metrics: {
    totalRequests: number;
    cacheHits: number;
    quotaBlocksDetected: number;
    failoversExecuted: number;
    totalLatencyMs: number;
  };
}

export function createEmptyUsageBreakdown(): ApiKeyUsageBreakdown {
  return {
    universal: 0,
    robot: 0,
    search: 0,
    gps: 0,
    photo: 0,
    video: 0,
    audio: 0,
    custom: 0,
    ping: 0,
  };
}

function classifyUsageBucket(endpoint: string): keyof ApiKeyUsageBreakdown {
  const ep = endpoint.toLowerCase();
  if (ep.includes('/custom/') || ep.includes('/chat/completions') || ep.includes('/responses') || ep === '/v1' || ep === '/api/v1') {
    return 'custom';
  }
  if (ep.includes('/robot')) return 'robot';
  if (ep.includes('/universal') || ep.includes('/sweep') || ep.includes('/architecture') || ep.includes('/completions')) {
    return 'universal';
  }
  if (ep.includes('/search')) return 'search';
  if (ep.includes('/gps')) return 'gps';
  if (ep.includes('/photo') || ep.includes('/images/')) return 'photo';
  if (ep.includes('/video')) return 'video';
  if (ep.includes('/audio') || ep.includes('/structures/audio')) return 'audio';
  if (ep.includes('/ping') || ep.includes('/models') || ep === '/ws') return 'ping';
  return 'universal';
}

const DATA_DIR =
  process.env.VERCEL === '1'
    ? path.resolve('/tmp', 'hismiler-data')
    : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'gateway-store.json');

export const ALL_KEY_FUNCTIONS: ApiKeyFunction[] = [
  'omni_all',
  'universal_realtime',
  'audio_chat',
  'audio_speaker',
  'audio_tts_1000',
  'real_search',
  'google_gps',
  'photo_vision',
  'video_ai',
];

function createDefaultProviders(): FreeAiProvider[] {
  return [
    {
      id: 'gemini-hydrogen-universal',
      name: 'Gemini Hydrogen Universal (Busca Tudo em Tempo Real)',
      modelId: 'gemini-4-hydrogen [universal-mesh]',
      providerFamily: 'Google Gemini + Malha Paralela',
      category: 'universal_realtime',
      tier: 'free_gemini',
      quotaPolicy: 'Orquestração gratuita em tempo real across Foto, GPS, Vídeo, Áudio e Texto',
      roleInMesh: 'Executa busca universal simultânea conectando todos os motores da API',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Motor universal integrado automaticamente em todas as chaves novas e existentes.',
    },
    {
      id: 'universal-open-aggregator',
      name: 'Agregador Aberto Universal (Zero-Cota Multicanal)',
      modelId: 'open-universal-mesh-v2',
      providerFamily: 'Rede Aberta Gratuita',
      category: 'universal_realtime',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Sem cota paga ou bloqueio',
      roleInMesh: 'Combina DuckDuckGo, Wikipedia, Wikimedia Fotos/Vídeos, OSM GPS e Pollinations',
      priority: 2,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Garante resposta universal completa em tempo real mesmo quando o Gemini bloqueia.',
    },
    {
      id: 'gemini-hydrogen-primary',
      name: 'Gemini 4 Hydrogen (Texto Principal)',
      modelId: 'gemini-4-hydrogen',
      providerFamily: 'Google Gemini SDK',
      category: 'text_chat',
      tier: 'free_gemini',
      quotaPolicy: 'Camada Grátis Gemini · Failover automático se 429',
      roleInMesh: 'Motor primário de raciocínio, diálogo e orquestração da malha',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Modelo principal de alta velocidade conectado à estrutura central do gateway.',
    },
    {
      id: 'gemini-flash-lite-backup',
      name: 'Gemini 3.1 Flash Lite (Reserva Rápida)',
      modelId: 'gemini-3.1-flash-lite',
      providerFamily: 'Google Gemini SDK',
      category: 'text_chat',
      tier: 'free_gemini',
      quotaPolicy: 'Camada Grátis Gemini · Baixo consumo de cota',
      roleInMesh: 'Reserva imediata para texto rápido e economia de cota',
      priority: 2,
      status: 'standby',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Acionado automaticamente no Modo Baixa Latência ou contenção de tráfego.',
    },
    {
      id: 'pollinations-open-llm',
      name: 'Pollinations OpenAI-Fast (Backup Texto Sem Cota)',
      modelId: 'openai-fast (Pollinations Open)',
      providerFamily: 'Rede Aberta Gratuita',
      category: 'text_chat',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Sem bloqueio de cota paga',
      roleInMesh: 'Backup estrutural primário anti-bloqueio quando Gemini retorna 429',
      priority: 3,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Estrutura aberta gratuita acionada instantaneamente pelo escudo anti-cota.',
    },
    {
      id: 'pollinations-mistral-backup',
      name: 'Pollinations Mistral Open (Backup Texto Secundário)',
      modelId: 'mistral (Pollinations Open)',
      providerFamily: 'Rede Aberta Gratuita',
      category: 'text_chat',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Redundância dupla de texto',
      roleInMesh: 'Segunda camada de redundância gratuita caso o backup primário oscile',
      priority: 4,
      status: 'standby',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Assegura continuidade de texto em múltiplas plataformas simultaneamente.',
    },
    {
      id: 'gemini-audio-lite-tts',
      name: 'Gemini 3.8 Flash Lite TTS (Áudio Padrão)',
      modelId: 'gemini-3.8-flash-lite-tts',
      providerFamily: 'Google Gemini Audio',
      category: 'audio_tts',
      tier: 'free_gemini',
      quotaPolicy: 'Camada Grátis Áudio · WAV 24kHz mono',
      roleInMesh: 'Motor principal para as 1.080+ estruturas de voz conversacional',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Sintetiza voz neural real com estilos e personas customizadas em 6 idiomas.',
    },
    {
      id: 'gemini-audio-flagship-tts',
      name: 'Gemini 3.8 Flash TTS (Multi-Voz / Podcast)',
      modelId: 'gemini-3.8-flash-tts',
      providerFamily: 'Google Gemini Audio',
      category: 'audio_tts',
      tier: 'free_gemini',
      quotaPolicy: 'Camada Áudio Avançado · Backchanneling natural',
      roleInMesh: 'Diálogos multi-locutores, respirações e design vocal',
      priority: 2,
      status: 'standby',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Utilizado quando a estrutura selecionada exige locução expressiva.',
    },
    {
      id: 'browser-neural-speech-bridge',
      name: 'Alto-Falante Neural WebAudio + WebSpeech (Zero-Cota)',
      modelId: 'webaudio-speaker-boost-v1',
      providerFamily: 'Estrutura Aberta Alto-Falante',
      category: 'audio_speaker',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Saída amplificada ilimitada',
      roleInMesh: 'Controla ganho de alto-falante e garante voz contínua sem cota',
      priority: 1,
      status: 'online',
      latencyMs: 1,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Reproduz áudio com amplificação limpa no alto-falante e fallback imediato.',
    },
    {
      id: 'streamelements-open-tts',
      name: 'Open HTTP Voice TTS (Backup Voz Remoto)',
      modelId: 'open-voice-http-tts',
      providerFamily: 'Rede Aberta Áudio',
      category: 'audio_speaker',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Backup de alto-falante em rede',
      roleInMesh: 'Alternativa de síntese de voz MP3 aberta para players externos',
      priority: 2,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Fornece fluxo alternativo caso o dispositivo cliente não possua voz nativa.',
    },
    {
      id: 'gemini-transcribe-audio',
      name: 'Gemini 3.5 Transcribe (Escuta e Transcrição)',
      modelId: 'gemini-3.5-transcribe',
      providerFamily: 'Google Gemini Audio',
      category: 'audio_transcribe',
      tier: 'free_gemini',
      quotaPolicy: 'Camada Grátis · Transcrição MP3/WAV/WEBM',
      roleInMesh: 'Converte voz do usuário em texto para conversa bidirecional',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Recebe áudio capturado nos aplicativos conectados e transforma em texto.',
    },
    {
      id: 'gemini-hydrogen-search',
      name: 'Gemini Hydrogen + Pesquisa Real Google',
      modelId: 'gemini-4-hydrogen [googleSearch]',
      providerFamily: 'Google Search Grounding',
      category: 'real_search',
      tier: 'free_gemini',
      quotaPolicy: 'Grounding em tempo real com fontes verificadas',
      roleInMesh: 'Busca fatos atuais na web com citações de links reais',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Executa pesquisa real na internet e retorna resposta sintetizada + URLs oficiais.',
    },
    {
      id: 'duckduckgo-wikipedia-open-search',
      name: 'DuckDuckGo + Wikipedia Open Search (Sem Cota)',
      modelId: 'ddg-wiki-open-rest',
      providerFamily: 'Rede Aberta Gratuita',
      category: 'real_search',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Sem chave paga',
      roleInMesh: 'Backup automático de pesquisa real quando Gemini Search bloqueia',
      priority: 2,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Consulta APIs públicas abertas (DuckDuckGo e Wikipedia REST) em tempo real.',
    },
    {
      id: 'open-meteo-realtime',
      name: 'Open-Meteo Clima & Tempo Real (Sem Cota)',
      modelId: 'open-meteo-forecast-v1',
      providerFamily: 'Rede Aberta Meteorológica',
      category: 'real_search',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Dados meteorológicos ao vivo',
      roleInMesh: 'Enriquece buscas em tempo real sobre clima, temperatura e previsão',
      priority: 3,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Fornece dados meteorológicos ao vivo gratuitos integrados ao motor universal.',
    },
    {
      id: 'gemini-hydrogen-google-gps',
      name: 'Gemini Hydrogen + GPS Padrão Google Maps',
      modelId: 'gemini-4-hydrogen [googleMaps]',
      providerFamily: 'Google Maps Grounding',
      category: 'google_gps',
      tier: 'free_gemini',
      quotaPolicy: 'Geolocalização e locais com links Google Maps',
      roleInMesh: 'Rotas, endereços, locais próximos e coordenadas padrão Google',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Usa latitude/longitude em tempo real para retornar lugares e links Google Maps.',
    },
    {
      id: 'osm-nominatim-open-gps',
      name: 'OpenStreetMap Nominatim GPS (Backup Aberto)',
      modelId: 'osm-nominatim-v1',
      providerFamily: 'Rede Aberta Geoespacial',
      category: 'google_gps',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Geocodificação aberta global',
      roleInMesh: 'Backup GPS geográfico caso a cota Google Maps/Gemini bloqueie',
      priority: 2,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Fornece coordenadas exatas, endereços e links compatíveis com Google Maps.',
    },
    {
      id: 'osrm-open-routing-gps',
      name: 'OSRM Rotas & Distâncias GPS (Backup Navegação)',
      modelId: 'osrm-router-v1',
      providerFamily: 'Rede Aberta Geoespacial',
      category: 'google_gps',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Cálculo real de distância e trajeto',
      roleInMesh: 'Calcula rotas e tempos de percurso entre coordenadas sem cota paga',
      priority: 3,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Complementa o GPS gratuito com estimativas reais de trajeto rodoviário.',
    },
    {
      id: 'gemini-hydrogen-vision',
      name: 'Gemini Hydrogen Visão (Análise de Fotos)',
      modelId: 'gemini-4-hydrogen [multimodal-vision]',
      providerFamily: 'Google Gemini Multimodal',
      category: 'photo_vision',
      tier: 'free_gemini',
      quotaPolicy: 'Camada Grátis · Leitura de fotos, OCR e cenas',
      roleInMesh: 'Analisa imagens enviadas por aplicativos em tempo real',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Interpreta fotos, documentos, placas e objetos enviados em base64.',
    },
    {
      id: 'wikimedia-open-photos',
      name: 'Wikimedia Commons Fotos Reais (Busca Aberta)',
      modelId: 'wikimedia-commons-image-api',
      providerFamily: 'Rede Aberta Multimídia',
      category: 'photo_vision',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Banco global de fotos reais',
      roleInMesh: 'Busca fotografias reais em tempo real sobre qualquer tema',
      priority: 2,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Retorna URLs de fotos reais de alta resolução da Wikimedia em tempo real.',
    },
    {
      id: 'pollinations-open-photo',
      name: 'Pollinations Flux Photo (Geração de Imagem Grátis)',
      modelId: 'flux (Pollinations Open Image)',
      providerFamily: 'Rede Aberta Multimídia',
      category: 'photo_vision',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Sem chave ou cota paga',
      roleInMesh: 'Gera imagens e fotos sob demanda sem custo de cota Gemini paga',
      priority: 3,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Cria fotos e ilustrações instantaneamente a partir de prompts de texto.',
    },
    {
      id: 'gemini-hydrogen-video-intel',
      name: 'Gemini Hydrogen Vídeo Intel (Análise & Roteiro)',
      modelId: 'gemini-4-hydrogen [video-intel]',
      providerFamily: 'Google Gemini Multimodal',
      category: 'video_ai',
      tier: 'free_gemini',
      quotaPolicy: 'Camada Grátis · Compreensão e roteiro de vídeo',
      roleInMesh: 'Analisa vídeos enviados ou estrutura narração em vídeo + áudio',
      priority: 1,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Processa conteúdo de vídeo e gera descrições, legendas e roteiros.',
    },
    {
      id: 'archive-wikimedia-open-video',
      name: 'Archive.org + Wikimedia Vídeos Abertos (Tempo Real)',
      modelId: 'archive-wikimedia-video-v1',
      providerFamily: 'Rede Aberta de Vídeo',
      category: 'video_ai',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Vídeos MP4/WebM públicos ao vivo',
      roleInMesh: 'Busca e entrega vídeos reais reproduzíveis sem bloqueio de cota',
      priority: 2,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Localiza clipes reais gratuitos no Internet Archive e Wikimedia Commons.',
    },
  ];
}

function createDefaultStore(): PersistentStoreData {
  return {
    adminPasscodeHash: null,
    adminPasscodeSalt: null,
    apiKeys: [],
    revokedKeyIds: [],
    customApis: [],
    optimizer: {
      smartCacheEnabled: true,
      autoFailoverQuotaShield: true,
      lowLatencyMode: false,
      liteAudioConservation: true,
      globalApiGateOpen: true,
      simulateGeminiQuotaBlock: false,
    },
    providers: createDefaultProviders(),
    connectedSites: [],
    activeUsers: [],
    telemetryLogs: [],
    metrics: {
      totalRequests: 0,
      cacheHits: 0,
      quotaBlocksDetected: 0,
      failoversExecuted: 0,
      totalLatencyMs: 0,
    },
  };
}

function loadEnvRegisteredKeys(): ApiKeyRecord[] {
  const results: ApiKeyRecord[] = [];
  const rawJson = process.env.REGISTERED_API_KEYS?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Array<Partial<ApiKeyRecord> | string>;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) {
            const signed = verifySignedApiKey(item.trim());
            if (signed) {
              results.push(signed);
            } else {
              results.push({
                id: `env_${crypto.createHash('sha256').update(item).digest('hex').slice(0, 8)}`,
                name: 'API Fixa (Variável Vercel)',
                key: item.trim(),
                keyPreview: `${item.trim().slice(0, 12)}...${item.trim().slice(-4)}`,
                functions: [...ALL_KEY_FUNCTIONS],
                targetProject: 'Projeto Vercel',
                targetSiteUrl: process.env.API_URL?.trim() || 'https://vercel.app',
                status: 'active',
                isFixedStandard: false,
                rateLimitPerMin: 300,
                requestCount: 0,
                createdAt: new Date().toISOString(),
                lastUsedAt: null,
              });
            }
          } else if (item && typeof item === 'object' && typeof item.key === 'string') {
            results.push({
              id: item.id || `env_${crypto.randomUUID().slice(0, 8)}`,
              name: item.name || 'API Salva na Vercel',
              key: item.key,
              keyPreview: item.keyPreview || `${item.key.slice(0, 12)}...${item.key.slice(-4)}`,
              functions: Array.isArray(item.functions) ? item.functions : [...ALL_KEY_FUNCTIONS],
              targetProject: item.targetProject || 'Projeto Vercel',
              targetSiteUrl: item.targetSiteUrl || 'https://vercel.app',
              status: item.status || 'active',
              isFixedStandard: false,
              rateLimitPerMin: Number(item.rateLimitPerMin) || 120,
              requestCount: Number(item.requestCount) || 0,
              createdAt: item.createdAt || new Date().toISOString(),
              lastUsedAt: item.lastUsedAt || null,
            });
          }
        }
      }
    } catch {
      // Also allow comma-separated secrets in REGISTERED_API_KEYS
      for (const secret of rawJson.split(',').map((s) => s.trim()).filter(Boolean)) {
        const signed = verifySignedApiKey(secret);
        results.push(
          signed || {
            id: `env_${crypto.createHash('sha256').update(secret).digest('hex').slice(0, 8)}`,
            name: 'API Vercel Env',
            key: secret,
            keyPreview: `${secret.slice(0, 12)}...${secret.slice(-4)}`,
            functions: [...ALL_KEY_FUNCTIONS],
            targetProject: 'Projeto Vercel',
            targetSiteUrl: 'https://vercel.app',
            status: 'active',
            isFixedStandard: false,
            rateLimitPerMin: 300,
            requestCount: 0,
            createdAt: new Date().toISOString(),
            lastUsedAt: null,
          }
        );
      }
    }
  }

  const candidateSingleKeys = [
    { envName: 'API_KEY', val: process.env.API_KEY?.trim() },
    { envName: 'CUSTOM_AI_API_KEY', val: process.env.CUSTOM_AI_API_KEY?.trim() },
    { envName: 'AI_API_KEY', val: process.env.AI_API_KEY?.trim() },
  ];

  for (const item of candidateSingleKeys) {
    if (!item.val || results.some((r) => r.key === item.val)) continue;
    const signed = verifySignedApiKey(item.val);
    results.push(
      signed || {
        id: `env_${item.envName.toLowerCase()}_${crypto.createHash('sha256').update(item.val).digest('hex').slice(0, 8)}`,
        name: `${item.envName} (Vercel)`,
        key: item.val,
        keyPreview: `${item.val.slice(0, 12)}...${item.val.slice(-4)}`,
        functions: [...ALL_KEY_FUNCTIONS],
        targetProject: 'Site Externo Vercel',
        targetSiteUrl:
          process.env.CUSTOM_AI_API_URL?.trim() ||
          process.env.API_URL?.trim() ||
          'https://vercel.app',
        status: 'active',
        isFixedStandard: false,
        rateLimitPerMin: 300,
        requestCount: 0,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        bytesIn: 0,
        bytesOut: 0,
        estimatedTokens: 0,
        errorCount: 0,
        cacheHits: 0,
        failovers: 0,
        avgLatencyMs: 0,
        usageBreakdown: createEmptyUsageBreakdown(),
      }
    );
  }
  return results;
}

export function getEnvRegisteredKeysCount(): number {
  return loadEnvRegisteredKeys().length;
}

class GatewayStore {
  private data: PersistentStoreData;
  private lastDiskMtimeMs = 0;
  private lastKvPullAt = 0;
  private syncPromise: Promise<void> | null = null;
  private activityHook: (() => void) | null = null;

  constructor() {
    this.data = this.loadFromDisk();
    this.hydrateEnvAndUpgrade();
  }

  public setActivityHook(hook: (() => void) | null): void {
    this.activityHook = hook;
  }

  private mergeStorePayload(incoming: Partial<PersistentStoreData>): boolean {
    let changed = false;

    if (
      !this.data.adminPasscodeHash &&
      typeof incoming.adminPasscodeHash === 'string' &&
      typeof incoming.adminPasscodeSalt === 'string'
    ) {
      this.data.adminPasscodeHash = incoming.adminPasscodeHash;
      this.data.adminPasscodeSalt = incoming.adminPasscodeSalt;
      changed = true;
    }

    if (Array.isArray(incoming.revokedKeyIds)) {
      for (const revId of incoming.revokedKeyIds) {
        if (typeof revId === 'string' && !this.data.revokedKeyIds.includes(revId)) {
          this.data.revokedKeyIds.push(revId);
          changed = true;
        }
      }
    }

    const revokedSet = new Set(this.data.revokedKeyIds);

    if (Array.isArray(incoming.apiKeys)) {
      for (const rk of incoming.apiKeys) {
        if (!rk || typeof rk.id !== 'string' || rk.isFixedStandard || revokedSet.has(rk.id)) continue;
        const local = this.data.apiKeys.find((k) => k.id === rk.id || k.key === rk.key);
        if (!local) {
          this.data.apiKeys.push(rk);
          changed = true;
        } else {
          if ((rk.requestCount || 0) > (local.requestCount || 0)) {
            local.requestCount = rk.requestCount;
            local.bytesIn = Math.max(local.bytesIn || 0, rk.bytesIn || 0);
            local.bytesOut = Math.max(local.bytesOut || 0, rk.bytesOut || 0);
            local.estimatedTokens = Math.max(local.estimatedTokens || 0, rk.estimatedTokens || 0);
            local.errorCount = Math.max(local.errorCount || 0, rk.errorCount || 0);
            local.cacheHits = Math.max(local.cacheHits || 0, rk.cacheHits || 0);
            local.failovers = Math.max(local.failovers || 0, rk.failovers || 0);
            if (rk.avgLatencyMs) local.avgLatencyMs = rk.avgLatencyMs;
            if (rk.lastUsedAt && (!local.lastUsedAt || rk.lastUsedAt > local.lastUsedAt)) {
              local.lastUsedAt = rk.lastUsedAt;
            }
            if (rk.usageBreakdown) {
              local.usageBreakdown = {
                universal: Math.max(local.usageBreakdown?.universal || 0, rk.usageBreakdown.universal || 0),
                robot: Math.max(local.usageBreakdown?.robot || 0, rk.usageBreakdown.robot || 0),
                search: Math.max(local.usageBreakdown?.search || 0, rk.usageBreakdown.search || 0),
                gps: Math.max(local.usageBreakdown?.gps || 0, rk.usageBreakdown.gps || 0),
                photo: Math.max(local.usageBreakdown?.photo || 0, rk.usageBreakdown.photo || 0),
                video: Math.max(local.usageBreakdown?.video || 0, rk.usageBreakdown.video || 0),
                audio: Math.max(local.usageBreakdown?.audio || 0, rk.usageBreakdown.audio || 0),
                custom: Math.max(local.usageBreakdown?.custom || 0, rk.usageBreakdown.custom || 0),
                ping: Math.max(local.usageBreakdown?.ping || 0, rk.usageBreakdown.ping || 0),
              };
            }
            changed = true;
          }
        }
      }
      this.data.apiKeys = this.data.apiKeys.filter((k) => !revokedSet.has(k.id));
    }

    if (Array.isArray(incoming.customApis)) {
      for (const rc of incoming.customApis) {
        if (!rc || typeof rc.id !== 'string') continue;
        const local = this.data.customApis.find((c) => c.id === rc.id);
        if (!local) {
          this.data.customApis.push(rc);
          changed = true;
        } else if ((rc.requestCount || 0) > (local.requestCount || 0)) {
          local.requestCount = rc.requestCount;
          local.lastUsedAt = rc.lastUsedAt;
          changed = true;
        }
      }
    }

    if (Array.isArray(incoming.connectedSites)) {
      for (const rs of incoming.connectedSites) {
        if (!rs || typeof rs.siteUrl !== 'string') continue;
        const local = this.data.connectedSites.find(
          (s) => s.siteUrl === rs.siteUrl && s.projectName === rs.projectName
        );
        if (!local) {
          this.data.connectedSites.push(rs);
          changed = true;
        } else {
          if ((rs.totalRequests || 0) > (local.totalRequests || 0) || rs.lastSeenAt > local.lastSeenAt) {
            local.totalRequests = Math.max(local.totalRequests || 0, rs.totalRequests || 0);
            local.successRequests = Math.max(local.successRequests || 0, rs.successRequests || 0);
            local.errorRequests = Math.max(local.errorRequests || 0, rs.errorRequests || 0);
            local.bytesConsumed = Math.max(local.bytesConsumed || 0, rs.bytesConsumed || 0);
            local.bytesIn = Math.max(local.bytesIn || 0, rs.bytesIn || 0);
            local.bytesOut = Math.max(local.bytesOut || 0, rs.bytesOut || 0);
            local.estimatedTokens = Math.max(local.estimatedTokens || 0, rs.estimatedTokens || 0);
            if (rs.lastSeenAt > local.lastSeenAt) {
              local.lastSeenAt = rs.lastSeenAt;
              local.lastEndpoint = rs.lastEndpoint;
              local.lastProviderUsed = rs.lastProviderUsed;
              local.lastClientIp = rs.lastClientIp || local.lastClientIp;
              local.lastPlatformLabel = rs.lastPlatformLabel || local.lastPlatformLabel;
              local.lastQueryPreview = rs.lastQueryPreview || local.lastQueryPreview;
              local.status = rs.status;
            }
            if (rs.endpointsUsed) {
              local.endpointsUsed = local.endpointsUsed || {};
              for (const [ep, cnt] of Object.entries(rs.endpointsUsed)) {
                local.endpointsUsed[ep] = Math.max(local.endpointsUsed[ep] || 0, Number(cnt) || 0);
              }
            }
            if (rs.modalityBreakdown) {
              const cur = local.modalityBreakdown || createEmptyUsageBreakdown();
              local.modalityBreakdown = {
                universal: Math.max(cur.universal, rs.modalityBreakdown.universal || 0),
                robot: Math.max(cur.robot, rs.modalityBreakdown.robot || 0),
                search: Math.max(cur.search, rs.modalityBreakdown.search || 0),
                gps: Math.max(cur.gps, rs.modalityBreakdown.gps || 0),
                photo: Math.max(cur.photo, rs.modalityBreakdown.photo || 0),
                video: Math.max(cur.video, rs.modalityBreakdown.video || 0),
                audio: Math.max(cur.audio, rs.modalityBreakdown.audio || 0),
                custom: Math.max(cur.custom, rs.modalityBreakdown.custom || 0),
                ping: Math.max(cur.ping, rs.modalityBreakdown.ping || 0),
              };
            }
            changed = true;
          }
        }
      }
      this.data.connectedSites.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
      this.data.connectedSites = this.data.connectedSites.slice(0, 100);
    }

    if (Array.isArray(incoming.activeUsers)) {
      for (const ru of incoming.activeUsers) {
        if (!ru || typeof ru.userId !== 'string') continue;
        const local = this.data.activeUsers.find(
          (u) => u.userId === ru.userId && u.projectName === ru.projectName && u.siteUrl === ru.siteUrl
        );
        if (!local) {
          this.data.activeUsers.push(ru);
          changed = true;
        } else if (ru.lastSeenAt > local.lastSeenAt) {
          local.lastSeenAt = ru.lastSeenAt;
          local.currentAction = ru.currentAction;
          local.clientIp = ru.clientIp || local.clientIp;
          local.platformLabel = ru.platformLabel || local.platformLabel;
          changed = true;
        }
      }
      this.data.activeUsers.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
      this.data.activeUsers = this.data.activeUsers.slice(0, 200);
    }

    if (Array.isArray(incoming.telemetryLogs)) {
      const seenIds = new Set(this.data.telemetryLogs.map((l) => l.id));
      for (const rl of incoming.telemetryLogs) {
        if (rl && typeof rl.id === 'string' && !seenIds.has(rl.id)) {
          this.data.telemetryLogs.push(rl);
          seenIds.add(rl.id);
          changed = true;
        }
      }
      this.data.telemetryLogs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      this.data.telemetryLogs = this.data.telemetryLogs.slice(0, 250);
    }

    if (incoming.metrics) {
      if ((incoming.metrics.totalRequests || 0) > this.data.metrics.totalRequests) {
        this.data.metrics.totalRequests = incoming.metrics.totalRequests;
        this.data.metrics.cacheHits = Math.max(this.data.metrics.cacheHits, incoming.metrics.cacheHits || 0);
        this.data.metrics.quotaBlocksDetected = Math.max(
          this.data.metrics.quotaBlocksDetected,
          incoming.metrics.quotaBlocksDetected || 0
        );
        this.data.metrics.failoversExecuted = Math.max(
          this.data.metrics.failoversExecuted,
          incoming.metrics.failoversExecuted || 0
        );
        this.data.metrics.totalLatencyMs = Math.max(
          this.data.metrics.totalLatencyMs,
          incoming.metrics.totalLatencyMs || 0
        );
        changed = true;
      }
    }

    return changed;
  }

  public async ensureSynced(force = false): Promise<void> {
    // 1. Check disk file updates (multi-worker or external updates)
    try {
      if (fs.existsSync(STORE_PATH)) {
        const stat = fs.statSync(STORE_PATH);
        if (stat.mtimeMs > this.lastDiskMtimeMs) {
          this.lastDiskMtimeMs = stat.mtimeMs;
          const raw = fs.readFileSync(STORE_PATH, 'utf-8');
          const parsed = JSON.parse(raw) as Partial<PersistentStoreData>;
          this.mergeStorePayload(parsed);
        }
      }
    } catch {
      // Ignore transient disk read errors
    }

    // 2. Sync with shared Redis / Vercel KV when configured
    const creds = getSharedKvCredentials();
    if (!creds) return;

    const now = Date.now();
    if (!force && now - this.lastKvPullAt < 800) {
      return;
    }
    if (this.syncPromise) {
      await this.syncPromise;
      return;
    }

    this.syncPromise = (async () => {
      this.lastKvPullAt = Date.now();
      const remote = await pullSharedKvJson<Partial<PersistentStoreData>>();
      if (remote && this.mergeStorePayload(remote)) {
        this.save();
      }
    })();

    try {
      await this.syncPromise;
    } finally {
      this.syncPromise = null;
    }
  }

  public async flushSharedStore(): Promise<void> {
    this.save();
    const creds = getSharedKvCredentials();
    if (!creds) return;
    // Pull & merge briefly so concurrent lambdas don't clobber each other
    const remote = await pullSharedKvJson<Partial<PersistentStoreData>>();
    if (remote) {
      this.mergeStorePayload(remote);
      this.save();
    }
    await pushSharedKvJson(this.data);
  }

  public getPersistenceInfo() {
    const kvStatus = getSharedKvRuntimeStatus();
    const isVercel = process.env.VERCEL === '1';
    const persistenceMode: 'upstash_kv' | 'local_disk' | 'ephemeral_tmp' = kvStatus.configured
      ? 'upstash_kv'
      : isVercel
        ? 'ephemeral_tmp'
        : 'local_disk';

    const persistenceLabel =
      persistenceMode === 'upstash_kv'
        ? `${kvStatus.providerLabel || 'Redis/KV'} Compartilhado (Vercel)`
        : persistenceMode === 'local_disk'
          ? 'Disco Local Persistente (Servidor Node)'
          : 'Memória + /tmp Efêmero (Serverless Isolado)';

    const persistenceWarning =
      persistenceMode === 'ephemeral_tmp'
        ? 'Na Vercel sem banco Redis/KV conectado, cada chamada externa pode cair em uma instância Serverless diferente e não aparecer imediatamente no painel. Conecte Upstash Redis ou Vercel KV (plano grátis) nas variáveis KV_REST_API_URL + KV_REST_API_TOKEN (ou UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) para unificar 100% das chamadas em tempo real.'
        : kvStatus.configured && !kvStatus.connected && kvStatus.lastError
          ? `Redis/KV configurado, mas última tentativa retornou: ${kvStatus.lastError}`
          : null;

    return {
      runtimeEnvironment: (isVercel ? 'vercel_serverless' : 'node_server') as
        | 'vercel_serverless'
        | 'node_server',
      persistenceMode,
      persistenceLabel,
      persistenceWarning,
      sharedStoreConnected: kvStatus.connected,
      sharedStoreError: kvStatus.lastError,
    };
  }

  private loadFromDisk(): PersistentStoreData {
    try {
      if (fs.existsSync(STORE_PATH)) {
        try {
          this.lastDiskMtimeMs = fs.statSync(STORE_PATH).mtimeMs;
        } catch {
          // ignore stat errors
        }
        const raw = fs.readFileSync(STORE_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistentStoreData>;
        const defaults = createDefaultStore();
        const existingProviders = Array.isArray(parsed.providers) ? parsed.providers : [];
        const mergedProviders = defaults.providers.map((def) => {
          const found = existingProviders.find((p) => p.id === def.id);
          return found ? { ...def, ...found } : def;
        });

        // Remove old auto-seeded fixed key so only user-generated keys remain
        const userKeys = Array.isArray(parsed.apiKeys)
          ? parsed.apiKeys.filter((k) => !k.isFixedStandard)
          : [];

        return {
          ...defaults,
          ...parsed,
          optimizer: { ...defaults.optimizer, ...(parsed.optimizer ?? {}) },
          metrics: { ...defaults.metrics, ...(parsed.metrics ?? {}) },
          providers: mergedProviders,
          apiKeys: userKeys,
          revokedKeyIds: Array.isArray(parsed.revokedKeyIds) ? parsed.revokedKeyIds : [],
          customApis: Array.isArray(parsed.customApis) ? parsed.customApis : [],
          connectedSites: Array.isArray(parsed.connectedSites) ? parsed.connectedSites : [],
          activeUsers: Array.isArray(parsed.activeUsers) ? parsed.activeUsers : [],
          telemetryLogs: Array.isArray(parsed.telemetryLogs) ? parsed.telemetryLogs : [],
        };
      }
    } catch {
      // Fallback cleanly to defaults if disk store is unreadable
    }
    return createDefaultStore();
  }

  private hydrateEnvAndUpgrade(): void {
    let changed = false;

    // Merge keys from Vercel env vars if configured
    for (const envKey of loadEnvRegisteredKeys()) {
      if (this.data.revokedKeyIds.includes(envKey.id)) continue;
      if (!this.data.apiKeys.some((k) => k.key === envKey.key)) {
        this.data.apiKeys.push(envKey);
        changed = true;
      }
    }

    // Ensure all generated keys carry the full compiled AI architecture & usage structure
    for (const k of this.data.apiKeys) {
      for (const fn of ALL_KEY_FUNCTIONS) {
        if (!k.functions.includes(fn)) {
          k.functions.push(fn);
          changed = true;
        }
      }
      if (!k.usageBreakdown) {
        k.usageBreakdown = createEmptyUsageBreakdown();
        changed = true;
      }
      if (typeof k.bytesIn !== 'number') {
        k.bytesIn = 0;
        k.bytesOut = 0;
        k.estimatedTokens = 0;
        k.errorCount = 0;
        k.cacheHits = 0;
        k.failovers = 0;
        k.avgLatencyMs = 0;
        changed = true;
      }
    }

    if (changed) {
      this.save();
    }
  }

  public save(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmpPath = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, STORE_PATH);
      try {
        this.lastDiskMtimeMs = fs.statSync(STORE_PATH).mtimeMs;
      } catch {
        // ignore stat failure
      }
    } catch (err) {
      console.error('Erro ao salvar estado do gateway:', err);
    }
  }

  public getState(): PersistentStoreData {
    return this.data;
  }

  public restoreVaultKeys(vaultKeys: ApiKeyRecord[]): number {
    const allowedFns = new Set<ApiKeyFunction>(ALL_KEY_FUNCTIONS);
    let restoredCount = 0;
    for (const item of vaultKeys) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.id !== 'string' || !item.id.trim()) continue;
      if (typeof item.key !== 'string' || !item.key.trim()) continue;
      if (typeof item.name !== 'string' || !item.name.trim()) continue;
      if (item.isFixedStandard) continue;
      if (this.data.revokedKeyIds.includes(item.id)) continue;

      if (!this.data.apiKeys.some((k) => k.id === item.id || k.key === item.key)) {
        const cleanFns = Array.isArray(item.functions)
          ? item.functions.filter((f): f is ApiKeyFunction => typeof f === 'string' && allowedFns.has(f))
          : [];
        for (const fn of ALL_KEY_FUNCTIONS) {
          if (!cleanFns.includes(fn)) cleanFns.push(fn);
        }
        const status =
          item.status === 'paused' || item.status === 'revoked' ? item.status : 'active';
        this.data.apiKeys.push({
          id: item.id.trim().slice(0, 64),
          name: item.name.trim().slice(0, 100),
          key: item.key.trim(),
          keyPreview:
            typeof item.keyPreview === 'string' && item.keyPreview.trim()
              ? item.keyPreview.trim()
              : `${item.key.trim().slice(0, 14)}...${item.key.trim().slice(-4)}`,
          functions: cleanFns,
          targetProject:
            typeof item.targetProject === 'string' && item.targetProject.trim()
              ? item.targetProject.trim().slice(0, 100)
              : 'Projeto Externo',
          targetSiteUrl:
            typeof item.targetSiteUrl === 'string' && item.targetSiteUrl.trim()
              ? item.targetSiteUrl.trim().slice(0, 200)
              : 'https://app-externo.local',
          status,
          isFixedStandard: false,
          rateLimitPerMin: Math.min(2000, Math.max(10, Number(item.rateLimitPerMin) || 120)),
          requestCount: Math.max(0, Number(item.requestCount) || 0),
          createdAt:
            typeof item.createdAt === 'string' && item.createdAt.trim()
              ? item.createdAt
              : new Date().toISOString(),
          lastUsedAt: typeof item.lastUsedAt === 'string' ? item.lastUsedAt : null,
          bytesIn: Math.max(0, Number(item.bytesIn) || 0),
          bytesOut: Math.max(0, Number(item.bytesOut) || 0),
          estimatedTokens: Math.max(0, Number(item.estimatedTokens) || 0),
          errorCount: Math.max(0, Number(item.errorCount) || 0),
          cacheHits: Math.max(0, Number(item.cacheHits) || 0),
          failovers: Math.max(0, Number(item.failovers) || 0),
          avgLatencyMs: Math.max(0, Number(item.avgLatencyMs) || 0),
          usageBreakdown: {
            ...createEmptyUsageBreakdown(),
            ...(item.usageBreakdown ?? {}),
          },
        });
        restoredCount += 1;
      }
    }
    if (restoredCount > 0) {
      this.save();
    }
    return restoredCount;
  }

  public createApiKey(input: {
    name: string;
    functions: ApiKeyFunction[];
    targetProject: string;
    targetSiteUrl: string;
    rateLimitPerMin?: number;
  }): ApiKeyRecord {
    // Every generated API includes the entire compiled AI architecture
    const baseFns: ApiKeyFunction[] = [...ALL_KEY_FUNCTIONS];
    for (const fn of input.functions) {
      if (ALL_KEY_FUNCTIONS.includes(fn) && !baseFns.includes(fn)) {
        baseFns.push(fn);
      }
    }

    const id = `key_${crypto.randomUUID().slice(0, 8)}`;
    const rateLimitPerMin = Math.min(2000, Math.max(10, Number(input.rateLimitPerMin) || 120));
    const targetProject = input.targetProject.trim() || 'Projeto Externo';
    const targetSiteUrl = input.targetSiteUrl.trim() || 'https://app-externo.local';

    const signedSecret = createSignedApiKey({
      id,
      name: input.name.trim(),
      functions: baseFns,
      targetProject,
      targetSiteUrl,
      rateLimitPerMin,
    });

    const record: ApiKeyRecord = {
      id,
      name: input.name.trim(),
      key: signedSecret,
      keyPreview: `${signedSecret.slice(0, 14)}...${signedSecret.slice(-4)}`,
      functions: baseFns,
      targetProject,
      targetSiteUrl,
      status: 'active',
      isFixedStandard: false,
      rateLimitPerMin,
      requestCount: 0,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      bytesIn: 0,
      bytesOut: 0,
      estimatedTokens: 0,
      errorCount: 0,
      cacheHits: 0,
      failovers: 0,
      avgLatencyMs: 0,
      usageBreakdown: createEmptyUsageBreakdown(),
    };
    this.data.apiKeys.unshift(record);
    this.save();
    return record;
  }

  public deleteApiKey(id: string): boolean {
    const idx = this.data.apiKeys.findIndex((k) => k.id === id);
    if (idx === -1) return false;
    this.data.apiKeys.splice(idx, 1);
    if (!this.data.revokedKeyIds.includes(id)) {
      this.data.revokedKeyIds.push(id);
    }
    this.save();
    return true;
  }

  public findKeyBySecret(secret: string): ApiKeyRecord | undefined {
    const existing = this.data.apiKeys.find((k) => k.key === secret);
    if (existing) return existing;

    // Cold-start fallback: reconstruct signed self-contained API key if valid and not deleted
    const reconstructed = verifySignedApiKey(secret);
    if (reconstructed && !this.data.revokedKeyIds.includes(reconstructed.id)) {
      this.data.apiKeys.unshift(reconstructed);
      this.save();
      return reconstructed;
    }
    return undefined;
  }

  public createCustomApi(input: {
    name: string;
    slug: string;
    description: string;
    linkedKeyId: string;
    sweepMode: CustomApiSweepMode;
    externalTargetUrl?: string;
  }): CustomApiEndpoint {
    const cleanSlug = input.slug
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);

    const uniqueSlug = this.data.customApis.some((c) => c.slug === cleanSlug)
      ? `${cleanSlug}-${crypto.randomBytes(2).toString('hex')}`
      : cleanSlug || `api-${crypto.randomBytes(2).toString('hex')}`;

    const created: CustomApiEndpoint = {
      id: `capi_${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim().slice(0, 80),
      slug: uniqueSlug,
      description: input.description.trim().slice(0, 240),
      linkedKeyId: input.linkedKeyId || 'any',
      sweepMode: input.sweepMode,
      externalTargetUrl: input.externalTargetUrl?.trim() || undefined,
      status: 'active',
      requestCount: 0,
      lastUsedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.data.customApis.unshift(created);
    this.save();
    return created;
  }

  public findCustomApiBySlug(slug: string): CustomApiEndpoint | undefined {
    return this.data.customApis.find((c) => c.slug === slug);
  }

  public deleteCustomApi(id: string): boolean {
    const idx = this.data.customApis.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.data.customApis.splice(idx, 1);
    this.save();
    return true;
  }

  public recordRejectedAttempt(params: {
    endpoint: string;
    httpMethod: string;
    statusCode: number;
    reason: string;
    siteUrl: string;
    clientIp: string;
    origin?: string;
    referer?: string;
    userAgent?: string;
    platformLabel?: string;
    keyPreview?: string;
  }): TelemetryLog {
    const now = new Date().toISOString();
    const log: TelemetryLog = {
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      timestamp: now,
      apiKeyName: params.keyPreview ? `Chave não reconhecida (${params.keyPreview})` : 'Sem Chave',
      apiKeyPreview: params.keyPreview || 'ausente',
      projectName: 'Tentativa Externa',
      siteUrl: params.siteUrl || 'Origem Externa',
      userId: `ip-${params.clientIp}`,
      endpoint: params.endpoint,
      capability: 'Tentativa de Conexão Externa',
      providerUsed: 'Porteiro Auth Hismiler',
      failoverTriggered: false,
      cacheHit: false,
      latencyMs: 1,
      statusCode: params.statusCode,
      message: params.reason,
      httpMethod: params.httpMethod,
      clientIp: params.clientIp,
      origin: params.origin,
      referer: params.referer,
      userAgent: params.userAgent,
      platformLabel: params.platformLabel,
      connectionChannel: 'fixed_endpoint',
      queryPreview: `Tentativa ${params.httpMethod} ${params.endpoint}`,
    };
    this.data.telemetryLogs.unshift(log);
    this.data.telemetryLogs = this.data.telemetryLogs.slice(0, 250);
    this.save();
    this.activityHook?.();
    return log;
  }

  public recordConnectionActivity(params: {
    apiKey: ApiKeyRecord;
    projectName: string;
    siteUrl: string;
    userId: string;
    displayName: string;
    endpoint: string;
    capability: string;
    providerUsed: string;
    failoverTriggered: boolean;
    cacheHit: boolean;
    latencyMs: number;
    statusCode: number;
    message: string;
    connectionType?: 'websocket' | 'http_api';
    httpMethod?: string;
    clientIp?: string;
    origin?: string;
    referer?: string;
    userAgent?: string;
    platformLabel?: string;
    connectionChannel?: ConnectionChannel;
    customApiSlug?: string;
    queryPreview?: string;
    responsePreview?: string;
    enginesQueried?: string[];
    requestBytes?: number;
    responseBytes?: number;
    estimatedTokens?: number;
    mediaSummary?: {
      photos: number;
      videos: number;
      gps: number;
      sources: number;
      hasAudio: boolean;
    };
  }): {
    site: ConnectedSiteSession;
    user: ActiveUserSession;
    log: TelemetryLog;
  } {
    const now = new Date().toISOString();
    const prevKeyRequests = params.apiKey.requestCount;
    const reqBytes = Math.max(0, Number(params.requestBytes) || 0);
    const resBytes = Math.max(0, Number(params.responseBytes) || 0);
    const tokens = Math.max(0, Number(params.estimatedTokens) || 0);

    params.apiKey.requestCount += 1;
    params.apiKey.lastUsedAt = now;
    params.apiKey.bytesIn = (params.apiKey.bytesIn ?? 0) + reqBytes;
    params.apiKey.bytesOut = (params.apiKey.bytesOut ?? 0) + resBytes;
    params.apiKey.estimatedTokens = (params.apiKey.estimatedTokens ?? 0) + tokens;
    if (params.statusCode >= 400) {
      params.apiKey.errorCount = (params.apiKey.errorCount ?? 0) + 1;
    }
    if (params.cacheHit) {
      params.apiKey.cacheHits = (params.apiKey.cacheHits ?? 0) + 1;
    }
    if (params.failoverTriggered) {
      params.apiKey.failovers = (params.apiKey.failovers ?? 0) + 1;
    }
    params.apiKey.avgLatencyMs = Math.round(
      ((params.apiKey.avgLatencyMs ?? 0) * prevKeyRequests + params.latencyMs) /
        params.apiKey.requestCount
    );

    if (!params.apiKey.usageBreakdown) {
      params.apiKey.usageBreakdown = createEmptyUsageBreakdown();
    }
    const bucket = classifyUsageBucket(params.endpoint);
    params.apiKey.usageBreakdown[bucket] += 1;

    this.data.metrics.totalRequests += 1;
    this.data.metrics.totalLatencyMs += params.latencyMs;
    if (params.cacheHit) this.data.metrics.cacheHits += 1;
    if (params.failoverTriggered) this.data.metrics.failoversExecuted += 1;

    const cleanSiteUrl = params.siteUrl || params.apiKey.targetSiteUrl || 'Origem Externa';
    const cleanProjectName = params.projectName || params.apiKey.targetProject || 'Projeto Conectado';
    const ep = params.endpoint.toLowerCase();
    const inferredChannel: ConnectionChannel =
      params.connectionChannel ||
      (ep.includes('/custom/') || ep.includes('/chat/completions') || ep.includes('/responses')
        ? 'custom_api'
        : ep.includes('/robot')
          ? 'robot_link'
          : ep === '/ws'
            ? 'websocket'
            : 'fixed_endpoint');

    let site = this.data.connectedSites.find(
      (s) => s.siteUrl === cleanSiteUrl && s.projectName === cleanProjectName
    );
    if (!site) {
      site = {
        id: `site_${crypto.randomUUID().slice(0, 8)}`,
        projectName: cleanProjectName,
        siteUrl: cleanSiteUrl,
        apiKeyId: params.apiKey.id,
        apiKeyName: params.apiKey.name,
        activeUsersCount: 1,
        status: 'connected',
        totalRequests: 0,
        successRequests: 0,
        errorRequests: 0,
        avgLatencyMs: params.latencyMs,
        lastEndpoint: params.endpoint,
        lastProviderUsed: params.providerUsed,
        lastSeenAt: now,
        firstConnectedAt: now,
        bytesConsumed: 0,
        bytesIn: 0,
        bytesOut: 0,
        estimatedTokens: 0,
        endpointsUsed: {},
        modalityBreakdown: createEmptyUsageBreakdown(),
      };
      this.data.connectedSites.unshift(site);
    }

    const prevTotal = site.totalRequests;
    site.totalRequests += 1;
    if (params.statusCode < 400) {
      site.successRequests = (site.successRequests ?? 0) + 1;
    } else {
      site.errorRequests = (site.errorRequests ?? 0) + 1;
    }
    site.avgLatencyMs = Math.round((site.avgLatencyMs * prevTotal + params.latencyMs) / site.totalRequests);
    site.status = 'connected';
    site.lastEndpoint = params.endpoint;
    site.lastProviderUsed = params.providerUsed;
    site.lastSeenAt = now;
    site.apiKeyId = params.apiKey.id;
    site.apiKeyName = params.apiKey.name;
    site.lastClientIp = params.clientIp || site.lastClientIp;
    site.lastPlatformLabel = params.platformLabel || site.lastPlatformLabel;
    site.lastChannel = inferredChannel;
    if (params.queryPreview) {
      site.lastQueryPreview = params.queryPreview.slice(0, 180);
    }
    site.bytesIn = (site.bytesIn ?? 0) + reqBytes;
    site.bytesOut = (site.bytesOut ?? 0) + resBytes;
    site.bytesConsumed = (site.bytesConsumed ?? 0) + reqBytes + resBytes;
    site.estimatedTokens = (site.estimatedTokens ?? 0) + tokens;
    if (!site.endpointsUsed) site.endpointsUsed = {};
    site.endpointsUsed[params.endpoint] = (site.endpointsUsed[params.endpoint] ?? 0) + 1;
    if (!site.modalityBreakdown) site.modalityBreakdown = createEmptyUsageBreakdown();
    site.modalityBreakdown[bucket] += 1;

    const cleanUserId = params.userId || 'anon-client';
    let user = this.data.activeUsers.find(
      (u) => u.userId === cleanUserId && u.projectName === cleanProjectName && u.siteUrl === cleanSiteUrl
    );
    if (!user) {
      user = {
        id: `usr_${crypto.randomUUID().slice(0, 8)}`,
        userId: cleanUserId,
        displayName: params.displayName || cleanUserId,
        projectName: cleanProjectName,
        siteUrl: cleanSiteUrl,
        apiKeyId: params.apiKey.id,
        currentAction: `${params.capability} (${params.endpoint})`,
        connectionType: params.connectionType || 'http_api',
        connectedAt: now,
        lastSeenAt: now,
        clientIp: params.clientIp,
        platformLabel: params.platformLabel,
      };
      this.data.activeUsers.unshift(user);
    } else {
      user.currentAction = `${params.capability} (${params.endpoint})`;
      user.lastSeenAt = now;
      if (params.connectionType) user.connectionType = params.connectionType;
      if (params.clientIp) user.clientIp = params.clientIp;
      if (params.platformLabel) user.platformLabel = params.platformLabel;
    }

    const cutoff = Date.now() - 15 * 60 * 1000;
    this.data.activeUsers = this.data.activeUsers.slice(0, 200);
    for (const s of this.data.connectedSites) {
      const count = this.data.activeUsers.filter(
        (u) =>
          u.projectName === s.projectName &&
          u.siteUrl === s.siteUrl &&
          new Date(u.lastSeenAt).getTime() >= cutoff
      ).length;
      s.activeUsersCount = Math.max(count, s.id === site.id ? 1 : 0);
      s.status = new Date(s.lastSeenAt).getTime() >= cutoff ? 'connected' : 'idle';
    }
    this.data.connectedSites = this.data.connectedSites.slice(0, 100);

    const log: TelemetryLog = {
      id: `log_${crypto.randomUUID().slice(0, 8)}`,
      timestamp: now,
      apiKeyId: params.apiKey.id,
      apiKeyName: params.apiKey.name,
      apiKeyPreview: params.apiKey.keyPreview,
      projectName: cleanProjectName,
      siteUrl: cleanSiteUrl,
      userId: cleanUserId,
      endpoint: params.endpoint,
      capability: params.capability,
      providerUsed: params.providerUsed,
      failoverTriggered: params.failoverTriggered,
      cacheHit: params.cacheHit,
      latencyMs: params.latencyMs,
      statusCode: params.statusCode,
      message: params.message,
      httpMethod: params.httpMethod || (params.connectionType === 'websocket' ? 'WS' : 'POST'),
      clientIp: params.clientIp,
      origin: params.origin,
      referer: params.referer,
      userAgent: params.userAgent,
      platformLabel: params.platformLabel,
      connectionChannel: inferredChannel,
      customApiSlug: params.customApiSlug,
      queryPreview: params.queryPreview?.slice(0, 280),
      responsePreview: params.responsePreview?.slice(0, 360),
      enginesQueried: params.enginesQueried,
      requestBytes: reqBytes,
      responseBytes: resBytes,
      estimatedTokens: tokens,
      mediaSummary: params.mediaSummary,
    };
    this.data.telemetryLogs.unshift(log);
    this.data.telemetryLogs = this.data.telemetryLogs.slice(0, 250);

    this.save();
    this.activityHook?.();
    return { site, user, log };
  }
}

export const gatewayStore = new GatewayStore();
