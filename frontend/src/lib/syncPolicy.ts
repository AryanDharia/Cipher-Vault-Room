import type { LocalProjectRecord } from './localDb';

export function assertCloudSyncAllowed(
  project: Pick<LocalProjectRecord, 'syncMode'>,
  explicitConsent: boolean
): void {
  if (project.syncMode !== 'cloud-sync') {
    throw new Error('Project is in Local Only mode. Cloud upload blocked.');
  }
  if (!explicitConsent) {
    throw new Error('Explicit Cloud Sync consent is required.');
  }
}
