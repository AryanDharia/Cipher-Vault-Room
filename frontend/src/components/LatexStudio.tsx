import React, { useEffect, useMemo, useRef, useState } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import {
  X,
  Play,
  FolderOpen,
  FilePlus,
  Trash2,
  Sparkles,
  Check,
  XCircle,
  AlertTriangle,
  Wifi,
  WifiOff,
  Download,
  Cloud,
  HardDrive,
  RefreshCw,
  KeyRound,
  Eye,
  FileCode
} from 'lucide-react';
import { registerLatexLanguage } from '../lib/latexLanguage';
import { PdfJsViewer } from './PdfJsViewer';
import { api } from '../lib/api';
import { localDb, LocalFileRecord, LocalProjectRecord, sha256Hex, StorageQuotaInfo } from '../lib/localDb';
import {
  deleteLocalFolderFile,
  downloadTextFile,
  isFileSystemAccessSupported,
  pickLocalDirectory,
  readDirectoryFiles,
  readImportedFileList,
  validateLocalRelativePath,
  verifyFolderPermission,
  writeLocalFolderFile,
} from '../lib/localFs';
import { resolveSyncConflict, SyncConflict, syncProjectWithCloud } from '../lib/syncManager';

// Configure Monaco to bundle locally without external CDN requests
loader.config({ monaco });

interface LatexStudioProps {
  isOpen: boolean;
  roomCode: string | null;
  roomKey: CryptoKey | null;
  onClose: () => void;
}

type TexEngine = 'lualatex' | 'pdflatex' | 'tectonic';

interface CompilerError {
  line: number;
  message: string;
  severity: string;
}

const DEFAULT_MAIN_TEX = `\\documentclass[11pt]{article}
\\usepackage{amsmath, amssymb}
\\title{VaultRoom Technical Brief}
\\author{Local-First Workspace}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{Introduction}
Write your LaTeX document locally. Compile via your local TeX companion (LuaLaTeX, pdfLaTeX, or Tectonic).

\\begin{equation}
E = mc^2 \\quad \\text{and} \\quad \\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
\\end{equation}

\\end{document}
`;

export const LatexStudio: React.FC<LatexStudioProps> = ({
  isOpen,
  roomCode,
  roomKey,
  onClose,
}) => {
  const [project, setProject] = useState<LocalProjectRecord | null>(null);
  const [files, setFiles] = useState<LocalFileRecord[]>([]);
  const [activePath, setActivePath] = useState<string>('main.tex');
  const [folderHandle, setFolderHandle] = useState<any>(null);
  const [folderStatus, setFolderStatus] = useState<'none' | 'connected' | 'revoked'>('none');
  const [quota, setQuota] = useState<StorageQuotaInfo | null>(null);

  const [engine, setEngine] = useState<TexEngine>('pdflatex');
  const [companionUrl, setCompanionUrl] = useState('http://127.0.0.1:47821');
  const [companionToken, setCompanionToken] = useState('');
  const [companionOnline, setCompanionOnline] = useState(false);
  const [availableEngines, setAvailableEngines] = useState<Record<string, boolean>>({});

  const [compiling, setCompiling] = useState(false);
  const [compileLog, setCompileLog] = useState<string>('');
  const [compileErrors, setCompileErrors] = useState<CompilerError[]>([]);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [previewTab, setPreviewTab] = useState<'pdf' | 'katex' | 'log'>('pdf');

  const [aiConsentGiven, setAiConsentGiven] = useState(false);
  const [showAiConsentPrompt, setShowAiConsentPrompt] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<{
    diagnosis: string;
    explanation: string;
    suggested_line: string;
    suggestion_note: string;
    line_number: number;
  } | null>(null);

  const [showCloudConsentModal, setShowCloudConsentModal] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [newFilename, setNewFilename] = useState('');
  const [showNewFileInput, setShowNewFileInput] = useState(false);

  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const projectId = useMemo(() => (roomCode ? `latex_${roomCode}` : 'latex_local_default'), [roomCode]);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activePath) || files[0] || null,
    [files, activePath]
  );

  // Initialize local-first project from IndexedDB
  useEffect(() => {
    if (!isOpen) return;
    let mounted = true;

    const init = async () => {
      try {
        let proj = await localDb.getProject(projectId);
        if (!proj) {
          const now = new Date().toISOString();
          proj = {
            id: projectId,
            name: roomCode ? `Room ${roomCode} LaTeX` : 'Local LaTeX Project',
            syncMode: 'local-only',
            folderName: null,
            roomCode: roomCode || null,
            lastSyncedAt: null,
            updatedAt: now,
            version: 1,
          };
          await localDb.saveProject(proj);
        }

        let projFiles = await localDb.listProjectFiles(projectId);
        if (projFiles.length === 0) {
          const hash = await sha256Hex(DEFAULT_MAIN_TEX);
          const starter: LocalFileRecord = {
            id: `${projectId}:main.tex`,
            projectId,
            path: 'main.tex',
            content: DEFAULT_MAIN_TEX,
            contentHash: hash,
            version: 1,
            dirty: false,
            updatedAt: new Date().toISOString(),
          };
          await localDb.saveFile(starter);
          projFiles = [starter];
        }

        const savedHandle = await localDb.getDirectoryHandle(projectId);
        if (savedHandle && mounted) {
          setFolderHandle(savedHandle);
          const perm = await verifyFolderPermission(savedHandle, 'readwrite');
          setFolderStatus(perm === 'granted' ? 'connected' : 'revoked');
        }

        const est = await localDb.estimateStorageQuota();
        const savedToken = await localDb.getSetting<string>('companion_token', '');
        const savedUrl = await localDb.getSetting<string>('companion_url', 'http://127.0.0.1:47821');

        if (mounted) {
          setProject(proj);
          setFiles(projFiles);
          setActivePath(projFiles[0].path);
          setQuota(est);
          if (savedToken) setCompanionToken(savedToken);
          if (savedUrl) setCompanionUrl(savedUrl);
        }
      } catch (err: any) {
        if (mounted) setStatusNotice(err?.message || 'Failed to load local project');
      }
    };

    init();
    return () => {
      mounted = false;
    };
  }, [isOpen, projectId, roomCode]);

  // Probe local companion health
  const checkCompanion = async () => {
    try {
      const res = await fetch(`${companionUrl.replace(/\/+$/, '')}/health`);
      if (!res.ok) throw new Error('Companion offline');
      const data = await res.json();
      setCompanionOnline(true);
      setAvailableEngines(data.engines || {});
    } catch {
      setCompanionOnline(false);
      setAvailableEngines({});
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    checkCompanion();
  }, [isOpen, companionUrl]);

  // Sync Monaco error markers
  useEffect(() => {
    if (!monacoRef.current || !editorRef.current) return;
    const model = editorRef.current.getModel();
    if (!model) return;
    const markers = compileErrors.map((err) => ({
      startLineNumber: Math.max(1, err.line || 1),
      endLineNumber: Math.max(1, err.line || 1),
      startColumn: 1,
      endColumn: 120,
      message: err.message,
      severity: monacoRef.current.MarkerSeverity.Error,
    }));
    monacoRef.current.editor.setModelMarkers(model, 'latex-compiler', markers);
  }, [compileErrors, activePath]);

  const handleEditorChange = async (value: string | undefined) => {
    if (!activeFile || value === undefined) return;
    const hash = await sha256Hex(value);
    const updated: LocalFileRecord = {
      ...activeFile,
      content: value,
      contentHash: hash,
      dirty: true,
      updatedAt: new Date().toISOString(),
    };
    setFiles((prev) => prev.map((f) => (f.path === updated.path ? updated : f)));
    try {
      await localDb.saveFile(updated);
      if (folderHandle && folderStatus === 'connected') {
        await writeLocalFolderFile(folderHandle, updated.path, value);
      }
    } catch (err: any) {
      setStatusNotice(err?.message || 'Storage write error');
    }
  };

  const handleConnectFolder = async () => {
    try {
      if (!isFileSystemAccessSupported()) {
        importInputRef.current?.click();
        return;
      }
      const handle = await pickLocalDirectory();
      await localDb.saveDirectoryHandle(projectId, handle);
      setFolderHandle(handle);
      setFolderStatus('connected');

      const diskFiles = await readDirectoryFiles(handle);
      if (diskFiles.length > 0) {
        const mapped: LocalFileRecord[] = [];
        for (const df of diskFiles) {
          mapped.push({
            id: `${projectId}:${df.path}`,
            projectId,
            path: df.path,
            content: df.content,
            contentHash: await sha256Hex(df.content),
            version: 1,
            dirty: false,
            updatedAt: new Date(df.lastModified).toISOString(),
          });
          await localDb.saveFile(mapped[mapped.length - 1]);
        }
        setFiles(mapped);
        const texFile = mapped.find((f) => f.path.endsWith('.tex')) || mapped[0];
        if (texFile) setActivePath(texFile.path);
      } else {
        // Write existing project files to newly connected empty folder
        for (const f of files) {
          await writeLocalFolderFile(handle, f.path, f.content);
        }
      }

      if (project) {
        const updatedProj = { ...project, folderName: handle.name, updatedAt: new Date().toISOString() };
        await localDb.saveProject(updatedProj);
        setProject(updatedProj);
      }
      setStatusNotice(`Connected local folder "${handle.name}"`);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setStatusNotice(err?.message || 'Could not connect local folder');
      }
    }
  };

  const handleImportFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    try {
      const imported = await readImportedFileList(fileList);
      if (imported.length === 0) {
        setStatusNotice('No supported text/LaTeX files found in selection.');
        return;
      }
      const nextFiles: LocalFileRecord[] = [];
      for (const item of imported) {
        const rec: LocalFileRecord = {
          id: `${projectId}:${item.path}`,
          projectId,
          path: item.path,
          content: item.content,
          contentHash: await sha256Hex(item.content),
          version: 1,
          dirty: true,
          updatedAt: new Date(item.lastModified).toISOString(),
        };
        await localDb.saveFile(rec);
        nextFiles.push(rec);
      }
      setFiles(nextFiles);
      setActivePath(nextFiles[0].path);
      setStatusNotice(`Imported ${nextFiles.length} local file(s)`);
    } catch (err: any) {
      setStatusNotice(err?.message || 'Import failed');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateFile = async () => {
    try {
      const clean = validateLocalRelativePath(newFilename);
      if (files.some((f) => f.path === clean)) {
        setStatusNotice(`File "${clean}" already exists.`);
        return;
      }
      const initial = clean.endsWith('.tex') ? '% New LaTeX section\n' : '';
      const rec: LocalFileRecord = {
        id: `${projectId}:${clean}`,
        projectId,
        path: clean,
        content: initial,
        contentHash: await sha256Hex(initial),
        version: 1,
        dirty: true,
        updatedAt: new Date().toISOString(),
      };
      await localDb.saveFile(rec);
      if (folderHandle && folderStatus === 'connected') {
        await writeLocalFolderFile(folderHandle, clean, initial);
      }
      setFiles((prev) => [...prev, rec].sort((a, b) => a.path.localeCompare(b.path)));
      setActivePath(clean);
      setNewFilename('');
      setShowNewFileInput(false);
    } catch (err: any) {
      setStatusNotice(err?.message || 'Invalid filename');
    }
  };

  const handleDeleteFile = async (path: string) => {
    if (files.length <= 1) {
      setStatusNotice('Cannot delete the last file in the project.');
      return;
    }
    if (!window.confirm(`Delete "${path}" from this local project?`)) return;
    await localDb.deleteFile(projectId, path);
    if (folderHandle && folderStatus === 'connected') {
      try {
        await deleteLocalFolderFile(folderHandle, path);
      } catch {
        // Ignore if file wasn't on disk yet
      }
    }
    const remaining = files.filter((f) => f.path !== path);
    setFiles(remaining);
    if (activePath === path && remaining[0]) {
      setActivePath(remaining[0].path);
    }
  };

  const handleCompile = async () => {
    if (!companionToken.trim()) {
      setStatusNotice('Enter your Local Companion Bearer token to compile locally.');
      return;
    }
    await localDb.setSetting('companion_token', companionToken.trim());
    await localDb.setSetting('companion_url', companionUrl.trim());

    setCompiling(true);
    setCompileErrors([]);
    setAiSuggestion(null);

    try {
      const fileMap: Record<string, string> = {};
      for (const f of files) {
        fileMap[f.path] = f.content;
      }
      const entry = activePath.endsWith('.tex') ? activePath : (files.find((f) => f.path.endsWith('.tex'))?.path || 'main.tex');
      const res = await fetch(`${companionUrl.replace(/\/+$/, '')}/compile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${companionToken.trim()}`,
        },
        body: JSON.stringify({ engine, entrypoint: entry, files: fileMap }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `Companion returned HTTP ${res.status}`);
      }
      setCompileLog(data.log || '');
      setCompileErrors(data.errors || []);
      if (data.success && data.pdf_base64) {
        const raw = atob(data.pdf_base64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        setPdfBytes(bytes);
        setPreviewTab('pdf');
        setStatusNotice(`Compiled successfully with ${engine}`);
      } else {
        setPreviewTab('log');
        setStatusNotice(`Compilation failed (${(data.errors || []).length} error(s))`);
      }
    } catch (err: any) {
      setCompileLog(err?.message || 'Failed to connect to local companion');
      setPreviewTab('log');
      setStatusNotice(err?.message || 'Companion compilation error');
    } finally {
      setCompiling(false);
    }
  };

  const handleAskAiAssist = async () => {
    if (!aiConsentGiven) {
      setShowAiConsentPrompt(true);
      return;
    }
    if (!activeFile) return;
    setAiLoading(true);
    try {
      const firstErr = compileErrors[0];
      const res = await api.assistLatexError({
        error_log: compileLog || firstErr?.message || 'Compilation error',
        snippet: activeFile.content,
        line_number: firstErr?.line || 1,
        explicit_consent: true,
      });
      setAiSuggestion(res);
    } catch (err: any) {
      setStatusNotice(err?.message || 'AI Assistant request failed');
    } finally {
      setAiLoading(false);
    }
  };

  const handleAcceptAiSuggestion = async () => {
    if (!aiSuggestion || !activeFile) return;
    const lines = activeFile.content.split('\n');
    const idx = Math.max(0, Math.min(lines.length - 1, (aiSuggestion.line_number || 1) - 1));
    lines[idx] = aiSuggestion.suggested_line;
    await handleEditorChange(lines.join('\n'));
    setAiSuggestion(null);
    setStatusNotice(`Applied AI suggestion to line ${aiSuggestion.line_number}`);
  };

  const handleSyncCloud = async () => {
    if (!project || !roomCode || !roomKey) {
      setStatusNotice('Join an encrypted room first to use optional Cloud Sync.');
      return;
    }
    if (project.syncMode === 'local-only') {
      setShowCloudConsentModal(true);
      return;
    }
    setSyncing(true);
    try {
      const summary = await syncProjectWithCloud(project, roomCode, roomKey, true);
      const refreshed = await localDb.listProjectFiles(project.id);
      setFiles(refreshed);
      setConflicts(summary.conflicts);
      setProject((p) => (p ? { ...p, lastSyncedAt: summary.syncedAt } : p));
      setStatusNotice(
        summary.conflicts.length > 0
          ? `Sync finished with ${summary.conflicts.length} conflict(s) requiring review`
          : `Cloud Sync complete: ↑${summary.uploaded} ↓${summary.downloaded}`
      );
    } catch (err: any) {
      setStatusNotice(err?.message || 'Cloud Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleExportBackup = async () => {
    const { filename, json } = await localDb.exportProjectBackup(projectId);
    downloadTextFile(filename, json, 'application/json;charset=utf-8');
    setStatusNotice(`Exported local backup ${filename}`);
  };

  // KaTeX math preview (math expressions only — clearly labeled, never replaces TeX compilation)
  const katexPreviewHtml = useMemo(() => {
    if (previewTab !== 'katex' || !activeFile) return '';
    const matches = Array.from(
      activeFile.content.matchAll(/(\$\$[\s\S]+?\$\$|\\begin\{equation\}[\s\S]+?\\end\{equation\})/g)
    );
    if (matches.length === 0) {
      return '<p class="text-xs text-[#91a4a7]">No display math blocks ($$...$$ or \\begin{equation}) found in current file.</p>';
    }
    return matches
      .map((m) => {
        const inner = m[0]
          .replace(/^\$\$|\$\$$/g, '')
          .replace(/\\begin\{equation\}|\\end\{equation\}/g, '')
          .trim();
        try {
          return `<div class="mb-4 p-3 rounded bg-[#0b1115] border border-[rgba(100,220,205,0.14)] overflow-x-auto">${katex.renderToString(inner, { displayMode: true, throwOnError: false })}</div>`;
        } catch {
          return '';
        }
      })
      .join('');
  }, [previewTab, activeFile]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-[#05090b]/95 backdrop-blur-md flex flex-col text-[#f2f7f7]">
      {/* Studio Top Bar */}
      <header className="h-14 border-b border-[rgba(100,220,205,0.16)] bg-[#081014] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center space-x-3">
          <FileCode className="w-5 h-5 text-[#21d4e5]" />
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-mono text-xs font-bold tracking-wider">VAULTROOM LATEX STUDIO</span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                project?.syncMode === 'cloud-sync'
                  ? 'bg-[#21d4e5]/15 text-[#21d4e5] border-[#21d4e5]/40'
                  : 'bg-[#10bfa5]/15 text-[#10bfa5] border-[#10bfa5]/40'
              }`}>
                {project?.syncMode === 'cloud-sync' ? 'CLOUD SYNC' : 'LOCAL ONLY'}
              </span>
            </div>
            <p className="text-[10px] text-[#91a4a7] font-mono">
              {folderStatus === 'connected' && project?.folderName
                ? `Connected Folder: ${project.folderName}`
                : 'IndexedDB Local Workspace'}
              {quota?.supported ? ` · Storage: ${quota.percentUsed}%` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          <select
            value={engine}
            onChange={(e) => setEngine(e.target.value as TexEngine)}
            className="bg-[#0b1115] border border-[rgba(100,220,205,0.2)] rounded px-2.5 py-1.5 text-xs font-mono text-[#f2f7f7]"
            title="Select Local TeX Engine"
          >
            <option value="pdflatex">pdfLaTeX {availableEngines.pdflatex ? '✓' : ''}</option>
            <option value="lualatex">LuaLaTeX {availableEngines.lualatex ? '✓' : ''}</option>
            <option value="tectonic">Tectonic {availableEngines.tectonic ? '✓' : ''}</option>
          </select>

          <button
            type="button"
            onClick={handleCompile}
            disabled={compiling}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded bg-gradient-to-r from-[#10bfa5] to-[#21d4e5] text-[#05090b] font-mono text-xs font-bold hover:brightness-110 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{compiling ? 'Compiling...' : 'Compile PDF'}</span>
          </button>

          <button
            type="button"
            onClick={handleConnectFolder}
            className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded border border-[rgba(100,220,205,0.22)] bg-[#0b1115] text-xs font-mono text-[#21d4e5] hover:border-[#21d4e5]/50"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{isFileSystemAccessSupported() ? 'Connect Local Folder' : 'Import Folder'}</span>
          </button>

          <input
            ref={importInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleImportFallback}
          />

          <button
            type="button"
            onClick={handleSyncCloud}
            disabled={syncing || !roomCode}
            title={roomCode ? 'Optional Cloud Sync (requires explicit consent)' : 'Join a room to enable Cloud Sync'}
            className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded border border-[rgba(100,220,205,0.22)] bg-[#0b1115] text-xs font-mono text-[#91a4a7] hover:text-[#f2f7f7] disabled:opacity-40"
          >
            {project?.syncMode === 'cloud-sync' ? <Cloud className="w-3.5 h-3.5 text-[#21d4e5]" /> : <HardDrive className="w-3.5 h-3.5 text-[#10bfa5]" />}
            <span>{syncing ? 'Syncing...' : project?.syncMode === 'cloud-sync' ? 'Sync Now' : 'Enable Cloud Sync'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportBackup}
            className="p-1.5 rounded border border-[rgba(100,220,205,0.18)] text-[#91a4a7] hover:text-[#f2f7f7]"
            title="Export Local Backup JSON"
          >
            <Download className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded border border-[rgba(100,220,205,0.18)] text-[#91a4a7] hover:text-red-400"
            title="Close LaTeX Studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {statusNotice && (
        <div className="px-4 py-1.5 bg-[#0e1a20] border-b border-[rgba(33,212,229,0.2)] flex items-center justify-between text-xs font-mono text-[#21d4e5]">
          <span>{statusNotice}</span>
          <button type="button" onClick={() => setStatusNotice(null)} className="text-[#91a4a7] hover:text-white">Dismiss</button>
        </div>
      )}

      {quota?.isLow && (
        <div className="px-4 py-1.5 bg-amber-950/50 border-b border-amber-700/40 text-xs font-mono text-amber-300 flex items-center space-x-2">
          <AlertTriangle className="w-4 h-4" />
          <span>Browser local storage is {quota.percentUsed}% full. Export a local backup to avoid quota loss.</span>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-12">
        {/* Project Files & Companion Sidebar */}
        <aside className="col-span-3 lg:col-span-2 border-r border-[rgba(100,220,205,0.14)] bg-[#080f12] flex flex-col min-h-0">
          <div className="p-3 border-b border-[rgba(100,220,205,0.12)] flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#91a4a7]">Project Files</span>
            <button
              type="button"
              onClick={() => setShowNewFileInput((v) => !v)}
              className="p-1 rounded hover:bg-[#10bfa5]/15 text-[#10bfa5]"
              title="New file"
            >
              <FilePlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {showNewFileInput && (
            <div className="p-2 border-b border-[rgba(100,220,205,0.12)] flex items-center gap-1">
              <input
                type="text"
                value={newFilename}
                onChange={(e) => setNewFilename(e.target.value)}
                placeholder="chapters/intro.tex"
                className="flex-1 min-w-0 bg-[#05090b] border border-[rgba(100,220,205,0.25)] rounded px-2 py-1 text-xs font-mono text-white"
              />
              <button
                type="button"
                onClick={handleCreateFile}
                className="px-2 py-1 rounded bg-[#10bfa5] text-[#05090b] text-xs font-bold"
              >
                Add
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {files.map((f) => (
              <div
                key={f.path}
                className={`group flex items-center justify-between px-2.5 py-1.5 rounded text-xs font-mono cursor-pointer ${
                  f.path === activeFile?.path
                    ? 'bg-[#21d4e5]/15 text-[#21d4e5] border border-[#21d4e5]/30'
                    : 'text-[#91a4a7] hover:bg-[#0e181d] hover:text-white'
                }`}
                onClick={() => setActivePath(f.path)}
              >
                <span className="truncate">{f.path}</span>
                {files.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteFile(f.path);
                    }}
                    className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-300"
                    title="Delete local file"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Local Companion Pairing */}
          <div className="p-3 border-t border-[rgba(100,220,205,0.14)] bg-[#060b0e] space-y-2">
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="flex items-center gap-1.5">
                {companionOnline ? <Wifi className="w-3 h-3 text-[#10bfa5]" /> : <WifiOff className="w-3 h-3 text-amber-400" />}
                <span>{companionOnline ? 'COMPANION READY' : 'COMPANION OFFLINE'}</span>
              </span>
              <button type="button" onClick={checkCompanion} className="text-[#21d4e5]" title="Retry companion connection">
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>
            <div className="flex items-center gap-1">
              <KeyRound className="w-3 h-3 text-[#91a4a7] shrink-0" />
              <input
                type="password"
                value={companionToken}
                onChange={(e) => setCompanionToken(e.target.value)}
                placeholder="Companion Bearer Token"
                className="w-full bg-[#0b1115] border border-[rgba(100,220,205,0.2)] rounded px-2 py-1 text-[10px] font-mono text-white"
              />
            </div>
            <p className="text-[10px] text-[#91a4a7] leading-tight">
              Run <code className="text-[#21d4e5]">python companion/vaultroom_companion.py</code> locally for offline TeX compilation.
            </p>
          </div>
        </aside>

        {/* Monaco LaTeX Editor */}
        <section className="col-span-9 lg:col-span-5 border-r border-[rgba(100,220,205,0.14)] flex flex-col min-h-0">
          <div className="h-9 px-3 border-b border-[rgba(100,220,205,0.12)] bg-[#0a1216] flex items-center justify-between text-xs font-mono">
            <span className="text-[#f2f7f7]">{activeFile?.path || 'main.tex'}</span>
            {compileErrors.length > 0 && (
              <button
                type="button"
                onClick={handleAskAiAssist}
                disabled={aiLoading}
                className="flex items-center space-x-1 px-2 py-0.5 rounded bg-purple-500/15 border border-purple-400/40 text-purple-300 hover:bg-purple-500/25 text-[11px]"
              >
                <Sparkles className="w-3 h-3" />
                <span>{aiLoading ? 'Analyzing...' : 'Explain Error (Opt-in AI)'}</span>
              </button>
            )}
          </div>

          {aiSuggestion && (
            <div className="p-3 bg-[#121024] border-b border-purple-500/30 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <strong className="text-purple-300 font-mono">{aiSuggestion.diagnosis} (Line {aiSuggestion.line_number})</strong>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={handleAcceptAiSuggestion}
                    className="flex items-center space-x-1 px-2 py-0.5 rounded bg-[#10bfa5] text-[#05090b] font-bold"
                  >
                    <Check className="w-3 h-3" />
                    <span>Accept</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAiSuggestion(null)}
                    className="flex items-center space-x-1 px-2 py-0.5 rounded border border-red-400/40 text-red-300"
                  >
                    <XCircle className="w-3 h-3" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
              <p className="text-[#cbd5e1]">{aiSuggestion.explanation}</p>
              <pre className="p-2 rounded bg-[#05090b] font-mono text-[11px] text-[#21d4e5] overflow-x-auto">
                {aiSuggestion.suggested_line}
              </pre>
            </div>
          )}

          <div className="flex-1 min-h-0">
            <Editor
              height="100%"
              language="latex"
              theme="vs-dark"
              value={activeFile?.content || ''}
              onChange={handleEditorChange}
              beforeMount={(m) => {
                monacoRef.current = m;
                registerLatexLanguage(m);
              }}
              onMount={(editor) => {
                editorRef.current = editor;
              }}
              options={{
                minimap: { enabled: false },
                fontSize: 13,
                lineNumbers: 'on',
                wordWrap: 'on',
                automaticLayout: true,
              }}
            />
          </div>
        </section>

        {/* PDF.js / KaTeX / Compiler Log Pane */}
        <section className="hidden lg:flex lg:col-span-5 flex-col min-h-0 bg-[#060b0e]">
          <div className="h-9 px-3 border-b border-[rgba(100,220,205,0.12)] bg-[#0a1216] flex items-center space-x-2 text-xs font-mono">
            <button
              type="button"
              onClick={() => setPreviewTab('pdf')}
              className={`px-2.5 py-1 rounded ${previewTab === 'pdf' ? 'bg-[#21d4e5]/20 text-[#21d4e5]' : 'text-[#91a4a7]'}`}
            >
              PDF Preview (PDF.js)
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('katex')}
              className={`px-2.5 py-1 rounded flex items-center gap-1 ${previewTab === 'katex' ? 'bg-[#21d4e5]/20 text-[#21d4e5]' : 'text-[#91a4a7]'}`}
            >
              <Eye className="w-3 h-3" />
              <span>KaTeX Math</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('log')}
              className={`px-2.5 py-1 rounded ${previewTab === 'log' ? 'bg-[#21d4e5]/20 text-[#21d4e5]' : 'text-[#91a4a7]'}`}
            >
              Compiler Log {compileErrors.length > 0 ? `(${compileErrors.length})` : ''}
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {previewTab === 'pdf' && (
              <PdfJsViewer pdfBytes={pdfBytes} filename={(activeFile?.path || 'document').replace(/\.tex$/, '.pdf')} />
            )}
            {previewTab === 'katex' && (
              <div className="h-full overflow-auto p-4">
                <p className="text-[10px] font-mono text-amber-300/90 mb-3">
                  Quick math-only preview (KaTeX). Full document layout requires Compile PDF.
                </p>
                <div dangerouslySetInnerHTML={{ __html: katexPreviewHtml }} />
              </div>
            )}
            {previewTab === 'log' && (
              <pre className="h-full overflow-auto p-4 text-[11px] font-mono text-[#cbd5e1] whitespace-pre-wrap">
                {compileLog || 'No compiler output yet.'}
              </pre>
            )}
          </div>
        </section>
      </div>

      {/* Explicit AI Consent Modal */}
      {showAiConsentPrompt && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-[#0b1115] border border-purple-500/40 p-5 space-y-3">
            <h3 className="text-sm font-mono font-bold text-purple-300">Opt-In AI Error Assistant</h3>
            <p className="text-xs text-[#cbd5e1]">
              Enabling the AI Error Assistant sends your current compiler log and LaTeX snippet to the VaultRoom API assistant endpoint. Suggestions never overwrite files automatically.
            </p>
            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAiConsentPrompt(false)}
                className="px-3 py-1.5 rounded border border-[rgba(100,220,205,0.2)] text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setAiConsentGiven(true);
                  setShowAiConsentPrompt(false);
                  setTimeout(() => handleAskAiAssist(), 0);
                }}
                className="px-3 py-1.5 rounded bg-purple-500 text-white text-xs font-bold"
              >
                I Consent — Analyze Error
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Cloud Sync Consent Modal */}
      {showCloudConsentModal && project && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-xl bg-[#0b1115] border border-[#21d4e5]/40 p-5 space-y-3">
            <h3 className="text-sm font-mono font-bold text-[#21d4e5]">Enable Optional Cloud Sync?</h3>
            <p className="text-xs text-[#cbd5e1]">
              Your project is currently <strong>Local Only</strong>. Enabling Cloud Sync will encrypt and upload the {files.length} file(s) in this project to VaultRoom's cloud storage (Cloudflare R2 / Neon PostgreSQL) for room {roomCode}.
            </p>
            <div className="flex justify-end space-x-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCloudConsentModal(false)}
                className="px-3 py-1.5 rounded border border-[rgba(100,220,205,0.2)] text-xs"
              >
                Keep Local Only
              </button>
              <button
                type="button"
                onClick={async () => {
                  const updated = { ...project, syncMode: 'cloud-sync' as const, updatedAt: new Date().toISOString() };
                  await localDb.saveProject(updated);
                  setProject(updated);
                  setShowCloudConsentModal(false);
                  setStatusNotice('Cloud Sync enabled. Click "Sync Now" to upload encrypted copies.');
                }}
                className="px-3 py-1.5 rounded bg-[#21d4e5] text-[#05090b] text-xs font-bold"
              >
                Enable Cloud Sync
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sync Conflict Resolution Modal */}
      {conflicts.length > 0 && project && roomCode && roomKey && (
        <div className="fixed inset-0 z-60 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-xl bg-[#0b1115] border border-amber-500/40 p-5 space-y-3">
            <h3 className="text-sm font-mono font-bold text-amber-300">Sync Conflict Detected: {conflicts[0].filePath}</h3>
            <p className="text-xs text-[#cbd5e1]">
              Local version (v{conflicts[0].localVersion}) and Cloud version (v{conflicts[0].remoteVersion}) both changed. Choose how to resolve without losing data:
            </p>
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  await resolveSyncConflict(project.id, roomCode, roomKey, conflicts[0], 'keep-local');
                  setConflicts((prev) => prev.slice(1));
                }}
                className="px-3 py-1.5 rounded bg-[#10bfa5] text-[#05090b] text-xs font-bold"
              >
                Keep Local (Overwrite Cloud)
              </button>
              <button
                type="button"
                onClick={async () => {
                  await resolveSyncConflict(project.id, roomCode, roomKey, conflicts[0], 'use-remote');
                  setFiles(await localDb.listProjectFiles(project.id));
                  setConflicts((prev) => prev.slice(1));
                }}
                className="px-3 py-1.5 rounded bg-[#21d4e5] text-[#05090b] text-xs font-bold"
              >
                Use Cloud Version
              </button>
              <button
                type="button"
                onClick={async () => {
                  await resolveSyncConflict(project.id, roomCode, roomKey, conflicts[0], 'save-both');
                  setFiles(await localDb.listProjectFiles(project.id));
                  setConflicts((prev) => prev.slice(1));
                }}
                className="px-3 py-1.5 rounded border border-[rgba(100,220,205,0.3)] text-xs"
              >
                Save Both Copies
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LatexStudio;
