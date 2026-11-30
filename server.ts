import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { buildDashboardState, createGatewayApp } from './server/app.ts';
import { verifyAdminToken } from './server/auth.ts';
import { gatewayStore } from './server/store.ts';

const PORT = 3000;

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

const hooks = {
  broadcastToAdmins(event: { type: string; payload: unknown }) {
    const msg = JSON.stringify(event);
    for (const ws of adminSockets) {
      if (ws.readyState === 1) {
        ws.send(msg);
      }
    }
  },
  getWsCounts() {
    return {
      adminClients: adminSockets.size,
      externalClients: externalSockets.size,
    };
  },
};

const app = createGatewayApp(hooks);
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const urlObj = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  if (urlObj.pathname !== '/ws') {
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request, urlObj);
  });
});

wss.on('connection', (ws: WebSocket, request: http.IncomingMessage, urlObj: URL) => {
  const role = urlObj.searchParams.get('role') || 'client';

  if (role === 'admin') {
    const token = urlObj.searchParams.get('token');
    if (!verifyAdminToken(token)) {
      ws.close(4001, 'Unauthorized admin token');
      return;
    }
    adminSockets.add(ws);
    ws.send(JSON.stringify({ type: 'dashboard:sync', payload: buildDashboardState(undefined, hooks) }));

    ws.on('close', () => {
      adminSockets.delete(ws);
    });
    return;
  }

  const apiKeySecret = urlObj.searchParams.get('apiKey') || '';
  const apiKey = gatewayStore.findKeyBySecret(apiKeySecret);
  if (!apiKey || apiKey.status !== 'active' || !gatewayStore.getState().optimizer.globalApiGateOpen) {
    ws.close(4003, 'Invalid or locked API key');
    return;
  }

  const projectName = urlObj.searchParams.get('project') || apiKey.targetProject || 'App Externo WS';
  const siteUrl = urlObj.searchParams.get('site') || apiKey.targetSiteUrl || 'https://app-ws.externo';
  const userId = urlObj.searchParams.get('user') || `ws-${crypto.randomBytes(3).toString('hex')}`;
  const xff = request.headers['x-forwarded-for'];
  const rawIp =
    (Array.isArray(xff) ? xff[0] : typeof xff === 'string' ? xff.split(',')[0] : '') ||
    request.socket.remoteAddress ||
    '';
  const clientIp = rawIp.trim().replace(/^::ffff:/i, '') || 'desconhecido';
  const userAgent = typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
  const origin = typeof request.headers.origin === 'string' ? request.headers.origin : '';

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
    httpMethod: 'WS',
    clientIp,
    origin,
    userAgent,
    platformLabel: origin ? 'WebSocket Navegador' : 'WebSocket Cliente',
    connectionChannel: 'websocket',
    queryPreview: `Sessão WebSocket iniciada (${siteUrl})`,
    responsePreview: 'Canal WebSocket aberto em tempo real',
    requestBytes: 120,
    responseBytes: 180,
    estimatedTokens: 1,
  });

  hooks.broadcastToAdmins({
    type: 'telemetry:event',
    payload: { ...recorded, dashboard: buildDashboardState(undefined, hooks) },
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
          httpMethod: 'WS',
          clientIp,
          origin,
          userAgent,
          platformLabel: origin ? 'WebSocket Navegador' : 'WebSocket Cliente',
          connectionChannel: 'websocket',
          queryPreview: msg.action || 'Heartbeat ao vivo',
          requestBytes: 64,
          responseBytes: 64,
          estimatedTokens: 1,
        });
        hooks.broadcastToAdmins({
          type: 'dashboard:sync',
          payload: buildDashboardState(undefined, hooks),
        });
      }
    } catch {
      // Ignore malformed client WS messages
    }
  });

  ws.on('close', () => {
    externalSockets.delete(ws);
    hooks.broadcastToAdmins({
      type: 'dashboard:sync',
      payload: buildDashboardState(undefined, hooks),
    });
  });
});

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
