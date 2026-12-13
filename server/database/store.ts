import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  ApiIntegrationRecord,
  AssetSearchResult,
  CreditPurchaseRequest,
  CreditWallet,
  UserProfileRecord,
  ProjectRecord,
} from '../../src/types/game.ts';

function resolveWritableDataDir(): string {
  const explicit = process.env.GAMEFORGE_DATA_DIR?.trim();
  if (explicit) return path.resolve(explicit);

  const isServerless = Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_URL ||
      process.env.NOW_REGION ||
      process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  if (isServerless) {
    return path.join(os.tmpdir(), 'aura-ai-data');
  }

  const localDir = path.resolve(process.cwd(), '.gameforge-data');
  try {
    if (!fs.existsSync(localDir)) {
      fs.mkdirSync(localDir, { recursive: true });
    }
    fs.accessSync(localDir, fs.constants.W_OK);
    return localDir;
  } catch {
    return path.join(os.tmpdir(), 'aura-ai-data');
  }
}

const DATA_DIR = resolveWritableDataDir();
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');
const ASSETS_DIR = path.join(DATA_DIR, 'uploaded-assets');
const ASSETS_META_FILE = path.join(DATA_DIR, 'assets.json');
const CREDITS_FILE = path.join(DATA_DIR, 'credits.json');
const CREDIT_REQUESTS_FILE = path.join(DATA_DIR, 'credit-requests.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const INTEGRATIONS_FILE = path.join(DATA_DIR, 'integrations.json');

export function getDataDir(): string {
  ensureStorageDirs();
  return DATA_DIR;
}

function ensureStorageDirs() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(ASSETS_DIR)) {
    fs.mkdirSync(ASSETS_DIR, { recursive: true });
  }
  if (!fs.existsSync(PROJECTS_FILE)) {
    fs.writeFileSync(PROJECTS_FILE, '[]', 'utf-8');
  }
  if (!fs.existsSync(ASSETS_META_FILE)) {
    fs.writeFileSync(ASSETS_META_FILE, '[]', 'utf-8');
  }
  if (!fs.existsSync(CREDITS_FILE)) {
    fs.writeFileSync(CREDITS_FILE, '{}', 'utf-8');
  }
  if (!fs.existsSync(CREDIT_REQUESTS_FILE)) {
    fs.writeFileSync(CREDIT_REQUESTS_FILE, '[]', 'utf-8');
  }
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, '{}', 'utf-8');
  }
  if (!fs.existsSync(INTEGRATIONS_FILE)) {
    fs.writeFileSync(INTEGRATIONS_FILE, '[]', 'utf-8');
  }
}

export interface StorageStatus {
  mode: 'supabase' | 'local_json';
  supabaseConfigured: boolean;
  supabaseSchemaMissing: boolean;
}

let supabaseSchemaAvailable: boolean | null = null;

function isSupabaseEnvReady(): boolean {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(
    url &&
      key &&
      url.startsWith('http') &&
      !url.includes('MY_SUPABASE') &&
      !key.includes('MY_SUPABASE')
  );
}

export function getStorageStatus(): StorageStatus {
  const supabaseConfigured = isSupabaseEnvReady();
  const supabaseSchemaMissing = supabaseConfigured && supabaseSchemaAvailable === false;
  return {
    mode: supabaseConfigured && supabaseSchemaAvailable !== false ? 'supabase' : 'local_json',
    supabaseConfigured,
    supabaseSchemaMissing,
  };
}

function isMissingTableError(status: number, body: string): boolean {
  return status === 404 && (body.includes('PGRST205') || body.includes('Could not find the table'));
}

async function supabaseFetch(endpoint: string, init: RequestInit = {}) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('Supabase credentials are not configured.');
  }
  const response = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${endpoint}`, {
    ...init,
    signal: init.signal || AbortSignal.timeout(4000),
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  });
  if (!response.ok) {
    const body = await response.text();
    if (isMissingTableError(response.status, body)) {
      supabaseSchemaAvailable = false;
      const err = new Error('SUPABASE_SCHEMA_MISSING');
      throw err;
    }
    throw new Error(`Supabase error (${response.status}): ${body}`);
  }
  supabaseSchemaAvailable = true;
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

export async function listProjects(ownerId = 'workspace-user'): Promise<ProjectRecord[]> {
  ensureStorageDirs();
  if (isSupabaseEnvReady() && supabaseSchemaAvailable !== false) {
    try {
      const rows = await supabaseFetch(
        `projects?owner_id=eq.${encodeURIComponent(ownerId)}&order=updated_at.desc`
      );
      if (Array.isArray(rows)) {
        return rows.map((r: { payload: ProjectRecord }) => r.payload);
      }
    } catch (err) {
      if ((err as Error).message !== 'SUPABASE_SCHEMA_MISSING') {
        supabaseSchemaAvailable = false;
      }
    }
  }
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, 'utf-8');
    const all: ProjectRecord[] = JSON.parse(raw);
    return all
      .filter((p) => p.ownerId === ownerId || p.ownerId === 'workspace-user' || ownerId === 'workspace-user')
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch {
    return [];
  }
}

export function listAllProjectsRaw(): ProjectRecord[] {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, 'utf-8');
    const all = JSON.parse(raw) as ProjectRecord[];
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

export async function getProjectById(id: string): Promise<ProjectRecord | null> {
  const projects = await listProjects();
  return projects.find((p) => p.id === id) || null;
}

export async function saveProject(project: ProjectRecord): Promise<ProjectRecord> {
  ensureStorageDirs();
  if (isSupabaseEnvReady() && supabaseSchemaAvailable !== false) {
    try {
      await supabaseFetch('projects', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          id: project.id,
          owner_id: project.ownerId,
          title: project.title,
          dimension: project.dimension,
          payload: project,
          updated_at: project.updatedAt,
        }),
      });
    } catch (err) {
      if ((err as Error).message !== 'SUPABASE_SCHEMA_MISSING') {
        supabaseSchemaAvailable = false;
      }
    }
  }

  let all: ProjectRecord[] = [];
  try {
    all = JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf-8')) as ProjectRecord[];
    if (!Array.isArray(all)) all = [];
  } catch {
    all = [];
  }
  const idx = all.findIndex((p) => p.id === project.id);
  if (idx >= 0) {
    all[idx] = project;
  } else {
    all.unshift(project);
  }
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(all, null, 2), 'utf-8');
  return project;
}

export async function deleteProject(id: string): Promise<boolean> {
  ensureStorageDirs();
  if (isSupabaseEnvReady() && supabaseSchemaAvailable !== false) {
    try {
      await supabaseFetch(`projects?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch (err) {
      if ((err as Error).message !== 'SUPABASE_SCHEMA_MISSING') {
        supabaseSchemaAvailable = false;
      }
    }
  }
  let all: ProjectRecord[] = [];
  try {
    all = JSON.parse(fs.readFileSync(PROJECTS_FILE, 'utf-8')) as ProjectRecord[];
    if (!Array.isArray(all)) all = [];
  } catch {
    all = [];
  }
  const next = all.filter((p) => p.id !== id);
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(next, null, 2), 'utf-8');
  return next.length !== all.length;
}

export function saveUploadedAssetBinary(safeFileName: string, buffer: Buffer): string {
  ensureStorageDirs();
  const baseName = path.basename(safeFileName);
  const target = path.resolve(ASSETS_DIR, baseName);
  if (!target.startsWith(ASSETS_DIR + path.sep)) {
    throw new Error('Invalid asset path.');
  }
  fs.writeFileSync(target, buffer);
  return `/api/assets/files/${encodeURIComponent(baseName)}`;
}

export function getUploadedAssetPath(fileName: string): string | null {
  ensureStorageDirs();
  const safe = path.basename(fileName);
  const target = path.resolve(ASSETS_DIR, safe);
  if (!target.startsWith(ASSETS_DIR + path.sep) || !fs.existsSync(target)) return null;
  return target;
}

export function saveAssetMetadata(asset: AssetSearchResult): AssetSearchResult {
  ensureStorageDirs();
  let list: AssetSearchResult[] = [];
  try {
    list = JSON.parse(fs.readFileSync(ASSETS_META_FILE, 'utf-8')) as AssetSearchResult[];
    if (!Array.isArray(list)) list = [];
  } catch {
    list = [];
  }
  const idx = list.findIndex((a) => a.id === asset.id && a.provider === asset.provider);
  if (idx >= 0) list[idx] = asset;
  else list.unshift(asset);
  fs.writeFileSync(ASSETS_META_FILE, JSON.stringify(list, null, 2), 'utf-8');
  return asset;
}

export function listImportedAssets(): AssetSearchResult[] {
  ensureStorageDirs();
  try {
    return JSON.parse(fs.readFileSync(ASSETS_META_FILE, 'utf-8'));
  } catch {
    return [];
  }
}

export function loadCreditWalletRecord(ownerId = 'workspace-user'): CreditWallet | null {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(CREDITS_FILE, 'utf-8');
    const map = JSON.parse(raw) as Record<string, CreditWallet>;
    return map[ownerId] || null;
  } catch {
    return null;
  }
}

export function saveCreditWalletRecord(wallet: CreditWallet): CreditWallet {
  ensureStorageDirs();
  let map: Record<string, CreditWallet> = {};
  try {
    map = JSON.parse(fs.readFileSync(CREDITS_FILE, 'utf-8')) as Record<string, CreditWallet>;
  } catch {
    map = {};
  }
  map[wallet.ownerId] = wallet;
  fs.writeFileSync(CREDITS_FILE, JSON.stringify(map, null, 2), 'utf-8');
  return wallet;
}

export function listAllCreditWallets(): CreditWallet[] {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(CREDITS_FILE, 'utf-8');
    const map = JSON.parse(raw) as Record<string, CreditWallet>;
    return Object.values(map).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  } catch {
    return [];
  }
}

export function listCreditRequests(): CreditPurchaseRequest[] {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(CREDIT_REQUESTS_FILE, 'utf-8');
    const list = JSON.parse(raw) as CreditPurchaseRequest[];
    return list.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}

export function getCreditRequestById(requestId: string): CreditPurchaseRequest | null {
  const all = listCreditRequests();
  return all.find((r) => r.id === requestId) || null;
}

export function saveCreditRequest(request: CreditPurchaseRequest): CreditPurchaseRequest {
  ensureStorageDirs();
  const list = listCreditRequests();
  const idx = list.findIndex((r) => r.id === request.id);
  if (idx >= 0) {
    list[idx] = request;
  } else {
    list.unshift(request);
  }
  fs.writeFileSync(CREDIT_REQUESTS_FILE, JSON.stringify(list.slice(0, 200), null, 2), 'utf-8');
  return request;
}

export function loadUserProfileRecord(ownerId = 'workspace-user'): UserProfileRecord | null {
  ensureStorageDirs();
  try {
    const map = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8')) as Record<string, UserProfileRecord>;
    return map[ownerId] || null;
  } catch {
    return null;
  }
}

export function saveUserProfileRecord(profile: UserProfileRecord): UserProfileRecord {
  ensureStorageDirs();
  let map: Record<string, UserProfileRecord> = {};
  try {
    map = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8')) as Record<string, UserProfileRecord>;
  } catch {
    map = {};
  }
  map[profile.ownerId] = profile;
  fs.writeFileSync(USERS_FILE, JSON.stringify(map, null, 2), 'utf-8');
  return profile;
}

export function listAllUserProfiles(): Record<string, UserProfileRecord> {
  ensureStorageDirs();
  try {
    return JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8')) as Record<string, UserProfileRecord>;
  } catch {
    return {};
  }
}

export function deleteCreditWalletRecord(ownerId: string): boolean {
  ensureStorageDirs();
  try {
    const map = JSON.parse(fs.readFileSync(CREDITS_FILE, 'utf-8')) as Record<string, CreditWallet>;
    if (!(ownerId in map)) return false;
    delete map[ownerId];
    fs.writeFileSync(CREDITS_FILE, JSON.stringify(map, null, 2), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

export function deleteUserProfileRecord(ownerId: string): boolean {
  ensureStorageDirs();
  try {
    const map = JSON.parse(fs.readFileSync(USERS_FILE, 'utf-8')) as Record<string, UserProfileRecord>;
    if (!(ownerId in map)) return false;
    delete map[ownerId];
    fs.writeFileSync(USERS_FILE, JSON.stringify(map, null, 2), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

export function deletePurchaseRequestsByUser(ownerId: string): number {
  ensureStorageDirs();
  const list = listCreditRequests();
  const next = list.filter((r) => r.requesterId !== ownerId);
  if (next.length !== list.length) {
    fs.writeFileSync(CREDIT_REQUESTS_FILE, JSON.stringify(next, null, 2), 'utf-8');
  }
  return list.length - next.length;
}

const BUILTIN_INTEGRATIONS: ApiIntegrationRecord[] = [
  {
    id: 'builtin_open_meteo_mumbai',
    name: 'Open-Meteo Live Weather Sync (Mumbai)',
    category: 'weather',
    endpointUrl:
      'https://api.open-meteo.com/v1/forecast?latitude=19.0760&longitude=72.8777&current=temperature_2m,rain,weather_code,wind_speed_10m',
    method: 'GET',
    description: 'Fetches real-time weather conditions and syncs rain, fog, and clear sky lighting into the active 3D world.',
    enabled: true,
    builtin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export function listApiIntegrations(): ApiIntegrationRecord[] {
  ensureStorageDirs();
  let custom: ApiIntegrationRecord[] = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(INTEGRATIONS_FILE, 'utf-8')) as ApiIntegrationRecord[];
    if (Array.isArray(parsed)) custom = parsed;
  } catch {
    custom = [];
  }
  const merged = [...BUILTIN_INTEGRATIONS, ...custom];
  return merged.map((item) => ({
    ...item,
    authConfigured: item.authEnvVarName ? Boolean(process.env[item.authEnvVarName]?.trim()) : true,
  }));
}

export function saveApiIntegration(record: ApiIntegrationRecord): ApiIntegrationRecord {
  ensureStorageDirs();
  let custom: ApiIntegrationRecord[] = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(INTEGRATIONS_FILE, 'utf-8')) as ApiIntegrationRecord[];
    if (Array.isArray(parsed)) custom = parsed;
  } catch {
    custom = [];
  }
  const idx = custom.findIndex((i) => i.id === record.id);
  if (idx >= 0) {
    custom[idx] = record;
  } else {
    custom.unshift(record);
  }
  fs.writeFileSync(INTEGRATIONS_FILE, JSON.stringify(custom, null, 2), 'utf-8');
  return {
    ...record,
    authConfigured: record.authEnvVarName ? Boolean(process.env[record.authEnvVarName]?.trim()) : true,
  };
}

export function deleteApiIntegration(id: string): boolean {
  ensureStorageDirs();
  if (BUILTIN_INTEGRATIONS.some((b) => b.id === id)) {
    return false;
  }
  let custom: ApiIntegrationRecord[] = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(INTEGRATIONS_FILE, 'utf-8')) as ApiIntegrationRecord[];
    if (Array.isArray(parsed)) custom = parsed;
  } catch {
    custom = [];
  }
  const next = custom.filter((i) => i.id !== id);
  fs.writeFileSync(INTEGRATIONS_FILE, JSON.stringify(next, null, 2), 'utf-8');
  return next.length !== custom.length;
}
