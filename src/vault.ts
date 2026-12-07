/**
 * Saved logins, encrypted in the browser.
 *
 * The whole list of logins is one AES-GCM ciphertext. Its key is derived from
 * the master password with PBKDF2-SHA-256 and a random salt, and it never
 * leaves memory: only the salt, IV and ciphertext are written to storage.
 * Nothing here is ever sent over the network.
 */

export interface Login {
  id: string;
  /** Display name, e.g. "Bank of Example". */
  site: string;
  /** Sign-in page; may be empty. */
  url: string;
  username: string;
  password: string;
  notes: string;
  /** Bookmark this login belongs to, if linked. */
  itemId: string | null;
  updatedAt: number;
}

/** What is stored: everything needed to unlock, and nothing readable. */
export interface SealedVault {
  version: 1;
  kdf: { name: "PBKDF2"; hash: "SHA-256"; iterations: number; salt: string };
  cipher: { name: "AES-GCM"; iv: string };
  data: string;
}

/** An unlocked vault: the derived key (not extractable) plus its salt. */
export interface VaultKey {
  key: CryptoKey;
  salt: Uint8Array;
  iterations: number;
}

/** OWASP's 2023 recommendation for PBKDF2-HMAC-SHA256. */
export const DEFAULT_ITERATIONS = 600_000;
export const MIN_MASTER_PASSWORD_LENGTH = 10;
const STORAGE_KEY = "linkboard:vault:v1";

export class WrongPasswordError extends Error {
  constructor() {
    super("That master password doesn't unlock this vault.");
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

export async function deriveKey(
  password: string,
  salt: Uint8Array = randomBytes(16),
  iterations = DEFAULT_ITERATIONS,
): Promise<VaultKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(salt), iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { key, salt, iterations };
}

/** Encrypts the logins with a fresh IV. */
export async function seal(vaultKey: VaultKey, logins: readonly Login[]): Promise<SealedVault> {
  const iv = randomBytes(12);
  const plaintext = new TextEncoder().encode(JSON.stringify(logins));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, vaultKey.key, plaintext);
  return {
    version: 1,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: vaultKey.iterations, salt: toBase64(vaultKey.salt) },
    cipher: { name: "AES-GCM", iv: toBase64(iv) },
    data: toBase64(new Uint8Array(ciphertext)),
  };
}

/** Derives the key from the master password and decrypts. Throws WrongPasswordError. */
export async function unlock(sealed: SealedVault, password: string): Promise<{ vaultKey: VaultKey; logins: Login[] }> {
  const vaultKey = await deriveKey(password, fromBase64(sealed.kdf.salt), sealed.kdf.iterations);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(sealed.cipher.iv) },
      vaultKey.key,
      fromBase64(sealed.data),
    );
  } catch {
    // AES-GCM authenticates the data, so a wrong key (or tampered data) fails here.
    throw new WrongPasswordError();
  }
  const logins = parseLogins(JSON.parse(new TextDecoder().decode(plaintext)));
  if (logins === null) throw new Error("The vault opened but its contents are damaged.");
  return { vaultKey, logins };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseLogins(value: unknown): Login[] | null {
  if (!Array.isArray(value)) return null;
  const logins: Login[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== "string") return null;
    logins.push({
      id: entry.id,
      site: text(entry.site),
      url: text(entry.url),
      username: text(entry.username),
      password: text(entry.password),
      notes: text(entry.notes),
      itemId: typeof entry.itemId === "string" ? entry.itemId : null,
      updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
    });
  }
  return logins;
}

/** Validates a stored or imported vault file without decrypting it. */
export function parseSealedVault(value: unknown): SealedVault | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const { kdf, cipher, data } = value;
  if (!isRecord(kdf) || !isRecord(cipher) || typeof data !== "string") return null;
  if (kdf.name !== "PBKDF2" || kdf.hash !== "SHA-256" || cipher.name !== "AES-GCM") return null;
  if (typeof kdf.salt !== "string" || typeof cipher.iv !== "string") return null;
  const iterations = kdf.iterations;
  // Refuse weak settings in an imported file, so nobody can hand you a vault that's cheap to crack.
  if (typeof iterations !== "number" || !Number.isInteger(iterations) || iterations < 100_000 || iterations > 10_000_000) {
    return null;
  }
  try {
    if (fromBase64(kdf.salt).length < 16 || fromBase64(cipher.iv).length !== 12) return null;
    fromBase64(data);
  } catch {
    return null;
  }
  return {
    version: 1,
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations, salt: kdf.salt },
    cipher: { name: "AES-GCM", iv: cipher.iv },
    data,
  };
}

export function loadSealedVault(): SealedVault | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === null ? null : parseSealedVault(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveSealedVault(sealed: SealedVault): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sealed));
    return true;
  } catch {
    return false;
  }
}

export function deleteSealedVault(): void {
  localStorage.removeItem(STORAGE_KEY);
}

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+?";

/** A random password with no ambiguous characters, chosen without modulo bias. */
export function generatePassword(length = 20): string {
  const n = PASSWORD_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte < limit && out.length < length) out += PASSWORD_ALPHABET[byte % n];
    }
  }
  return out;
}

/** Host of a URL without "www.", for matching logins to bookmarks. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}
