import type { Settings, Snapshot } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { selectExpired, sortChronologically } from '../core/snapshot';

const DB_NAME = 'yt-recommendation-history';
const DB_VERSION = 1;
const STORE = 'snapshots';
const META = 'meta';

/**
 * Snapshot storage on IndexedDB.
 *
 * The old script used localStorage, which is a ~5 MB string quota and a
 * synchronous main-thread parse on every read — the real reason its "keep more
 * than 6" setting never worked. IndexedDB stores objects, indexes by surface
 * and age, and lets a capture be a single transaction.
 */
export class SnapshotStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('surface', 'surface', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
          store.createIndex('surface_createdAt', ['surface', 'createdAt'], { unique: false });
        }
        if (!db.objectStoreNames.contains(META)) {
          db.createObjectStore(META);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('indexedDB open failed'));
      request.onblocked = () => reject(new Error('indexedDB blocked by another tab'));
    });
    return this.db;
  }

  private async tx<T>(mode: IDBTransactionMode, run: (tx: IDBTransaction) => Promise<T> | T): Promise<T> {
    const db = await this.open();
    const tx = db.transaction([STORE, META], mode);
    const result = await run(tx);
    if (mode === 'readwrite') {
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
      });
    }
    return result;
  }

  async list(surface?: string): Promise<Snapshot[]> {
    return this.tx('readonly', (tx) => {
      const store = tx.objectStore(STORE);
      return new Promise<Snapshot[]>((resolve, reject) => {
        const request = surface
          ? store.index('surface').getAll(surface)
          : store.index('createdAt').getAll();
        request.onsuccess = () => resolve(sortChronologically(request.result as Snapshot[]));
        request.onerror = () => reject(request.error);
      });
    });
  }

  async latest(surface: string): Promise<Snapshot | undefined> {
    const list = await this.list(surface);
    return list[list.length - 1];
  }

  async get(id: string): Promise<Snapshot | undefined> {
    return this.tx('readonly', (tx) => {
      const store = tx.objectStore(STORE);
      return new Promise<Snapshot | undefined>((resolve, reject) => {
        const request = store.get(id);
        request.onsuccess = () => resolve(request.result as Snapshot | undefined);
        request.onerror = () => reject(request.error);
      });
    });
  }

  async put(snapshot: Snapshot): Promise<void> {
    await this.tx('readwrite', (tx) => {
      tx.objectStore(STORE).put(snapshot);
    });
  }

  async delete(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.tx('readwrite', (tx) => {
      const store = tx.objectStore(STORE);
      for (const id of ids) store.delete(id);
    });
  }

  async clearSurface(surface?: string): Promise<void> {
    if (!surface) {
      await this.tx('readwrite', (tx) => {
        tx.objectStore(STORE).clear();
      });
      return;
    }
    const ids = (await this.list(surface)).map((snapshot) => snapshot.id);
    await this.delete(ids);
  }

  /** Enforces age and per-surface caps; returns how many rows were dropped. */
  async prune(settings: Settings, now = Date.now()): Promise<number> {
    const all = await this.tx('readonly', (tx) => {
      const store = tx.objectStore(STORE);
      return new Promise<Snapshot[]>((resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result as Snapshot[]);
        request.onerror = () => reject(request.error);
      });
    });
    const expired = selectExpired({ snapshots: all, now, settings });
    await this.delete(expired);
    return expired.length;
  }

  async count(): Promise<number> {
    return this.tx('readonly', (tx) => {
      const store = tx.objectStore(STORE);
      return new Promise<number>((resolve, reject) => {
        const request = store.count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    });
  }

  async readMeta<T>(key: string): Promise<T | undefined> {
    return this.tx('readonly', (tx) => {
      const store = tx.objectStore(META);
      return new Promise<T | undefined>((resolve, reject) => {
        const request = store.get(key);
        request.onsuccess = () => resolve(request.result as T | undefined);
        request.onerror = () => reject(request.error);
      });
    });
  }

  async writeMeta(key: string, value: unknown): Promise<void> {
    await this.tx('readwrite', (tx) => {
      tx.objectStore(META).put(value, key);
    });
  }
}

const SETTINGS_KEY = 'ytrec:settings';

/**
 * Settings live in localStorage on purpose: they are tiny, synchronous and the
 * UI must be able to read them before the first paint. Snapshots do not.
 */
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* quota or private mode — settings simply do not persist */
  }
}

/**
 * One-time import of the 1.x data shape so nobody loses their existing history.
 * The old key stored `{timestamp, data: item[], url}` entries.
 */
export async function migrateLegacy(store: SnapshotStore): Promise<number> {
  const LEGACY_KEY = 'youtube_recommendation_history';
  const raw = localStorage.getItem(LEGACY_KEY);
  if (!raw) return 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    localStorage.removeItem(LEGACY_KEY);
    return 0;
  }
  if (!Array.isArray(parsed)) return 0;

  const already = await store.readMeta<boolean>('legacyImported');
  if (already) return 0;

  let imported = 0;
  for (const entry of parsed as Array<{ timestamp?: number; data?: unknown[]; url?: string }>) {
    if (!entry?.timestamp || !Array.isArray(entry.data)) continue;
    const items = entry.data
      .map((video) => {
        const candidate = video as { url?: string; title?: string; thumbnail?: string; channel?: string; duration?: string; viewCount?: string; uploadTime?: string };
        const match = /(?:v=|youtu\.be\/|\/shorts\/)([A-Za-z0-9_-]{11})/.exec(candidate.url ?? '');
        if (!match || !candidate.title) return null;
        return {
          id: match[1],
          title: candidate.title.trim(),
          url: `https://www.youtube.com/watch?v=${match[1]}`,
          thumbnail: candidate.thumbnail ?? `https://i.ytimg.com/vi/${match[1]}/hqdefault.jpg`,
          channel: (candidate.channel ?? '').trim(),
          duration: candidate.duration || undefined,
          views: candidate.viewCount || undefined,
          published: candidate.uploadTime || undefined,
          kind: 'video' as const,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (items.length === 0) continue;
    await store.put({
      id: `home#imported#${entry.timestamp.toString(36)}`,
      surface: 'home',
      surfaceLabel: 'Home',
      url: entry.url ?? 'https://www.youtube.com/',
      createdAt: entry.timestamp,
      updatedAt: entry.timestamp,
      items,
      fingerprint: items.map((item) => item.id).sort().join(','),
      reason: 'initial',
    });
    imported += 1;
  }

  await store.writeMeta('legacyImported', true);
  return imported;
}
