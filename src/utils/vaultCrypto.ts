import type { ApiKeyRecord } from '../types.ts';

export interface LocalVaultPayload {
  keys: ApiKeyRecord[];
  deletedIds: string[];
}

interface EncryptedVaultEnvelope {
  v: 2;
  salt: string;
  iv: string;
  data: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

async function deriveVaultKey(passcode: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(`hismiler-vault-v2:${passcode}`),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 120000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptLocalKeysVault(
  passcode: string,
  payload: LocalVaultPayload
): Promise<string | null> {
  if (!passcode || typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }
  try {
    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const cryptoKey = await deriveVaultKey(passcode, salt);
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      cryptoKey,
      encoded
    );
    const envelope: EncryptedVaultEnvelope = {
      v: 2,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(cipherBuf)),
    };
    return JSON.stringify(envelope);
  } catch {
    return null;
  }
}

export async function decryptLocalKeysVault(
  passcode: string,
  raw: string
): Promise<LocalVaultPayload | null> {
  if (!passcode || !raw || typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<EncryptedVaultEnvelope>;
    if (parsed.v !== 2 || !parsed.salt || !parsed.iv || !parsed.data) {
      return null;
    }
    const salt = base64ToBytes(parsed.salt);
    const iv = base64ToBytes(parsed.iv);
    const cipherBytes = base64ToBytes(parsed.data);
    const cryptoKey = await deriveVaultKey(passcode, salt);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      cryptoKey,
      toArrayBuffer(cipherBytes)
    );
    const decoded = JSON.parse(new TextDecoder().decode(plainBuf)) as Partial<LocalVaultPayload>;
    return {
      keys: Array.isArray(decoded.keys) ? decoded.keys : [],
      deletedIds: Array.isArray(decoded.deletedIds) ? decoded.deletedIds : [],
    };
  } catch {
    return null;
  }
}
