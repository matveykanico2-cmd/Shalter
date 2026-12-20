// Локальный код-пароль устройства. Новые коды хранятся как PBKDF2-SHA-256
// (310k итераций); старые SHA-256 записи проверяются и мигрируют при первом входе.
const HASH_KEY = "shalter_passcode_hash";
const SALT_KEY = "shalter_passcode_salt";
const V2_HASH_KEY = "shalter_passcode_hash_v2";
const V2_SALT_KEY = "shalter_passcode_salt_v2";
const ITERATIONS = 310_000;

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
};
const fromHex = (value: string) => {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (part) => Number.parseInt(part, 16));
};

async function legacyHash(code: string, salt: string) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${code}`)));
}

async function deriveHash(code: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: toArrayBuffer(salt), iterations: ITERATIONS }, key, 256);
  return toHex(bits);
}

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const equalHex = (a: string, b: string) => {
  const left = fromHex(a);
  const right = fromHex(b);
  if (!left || !right || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
};

export const hasPasscode = () => !!(read(V2_HASH_KEY) || read(HASH_KEY));

export async function setPasscode(code: string) {
  if (!/^\\d{4,12}$/.test(code)) throw new Error("Код-пароль должен содержать от 4 до 12 цифр");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = toHex(salt.buffer);
  const hash = await deriveHash(code, salt);
  // Записываем соль первой: частичная запись не должна выглядеть как готовый код.
  localStorage.setItem(V2_SALT_KEY, saltHex);
  localStorage.setItem(V2_HASH_KEY, hash);
  localStorage.removeItem(HASH_KEY);
  localStorage.removeItem(SALT_KEY);
}

export async function verifyPasscode(code: string) {
  const saltV2 = read(V2_SALT_KEY);
  const storedV2 = read(V2_HASH_KEY);
  if (saltV2 && storedV2) {
    const salt = fromHex(saltV2);
    if (!salt || salt.length !== 16) return false;
    return equalHex(await deriveHash(code, salt), storedV2);
  }

  // Мягкая миграция старого локального SHA-256 формата без потери заданного кода.
  const salt = read(SALT_KEY);
  const stored = read(HASH_KEY);
  if (!salt || !stored || !equalHex(await legacyHash(code, salt), stored)) return false;
  try {
    await setPasscode(code);
  } catch {
    // Успешная проверка старого кода остаётся возможной, даже если хранилище недоступно для миграции.
  }
  return true;
}

export function removePasscode() {
  try {
    localStorage.removeItem(V2_HASH_KEY);
    localStorage.removeItem(V2_SALT_KEY);
    localStorage.removeItem(HASH_KEY);
    localStorage.removeItem(SALT_KEY);
  } catch {
    // Хранилище недоступно — и кода там нет.
  }
}
