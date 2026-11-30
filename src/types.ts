export type ApiKeyFunction =
  | 'omni_all'
  | 'universal_realtime'
  | 'audio_chat'
  | 'audio_speaker'
  | 'audio_tts_1000'
  | 'real_search'
  | 'google_gps'
  | 'photo_vision'
  | 'video_ai';

export type ApiKeyStatus = 'active' | 'paused' | 'revoked';

export type ConnectionChannel =
  | 'robot_link'
  | 'custom_api'
  | 'fixed_endpoint'
  | 'websocket'
  | 'playground';

export interface ApiKeyUsageBreakdown {
  universal: number;
  robot: number;
  search: number;
  gps: number;
  photo: number;
  video: number;
  audio: number;
  custom: number;
  ping: number;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  key: string;
  keyPreview: string;
  functions: ApiKeyFunction[];
  targetProject: string;
  targetSiteUrl: string;
  status: ApiKeyStatus;
  isFixedStandard: boolean;
  rateLimitPerMin: number;
  requestCount: number;
  createdAt: string;
  lastUsedAt: string | null;
  bytesIn?: number;
  bytesOut?: number;
  estimatedTokens?: number;
  errorCount?: number;
  cacheHits?: number;
  failovers?: number;
  avgLatencyMs?: number;
  usageBreakdown?: ApiKeyUsageBreakdown;
}

export type CustomApiSweepMode =
  | 'sweep_all'
  | 'search'
  | 'gps'
  | 'photo'
  | 'video'
  | 'audio_speaker'
  | 'hybrid_external';

export interface CustomApiEndpoint {
  id: string;
  name: string;
  slug: string;
  description: string;
  linkedKeyId: string;
  sweepMode: CustomApiSweepMode;
  externalTargetUrl?: string;
  status: 'active' | 'paused';
  requestCount: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export type ProviderCategory =
  | 'universal_realtime'
  | 'text_chat'
  | 'audio_tts'
  | 'audio_speaker'
  | 'audio_transcribe'
  | 'real_search'
  | 'google_gps'
  | 'photo_vision'
  | 'video_ai';

export type ProviderStatus = 'online' | 'quota_blocked' | 'standby' | 'degraded';

export interface FreeAiProvider {
  id: string;
  name: string;
  modelId: string;
  providerFamily: string;
  category: ProviderCategory;
  tier: 'free_gemini' | 'open_zero_quota';
  quotaPolicy: string;
  roleInMesh: string;
  priority: number;
  status: ProviderStatus;
  latencyMs: number | null;
  successCount: number;
  failoverCount: number;
  lastCheckedAt: string | null;
  description: string;
}

export interface AudioStructure {
  id: string;
  index: number;
  name: string;
  voice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  persona: string;
  personaLabel: string;
  language: string;
  languageLabel: string;
  acousticProfile: string;
  stylePrompt: string;
  systemInstruction: string;
  engineModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  pitchHint: number;
  rateHint: number;
}

export interface ConnectedSiteSession {
  id: string;
  projectName: string;
  siteUrl: string;
  apiKeyId: string;
  apiKeyName: string;
  activeUsersCount: number;
  status: 'connected' | 'idle';
  totalRequests: number;
  successRequests?: number;
  errorRequests?: number;
  avgLatencyMs: number;
  lastEndpoint: string;
  lastProviderUsed: string;
  lastSeenAt: string;
  firstConnectedAt: string;
  lastClientIp?: string;
  lastPlatformLabel?: string;
  lastChannel?: ConnectionChannel;
  lastQueryPreview?: string;
  bytesConsumed?: number;
  bytesIn?: number;
  bytesOut?: number;
  estimatedTokens?: number;
  endpointsUsed?: Record<string, number>;
  modalityBreakdown?: ApiKeyUsageBreakdown;
}

export interface ActiveUserSession {
  id: string;
  userId: string;
  displayName: string;
  projectName: string;
  siteUrl: string;
  apiKeyId: string;
  currentAction: string;
  connectionType: 'websocket' | 'http_api';
  connectedAt: string;
  lastSeenAt: string;
  clientIp?: string;
  platformLabel?: string;
}

export interface TelemetryLog {
  id: string;
  timestamp: string;
  apiKeyName: string;
  projectName: string;
  siteUrl: string;
  userId: string;
  endpoint: string;
  capability: string;
  providerUsed: string;
  failoverTriggered: boolean;
  cacheHit: boolean;
  latencyMs: number;
  statusCode: number;
  message: string;
  apiKeyId?: string;
  apiKeyPreview?: string;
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
}

export interface OptimizerConfig {
  smartCacheEnabled: boolean;
  autoFailoverQuotaShield: boolean;
  lowLatencyMode: boolean;
  liteAudioConservation: boolean;
  globalApiGateOpen: boolean;
  simulateGeminiQuotaBlock: boolean;
}

export interface DiagnosticSnapshot {
  uptimeSeconds: number;
  memoryMb: number;
  totalRequests: number;
  cacheHits: number;
  cacheEntries: number;
  quotaBlocksDetected: number;
  failoversExecuted: number;
  avgLatencyMs: number;
  geminiHydrogenHealth: ProviderStatus;
  geminiAudioHealth: ProviderStatus;
  freeBackupMeshHealth: ProviderStatus;
  wsAdminClients: number;
  wsExternalClients: number;
}

export interface AppConsumptionSummary {
  id: string;
  projectName: string;
  siteUrl: string;
  apiKeyId: string;
  apiKeyName: string;
  status: 'connected' | 'idle';
  totalRequests: number;
  successRequests: number;
  errorRequests: number;
  estimatedTokens: number;
  bytesIn: number;
  bytesOut: number;
  avgLatencyMs: number;
  activeUsersCount: number;
  lastPlatformLabel: string;
  lastClientIp: string;
  lastEndpoint: string;
  lastSeenAt: string;
  firstConnectedAt: string;
  endpointsUsed: Array<{ endpoint: string; count: number }>;
  modalityBreakdown: ApiKeyUsageBreakdown;
}

export interface ConnectionDiagnosticsReport {
  checkedAt: string;
  runtimeEnvironment: 'vercel_serverless' | 'node_server';
  persistenceMode: 'upstash_kv' | 'local_disk' | 'ephemeral_tmp';
  persistenceLabel: string;
  persistenceWarning: string | null;
  envChecks: {
    geminiApiKeyConfigured: boolean;
    adminPasscodeConfigured: boolean;
    adminAuthSource: 'env' | 'claimed' | 'unclaimed';
    sessionSecretStable: boolean;
    registeredKeysEnvCount: number;
    sharedStoreConnected: boolean;
    sharedStoreError: string | null;
  };
  summary: {
    totalCalls: number;
    successCalls: number;
    rejectedCalls: number;
    successRatePct: number;
    lastExternalCallAt: string | null;
    lastExternalSite: string | null;
    lastRejectedCallAt: string | null;
    lastRejectedReason: string | null;
    lastRejectedEndpoint: string | null;
  };
  acceptedAuthFormats: string[];
  appConsumption: AppConsumptionSummary[];
}

export interface AdminDashboardState {
  apiKeys: ApiKeyRecord[];
  customApis: CustomApiEndpoint[];
  providers: FreeAiProvider[];
  optimizer: OptimizerConfig;
  connectedSites: ConnectedSiteSession[];
  activeUsers: ActiveUserSession[];
  telemetryLogs: TelemetryLog[];
  diagnostics: DiagnosticSnapshot;
  connectionDiagnostics: ConnectionDiagnosticsReport;
  encryptedVault?: string;
  fixedEndpoints: {
    baseUrl: string;
    robotUniversalLink: string;
    sweepEndpoint: string;
    customApiBase: string;
    architectureManifest: string;
    unifiedGateway: string;
    universalRealtime: string;
    audioSynthesize: string;
    audioTranscribe: string;
    realSearch: string;
    googleGps: string;
    photoAi: string;
    videoAi: string;
    audioStructuresCatalog: string;
    ping: string;
    wsEndpoint: string;
  };
}
