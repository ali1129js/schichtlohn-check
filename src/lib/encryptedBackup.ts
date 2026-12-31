export const ENCRYPTED_FORMAT = "schichtlohn-encrypted-backup";
export const ENCRYPTED_VERSION = 1;
export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 12;
export const MAX_ENCRYPTED_BYTES = 8_000_000;
const MAX_ITERATIONS = 2_000_000;
const MIN_ITERATIONS = 600_000;

export interface EncryptedEnvelope {
  format: typeof ENCRYPTED_FORMAT;
  version: number;
  kdf: "PBKDF2-SHA-256";
  iterations: number;
  cipher: "AES-GCM-256";
  salt: string;
  iv: string;
  ciphertext: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptBackup(plain: string, passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, new TextEncoder().encode(plain)),
  );
  const envelope: EncryptedEnvelope = {
    format: ENCRYPTED_FORMAT,
    version: ENCRYPTED_VERSION,
    kdf: "PBKDF2-SHA-256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-GCM-256",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(cipher),
  };
  return JSON.stringify(envelope, null, 2);
}

export function isEncryptedBackup(text: string): boolean {
  try {
    const json = JSON.parse(text) as { format?: unknown };
    return json.format === ENCRYPTED_FORMAT;
  } catch {
    return false;
  }
}

export type DecryptResult = { ok: true; text: string } | { ok: false; error: string };

const FAIL = "The passphrase is wrong or the file was changed.";

export async function decryptBackup(text: string, passphrase: string): Promise<DecryptResult> {
  if (text.length > MAX_ENCRYPTED_BYTES) return { ok: false, error: "This backup file is too large." };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: FAIL };
  }
  if (!json || typeof json !== "object") return { ok: false, error: FAIL };
  const env = json as Partial<EncryptedEnvelope>;
  if (env.format !== ENCRYPTED_FORMAT || env.version !== ENCRYPTED_VERSION) return { ok: false, error: FAIL };
  if (env.kdf !== "PBKDF2-SHA-256" || env.cipher !== "AES-GCM-256") return { ok: false, error: FAIL };
  if (typeof env.iterations !== "number" || env.iterations < MIN_ITERATIONS || env.iterations > MAX_ITERATIONS) {
    return { ok: false, error: "This backup uses an unsupported number of key iterations." };
  }
  if (typeof env.salt !== "string" || typeof env.iv !== "string" || typeof env.ciphertext !== "string") {
    return { ok: false, error: FAIL };
  }
  const salt = base64ToBytes(env.salt);
  const iv = base64ToBytes(env.iv);
  const ciphertext = base64ToBytes(env.ciphertext);
  if (!salt || salt.length !== 16 || !iv || iv.length !== 12 || !ciphertext) return { ok: false, error: FAIL };
  try {
    const key = await deriveKey(passphrase, salt, env.iterations);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, ciphertext as BufferSource);
    return { ok: true, text: new TextDecoder().decode(plain) };
  } catch {
    return { ok: false, error: FAIL };
  }
}
