/**
 * VaultRoom Local File System Access & Fallback Manager
 *
 * Uses the File System Access API (`showDirectoryPicker`) when supported,
 * with graceful handling for permission revocation, unavailable folders,
 * and a standard file/folder import + Blob download fallback for other browsers.
 */

export interface LocalFolderFile {
  path: string;
  content: string;
  size: number;
  lastModified: number;
}

const TEXT_EXTENSIONS = new Set([
  '.tex', '.bib', '.sty', '.cls', '.md', '.txt', '.json', '.yaml', '.yml',
  '.ts', '.tsx', '.js', '.jsx', '.py', '.css', '.html', '.csv', '.toml',
]);

const MAX_LOCAL_FILE_BYTES = 5 * 1024 * 1024; // 5 MB safety cap for in-browser text editing

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
}

export function validateLocalRelativePath(rawPath: string): string {
  const clean = rawPath.trim().replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || clean.includes('\0')) {
    throw new Error(`Invalid file path: "${rawPath}"`);
  }
  if (/^[A-Za-z]:/.test(clean)) {
    throw new Error(`Absolute drive paths are not permitted: "${rawPath}"`);
  }
  const segments = clean.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new Error(`Path traversal or empty segment is not allowed: "${rawPath}"`);
  }
  return clean;
}

export function isSupportedTextFilename(filename: string): boolean {
  const idx = filename.lastIndexOf('.');
  if (idx === -1) return false;
  return TEXT_EXTENSIONS.has(filename.slice(idx).toLowerCase());
}

export async function verifyFolderPermission(
  handle: any,
  mode: 'read' | 'readwrite' = 'readwrite'
): Promise<'granted' | 'denied' | 'prompt'> {
  if (!handle?.queryPermission) return 'denied';
  try {
    const state = await handle.queryPermission({ mode });
    if (state === 'granted') return 'granted';
    if (handle.requestPermission) {
      return await handle.requestPermission({ mode });
    }
    return state;
  } catch {
    return 'denied';
  }
}

export async function pickLocalDirectory(): Promise<any> {
  if (!isFileSystemAccessSupported()) {
    throw new Error('File System Access API is not supported in this browser. Use Import Files/Folder instead.');
  }
  return (window as any).showDirectoryPicker({ mode: 'readwrite' });
}

async function resolveParentDir(
  rootHandle: any,
  relativePath: string,
  createMissing: boolean
): Promise<{ dir: any; name: string }> {
  const clean = validateLocalRelativePath(relativePath);
  const parts = clean.split('/');
  const name = parts.pop()!;
  let current = rootHandle;
  for (const part of parts) {
    current = await current.getDirectoryHandle(part, { create: createMissing });
  }
  return { dir: current, name };
}

export async function readDirectoryFiles(rootHandle: any, prefix = ''): Promise<LocalFolderFile[]> {
  const results: LocalFolderFile[] = [];
  for await (const [name, entry] of rootHandle.entries()) {
    if (name.startsWith('.') || name === 'node_modules') continue;
    const relPath = prefix ? `${prefix}/${name}` : name;
    if (entry.kind === 'directory') {
      const nested = await readDirectoryFiles(entry, relPath);
      results.push(...nested);
    } else if (entry.kind === 'file') {
      if (!isSupportedTextFilename(name)) continue;
      const file: File = await entry.getFile();
      if (file.size > MAX_LOCAL_FILE_BYTES) continue;
      const content = await file.text();
      results.push({
        path: relPath,
        content,
        size: file.size,
        lastModified: file.lastModified,
      });
    }
  }
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export async function writeLocalFolderFile(
  rootHandle: any,
  relativePath: string,
  content: string
): Promise<void> {
  const { dir, name } = await resolveParentDir(rootHandle, relativePath, true);
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function deleteLocalFolderFile(rootHandle: any, relativePath: string): Promise<void> {
  const { dir, name } = await resolveParentDir(rootHandle, relativePath, false);
  await dir.removeEntry(name);
}

export async function renameLocalFolderFile(
  rootHandle: any,
  oldPath: string,
  newPath: string
): Promise<void> {
  const cleanOld = validateLocalRelativePath(oldPath);
  const cleanNew = validateLocalRelativePath(newPath);
  if (cleanOld === cleanNew) return;
  const { dir: oldDir, name: oldName } = await resolveParentDir(rootHandle, cleanOld, false);
  const oldFileHandle = await oldDir.getFileHandle(oldName);
  const oldFile: File = await oldFileHandle.getFile();
  const content = await oldFile.text();
  await writeLocalFolderFile(rootHandle, cleanNew, content);
  await oldDir.removeEntry(oldName);
}

export async function readImportedFileList(fileList: FileList): Promise<LocalFolderFile[]> {
  const results: LocalFolderFile[] = [];
  for (const file of Array.from(fileList)) {
    const rawPath = (file as any).webkitRelativePath || file.name;
    // Strip top-level folder prefix if webkitRelativePath includes it
    const normalized = rawPath.replace(/\\/g, '/');
    let clean: string;
    try {
      clean = validateLocalRelativePath(normalized);
    } catch {
      continue;
    }
    if (!isSupportedTextFilename(file.name)) continue;
    if (file.size > MAX_LOCAL_FILE_BYTES) continue;
    const content = await file.text();
    results.push({
      path: clean,
      content,
      size: file.size,
      lastModified: file.lastModified,
    });
  }
  return results.sort((a, b) => a.path.localeCompare(b.path));
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
