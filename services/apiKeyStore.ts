const DATABASE_NAME = "aetherscribe-private-settings";
const STORE_NAME = "crypto-keys";
const CRYPTO_KEY_ID = "gemini-api-key-aes";
const ENCRYPTED_KEY_STORAGE = "aetherscribe.gemini-api-key.encrypted.v1";

type StoredCiphertext = {
  version: 1;
  iv: number[];
  ciphertext: number[];
};

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Secure device storage is unavailable in this browser."));
      return;
    }
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open secure settings storage."));
    request.onblocked = () => reject(new Error("Secure settings storage is busy. Close other AetherScribe tabs and retry."));
  });
}

async function readCryptoKey(): Promise<CryptoKey | null> {
  const database = await openKeyDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(CRYPTO_KEY_ID);
    request.onsuccess = () => resolve((request.result as CryptoKey | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Unable to read the device encryption key."));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => database.close();
  });
}

async function storeCryptoKey(key: CryptoKey): Promise<void> {
  const database = await openKeyDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(key, CRYPTO_KEY_ID);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(transaction.error ?? new Error("Unable to protect the API key on this device.")); };
    transaction.onabort = () => { database.close(); reject(transaction.error ?? new Error("Secure storage update was cancelled.")); };
  });
}

async function getOrCreateEncryptionKey(): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Secure encryption is not supported on this device. Open AetherScribe using a modern browser or Android app.");
  }
  const existing = await readCryptoKey();
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await storeCryptoKey(key);
  return key;
}

export async function saveGeminiApiKey(rawKey: string): Promise<void> {
  const apiKey = rawKey.trim();
  if (apiKey.length < 20 || apiKey.length > 256) {
    throw new Error("Enter a valid Gemini API key (20–256 characters).");
  }
  const key = await getOrCreateEncryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(location.origin) },
    key,
    new TextEncoder().encode(apiKey),
  );
  const payload: StoredCiphertext = {
    version: 1,
    iv: Array.from(iv),
    ciphertext: Array.from(new Uint8Array(ciphertext)),
  };
  localStorage.setItem(ENCRYPTED_KEY_STORAGE, JSON.stringify(payload));
}

export async function getSavedGeminiApiKey(): Promise<string | null> {
  const raw = localStorage.getItem(ENCRYPTED_KEY_STORAGE);
  if (!raw) return null;
  try {
    const payload = JSON.parse(raw) as StoredCiphertext;
    if (payload.version !== 1 || !Array.isArray(payload.iv) || !Array.isArray(payload.ciphertext)) {
      throw new Error("Saved API key data is invalid.");
    }
    const key = await readCryptoKey();
    if (!key) throw new Error("The device encryption key is missing. Please add your Gemini key again.");
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(payload.iv), additionalData: new TextEncoder().encode(location.origin) },
      key,
      new Uint8Array(payload.ciphertext),
    );
    return new TextDecoder().decode(plaintext);
  } catch (error) {
    if (error instanceof Error && error.message.includes("device encryption key")) throw error;
    throw new Error("Could not unlock the saved Gemini key. Remove it and add the key again.");
  }
}

export async function clearSavedGeminiApiKey(): Promise<void> {
  localStorage.removeItem(ENCRYPTED_KEY_STORAGE);
  if (typeof indexedDB === "undefined") return;
  const database = await openKeyDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(CRYPTO_KEY_ID);
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(transaction.error ?? new Error("Unable to remove the saved API key.")); };
  });
}
