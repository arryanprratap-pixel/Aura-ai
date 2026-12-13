import type {
  AIModelTier,
  AIProviderId,
  AdminDashboardPayload,
  ApiIntegrationCategory,
  ApiIntegrationRecord,
  AssetSearchResult,
  CreditCostSchedule,
  CreditPackSpec,
  CreditPurchaseRequest,
  CreditTransaction,
  CreditWallet,
  GenerationJob,
  ProjectRecord,
  RuntimeDiagnostic,
  UserProfileRecord,
} from '../types/game';

export interface BackendCapabilities {
  geminiConfigured: boolean;
  sketchfabDownloadConfigured: boolean;
  storageMode: 'supabase' | 'local_json';
  supabaseConfigured: boolean;
  supabaseSchemaMissing?: boolean;
  integrationsSupported?: boolean;
  integrationsCount?: number;
  aiProviders?: Array<{
    id: AIProviderId;
    label: string;
    role: string;
    configured: boolean;
    modelId: string;
  }>;
  engineStack?: {
    engine3d: string;
    engine2d: string;
    language: string;
    buildSystem: string;
    legacyTarget: string;
  };
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  required?: number;
  balance?: number;

  constructor(
    message: string,
    status: number,
    extra?: { code?: string; required?: number; balance?: number }
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = extra?.code;
    this.required = extra?.required;
    this.balance = extra?.balance;
  }
}

let authTokenProvider: (() => Promise<string | null>) | null = null;

export function registerAuthTokenProvider(fn: (() => Promise<string | null>) | null): void {
  authTokenProvider = fn;
}

async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (authTokenProvider) {
    const token = await authTokenProvider().catch(() => null);
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }
  return fetch(input, { ...init, headers });
}

async function handleJson<T>(res: Response): Promise<T> {
  const rawText = await res.text().catch(() => '');
  let parsed: {
    error?: string;
    code?: string;
    required?: number;
    balance?: number;
  } | null = null;

  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as {
        error?: string;
        code?: string;
        required?: number;
        balance?: number;
      };
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const fallbackMsg =
      rawText && !rawText.trimStart().startsWith('<')
        ? rawText.slice(0, 180)
        : `Request failed (${res.status})`;
    throw new ApiRequestError(parsed?.error || fallbackMsg, res.status, {
      code: parsed?.code,
      required: parsed?.required,
      balance: parsed?.balance,
    });
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new ApiRequestError(
      `API endpoint returned non-JSON response (${res.status}). Ensure backend API routes are running.`,
      res.status || 502
    );
  }

  return parsed as T;
}

export async function fetchHealth(): Promise<{ status: string; capabilities: BackendCapabilities }> {
  const res = await apiFetch('/api/health');
  return handleJson(res);
}

export async function fetchUserProfile(): Promise<{ profile: UserProfileRecord }> {
  const res = await apiFetch('/api/user/profile');
  return handleJson(res);
}

export async function saveUserProfile(payload: {
  fullName?: string;
  email?: string;
  phone?: string;
  upiOrPaymentName?: string;
  bio?: string;
  lastPaymentRef?: string;
  lastNote?: string;
  lastCreditsAmount?: number;
}): Promise<{ profile: UserProfileRecord; wallet: CreditWallet }> {
  const res = await apiFetch('/api/user/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchCredits(): Promise<{
  wallet: CreditWallet;
  profile?: UserProfileRecord;
  costs: CreditCostSchedule;
  packs: CreditPackSpec[];
  requests: CreditPurchaseRequest[];
}> {
  const res = await apiFetch('/api/credits');
  return handleJson(res);
}

export async function claimDailyCredits(): Promise<{ wallet: CreditWallet; added: number }> {
  const res = await apiFetch('/api/credits/claim-daily', { method: 'POST' });
  return handleJson(res);
}

export async function requestCreditPack(payload: {
  packId: CreditPackSpec['id'];
  customCredits?: number;
  requesterName?: string;
  requesterEmail?: string;
  requesterPhone?: string;
  paymentRef?: string;
  note?: string;
  requestId?: string;
}): Promise<{ request: CreditPurchaseRequest; wallet: CreditWallet; profile?: UserProfileRecord }> {
  const res = await apiFetch('/api/credits/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function unlockUnlimitedCreditsWithPassword(password: string): Promise<{
  wallet: CreditWallet;
  adminToken: string;
  adminId: string;
  unlimited: boolean;
}> {
  const res = await apiFetch('/api/auth/unlock-unlimited', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return handleJson(res);
}

export async function adminLogin(
  id: string,
  password: string
): Promise<{
  adminToken: string;
  adminId: string;
  dashboard: AdminDashboardPayload;
}> {
  const res = await apiFetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, password }),
  });
  return handleJson(res);
}

export async function fetchAdminDashboard(adminToken: string): Promise<AdminDashboardPayload> {
  const res = await apiFetch('/api/admin/dashboard', {
    headers: { 'X-Admin-Token': adminToken },
  });
  return handleJson(res);
}

export async function syncFirestoreAdminSnapshot(
  adminToken: string,
  payload: {
    users: Array<{
      uid: string;
      displayName?: string;
      email?: string;
      phone?: string;
      upiOrPaymentName?: string;
      bio?: string;
      unlimited?: boolean;
      suspended?: boolean;
      suspendedUntil?: string;
      suspensionReason?: string;
      tier?: 'Starter' | 'Studio Pro' | 'Enterprise';
      balance?: number;
      lifetimeUsed?: number;
      lifetimeGranted?: number;
      createdAt?: string;
      updatedAt?: string;
    }>;
    requests: CreditPurchaseRequest[];
  }
): Promise<{
  syncedUsers: number;
  syncedRequests: number;
  dashboard: AdminDashboardPayload;
}> {
  const res = await apiFetch('/api/admin/sync-firestore', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': adminToken,
    },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function approveCreditRequestAdmin(
  adminToken: string,
  requestId: string
): Promise<{
  request: CreditPurchaseRequest;
  wallet: CreditWallet;
  dashboard: AdminDashboardPayload;
}> {
  const res = await apiFetch(`/api/admin/requests/${encodeURIComponent(requestId)}/give`, {
    method: 'POST',
    headers: { 'X-Admin-Token': adminToken },
  });
  return handleJson(res);
}

export async function rejectCreditRequestAdmin(
  adminToken: string,
  requestId: string
): Promise<{
  request: CreditPurchaseRequest;
  dashboard: AdminDashboardPayload;
}> {
  const res = await apiFetch(`/api/admin/requests/${encodeURIComponent(requestId)}/reject`, {
    method: 'POST',
    headers: { 'X-Admin-Token': adminToken },
  });
  return handleJson(res);
}

export async function sendDirectCreditsAdmin(
  adminToken: string,
  payload: {
    targetOwnerId?: string;
    targetEmail?: string;
    targetName?: string;
    amount?: number;
    grantUnlimited?: boolean;
    reason: string;
  }
): Promise<{
  wallet: CreditWallet;
  transaction: CreditTransaction;
  dashboard: AdminDashboardPayload;
}> {
  const res = await apiFetch('/api/admin/send-credits', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': adminToken,
    },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function deductCreditsAdmin(
  adminToken: string,
  payload: {
    targetOwnerId?: string;
    targetEmail?: string;
    amount?: number;
    revokeUnlimited?: boolean;
    reason: string;
  }
): Promise<{
  wallet: CreditWallet;
  transaction: CreditTransaction;
  deducted: number;
  dashboard: AdminDashboardPayload;
}> {
  const res = await apiFetch('/api/admin/deduct-credits', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': adminToken,
    },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function suspendUserAccountAdmin(
  adminToken: string,
  ownerId: string,
  payload: { suspendedUntil?: string; reason?: string }
): Promise<{ wallet: CreditWallet; dashboard: AdminDashboardPayload }> {
  const res = await apiFetch(`/api/admin/users/${encodeURIComponent(ownerId)}/suspend`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': adminToken,
    },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function restoreUserAccountAdmin(
  adminToken: string,
  ownerId: string
): Promise<{ wallet: CreditWallet; dashboard: AdminDashboardPayload }> {
  const res = await apiFetch(`/api/admin/users/${encodeURIComponent(ownerId)}/restore`, {
    method: 'POST',
    headers: {
      'X-Admin-Token': adminToken,
    },
  });
  return handleJson(res);
}

export async function deleteUserAccountAdmin(
  adminToken: string,
  ownerId: string
): Promise<{ deleted: boolean; ownerId: string; dashboard: AdminDashboardPayload }> {
  const res = await apiFetch(`/api/admin/users/${encodeURIComponent(ownerId)}`, {
    method: 'DELETE',
    headers: {
      'X-Admin-Token': adminToken,
    },
  });
  return handleJson(res);
}

export async function testAIProvider(provider: AIProviderId): Promise<{
  ok: boolean;
  provider: AIProviderId;
  modelId: string;
  latencyMs: number;
  message: string;
}> {
  const res = await apiFetch('/api/ai/providers/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider }),
  });
  return handleJson(res);
}

export async function fetchTemplates(): Promise<ProjectRecord[]> {
  const res = await apiFetch('/api/templates');
  const data = await handleJson<{ templates: ProjectRecord[] }>(res);
  return data.templates;
}

export async function fetchProjects(): Promise<ProjectRecord[]> {
  const res = await apiFetch('/api/projects');
  const data = await handleJson<{ projects: ProjectRecord[] }>(res);
  return data.projects;
}

export async function fetchProjectById(id: string): Promise<ProjectRecord> {
  const res = await apiFetch(`/api/games/${encodeURIComponent(id)}`);
  const data = await handleJson<{ project: ProjectRecord }>(res);
  return data.project;
}

export async function saveProjectToServer(project: ProjectRecord): Promise<ProjectRecord> {
  const res = await apiFetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  });
  const data = await handleJson<{ project: ProjectRecord }>(res);
  return data.project;
}

export async function deleteProjectFromServer(id: string): Promise<void> {
  const res = await apiFetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await handleJson(res);
}

export async function startGameGeneration(
  prompt: string,
  dimensionHint: 'auto' | '3d' | '2d' = 'auto',
  projectId?: string,
  modelTier: AIModelTier = 'balanced',
  provider: AIProviderId = 'gemini'
): Promise<{
  jobId: string;
  job: GenerationJob;
  project?: ProjectRecord;
  wallet?: CreditWallet;
  creditCost?: number;
}> {
  const res = await apiFetch('/api/games/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, dimensionHint, projectId, modelTier, provider }),
  });
  return handleJson(res);
}

export function subscribeToJob(
  jobId: string,
  onUpdate: (job: GenerationJob) => void,
  onError: (err: string) => void
): () => void {
  let closed = false;
  let terminalEmitted = false;
  let pollTimer: number | null = null;
  let consecutivePollFailures = 0;

  const source = new EventSource(`/api/jobs/${encodeURIComponent(jobId)}/stream`);

  const cleanup = () => {
    closed = true;
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    source.close();
  };

  const deliver = (job: GenerationJob) => {
    if (closed || terminalEmitted) return;
    if (job.status === 'completed' || job.status === 'failed') {
      terminalEmitted = true;
      cleanup();
    }
    onUpdate(job);
  };

  const pollOnce = async () => {
    if (closed || terminalEmitted) return;
    try {
      const res = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) {
        consecutivePollFailures++;
        if (consecutivePollFailures >= 8) {
          cleanup();
          onError(`Lost track of generation job (HTTP ${res.status}).`);
        }
        return;
      }
      consecutivePollFailures = 0;
      const d = (await res.json()) as { job?: GenerationJob };
      if (d.job) {
        deliver(d.job);
      }
    } catch {
      consecutivePollFailures++;
      if (consecutivePollFailures >= 8) {
        cleanup();
        onError('Lost connection to generation server.');
      }
    }
  };

  pollTimer = window.setInterval(() => {
    void pollOnce();
  }, 1500);

  source.onmessage = (ev) => {
    try {
      const job = JSON.parse(ev.data) as GenerationJob;
      deliver(job);
    } catch {
      // ignore malformed SSE chunk
    }
  };

  source.onerror = () => {
    source.close();
    void pollOnce();
  };

  return cleanup;
}

export async function modifyGameWithAI(
  projectId: string,
  prompt: string,
  selectedObjectId?: string,
  provider: AIProviderId = 'gemini',
  modelTier: AIModelTier = 'balanced'
): Promise<{ project: ProjectRecord; summary: string; wallet?: CreditWallet; creditCost?: number }> {
  const res = await apiFetch(`/api/games/${encodeURIComponent(projectId)}/modify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, selectedObjectId, provider, modelTier }),
  });
  return handleJson(res);
}

export async function restoreProjectVersion(
  projectId: string,
  versionId: string
): Promise<ProjectRecord> {
  const res = await apiFetch(
    `/api/projects/${encodeURIComponent(projectId)}/restore/${encodeURIComponent(versionId)}`,
    { method: 'POST' }
  );
  const data = await handleJson<{ project: ProjectRecord }>(res);
  return data.project;
}

export async function runProjectDiagnostics(
  projectId: string
): Promise<{ passed: boolean; diagnostics: RuntimeDiagnostic[] }> {
  const res = await apiFetch(`/api/games/${encodeURIComponent(projectId)}/test`, { method: 'POST' });
  return handleJson(res);
}

export async function repairProjectCode(
  projectId: string,
  errorMessage: string,
  filePath?: string,
  provider: AIProviderId = 'gemini',
  modelTier: AIModelTier = 'coding'
): Promise<{
  project: ProjectRecord;
  repair: {
    diagnosis: string;
    appliedChanges: string[];
    unresolvedIssues: string[];
  };
  wallet?: CreditWallet;
  creditCost?: number;
}> {
  const res = await apiFetch(`/api/games/${encodeURIComponent(projectId)}/repair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ errorMessage, filePath, provider, modelTier }),
  });
  return handleJson(res);
}

export async function searchAssetsCatalog(
  query: string
): Promise<{ results: AssetSearchResult[]; sketchfabLiveStatus: string; imported: AssetSearchResult[] }> {
  const res = await apiFetch(`/api/assets/search?q=${encodeURIComponent(query)}&limit=8`);
  return handleJson(res);
}

export async function hydrateProjectAssets(
  projectId: string
): Promise<{ project: ProjectRecord; hydratedCount: number }> {
  const res = await apiFetch(`/api/games/${encodeURIComponent(projectId)}/hydrate-assets`, {
    method: 'POST',
  });
  return handleJson(res);
}

export async function importAssetToWorkspace(payload: {
  provider: 'sketchfab' | 'blender_upload' | 'procedural';
  assetId: string;
  name: string;
  license?: string;
  author?: string;
  dataBase64?: string;
  fileName?: string;
}): Promise<{ asset: AssetSearchResult; wallet?: CreditWallet }> {
  const res = await apiFetch('/api/assets/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function fetchApiIntegrations(): Promise<{
  integrations: ApiIntegrationRecord[];
  serverEnvStatus: Record<string, boolean>;
}> {
  const res = await apiFetch('/api/integrations');
  return handleJson(res);
}

export async function createApiIntegration(payload: {
  name: string;
  category: ApiIntegrationCategory;
  endpointUrl: string;
  method?: 'GET' | 'POST';
  authEnvVarName?: string;
  sampleBody?: string;
  description?: string;
}): Promise<{ integration: ApiIntegrationRecord }> {
  const res = await apiFetch('/api/integrations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJson(res);
}

export async function deleteApiIntegrationFromServer(id: string): Promise<{ deleted: boolean }> {
  const res = await apiFetch(`/api/integrations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return handleJson(res);
}

export async function proxyApiIntegration(
  id: string,
  payload?: Record<string, unknown>
): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  integrationId: string;
  data: unknown;
}> {
  const res = await apiFetch(`/api/integrations/${encodeURIComponent(id)}/proxy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ? { payload } : {}),
  });
  return handleJson(res);
}

