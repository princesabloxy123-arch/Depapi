import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

function createDefaultProviders(): FreeAiProvider[] {
  return [
    {
      id: 'gemini-hydrogen-primary',
      name: 'Gemini 4 Hydrogen (Principal)',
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
      description: 'Modelo principal de alta velocidade conectado à estrutura central do gateway. Nunca exposto diretamente aos apps clientes.',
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
      description: 'Acionado automaticamente no Modo Baixa Latência ou quando o modelo principal sofre contenção.',
    },
    {
      id: 'pollinations-open-llm',
      name: 'Pollinations Open AI Mesh (Sem Cota Paga)',
      modelId: 'openai-fast (Pollinations Open)',
      providerFamily: 'Rede Aberta Gratuita',
      category: 'text_chat',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Sem bloqueio de cota paga',
      roleInMesh: 'Backup estrutural anti-bloqueio quando a cota Gemini exige upgrade',
      priority: 3,
      status: 'online',
      latencyMs: null,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Estrutura aberta gratuita acionada instantaneamente pelo escudo anti-cota se o Gemini retornar 429 RESOURCE_EXHAUSTED.',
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
      description: 'Utilizado quando a estrutura selecionada exige locução expressiva ou múltiplos interlocutores.',
    },
    {
      id: 'browser-neural-speech-bridge',
      name: 'Ponte Neural WebSpeech (Backup Áudio Zero-Cota)',
      modelId: 'web-speech-neural-bridge',
      providerFamily: 'Estrutura Aberta Cliente-Servidor',
      category: 'audio_tts',
      tier: 'open_zero_quota',
      quotaPolicy: '100% Grátis · Execução ilimitada sem cota',
      roleInMesh: 'Garante áudio contínuo caso o TTS na nuvem atinja limite de cota',
      priority: 3,
      status: 'online',
      latencyMs: 1,
      successCount: 0,
      failoverCount: 0,
      lastCheckedAt: null,
      description: 'Retorna parâmetros vocais calibrados (idioma, pitch, velocidade) para os apps manterem conversa em áudio sem interrupção.',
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
      description: 'Recebe áudio capturado nos aplicativos conectados e transforma em contexto imediato.',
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
      description: 'Consulta APIs públicas abertas (DuckDuckGo Instant Answer e Wikipedia REST) em tempo real.',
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
      description: 'Usa latitude/longitude em tempo real para retornar lugares, avaliações e links diretos do Google Maps.',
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
      description: 'Fornece coordenadas exatas, endereços e links compatíveis com mapas sem custo de cota.',
    },
  ];
}

function createDefaultStore(): PersistentStoreData {
  return {
    adminPasscodeHash: null,
    adminPasscodeSalt: null,
    apiKeys: [],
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

class GatewayStore {
  private data: PersistentStoreData;

  constructor() {
    this.data = this.loadFromDisk();
  }

  private loadFromDisk(): PersistentStoreData {
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistentStoreData>;
        const defaults = createDefaultStore();
        return {
          ...defaults,
          ...parsed,
          optimizer: { ...defaults.optimizer, ...(parsed.optimizer ?? {}) },
          metrics: { ...defaults.metrics, ...(parsed.metrics ?? {}) },
          providers:
            Array.isArray(parsed.providers) && parsed.providers.length > 0
              ? parsed.providers
              : defaults.providers,
          apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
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

  public ensureStandardFixedApiKey(): ApiKeyRecord {
    const existing = this.data.apiKeys.find((k) => k.isFixedStandard);
    if (existing) return existing;

    const rawSecret = `hmk_std_${crypto.randomBytes(18).toString('hex')}`;
    const record: ApiKeyRecord = {
      id: `key_${crypto.randomUUID().slice(0, 8)}`,
      name: 'API Padrão Fixa da Plataforma',
      key: rawSecret,
      keyPreview: `${rawSecret.slice(0, 12)}...${rawSecret.slice(-4)}`,
      functions: ['omni_all', 'audio_chat', 'real_search', 'google_gps', 'audio_tts_1000'],
      targetProject: 'Todas as Plataformas Conectadas (Padrão)',
      targetSiteUrl: 'https://plataforma-global.conectada',
      status: 'active',
      isFixedStandard: true,
      rateLimitPerMin: 300,
      requestCount: 0,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
    this.data.apiKeys.unshift(record);
    this.save();
    return record;
  }

  public createApiKey(input: {
    name: string;
    functions: ApiKeyFunction[];
    targetProject: string;
    targetSiteUrl: string;
    rateLimitPerMin?: number;
  }): ApiKeyRecord {
    const rawSecret = `hmk_live_${crypto.randomBytes(18).toString('hex')}`;
    const record: ApiKeyRecord = {
      id: `key_${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      key: rawSecret,
      keyPreview: `${rawSecret.slice(0, 12)}...${rawSecret.slice(-4)}`,
      functions: input.functions.length > 0 ? input.functions : ['omni_all'],
      targetProject: input.targetProject.trim() || 'Projeto Externo',
      targetSiteUrl: input.targetSiteUrl.trim() || 'https://app-externo.local',
      status: 'active',
      isFixedStandard: false,
      rateLimitPerMin: Math.min(2000, Math.max(10, Number(input.rateLimitPerMin) || 120)),
      requestCount: 0,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
    this.data.apiKeys.unshift(record);
    this.save();
    return record;
  }

  public findKeyBySecret(secret: string): ApiKeyRecord | undefined {
    return this.data.apiKeys.find((k) => k.key === secret);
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

    // Recalculate active users count per site (active in last 15 min)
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
