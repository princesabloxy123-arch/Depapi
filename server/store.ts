import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createSignedApiKey, verifySignedApiKey } from './auth.ts';
import type {
  ActiveUserSession,
  ApiKeyFunction,
  ApiKeyRecord,
  ConnectedSiteSession,
  FreeAiProvider,
  OptimizerConfig,
  TelemetryLog,
} from '../src/types.ts';

export interface PersistentStoreData {
  adminPasscodeHash: string | null;
  adminPasscodeSalt: string | null;
  apiKeys: ApiKeyRecord[];
  revokedKeyIds: string[];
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

  const singleEnvKey = process.env.API_KEY?.trim();
  if (singleEnvKey && !results.some((r) => r.key === singleEnvKey)) {
    const signed = verifySignedApiKey(singleEnvKey);
    results.push(
      signed || {
        id: `env_single_${crypto.createHash('sha256').update(singleEnvKey).digest('hex').slice(0, 8)}`,
        name: 'API_KEY (Vercel)',
        key: singleEnvKey,
        keyPreview: `${singleEnvKey.slice(0, 12)}...${singleEnvKey.slice(-4)}`,
        functions: [...ALL_KEY_FUNCTIONS],
        targetProject: 'Aplicação Vercel',
        targetSiteUrl: process.env.API_URL?.trim() || 'https://vercel.app',
        status: 'active',
        isFixedStandard: false,
        rateLimitPerMin: 300,
        requestCount: 0,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      }
    );
  }
  return results;
}

class GatewayStore {
  private data: PersistentStoreData;

  constructor() {
    this.data = this.loadFromDisk();
    this.hydrateEnvAndUpgrade();
  }

  private loadFromDisk(): PersistentStoreData {
    try {
      if (fs.existsSync(STORE_PATH)) {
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

    // Ensure all generated keys carry the full compiled AI architecture
    for (const k of this.data.apiKeys) {
      for (const fn of ALL_KEY_FUNCTIONS) {
        if (!k.functions.includes(fn)) {
          k.functions.push(fn);
          changed = true;
        }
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
  }): {
    site: ConnectedSiteSession;
    user: ActiveUserSession;
    log: TelemetryLog;
  } {
    const now = new Date().toISOString();
    params.apiKey.requestCount += 1;
    params.apiKey.lastUsedAt = now;

    this.data.metrics.totalRequests += 1;
    this.data.metrics.totalLatencyMs += params.latencyMs;
    if (params.cacheHit) this.data.metrics.cacheHits += 1;
    if (params.failoverTriggered) this.data.metrics.failoversExecuted += 1;

    const cleanSiteUrl = params.siteUrl || params.apiKey.targetSiteUrl || 'Origem Externa';
    const cleanProjectName = params.projectName || params.apiKey.targetProject || 'Projeto Conectado';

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
        avgLatencyMs: params.latencyMs,
        lastEndpoint: params.endpoint,
        lastProviderUsed: params.providerUsed,
        lastSeenAt: now,
        firstConnectedAt: now,
      };
      this.data.connectedSites.unshift(site);
    }

    const prevTotal = site.totalRequests;
    site.totalRequests += 1;
    site.avgLatencyMs = Math.round((site.avgLatencyMs * prevTotal + params.latencyMs) / site.totalRequests);
    site.status = 'connected';
    site.lastEndpoint = params.endpoint;
    site.lastProviderUsed = params.providerUsed;
    site.lastSeenAt = now;
    site.apiKeyId = params.apiKey.id;
    site.apiKeyName = params.apiKey.name;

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
      };
      this.data.activeUsers.unshift(user);
    } else {
      user.currentAction = `${params.capability} (${params.endpoint})`;
      user.lastSeenAt = now;
      if (params.connectionType) user.connectionType = params.connectionType;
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
      apiKeyName: params.apiKey.name,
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
    };
    this.data.telemetryLogs.unshift(log);
    this.data.telemetryLogs = this.data.telemetryLogs.slice(0, 200);

    this.save();
    return { site, user, log };
  }
}

export const gatewayStore = new GatewayStore();
