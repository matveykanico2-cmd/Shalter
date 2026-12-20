// Локальный сейф: заметки шифруются AES-256-GCM, ключ выводится из парольной фразы
// через PBKDF2-SHA-256. В localStorage остаются только соль, IV и шифротекст.
const STORAGE_KEY = "shalter_secure_vault_v1";
const ITERATIONS = 310_000;

export type VaultNote = { id: string; title: string; body: string; updatedAt: number };
type StoredVault = { version: 1; salt: string; iv: string; ciphertext: string };

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
};
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
};

function readStored(): StoredVault | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as StoredVault;
    if (value?.version !== 1 || typeof value.salt !== "string" || typeof value.iv !== "string" || typeof value.ciphertext !== "string") return null;
    return value;
  } catch {
    return null;
  }
}

async function deriveKey(passphrase: string, salt: Uint8Array) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: toArrayBuffer(salt), iterations: ITERATIONS }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function encrypt(passphrase: string, notes: VaultNote[], salt = randomBytes(16)) {
  const iv = randomBytes(12);
  const key = await deriveKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(notes));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return { version: 1 as const, salt: toBase64(salt), iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

export const hasSecureVault = () => !!readStored();

export async function createSecureVault(passphrase: string) {
  if (passphrase.length < 10) throw new Error("Пароль сейфа должен содержать минимум 10 символов");
  if (readStored()) throw new Error("Сейф уже создан");
  const stored = await encrypt(passphrase, []);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}

export async function unlockSecureVault(passphrase: string): Promise<VaultNote[] | null> {
  const stored = readStored();
  if (!stored) return null;
  try {
    const salt = fromBase64(stored.salt);
    const iv = fromBase64(stored.iv);
    if (salt.length !== 16 || iv.length !== 12) return null;
    const key = await deriveKey(passphrase, salt);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, fromBase64(stored.ciphertext));
    const notes = JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
    if (!Array.isArray(notes) || notes.some((n) => !n || typeof n.id !== "string" || typeof n.title !== "string" || typeof n.body !== "string" || typeof n.updatedAt !== "number")) return null;
    return notes as VaultNote[];
  } catch {
    return null;
  }
}

export async function saveSecureVault(passphrase: string, notes: VaultNote[]) {
  if (!readStored()) throw new Error("Сейф не создан");
  const stored = await encrypt(passphrase, notes);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}

export function deleteSecureVault() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Нет доступа к локальному хранилищу — ничего не сохраняем.
  }
}
