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
  avgLatencyMs: number;
  lastEndpoint: string;
  lastProviderUsed: string;
  lastSeenAt: string;
  firstConnectedAt: string;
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

export interface AdminDashboardState {
  apiKeys: ApiKeyRecord[];
  providers: FreeAiProvider[];
  optimizer: OptimizerConfig;
  connectedSites: ConnectedSiteSession[];
  activeUsers: ActiveUserSession[];
  telemetryLogs: TelemetryLog[];
  diagnostics: DiagnosticSnapshot;
  encryptedVault?: string;
  fixedEndpoints: {
    baseUrl: string;
    robotUniversalLink: string;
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
