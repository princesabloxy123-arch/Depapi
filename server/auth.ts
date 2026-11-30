import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { gatewayStore } from './store.ts';
import type { ApiKeyFunction, ApiKeyRecord } from '../src/types.ts';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;
  const adminPass = process.env.ADMIN_ACCESS_PASSCODE?.trim();
  if (adminPass && adminPass.length >= 4) {
    return crypto.createHash('sha256').update(`hismiler-session:${adminPass}`).digest('hex');
  }
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey && geminiKey.length >= 12) {
    return crypto.createHash('sha256').update(`hismiler-session-gemini:${geminiKey}`).digest('hex');
  }
  return EPHEMERAL_SESSION_SECRET;
}

function getVaultEncryptionKey(): Buffer {
  return crypto.createHash('sha256').update(`vault:${getSessionSecret()}`).digest();
}

export function encryptKeysVault(keys: ApiKeyRecord[]): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultEncryptionKey(), iv);
  const json = JSON.stringify(keys);
  const encrypted = Buffer.concat([cipher.update(json, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptKeysVault(vaultToken: string): ApiKeyRecord[] | null {
  try {
    const parts = vaultToken.split('.');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const data = Buffer.from(dataB64, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getVaultEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf-8');
    const parsed = JSON.parse(decrypted);
    return Array.isArray(parsed) ? (parsed as ApiKeyRecord[]) : null;
  } catch {
    return null;
  }
}

export function createSignedApiKey(meta: {
  id: string;
  name: string;
  functions: ApiKeyFunction[];
  targetProject: string;
  targetSiteUrl: string;
  rateLimitPerMin: number;
}): string {
  const compact = {
    i: meta.id,
    n: meta.name.slice(0, 48),
    f: meta.functions,
    p: meta.targetProject.slice(0, 48),
    s: meta.targetSiteUrl.slice(0, 80),
    r: meta.rateLimitPerMin,
  };
  const payloadB64 = Buffer.from(JSON.stringify(compact), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`apikey:${payloadB64}`)
    .digest('base64url')
    .slice(0, 22);
  return `hmk_live_${payloadB64}.${sig}`;
}

export function verifySignedApiKey(secret: string): ApiKeyRecord | null {
  if (!secret.startsWith('hmk_live_')) return null;
  const body = secret.slice('hmk_live_'.length);
  const parts = body.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`apikey:${payloadB64}`)
    .digest('base64url')
    .slice(0, 22);

  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const compact = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      i?: string;
      n?: string;
      f?: ApiKeyFunction[];
      p?: string;
      s?: string;
      r?: number;
    };
    if (!compact.i || !compact.n) return null;
    return {
      id: compact.i,
      name: compact.n,
      key: secret,
      keyPreview: `${secret.slice(0, 14)}...${secret.slice(-4)}`,
      functions: Array.isArray(compact.f) ? compact.f : ['universal_realtime', 'omni_all'],
      targetProject: compact.p || 'Projeto Conectado',
      targetSiteUrl: compact.s || 'https://app-externo.local',
      status: 'active',
      isFixedStandard: false,
      rateLimitPerMin: Number(compact.r) || 120,
      requestCount: 0,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
  } catch {
    return null;
  }
}

export function hashPasscode(passcode: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPasscodeConstantTime(passcode: string, expectedHashHex: string, saltHex: string): boolean {
  try {
    const derived = crypto.scryptSync(passcode, saltHex, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyEnvPasscode(candidate: string, envPasscode: string): boolean {
  const a = Buffer.from(crypto.createHash('sha256').update(candidate).digest());
  const b = Buffer.from(crypto.createHash('sha256').update(envPasscode).digest());
  return crypto.timingSafeEqual(a, b);
}

export function isAdminConfigured(): { configured: boolean; source: 'env' | 'claimed' | 'unclaimed' } {
  const envPass = process.env.ADMIN_ACCESS_PASSCODE?.trim();
  if (envPass && envPass.length > 0) {
    return { configured: true, source: 'env' };
  }
  const store = gatewayStore.getState();
  if (store.adminPasscodeHash && store.adminPasscodeSalt) {
    return { configured: true, source: 'claimed' };
  }
  return { configured: false, source: 'unclaimed' };
}

export function verifyAdminPasscode(passcode: string): boolean {
  const clean = passcode.trim();
  if (!clean) return false;
  const envPass = process.env.ADMIN_ACCESS_PASSCODE?.trim();
  if (envPass && envPass.length > 0) {
    return verifyEnvPasscode(clean, envPass);
  }
  const store = gatewayStore.getState();
  if (store.adminPasscodeHash && store.adminPasscodeSalt) {
    return verifyPasscodeConstantTime(clean, store.adminPasscodeHash, store.adminPasscodeSalt);
  }
  return false;
}

export function signAdminToken(role = 'admin'): string {
  const payload = {
    role,
    iat: Date.now(),
    exp: Date.now() + 12 * 60 * 60 * 1000, // 12h
    nonce: crypto.randomBytes(8).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyAdminToken(token: string | undefined | null): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      role?: string;
      exp?: number;
    };
    if (payload.role !== 'admin') return false;
    if (!payload.exp || Date.now() > payload.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!verifyAdminToken(token)) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Acesso administrativo bloqueado. Informe a senha mestre para liberar o painel.',
    });
    return;
  }
  next();
}
