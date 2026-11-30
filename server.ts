import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  clearResponseCache,
  executeAudioSynthesis,
  executeAudioTranscription,
  executeGoogleGps,
  executeRealSearch,
  executeUnifiedChat,
  getCacheSize,
  runLiveDiagnosticProbes,
} from './server/ai-router.ts';
import { queryAudioStructures } from './server/audio-structures.ts';
import {
  hashPasscode,
  isAdminConfigured,
  requireAdminAuth,
  signAdminToken,
  verifyAdminToken,
  verifyEnvPasscode,
  verifyPasscodeConstantTime,
} from './server/auth.ts';
import { gatewayStore } from './server/store.ts';
import type {
  AdminDashboardState,
  ApiKeyFunction,
  ApiKeyRecord,
  ApiKeyStatus,
  DiagnosticSnapshot,
} from './src/types.ts';

const PORT = 3000;
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

app.set('trust proxy', true);
app.use(express.json({ limit: '15mb' }));

// Track live WebSocket clients
const adminSockets = new Set<WebSocket>();
const externalSockets = new Map<
  WebSocket,
  {
    apiKeyId: string;
    projectName: string;
    siteUrl: string;
    userId: string;
  }
>();

// Sliding-window per-key rate limiter
const keyRateTracker = new Map<string, { windowStart: number; count: number }>();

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

function resolveBaseUrl(req?: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && envUrl.startsWith('http')) {
    return envUrl.replace(/\/$/, '');
  }
  if (req) {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
    return `${proto}://${host}`;
  }
  return `http://localhost:${PORT}`;
}

function buildDiagnosticSnapshot(): DiagnosticSnapshot {
  const state = gatewayStore.getState();
  const memMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
  const totalReq = state.metrics.totalRequests;
  const avgLat = totalReq > 0 ? Math.round(state.metrics.totalLatencyMs / totalReq) : 0;

  const hPrimary = state.providers.find((p) => p.id === 'gemini-hydrogen-primary')?.status || 'online';
  const aPrimary = state.providers.find((p) => p.id === 'gemini-audio-lite-tts')?.status || 'online';
  const openMesh = state.providers.find((p) => p.id === 'pollinations-open-llm')?.status || 'online';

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
    wsAdminClients: adminSockets.size,
    wsExternalClients: externalSockets.size,
  };
}

function buildDashboardState(req?: Request): AdminDashboardState {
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
    diagnostics: buildDiagnosticSnapshot(),
    fixedEndpoints: {
      baseUrl,
      unifiedGateway: `${baseUrl}/api/v1/gateway`,
      audioSynthesize: `${baseUrl}/api/v1/audio/synthesize`,
      audioTranscribe: `${baseUrl}/api/v1/audio/transcribe`,
      realSearch: `${baseUrl}/api/v1/search`,
      googleGps: `${baseUrl}/api/v1/gps`,
      audioStructuresCatalog: `${baseUrl}/api/v1/structures/audio`,
      ping: `${baseUrl}/api/v1/ping`,
      wsEndpoint: `${wsProto}${hostPart}/ws`,
    },
  };
}

function broadcastToAdmins(event: { type: string; payload: unknown }): void {
  const msg = JSON.stringify(event);
  for (const ws of adminSockets) {
    if (ws.readyState === 1) {
      ws.send(msg);
    }
  }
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
    apiKey.functions.includes('omni_all') || apiKey.functions.includes(requiredFunction);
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

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()) });
});

// =========================================================================
// ADMIN AUTHENTICATION ROUTES (No wildcard CORS)
// =========================================================================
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
  gatewayStore.ensureStandardFixedApiKey();
  gatewayStore.save();

  const token = signAdminToken('admin');
  res.json({
    token,
    configured: true,
    message: 'Senha mestre definida e API Padrão Fixa liberada.',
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

  gatewayStore.ensureStandardFixedApiKey();
  const token = signAdminToken('admin');
  res.json({ token, message: 'Acesso administrativo liberado.' });
});

// =========================================================================
// PROTECTED ADMIN CONTROL ROUTES
// =========================================================================
app.get('/api/admin/dashboard', requireAdminAuth, (req, res) => {
  res.json(buildDashboardState(req));
});

app.post('/api/admin/keys', requireAdminAuth, (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const targetProject = typeof req.body?.targetProject === 'string' ? req.body.targetProject.trim() : '';
  const targetSiteUrl = typeof req.body?.targetSiteUrl === 'string' ? req.body.targetSiteUrl.trim() : '';
  const rateLimitPerMin = Number(req.body?.rateLimitPerMin) || 120;
  const rawFns: unknown[] = Array.isArray(req.body?.functions) ? req.body.functions : ['omni_all'];
  const allowedSet = new Set<ApiKeyFunction>([
    'omni_all',
    'audio_chat',
    'real_search',
    'google_gps',
    'audio_tts_1000',
  ]);
  const functions = rawFns.filter(
    (f): f is ApiKeyFunction => typeof f === 'string' && allowedSet.has(f as ApiKeyFunction)
  );

  if (!name) {
    res.status(400).json({ error: 'NAME_REQUIRED', message: 'Informe um nome identificador para a API.' });
    return;
  }

  const created = gatewayStore.createApiKey({
    name,
    functions: functions.length > 0 ? functions : ['omni_all'],
    targetProject,
    targetSiteUrl,
    rateLimitPerMin,
  });

  broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState(req) });
  res.status(201).json({ key: created });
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
  broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState(req) });
  res.json({ key });
});

app.delete('/api/admin/keys/:id', requireAdminAuth, (req, res) => {
  const state = gatewayStore.getState();
  const idx = state.apiKeys.findIndex((k) => k.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Chave não encontrada.' });
    return;
  }
  if (state.apiKeys[idx].isFixedStandard) {
    res.status(400).json({
      error: 'CANNOT_DELETE_FIXED',
      message: 'A API Padrão Fixa da Plataforma pode ser pausada/liberada, mas não excluída.',
    });
    return;
  }
  state.apiKeys.splice(idx, 1);
  gatewayStore.save();
  broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState(req) });
  res.json({ deleted: true });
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
  broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState(req) });
  res.json({ optimizer: state.optimizer });
});

app.post('/api/admin/diagnostics/probe', requireAdminAuth, async (req, res) => {
  try {
    const probe = await runLiveDiagnosticProbes();
    broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState(req) });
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
  broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState(req) });
  res.json({ cleared });
});

app.post('/api/admin/diagnostics/reset-circuit', requireAdminAuth, (req, res) => {
  const state = gatewayStore.getState();
  state.optimizer.simulateGeminiQuotaBlock = false;
  for (const p of state.providers) {
    p.status = p.priority === 1 || p.tier === 'open_zero_quota' ? 'online' : 'standby';
  }
  gatewayStore.save();
  broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState(req) });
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

// =========================================================================
// PUBLIC FIXED PLATFORM GATEWAY ROUTES (/api/v1/*) — External Platforms
// Authenticated via Issued API Keys (hmk_...)
// =========================================================================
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

app.get('/api/v1/ping', (req, res) => {
  const start = Date.now();
  const apiKey = authenticateGatewayRequest(req, res, 'omni_all');
  // Allow any valid key regardless of specific function on ping
  const fallbackKey =
    apiKey ||
    (() => {
      // Wait: if authenticateGatewayRequest already wrote 401/403/429 for missing/locked key, return null
      return null;
    })();
  if (!fallbackKey) return;

  const ctx = extractCallerContext(req, fallbackKey);
  const latencyMs = Date.now() - start;
  const recorded = gatewayStore.recordConnectionActivity({
    apiKey: fallbackKey,
    projectName: ctx.projectName,
    siteUrl: ctx.siteUrl,
    userId: ctx.userId,
    displayName: ctx.displayName,
    endpoint: '/api/v1/ping',
    capability: 'Verificação de Conexão',
    providerUsed: 'Hismiler Gateway Mesh',
    failoverTriggered: false,
    cacheHit: false,
    latencyMs,
    statusCode: 200,
    message: 'Handshake externo verificado com sucesso',
  });

  broadcastToAdmins({
    type: 'telemetry:event',
    payload: { ...recorded, dashboard: buildDashboardState(req) },
  });

  res.json({
    connected: true,
    gateway: 'Hismiler AI Mesh',
    keyName: fallbackKey.name,
    functions: fallbackKey.functions,
    projectRegistered: recorded.site.projectName,
    siteRegistered: recorded.site.siteUrl,
    userRegistered: recorded.user.userId,
    latencyMs,
    timestamp: new Date().toISOString(),
  });
});

// Allow ping with any valid active key (even single-function keys)
app.post('/api/v1/ping', (req, res) => {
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
      : '');
  const apiKey = headerKey ? gatewayStore.findKeyBySecret(headerKey) : undefined;
  if (!apiKey || apiKey.status !== 'active') {
    res.status(401).json({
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

  broadcastToAdmins({
    type: 'telemetry:event',
    payload: { ...recorded, dashboard: buildDashboardState(req) },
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
  const mode = typeof req.body?.mode === 'string' ? req.body.mode : 'chat';
  const requiredFn: ApiKeyFunction =
    mode === 'search'
      ? 'real_search'
      : mode === 'gps'
        ? 'google_gps'
        : mode === 'audio_chat'
          ? 'audio_chat'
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
    if (mode === 'search') {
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
    } else {
      result = await executeUnifiedChat({
        prompt,
        systemInstruction:
          typeof req.body?.systemInstruction === 'string' ? req.body.systemInstruction : undefined,
        structureId: typeof req.body?.structureId === 'string' ? req.body.structureId : undefined,
        includeAudioResponse: mode === 'audio_chat' || Boolean(req.body?.includeAudio),
      });
    }

    const recorded = gatewayStore.recordConnectionActivity({
      apiKey,
      projectName: ctx.projectName,
      siteUrl: ctx.siteUrl,
      userId: ctx.userId,
      displayName: ctx.displayName,
      endpoint: '/api/v1/gateway',
      capability:
        mode === 'search'
          ? 'Pesquisa Real'
          : mode === 'gps'
            ? 'GPS Padrão Google'
            : mode === 'audio_chat'
              ? 'Conversa em Áudio'
              : 'Chat Unificado IA',
      providerUsed: result.providerUsed,
      failoverTriggered: result.failoverTriggered,
      cacheHit: result.cacheHit,
      latencyMs: result.latencyMs,
      statusCode: 200,
      message: result.failoverTriggered
        ? `Failover anti-cota ativado -> ${result.providerUsed}`
        : `Processado via ${result.providerUsed}`,
    });

    broadcastToAdmins({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req) },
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
    broadcastToAdmins({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req) },
    });
    res.status(502).json({ ok: false, error: 'AI_UPSTREAM_ERROR', message: msg });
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
    const result = await executeAudioSynthesis({ text, structureId });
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

    broadcastToAdmins({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req) },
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
    broadcastToAdmins({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req) },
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
    broadcastToAdmins({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req) },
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
    broadcastToAdmins({
      type: 'telemetry:event',
      payload: { ...recorded, dashboard: buildDashboardState(req) },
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

// =========================================================================
// WEBSOCKET UPGRADE HANDLER (/ws)
// =========================================================================
server.on('upgrade', (request, socket, head) => {
  const urlObj = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  if (urlObj.pathname !== '/ws') {
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request, urlObj);
  });
});

wss.on('connection', (ws: WebSocket, _request: http.IncomingMessage, urlObj: URL) => {
  const role = urlObj.searchParams.get('role') || 'client';

  if (role === 'admin') {
    const token = urlObj.searchParams.get('token');
    if (!verifyAdminToken(token)) {
      ws.close(4001, 'Unauthorized admin token');
      return;
    }
    adminSockets.add(ws);
    ws.send(JSON.stringify({ type: 'dashboard:sync', payload: buildDashboardState() }));

    ws.on('close', () => {
      adminSockets.delete(ws);
    });
    return;
  }

  // External client real-time presence socket
  const apiKeySecret = urlObj.searchParams.get('apiKey') || '';
  const apiKey = gatewayStore.findKeyBySecret(apiKeySecret);
  if (!apiKey || apiKey.status !== 'active' || !gatewayStore.getState().optimizer.globalApiGateOpen) {
    ws.close(4003, 'Invalid or locked API key');
    return;
  }

  const projectName = urlObj.searchParams.get('project') || apiKey.targetProject || 'App Externo WS';
  const siteUrl = urlObj.searchParams.get('site') || apiKey.targetSiteUrl || 'https://app-ws.externo';
  const userId = urlObj.searchParams.get('user') || `ws-${crypto.randomBytes(3).toString('hex')}`;

  externalSockets.set(ws, { apiKeyId: apiKey.id, projectName, siteUrl, userId });

  const recorded = gatewayStore.recordConnectionActivity({
    apiKey,
    projectName,
    siteUrl,
    userId,
    displayName: userId,
    endpoint: '/ws',
    capability: 'Conexão Tempo Real (WebSocket)',
    providerUsed: 'Hismiler Realtime WS',
    failoverTriggered: false,
    cacheHit: false,
    latencyMs: 2,
    statusCode: 101,
    message: `Projeto "${projectName}" conectado ao vivo via WebSocket`,
    connectionType: 'websocket',
  });

  broadcastToAdmins({
    type: 'telemetry:event',
    payload: { ...recorded, dashboard: buildDashboardState() },
  });

  ws.send(
    JSON.stringify({
      type: 'connected',
      gateway: 'Hismiler AI Mesh',
      projectName,
      siteUrl,
      userId,
    })
  );

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as { type?: string; action?: string };
      if (msg.type === 'heartbeat') {
        gatewayStore.recordConnectionActivity({
          apiKey,
          projectName,
          siteUrl,
          userId,
          displayName: userId,
          endpoint: '/ws',
          capability: msg.action || 'Sessão Ativa em Tempo Real',
          providerUsed: 'Hismiler Realtime WS',
          failoverTriggered: false,
          cacheHit: false,
          latencyMs: 1,
          statusCode: 200,
          message: `Heartbeat ao vivo de ${userId}`,
          connectionType: 'websocket',
        });
        broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState() });
      }
    } catch {
      // Ignore malformed client WS messages
    }
  });

  ws.on('close', () => {
    externalSockets.delete(ws);
    broadcastToAdmins({ type: 'dashboard:sync', payload: buildDashboardState() });
  });
});

// =========================================================================
// VITE DEV MIDDLEWARE / PRODUCTION STATIC SERVING
// =========================================================================
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Hismiler AI Mesh Gateway running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Hismiler AI Mesh server:', err);
  process.exit(1);
});
