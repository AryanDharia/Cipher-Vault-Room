/**
 * VaultRoom Local-First vs Cloud Sync Manager
 *
 * Strictly enforces:
 * - Local Only is the default mode: zero file contents leave the device.
 * - Cloud Sync requires explicit user consent & room encryption key.
 * - Version-aware conflict detection prevents stale local copies from silently
 *   overwriting newer remote versions.
 */

import { api } from './api';
import { decryptEnvelope, encryptEnvelope } from './crypto';
import { localDb, LocalFileRecord, LocalProjectRecord, sha256Hex, SyncMode } from './localDb';
import { assertCloudSyncAllowed } from './syncPolicy';

export interface SyncConflict {
  filePath: string;
  localContent: string;
  localVersion: number;
  localUpdatedAt: string;
  remoteId: string;
  remoteContent: string;
  remoteVersion: number;
  remoteUpdatedAt: string | null;
}

export interface SyncSummary {
  uploaded: number;
  downloaded: number;
  conflicts: SyncConflict[];
  syncedAt: string;
}

export async function switchProjectSyncMode(
  project: LocalProjectRecord,
  nextMode: SyncMode,
  explicitConsent: boolean
): Promise<LocalProjectRecord> {
  if (nextMode === 'cloud-sync' && !explicitConsent) {
    throw new Error('Explicit user consent is required to enable Cloud Sync.');
  }
  const updated: LocalProjectRecord = {
    ...project,
    syncMode: nextMode,
    updatedAt: new Date().toISOString(),
  };
  await localDb.saveProject(updated);
  return updated;
}

export async function syncProjectWithCloud(
  project: LocalProjectRecord,
  roomCode: string,
  roomKey: CryptoKey,
  explicitConsent: boolean
): Promise<SyncSummary> {
  assertCloudSyncAllowed(project, explicitConsent);

  const localFiles = await localDb.listProjectFiles(project.id);
  const remoteResp = await api.listCloudSyncItems(roomCode, project.id);
  const remoteByPath = new Map<string, any>();
  for (const item of remoteResp.items || []) {
    remoteByPath.set(item.file_path, item);
  }

  let uploaded = 0;
  let downloaded = 0;
  const conflicts: SyncConflict[] = [];

  for (const localFile of localFiles) {
    const remoteMeta = remoteByPath.get(localFile.path);
    if (!remoteMeta) {
      const envelope = await encryptEnvelope(localFile.content, roomKey);
      const res = await api.upsertCloudSyncItem(roomCode, {
        project_id: project.id,
        file_path: localFile.path,
        content_hash: localFile.contentHash,
        encrypted_payload: JSON.stringify(envelope),
        explicit_consent: true,
      });
      await localDb.saveFile({
        ...localFile,
        version: res.version,
        dirty: false,
      });
      uploaded++;
      continue;
    }

    remoteByPath.delete(localFile.path);

    if (remoteMeta.content_hash === localFile.contentHash) {
      if (localFile.dirty || localFile.version !== remoteMeta.version) {
        await localDb.saveFile({
          ...localFile,
          version: remoteMeta.version,
          dirty: false,
        });
      }
      continue;
    }

    if (localFile.dirty && remoteMeta.version > localFile.version) {
      // Version-aware conflict: both local and remote changed independently
      const remoteFull = await api.downloadCloudSyncItem(roomCode, remoteMeta.id);
      const remotePlain = await decryptEnvelope(JSON.parse(remoteFull.encrypted_payload), roomKey);
      conflicts.push({
        filePath: localFile.path,
        localContent: localFile.content,
        localVersion: localFile.version,
        localUpdatedAt: localFile.updatedAt,
        remoteId: remoteMeta.id,
        remoteContent: remotePlain,
        remoteVersion: remoteMeta.version,
        remoteUpdatedAt: remoteFull.updated_at,
      });
      continue;
    }

    if (localFile.dirty) {
      try {
        const envelope = await encryptEnvelope(localFile.content, roomKey);
        const res = await api.upsertCloudSyncItem(roomCode, {
          project_id: project.id,
          file_path: localFile.path,
          content_hash: localFile.contentHash,
          expected_version: localFile.version,
          encrypted_payload: JSON.stringify(envelope),
          explicit_consent: true,
        });
        await localDb.saveFile({
          ...localFile,
          version: res.version,
          dirty: false,
        });
        uploaded++;
      } catch (err: any) {
        if (err?.status === 409) {
          const remoteFull = await api.downloadCloudSyncItem(roomCode, remoteMeta.id);
          const remotePlain = await decryptEnvelope(JSON.parse(remoteFull.encrypted_payload), roomKey);
          conflicts.push({
            filePath: localFile.path,
            localContent: localFile.content,
            localVersion: localFile.version,
            localUpdatedAt: localFile.updatedAt,
            remoteId: remoteMeta.id,
            remoteContent: remotePlain,
            remoteVersion: remoteMeta.version,
            remoteUpdatedAt: remoteFull.updated_at,
          });
        } else {
          throw err;
        }
      }
    } else {
      // Clean local copy is older than remote -> pull remote
      const remoteFull = await api.downloadCloudSyncItem(roomCode, remoteMeta.id);
      const remotePlain = await decryptEnvelope(JSON.parse(remoteFull.encrypted_payload), roomKey);
      const hash = await sha256Hex(remotePlain);
      await localDb.saveFile({
        ...localFile,
        content: remotePlain,
        contentHash: hash,
        version: remoteFull.version,
        dirty: false,
        updatedAt: remoteFull.updated_at || new Date().toISOString(),
      });
      downloaded++;
    }
  }

  // Pull any new remote files not yet present locally
  for (const [, remoteMeta] of remoteByPath) {
    const remoteFull = await api.downloadCloudSyncItem(roomCode, remoteMeta.id);
    const remotePlain = await decryptEnvelope(JSON.parse(remoteFull.encrypted_payload), roomKey);
    const hash = await sha256Hex(remotePlain);
    const newRecord: LocalFileRecord = {
      id: `${project.id}:${remoteFull.file_path}`,
      projectId: project.id,
      path: remoteFull.file_path,
      content: remotePlain,
      contentHash: hash,
      version: remoteFull.version,
      dirty: false,
      updatedAt: remoteFull.updated_at || new Date().toISOString(),
    };
    await localDb.saveFile(newRecord);
    downloaded++;
  }

  const syncedAt = new Date().toISOString();
  await localDb.saveProject({
    ...project,
    lastSyncedAt: syncedAt,
    updatedAt: syncedAt,
  });

  return { uploaded, downloaded, conflicts, syncedAt };
}

export async function resolveSyncConflict(
  projectId: string,
  roomCode: string,
  roomKey: CryptoKey,
  conflict: SyncConflict,
  resolution: 'keep-local' | 'use-remote' | 'save-both'
): Promise<void> {
  if (resolution === 'keep-local') {
    const hash = await sha256Hex(conflict.localContent);
    const envelope = await encryptEnvelope(conflict.localContent, roomKey);
    const res = await api.upsertCloudSyncItem(roomCode, {
      project_id: projectId,
      file_path: conflict.filePath,
      content_hash: hash,
      expected_version: conflict.remoteVersion,
      encrypted_payload: JSON.stringify(envelope),
      explicit_consent: true,
    });
    await localDb.saveFile({
      id: `${projectId}:${conflict.filePath}`,
      projectId,
      path: conflict.filePath,
      content: conflict.localContent,
      contentHash: hash,
      version: res.version,
      dirty: false,
      updatedAt: new Date().toISOString(),
    });
  } else if (resolution === 'use-remote') {
    const hash = await sha256Hex(conflict.remoteContent);
    await localDb.saveFile({
      id: `${projectId}:${conflict.filePath}`,
      projectId,
      path: conflict.filePath,
      content: conflict.remoteContent,
      contentHash: hash,
      version: conflict.remoteVersion,
      dirty: false,
      updatedAt: conflict.remoteUpdatedAt || new Date().toISOString(),
    });
  } else {
    // Save remote as conflict copy, keep local as primary
    const copyPath = conflict.filePath.replace(/(\.[^.]+)?$/, '.remote-copy$1');
    const remoteHash = await sha256Hex(conflict.remoteContent);
    await localDb.saveFile({
      id: `${projectId}:${copyPath}`,
      projectId,
      path: copyPath,
      content: conflict.remoteContent,
      contentHash: remoteHash,
      version: 1,
      dirty: true,
      updatedAt: new Date().toISOString(),
    });
  }
}
