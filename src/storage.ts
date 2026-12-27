import type { Difficulty, ViewMode } from "./game";

const DB_NAME = "flappy3d-store";
const DB_VERSION = 1;
const STORE = "assets";

export const SETTINGS_KEY = "flappy3d-settings";
export const FACE_KEY = "face";
export const FLAP_SOUND_KEY = "flap-sound";
export const DEATH_SOUND_KEY = "death-sound";

export interface PersistedSettings {
  muted: boolean;
  difficulty: Difficulty;
  view: ViewMode;
  faceZoom: number;
  faceShift: number;
}

const DEFAULT_SETTINGS: PersistedSettings = {
  muted: false,
  difficulty: "normal",
  view: "classic",
  faceZoom: 1,
  faceShift: 0,
};

function isDifficulty(value: unknown): value is Difficulty {
  return value === "kolay" || value === "normal" || value === "zor";
}

function isViewMode(value: unknown): value is ViewMode {
  return value === "angled" || value === "classic";
}

export function loadSettings(): PersistedSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
    return {
      muted: Boolean(parsed.muted),
      difficulty: isDifficulty(parsed.difficulty) ? parsed.difficulty : DEFAULT_SETTINGS.difficulty,
      view: isViewMode(parsed.view) ? parsed.view : DEFAULT_SETTINGS.view,
      faceZoom: typeof parsed.faceZoom === "number" && Number.isFinite(parsed.faceZoom) ? parsed.faceZoom : 1,
      faceShift: typeof parsed.faceShift === "number" && Number.isFinite(parsed.faceShift) ? parsed.faceShift : 0,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: PersistedSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage may be blocked */
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB açılamadı"));
  });
}

export async function saveBlob(key: string, blob: Blob): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Kayıt başarısız"));
      tx.objectStore(STORE).put(blob, key);
    });
    db.close();
  } catch {
    /* persistence is best-effort */
  }
}

export async function loadBlob(key: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => {
        const value = req.result;
        resolve(value instanceof Blob ? value : null);
      };
      req.onerror = () => reject(req.error ?? new Error("Okuma başarısız"));
    });
    db.close();
    return blob;
  } catch {
    return null;
  }
}

export async function deleteBlob(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Silme başarısız"));
      tx.objectStore(STORE).delete(key);
    });
    db.close();
  } catch {
    /* ignore */
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Dosya okunamadı"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("Dosya okunamadı"));
    reader.readAsDataURL(blob);
  });
}
