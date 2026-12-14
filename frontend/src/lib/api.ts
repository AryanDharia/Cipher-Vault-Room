/**
 * VaultRoom API Client
 */

import { invoke, isTauri } from '@tauri-apps/api/core';
import { secureStorage } from './secureStorage';

const configuredApiBase = import.meta.env.VITE_API_URL?.replace(/\/+$/, '');
const selectedApiBase = configuredApiBase || '/api';
const API_BASE = selectedApiBase === '/api' || selectedApiBase.endsWith('/api')
  ? selectedApiBase
  : `${selectedApiBase}/api`;

class ApiClient {
  private token: string | null = null;

  constructor() {
    if (!isTauri() && typeof sessionStorage !== 'undefined') {
      this.token = sessionStorage.getItem('vaultroom_token');
      // Migrate away from localStorage credential persistence
      if (!this.token && typeof localStorage !== 'undefined') {
        const legacy = localStorage.getItem('vaultroom_token');
        if (legacy) {
          this.token = legacy;
          sessionStorage.setItem('vaultroom_token', legacy);
        }
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('vaultroom_token');
      }
    }
  }

  async initialize() {
    if (isTauri()) {
      this.token = await secureStorage.get('session-token');
    }
  }

  async setToken(token: string | null) {
    this.token = token;
    if (isTauri()) {
      if (token) await secureStorage.set('session-token', token);
      else await secureStorage.delete('session-token');
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('vaultroom_token');
    }
    if (typeof sessionStorage !== 'undefined') {
      if (token) sessionStorage.setItem('vaultroom_token', token);
      else sessionStorage.removeItem('vaultroom_token');
    }
  }

  getToken(): string | null {
    if (!this.token && !isTauri() && typeof sessionStorage !== 'undefined') {
      this.token = sessionStorage.getItem('vaultroom_token');
    }
    return this.token;
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers || {});
    if (this.token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }

    let response: Response;
    try {
      response = await fetch(`${API_BASE}${endpoint}`, {
        ...options,
        headers,
      });
    } catch (err: any) {
      if (err instanceof TypeError && err.message.includes('fetch')) {
        throw new Error('VaultRoom backend server is unreachable. Please ensure the backend is running.');
      }
      throw new Error(`Connection failed: ${err.message || 'Unable to communicate with server'}`);
    }

    if (!response.ok) {
      let errorMsg = `HTTP ${response.status}`;
      try {
        const errorData = await response.json();
        errorMsg = errorData.detail || errorData.message || errorMsg;
      } catch {
        // fallback
      }
      const error: any = new Error(errorMsg);
      error.status = response.status;
      throw error;
    }

    return response.json();
  }

  // Auth
  async register(data: { username: string; password: string }) {
    const res = await this.request<{ access_token: string; user: any }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    await this.setToken(res.access_token);
    return res;
  }

  async login(data: { username: string; password: string }) {
    const res = await this.request<{ access_token: string; user: any }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    await this.setToken(res.access_token);
    return res;
  }

  async getMe() {
    return this.request<any>('/auth/me');
  }

  async deleteAccount(password: string) {
    return this.request<{ status: string; message: string }>('/auth/account', {
      method: 'DELETE',
      body: JSON.stringify({ password }),
    });
  }

  // Rooms
  async createRoom(data: {
    name: string;
    num_hosts?: number;
    max_members?: number;
    threshold_required?: number;
    threshold_total?: number;
    require_admission_approval?: boolean;
  }) {
    return this.request<any>('/rooms', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteRoom(code: string) {
    return this.request<{ status: string; message: string }>(`/rooms/${code}`, {
      method: 'DELETE',
    });
  }

  async joinRoom(data: { code: string; role?: string }) {
    return this.request<any>('/rooms/join', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getRoom(code: string) {
    return this.request<any>(`/rooms/${code}`);
  }

  async toggleLock(code: string, lock: boolean, reason?: string) {
    return this.request<any>(`/rooms/${code}/lock`, {
      method: 'POST',
      body: JSON.stringify({ lock, reason }),
    });
  }

  async updateRole(code: string, userId: string, role: string) {
    return this.request<any>(`/rooms/${code}/members/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  }

  async kickMember(code: string, userId: string, reason?: string) {
    return this.request<{ status: string; kicked_user_id: string; message: string }>(
      `/rooms/${code}/members/${userId}/kick`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    );
  }

  async updateRoomSettings(code: string, settings: { max_members?: number; name?: string; require_admission_approval?: boolean }) {
    return this.request<{ status: string; name: string; max_members: number; require_admission_approval?: boolean }>(
      `/rooms/${code}/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify(settings),
      }
    );
  }

  // Waiting Room / Join Requests
  async requestRoomAccess(code: string, requestType: 'join' | 'reentry' = 'join') {
    return this.request<{
      status: string;
      request_id: string;
      request_type: string;
      message: string;
    }>(`/rooms/${code}/join-request`, {
      method: 'POST',
      body: JSON.stringify({ request_type: requestType }),
    });
  }

  async getJoinRequests(code: string) {
    const res = await this.request<any>(`/rooms/${code}/join-requests`);
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.requests)) return res.requests;
    return [];
  }

  async approveJoinRequest(code: string, requestId: string) {
    return this.request<{
      status: string;
      request_id: string;
      approved_user_id: string;
      message: string;
    }>(`/rooms/${code}/join-requests/${requestId}/approve`, {
      method: 'POST',
    });
  }

  async rejectJoinRequest(code: string, requestId: string) {
    return this.request<{
      status: string;
      request_id: string;
      rejected_user_id: string;
      message: string;
    }>(`/rooms/${code}/join-requests/${requestId}/reject`, {
      method: 'POST',
    });
  }

  async getJoinRequestStatus(code: string) {
    return this.request<{
      has_request: boolean;
      status?: 'pending' | 'approved' | 'rejected';
      request_id?: string;
      request_type?: string;
      is_kicked?: boolean;
      require_admission_approval?: boolean;
      created_at?: string;
      reviewed_at?: string | null;
    }>(`/rooms/${code}/join-request/status`);
  }

    // Documents
  async listDocuments(code: string) {
    return this.request<any[]>(`/rooms/${code}/documents`);
  }

  async createDocument(code: string, data: { title: string; doc_type: string; language?: string; is_protected?: boolean; encrypted_envelope?: string }) {
    return this.request<any>(`/rooms/${code}/documents`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async getDocument(code: string, docId: string) {
    return this.request<any>(`/rooms/${code}/documents/${docId}`);
  }

  async listCollaborationUpdates(code: string, docId: string) {
    return this.request<{ initialized: boolean; updated_at?: string | null; updates: Array<{ update_id: string; encrypted_payload: string }> }>(
      `/rooms/${code}/documents/${docId}/collaboration-updates`
    );
  }

  async initializeCollaboration(code: string, docId: string, updateId: string, encryptedPayload: string) {
    return this.request<{ initialized: boolean }>(`/rooms/${code}/documents/${docId}/collaboration-initialize`, {
      method: 'POST',
      body: JSON.stringify({ update_id: updateId, encrypted_payload: encryptedPayload }),
    });
  }

  async updateDocument(code: string, docId: string, data: { title?: string; language?: string; encrypted_envelope?: string; is_protected?: boolean }) {
    return this.request<any>(`/rooms/${code}/documents/${docId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  }

  async deleteDocument(code: string, docId: string) {
    return this.request<any>(`/rooms/${code}/documents/${docId}`, {
      method: 'DELETE',
    });
  }

  async exportDocument(code: string, docId: string, format = 'markdown') {
    return this.request<any>(`/rooms/${code}/documents/${docId}/export`, {
      method: 'POST',
      body: JSON.stringify({ format }),
    });
  }

  // Approvals
  async listApprovals(code: string) {
    return this.request<any[]>(`/rooms/${code}/approvals`);
  }

  async createApproval(code: string, data: { target_resource: string; document_id?: string; description?: string }) {
    return this.request<any>(`/rooms/${code}/approvals`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async voteApproval(code: string, approvalId: string, decision: 'approve' | 'reject', reason?: string) {
    return this.request<any>(`/rooms/${code}/approvals/${approvalId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ decision, reason }),
    });
  }

  // Vault Secrets
  async listSecrets(code: string) {
    return this.request<any[]>(`/rooms/${code}/vault`);
  }

  async addSecret(code: string, data: { name: string; category: string; encrypted_value: string; iv: string; description?: string }) {
    return this.request<any>(`/rooms/${code}/vault`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async revealSecret(code: string, secretId: string) {
    return this.request<any>(`/rooms/${code}/vault/${secretId}/reveal`);
  }

  async deleteSecret(code: string, secretId: string) {
    return this.request<any>(`/rooms/${code}/vault/${secretId}`, {
      method: 'DELETE',
    });
  }

  // Sources (NotebookLM)
  async listSources(code: string) {
    return this.request<any[]>(`/rooms/${code}/sources`);
  }

  async addTextSource(code: string, data: { title: string; content: string; source_type: string; tags?: string[] }) {
    return this.request<any>(`/rooms/${code}/sources/text`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async addUrlSource(code: string, data: { title: string; url: string; tags?: string[] }) {
    return this.request<any>(`/rooms/${code}/sources/url`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async uploadFileSource(code: string, file: File, title?: string, uploadId?: string) {
    const formData = new FormData();
    formData.append('file', file);
    if (title) formData.append('title', title);
    if (uploadId) formData.append('upload_id', uploadId);
    return this.request<any>(`/rooms/${code}/sources/upload`, {
      method: 'POST',
      body: formData,
    });
  }

  async deleteSource(code: string, sourceId: string) {
    return this.request<any>(`/rooms/${code}/sources/${sourceId}`, {
      method: 'DELETE',
    });
  }

  getSourceFileUrl(code: string, sourceId: string, download = false) {
    return `${API_BASE}/rooms/${code}/sources/${sourceId}/${download ? 'download' : 'file'}`;
  }

  async getSourceFileBlob(code: string, sourceId: string, download = false): Promise<Blob> {
    const url = this.getSourceFileUrl(code, sourceId, download);
    const headers: Record<string, string> = {};
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`Failed to load source file (HTTP ${res.status})`);
    }
    return res.blob();
  }

  async downloadSourceFile(code: string, sourceId: string, filename: string): Promise<void> {
    const blob = await this.getSourceFileBlob(code, sourceId, true);
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename || `source_${sourceId.slice(0, 8)}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  }

  // Security & Audit
  async getAuditTrail(code: string, limit = 50) {
    return this.request<any[]>(`/rooms/${code}/audit?limit=${limit}`);
  }

  async evaluateAnomaly(code: string, metrics: any) {
    return this.request<any>(`/rooms/${code}/security/evaluate`, {
      method: 'POST',
      body: JSON.stringify(metrics),
    });
  }

  async startHeist(code: string) {
    return this.request<any>(`/rooms/${code}/heist/start`, {
      method: 'POST',
    });
  }

  // Explicit Opt-In Cloud Sync (R2 / PostgreSQL)
  async getStorageStatus() {
    return this.request<{
      r2_configured: boolean;
      storage_backend: string;
      max_sync_file_bytes: number;
      local_only_default: boolean;
    }>('/storage/status');
  }

  async listCloudSyncItems(code: string, projectId?: string) {
    const query = projectId ? `?project_id=${encodeURIComponent(projectId)}` : '';
    return this.request<{ items: any[] }>(`/storage/sync/${code}${query}`);
  }

  async downloadCloudSyncItem(code: string, itemId: string) {
    return this.request<{
      id: string;
      project_id: string;
      file_path: string;
      content_hash: string;
      version: number;
      encrypted_payload: string;
      updated_at: string | null;
    }>(`/storage/sync/${code}/${itemId}`);
  }

  async upsertCloudSyncItem(
    code: string,
    payload: {
      project_id: string;
      file_path: string;
      content_hash: string;
      expected_version?: number;
      encrypted_payload: string;
      explicit_consent: boolean;
    }
  ) {
    return this.request<{
      id: string;
      project_id: string;
      file_path: string;
      content_hash: string;
      version: number;
      storage_backend: string;
      updated_at: string | null;
    }>(`/storage/sync/${code}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteCloudSyncItem(code: string, itemId: string) {
    return this.request<{ status: string; id: string }>(`/storage/sync/${code}/${itemId}`, {
      method: 'DELETE',
    });
  }

  // Opt-In LaTeX AI Error Assistant
  async assistLatexError(payload: {
    error_log: string;
    snippet: string;
    line_number?: number;
    explicit_consent: boolean;
  }) {
    return this.request<{
      diagnosis: string;
      explanation: string;
      suggested_line: string;
      suggestion_note: string;
      line_number: number;
      provider: string;
    }>('/ai/latex-assist', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}

export const api = new ApiClient();
