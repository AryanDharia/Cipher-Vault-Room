import test from 'node:test';
import assert from 'node:assert/strict';

import { validateLocalRelativePath, isSupportedTextFilename } from '../src/lib/localFs.ts';
import { secureStorage } from '../src/lib/secureStorage.ts';
import { assertCloudSyncAllowed } from '../src/lib/syncPolicy.ts';

test('localFs: validateLocalRelativePath blocks path traversal and absolute paths', () => {
  assert.equal(validateLocalRelativePath('chapters/intro.tex'), 'chapters/intro.tex');
  assert.equal(validateLocalRelativePath('chapters\\sec1.tex'), 'chapters/sec1.tex');
  assert.throws(() => validateLocalRelativePath('../secret.tex'));
  assert.throws(() => validateLocalRelativePath('/etc/passwd'));
  assert.throws(() => validateLocalRelativePath('C:\\Users\\test.tex'));
  assert.throws(() => validateLocalRelativePath('a/\0b.tex'));
});

test('localFs: isSupportedTextFilename accepts LaTeX & text formats and rejects binaries', () => {
  assert.equal(isSupportedTextFilename('main.tex'), true);
  assert.equal(isSupportedTextFilename('refs.bib'), true);
  assert.equal(isSupportedTextFilename('notes.md'), true);
  assert.equal(isSupportedTextFilename('payload.exe'), false);
  assert.equal(isSupportedTextFilename('script.dll'), false);
});

test('secureStorage: never writes passphrases to localStorage and purges legacy entries', async () => {
  const localMap = new Map();
  const sessionMap = new Map();
  localMap.set('vaultroom_pass_ABC123', 'legacy-pass');

  globalThis.localStorage = {
    getItem: (k) => localMap.get(k) ?? null,
    setItem: (k, v) => localMap.set(k, v),
    removeItem: (k) => localMap.delete(k),
  };
  globalThis.sessionStorage = {
    getItem: (k) => sessionMap.get(k) ?? null,
    setItem: (k, v) => sessionMap.set(k, v),
    removeItem: (k) => sessionMap.delete(k),
  };

  await secureStorage.set('room-pass-ABC123', 'super-secret-passphrase');
  assert.equal(localMap.has('vaultroom_pass_ABC123'), false);
  assert.equal(sessionMap.get('vaultroom_pass_ABC123'), 'super-secret-passphrase');
  assert.equal(await secureStorage.get('room-pass-ABC123'), 'super-secret-passphrase');

  await secureStorage.delete('room-pass-ABC123');
  assert.equal(await secureStorage.get('room-pass-ABC123'), null);
});

test('syncManager: Local Only mode strictly blocks cloud uploads even with roomKey', async () => {
  const localOnlyProject = {
    id: 'latex_ROOM1',
    name: 'Local Project',
    syncMode: 'local-only',
    folderName: null,
    roomCode: 'ROOM1',
    lastSyncedAt: null,
    updatedAt: new Date().toISOString(),
    version: 1,
  };

  assert.throws(
    () => assertCloudSyncAllowed(localOnlyProject, true),
    /Local Only mode/
  );
  assert.throws(
    () => assertCloudSyncAllowed({ syncMode: 'cloud-sync' }, false),
    /Explicit Cloud Sync consent/
  );
  assert.doesNotThrow(() => assertCloudSyncAllowed({ syncMode: 'cloud-sync' }, true));
});
