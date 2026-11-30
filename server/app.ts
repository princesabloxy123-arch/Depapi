import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import {
  clearResponseCache,
  executeAudioSynthesis,
  executeAudioTranscription,
  executeGoogleGps,
  executePhotoAi,
  executeRealSearch,
  executeUnifiedChat,
  executeUniversalRealtimeSearch,
  executeVideoAi,
  getCacheSize,
  runLiveDiagnosticProbes,
} from './ai-router.ts';
import { buildCompiledArchitectureManifest } from './architecture-manifest.ts';
import { queryAudioStructures } from './audio-structures.ts';
import {
  decryptKeysVault,
  encryptKeysVault,
  hashPasscode,
  isAdminConfigured,
  requireAdminAuth,
  signAdminToken,
  verifyAdminPasscode,
  verifyEnvPasscode,
  verifyPasscodeConstantTime,
} from './auth.ts';
import { validateSafeExternalUrl } from './ssrf-guard.ts';
import {
  ALL_KEY_FUNCTIONS,
  createEmptyUsageBreakdown,
  gatewayStore,
  getEnvRegisteredKeysCount,
} from './store.ts';
import type {
  AdminDashboardState,
  ApiKeyFunction,
  ApiKeyRecord,
  ApiKeyStatus,
  AppConsumptionSummary,
  ConnectionChannel,
  ConnectionDiagnosticsReport,
  CustomApiEndpoint,
  CustomApiSweepMode,
  DiagnosticSnapshot,
} from '../src/types.ts';

export interface GatewayAppHooks {
  broadcastToAdmins?: (event: { type: string; payload: unknown }) => void;
  getWsCounts?: () => { adminClients: number; externalClients: number };
}

const DEFAULT_PORT = 3000;
const keyRateTracker = new Map<string, { windowStart: number; count: number }>();

const ALLOWED_FUNCTIONS: ApiKeyFunction[] = [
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

function checkRateLimit(apiKey: ApiKeyRecord): boolean {
  const now = Date.now();
  const entry = keyRateTracker.get(apiKey.id);
  if (!entry || now - entry.windowStart > 60_000) {
    keyRateTracker.set(apiKey.id, { windowStart: now, count: 1 });
    return true;
  }
  if (entry.count >= apiKey.rateLimitPerMin) {
    return false;
  }
  entry.count += 1;
  return true;
}

export function resolveBaseUrl(req?: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && envUrl.startsWith('http')) {
    return envUrl.replace(/\/$/, '');
  }
  if (req) {
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader) || req.protocol || 'https';
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
    const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) || `localhost:${DEFAULT_PORT}`;
    return `${proto}://${host}`;
  }
  return `http://localhost:${DEFAULT_PORT}`;
}

export function buildDiagnosticSnapshot(hooks?: GatewayAppHooks): DiagnosticSnapshot {
  const state = gatewayStore.getState();
  const memMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
  const totalReq = state.metrics.totalRequests;
  const avgLat = totalReq > 0 ? Math.round(state.metrics.totalLatencyMs / totalReq) : 0;

  const hPrimary = state.providers.find((p) => p.id === 'gemini-hydrogen-primary')?.status || 'online';
  const aPrimary = state.providers.find((p) => p.id === 'gemini-audio-lite-tts')?.status || 'online';
  const openMesh = state.providers.find((p) => p.id === 'pollinations-open-llm')?.status || 'online';
  const wsCounts = hooks?.getWsCounts?.() ?? { adminClients: 0, externalClients: 0 };

  return {
    uptimeSeconds: Math.round(process.uptime()),
    memoryMb: memMb,
    totalRequests: totalReq,
    cacheHits: state.metrics.cacheHits,
    cacheEntries: getCacheSize(),
    quotaBlocksDetected: state.metrics.quotaBlocksDetected,
    failoversExecuted: state.metrics.failoversExecuted,
    avgLatencyMs: avgLat,
    geminiHydrogenHealth: hPrimary,
    geminiAudioHealth: aPrimary,
    freeBackupMeshHealth: openMesh,
    wsAdminClients: wsCounts.adminClients,
    wsExternalClients: wsCounts.externalClients,
  };
}

export function buildConnectionDiagnostics(): ConnectionDiagnosticsReport {
  const state = gatewayStore.getState();
  const persistence = gatewayStore.getPersistenceInfo();
  const adminStatus = isAdminConfigured();
  const sessionSecretConfigured = Boolean(process.env.SESSION_SECRET?.trim());
  const geminiKeyConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const sessionSecretStable =
    sessionSecretConfigured || adminStatus.source === 'env' || geminiKeyConfigured;

  const logs = state.telemetryLogs;
  const successLogs = logs.filter((l) => l.statusCode < 400);
  const rejectedLogs = logs.filter((l) => l.statusCode >= 400);
  const totalCalls = logs.length;
  const successCalls = successLogs.length;
  const rejectedCalls = rejectedLogs.length;
  const successRatePct = totalCalls > 0 ? Math.round((successCalls / totalCalls) * 100) : 100;

  const lastSuccess = successLogs[0] || null;
  const lastRejected = rejectedLogs[0] || null;

  const appConsumption: AppConsumptionSummary[] = state.connectedSites
    .map((site) => {
      const endpointsEntries = Object.entries(site.endpointsUsed || {})
        .sort((a, b) => b[1] - a[1])
        .map(([endpoint, count]) => ({ endpoint, count }));
      if (endpointsEntries.length === 0 && site.lastEndpoint) {
        endpointsEntries.push({ endpoint: site.lastEndpoint, count: site.totalRequests });
      }
      return {
        id: site.id,
        projectName: site.projectName,
        siteUrl: site.siteUrl,
        apiKeyId: site.apiKeyId,
        apiKeyName: site.apiKeyName,
        status: site.status,
        totalRequests: site.totalRequests,
        successRequests: site.successRequests ?? site.totalRequests,
        errorRequests: site.errorRequests ?? 0,
        estimatedTokens: site.estimatedTokens ?? 0,
        bytesIn: site.bytesIn ?? 0,
        bytesOut: site.bytesOut ?? site.bytesConsumed ?? 0,
        avgLatencyMs: site.avgLatencyMs,
        activeUsersCount: site.activeUsersCount,
        lastPlatformLabel: site.lastPlatformLabel || 'Cliente HTTP',
        lastClientIp: site.lastClientIp || '—',
        lastEndpoint: site.lastEndpoint,
        lastSeenAt: site.lastSeenAt,
        firstConnectedAt: site.firstConnectedAt,
        endpointsUsed: endpointsEntries,
        modalityBreakdown: site.modalityBreakdown ?? createEmptyUsageBreakdown(),
      };
    })
    .sort((a, b) => b.totalRequests - a.totalRequests);

  return {
    checkedAt: new Date().toISOString(),
    runtimeEnvironment: persistence.runtimeEnvironment,
    persistenceMode: persistence.persistenceMode,
    persistenceLabel: persistence.persistenceLabel,
    persistenceWarning: persistence.persistenceWarning,
    envChecks: {
      geminiApiKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      adminPasscodeConfigured: adminStatus.configured,
      adminAuthSource: adminStatus.source,
      sessionSecretStable,
      registeredKeysEnvCount: getEnvRegisteredKeysCount(),
      sharedStoreConnected: persistence.sharedStoreConnected,
      sharedStoreError: persistence.sharedStoreError,
    },
    summary: {
      totalCalls,
      successCalls,
      rejectedCalls,
      successRatePct,
      lastExternalCallAt: lastSuccess?.timestamp || null,
      lastExternalSite: lastSuccess ? `${lastSuccess.projectName} (${lastSuccess.siteUrl})` : null,
      lastRejectedCallAt: lastRejected?.timestamp || null,
      lastRejectedReason: lastRejected?.message || null,
      lastRejectedEndpoint: lastRejected ? `${lastRejected.httpMethod || 'POST'} ${lastRejected.endpoint}` : null,
    },
    acceptedAuthFormats: [
      'Authorization: Bearer <chave>',
      'Authorization: <chave>',
      'x-api-key: <chave>',
      'x-custom-api-key: <chave>',
      'api-key: <chave>',
      '?apiKey=<chave>',
    ],
    appConsumption,
  };
}

export function buildDashboardState(req?: Request, hooks?: GatewayAppHooks): AdminDashboardState {
  const state = gatewayStore.getState();
  const baseUrl = resolveBaseUrl(req);
  const wsProto = baseUrl.startsWith('https://') ? 'wss://' : 'ws://';
  const hostPart = baseUrl.replace(/^https?:\/\//, '');

  return {
    apiKeys: state.apiKeys,
    customApis: state.customApis,
    providers: state.providers,
    optimizer: state.optimizer,
    connectedSites: state.connectedSites,
    activeUsers: state.activeUsers,
    telemetryLogs: state.telemetryLogs,
    diagnostics: buildDiagnosticSnapshot(hooks),
    connectionDiagnostics: buildConnectionDiagnostics(),
    encryptedVault: encryptKeysVault(state.apiKeys),
    fixedEndpoints: {
      baseUrl,
      robotUniversalLink: `${baseUrl}/api/v1/robot`,
      sweepEndpoint: `${baseUrl}/api/v1/sweep`,
      customApiBase: `${baseUrl}/api/v1/custom`,
      architectureManifest: `${baseUrl}/api/v1/architecture`,
      unifiedGateway: `${baseUrl}/api/v1/gateway`,
      universalRealtime: `${baseUrl}/api/v1/universal`,
      audioSynthesize: `${baseUrl}/api/v1/audio/synthesize`,
      audioTranscribe: `${baseUrl}/api/v1/audio/transcribe`,
      realSearch: `${baseUrl}/api/v1/search`,
      googleGps: `${baseUrl}/api/v1/gps`,
      photoAi: `${baseUrl}/api/v1/photo`,
      videoAi: `${baseUrl}/api/v1/video`,
      audioStructuresCatalog: `${baseUrl}/api/v1/structures/audio`,
      ping: `${baseUrl}/api/v1/ping`,
      wsEndpoint: `${wsProto}${hostPart}/ws`,
    },
  };
}

function detectPlatformLabel(userAgent: string, origin: string): string {
  const ua = userAgent.toLowerCase();
  if (ua.includes('vercel')) return 'Vercel Serverless';
  if (ua.includes('curl/')) return 'cURL CLI';
  if (ua.includes('postman')) return 'Postman';
  if (ua.includes('python')) return 'Python Client';
  if (ua.includes('node') || ua.includes('undici') || ua.includes('axios')) return 'Node.js Backend';
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('chrome/')
      ? 'Chrome'
      : ua.includes('firefox/')
        ? 'Firefox'
        : ua.includes('safari/')
          ? 'Safari'
          : '';
  const os = ua.includes('android')
    ? 'Android'
    : ua.includes('iphone') || ua.includes('ipad')
      ? 'iOS'
      : ua.includes('windows')
        ? 'Windows'
        : ua.includes('mac os')
          ? 'macOS'
          : ua.includes('linux')
            ? 'Linux'
            : '';
  if (browser && os) return `${browser} · ${os}`;
  if (browser) return browser;
  if (os) return os;
  if (origin) return 'Navegador Web';
  return 'Cliente HTTP';
}

function extractClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw =
    (Array.isArray(xff) ? xff[0] : typeof xff === 'string' ? xff.split(',')[0] : '') ||
    (typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'] : '') ||
    req.ip ||
    '';
  return raw.trim().replace(/^::ffff:/i, '') || 'desconhecido';
}

function extractCallerContext(req: Request, apiKey: ApiKeyRecord) {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].trim() : '';
  const clientIp = extractClientIp(req);
  const platformLabel = detectPlatformLabel(userAgent, origin || referer);

  const headerOrigin =
    (typeof req.headers['x-site-url'] === 'string' && req.headers['x-site-url'].trim()) ||
    (typeof req.query.siteUrl === 'string' && req.query.siteUrl.trim()) ||
    origin ||
    referer ||
    '';

  const siteUrl =
    (typeof body.siteUrl === 'string' && body.siteUrl.trim()) ||
    headerOrigin ||
    apiKey.targetSiteUrl ||
    'Origem Externa';

  const projectName =
    (typeof req.headers['x-project-name'] === 'string' && req.headers['x-project-name'].trim()) ||
    (typeof req.query.projectName === 'string' && req.query.projectName.trim()) ||
    (typeof body.projectName === 'string' && body.projectName.trim()) ||
    apiKey.targetProject ||
    'Projeto Conectado';

  const userId =
    (typeof req.headers['x-user-id'] === 'string' && req.headers['x-user-id'].trim()) ||
    (typeof req.query.userId === 'string' && req.query.userId.trim()) ||
    (typeof body.userId === 'string' && body.userId.trim()) ||
    `usr-${crypto.createHash('sha256').update(clientIp || 'client').digest('hex').slice(0, 6)}`;

  const displayName =
    (typeof req.headers['x-user-name'] === 'string' && req.headers['x-user-name'].trim()) ||
    (typeof body.userName === 'string' && body.userName.trim()) ||
    userId;

  const requestBytes =
    Buffer.byteLength(JSON.stringify(body || {}), 'utf-8') +
    Buffer.byteLength(req.originalUrl || '', 'utf-8');

  return {
    siteUrl,
    projectName,
    userId,
    displayName,
    clientIp,
    origin,
    referer,
    userAgent,
    platformLabel,
    httpMethod: req.method,
    requestBytes,
  };
}

function summarizeResultTelemetry(queryText: string, result: unknown) {
  const obj = (result && typeof result === 'object' ? result : {}) as {
    text?: string;
    transcript?: string;
    audioBase64?: string | null;
    photos?: unknown[];
    videos?: unknown[];
    gpsLocations?: unknown[];
    searchSources?: unknown[];
    enginesQueried?: string[];
  };
  const outText = obj.text || obj.transcript || '';
  const responseBytes =
    Buffer.byteLength(outText, 'utf-8') +
    (obj.audioBase64 ? Math.ceil((obj.audioBase64.length * 3) / 4) : 0) +
    Buffer.byteLength(
      JSON.stringify({
        photos: obj.photos?.length ?? 0,
        videos: obj.videos?.length ?? 0,
        gps: obj.gpsLocations?.length ?? 0,
        sources: obj.searchSources?.length ?? 0,
      }),
      'utf-8'
    );
  const estimatedTokens = Math.max(
    1,
    Math.ceil((queryText.length + outText.length) / 4)
  );
  return {
    responseBytes,
    estimatedTokens,
    responsePreview: outText.trim().slice(0, 340),
    enginesQueried: Array.isArray(obj.enginesQueried) ? obj.enginesQueried : undefined,
    mediaSummary: {
      photos: Array.isArray(obj.photos) ? obj.photos.length : 0,
      videos: Array.isArray(obj.videos) ? obj.videos.length : 0,
      gps: Array.isArray(obj.gpsLocations) ? obj.gpsLocations.length : 0,
      sources: Array.isArray(obj.searchSources) ? obj.searchSources.length : 0,
      hasAudio: Boolean(obj.audioBase64),
    },
  };
}

function extractGatewayApiKeySecret(req: Request): string {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearer = auth.toLowerCase().startsWith('bearer ')
    ? auth.slice(7).trim()
    : auth && !auth.toLowerCase().startsWith('basic ')
      ? auth
      : '';
  return (
    (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '') ||
    (typeof req.headers['x-custom-api-key'] === 'string'
      ? req.headers['x-custom-api-key'].trim()
      : '') ||
    (typeof req.headers['x-custom-key'] === 'string' ? req.headers['x-custom-key'].trim() : '') ||
    (typeof req.headers['x-goog-api-key'] === 'string' ? req.headers['x-goog-api-key'].trim() : '') ||
    (typeof req.headers['api-key'] === 'string' ? req.headers['api-key'].trim() : '') ||
    bearer ||
    (typeof req.query.apiKey === 'string' ? req.query.apiKey.trim() : '') ||
    (typeof req.query.key === 'string' ? req.query.key.trim() : '') ||
    (typeof req.query.api_key === 'string' ? req.query.api_key.trim() : '') ||
    (typeof req.query.token === 'string' ? req.query.token.trim() : '') ||
    (typeof body.apiKey === 'string' ? body.apiKey.trim() : '') ||
    (typeof body.api_key === 'string' ? body.api_key.trim() : '') ||
    (typeof body.key === 'string' ? body.key.trim() : '') ||
    (typeof body.token === 'string' ? body.token.trim() : '')
  );
}

function authenticateGatewayRequest(
  req: Request,
  res: Response,
  requiredFunction: ApiKeyFunction,
  onRejectedBroadcast?: () => void
): ApiKeyRecord | null {
  const state = gatewayStore.getState();
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].trim() : '';
  const clientIp = extractClientIp(req);
  const siteUrl =
    (typeof req.headers['x-site-url'] === 'string' && req.headers['x-site-url'].trim()) ||
    origin ||
    referer ||
    `IP ${clientIp}`;
  const platformLabel = detectPlatformLabel(userAgent, origin || referer);

  if (!state.optimizer.globalApiGateOpen) {
    gatewayStore.recordRejectedAttempt({
      endpoint: req.path,
      httpMethod: req.method,
      statusCode: 503,
      reason: 'Portão global bloqueado pelo administrador.',
      siteUrl,
      clientIp,
      origin,
      referer,
      userAgent,
      platformLabel,
    });
    onRejectedBroadcast?.();
    res.status(503).json({
      error: 'GATEWAY_LOCKED',
      message: 'O portão global de APIs foi bloqueado temporariamente pelo administrador.',
    });
    return null;
  }

  const headerKey = extractGatewayApiKeySecret(req);

  if (!headerKey) {
    gatewayStore.recordRejectedAttempt({
      endpoint: req.path,
      httpMethod: req.method,
      statusCode: 401,
      reason: 'Site tentou conectar sem enviar chave API (x-api-key ou Bearer).',
      siteUrl,
      clientIp,
      origin,
      referer,
      userAgent,
      platformLabel,
    });
    onRejectedBroadcast?.();
    res.status(401).json({
      error: 'API_KEY_REQUIRED',
      message: 'Envie a chave no header x-api-key ou Authorization: Bearer <sua_chave>.',
    });
    return null;
  }

  const keyPreview = `${headerKey.slice(0, 10)}...${headerKey.slice(-4)}`;
  const apiKey = gatewayStore.findKeyBySecret(headerKey);
  if (!apiKey) {
    gatewayStore.recordRejectedAttempt({
      endpoint: req.path,
      httpMethod: req.method,
      statusCode: 401,
      reason: 'Chave enviada pelo site externo não foi reconhecida.',
      siteUrl,
      clientIp,
      origin,
      referer,
      userAgent,
      platformLabel,
      keyPreview,
    });
    onRejectedBroadcast?.();
    res.status(401).json({
      error: 'INVALID_API_KEY',
      message: 'Chave de API não reconhecida na plataforma.',
    });
    return null;
  }

  if (apiKey.status !== 'active') {
    gatewayStore.recordRejectedAttempt({
      endpoint: req.path,
      httpMethod: req.method,
      statusCode: 403,
      reason: `Chave "${apiKey.name}" está ${apiKey.status} no painel.`,
      siteUrl,
      clientIp,
      origin,
      referer,
      userAgent,
      platformLabel,
      keyPreview: apiKey.keyPreview,
    });
    onRejectedBroadcast?.();
    res.status(403).json({
      error: 'API_KEY_LOCKED',
      status: apiKey.status,
      message: `Esta chave API está com status "${apiKey.status}" no painel administrativo.`,
    });
    return null;
  }

  const hasPermission =
    apiKey.functions.includes('omni_all') ||
    apiKey.functions.includes('universal_realtime') ||
    apiKey.functions.includes(requiredFunction);
  if (!hasPermission) {
    gatewayStore.recordRejectedAttempt({
      endpoint: req.path,
      httpMethod: req.method,
      statusCode: 403,
      reason: `Chave "${apiKey.name}" sem permissão para "${requiredFunction}".`,
      siteUrl,
      clientIp,
      origin,
      referer,
      userAgent,
      platformLabel,
      keyPreview: apiKey.keyPreview,
    });
    onRejectedBroadcast?.();
    res.status(403).json({
      error: 'FUNCTION_NOT_ALLOWED',
      message: `Esta chave não possui permissão para a função "${requiredFunction}".`,
    });
    return null;
  }

  if (!checkRateLimit(apiKey)) {
    gatewayStore.recordRejectedAttempt({
      endpoint: req.path,
      httpMethod: req.method,
      statusCode: 429,
      reason: `Limite por minuto (${apiKey.rateLimitPerMin}/min) atingido na chave "${apiKey.name}".`,
      siteUrl,
      clientIp,
      origin,
      referer,
      userAgent,
      platformLabel,
      keyPreview: apiKey.keyPreview,
    });
    onRejectedBroadcast?.();
    res.status(429).json({
      error: 'KEY_RATE_LIMIT',
      message: 'Limite por minuto desta chave atingido. Tente novamente em instantes.',
    });
    return null;
  }

  return apiKey;
}

export function createGatewayApp(hooks?: GatewayAppHooks): Express {
  const app = express();
  const broadcast = (event: { type: string; payload: unknown }) => {
    hooks?.broadcastToAdmins?.(event);
  };

  app.set('trust proxy', true);
  app.use(express.json({ limit: '20mb' }));

  // Ensure cross-instance KV / disk sync before handling API requests
  app.use('/api', async (req, _res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    await gatewayStore.ensureSynced(req.path === '/admin/dashboard');
    next();
  });
  app.use('/v1', async (_req, _res, next) => {
    await gatewayStore.ensureSynced();
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  // ADMIN AUTH ROUTES
  app.get('/api/admin/auth-status', (_req, res) => {
    const status = isAdminConfigured();
    res.json({
      configured: status.configured,
      mode: status.configured ? 'login' : 'claim',
      source: status.source,
    });
  });

  app.post('/api/admin/claim', async (req, res) => {
    const status = isAdminConfigured();
    if (status.configured) {
      res.status(409).json({
        error: 'ALREADY_CONFIGURED',
        message: 'A senha administrativa já foi configurada. Use o login padrão.',
      });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        message: 'Informe uma senha com pelo menos 4 caracteres.',
      });
      return;
    }

    const { hash, salt } = hashPasscode(passcode);
    const state = gatewayStore.getState();
    state.adminPasscodeHash = hash;
    state.adminPasscodeSalt = salt;
    gatewayStore.save();
    await gatewayStore.flushSharedStore();

    const token = signAdminToken('admin');
    res.json({
      token,
      configured: true,
      message: 'Senha mestre definida. Gere e controle suas chaves de API no painel.',
    });
  });

  app.post('/api/admin/login', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'PASSCODE_REQUIRED', message: 'Informe a senha de acesso.' });
      return;
    }

    const envPass = process.env.ADMIN_ACCESS_PASSCODE?.trim();
    const state = gatewayStore.getState();

    let valid = false;
    if (envPass && envPass.length > 0) {
      valid = verifyEnvPasscode(passcode, envPass);
    } else if (state.adminPasscodeHash && state.adminPasscodeSalt) {
      valid = verifyPasscodeConstantTime(passcode, state.adminPasscodeHash, state.adminPasscodeSalt);
    } else {
      res.status(409).json({
        error: 'NOT_CLAIMED',
        message: 'Nenhuma senha configurada ainda. Defina a senha inicial primeiro.',
      });
      return;
    }

    if (!valid) {
      res.status(401).json({
        error: 'INVALID_PASSCODE',
        message: 'Senha incorreta. Acesso ao painel de APIs negado.',
      });
      return;
    }

    const token = signAdminToken('admin');
    res.json({ token, message: 'Acesso administrativo liberado.' });
  });

  // PROTECTED ADMIN CONTROL ROUTES
  app.get('/api/admin/dashboard', requireAdminAuth, async (req, res) => {
    await gatewayStore.ensureSynced(true);
    res.json(buildDashboardState(req, hooks));
  });

  app.post('/api/admin/keys/restore-vault', requireAdminAuth, async (req, res) => {
    const vaultToken =
      typeof req.body?.encryptedVault === 'string' ? req.body.encryptedVault.trim() : '';
    if (!vaultToken) {
      res.status(400).json({ error: 'VAULT_REQUIRED', message: 'Cofre criptografado ausente.' });
      return;
    }
    const decodedKeys = decryptKeysVault(vaultToken);
    if (!decodedKeys) {
      res.status(400).json({
        error: 'INVALID_VAULT',
        message: 'Não foi possível validar o cofre local com a chave de sessão atual.',
      });
      return;
    }
    const restoredCount = gatewayStore.restoreVaultKeys(decodedKeys);
    if (restoredCount > 0) {
      await gatewayStore.flushSharedStore();
    }
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ restoredCount, dashboard });
  });

  app.post('/api/admin/keys/restore-keys', requireAdminAuth, async (req, res) => {
    const rawKeys = req.body?.keys;
    if (!Array.isArray(rawKeys)) {
      res.status(400).json({ error: 'KEYS_ARRAY_REQUIRED', message: 'Lista de chaves inválida.' });
      return;
    }
    const bounded = rawKeys.slice(0, 100) as ApiKeyRecord[];
    const restoredCount = gatewayStore.restoreVaultKeys(bounded);
    if (restoredCount > 0) {
      await gatewayStore.flushSharedStore();
    }
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ restoredCount, dashboard });
  });

  app.post('/api/admin/keys', requireAdminAuth, async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const targetProject = typeof req.body?.targetProject === 'string' ? req.body.targetProject.trim() : '';
    const targetSiteUrl = typeof req.body?.targetSiteUrl === 'string' ? req.body.targetSiteUrl.trim() : '';
    const rateLimitPerMin = Number(req.body?.rateLimitPerMin) || 120;
    const rawFns: unknown[] = Array.isArray(req.body?.functions)
      ? req.body.functions
      : ['omni_all', 'universal_realtime'];
    const allowedSet = new Set<ApiKeyFunction>(ALLOWED_FUNCTIONS);
    const functions = rawFns.filter(
      (f): f is ApiKeyFunction => typeof f === 'string' && allowedSet.has(f as ApiKeyFunction)
    );

    if (!name) {
      res.status(400).json({ error: 'NAME_REQUIRED', message: 'Informe um nome identificador para a API.' });
      return;
    }

    const created = gatewayStore.createApiKey({
      name,
      functions: functions.length > 0 ? functions : [...ALL_KEY_FUNCTIONS],
      targetProject,
      targetSiteUrl,
      rateLimitPerMin,
    });
    await gatewayStore.flushSharedStore();

    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.status(201).json({ key: created, encryptedVault: dashboard.encryptedVault });
  });

  app.patch('/api/admin/keys/:id', requireAdminAuth, async (req, res) => {
    const state = gatewayStore.getState();
    const key = state.apiKeys.find((k) => k.id === req.params.id);
    if (!key) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Chave não encontrada.' });
      return;
    }

    if (typeof req.body?.status === 'string') {
      const allowed: ApiKeyStatus[] = ['active', 'paused', 'revoked'];
      if (allowed.includes(req.body.status as ApiKeyStatus)) {
        key.status = req.body.status as ApiKeyStatus;
      }
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      key.name = req.body.name.trim();
    }
    if (typeof req.body?.targetProject === 'string') {
      key.targetProject = req.body.targetProject.trim();
    }
    if (typeof req.body?.targetSiteUrl === 'string') {
      key.targetSiteUrl = req.body.targetSiteUrl.trim();
    }
    if (Array.isArray(req.body?.functions) && req.body.functions.length > 0) {
      key.functions = req.body.functions as ApiKeyFunction[];
    }

    gatewayStore.save();
    await gatewayStore.flushSharedStore();
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ key, encryptedVault: dashboard.encryptedVault });
  });

  app.delete('/api/admin/keys/:id', requireAdminAuth, async (req, res) => {
    const headerPass =
      typeof req.headers['x-admin-passcode'] === 'string'
        ? req.headers['x-admin-passcode'].trim()
        : '';
    const bodyPass = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const passcode = bodyPass || headerPass;

    if (!passcode) {
      res.status(400).json({
        error: 'PASSCODE_REQUIRED',
        message: 'Digite a senha administrativa para confirmar e apagar esta chave API.',
      });
      return;
    }

    if (!verifyAdminPasscode(passcode)) {
      res.status(403).json({
        error: 'INVALID_PASSCODE',
        message: 'Senha incorreta. A chave API permanece fixa na plataforma.',
      });
      return;
    }

    const deleted = gatewayStore.deleteApiKey(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Chave não encontrada.' });
      return;
    }
    await gatewayStore.flushSharedStore();
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ deleted: true, encryptedVault: dashboard.encryptedVault });
  });

  app.patch('/api/admin/optimizer', requireAdminAuth, async (req, res) => {
    const state = gatewayStore.getState();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    const keys: Array<keyof typeof state.optimizer> = [
      'smartCacheEnabled',
      'autoFailoverQuotaShield',
      'lowLatencyMode',
      'liteAudioConservation',
      'globalApiGateOpen',
      'simulateGeminiQuotaBlock',
    ];

    for (const k of keys) {
      if (typeof body[k] === 'boolean') {
        state.optimizer[k] = body[k] as boolean;
      }
    }

    gatewayStore.save();
    await gatewayStore.flushSharedStore();
    broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    res.json({ optimizer: state.optimizer });
  });

  app.post('/api/admin/diagnostics/probe', requireAdminAuth, async (req, res) => {
    try {
      const probe = await runLiveDiagnosticProbes();
      await gatewayStore.flushSharedStore();
      broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
      res.json(probe);
    } catch (err) {
      res.status(500).json({
        error: 'PROBE_FAILED',
        message: err instanceof Error ? err.message : 'Erro ao executar sonda de diagnóstico.',
      });
    }
  });

  app.post('/api/admin/diagnostics/clear-cache', requireAdminAuth, (req, res) => {
    const cleared = clearResponseCache();
    broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    res.json({ cleared });
  });

  app.post('/api/admin/diagnostics/reset-circuit', requireAdminAuth, async (req, res) => {
    const state = gatewayStore.getState();
    state.optimizer.simulateGeminiQuotaBlock = false;
    for (const p of state.providers) {
      p.status = p.priority === 1 || p.tier === 'open_zero_quota' ? 'online' : 'standby';
    }
    gatewayStore.save();
    await gatewayStore.flushSharedStore();
    broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    res.json({ reset: true });
  });

  app.get('/api/admin/audio-structures', requireAdminAuth, (req, res) => {
    const result = queryAudioStructures({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      voice: typeof req.query.voice === 'string' ? req.query.voice : undefined,
      lang: typeof req.query.lang === 'string' ? req.query.lang : undefined,
      persona: typeof req.query.persona === 'string' ? req.query.persona : undefined,
      acoustic: typeof req.query.acoustic === 'string' ? req.query.acoustic : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 24,
    });
    res.json(result);
  });

  app.get('/api/admin/architecture-backup', requireAdminAuth, (req, res) => {
    const baseUrl = resolveBaseUrl(req);
    const includeFullAudio = req.query.full !== '0';
    const manifest = buildCompiledArchitectureManifest(baseUrl, {
      includeAllAudioStructures: includeFullAudio,
    });
    res.json(manifest);
  });

  // CUSTOM API CONNECTORS MANAGEMENT (ADMIN)
  app.post('/api/admin/custom-apis', requireAdminAuth, async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const slug = typeof req.body?.slug === 'string' ? req.body.slug.trim() : name;
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const linkedKeyId = typeof req.body?.linkedKeyId === 'string' ? req.body.linkedKeyId.trim() : 'any';
    const rawMode = typeof req.body?.sweepMode === 'string' ? req.body.sweepMode : 'sweep_all';
    const allowedModes: CustomApiSweepMode[] = [
      'sweep_all',
      'search',
      'gps',
      'photo',
      'video',
      'audio_speaker',
      'hybrid_external',
    ];
    const sweepMode: CustomApiSweepMode = allowedModes.includes(rawMode as CustomApiSweepMode)
      ? (rawMode as CustomApiSweepMode)
      : 'sweep_all';
    const externalTargetUrl =
      typeof req.body?.externalTargetUrl === 'string' ? req.body.externalTargetUrl.trim() : '';

    if (!name) {
      res.status(400).json({ error: 'NAME_REQUIRED', message: 'Informe um nome para a API Custom.' });
      return;
    }

    let safeExternalUrl: string | undefined;
    if (externalTargetUrl) {
      const check = await validateSafeExternalUrl(externalTargetUrl);
      if (!check.ok) {
        res.status(400).json({
          error: 'INVALID_EXTERNAL_URL',
          message: check.reason || 'URL externa da API Custom não é permitida.',
        });
        return;
      }
      safeExternalUrl = check.normalizedUrl;
    }

    const created = gatewayStore.createCustomApi({
      name,
      slug,
      description:
        description ||
        'API Custom conectada à malha Hismiler com varredura completa em tempo real.',
      linkedKeyId,
      sweepMode,
      externalTargetUrl: safeExternalUrl,
    });
    await gatewayStore.flushSharedStore();

    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.status(201).json({ customApi: created, dashboard });
  });

  app.patch('/api/admin/custom-apis/:id', requireAdminAuth, async (req, res) => {
    const state = gatewayStore.getState();
    const custom = state.customApis.find((c) => c.id === req.params.id);
    if (!custom) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'API Custom não encontrada.' });
      return;
    }
    if (req.body?.status === 'active' || req.body?.status === 'paused') {
      custom.status = req.body.status;
    }
    gatewayStore.save();
    await gatewayStore.flushSharedStore();
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ customApi: custom, dashboard });
  });

  app.delete('/api/admin/custom-apis/:id', requireAdminAuth, async (req, res) => {
    const deleted = gatewayStore.deleteCustomApi(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'API Custom não encontrada.' });
      return;
    }
    await gatewayStore.flushSharedStore();
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ deleted: true, dashboard });
  });

  // PUBLIC FIXED PLATFORM GATEWAY ROUTES (/api/v1/* & /v1/*)
  const gatewayCorsMiddleware = (req: Request, res: Response, next: () => void) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, x-api-key, x-custom-api-key, x-custom-key, x-goog-api-key, api-key, x-ai-model, x-project-name, x-site-url, x-user-id, x-user-name'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
  app.use('/api/v1', gatewayCorsMiddleware);
  app.use('/v1', gatewayCorsMiddleware);

  // Persist & broadcast any telemetry recorded on /api/v1 or /v1 before response finishes on serverless
  const flushContext = new AsyncLocalStorage<Promise<void>[]>();
  gatewayStore.setActivityHook(() => {
    const flushes = flushContext.getStore();
    if (flushes) {
      flushes.push(gatewayStore.flushSharedStore());
    } else {
      void gatewayStore.flushSharedStore();
    }
  });
  const flushMiddleware = (_req: Request, res: Response, next: () => void) => {
    const flushes: Promise<void>[] = [];
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (flushes.length > 0) {
        const pending = flushes.splice(0, flushes.length);
        void Promise.allSettled(pending).finally(() => origJson(body));
        return res;
      }
      return origJson(body);
    }) as Response['json'];
    flushContext.run(flushes, () => next());
  };
  app.use('/api/v1', flushMiddleware);
  app.use('/v1', flushMiddleware);

  const authGateway = (req: Request, res: Response, fn: ApiKeyFunction): ApiKeyRecord | null =>
    authenticateGatewayRequest(req, res, fn, () => {
      broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    });

  const handlePingRoute = (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const start = Date.now();
    const apiKey = authGateway(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const latencyMs = Math.max(1, Date.now() - start);
    const recorded = gatewayStore.recordConnectionActivity({
      apiKey,
      projectName: ctx.projectName,
      siteUrl: ctx.siteUrl,
      userId: ctx.userId,
      displayName: ctx.displayName,
      endpoint: req.path,
      capability: 'Teste de Conexão Externa',
      providerUsed: 'Hismiler Gateway Mesh',
      failoverTriggered: false,
      cacheHit: false,
      latencyMs,
      statusCode: 200,
      message: `Conexão validada de ${ctx.siteUrl}`,
      httpMethod: ctx.httpMethod,
      clientIp: ctx.clientIp,
      origin: ctx.origin,
      referer: ctx.referer,
      userAgent: ctx.userAgent,
      platformLabel: ctx.platformLabel,
      connectionChannel: 'fixed_endpoint',
      queryPreview: 'Handshake / Ping de verificação',
      responsePreview: 'Gateway ativo e pronto para receber requisições',
      requestBytes: ctx.requestBytes,
      responseBytes: 220,
      estimatedTokens: 1,
    });

    broadcast({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
    });

    res.json({
      connected: true,
      gateway: 'Hismiler AI Mesh',
      keyName: apiKey.name,
      functions: apiKey.functions,
      projectRegistered: recorded.site.projectName,
      siteRegistered: recorded.site.siteUrl,
      userRegistered: recorded.user.userId,
      clientIp: ctx.clientIp,
      platformLabel: ctx.platformLabel,
      latencyMs,
      timestamp: new Date().toISOString(),
    });
  };
  app.all('/api/v1/ping', handlePingRoute);
  app.all('/v1/ping', handlePingRoute);

  const handleDiagnoseRoute = (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const start = Date.now();
    const apiKey = authGateway(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const baseUrl = resolveBaseUrl(req);
    const state = gatewayStore.getState();
    const providersOnline = state.providers.filter((p) => p.status === 'online').length;
    const latencyMs = Math.max(1, Date.now() - start);

    const recorded = gatewayStore.recordConnectionActivity({
      apiKey,
      projectName: ctx.projectName,
      siteUrl: ctx.siteUrl,
      userId: ctx.userId,
      displayName: ctx.displayName,
      endpoint: req.path,
      capability: 'Análise Básica da API Gerada',
      providerUsed: 'Hismiler Gateway Mesh',
      failoverTriggered: false,
      cacheHit: false,
      latencyMs,
      statusCode: 200,
      message: `Diagnóstico rápido da chave "${apiKey.name}" aprovado`,
      httpMethod: ctx.httpMethod,
      clientIp: ctx.clientIp,
      origin: ctx.origin,
      referer: ctx.referer,
      userAgent: ctx.userAgent,
      platformLabel: ctx.platformLabel,
      connectionChannel: 'fixed_endpoint',
      queryPreview: 'Autodiagnóstico da chave API',
      responsePreview: `${providersOnline} motores ativos · chave ${apiKey.status}`,
      requestBytes: ctx.requestBytes,
      responseBytes: 420,
      estimatedTokens: 2,
    });

    broadcast({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
    });

    res.json({
      ok: true,
      status: 'API Funcionando',
      chave: {
        id: apiKey.id,
        nome: apiKey.name,
        preview: apiKey.keyPreview,
        status: apiKey.status,
        projetoAlvo: apiKey.targetProject,
        siteAlvo: apiKey.targetSiteUrl,
        chamadasRegistradas: apiKey.requestCount,
        erros: apiKey.errorCount ?? 0,
        latenciaMediaMs: apiKey.avgLatencyMs ?? latencyMs,
        funcoesLiberadas: apiKey.functions,
      },
      motores: {
        totalCompilados: state.providers.length,
        onlineAgora: providersOnline,
        geminiConfigurado: Boolean(process.env.GEMINI_API_KEY?.trim()),
        backupGratisAtivo: true,
      },
      variaveisVercel: {
        CUSTOM_AI_API_URL: `${baseUrl}/api/v1`,
        CUSTOM_AI_API_KEY: apiKey.keyPreview,
        CUSTOM_AI_MODEL: 'gemini-4-hydrogen',
      },
      latenciaMs: latencyMs,
      verificadoEm: new Date().toISOString(),
    });
  };
  app.all('/api/v1/diagnose', handleDiagnoseRoute);
  app.all('/v1/diagnose', handleDiagnoseRoute);

  app.get('/api/v1/structures/audio', (req, res) => {
    const apiKey = authGateway(req, res, 'audio_tts_1000');
    if (!apiKey) return;

    const start = Date.now();
    const ctx = extractCallerContext(req, apiKey);
    const result = queryAudioStructures({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      voice: typeof req.query.voice === 'string' ? req.query.voice : undefined,
      lang: typeof req.query.lang === 'string' ? req.query.lang : undefined,
      persona: typeof req.query.persona === 'string' ? req.query.persona : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 24,
    });

    const recorded = gatewayStore.recordConnectionActivity({
      apiKey,
      projectName: ctx.projectName,
      siteUrl: ctx.siteUrl,
      userId: ctx.userId,
      displayName: ctx.displayName,
      endpoint: '/api/v1/structures/audio',
      capability: 'Consulta Catálogo 1.080+ Vozes',
      providerUsed: 'Catálogo Neural Hismiler',
      failoverTriggered: false,
      cacheHit: true,
      latencyMs: Math.max(1, Date.now() - start),
      statusCode: 200,
      message: `${result.items.length} estruturas retornadas (total ${result.total})`,
      httpMethod: ctx.httpMethod,
      clientIp: ctx.clientIp,
      origin: ctx.origin,
      referer: ctx.referer,
      userAgent: ctx.userAgent,
      platformLabel: ctx.platformLabel,
      connectionChannel: 'fixed_endpoint',
      queryPreview: typeof req.query.q === 'string' ? req.query.q : 'Listagem de vozes',
      responsePreview: `${result.items.length} estruturas de voz`,
      requestBytes: ctx.requestBytes,
      responseBytes: Buffer.byteLength(JSON.stringify(result), 'utf-8'),
      estimatedTokens: 4,
    });
    broadcast({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
    });

    res.json(result);
  });

  app.post('/api/v1/gateway', async (req, res) => {
    const mode = typeof req.body?.mode === 'string' ? req.body.mode : 'universal';
    const requiredFn: ApiKeyFunction =
      mode === 'search'
        ? 'real_search'
        : mode === 'gps'
          ? 'google_gps'
          : mode === 'photo'
            ? 'photo_vision'
            : mode === 'video'
              ? 'video_ai'
              : mode === 'audio_speaker'
                ? 'audio_speaker'
                : mode === 'audio_chat'
                  ? 'audio_chat'
                  : mode === 'universal'
                    ? 'universal_realtime'
                    : 'omni_all';

    const apiKey = authGateway(req, res, requiredFn);
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'PROMPT_REQUIRED', message: 'O campo "prompt" é obrigatório.' });
      return;
    }

    try {
      let result;
      if (mode === 'universal') {
        result = await executeUniversalRealtimeSearch({
          query: prompt,
          latitude: typeof req.body?.latitude === 'number' ? req.body.latitude : undefined,
          longitude: typeof req.body?.longitude === 'number' ? req.body.longitude : undefined,
          imageBase64: typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : undefined,
          mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
          includeAudioResponse: Boolean(req.body?.includeAudio),
          speakerBoost: Boolean(req.body?.speakerBoost),
          structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
        });
      } else if (mode === 'search') {
        result = await executeRealSearch({
          query: prompt,
          includeAudioResponse: Boolean(req.body?.includeAudio),
          structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
        });
      } else if (mode === 'gps') {
        result = await executeGoogleGps({
          query: prompt,
          latitude: typeof req.body?.latitude === 'number' ? req.body.latitude : undefined,
          longitude: typeof req.body?.longitude === 'number' ? req.body.longitude : undefined,
          includeAudioResponse: Boolean(req.body?.includeAudio),
          structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
        });
      } else if (mode === 'photo') {
        result = await executePhotoAi({
          prompt,
          imageBase64: typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : undefined,
          mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
          includeAudioResponse: Boolean(req.body?.includeAudio),
          structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
        });
      } else if (mode === 'video') {
        result = await executeVideoAi({
          prompt,
          includeAudioResponse: Boolean(req.body?.includeAudio),
          structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
        });
      } else {
        result = await executeUnifiedChat({
          prompt,
          systemInstruction:
            typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction : undefined,
          structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
          includeAudioResponse:
            mode === 'audio_chat' || mode === 'audio_speaker' || Boolean(req.body?.includeAudio),
          speakerBoost: mode === 'audio_speaker' || Boolean(req.body?.speakerBoost),
        });
      }

      const capLabel =
        mode === 'universal'
          ? 'Busca Universal Tempo Real'
          : mode === 'search'
            ? 'Pesquisa Real'
            : mode === 'gps'
              ? 'GPS Padrão Google'
              : mode === 'photo'
                ? 'Foto & Visão IA'
                : mode === 'video'
                  ? 'Vídeo IA'
                  : mode === 'audio_speaker'
                    ? 'Áudio Alto-Falante'
                    : mode === 'audio_chat'
                      ? 'Conversa em Áudio'
                      : 'Texto Unificado IA';

      const tel = summarizeResultTelemetry(prompt, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/gateway',
        capability: capLabel,
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: result.failoverTriggered
          ? `Failover anti-cota ativado -> ${result.providerUsed}`
          : `Processado via ${result.providerUsed}`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: prompt,
        requestBytes: ctx.requestBytes,
        ...tel,
      });

      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });

      res.json({ ok: true, mode, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro interno no roteador de IA';
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/gateway',
        capability: mode,
        providerUsed: 'Falha Upstream',
        failoverTriggered: false,
        cacheHit: false,
        latencyMs: 0,
        statusCode: 502,
        message: msg,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: prompt,
        requestBytes: ctx.requestBytes,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.status(502).json({ ok: false, error: 'AI_UPSTREAM_ERROR', message: msg });
    }
  });

  app.all('/api/v1/universal', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const apiKey = authGateway(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query =
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';
    if (!query) {
      res.status(400).json({ error: 'QUERY_REQUIRED', message: 'Envie "query" ou "prompt".' });
      return;
    }

    try {
      const result = await executeUniversalRealtimeSearch({
        query,
        latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
        longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
        imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        includeAudioResponse: body.includeAudio !== false && req.query.audio !== '0',
        speakerBoost: Boolean(body.speakerBoost),
        structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
      });

      const tel = summarizeResultTelemetry(query, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/universal',
        capability: 'Busca Universal (Tudo)',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `${result.enginesQueried?.length ?? 1} motores paralelos consultados`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: query,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'UNIVERSAL_ERROR',
        message: err instanceof Error ? err.message : 'Erro na busca universal.',
      });
    }
  });

  app.all('/api/v1/photo', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const apiKey = authGateway(req, res, 'photo_vision');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prompt =
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';
    if (!prompt) {
      res.status(400).json({ error: 'PROMPT_REQUIRED', message: 'O campo "prompt" é obrigatório.' });
      return;
    }

    try {
      const result = await executePhotoAi({
        prompt,
        imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        includeAudioResponse: Boolean(body.includeAudio),
        structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
      });
      const tel = summarizeResultTelemetry(prompt, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/photo',
        capability: 'Foto & Visão IA',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `${result.photos?.length ?? 0} imagens retornadas`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: prompt,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'PHOTO_ERROR',
        message: err instanceof Error ? err.message : 'Erro no serviço de foto.',
      });
    }
  });

  app.all('/api/v1/video', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const apiKey = authGateway(req, res, 'video_ai');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prompt =
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';
    if (!prompt) {
      res.status(400).json({ error: 'PROMPT_REQUIRED', message: 'O campo "prompt" é obrigatório.' });
      return;
    }

    try {
      const result = await executeVideoAi({
        prompt,
        includeAudioResponse: Boolean(body.includeAudio),
        structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
      });
      const tel = summarizeResultTelemetry(prompt, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/video',
        capability: 'Vídeo IA',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `${result.videos?.length ?? 0} vídeos encontrados`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: prompt,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'VIDEO_ERROR',
        message: err instanceof Error ? err.message : 'Erro no serviço de vídeo.',
      });
    }
  });

  app.post('/api/v1/audio/synthesize', async (req, res) => {
    const apiKey = authGateway(req, res, 'audio_tts_1000');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const structureId =
      typeof req.body?.structureId === 'string' ? req.body.structureId.trim() : 'AUD-0001';

    if (!text) {
      res.status(400).json({ error: 'TEXT_REQUIRED', message: 'O campo "text" é obrigatório.' });
      return;
    }

    try {
      const result = await executeAudioSynthesis({
        text,
        structureId,
        speakerBoost: Boolean(req.body?.speakerBoost),
      });
      const tel = summarizeResultTelemetry(text, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/audio/synthesize',
        capability: `Áudio ${result.structure.id}`,
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `Voz ${result.structure.voice} · ${result.structure.personaLabel}`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: text,
        requestBytes: ctx.requestBytes,
        ...tel,
        responsePreview: `Áudio ${result.structure.voice} (${result.structure.languageLabel})`,
      });

      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'AUDIO_SYNTH_ERROR',
        message: err instanceof Error ? err.message : 'Erro ao sintetizar áudio.',
      });
    }
  });

  app.post('/api/v1/audio/transcribe', async (req, res) => {
    const apiKey = authGateway(req, res, 'audio_chat');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/webm';
    if (!audioBase64) {
      res.status(400).json({ error: 'AUDIO_REQUIRED', message: 'Envie audioBase64 no corpo da requisição.' });
      return;
    }

    try {
      const result = await executeAudioTranscription({
        audioBase64,
        mimeType,
        prompt: typeof req.body?.prompt === 'string' ? req.body.prompt : undefined,
      });

      const tel = summarizeResultTelemetry('audio-transcribe', result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/audio/transcribe',
        capability: 'Transcrição de Áudio',
        providerUsed: result.providerUsed,
        failoverTriggered: false,
        cacheHit: false,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: 'Áudio transcrito com sucesso',
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: `[Áudio ${mimeType}]`,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'TRANSCRIBE_ERROR',
        message: err instanceof Error ? err.message : 'Falha na transcrição.',
      });
    }
  });

  app.all('/api/v1/search', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const apiKey = authGateway(req, res, 'real_search');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query =
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';
    if (!query) {
      res.status(400).json({ error: 'QUERY_REQUIRED', message: 'O campo "query" é obrigatório.' });
      return;
    }

    try {
      const result = await executeRealSearch({
        query,
        includeAudioResponse: Boolean(body.includeAudio),
        structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
      });
      const tel = summarizeResultTelemetry(query, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/search',
        capability: 'Pesquisa Real Web',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `${result.searchSources?.length ?? 0} fontes reais retornadas`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: query,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'SEARCH_ERROR',
        message: err instanceof Error ? err.message : 'Erro na pesquisa real.',
      });
    }
  });

  app.all('/api/v1/gps', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const apiKey = authGateway(req, res, 'google_gps');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const query =
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';
    if (!query) {
      res.status(400).json({ error: 'QUERY_REQUIRED', message: 'O campo "query" é obrigatório.' });
      return;
    }

    try {
      const result = await executeGoogleGps({
        query,
        latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
        longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
        includeAudioResponse: Boolean(body.includeAudio),
        structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
      });
      const tel = summarizeResultTelemetry(query, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/gps',
        capability: 'GPS Padrão Google',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `${result.gpsLocations?.length ?? 0} locais encontrados`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'fixed_endpoint',
        queryPreview: query,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'GPS_ERROR',
        message: err instanceof Error ? err.message : 'Erro no serviço de GPS.',
      });
    }
  });

  app.get('/api/v1/architecture', (req, res) => {
    const apiKey = authGateway(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const baseUrl = resolveBaseUrl(req);
    const includeFull = req.query.full === '1';
    const manifest = buildCompiledArchitectureManifest(baseUrl, {
      includeAllAudioStructures: includeFull,
    });

    const recorded = gatewayStore.recordConnectionActivity({
      apiKey,
      projectName: ctx.projectName,
      siteUrl: ctx.siteUrl,
      userId: ctx.userId,
      displayName: ctx.displayName,
      endpoint: '/api/v1/architecture',
      capability: 'Arquitetura Gemini Hydrogen Completa',
      providerUsed: 'Hismiler Robot Architecture Mesh',
      failoverTriggered: false,
      cacheHit: false,
      latencyMs: 2,
      statusCode: 200,
      message: `Backup da arquitetura compilada carregado (${manifest.totalCompiledProviders} motores)`,
      httpMethod: ctx.httpMethod,
      clientIp: ctx.clientIp,
      origin: ctx.origin,
      referer: ctx.referer,
      userAgent: ctx.userAgent,
      platformLabel: ctx.platformLabel,
      connectionChannel: 'robot_link',
      queryPreview: includeFull ? 'Manifesto Completo (1.080+ Vozes)' : 'Manifesto Arquitetura',
      responsePreview: `${manifest.totalCompiledProviders} motores compilados`,
      requestBytes: ctx.requestBytes,
      responseBytes: Buffer.byteLength(JSON.stringify(manifest), 'utf-8'),
      estimatedTokens: 12,
    });
    broadcast({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
    });

    res.json({
      ok: true,
      keyName: apiKey.name,
      functions: apiKey.functions,
      architecture: manifest,
    });
  });

  app.all('/api/v1/robot', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    const apiKey = authGateway(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const baseUrl = resolveBaseUrl(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const queryText =
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';

    const includeFull = req.query.full === '1' || body.fullArchitecture === true;
    const architecture = buildCompiledArchitectureManifest(baseUrl, {
      includeAllAudioStructures: includeFull,
    });

    if (!queryText) {
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/robot',
        capability: 'Link Robô Arquitetura Completa',
        providerUsed: 'Gemini Hydrogen Robot + Malha Gratuita',
        failoverTriggered: false,
        cacheHit: false,
        latencyMs: 2,
        statusCode: 200,
        message: `Link do Robô acessado com ${architecture.totalCompiledProviders} IAs compiladas`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'robot_link',
        queryPreview: 'Acesso ao Link do Robô (Arquitetura Completa)',
        responsePreview: `${architecture.totalCompiledProviders} IAs + ${architecture.audioStructuresSummary.total} vozes`,
        requestBytes: ctx.requestBytes,
        responseBytes: Buffer.byteLength(JSON.stringify(architecture), 'utf-8'),
        estimatedTokens: 15,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });

      res.json({
        ok: true,
        robot: 'Hismiler AI Mesh Robot',
        keyName: apiKey.name,
        functions: apiKey.functions,
        message:
          'Link do Robô ativo com toda a arquitetura Gemini Hydrogen na cota grátis + 22 motores gratuitos e 1.080+ estruturas de áudio.',
        usage:
          'Envie POST (ou GET com ?prompt=sua+pergunta) neste mesmo link para executar busca universal, foto, vídeo, GPS, áudio e texto.',
        architecture,
      });
      return;
    }

    try {
      const result = await executeUniversalRealtimeSearch({
        query: queryText,
        latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
        longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
        imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
        includeAudioResponse: body.includeAudio !== false && req.query.audio !== '0',
        speakerBoost: body.speakerBoost !== false,
        structureId:
          (typeof body.structureId === 'string' && body.structureId) ||
          (typeof req.query.structureId === 'string' && req.query.structureId) ||
          'AUD-0001',
      });

      const tel = summarizeResultTelemetry(queryText, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/robot',
        capability: 'Robô Universal (Arquitetura Completa)',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `${result.enginesQueried?.length ?? 1} motores executados via Link do Robô`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'robot_link',
        queryPreview: queryText,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });

      res.json({
        ok: true,
        robot: 'Hismiler AI Mesh Robot',
        keyName: apiKey.name,
        functions: apiKey.functions,
        ...result,
        architecture,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'ROBOT_EXECUTION_ERROR',
        message: err instanceof Error ? err.message : 'Erro ao executar o robô.',
      });
    }
  });

  // Helper to safely query an external Custom API URL (SSRF-guarded)
  async function invokeExternalCustomTarget(
    customApi: CustomApiEndpoint,
    queryText: string
  ): Promise<{ ok: boolean; status: number; preview: string } | null> {
    if (!customApi.externalTargetUrl) return null;
    const guard = await validateSafeExternalUrl(customApi.externalTargetUrl);
    if (!guard.ok || !guard.normalizedUrl) {
      return {
        ok: false,
        status: 403,
        preview: guard.reason || 'Destino externo bloqueado pela proteção de rede.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const targetUrl = new URL(guard.normalizedUrl);
      if (queryText && !targetUrl.searchParams.has('q')) {
        targetUrl.searchParams.set('q', queryText.slice(0, 200));
      }
      const upstream = await fetch(targetUrl.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Accept: 'application/json, text/plain;q=0.9',
          'User-Agent': 'HismilerAIMesh-CustomConnector/1.0',
        },
      });
      const rawText = await upstream.text();
      return {
        ok: upstream.ok,
        status: upstream.status,
        preview: rawText.slice(0, 500),
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        preview: err instanceof Error ? err.message : 'Erro ao consultar API custom externa.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // PUBLIC CUSTOM API ENDPOINT (/api/v1/custom/:slug)
  app.all('/api/v1/custom/:slug', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    const apiKey = authGateway(req, res, 'universal_realtime');
    if (!apiKey) return;

    const slug = String(req.params.slug || '').trim();
    const customApi = gatewayStore.findCustomApiBySlug(slug);
    if (!customApi) {
      res.status(404).json({
        error: 'CUSTOM_API_NOT_FOUND',
        message: `API Custom "${slug}" não encontrada.`,
      });
      return;
    }
    if (customApi.status !== 'active') {
      res.status(403).json({
        error: 'CUSTOM_API_PAUSED',
        message: `A API Custom "${customApi.name}" está pausada no painel.`,
      });
      return;
    }
    if (customApi.linkedKeyId && customApi.linkedKeyId !== 'any' && customApi.linkedKeyId !== apiKey.id) {
      res.status(403).json({
        error: 'CUSTOM_API_KEY_MISMATCH',
        message: 'Esta API Custom está vinculada a outra chave gerada.',
      });
      return;
    }

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const queryText =
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      `Status e dados da API Custom ${customApi.name}`;

    try {
      let result: Awaited<ReturnType<typeof executeUniversalRealtimeSearch>> | Record<string, unknown>;
      if (customApi.sweepMode === 'search') {
        result = await executeRealSearch({
          query: queryText,
          includeAudioResponse: body.includeAudio !== false,
          structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
        });
      } else if (customApi.sweepMode === 'gps') {
        result = await executeGoogleGps({
          query: queryText,
          latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
          longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
          includeAudioResponse: body.includeAudio !== false,
          structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
        });
      } else if (customApi.sweepMode === 'photo') {
        result = await executePhotoAi({
          prompt: queryText,
          imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
          mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
          includeAudioResponse: Boolean(body.includeAudio),
          structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
        });
      } else if (customApi.sweepMode === 'video') {
        result = await executeVideoAi({
          prompt: queryText,
          includeAudioResponse: Boolean(body.includeAudio),
          structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
        });
      } else if (customApi.sweepMode === 'audio_speaker') {
        result = await executeUnifiedChat({
          prompt: queryText,
          includeAudioResponse: true,
          speakerBoost: true,
          structureId: typeof body.structureId === 'string' ? body.structureId : 'AUD-0001',
        });
      } else {
        result = await executeUniversalRealtimeSearch({
          query: queryText,
          latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
          longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
          imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
          mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
          includeAudioResponse: body.includeAudio !== false && req.query.audio !== '0',
          speakerBoost: body.speakerBoost !== false,
          structureId: typeof body.structureId === 'string' ? body.structureId : 'AUD-0001',
        });
      }

      const externalResult = await invokeExternalCustomTarget(customApi, queryText);
      customApi.requestCount += 1;
      customApi.lastUsedAt = new Date().toISOString();

      const resObj = result as {
        providerUsed?: string;
        failoverTriggered?: boolean;
        cacheHit?: boolean;
        latencyMs?: number;
        enginesQueried?: string[];
      };
      const tel = summarizeResultTelemetry(queryText, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: `/api/v1/custom/${customApi.slug}`,
        capability: `API Custom: ${customApi.name}`,
        providerUsed: resObj.providerUsed || 'Hismiler Custom Mesh',
        failoverTriggered: Boolean(resObj.failoverTriggered),
        cacheHit: Boolean(resObj.cacheHit),
        latencyMs: resObj.latencyMs || 15,
        statusCode: 200,
        message: externalResult
          ? `API Custom + destino externo HTTP ${externalResult.status}`
          : `API Custom "${customApi.name}" executada (${customApi.sweepMode})`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'custom_api',
        customApiSlug: customApi.slug,
        queryPreview: queryText,
        requestBytes: ctx.requestBytes,
        ...tel,
      });

      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });

      res.json({
        ok: true,
        customApi: {
          id: customApi.id,
          name: customApi.name,
          slug: customApi.slug,
          sweepMode: customApi.sweepMode,
        },
        ...result,
        ...(externalResult ? { customExternalResponse: externalResult } : {}),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'CUSTOM_API_ERROR',
        message: err instanceof Error ? err.message : 'Erro ao executar API Custom.',
      });
    }
  });

  // UNIVERSAL SEARCH SWEEPER ACROSS ALL LINKS & CUSTOM APIS (/api/v1/sweep)
  app.all('/api/v1/sweep', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    const apiKey = authGateway(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const queryText =
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';

    if (!queryText) {
      res.status(400).json({ error: 'QUERY_REQUIRED', message: 'Informe "query" ou "prompt" para varrer.' });
      return;
    }

    const includeCustomApis = body.includeCustomApis !== false;
    const requestedChannel: ConnectionChannel =
      body.source === 'playground' ? 'playground' : 'robot_link';

    try {
      const state = gatewayStore.getState();
      const activeCustomApis = includeCustomApis
        ? state.customApis.filter(
            (c) => c.status === 'active' && (c.linkedKeyId === 'any' || c.linkedKeyId === apiKey.id)
          )
        : [];

      const [universalResult, customSweeps] = await Promise.all([
        executeUniversalRealtimeSearch({
          query: queryText,
          latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
          longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
          imageBase64: typeof body.imageBase64 === 'string' ? body.imageBase64 : undefined,
          mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
          includeAudioResponse: body.includeAudio !== false && req.query.audio !== '0',
          speakerBoost: body.speakerBoost !== false,
          structureId: typeof body.structureId === 'string' ? body.structureId : 'AUD-0001',
        }),
        Promise.all(
          activeCustomApis.slice(0, 6).map(async (c) => {
            const external = await invokeExternalCustomTarget(c, queryText);
            c.requestCount += 1;
            c.lastUsedAt = new Date().toISOString();
            return {
              id: c.id,
              name: c.name,
              slug: c.slug,
              sweepMode: c.sweepMode,
              endpointUrl: `${resolveBaseUrl(req)}/api/v1/custom/${c.slug}`,
              externalResponse: external,
            };
          })
        ),
      ]);

      const enginesAll = [
        ...(universalResult.enginesQueried ?? []),
        ...customSweeps.map((c) => `API Custom: ${c.name} (/api/v1/custom/${c.slug})`),
      ];
      const tel = summarizeResultTelemetry(queryText, universalResult);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: '/api/v1/sweep',
        capability: 'Varredura Completa (Links + API Custom)',
        providerUsed: universalResult.providerUsed,
        failoverTriggered: universalResult.failoverTriggered,
        cacheHit: universalResult.cacheHit,
        latencyMs: universalResult.latencyMs,
        statusCode: 200,
        message: `${enginesAll.length} canais varridos (${customSweeps.length} APIs Custom)`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: requestedChannel,
        queryPreview: queryText,
        requestBytes: ctx.requestBytes,
        ...tel,
        enginesQueried: enginesAll,
      });

      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });

      res.json({
        ok: true,
        sweptLinks: [
          '/api/v1/robot',
          '/api/v1/universal',
          '/api/v1/search',
          '/api/v1/gps',
          '/api/v1/photo',
          '/api/v1/video',
          '/api/v1/audio/synthesize',
        ],
        customApisSwept: customSweeps,
        ...universalResult,
        enginesQueried: enginesAll,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'SWEEP_ERROR',
        message: err instanceof Error ? err.message : 'Erro ao executar varredura completa.',
      });
    }
  });

  // COMPATIBILITY ROUTES FOR EXTERNAL SITES USING CUSTOM_AI_API_URL / CUSTOM_AI_API_KEY / CUSTOM_AI_MODEL
  const handleModelsRoute = (req: Request, res: Response) => {
    const apiKey = authenticateGatewayRequest(req, res, 'universal_realtime', () => {
      broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    });
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const providers = gatewayStore.getState().providers;
    const models = [
      { id: 'gemini-4-hydrogen', object: 'model', owned_by: 'hismiler-ai-mesh' },
      { id: 'universal-realtime', object: 'model', owned_by: 'hismiler-ai-mesh' },
      { id: 'gemini-3.1-flash-lite', object: 'model', owned_by: 'hismiler-ai-mesh' },
      { id: 'gemini-3.8-flash-lite-tts', object: 'model', owned_by: 'hismiler-ai-mesh' },
      ...providers.map((p) => ({
        id: p.modelId,
        object: 'model',
        owned_by: p.providerFamily,
      })),
    ];

    const recorded = gatewayStore.recordConnectionActivity({
      apiKey,
      projectName: ctx.projectName,
      siteUrl: ctx.siteUrl,
      userId: ctx.userId,
      displayName: ctx.displayName,
      endpoint: req.path,
      capability: 'Descoberta de Modelos (CUSTOM_AI_API_URL)',
      providerUsed: 'Hismiler AI Mesh Models',
      failoverTriggered: false,
      cacheHit: true,
      latencyMs: 1,
      statusCode: 200,
      message: `Site "${ctx.siteUrl}" listou ${models.length} modelos disponíveis`,
      httpMethod: ctx.httpMethod,
      clientIp: ctx.clientIp,
      origin: ctx.origin,
      referer: ctx.referer,
      userAgent: ctx.userAgent,
      platformLabel: ctx.platformLabel,
      connectionChannel: 'custom_api',
      queryPreview: 'GET /models (reconhecimento de API)',
      responsePreview: `${models.length} modelos compilados`,
      requestBytes: ctx.requestBytes,
      responseBytes: Buffer.byteLength(JSON.stringify(models), 'utf-8'),
      estimatedTokens: 2,
    });
    broadcast({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
    });

    res.json({ object: 'list', data: models });
  };
  app.get('/api/v1/models', handleModelsRoute);
  app.get('/v1/models', handleModelsRoute);

  const handleChatCompletionsOrCustomRoot = async (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }

    const apiKey = authenticateGatewayRequest(req, res, 'universal_realtime', () => {
      broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    });
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedModel =
      (typeof body.model === 'string' && body.model.trim()) ||
      (typeof req.headers['x-ai-model'] === 'string' && req.headers['x-ai-model'].trim()) ||
      (typeof req.query.model === 'string' && req.query.model.trim()) ||
      'gemini-4-hydrogen';

    // Extract prompt from OpenAI messages[] OR prompt/query/input/text
    let extractedPrompt =
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof body.input === 'string' && body.input.trim()) ||
      (typeof body.text === 'string' && body.text.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
      (typeof req.query.q === 'string' && req.query.q.trim()) ||
      '';

    let systemInstruction =
      typeof body.systemInstruction === 'string' ? body.systemInstruction : undefined;

    if (!extractedPrompt && Array.isArray(body.messages)) {
      const msgs = body.messages as Array<{ role?: string; content?: unknown }>;
      const sysMsg = msgs.find((m) => m.role === 'system' && typeof m.content === 'string');
      if (sysMsg && typeof sysMsg.content === 'string') {
        systemInstruction = sysMsg.content;
      }
      const userMsgs = msgs.filter((m) => m.role === 'user');
      const lastUser = userMsgs[userMsgs.length - 1] || msgs[msgs.length - 1];
      if (lastUser) {
        if (typeof lastUser.content === 'string') {
          extractedPrompt = lastUser.content.trim();
        } else if (Array.isArray(lastUser.content)) {
          extractedPrompt = lastUser.content
            .map((part: { text?: string }) => (typeof part?.text === 'string' ? part.text : ''))
            .join(' ')
            .trim();
        }
      }
    }

    if (req.method === 'GET' && !extractedPrompt) {
      const baseUrl = resolveBaseUrl(req);
      const manifest = buildCompiledArchitectureManifest(baseUrl, {
        includeAllAudioStructures: req.query.full === '1',
      });
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: req.path,
        capability: `Conexão Direta CUSTOM_AI_API_URL (${requestedModel})`,
        providerUsed: 'Hismiler AI Mesh Gateway',
        failoverTriggered: false,
        cacheHit: false,
        latencyMs: 2,
        statusCode: 200,
        message: `Site "${ctx.siteUrl}" conectou na raiz CUSTOM_AI_API_URL`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'custom_api',
        queryPreview: `Reconhecimento de API (${requestedModel})`,
        responsePreview: `Conectado com ${manifest.totalCompiledProviders} IAs`,
        requestBytes: ctx.requestBytes,
        responseBytes: Buffer.byteLength(JSON.stringify(manifest), 'utf-8'),
        estimatedTokens: 5,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({
        ok: true,
        connected: true,
        gateway: 'Hismiler AI Mesh',
        model: requestedModel,
        keyName: apiKey.name,
        architecture: manifest,
      });
      return;
    }

    if (!extractedPrompt) {
      res.status(400).json({
        error: 'PROMPT_OR_MESSAGES_REQUIRED',
        message: 'Envie "messages", "prompt" ou "query".',
      });
      return;
    }

    try {
      const wantUniversal =
        requestedModel.includes('universal') ||
        requestedModel.includes('hydrogen') ||
        Boolean(body.universalSweep);

      const result = wantUniversal
        ? await executeUniversalRealtimeSearch({
            query: extractedPrompt,
            latitude: typeof body.latitude === 'number' ? body.latitude : undefined,
            longitude: typeof body.longitude === 'number' ? body.longitude : undefined,
            includeAudioResponse: Boolean(body.includeAudio),
            speakerBoost: Boolean(body.speakerBoost),
            structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
          })
        : await executeUnifiedChat({
            prompt: extractedPrompt,
            systemInstruction,
            structureId: typeof body.structureId === 'string' ? body.structureId : undefined,
            includeAudioResponse: Boolean(body.includeAudio),
            speakerBoost: Boolean(body.speakerBoost),
          });

      const tel = summarizeResultTelemetry(extractedPrompt, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: req.path,
        capability: `CUSTOM_AI (${requestedModel})`,
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `Chamada externa via modelo ${requestedModel} -> ${result.providerUsed}`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'custom_api',
        queryPreview: extractedPrompt,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });

      const completionId = `chatcmpl-${crypto.randomUUID().slice(0, 12)}`;
      if (body.stream === true) {
        await gatewayStore.flushSharedStore();
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        const chunkPayload = {
          id: completionId,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: requestedModel,
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: result.text },
              finish_reason: 'stop',
            },
          ],
        };
        res.write(`data: ${JSON.stringify(chunkPayload)}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      res.json({
        ok: true,
        id: completionId,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: requestedModel,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: result.text,
            },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: Math.max(1, Math.ceil(extractedPrompt.length / 4)),
          completion_tokens: Math.max(1, Math.ceil(result.text.length / 4)),
          total_tokens: tel.estimatedTokens,
        },
        ...result,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'CUSTOM_CHAT_ERROR',
        message: err instanceof Error ? err.message : 'Erro ao processar chamada compatível.',
      });
    }
  };

  app.all('/api/v1', handleChatCompletionsOrCustomRoot);
  app.all('/v1', handleChatCompletionsOrCustomRoot);
  app.all('/api/v1/chat/completions', handleChatCompletionsOrCustomRoot);
  app.all('/v1/chat/completions', handleChatCompletionsOrCustomRoot);
  app.all('/api/v1/responses', handleChatCompletionsOrCustomRoot);
  app.all('/v1/responses', handleChatCompletionsOrCustomRoot);
  app.all('/api/v1/completions', handleChatCompletionsOrCustomRoot);
  app.all('/v1/completions', handleChatCompletionsOrCustomRoot);
  app.all('/api/v1/universal/chat/completions', handleChatCompletionsOrCustomRoot);
  app.all('/api/v1/gateway/chat/completions', handleChatCompletionsOrCustomRoot);
  app.all('/api/v1/chat/completions/chat/completions', handleChatCompletionsOrCustomRoot);

  // OpenAI-compatible Audio TTS & Image aliases
  const handleAudioSpeechAlias = async (req: Request, res: Response) => {
    const apiKey = authenticateGatewayRequest(req, res, 'audio_speaker', () => {
      broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    });
    if (!apiKey) return;
    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const text =
      (typeof body.input === 'string' && body.input.trim()) ||
      (typeof body.text === 'string' && body.text.trim()) ||
      '';
    if (!text) {
      res.status(400).json({ error: 'INPUT_REQUIRED', message: 'Envie "input" ou "text".' });
      return;
    }
    try {
      const result = await executeAudioSynthesis({
        text,
        structureId: typeof body.structureId === 'string' ? body.structureId : 'AUD-0001',
        speakerBoost: true,
      });
      const tel = summarizeResultTelemetry(text, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: req.path,
        capability: 'Áudio Speech Compatível',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `Áudio gerado (${result.structure.voice})`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'custom_api',
        queryPreview: text,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'SPEECH_ERROR',
        message: err instanceof Error ? err.message : 'Erro na síntese de voz.',
      });
    }
  };
  app.all('/api/v1/audio/speech', handleAudioSpeechAlias);
  app.all('/v1/audio/speech', handleAudioSpeechAlias);

  const handleImageGenAlias = async (req: Request, res: Response) => {
    const apiKey = authenticateGatewayRequest(req, res, 'photo_vision', () => {
      broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    });
    if (!apiKey) return;
    const ctx = extractCallerContext(req, apiKey);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prompt =
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      '';
    if (!prompt) {
      res.status(400).json({ error: 'PROMPT_REQUIRED', message: 'O campo "prompt" é obrigatório.' });
      return;
    }
    try {
      const result = await executePhotoAi({ prompt, includeAudioResponse: false });
      const tel = summarizeResultTelemetry(prompt, result);
      const recorded = gatewayStore.recordConnectionActivity({
        apiKey,
        projectName: ctx.projectName,
        siteUrl: ctx.siteUrl,
        userId: ctx.userId,
        displayName: ctx.displayName,
        endpoint: req.path,
        capability: 'Imagem Compatível',
        providerUsed: result.providerUsed,
        failoverTriggered: result.failoverTriggered,
        cacheHit: result.cacheHit,
        latencyMs: result.latencyMs,
        statusCode: 200,
        message: `${result.photos?.length ?? 0} imagens geradas/encontradas`,
        httpMethod: ctx.httpMethod,
        clientIp: ctx.clientIp,
        origin: ctx.origin,
        referer: ctx.referer,
        userAgent: ctx.userAgent,
        platformLabel: ctx.platformLabel,
        connectionChannel: 'custom_api',
        queryPreview: prompt,
        requestBytes: ctx.requestBytes,
        ...tel,
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.json({
        ok: true,
        data: (result.photos || []).map((p) => ({ url: p.imageUrl, revised_prompt: p.title })),
        ...result,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: 'IMAGE_ERROR',
        message: err instanceof Error ? err.message : 'Erro ao gerar imagem.',
      });
    }
  };
  app.all('/api/v1/images/generations', handleImageGenAlias);
  app.all('/v1/images/generations', handleImageGenAlias);

  // Catch-all diagnostic tracker for any unmatched /api/v1/* or /v1/* path
  const handleUnmatchedGatewayRoute = (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
    const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].trim() : '';
    const clientIp = extractClientIp(req);
    const siteUrl =
      (typeof req.headers['x-site-url'] === 'string' && req.headers['x-site-url'].trim()) ||
      origin ||
      referer ||
      `IP ${clientIp}`;
    const rawKey = extractGatewayApiKeySecret(req);
    const keyPreview = rawKey ? `${rawKey.slice(0, 10)}...${rawKey.slice(-4)}` : undefined;

    gatewayStore.recordRejectedAttempt({
      endpoint: req.originalUrl.split('?')[0] || req.path,
      httpMethod: req.method,
      statusCode: 404,
      reason: `Site externo chamou rota inexistente (${req.method} ${req.originalUrl}). Use /api/v1, /api/v1/chat/completions, /api/v1/universal ou /api/v1/robot.`,
      siteUrl,
      clientIp,
      origin,
      referer,
      userAgent,
      platformLabel: detectPlatformLabel(userAgent, origin || referer),
      keyPreview,
    });
    broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    res.status(404).json({
      error: 'ENDPOINT_NOT_FOUND',
      calledPath: req.originalUrl,
      message: 'Rota não encontrada no gateway Hismiler AI Mesh.',
      supportedRoutes: [
        '/api/v1',
        '/api/v1/chat/completions',
        '/v1/chat/completions',
        '/api/v1/models',
        '/api/v1/universal',
        '/api/v1/robot',
        '/api/v1/sweep',
        '/api/v1/search',
        '/api/v1/gps',
        '/api/v1/photo',
        '/api/v1/video',
        '/api/v1/ping',
      ],
    });
  };
  app.use('/api/v1', handleUnmatchedGatewayRoute);
  app.use('/v1', handleUnmatchedGatewayRoute);

  return app;
}
