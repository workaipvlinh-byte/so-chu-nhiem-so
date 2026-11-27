// Secure local cryptography utilities using Web Crypto API (PBKDF2-SHA256 & SHA-256)

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function generateSalt(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function generateId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Date.now().toString(36)}_${bytesToHex(bytes)}`;
}

export async function hashPassword(password: string, salt?: string): Promise<{ hash: string; salt: string }> {
  const usedSalt = salt || generateSalt();
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(usedSalt) as BufferSource,
      iterations: 60000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return {
    hash: bytesToHex(new Uint8Array(derivedBits)),
    salt: usedSalt,
  };
}

export async function verifyPassword(password: string, storedHash: string, storedSalt: string): Promise<boolean> {
  const { hash } = await hashPassword(password, storedSalt);
  if (hash.length !== storedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) {
    diff |= hash.charCodeAt(i) ^ storedHash.charCodeAt(i);
  }
  return diff === 0;
}

export async function sha256Text(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return bytesToHex(new Uint8Array(digest));
}

export function isSafeImageDataUrl(url: string | null): boolean {
  if (!url) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function isValidHexColor(color: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(color);
}

// AES-256-GCM authenticated encryption for password-protected backups & handover files
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(password: string, saltBytes: Uint8Array, iterations: number): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// Key-based variant for data kept on the device: derive once at unlock, encrypt on every save.
export async function deriveStorageKey(password: string, saltHex: string): Promise<CryptoKey> {
  return deriveAesKey(password, hexToBytes(saltHex), 120_000);
}

export async function encryptJsonWithKey(payload: unknown, key: CryptoKey): Promise<{ iv: string; ciphertext: string }> {
  const ivBytes = new Uint8Array(12);
  crypto.getRandomValues(ivBytes);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const buf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivBytes as BufferSource }, key, plaintext);
  return { iv: bytesToHex(ivBytes), ciphertext: bytesToBase64(new Uint8Array(buf)) };
}

export async function decryptJsonWithKey<T>(data: { iv: string; ciphertext: string }, key: CryptoKey): Promise<T> {
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: hexToBytes(data.iv) as BufferSource },
    key,
    base64ToBytes(data.ciphertext) as BufferSource,
  );
  return JSON.parse(new TextDecoder().decode(plainBuf)) as T;
}

export interface EncryptedPayloadEnvelope {
  format: 'edupulse-encrypted-v1' | 'edupulse-handover-enc-v1';
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  exportedAt: string;
  exportedBy: string;
  label?: string;
}

export function isEncryptedEnvelope(raw: unknown): raw is EncryptedPayloadEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    (obj.format === 'edupulse-encrypted-v1' || obj.format === 'edupulse-handover-enc-v1') &&
    obj.algorithm === 'AES-256-GCM' &&
    typeof obj.salt === 'string' &&
    typeof obj.iv === 'string' &&
    typeof obj.ciphertext === 'string'
  );
}

export async function encryptJsonWithPassword<T>(
  payload: T,
  password: string,
  format: 'edupulse-encrypted-v1' | 'edupulse-handover-enc-v1',
  exportedBy: string,
  label?: string,
): Promise<EncryptedPayloadEnvelope> {
  const iterations = 120_000;
  const saltBytes = new Uint8Array(16);
  const ivBytes = new Uint8Array(12);
  crypto.getRandomValues(saltBytes);
  crypto.getRandomValues(ivBytes);

  const key = await deriveAesKey(password, saltBytes, iterations);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes as BufferSource },
    key,
    plaintext,
  );

  return {
    format,
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToHex(saltBytes),
    iv: bytesToHex(ivBytes),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuf)),
    exportedAt: new Date().toISOString(),
    exportedBy,
    label,
  };
}

export async function decryptJsonWithPassword<T>(
  envelope: EncryptedPayloadEnvelope,
  password: string,
): Promise<T> {
  const iterations = Math.min(Math.max(Number(envelope.iterations) || 120_000, 10_000), 500_000);
  const saltBytes = hexToBytes(envelope.salt);
  const ivBytes = hexToBytes(envelope.iv);
  const cipherBytes = base64ToBytes(envelope.ciphertext);

  const key = await deriveAesKey(password, saltBytes, iterations);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes as BufferSource },
      key,
      cipherBytes as BufferSource,
    );
    const jsonText = new TextDecoder().decode(plainBuf);
    return JSON.parse(jsonText) as T;
  } catch {
    throw new Error('Mật khẩu giải mã không đúng hoặc tệp sao lưu đã bị chỉnh sửa.');
  }
}
