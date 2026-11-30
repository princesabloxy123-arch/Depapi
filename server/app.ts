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
import { ALL_KEY_FUNCTIONS, gatewayStore } from './store.ts';
import type {
  AdminDashboardState,
  ApiKeyFunction,
  ApiKeyRecord,
  ApiKeyStatus,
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

export function buildDashboardState(req?: Request, hooks?: GatewayAppHooks): AdminDashboardState {
  const state = gatewayStore.getState();
  const baseUrl = resolveBaseUrl(req);
  const wsProto = baseUrl.startsWith('https://') ? 'wss://' : 'ws://';
  const hostPart = baseUrl.replace(/^https?:\/\//, '');

  return {
    apiKeys: state.apiKeys,
    providers: state.providers,
    optimizer: state.optimizer,
    connectedSites: state.connectedSites,
    activeUsers: state.activeUsers,
    telemetryLogs: state.telemetryLogs,
    diagnostics: buildDiagnosticSnapshot(hooks),
    encryptedVault: encryptKeysVault(state.apiKeys),
    fixedEndpoints: {
      baseUrl,
      robotUniversalLink: `${baseUrl}/api/v1/robot`,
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

function extractCallerContext(req: Request, apiKey: ApiKeyRecord) {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const headerOrigin =
    (typeof req.headers['x-site-url'] === 'string' && req.headers['x-site-url'].trim()) ||
    (typeof req.headers.origin === 'string' && req.headers.origin.trim()) ||
    (typeof req.headers.referer === 'string' && req.headers.referer.trim()) ||
    '';

  const siteUrl =
    (typeof body.siteUrl === 'string' && body.siteUrl.trim()) ||
    headerOrigin ||
    apiKey.targetSiteUrl ||
    'Origem Externa';

  const projectName =
    (typeof req.headers['x-project-name'] === 'string' && req.headers['x-project-name'].trim()) ||
    (typeof body.projectName === 'string' && body.projectName.trim()) ||
    apiKey.targetProject ||
    'Projeto Conectado';

  const userId =
    (typeof req.headers['x-user-id'] === 'string' && req.headers['x-user-id'].trim()) ||
    (typeof body.userId === 'string' && body.userId.trim()) ||
    `usr-${crypto.createHash('sha256').update(req.ip || 'client').digest('hex').slice(0, 6)}`;

  const displayName =
    (typeof req.headers['x-user-name'] === 'string' && req.headers['x-user-name'].trim()) ||
    (typeof body.userName === 'string' && body.userName.trim()) ||
    userId;

  return { siteUrl, projectName, userId, displayName };
}

function authenticateGatewayRequest(
  req: Request,
  res: Response,
  requiredFunction: ApiKeyFunction
): ApiKeyRecord | null {
  const state = gatewayStore.getState();
  if (!state.optimizer.globalApiGateOpen) {
    res.status(503).json({
      error: 'GATEWAY_LOCKED',
      message: 'O portão global de APIs foi bloqueado temporariamente pelo administrador.',
    });
    return null;
  }

  const headerKey =
    (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '') ||
    (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '') ||
    (typeof req.query.apiKey === 'string' ? req.query.apiKey.trim() : '');

  if (!headerKey) {
    res.status(401).json({
      error: 'API_KEY_REQUIRED',
      message: 'Envie a chave no header x-api-key ou Authorization: Bearer <sua_chave>.',
    });
    return null;
  }

  const apiKey = gatewayStore.findKeyBySecret(headerKey);
  if (!apiKey) {
    res.status(401).json({
      error: 'INVALID_API_KEY',
      message: 'Chave de API não reconhecida na plataforma.',
    });
    return null;
  }

  if (apiKey.status !== 'active') {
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
    res.status(403).json({
      error: 'FUNCTION_NOT_ALLOWED',
      message: `Esta chave não possui permissão para a função "${requiredFunction}".`,
    });
    return null;
  }

  if (!checkRateLimit(apiKey)) {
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

  app.post('/api/admin/claim', (req, res) => {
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
  app.get('/api/admin/dashboard', requireAdminAuth, (req, res) => {
    res.json(buildDashboardState(req, hooks));
  });

  app.post('/api/admin/keys/restore-vault', requireAdminAuth, (req, res) => {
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
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ restoredCount, dashboard });
  });

  app.post('/api/admin/keys/restore-keys', requireAdminAuth, (req, res) => {
    const rawKeys = req.body?.keys;
    if (!Array.isArray(rawKeys)) {
      res.status(400).json({ error: 'KEYS_ARRAY_REQUIRED', message: 'Lista de chaves inválida.' });
      return;
    }
    const bounded = rawKeys.slice(0, 100) as ApiKeyRecord[];
    const restoredCount = gatewayStore.restoreVaultKeys(bounded);
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ restoredCount, dashboard });
  });

  app.post('/api/admin/keys', requireAdminAuth, (req, res) => {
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

    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.status(201).json({ key: created, encryptedVault: dashboard.encryptedVault });
  });

  app.patch('/api/admin/keys/:id', requireAdminAuth, (req, res) => {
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
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ key, encryptedVault: dashboard.encryptedVault });
  });

  app.delete('/api/admin/keys/:id', requireAdminAuth, (req, res) => {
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
    const dashboard = buildDashboardState(req, hooks);
    broadcast({ type: 'dashboard:sync', payload: dashboard });
    res.json({ deleted: true, encryptedVault: dashboard.encryptedVault });
  });

  app.patch('/api/admin/optimizer', requireAdminAuth, (req, res) => {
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
    broadcast({ type: 'dashboard:sync', payload: buildDashboardState(req, hooks) });
    res.json({ optimizer: state.optimizer });
  });

  app.post('/api/admin/diagnostics/probe', requireAdminAuth, async (req, res) => {
    try {
      const probe = await runLiveDiagnosticProbes();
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

  app.post('/api/admin/diagnostics/reset-circuit', requireAdminAuth, (req, res) => {
    const state = gatewayStore.getState();
    state.optimizer.simulateGeminiQuotaBlock = false;
    for (const p of state.providers) {
      p.status = p.priority === 1 || p.tier === 'open_zero_quota' ? 'online' : 'standby';
    }
    gatewayStore.save();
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

  // PUBLIC FIXED PLATFORM GATEWAY ROUTES (/api/v1/*)
  app.use('/api/v1', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, x-api-key, x-project-name, x-site-url, x-user-id, x-user-name'
    );
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.all('/api/v1/ping', (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
      return;
    }
    const start = Date.now();
    const state = gatewayStore.getState();
    if (!state.optimizer.globalApiGateOpen) {
      res.status(503).json({ connected: false, error: 'GATEWAY_LOCKED' });
      return;
    }
    const headerKey =
      (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '') ||
      (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : '') ||
      (typeof req.query.apiKey === 'string' ? req.query.apiKey.trim() : '');
    const apiKey = headerKey ? gatewayStore.findKeyBySecret(headerKey) : undefined;
    if (!apiKey || apiKey.status !== 'active') {
      res.status(apiKey ? 403 : 401).json({
        connected: false,
        error: apiKey ? 'API_KEY_LOCKED' : 'INVALID_API_KEY',
        message: 'Chave ausente, inválida ou bloqueada no painel.',
      });
      return;
    }

    const ctx = extractCallerContext(req, apiKey);
    const latencyMs = Math.max(1, Date.now() - start);
    const recorded = gatewayStore.recordConnectionActivity({
      apiKey,
      projectName: ctx.projectName,
      siteUrl: ctx.siteUrl,
      userId: ctx.userId,
      displayName: ctx.displayName,
      endpoint: '/api/v1/ping',
      capability: 'Teste de Conexão Externa',
      providerUsed: 'Hismiler Gateway Mesh',
      failoverTriggered: false,
      cacheHit: false,
      latencyMs,
      statusCode: 200,
      message: `Conexão validada de ${ctx.siteUrl}`,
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
      latencyMs,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/structures/audio', (req, res) => {
    const apiKey = authenticateGatewayRequest(req, res, 'audio_tts_1000');
    if (!apiKey) return;

    const result = queryAudioStructures({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      voice: typeof req.query.voice === 'string' ? req.query.voice : undefined,
      lang: typeof req.query.lang === 'string' ? req.query.lang : undefined,
      persona: typeof req.query.persona === 'string' ? req.query.persona : undefined,
      page: Number(req.query.page) || 1,
      limit: Number(req.query.limit) || 24,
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

    const apiKey = authenticateGatewayRequest(req, res, requiredFn);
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
      });
      broadcast({
        type: 'telemetry:event',
        payload: { ...recorded, dashboard: buildDashboardState(req, hooks) },
      });
      res.status(502).json({ ok: false, error: 'AI_UPSTREAM_ERROR', message: msg });
    }
  });

  app.post('/api/v1/universal', async (req, res) => {
    const apiKey = authenticateGatewayRequest(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const query =
      (typeof req.body?.query === 'string' && req.body.query.trim()) ||
      (typeof req.body?.prompt === 'string' && req.body.prompt.trim()) ||
      '';
    if (!query) {
      res.status(400).json({ error: 'QUERY_REQUIRED', message: 'Envie "query" ou "prompt".' });
      return;
    }

    try {
      const result = await executeUniversalRealtimeSearch({
        query,
        latitude: typeof req.body?.latitude === 'number' ? req.body.latitude : undefined,
        longitude: typeof req.body?.longitude === 'number' ? req.body.longitude : undefined,
        imageBase64: typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : undefined,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        includeAudioResponse: req.body?.includeAudio !== false,
        speakerBoost: Boolean(req.body?.speakerBoost),
        structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
      });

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

  app.post('/api/v1/photo', async (req, res) => {
    const apiKey = authenticateGatewayRequest(req, res, 'photo_vision');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'PROMPT_REQUIRED', message: 'O campo "prompt" é obrigatório.' });
      return;
    }

    try {
      const result = await executePhotoAi({
        prompt,
        imageBase64: typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : undefined,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        includeAudioResponse: Boolean(req.body?.includeAudio),
        structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
      });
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

  app.post('/api/v1/video', async (req, res) => {
    const apiKey = authenticateGatewayRequest(req, res, 'video_ai');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'PROMPT_REQUIRED', message: 'O campo "prompt" é obrigatório.' });
      return;
    }

    try {
      const result = await executeVideoAi({
        prompt,
        includeAudioResponse: Boolean(req.body?.includeAudio),
        structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
      });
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
    const apiKey = authenticateGatewayRequest(req, res, 'audio_tts_1000');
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
    const apiKey = authenticateGatewayRequest(req, res, 'audio_chat');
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

  app.post('/api/v1/search', async (req, res) => {
    const apiKey = authenticateGatewayRequest(req, res, 'real_search');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'QUERY_REQUIRED', message: 'O campo "query" é obrigatório.' });
      return;
    }

    try {
      const result = await executeRealSearch({
        query,
        includeAudioResponse: Boolean(req.body?.includeAudio),
        structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
      });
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

  app.post('/api/v1/gps', async (req, res) => {
    const apiKey = authenticateGatewayRequest(req, res, 'google_gps');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'QUERY_REQUIRED', message: 'O campo "query" é obrigatório.' });
      return;
    }

    try {
      const result = await executeGoogleGps({
        query,
        latitude: typeof req.body?.latitude === 'number' ? req.body.latitude : undefined,
        longitude: typeof req.body?.longitude === 'number' ? req.body.longitude : undefined,
        includeAudioResponse: Boolean(req.body?.includeAudio),
        structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
      });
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
    const apiKey = authenticateGatewayRequest(req, res, 'universal_realtime');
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

    const apiKey = authenticateGatewayRequest(req, res, 'universal_realtime');
    if (!apiKey) return;

    const ctx = extractCallerContext(req, apiKey);
    const baseUrl = resolveBaseUrl(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const queryText =
      (typeof body.prompt === 'string' && body.prompt.trim()) ||
      (typeof body.query === 'string' && body.query.trim()) ||
      (typeof req.query.prompt === 'string' && req.query.prompt.trim()) ||
      (typeof req.query.query === 'string' && req.query.query.trim()) ||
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
        usage: 'Envie POST (ou GET com ?prompt=sua+pergunta) neste mesmo link para executar busca universal, foto, vídeo, GPS, áudio e texto.',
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

  return app;
}
