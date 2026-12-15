/**
 * VaultRoom IndexedDB Local-First Store
 *
 * Stores project metadata, local file caches, directory handles, and user
 * preferences on-device. Browser storage is NOT guaranteed permanent; users
 * are warned when quota runs low and provided local export/backup tools.
 */

export type SyncMode = 'local-only' | 'cloud-sync';

export interface LocalProjectRecord {
  id: string;
  name: string;
  syncMode: SyncMode;
  folderName: string | null;
  roomCode: string | null;
  lastSyncedAt: string | null;
  updatedAt: string;
  version: number;
}

export interface LocalFileRecord {
  id: string; // `${projectId}:${path}`
  projectId: string;
  path: string;
  content: string;
  contentHash: string;
  version: number;
  dirty: boolean;
  updatedAt: string;
}

export interface StorageQuotaInfo {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  isLow: boolean;
}

const DB_NAME = 'vaultroom_local_first_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_FILES = 'files';
const STORE_HANDLES = 'handles';
const STORE_SETTINGS = 'settings';

function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        const files = db.createObjectStore(STORE_FILES, { keyPath: 'id' });
        files.createIndex('by_project', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

function wrapRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      const err = req.error;
      if (err && (err.name === 'QuotaExceededError' || err.message?.toLowerCase().includes('quota'))) {
        reject(new Error('Browser storage quota exceeded. Export a backup or remove unused cached files.'));
        return;
      }
      reject(err || new Error('IndexedDB operation failed'));
    };
  });
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const localDb = {
  async listProjects(): Promise<LocalProjectRecord[]> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const items = await wrapRequest<LocalProjectRecord[]>(tx.objectStore(STORE_PROJECTS).getAll());
    db.close();
    return (items || []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },

  async getProject(id: string): Promise<LocalProjectRecord | null> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const item = await wrapRequest<LocalProjectRecord | undefined>(tx.objectStore(STORE_PROJECTS).get(id));
    db.close();
    return item || null;
  },

  async saveProject(project: LocalProjectRecord): Promise<void> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_PROJECTS).put(project));
    db.close();
  },

  async listProjectFiles(projectId: string): Promise<LocalFileRecord[]> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const index = tx.objectStore(STORE_FILES).index('by_project');
    const items = await wrapRequest<LocalFileRecord[]>(index.getAll(projectId));
    db.close();
    return (items || []).sort((a, b) => a.path.localeCompare(b.path));
  },

  async saveFile(file: LocalFileRecord): Promise<void> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_FILES).put(file));
    db.close();
  },

  async deleteFile(projectId: string, path: string): Promise<void> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_FILES, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_FILES).delete(`${projectId}:${path}`));
    db.close();
  },

  async saveDirectoryHandle(projectId: string, handle: any): Promise<void> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_HANDLES, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_HANDLES).put({ id: projectId, handle }));
    db.close();
  },

  async getDirectoryHandle(projectId: string): Promise<any | null> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_HANDLES, 'readonly');
    const record = await wrapRequest<{ id: string; handle: any } | undefined>(
      tx.objectStore(STORE_HANDLES).get(projectId)
    );
    db.close();
    return record?.handle || null;
  },

  async deleteDirectoryHandle(projectId: string): Promise<void> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_HANDLES, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_HANDLES).delete(projectId));
    db.close();
  },

  async getSetting<T = any>(key: string, fallback: T): Promise<T> {
    try {
      const db = await openLocalDb();
      const tx = db.transaction(STORE_SETTINGS, 'readonly');
      const record = await wrapRequest<{ key: string; value: T } | undefined>(
        tx.objectStore(STORE_SETTINGS).get(key)
      );
      db.close();
      return record ? record.value : fallback;
    } catch {
      return fallback;
    }
  },

  async setSetting<T = any>(key: string, value: T): Promise<void> {
    const db = await openLocalDb();
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    await wrapRequest(tx.objectStore(STORE_SETTINGS).put({ key, value }));
    db.close();
  },

  async estimateStorageQuota(): Promise<StorageQuotaInfo> {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return { supported: false, usageBytes: 0, quotaBytes: 0, percentUsed: 0, isLow: false };
    }
    try {
      const est = await navigator.storage.estimate();
      const usageBytes = est.usage || 0;
      const quotaBytes = est.quota || 0;
      const percentUsed = quotaBytes > 0 ? Math.round((usageBytes / quotaBytes) * 1000) / 10 : 0;
      return {
        supported: true,
        usageBytes,
        quotaBytes,
        percentUsed,
        isLow: percentUsed >= 80,
      };
    } catch {
      return { supported: false, usageBytes: 0, quotaBytes: 0, percentUsed: 0, isLow: false };
    }
  },

  async exportProjectBackup(projectId: string): Promise<{ filename: string; json: string }> {
    const project = await this.getProject(projectId);
    const files = await this.listProjectFiles(projectId);
    const bundle = {
      exportedAt: new Date().toISOString(),
      format: 'vaultroom-local-backup-v1',
      project,
      files: files.map((f) => ({
        path: f.path,
        content: f.content,
        contentHash: f.contentHash,
        version: f.version,
        updatedAt: f.updatedAt,
      })),
    };
    const safeName = (project?.name || projectId).replace(/[^a-zA-Z0-9._-]+/g, '_');
    return {
      filename: `${safeName}_backup.json`,
      json: JSON.stringify(bundle, null, 2),
    };
  },
};
