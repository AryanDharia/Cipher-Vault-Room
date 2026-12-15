import { invoke, isTauri } from '@tauri-apps/api/core';

const tauriApp = isTauri();
const memoryVault = new Map<string, string>();

function storageKeyFor(name: string): string {
  return name.startsWith('room-pass-')
    ? `vaultroom_pass_${name.slice('room-pass-'.length)}`
    : `vaultroom_${name}`;
}

export const secureStorage = {
  async get(name: string): Promise<string | null> {
    if (tauriApp) {
      return invoke<string | null>('secure_get_secret', { name });
    }
    const key = storageKeyFor(name);
    // Never read or retain sensitive passphrases/tokens in localStorage.
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
    if (memoryVault.has(key)) {
      return memoryVault.get(key) ?? null;
    }
    if (typeof sessionStorage !== 'undefined') {
      const val = sessionStorage.getItem(key);
      if (val !== null) memoryVault.set(key, val);
      return val;
    }
    return null;
  },

  async set(name: string, value: string): Promise<void> {
    if (tauriApp) {
      await invoke('secure_set_secret', { name, value });
      return;
    }
    const key = storageKeyFor(name);
    memoryVault.set(key, value);
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(key, value);
    }
  },

  async delete(name: string): Promise<void> {
    if (tauriApp) {
      await invoke('secure_delete_secret', { name });
      return;
    }
    const key = storageKeyFor(name);
    memoryVault.delete(key);
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(key);
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  },
};
