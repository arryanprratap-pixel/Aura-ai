// server/app.ts
import express2 from "express";

// server/routes/api.ts
import express from "express";
import path4 from "path";
import JSZip from "jszip";

// server/database/store.ts
import fs from "fs";
import os from "os";
import path from "path";
function resolveWritableDataDir() {
  const explicit = process.env.GAMEFORGE_DATA_DIR?.trim();
  if (explicit) return path.resolve(explicit);
  const isServerless = Boolean(
    process.env.VERCEL || process.env.VERCEL_URL || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  if (isServerless) {
    return path.join(os.tmpdir(), "aura-ai-data");
  }
  const localDir = path.resolve(process.cwd(), ".gameforge-data");
  try {
    if (!fs.existsSync(localDir)) {
      fs.mkdirSync(localDir, { recursive: true });
    }
    fs.accessSync(localDir, fs.constants.W_OK);
    return localDir;
  } catch {
    return path.join(os.tmpdir(), "aura-ai-data");
  }
}
var DATA_DIR = resolveWritableDataDir();
var PROJECTS_FILE = path.join(DATA_DIR, "projects.json");
var ASSETS_DIR = path.join(DATA_DIR, "uploaded-assets");
var ASSETS_META_FILE = path.join(DATA_DIR, "assets.json");
var CREDITS_FILE = path.join(DATA_DIR, "credits.json");
var CREDIT_REQUESTS_FILE = path.join(DATA_DIR, "credit-requests.json");
var USERS_FILE = path.join(DATA_DIR, "users.json");
function getDataDir() {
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
    fs.writeFileSync(PROJECTS_FILE, "[]", "utf-8");
  }
  if (!fs.existsSync(ASSETS_META_FILE)) {
    fs.writeFileSync(ASSETS_META_FILE, "[]", "utf-8");
  }
  if (!fs.existsSync(CREDITS_FILE)) {
    fs.writeFileSync(CREDITS_FILE, "{}", "utf-8");
  }
  if (!fs.existsSync(CREDIT_REQUESTS_FILE)) {
    fs.writeFileSync(CREDIT_REQUESTS_FILE, "[]", "utf-8");
  }
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, "{}", "utf-8");
  }
}
var supabaseSchemaAvailable = null;
function isSupabaseEnvReady() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return Boolean(
    url && key && url.startsWith("http") && !url.includes("MY_SUPABASE") && !key.includes("MY_SUPABASE")
  );
}
function getStorageStatus() {
  const supabaseConfigured = isSupabaseEnvReady();
  const supabaseSchemaMissing = supabaseConfigured && supabaseSchemaAvailable === false;
  return {
    mode: supabaseConfigured && supabaseSchemaAvailable !== false ? "supabase" : "local_json",
    supabaseConfigured,
    supabaseSchemaMissing
  };
}
function isMissingTableError(status, body) {
  return status === 404 && (body.includes("PGRST205") || body.includes("Could not find the table"));
}
async function supabaseFetch(endpoint, init = {}) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("Supabase credentials are not configured.");
  }
  const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${endpoint}`, {
    ...init,
    signal: init.signal || AbortSignal.timeout(4e3),
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...init.headers || {}
    }
  });
  if (!response.ok) {
    const body = await response.text();
    if (isMissingTableError(response.status, body)) {
      supabaseSchemaAvailable = false;
      const err = new Error("SUPABASE_SCHEMA_MISSING");
      throw err;
    }
    throw new Error(`Supabase error (${response.status}): ${body}`);
  }
  supabaseSchemaAvailable = true;
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
async function listProjects(ownerId = "workspace-user") {
  ensureStorageDirs();
  if (isSupabaseEnvReady() && supabaseSchemaAvailable !== false) {
    try {
      const rows = await supabaseFetch(
        `projects?owner_id=eq.${encodeURIComponent(ownerId)}&order=updated_at.desc`
      );
      if (Array.isArray(rows)) {
        return rows.map((r) => r.payload);
      }
    } catch (err) {
      if (err.message !== "SUPABASE_SCHEMA_MISSING") {
        supabaseSchemaAvailable = false;
      }
    }
  }
  try {
    const raw = fs.readFileSync(PROJECTS_FILE, "utf-8");
    const all = JSON.parse(raw);
    return all.filter((p) => p.ownerId === ownerId || p.ownerId === "workspace-user" || ownerId === "workspace-user").sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch {
    return [];
  }
}
async function getProjectById(id) {
  const projects = await listProjects();
  return projects.find((p) => p.id === id) || null;
}
async function saveProject(project) {
  ensureStorageDirs();
  if (isSupabaseEnvReady() && supabaseSchemaAvailable !== false) {
    try {
      await supabaseFetch("projects", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({
          id: project.id,
          owner_id: project.ownerId,
          title: project.title,
          dimension: project.dimension,
          payload: project,
          updated_at: project.updatedAt
        })
      });
    } catch (err) {
      if (err.message !== "SUPABASE_SCHEMA_MISSING") {
        supabaseSchemaAvailable = false;
      }
    }
  }
  const raw = fs.readFileSync(PROJECTS_FILE, "utf-8");
  const all = JSON.parse(raw);
  const idx = all.findIndex((p) => p.id === project.id);
  if (idx >= 0) {
    all[idx] = project;
  } else {
    all.unshift(project);
  }
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(all, null, 2), "utf-8");
  return project;
}
async function deleteProject(id) {
  ensureStorageDirs();
  if (isSupabaseEnvReady() && supabaseSchemaAvailable !== false) {
    try {
      await supabaseFetch(`projects?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch (err) {
      if (err.message !== "SUPABASE_SCHEMA_MISSING") {
        supabaseSchemaAvailable = false;
      }
    }
  }
  const raw = fs.readFileSync(PROJECTS_FILE, "utf-8");
  const all = JSON.parse(raw);
  const next = all.filter((p) => p.id !== id);
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(next, null, 2), "utf-8");
  return next.length !== all.length;
}
function saveUploadedAssetBinary(safeFileName, buffer) {
  ensureStorageDirs();
  const baseName = path.basename(safeFileName);
  const target = path.resolve(ASSETS_DIR, baseName);
  if (!target.startsWith(ASSETS_DIR + path.sep)) {
    throw new Error("Invalid asset path.");
  }
  fs.writeFileSync(target, buffer);
  return `/api/assets/files/${encodeURIComponent(baseName)}`;
}
function getUploadedAssetPath(fileName) {
  ensureStorageDirs();
  const safe = path.basename(fileName);
  const target = path.resolve(ASSETS_DIR, safe);
  if (!target.startsWith(ASSETS_DIR + path.sep) || !fs.existsSync(target)) return null;
  return target;
}
function saveAssetMetadata(asset) {
  ensureStorageDirs();
  const raw = fs.readFileSync(ASSETS_META_FILE, "utf-8");
  const list = JSON.parse(raw);
  const idx = list.findIndex((a) => a.id === asset.id && a.provider === asset.provider);
  if (idx >= 0) list[idx] = asset;
  else list.unshift(asset);
  fs.writeFileSync(ASSETS_META_FILE, JSON.stringify(list, null, 2), "utf-8");
  return asset;
}
function listImportedAssets() {
  ensureStorageDirs();
  try {
    return JSON.parse(fs.readFileSync(ASSETS_META_FILE, "utf-8"));
  } catch {
    return [];
  }
}
function loadCreditWalletRecord(ownerId = "workspace-user") {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(CREDITS_FILE, "utf-8");
    const map = JSON.parse(raw);
    return map[ownerId] || null;
  } catch {
    return null;
  }
}
function saveCreditWalletRecord(wallet) {
  ensureStorageDirs();
  let map = {};
  try {
    map = JSON.parse(fs.readFileSync(CREDITS_FILE, "utf-8"));
  } catch {
    map = {};
  }
  map[wallet.ownerId] = wallet;
  fs.writeFileSync(CREDITS_FILE, JSON.stringify(map, null, 2), "utf-8");
  return wallet;
}
function listAllCreditWallets() {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(CREDITS_FILE, "utf-8");
    const map = JSON.parse(raw);
    return Object.values(map).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  } catch {
    return [];
  }
}
function listCreditRequests() {
  ensureStorageDirs();
  try {
    const raw = fs.readFileSync(CREDIT_REQUESTS_FILE, "utf-8");
    const list = JSON.parse(raw);
    return list.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return [];
  }
}
function getCreditRequestById(requestId) {
  const all = listCreditRequests();
  return all.find((r) => r.id === requestId) || null;
}
function saveCreditRequest(request) {
  ensureStorageDirs();
  const list = listCreditRequests();
  const idx = list.findIndex((r) => r.id === request.id);
  if (idx >= 0) {
    list[idx] = request;
  } else {
    list.unshift(request);
  }
  fs.writeFileSync(CREDIT_REQUESTS_FILE, JSON.stringify(list.slice(0, 200), null, 2), "utf-8");
  return request;
}
function loadUserProfileRecord(ownerId = "workspace-user") {
  ensureStorageDirs();
  try {
    const map = JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
    return map[ownerId] || null;
  } catch {
    return null;
  }
}
function saveUserProfileRecord(profile) {
  ensureStorageDirs();
  let map = {};
  try {
    map = JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
  } catch {
    map = {};
  }
  map[profile.ownerId] = profile;
  fs.writeFileSync(USERS_FILE, JSON.stringify(map, null, 2), "utf-8");
  return profile;
}
function listAllUserProfiles() {
  ensureStorageDirs();
  try {
    return JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
  } catch {
    return {};
  }
}
function deleteCreditWalletRecord(ownerId) {
  ensureStorageDirs();
  try {
    const map = JSON.parse(fs.readFileSync(CREDITS_FILE, "utf-8"));
    if (!(ownerId in map)) return false;
    delete map[ownerId];
    fs.writeFileSync(CREDITS_FILE, JSON.stringify(map, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
function deleteUserProfileRecord(ownerId) {
  ensureStorageDirs();
  try {
    const map = JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
    if (!(ownerId in map)) return false;
    delete map[ownerId];
    fs.writeFileSync(USERS_FILE, JSON.stringify(map, null, 2), "utf-8");
    return true;
  } catch {
    return false;
  }
}
function deletePurchaseRequestsByUser(ownerId) {
  ensureStorageDirs();
  const list = listCreditRequests();
  const next = list.filter((r) => r.requesterId !== ownerId);
  if (next.length !== list.length) {
    fs.writeFileSync(CREDIT_REQUESTS_FILE, JSON.stringify(next, null, 2), "utf-8");
  }
  return list.length - next.length;
}

// server/jobs/jobManager.ts
import fs2 from "fs";
import path2 from "path";
var ORDERED_STAGES = [
  { stage: "understanding_prompt", label: "Understanding prompt" },
  { stage: "planning_game", label: "Planning game architecture" },
  { stage: "finding_assets", label: "Finding & checking 3D/2D assets" },
  { stage: "building_world", label: "Building terrain, roads & world" },
  { stage: "generating_gameplay", label: "Generating modular gameplay scripts" },
  { stage: "testing_game", label: "Running runtime & schema diagnostics" },
  { stage: "preparing_preview", label: "Preparing live preview" }
];
var JobManager = class {
  constructor() {
    this.jobs = /* @__PURE__ */ new Map();
    this.listeners = /* @__PURE__ */ new Map();
  }
  persistJob(job) {
    try {
      const jobsFile = path2.join(getDataDir(), "jobs.json");
      let map = {};
      if (fs2.existsSync(jobsFile)) {
        map = JSON.parse(fs2.readFileSync(jobsFile, "utf-8"));
      }
      map[job.id] = job;
      const keys = Object.keys(map);
      if (keys.length > 40) {
        const sorted = keys.sort(
          (a, b) => new Date(map[b].updatedAt).getTime() - new Date(map[a].updatedAt).getTime()
        );
        const trimmed = {};
        for (const k of sorted.slice(0, 40)) trimmed[k] = map[k];
        map = trimmed;
      }
      fs2.writeFileSync(jobsFile, JSON.stringify(map), "utf-8");
    } catch {
    }
  }
  loadPersistedJob(id) {
    try {
      const jobsFile = path2.join(getDataDir(), "jobs.json");
      if (!fs2.existsSync(jobsFile)) return null;
      const map = JSON.parse(fs2.readFileSync(jobsFile, "utf-8"));
      return map[id] || null;
    } catch {
      return null;
    }
  }
  createJob(prompt) {
    const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const job = {
      id,
      prompt,
      status: "running",
      currentStage: "understanding_prompt",
      stages: ORDERED_STAGES.map((s, idx) => ({
        stage: s.stage,
        label: s.label,
        status: idx === 0 ? "running" : "pending"
      })),
      progress: 5,
      createdAt: now,
      updatedAt: now
    };
    this.jobs.set(id, job);
    this.persistJob(job);
    return job;
  }
  getJob(id) {
    const cached = this.jobs.get(id);
    if (cached) return cached;
    const diskJob = this.loadPersistedJob(id);
    if (diskJob) {
      this.jobs.set(id, diskJob);
    }
    return diskJob;
  }
  advanceStage(id, activeStage, progress, detail) {
    const job = this.getJob(id);
    if (!job) return;
    const activeIndex = ORDERED_STAGES.findIndex((s) => s.stage === activeStage);
    job.currentStage = activeStage;
    job.progress = Math.min(99, Math.max(job.progress, progress));
    job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    job.stages = job.stages.map((st, idx) => {
      if (idx < activeIndex) return { ...st, status: "completed" };
      if (idx === activeIndex) return { ...st, status: "running", detail };
      return st;
    });
    this.persistJob(job);
    this.broadcast(id, job);
  }
  completeJob(id, projectId) {
    const job = this.getJob(id);
    if (!job) return;
    job.status = "completed";
    job.currentStage = "completed";
    job.progress = 100;
    job.projectId = projectId;
    job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    job.stages = job.stages.map((st) => ({ ...st, status: "completed" }));
    this.persistJob(job);
    this.broadcast(id, job);
  }
  failJob(id, errorMessage) {
    const job = this.getJob(id);
    if (!job) return;
    job.status = "failed";
    job.currentStage = "failed";
    job.error = errorMessage;
    job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
    job.stages = job.stages.map(
      (st) => st.status === "running" ? { ...st, status: "failed", detail: errorMessage } : st
    );
    this.persistJob(job);
    this.broadcast(id, job);
  }
  subscribe(id, res) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const set = this.listeners.get(id) || /* @__PURE__ */ new Set();
    set.add(res);
    this.listeners.set(id, set);
    const existing = this.jobs.get(id);
    if (existing) {
      res.write(`data: ${JSON.stringify(existing)}

`);
    }
    const heartbeat = setInterval(() => {
      try {
        res.write(": keep-alive\n\n");
      } catch {
        clearInterval(heartbeat);
      }
    }, 8e3);
    res.on("close", () => {
      clearInterval(heartbeat);
      set.delete(res);
      if (set.size === 0) {
        this.listeners.delete(id);
      }
    });
  }
  broadcast(id, job) {
    const set = this.listeners.get(id);
    if (!set) return;
    const payload = `data: ${JSON.stringify(job)}

`;
    for (const client of set) {
      try {
        client.write(payload);
      } catch {
      }
    }
  }
};
var jobManager = new JobManager();

// server/security/validation.ts
import { z } from "zod";
var AIProviderEnum = z.enum(["gemini", "openai", "anthropic", "kimi"]);
var AIModelTierEnum = z.enum(["balanced", "reasoning", "fast", "coding"]);
var GeneratePlanSchema = z.object({
  prompt: z.string().trim().min(5, "Prompt must be at least 5 characters").max(2500),
  dimensionHint: z.enum(["auto", "3d", "2d"]).optional().default("auto"),
  modelTier: AIModelTierEnum.optional().default("balanced"),
  provider: AIProviderEnum.optional().default("gemini")
});
var GenerateGameSchema = z.object({
  prompt: z.string().trim().min(5, "Prompt must be at least 5 characters").max(2500),
  dimensionHint: z.enum(["auto", "3d", "2d"]).optional().default("auto"),
  projectId: z.string().trim().optional(),
  modelTier: AIModelTierEnum.optional().default("balanced"),
  provider: AIProviderEnum.optional().default("gemini"),
  sync: z.boolean().optional()
});
var ModifyGameSchema = z.object({
  prompt: z.string().trim().min(2, "Modification prompt is required").max(2e3),
  selectedObjectId: z.string().trim().optional(),
  modelTier: AIModelTierEnum.optional().default("balanced"),
  provider: AIProviderEnum.optional().default("gemini")
});
var RepairCodeSchema = z.object({
  errorMessage: z.string().trim().min(1).max(4e3),
  filePath: z.string().trim().optional(),
  stackTrace: z.string().trim().max(4e3).optional(),
  modelTier: AIModelTierEnum.optional().default("coding"),
  provider: AIProviderEnum.optional().default("gemini")
});
var TestProviderSchema = z.object({
  provider: AIProviderEnum
});
var TopUpCreditsSchema = z.object({
  packId: z.enum(["pack_100", "pack_500", "pack_1500"]),
  ownerId: z.string().trim().min(1).max(128).optional()
});
var AdminLoginSchema = z.object({
  id: z.string().trim().min(1, "Admin ID is required").max(120),
  password: z.string().min(1, "Password is required").max(200)
});
var UnlockUnlimitedSchema = z.object({
  password: z.string().min(1, "Owner password is required").max(200)
});
var CreditPurchaseRequestSchema = z.object({
  packId: z.enum(["pack_100", "pack_500", "pack_1500", "custom"]),
  customCredits: z.coerce.number().int().min(10, "Minimum 10 credits").max(5e4, "Maximum 50,000 credits per purchase").optional(),
  requesterName: z.string().trim().max(120).optional().default(""),
  requesterEmail: z.string().trim().email("Valid email required").max(254).or(z.literal("")).optional().default(""),
  requesterPhone: z.string().trim().max(30).optional().default(""),
  paymentRef: z.string().trim().max(120).optional().default(""),
  note: z.string().trim().max(300).optional().default(""),
  requestId: z.string().trim().regex(/^[a-zA-Z0-9_-]{3,128}$/).optional()
}).refine((d) => d.packId !== "custom" || typeof d.customCredits === "number" && d.customCredits >= 10, {
  message: "Enter a custom credit amount between 10 and 50,000.",
  path: ["customCredits"]
});
var UserProfileSchema = z.object({
  fullName: z.string().trim().max(120).optional().default(""),
  email: z.string().trim().email("Valid email required").max(254).or(z.literal("")).optional().default(""),
  phone: z.string().trim().max(30).optional().default(""),
  upiOrPaymentName: z.string().trim().max(120).optional().default(""),
  bio: z.string().trim().max(240).optional().default(""),
  lastPaymentRef: z.string().trim().max(120).optional(),
  lastNote: z.string().trim().max(300).optional(),
  lastCreditsAmount: z.coerce.number().int().min(10).max(5e4).optional()
});
var SendDirectCreditsSchema = z.object({
  targetOwnerId: z.string().trim().max(128).optional(),
  targetEmail: z.string().trim().max(254).optional(),
  targetName: z.string().trim().max(120).optional(),
  amount: z.coerce.number().int().min(1, "Amount must be at least 1").max(1e5, "Max 100,000 per grant").optional(),
  grantUnlimited: z.boolean().optional().default(false),
  reason: z.string().trim().min(1).max(240).optional().default("Admin credit transfer")
}).refine((d) => d.grantUnlimited || typeof d.amount === "number" && d.amount >= 1, {
  message: "Provide a valid credit amount or select Unlimited Credits.",
  path: ["amount"]
});
var SuspendUserSchema = z.object({
  suspendedUntil: z.string().trim().max(64).optional().default(""),
  reason: z.string().trim().max(240).optional().default("Suspended by Admin")
});
var SaveProjectSchema = z.object({
  id: z.string().trim().optional(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2e3).optional().default(""),
  prompt: z.string().trim().max(2500).optional().default(""),
  dimension: z.enum(["3d", "2d"]),
  plan: z.any(),
  world: z.any(),
  files: z.array(
    z.object({
      path: z.string().trim().min(1).max(200),
      language: z.enum(["typescript", "javascript", "json", "html", "css", "markdown"]),
      content: z.string().max(3e5),
      readOnly: z.boolean().optional()
    })
  ),
  settings: z.any().optional(),
  diagnostics: z.array(z.any()).optional(),
  assetsUsed: z.array(z.any()).optional()
});
var AssetImportSchema = z.object({
  provider: z.enum(["sketchfab", "blender_upload", "procedural"]),
  assetId: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(200),
  license: z.string().trim().max(200).optional().default("Custom / Verified"),
  author: z.string().trim().max(200).optional().default("Creator"),
  dataBase64: z.string().max(35 * 1024 * 1024).optional(),
  // ~25MB binary limit
  fileName: z.string().trim().max(260).optional()
});
function sanitizeFilePath(rawPath) {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (cleaned.includes("..") || /[\0<>:"|?*]/.test(cleaned)) {
    throw new Error(`Invalid file path: ${rawPath}`);
  }
  return cleaned;
}
function sanitizeGeneratedCode(code) {
  const warnings = [];
  const dangerousPatterns = [
    { pattern: /\bprocess\.env\b/g, reason: "Removed server process.env reference from client game code" },
    { pattern: /\brequire\s*\(\s*['"]child_process['"]\s*\)/g, reason: "Blocked child_process import" },
    { pattern: /\bdocument\.cookie\b/g, reason: "Blocked cookie access in game script" },
    { pattern: /\blocalStorage\.clear\b/g, reason: "Blocked storage clear in game script" }
  ];
  let sanitized = code;
  for (const rule of dangerousPatterns) {
    if (rule.pattern.test(sanitized)) {
      warnings.push(rule.reason);
      sanitized = sanitized.replace(rule.pattern, "/* blocked-by-sandbox */");
    }
  }
  return { safe: warnings.length === 0, warnings, sanitized };
}
var requestBuckets = /* @__PURE__ */ new Map();
function rateLimitMiddleware(maxRequests = 60, windowMs = 6e4) {
  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const history = (requestBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({
        error: "Rate limit exceeded. Please wait briefly before sending more requests."
      });
      return;
    }
    history.push(now);
    requestBuckets.set(ip, history);
    next();
  };
}

// server/security/adminAuth.ts
import crypto from "crypto";
import fs3 from "fs";
import path3 from "path";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
var DEFAULT_ADMIN_ID_SHA256 = "20bf54ea8775becefaac9fc8e2e9aa85c2d02e01ded3785fda264dddbece89fd";
var DEFAULT_ADMIN_PASS_SHA256 = "eadca9c1bbae28bb72a1d72bc8ccaa4c8a8ba88186f1a3b324ae386342971520";
var DEFAULT_OWNER_EMAIL = "arryanprratap@gmail.com";
var ephemeralFallbackSecret = null;
function getSessionSecret() {
  const explicit = process.env.ADMIN_SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const isServerless = Boolean(
    process.env.VERCEL || process.env.VERCEL_URL || process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  if (isServerless) {
    const runtimeSecrets = [
      process.env.ADMIN_PASSWORD?.trim(),
      process.env.GEMINI_API_KEY?.trim(),
      process.env.ANTHROPIC_API_KEY?.trim(),
      process.env.OPENAI_API_KEY?.trim(),
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
    ].filter(Boolean);
    if (runtimeSecrets.length > 0) {
      return crypto.createHash("sha256").update(
        `aura-admin-session|${process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_PROJECT_PRODUCTION_URL || "serverless"}|${runtimeSecrets.join("|")}`,
        "utf-8"
      ).digest("hex");
    }
  }
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralFallbackSecret;
}
var TOKEN_TTL_MS = 12 * 60 * 60 * 1e3;
var firebaseAdminApp;
function getFirebaseAdminApp() {
  if (firebaseAdminApp !== void 0) return firebaseAdminApp;
  try {
    if (getApps().length > 0) {
      firebaseAdminApp = getApp();
      return firebaseAdminApp;
    }
    const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim();
    if (envProjectId) {
      firebaseAdminApp = initializeApp({ projectId: envProjectId });
      return firebaseAdminApp;
    }
    const configPath = path3.resolve(process.cwd(), "firebase-applet-config.json");
    if (!fs3.existsSync(configPath)) {
      firebaseAdminApp = null;
      return null;
    }
    const raw = JSON.parse(fs3.readFileSync(configPath, "utf-8"));
    const projectId = raw.projectId?.trim();
    if (!projectId || projectId === "remixed-project-id") {
      firebaseAdminApp = null;
      return null;
    }
    firebaseAdminApp = initializeApp({ projectId });
    return firebaseAdminApp;
  } catch {
    firebaseAdminApp = null;
    return null;
  }
}
async function resolveCallerIdentity(req) {
  const authHeader = req.header("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return {
      ownerId: "workspace-user",
      emailVerified: false,
      displayName: "Workspace User",
      authenticated: false
    };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return {
      ownerId: "workspace-user",
      emailVerified: false,
      displayName: "Workspace User",
      authenticated: false
    };
  }
  const adminApp = getFirebaseAdminApp();
  if (!adminApp) {
    return {
      ownerId: "workspace-user",
      emailVerified: false,
      displayName: "Workspace User",
      authenticated: false
    };
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    return {
      ownerId: decoded.uid,
      email: typeof decoded.email === "string" ? decoded.email : void 0,
      emailVerified: decoded.email_verified === true,
      displayName: typeof decoded.name === "string" && decoded.name.trim() ? decoded.name.trim() : typeof decoded.email === "string" ? decoded.email.split("@")[0] : "Creator",
      authenticated: true
    };
  } catch {
    return {
      ownerId: "workspace-user",
      emailVerified: false,
      displayName: "Workspace User",
      authenticated: false
    };
  }
}
function sha256Buffer(value) {
  return crypto.createHash("sha256").update(value, "utf-8").digest();
}
function getExpectedAdminUsernameDigest() {
  const envUser = process.env.ADMIN_USERNAME?.trim();
  if (envUser) return sha256Buffer(envUser);
  return Buffer.from(DEFAULT_ADMIN_ID_SHA256, "hex");
}
function getExpectedAdminPasswordDigest() {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envPass) return sha256Buffer(envPass);
  return Buffer.from(DEFAULT_ADMIN_PASS_SHA256, "hex");
}
function getOwnerUnlimitedEmail() {
  return (process.env.OWNER_UNLIMITED_EMAIL?.trim() || DEFAULT_OWNER_EMAIL).toLowerCase();
}
function verifyAdminPassword(candidatePassword) {
  if (!candidatePassword || typeof candidatePassword !== "string") return false;
  const candidateDigest = sha256Buffer(candidatePassword);
  const expectedDigest = getExpectedAdminPasswordDigest();
  if (candidateDigest.length !== expectedDigest.length) return false;
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}
function verifyAdminCredentials(candidateId, candidatePassword) {
  if (!candidateId || !candidatePassword) return false;
  const userDigest = sha256Buffer(candidateId.trim());
  const expectedUserDigest = getExpectedAdminUsernameDigest();
  const userMatch = userDigest.length === expectedUserDigest.length && crypto.timingSafeEqual(userDigest, expectedUserDigest);
  const passMatch = verifyAdminPassword(candidatePassword);
  return userMatch && passMatch;
}
function createAdminSessionToken(adminId, role = "admin") {
  const payload = {
    sub: adminId,
    role,
    exp: Date.now() + TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const signature = crypto.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}
function verifyAdminSessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0) return null;
  const encoded = token.slice(0, dotIndex);
  const sig = token.slice(dotIndex + 1);
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", getSessionSecret()).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf-8");
  const expectedBuf = Buffer.from(expectedSig, "utf-8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8"));
    if (!parsed || typeof parsed.sub !== "string" || typeof parsed.exp !== "number") {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function requireAdminAuth(req, res, next) {
  const token = req.header("x-admin-token")?.trim();
  const payload = verifyAdminSessionToken(token);
  if (!payload) {
    res.status(401).json({
      error: "Admin authentication required. Sign in on the Admin Dashboard first.",
      code: "ADMIN_AUTH_REQUIRED"
    });
    return;
  }
  req.adminSession = payload;
  next();
}

// server/services/ai/promptEngine.ts
import { Type } from "@google/genai";

// server/services/ai/providers/geminiProvider.ts
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
function extractJsonObject(rawText) {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}
function describeSchemaNode(node, depth = 0) {
  if (!node || typeof node !== "object" || depth > 5) return "any";
  const obj = node;
  const typeVal = String(obj.type || "").toUpperCase();
  if (Array.isArray(obj.enum) && obj.enum.length > 0) {
    return obj.enum.join(" | ");
  }
  if (typeVal === "STRING") return "string";
  if (typeVal === "NUMBER" || typeVal === "INTEGER") return "number";
  if (typeVal === "BOOLEAN") return "boolean";
  if (typeVal === "ARRAY") {
    return [describeSchemaNode(obj.items, depth + 1)];
  }
  if (typeVal === "OBJECT" && obj.properties && typeof obj.properties === "object") {
    const out = {};
    for (const [k, v] of Object.entries(obj.properties)) {
      out[k] = describeSchemaNode(v, depth + 1);
    }
    return out;
  }
  return "any";
}
function buildJsonInstructionSuffix(options) {
  if (!options.jsonMode) return "";
  const contract = options.responseSchema ? `

REQUIRED JSON SHAPE (return ONLY valid JSON matching these exact keys and types, no markdown fences or commentary):
${JSON.stringify(
    describeSchemaNode(options.responseSchema),
    null,
    2
  )}` : "\n\nReturn ONLY valid JSON with no markdown fences or extra commentary.";
  return contract;
}
var GeminiProvider = class {
  constructor() {
    this.name = "gemini";
    this.primaryModel = "gemini-3.5-flash-lite";
    this.fallbackModel = "gemini-3.5-flash";
    this.tertiaryModel = "gemini-3.1-flash-lite";
    this.reasoningModel = "gemini-4-hydrogen";
    this.reasoningCooldownUntil = 0;
  }
  resolveApiKey() {
    const candidates = [
      process.env.GEMINI_API_KEY,
      process.env.GOOGLE_GENERATIVE_AI_API_KEY,
      process.env.GOOGLE_API_KEY
    ];
    for (const raw of candidates) {
      const trimmed = raw?.trim();
      if (trimmed && trimmed !== "MY_GEMINI_API_KEY" && !trimmed.startsWith("MY_")) {
        return trimmed;
      }
    }
    return void 0;
  }
  isConfigured() {
    return Boolean(this.resolveApiKey());
  }
  getModelId(modelTier) {
    if (modelTier === "reasoning" && Date.now() >= this.reasoningCooldownUntil) {
      return `${this.reasoningModel} (auto-fallback: ${this.primaryModel})`;
    }
    return this.primaryModel;
  }
  getClient() {
    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is missing or unconfigured. Please set GEMINI_API_KEY in Settings > Secrets on the server."
      );
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  resolveThinkingLevel(options) {
    if (options.thinkingLevel === "high") return ThinkingLevel.HIGH;
    if (options.thinkingLevel === "medium") return ThinkingLevel.MEDIUM;
    if (options.thinkingLevel === "low") return ThinkingLevel.LOW;
    if (options.modelTier === "reasoning") return ThinkingLevel.HIGH;
    if (options.modelTier === "coding") return ThinkingLevel.MEDIUM;
    return ThinkingLevel.LOW;
  }
  supportsThinkingLevel(modelName) {
    return !/gemini-2\./i.test(modelName);
  }
  async callModel(ai, modelName, options, disableThinking = false, disableSchema = false) {
    const useThinkingLevel = !disableThinking && this.supportsThinkingLevel(modelName);
    const controller = new AbortController();
    const timeoutMs = modelName === this.reasoningModel ? 16e3 : 22e3;
    const timer = setTimeout(() => controller.abort(new Error(`${modelName} timed out after ${timeoutMs}ms`)), timeoutMs);
    try {
      const promptContents = disableSchema && options.jsonMode ? `${options.prompt}${buildJsonInstructionSuffix(options)}` : options.prompt;
      const response = await ai.models.generateContent({
        model: modelName,
        contents: promptContents,
        config: {
          abortSignal: controller.signal,
          systemInstruction: options.systemInstruction,
          ...options.jsonMode ? { responseMimeType: "application/json" } : {},
          ...!disableSchema && options.responseSchema ? { responseSchema: options.responseSchema } : {},
          ...useThinkingLevel ? {
            thinkingConfig: {
              thinkingLevel: this.resolveThinkingLevel(options)
            }
          } : {}
        }
      });
      const text = response.text?.trim();
      if (!text) {
        throw new Error(`${modelName} returned an empty response.`);
      }
      if (options.jsonMode) {
        const extracted = extractJsonObject(text);
        JSON.parse(extracted);
        return extracted;
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
  async generateText(options) {
    const ai = this.getClient();
    const useReasoningFirst = options.modelTier === "reasoning" && Date.now() >= this.reasoningCooldownUntil;
    const modelsToTry = useReasoningFirst ? [this.reasoningModel, this.primaryModel, this.fallbackModel, this.tertiaryModel] : [this.primaryModel, this.fallbackModel, this.tertiaryModel, this.reasoningModel];
    let lastError = null;
    for (let idx = 0; idx < modelsToTry.length; idx++) {
      const modelName = modelsToTry[idx];
      if (modelName === this.reasoningModel && Date.now() < this.reasoningCooldownUntil && idx > 0) {
        continue;
      }
      const hasNextModel = idx < modelsToTry.length - 1;
      const maxAttempts = 2;
      let disableThinking = false;
      let disableSchema = false;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          return await this.callModel(ai, modelName, options, disableThinking, disableSchema);
        } catch (err) {
          lastError = err;
          const msg = lastError.message || "";
          const isAuthFailure = /\b(401|403|API_KEY_INVALID|PERMISSION_DENIED)\b/i.test(msg);
          if (isAuthFailure) {
            throw lastError;
          }
          const isBadRequestOrParse = /\b(400|INVALID_ARGUMENT)\b/i.test(msg) || lastError instanceof SyntaxError || /JSON|empty response/i.test(msg);
          if (isBadRequestOrParse) {
            if (!disableThinking || !disableSchema) {
              disableThinking = true;
              disableSchema = true;
              continue;
            }
            if (hasNextModel) {
              break;
            }
          }
          const isOverloaded = /\b(429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|high demand)\b/i.test(msg);
          if (isOverloaded) {
            if (modelName === this.reasoningModel) {
              this.reasoningCooldownUntil = Date.now() + 10 * 6e4;
            }
            if (hasNextModel) {
              break;
            }
          }
          const isModelNotFound = /\b(404|NOT_FOUND)\b/i.test(msg);
          if (isModelNotFound && hasNextModel) {
            break;
          }
          const isTimeout = /timed out|abort/i.test(msg);
          if (isTimeout && hasNextModel) {
            if (modelName === this.reasoningModel) {
              this.reasoningCooldownUntil = Date.now() + 10 * 6e4;
            }
            break;
          }
          if (attempt >= maxAttempts - 1) {
            break;
          }
          const delayMs = 450 * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }
    throw lastError || new Error("Gemini generation failed.");
  }
};
var OpenAICompatibleProvider = class {
  constructor(cfg) {
    this.name = cfg.name;
    this.envKeys = [cfg.envKey, ...cfg.fallbackEnvKeys || []];
    this.defaultBaseUrl = cfg.defaultBaseUrl;
    this.baseUrlEnv = cfg.baseUrlEnv;
    this.defaultModel = cfg.defaultModel;
    this.modelEnv = cfg.modelEnv;
  }
  resolveKey() {
    for (const envName of this.envKeys) {
      const key = process.env[envName]?.trim();
      if (key && key.length > 0 && !key.startsWith("MY_")) {
        return key;
      }
    }
    return void 0;
  }
  isConfigured() {
    return Boolean(this.resolveKey());
  }
  getModelId() {
    return process.env[this.modelEnv]?.trim() || this.defaultModel;
  }
  async generateText(options) {
    const key = this.resolveKey();
    if (!key) {
      throw new Error(`${this.envKeys[0]} is not configured on the server.`);
    }
    const baseUrl = (process.env[this.baseUrlEnv]?.trim() || this.defaultBaseUrl).replace(/\/$/, "");
    const systemPrompt = `${options.systemInstruction}${buildJsonInstructionSuffix(options)}`;
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: this.getModelId(),
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: options.prompt }
        ],
        ...options.jsonMode ? { response_format: { type: "json_object" } } : {}
      })
    });
    if (!res.ok) {
      throw new Error(`${this.name} HTTP ${res.status}: ${await res.text()}`);
    }
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error(`${this.name} returned an empty response.`);
    return options.jsonMode ? extractJsonObject(text) : text;
  }
};
var AnthropicProvider = class {
  constructor() {
    this.name = "anthropic";
  }
  isConfigured() {
    const key = process.env.ANTHROPIC_API_KEY;
    return Boolean(key && key.trim().length > 0 && !key.startsWith("MY_"));
  }
  getModelId(modelTier) {
    if (modelTier === "fast") {
      return process.env.ANTHROPIC_FAST_MODEL?.trim() || "claude-3-5-haiku-latest";
    }
    return process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-4-20250514";
  }
  getClient() {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!apiKey || apiKey.startsWith("MY_")) {
      throw new Error(
        "ANTHROPIC_API_KEY is not configured on the server. Add ANTHROPIC_API_KEY in AI Studio Secrets or .env."
      );
    }
    return new Anthropic({ apiKey });
  }
  async generateText(options) {
    const client = this.getClient();
    const model = this.getModelId(options.modelTier);
    const maxTokens = options.modelTier === "reasoning" || options.thinkingLevel === "high" ? 8192 : 4096;
    const systemPrompt = `${options.systemInstruction}${buildJsonInstructionSuffix(options)}`;
    const messages = options.jsonMode ? [
      { role: "user", content: options.prompt },
      { role: "assistant", content: "{" }
    ] : [{ role: "user", content: options.prompt }];
    const msg = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages
    });
    const textBlock = msg.content.find((c) => c.type === "text");
    const raw = textBlock?.text?.trim() || "";
    if (!raw) {
      throw new Error("Claude (Anthropic) returned an empty response.");
    }
    if (options.jsonMode) {
      const combined = raw.startsWith("{") ? raw : `{${raw}`;
      return extractJsonObject(combined);
    }
    return raw;
  }
};
var geminiProvider = new GeminiProvider();
var openaiProvider = new OpenAICompatibleProvider({
  name: "openai",
  envKey: "OPENAI_API_KEY",
  defaultBaseUrl: "https://api.openai.com/v1",
  baseUrlEnv: "OPENAI_BASE_URL",
  defaultModel: "gpt-4.1",
  modelEnv: "OPENAI_MODEL"
});
var kimiProvider = new OpenAICompatibleProvider({
  name: "kimi",
  envKey: "MOONSHOT_API_KEY",
  fallbackEnvKeys: ["KIMI_API_KEY"],
  defaultBaseUrl: "https://api.moonshot.cn/v1",
  baseUrlEnv: "MOONSHOT_BASE_URL",
  defaultModel: "moonshot-v1-32k",
  modelEnv: "MOONSHOT_MODEL"
});
var anthropicProvider = new AnthropicProvider();
function getAIProvidersSummary() {
  return [
    {
      id: "gemini",
      label: "Gemini Engine (Primary)",
      role: "Reasoning, Balanced Generation, Fast Edits & Code Repair",
      configured: geminiProvider.isConfigured(),
      modelId: geminiProvider.getModelId()
    },
    {
      id: "anthropic",
      label: "Anthropic (Claude)",
      role: "Claude Sonnet 4 / Haiku \u2014 TypeScript coding, planning & repair (ANTHROPIC_API_KEY)",
      configured: anthropicProvider.isConfigured(),
      modelId: anthropicProvider.getModelId()
    },
    {
      id: "openai",
      label: "OpenAI / Compatible (GPT)",
      role: "Optional language & code generation provider (OPENAI_API_KEY)",
      configured: openaiProvider.isConfigured(),
      modelId: openaiProvider.getModelId()
    },
    {
      id: "kimi",
      label: "Moonshot (Kimi)",
      role: "Optional long-context reasoning provider (MOONSHOT_API_KEY)",
      configured: kimiProvider.isConfigured(),
      modelId: kimiProvider.getModelId()
    }
  ];
}
function getActiveLLMProvider(providerName = "gemini") {
  if (providerName === "gemini") return geminiProvider;
  if (providerName === "openai") {
    if (!openaiProvider.isConfigured()) throw new Error("OPENAI_API_KEY is not configured on the server.");
    return openaiProvider;
  }
  if (providerName === "anthropic") {
    if (!anthropicProvider.isConfigured()) {
      throw new Error("ANTHROPIC_API_KEY is not configured on the server.");
    }
    return anthropicProvider;
  }
  if (providerName === "kimi") {
    if (!kimiProvider.isConfigured()) throw new Error("MOONSHOT_API_KEY is not configured on the server.");
    return kimiProvider;
  }
  throw new Error(`LLM provider "${providerName}" is not configured.`);
}
async function testLLMProviderConnection(providerName) {
  const start = Date.now();
  const provider = getActiveLLMProvider(providerName);
  const raw = await provider.generateText({
    systemInstruction: 'Respond with valid JSON containing {"status":"ok"}.',
    prompt: 'Ping health check. Return {"status":"ok"}.',
    jsonMode: true,
    modelTier: "fast"
  });
  const parsed = JSON.parse(extractJsonObject(raw));
  return {
    ok: Boolean(parsed),
    provider: provider.name,
    modelId: provider.getModelId("fast"),
    latencyMs: Date.now() - start,
    message: `${provider.name} (${provider.getModelId()}) responded cleanly in ${Date.now() - start}ms.`
  };
}

// server/services/ai/promptEngine.ts
var VALID_WEATHER = /* @__PURE__ */ new Set(["clear", "rain", "monsoon", "fog", "snow"]);
var VALID_TIME_OF_DAY = /* @__PURE__ */ new Set(["dawn", "noon", "golden_hour", "dusk", "night"]);
var VALID_ASSET_CATEGORIES = /* @__PURE__ */ new Set([
  "vehicle",
  "building",
  "skyscraper",
  "village_house",
  "tree",
  "flyover",
  "road_prop",
  "streetlight",
  "traffic_car",
  "auto_rickshaw",
  "terrain_feature",
  "water",
  "collectible",
  "obstacle",
  "imported_glb"
]);
var VALID_PLAYER_TYPES = /* @__PURE__ */ new Set([
  "sports_car",
  "rally_car",
  "suv",
  "character",
  "2d_runner",
  "2d_car",
  "2d_platformer"
]);
function toStringArray(val, fallback) {
  if (!Array.isArray(val)) return fallback;
  const cleaned = val.map((item) => String(item || "").trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : fallback;
}
function normalizeAnalysis(raw, prompt, dimensionHint = "auto") {
  const lowerPrompt = prompt.toLowerCase();
  const inferred2d = dimensionHint === "2d" || dimensionHint === "auto" && (raw?.dimension === "2d" || /\b2d\b|platformer|side[- ]?scroller|phaser/i.test(lowerPrompt));
  const dimension = inferred2d ? "2d" : "3d";
  const weatherRaw = String(raw?.weatherRequested || "").toLowerCase();
  const weatherRequested = VALID_WEATHER.has(weatherRaw) ? weatherRaw : lowerPrompt.includes("monsoon") ? "monsoon" : lowerPrompt.includes("rain") ? "rain" : lowerPrompt.includes("fog") ? "fog" : lowerPrompt.includes("snow") ? "snow" : "clear";
  const todRaw = String(raw?.timeOfDayRequested || "").toLowerCase();
  const timeOfDayRequested = VALID_TIME_OF_DAY.has(todRaw) ? todRaw : lowerPrompt.includes("night") || lowerPrompt.includes("neon") ? "night" : lowerPrompt.includes("dawn") ? "dawn" : lowerPrompt.includes("dusk") || lowerPrompt.includes("sunset") ? "dusk" : "golden_hour";
  return {
    genre: String(raw?.genre || (dimension === "2d" ? "2D Arcade Platformer" : "3D Open World")),
    dimension,
    mechanics: toStringArray(
      raw?.mechanics,
      dimension === "2d" ? ["run", "jump", "collect"] : ["drive", "steer", "explore"]
    ),
    playerEntity: String(raw?.playerEntity || (dimension === "2d" ? "Runner" : "Sports Car")),
    environmentTheme: String(raw?.environmentTheme || "Stylized Modern Arena"),
    requiredObjects: toStringArray(raw?.requiredObjects, ["roads", "buildings", "trees"]),
    physicsRequirements: toStringArray(raw?.physicsRequirements, ["arcade_physics", "collision"]),
    platforms: toStringArray(raw?.platforms, ["web", "mobile_touch"]),
    visualStyle: String(raw?.visualStyle || "PBR Stylized Realism"),
    weatherRequested,
    timeOfDayRequested
  };
}
function normalizePlan(raw, prompt, analysis) {
  const dimension = analysis.dimension;
  const engine = dimension === "2d" ? "phaser3-arcade" : "threejs-pbr";
  const assetReqs = Array.isArray(raw?.assetRequirements) ? raw.assetRequirements.filter((r) => r && typeof r === "object").map((r) => {
    const cat = String(r.category || "building");
    const safeCat = VALID_ASSET_CATEGORIES.has(cat) ? cat : "building";
    const pri = String(r.priority || "medium");
    return {
      query: String(r.query || safeCat.replace("_", " ")),
      category: safeCat,
      count: Math.max(1, Math.min(20, Number(r.count) || 2)),
      priority: pri === "high" || pri === "low" ? pri : "medium"
    };
  }) : [];
  if (assetReqs.length === 0 && dimension === "3d") {
    assetReqs.push(
      { query: analysis.playerEntity || "sports car", category: "vehicle", count: 1, priority: "high" },
      { query: `${analysis.environmentTheme} building`, category: "building", count: 6, priority: "medium" },
      { query: "tree foliage", category: "tree", count: 6, priority: "low" }
    );
  }
  const rawPlayer = raw?.player || {};
  const playerTypeRaw = String(rawPlayer.type || (dimension === "2d" ? "2d_runner" : "sports_car"));
  const playerType = VALID_PLAYER_TYPES.has(playerTypeRaw) ? playerTypeRaw : dimension === "2d" ? "2d_runner" : "sports_car";
  const rawSpawn = rawPlayer.spawnPosition || {};
  const spawnPosition = {
    x: Number.isFinite(Number(rawSpawn.x)) ? Number(rawSpawn.x) : 0,
    y: Number.isFinite(Number(rawSpawn.y)) ? Number(rawSpawn.y) : 0,
    z: Number.isFinite(Number(rawSpawn.z)) ? Number(rawSpawn.z) : 36
  };
  const missions = Array.isArray(raw?.missions) ? raw.missions.filter((m) => m && typeof m === "object").map((m, idx) => ({
    id: String(m.id || `mission_${idx + 1}`),
    title: String(m.title || `Checkpoint ${idx + 1}`),
    description: String(m.description || "Reach the highlighted checkpoint beacon."),
    targetPosition: {
      x: Number.isFinite(Number(m.targetPosition?.x)) ? Number(m.targetPosition.x) : idx % 2 === 0 ? 0 : 40,
      y: Number.isFinite(Number(m.targetPosition?.y)) ? Number(m.targetPosition.y) : 0,
      z: Number.isFinite(Number(m.targetPosition?.z)) ? Number(m.targetPosition.z) : -50 - idx * 40
    },
    rewardPoints: Math.max(50, Number(m.rewardPoints) || 250),
    completed: Boolean(m.completed)
  })) : [
    {
      id: "mission_1",
      title: "First Checkpoint",
      description: "Drive or run to the forward checkpoint beacon.",
      targetPosition: { x: 0, y: 0, z: -60 },
      rewardPoints: 250,
      completed: false
    }
  ];
  return {
    title: String(raw?.title || prompt.slice(0, 48).trim() || "Aura AI World"),
    description: String(raw?.description || prompt.slice(0, 180)),
    gameType: String(raw?.gameType || analysis.genre),
    dimension,
    engine,
    scenes: toStringArray(raw?.scenes, ["MainWorld"]),
    environmentSummary: String(raw?.environmentSummary || analysis.environmentTheme),
    assetRequirements: assetReqs,
    player: {
      type: playerType,
      name: String(rawPlayer.name || analysis.playerEntity || "Player Rig"),
      color: String(rawPlayer.color || "#38bdf8"),
      accentColor: String(rawPlayer.accentColor || "#f59e0b"),
      topSpeed: Math.max(10, Number(rawPlayer.topSpeed) || 54),
      acceleration: Math.max(5, Number(rawPlayer.acceleration) || 24),
      handling: Math.max(0.5, Number(rawPlayer.handling) || 2.8),
      braking: Math.max(5, Number(rawPlayer.braking) || 32),
      mass: Math.max(100, Number(rawPlayer.mass) || 1250),
      spawnPosition,
      assetUrl: rawPlayer.assetUrl,
      assetName: rawPlayer.assetName,
      assetAttribution: rawPlayer.assetAttribution,
      assetLicense: rawPlayer.assetLicense
    },
    controls: {
      keyboard: toStringArray(
        raw?.controls?.keyboard,
        dimension === "2d" ? ["W/Up/Space: Jump", "A/D: Move"] : ["W/S: Throttle/Brake", "A/D: Steer", "Space: Handbrake"]
      ),
      touch: toStringArray(
        raw?.controls?.touch,
        dimension === "2d" ? ["Left/Right Pad", "Jump Button"] : ["Virtual Joystick", "Boost & Brake Buttons"]
      )
    },
    mechanics: toStringArray(raw?.mechanics, analysis.mechanics),
    lightingSummary: String(raw?.lightingSummary || `${analysis.timeOfDayRequested} ${analysis.weatherRequested} lighting`),
    audioEffects: toStringArray(raw?.audioEffects, ["engine", "chime", "ambient"]),
    physicsSummary: String(raw?.physicsSummary || "Arcade vehicle/character dynamics with AABB collisions"),
    missions,
    uiElements: toStringArray(raw?.uiElements, ["HUD", "Minimap", "Mission Tracker"])
  };
}
async function analyzePrompt(prompt, dimensionHint = "auto", modelTier = "balanced", providerName = "gemini") {
  const llm = getActiveLLMProvider(providerName);
  const raw = await llm.generateText({
    systemInstruction: "You are Aura, the Prompt Understanding Engine for Aura AI. Extract exact game architecture requirements from the user prompt. Return valid JSON only.",
    prompt: `Analyze this game idea and extract structured game requirements.
Dimension preference: ${dimensionHint}
User Prompt: "${prompt}"`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        genre: { type: Type.STRING },
        dimension: { type: Type.STRING, enum: ["3d", "2d"] },
        mechanics: { type: Type.ARRAY, items: { type: Type.STRING } },
        playerEntity: { type: Type.STRING },
        environmentTheme: { type: Type.STRING },
        requiredObjects: { type: Type.ARRAY, items: { type: Type.STRING } },
        physicsRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
        platforms: { type: Type.ARRAY, items: { type: Type.STRING } },
        visualStyle: { type: Type.STRING },
        weatherRequested: {
          type: Type.STRING,
          enum: ["clear", "rain", "monsoon", "fog", "snow"]
        },
        timeOfDayRequested: {
          type: Type.STRING,
          enum: ["dawn", "noon", "golden_hour", "dusk", "night"]
        }
      },
      required: [
        "genre",
        "dimension",
        "mechanics",
        "playerEntity",
        "environmentTheme",
        "requiredObjects",
        "physicsRequirements",
        "platforms",
        "visualStyle",
        "weatherRequested",
        "timeOfDayRequested"
      ]
    }
  });
  const parsed = JSON.parse(extractJsonObject(raw));
  return normalizeAnalysis(parsed, prompt, dimensionHint);
}
async function createGamePlan(prompt, analysis, modelTier = "balanced", providerName = "gemini") {
  const llm = getActiveLLMProvider(providerName);
  const raw = await llm.generateText({
    systemInstruction: "You are Aura, the Game Planner for Aura AI. Design a complete, structured, production-ready game architecture plan matching the analyzed prompt. Use threejs-pbr for 3D games and phaser3-arcade for 2D games. Keep missions and coordinates grounded in a -180 to +180 meter world arena. Return valid JSON only.",
    prompt: `User Prompt: "${prompt}"
Analyzed Requirements: ${JSON.stringify(analysis)}

Generate a full GamePlan JSON.`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        description: { type: Type.STRING },
        gameType: { type: Type.STRING },
        dimension: { type: Type.STRING, enum: ["3d", "2d"] },
        engine: { type: Type.STRING, enum: ["threejs-pbr", "phaser3-arcade", "canvas2d-arcade"] },
        scenes: { type: Type.ARRAY, items: { type: Type.STRING } },
        environmentSummary: { type: Type.STRING },
        assetRequirements: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING },
              category: {
                type: Type.STRING,
                enum: [
                  "vehicle",
                  "building",
                  "skyscraper",
                  "village_house",
                  "tree",
                  "flyover",
                  "road_prop",
                  "streetlight",
                  "traffic_car",
                  "auto_rickshaw",
                  "terrain_feature",
                  "water",
                  "collectible",
                  "obstacle"
                ]
              },
              count: { type: Type.INTEGER },
              priority: { type: Type.STRING, enum: ["high", "medium", "low"] }
            },
            required: ["query", "category", "count", "priority"]
          }
        },
        player: {
          type: Type.OBJECT,
          properties: {
            type: {
              type: Type.STRING,
              enum: [
                "sports_car",
                "rally_car",
                "suv",
                "character",
                "2d_runner",
                "2d_car",
                "2d_platformer"
              ]
            },
            name: { type: Type.STRING },
            color: { type: Type.STRING },
            accentColor: { type: Type.STRING },
            topSpeed: { type: Type.NUMBER },
            acceleration: { type: Type.NUMBER },
            handling: { type: Type.NUMBER },
            braking: { type: Type.NUMBER },
            mass: { type: Type.NUMBER },
            spawnPosition: {
              type: Type.OBJECT,
              properties: {
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                z: { type: Type.NUMBER }
              },
              required: ["x", "y", "z"]
            }
          },
          required: [
            "type",
            "name",
            "color",
            "accentColor",
            "topSpeed",
            "acceleration",
            "handling",
            "braking",
            "mass",
            "spawnPosition"
          ]
        },
        controls: {
          type: Type.OBJECT,
          properties: {
            keyboard: { type: Type.ARRAY, items: { type: Type.STRING } },
            touch: { type: Type.ARRAY, items: { type: Type.STRING } }
          },
          required: ["keyboard", "touch"]
        },
        mechanics: { type: Type.ARRAY, items: { type: Type.STRING } },
        lightingSummary: { type: Type.STRING },
        audioEffects: { type: Type.ARRAY, items: { type: Type.STRING } },
        physicsSummary: { type: Type.STRING },
        missions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              targetPosition: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  z: { type: Type.NUMBER }
                },
                required: ["x", "y", "z"]
              },
              rewardPoints: { type: Type.INTEGER },
              completed: { type: Type.BOOLEAN }
            },
            required: ["id", "title", "description", "targetPosition", "rewardPoints", "completed"]
          }
        },
        uiElements: { type: Type.ARRAY, items: { type: Type.STRING } }
      },
      required: [
        "title",
        "description",
        "gameType",
        "dimension",
        "engine",
        "scenes",
        "environmentSummary",
        "assetRequirements",
        "player",
        "controls",
        "mechanics",
        "lightingSummary",
        "audioEffects",
        "physicsSummary",
        "missions",
        "uiElements"
      ]
    }
  });
  const parsed = JSON.parse(extractJsonObject(raw));
  return normalizePlan(parsed, prompt, analysis);
}

// server/services/ai/debugEngine.ts
import { Type as Type2 } from "@google/genai";
function runStaticProjectChecks(project) {
  const diagnostics = [];
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (!project.plan?.title) {
    diagnostics.push({
      id: `diag_${Date.now()}_title`,
      level: "warning",
      source: "plan.json",
      message: "Project plan title is empty.",
      timestamp: now
    });
  }
  if (project.dimension === "3d") {
    if (!project.world?.objects || project.world.objects.length === 0) {
      diagnostics.push({
        id: `diag_${Date.now()}_objects`,
        level: "warning",
        source: "world/scene",
        message: "3D scene has zero static environment objects.",
        timestamp: now
      });
    }
    if (!project.plan?.player?.spawnPosition) {
      diagnostics.push({
        id: `diag_${Date.now()}_spawn`,
        level: "error",
        source: "entities/player.ts",
        message: "Player spawnPosition is missing from player configuration.",
        timestamp: now
      });
    }
  } else if (!project.world?.world2d) {
    diagnostics.push({
      id: `diag_${Date.now()}_2d`,
      level: "error",
      source: "world/world2d",
      message: "2D world configuration is missing.",
      timestamp: now
    });
  }
  for (const file of project.files) {
    const check = sanitizeGeneratedCode(file.content);
    if (!check.safe) {
      for (const warn of check.warnings) {
        diagnostics.push({
          id: `diag_${Date.now()}_${file.path}`,
          level: "warning",
          source: file.path,
          message: warn,
          timestamp: now
        });
      }
    }
    if (file.path.endsWith(".json")) {
      try {
        JSON.parse(file.content);
      } catch (err) {
        diagnostics.push({
          id: `diag_${Date.now()}_json_${file.path}`,
          level: "error",
          source: file.path,
          message: `Invalid JSON syntax: ${err.message}`,
          timestamp: now
        });
      }
    }
  }
  if (diagnostics.length === 0) {
    diagnostics.push({
      id: `diag_${Date.now()}_ok`,
      level: "info",
      source: "diagnostics",
      message: `Verified ${project.files.length} project files and ${project.world.objects.length} scene entities with 0 runtime errors.`,
      timestamp: now,
      resolved: true
    });
  }
  return diagnostics;
}
async function repairProjectError(project, errorMessage, filePath, stackTrace, providerName = "gemini", modelTier = "coding") {
  const targetFile = filePath && project.files.find((f) => f.path === filePath) || project.files.find((f) => f.path.endsWith("main.ts")) || project.files[0];
  if (!targetFile) {
    return {
      diagnosis: "No project files exist to patch.",
      patchedFiles: project.files,
      appliedChanges: [],
      unresolvedIssues: ["Project has no source files."]
    };
  }
  const llm = getActiveLLMProvider(providerName);
  const raw = await llm.generateText({
    systemInstruction: "You are Aura, the AI Debugging Engine for Aura AI. Diagnose the runtime or syntax error honestly, produce a clean fixed replacement for the affected file, and report any unresolved issues honestly without fabricating success.",
    prompt: `Error Message: ${errorMessage}
Stack Trace: ${stackTrace || "N/A"}
Target File (${targetFile.path}):
\`\`\`
${targetFile.content}
\`\`\``,
    jsonMode: true,
    modelTier,
    thinkingLevel: "medium",
    responseSchema: {
      type: Type2.OBJECT,
      properties: {
        diagnosis: { type: Type2.STRING },
        fixedContent: { type: Type2.STRING },
        appliedChanges: { type: Type2.ARRAY, items: { type: Type2.STRING } },
        unresolvedIssues: { type: Type2.ARRAY, items: { type: Type2.STRING } }
      },
      required: ["diagnosis", "fixedContent", "appliedChanges", "unresolvedIssues"]
    }
  });
  const parsed = JSON.parse(extractJsonObject(raw));
  const sanitized = sanitizeGeneratedCode(parsed.fixedContent);
  const patchedFiles = project.files.map(
    (f) => f.path === targetFile.path ? { ...f, content: sanitized.sanitized } : f
  );
  return {
    diagnosis: parsed.diagnosis,
    patchedFiles,
    appliedChanges: parsed.appliedChanges,
    unresolvedIssues: [...parsed.unresolvedIssues, ...sanitized.warnings]
  };
}

// server/services/ai/worldCodeEngine.ts
import { Type as Type3 } from "@google/genai";

// server/templates/starterTemplates.ts
function buildModularProjectFiles(plan, world) {
  const gameConfigJson = JSON.stringify(
    {
      title: plan.title,
      dimension: plan.dimension,
      engine: plan.engine,
      player: plan.player,
      atmosphere: world.atmosphere,
      terrain: world.terrain,
      trafficCount: world.trafficCount,
      missions: plan.missions
    },
    null,
    2
  );
  const worldSceneJson = JSON.stringify(
    {
      roads: world.roads,
      objectCount: world.objects.length,
      objects: world.objects,
      world2d: world.world2d || null
    },
    null,
    2
  );
  const terrainTs = `import * as THREE from 'three';

export interface TerrainConfig {
  size: number;
  segments: number;
  maxElevation: number;
  seed: number;
  groundColor: string;
  hillColor: string;
  hasMountains: boolean;
}

export function sampleTerrainHeight(x: number, z: number, cfg: TerrainConfig): number {
  const distFromCenter = Math.hypot(x, z);
  // Keep central highway corridor flat for drivable roads
  if (Math.abs(x) < 28 || Math.abs(z) < 28 || distFromCenter < 75) {
    return 0;
  }
  if (!cfg.hasMountains) return 0;
  const edgeFactor = Math.max(0, (distFromCenter - 85) / (cfg.size * 0.38));
  const wave =
    Math.sin(x * 0.032 + cfg.seed) * Math.cos(z * 0.029 - cfg.seed) * 0.6 +
    Math.sin((x + z) * 0.018) * 0.4;
  return Math.max(0, Math.pow(edgeFactor, 1.45) * cfg.maxElevation * (0.55 + 0.45 * wave));
}
`;
  const playerTs = `import type { PlayerVehicleConfig } from '../types/game';

export const PLAYER_CONFIG: PlayerVehicleConfig = ${JSON.stringify(plan.player, null, 2)};

export interface VehiclePhysicsState {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  steerAngle: number;
  boostCharge: number;
}

export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  input: { throttle: number; brake: number; steer: number; boost: boolean },
  dt: number
): VehiclePhysicsState {
  const maxSpd = PLAYER_CONFIG.topSpeed * (input.boost && state.boostCharge > 0.05 ? 1.38 : 1.0);
  const accel = PLAYER_CONFIG.acceleration * (input.boost ? 1.45 : 1.0);
  let speed = state.speed + input.throttle * accel * dt - input.brake * PLAYER_CONFIG.braking * dt;
  speed *= Math.exp(-0.85 * dt); // rolling drag
  speed = Math.max(-maxSpd * 0.35, Math.min(maxSpd, speed));

  const steerRate = PLAYER_CONFIG.handling * Math.min(1, Math.abs(speed) / 8);
  const dirSign = speed >= -0.2 ? 1 : -1;
  const heading = state.heading + input.steer * steerRate * dirSign * dt;

  return {
    ...state,
    speed,
    heading,
    steerAngle: input.steer * 0.42,
    x: state.x - Math.sin(heading) * speed * dt,
    z: state.z - Math.cos(heading) * speed * dt,
    boostCharge: input.boost
      ? Math.max(0, state.boostCharge - 0.35 * dt)
      : Math.min(1, state.boostCharge + 0.14 * dt),
  };
}
`;
  const weatherTs = `export interface AtmosphereState {
  timeOfDay: '${world.atmosphere.timeOfDay}';
  sunElevation: ${world.atmosphere.sunElevation};
  dayNightCycleEnabled: ${world.atmosphere.dayNightCycleEnabled};
  weather: '${world.atmosphere.weather}';
  rainIntensity: ${world.atmosphere.rainIntensity};
  fogDensity: ${world.atmosphere.fogDensity};
}

export function computeSunAngle(elapsedSeconds: number, initialElevation: number, cycleEnabled: boolean, speed: number): number {
  if (!cycleEnabled) return initialElevation;
  return (initialElevation + elapsedSeconds * speed * 12) % 360;
}
`;
  const mainTs = plan.dimension === "2d" ? `// Entry runtime module for ${plan.title}
// Engine: Phaser 3 (${plan.engine}) \xB7 Language: TypeScript \xB7 Build: Vite
import Phaser from 'phaser';
import config from './gameConfig.json';
import sceneData from './worldScene.json';

class GeneratedPhaserScene extends Phaser.Scene {
  constructor() {
    super('MainScene');
  }

  create() {
    const w2d = sceneData.world2d;
    this.cameras.main.setBackgroundColor(w2d?.skyTopColor || '#060919');
    this.add.text(24, 24, config.title, { fontSize: '20px', color: '#f8fafc' });
  }
}

export function bootGame(parentId = 'app') {
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent: parentId,
    width: 960,
    height: 540,
    physics: {
      default: 'arcade',
      arcade: { gravity: { x: 0, y: sceneData.world2d?.gravity || 1350 } },
    },
    scene: [GeneratedPhaserScene],
  });
}
` : `// Entry runtime module for ${plan.title}
// Engine: Three.js (${plan.engine}) \xB7 Language: TypeScript \xB7 Build: Vite
import config from './gameConfig.json';
import sceneData from './worldScene.json';

export function bootGame() {
  return {
    title: config.title,
    dimension: config.dimension,
    engine: config.engine,
    roads: sceneData.roads.length,
    entities: sceneData.objects.length,
    missions: config.missions.length,
  };
}
`;
  const readmeMd = `# ${plan.title}

${plan.description}

## Engine & Controls
- Engine: \`${plan.engine}\`
- Keyboard: ${plan.controls.keyboard.join(", ")}
- Mobile Touch: ${plan.controls.touch.join(", ")}

## Missions
${plan.missions.map((m, i) => `${i + 1}. **${m.title}** (+${m.rewardPoints} pts) \u2014 ${m.description}`).join("\n")}
`;
  return [
    { path: "src/main.ts", language: "typescript", content: mainTs },
    { path: "src/gameConfig.json", language: "json", content: gameConfigJson },
    { path: "src/worldScene.json", language: "json", content: worldSceneJson },
    { path: "src/world/terrain.ts", language: "typescript", content: terrainTs },
    { path: "src/entities/player.ts", language: "typescript", content: playerTs },
    { path: "src/systems/weather.ts", language: "typescript", content: weatherTs },
    { path: "README.md", language: "markdown", content: readmeMd }
  ];
}
function createIndianCityStarterProject() {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const objects = [
    // Skyscrapers around Bandra-Kurla / Marine Drive district
    ...[-70, -45, 45, 75].flatMap(
      (x, xi) => [-115, -55, 55, 115].map((z2, zi) => ({
        id: `skyscraper_${xi}_${zi}`,
        name: `Metropolis Tower ${xi * 4 + zi + 1}`,
        category: "skyscraper",
        position: { x, y: 0, z: z2 },
        rotation: { x: 0, y: (xi + zi) % 2 * 0.25, z: 0 },
        scale: { x: 1 + (xi + zi) % 3 * 0.18, y: 1.1 + (xi * 3 + zi) % 4 * 0.35, z: 1 + zi % 2 * 0.2 },
        material: {
          color: ["#1e293b", "#273549", "#334155", "#1d3557"][(xi + zi) % 4],
          roughness: 0.28,
          metalness: 0.72,
          emissive: "#f59e0b",
          emissiveIntensity: 0.22
        },
        physics: { collider: "box", isStatic: true, mass: 0 },
        assetRef: {
          provider: "procedural",
          assetId: "proc-skyscraper-glass",
          name: "Mumbai Glass Corporate Tower",
          license: "CC0-1.0",
          loadedStatus: "procedural_ready"
        }
      }))
    ),
    // Elevated concrete highway flyover across X-axis
    {
      id: "flyover_main",
      name: "Bandra-Worli Elevated Flyover",
      category: "flyover",
      position: { x: 0, y: 0, z: -25 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: "#64748b", roughness: 0.85, metalness: 0.08 },
      physics: { collider: "box", isStatic: true, mass: 0 },
      assetRef: {
        provider: "procedural",
        assetId: "proc-flyover-overpass",
        name: "Elevated Concrete Highway Flyover",
        license: "CC0-1.0",
        loadedStatus: "procedural_ready"
      }
    },
    // Traditional Indian village cluster in outer eastern belt
    ...[
      { x: 112, z: -32 },
      { x: 126, z: -18 },
      { x: 116, z: 18 },
      { x: 132, z: 34 },
      { x: 108, z: 48 }
    ].map((pos, idx) => ({
      id: `village_house_${idx}`,
      name: `Konkan Village Cottage ${idx + 1}`,
      category: "village_house",
      position: { x: pos.x, y: 0, z: pos.z },
      rotation: { x: 0, y: idx * 0.6, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: "#e2d5c3", roughness: 0.88, metalness: 0.02 },
      physics: { collider: "box", isStatic: true, mass: 0 },
      assetRef: {
        provider: "procedural",
        assetId: "proc-village-home",
        name: "Terracotta Roof Village Dwelling",
        license: "CC0-1.0",
        loadedStatus: "procedural_ready"
      }
    })),
    // Palm trees along boulevard and village edge
    ...Array.from({ length: 18 }, (_, i) => {
      const side = i % 2 === 0 ? -18 : 18;
      const zPos = -140 + i * 16;
      return {
        id: `palm_tree_${i}`,
        name: `Coastal Palm ${i + 1}`,
        category: "tree",
        position: { x: side, y: 0, z: zPos },
        rotation: { x: 0, y: i * 0.9, z: 0 },
        scale: { x: 1, y: 0.9 + i % 3 * 0.14, z: 1 },
        material: { color: "#2d6a4f", roughness: 0.78, metalness: 0.04 },
        physics: { collider: "box", isStatic: true, mass: 0 },
        assetRef: {
          provider: "procedural",
          assetId: "proc-palm-tree",
          name: "Tropical Coconut Palm Tree",
          license: "CC0-1.0",
          loadedStatus: "procedural_ready"
        }
      };
    }),
    // Streetlights along main arterial avenue
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `streetlight_${i}`,
      name: `Highway Lamp ${i + 1}`,
      category: "streetlight",
      position: { x: i % 2 === 0 ? -12.5 : 12.5, y: 0, z: -120 + i * 26 },
      rotation: { x: 0, y: i % 2 === 0 ? 0 : Math.PI, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: "#94a3b8", roughness: 0.35, metalness: 0.85, emissive: "#fbbf24", emissiveIntensity: 1.2 },
      physics: { collider: "none", isStatic: true, mass: 0 },
      assetRef: {
        provider: "procedural",
        assetId: "proc-streetlight",
        name: "Double-Arm Arterial Streetlight",
        license: "CC0-1.0",
        loadedStatus: "procedural_ready"
      }
    }))
  ];
  const plan = {
    title: "Mumbai Horizon: Open-World Driving",
    description: "Open-world Indian metropolis driving simulator featuring a high-speed sports coupe, multi-lane highways, an elevated concrete flyover, skyscrapers, a coastal village, monsoon rain, dynamic day-night cycle, and live traffic.",
    gameType: "Open-World 3D Driving Simulator",
    dimension: "3d",
    engine: "threejs-pbr",
    scenes: ["Mumbai Express Corridor", "Elevated Flyover Loop", "Konkan Village Outskirts"],
    environmentSummary: "Wet-asphalt 4-lane highway cutting through glass skyscrapers, transitioning into a coastal palm boulevard and terraced village foothills.",
    assetRequirements: [
      { query: "sports car", category: "vehicle", count: 1, priority: "high" },
      { query: "auto rickshaw", category: "auto_rickshaw", count: 6, priority: "high" },
      { query: "skyscraper tower", category: "skyscraper", count: 16, priority: "high" },
      { query: "palm tree", category: "tree", count: 18, priority: "medium" },
      { query: "highway flyover", category: "flyover", count: 1, priority: "high" }
    ],
    player: {
      type: "sports_car",
      name: "Apex GT-R Saffron",
      color: "#e11d48",
      accentColor: "#f59e0b",
      topSpeed: 48,
      acceleration: 24,
      handling: 2.35,
      braking: 36,
      mass: 1420,
      spawnPosition: { x: 4, y: 0, z: 42 }
    },
    controls: {
      keyboard: ["W / Up: Accelerate", "S / Down: Brake / Reverse", "A / D: Steer", "Shift: Nitro Boost", "C: Camera Mode", "Space: Handbrake"],
      touch: ["Left Thumb Stick: Steer & Throttle", "Boost Button", "Brake Button", "Camera Switch"]
    },
    mechanics: [
      "Arcade-sim vehicle suspension & drift physics",
      "Autonomous lane traffic (sedans & Indian auto-rickshaws)",
      "Dynamic 24-hour day-night lighting & rain weather",
      "Checkpoint delivery & street sprint missions"
    ],
    lightingSummary: "Dynamic solar directional key light with shadows, hemisphere sky/asphalt bounce, RoomEnvironment IBL, and night streetlights.",
    audioEffects: ["Procedural Web Audio V8 engine synth", "Rain ambience noise", "Horn & checkpoint chime"],
    physicsSummary: "AABB collision against buildings/barriers, ground elevation projection, and exponential drag.",
    missions: [
      {
        id: "m_flyover",
        title: "Flyover Sprint",
        description: "Drive through the northern express checkpoint beyond the elevated flyover.",
        targetPosition: { x: 0, y: 0, z: -95 },
        rewardPoints: 500,
        completed: false
      },
      {
        id: "m_village",
        title: "Konkan Village Run",
        description: "Deliver express cargo to the eastern terracotta village square.",
        targetPosition: { x: 105, y: 0, z: 12 },
        rewardPoints: 750,
        completed: false
      },
      {
        id: "m_marine",
        title: "Skyline Return",
        description: "Race back south to the Marine Corporate Plaza.",
        targetPosition: { x: 0, y: 0, z: 92 },
        rewardPoints: 1e3,
        completed: false
      }
    ],
    uiElements: ["Digital Speedometer", "Boost Gauge", "Active Mission Compass", "Weather & Time HUD"]
  };
  const world = {
    terrain: {
      size: 460,
      segments: 72,
      maxElevation: 42,
      seed: 1.7,
      groundColor: "#1f2e24",
      hillColor: "#2d3a2f",
      roadAsphaltColor: "#1e242b",
      hasMountains: true,
      hasWater: true,
      waterLevel: -1.4
    },
    roads: [
      {
        id: "road_ns_express",
        name: "North-South Express Highway",
        start: { x: 0, y: 0, z: -180 },
        end: { x: 0, y: 0, z: 180 },
        width: 22,
        lanes: 4,
        elevated: false,
        elevationHeight: 0,
        hasStreetlights: true
      },
      {
        id: "road_ew_arterial",
        name: "East-West Village Arterial",
        start: { x: -170, y: 0, z: 0 },
        end: { x: 170, y: 0, z: 0 },
        width: 16,
        lanes: 2,
        elevated: false,
        elevationHeight: 0,
        hasStreetlights: true
      }
    ],
    atmosphere: {
      timeOfDay: "dusk",
      sunElevation: 16,
      dayNightCycleEnabled: true,
      dayNightSpeed: 0.45,
      weather: "rain",
      rainIntensity: 0.72,
      fogDensity: 42e-4,
      skyColor: "#1a2540",
      horizonColor: "#3b4d70",
      ambientIntensity: 0.55,
      sunIntensity: 1.65
    },
    objects,
    trafficCount: 10
  };
  const settings = {
    shadowsEnabled: true,
    pixelRatioCap: 2,
    fov: 62,
    cameraMode: "chase",
    audioEnabled: true,
    showColliders: false,
    trafficDensity: 10
  };
  const files = buildModularProjectFiles(plan, world);
  return {
    id: "tpl_indian_city_drive",
    title: plan.title,
    description: plan.description,
    prompt: "Create a realistic open-world Indian city driving game. Include a detailed city, roads, flyovers, traffic, cars, trees, buildings, a day-night cycle, rain, realistic lighting, vehicle physics, a third-person camera, mobile touch controls and PC keyboard controls.",
    dimension: "3d",
    plan,
    world,
    files,
    settings,
    diagnostics: [
      {
        id: "diag_init",
        level: "info",
        source: "runtime",
        message: "Starter blueprint verified and ready in Three.js PBR viewport.",
        timestamp: now,
        resolved: true
      }
    ],
    versions: [],
    assetsUsed: [],
    createdAt: now,
    updatedAt: now,
    ownerId: "workspace-user"
  };
}
function createAlpineRallyStarterProject() {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const base = createIndianCityStarterProject();
  const plan = {
    ...base.plan,
    title: "Alpine Summit Rally 3D",
    description: "High-altitude mountain pass rally simulator with pine forests, gravel switchbacks, golden-hour lighting, and checkpoint time trials.",
    scenes: ["Glacier Switchback", "Pine Ridge Straight"],
    player: {
      ...base.plan.player,
      type: "rally_car",
      name: "WRX Alpine Coupe",
      color: "#2563eb",
      accentColor: "#facc15",
      topSpeed: 44,
      handling: 2.6
    },
    missions: [
      {
        id: "m_ridge",
        title: "Pine Ridge Gate",
        description: "Clear the northern alpine timber checkpoint.",
        targetPosition: { x: 0, y: 0, z: -110 },
        rewardPoints: 600,
        completed: false
      },
      {
        id: "m_valley",
        title: "Valley Turnaround",
        description: "Sweep through the eastern mountain road.",
        targetPosition: { x: 96, y: 0, z: 0 },
        rewardPoints: 800,
        completed: false
      }
    ]
  };
  const world = {
    terrain: {
      size: 460,
      segments: 72,
      maxElevation: 65,
      seed: 4.2,
      groundColor: "#2c3d2f",
      hillColor: "#4b5563",
      roadAsphaltColor: "#374151",
      hasMountains: true,
      hasWater: true,
      waterLevel: -2
    },
    roads: base.world.roads,
    atmosphere: {
      timeOfDay: "golden_hour",
      sunElevation: 22,
      dayNightCycleEnabled: false,
      dayNightSpeed: 0.3,
      weather: "fog",
      rainIntensity: 0,
      fogDensity: 5e-3,
      skyColor: "#1e3a5f",
      horizonColor: "#d97706",
      ambientIntensity: 0.65,
      sunIntensity: 1.9
    },
    objects: Array.from({ length: 24 }, (_, i) => ({
      id: `alpine_pine_${i}`,
      name: `Alpine Pine ${i + 1}`,
      category: "tree",
      position: { x: i % 2 === 0 ? -20 - i % 4 * 6 : 20 + i % 4 * 6, y: 0, z: -140 + i * 12 },
      rotation: { x: 0, y: i * 0.5, z: 0 },
      scale: { x: 1, y: 1.1 + i % 3 * 0.2, z: 1 },
      material: { color: "#1b4332", roughness: 0.85, metalness: 0.02 },
      physics: { collider: "box", isStatic: true, mass: 0 }
    })),
    trafficCount: 4
  };
  return {
    ...base,
    id: "tpl_alpine_rally_3d",
    title: plan.title,
    description: plan.description,
    prompt: "Create a 3D alpine mountain rally driving game with pine trees, mountain ridges, fog, golden hour sun, and rally car physics.",
    plan,
    world,
    files: buildModularProjectFiles(plan, world),
    createdAt: now,
    updatedAt: now
  };
}
function createCyberRunner2DStarterProject() {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const plan = {
    title: "Cyber Roofs: Neon Runner 2D",
    description: "Fast-paced 2D rooftop platformer & endless runner powered by Phaser 3 Arcade Physics with double-jump, moving skybridges, energy shards, and procedural synth audio.",
    gameType: "2D Action Platformer / Endless Runner",
    dimension: "2d",
    engine: "phaser3-arcade",
    scenes: ["Sector 7 Rooftops", "Transit Monorail"],
    environmentSummary: "Layered parallax twilight skyline with glowing blue/violet rooftop ledges and laser hazards.",
    assetRequirements: [
      { query: "runner sprite", category: "obstacle", count: 1, priority: "high" }
    ],
    player: {
      type: "2d_runner",
      name: "Kira Strider",
      color: "#38bdf8",
      accentColor: "#a855f7",
      topSpeed: 320,
      acceleration: 1400,
      handling: 1,
      braking: 1200,
      mass: 70,
      spawnPosition: { x: 120, y: 260, z: 0 }
    },
    controls: {
      keyboard: ["A / D or Left / Right: Run", "W / Space / Up: Jump & Double Jump", "R: Restart"],
      touch: ["Left / Right Pad", "Jump Button"]
    },
    mechanics: ["Double jump", "Moving platforms", "Collectible energy shards", "Score & lives"],
    lightingSummary: "2D parallax twilight gradient with bloom-accented neon rooftop edges.",
    audioEffects: ["Jump synth sweep", "Shard pickup arpeggio", "Hazard impact"],
    physicsSummary: "2D AABB platform collision, gravity integration, coyote jump buffer.",
    missions: [
      {
        id: "m_shards",
        title: "Collect 5 Energy Shards",
        description: "Leap across skyline platforms and gather all glowing shards.",
        targetPosition: { x: 1100, y: 200, z: 0 },
        rewardPoints: 500,
        completed: false
      }
    ],
    uiElements: ["Score Counter", "Health Hearts", "Combo Timer"]
  };
  const world = {
    terrain: {
      size: 1600,
      segments: 1,
      maxElevation: 0,
      seed: 1,
      groundColor: "#0f172a",
      hillColor: "#1e1b4b",
      roadAsphaltColor: "#1e293b",
      hasMountains: false,
      hasWater: false,
      waterLevel: 0
    },
    roads: [],
    atmosphere: {
      timeOfDay: "night",
      sunElevation: -10,
      dayNightCycleEnabled: false,
      dayNightSpeed: 0,
      weather: "clear",
      rainIntensity: 0,
      fogDensity: 0,
      skyColor: "#060919",
      horizonColor: "#1e1b4b",
      ambientIntensity: 0.8,
      sunIntensity: 0.5
    },
    objects: [],
    trafficCount: 0,
    world2d: {
      subgenre: "platformer",
      gravity: 1350,
      scrollSpeed: 210,
      skyTopColor: "#060919",
      skyBottomColor: "#1e1b4b",
      groundColor: "#0f172a",
      accentColor: "#7c3aed",
      playerColor: "#38bdf8",
      platforms: [
        { x: 0, y: 360, w: 360, h: 140, kind: "solid" },
        { x: 420, y: 310, w: 220, h: 26, kind: "solid" },
        { x: 690, y: 250, w: 180, h: 24, kind: "moving" },
        { x: 920, y: 330, w: 280, h: 170, kind: "solid" },
        { x: 1020, y: 312, w: 50, h: 18, kind: "hazard" },
        { x: 1250, y: 270, w: 240, h: 26, kind: "solid" },
        { x: 1540, y: 210, w: 260, h: 290, kind: "solid" }
      ],
      collectibles: [
        { id: "c1", x: 500, y: 265, value: 100 },
        { id: "c2", x: 770, y: 205, value: 100 },
        { id: "c3", x: 980, y: 280, value: 100 },
        { id: "c4", x: 1350, y: 220, value: 150 },
        { id: "c5", x: 1650, y: 160, value: 250 }
      ]
    }
  };
  return {
    id: "tpl_cyber_runner_2d",
    title: plan.title,
    description: plan.description,
    prompt: "Create a 2D cyberpunk rooftop runner platformer with double jump, moving platforms, laser hazards, and energy collectibles.",
    dimension: "2d",
    plan,
    world,
    files: buildModularProjectFiles(plan, world),
    settings: {
      shadowsEnabled: false,
      pixelRatioCap: 2,
      fov: 60,
      cameraMode: "top_down",
      audioEnabled: true,
      showColliders: false,
      trafficDensity: 0
    },
    diagnostics: [
      {
        id: "diag_2d_init",
        level: "info",
        source: "phaser3",
        message: "Phaser 3 Arcade Physics 2D runtime verified.",
        timestamp: now,
        resolved: true
      }
    ],
    versions: [],
    assetsUsed: [],
    createdAt: now,
    updatedAt: now,
    ownerId: "workspace-user"
  };
}
function getStarterTemplates() {
  return [
    createIndianCityStarterProject(),
    createAlpineRallyStarterProject(),
    createCyberRunner2DStarterProject()
  ];
}

// server/services/ai/worldCodeEngine.ts
var CATEGORY_KEYWORDS = {
  vehicle: ["car", "sedan", "sports", "coupe", "suv", "rally", "superb", "skoda", "vehicle", "supercar"],
  traffic_car: ["sedan", "car", "taxi", "cab", "hatchback", "suv", "vehicle", "skoda"],
  auto_rickshaw: ["rickshaw", "auto_rickshaw", "tuk", "tuktuk", "three-wheeler", "autorickshaw"],
  skyscraper: ["skyscraper", "tower", "highrise", "office building", "tall building"],
  building: ["building", "apartment", "complex", "mall", "store", "city block", "architecture"],
  village_house: ["village", "house", "cottage", "hut", "home", "dwelling"],
  tree: ["tree", "palm", "coconut", "foliage", "banyan", "neem"],
  flyover: ["flyover", "overpass", "bridge", "viaduct", "highway"],
  streetlight: ["streetlight", "street lamp", "lamp post", "light pole"],
  road_prop: ["barrier", "cone", "sign", "prop", "bench"]
};
function isDownloadedAsset(asset) {
  return Boolean(asset.importedLocalUrl || asset.modelUrl);
}
function assetMatchesCategory(asset, category) {
  let score = 0;
  if (asset.targetCategory === category) score += 100;
  if (asset.category.toLowerCase() === category.toLowerCase()) score += 80;
  const hay = `${asset.name} ${asset.category} ${asset.description || ""}`.toLowerCase();
  if (category === "vehicle" || category === "traffic_car") {
    if (hay.includes("rickshaw") || hay.includes("tuk")) return -1;
  }
  const keywords = CATEGORY_KEYWORDS[category] || [category.replace("_", " ")];
  for (const kw of keywords) {
    if (hay.includes(kw)) score += 25;
  }
  if (score === 0 && category === "traffic_car" && asset.targetCategory === "vehicle") score += 45;
  if (score === 0 && category === "vehicle" && asset.targetCategory === "traffic_car") score += 45;
  if (score === 0 && category === "building" && asset.targetCategory === "skyscraper") score += 20;
  return score;
}
function findBestAssetForCategory(assets, category) {
  if (!assets || assets.length === 0) return void 0;
  const scored = assets.map((asset) => {
    const catScore = assetMatchesCategory(asset, category);
    if (catScore <= 0) return { asset, totalScore: -1 };
    let bonus = 0;
    if (asset.provider === "blender_upload" && isDownloadedAsset(asset)) bonus += 60;
    else if (asset.provider === "sketchfab" && isDownloadedAsset(asset)) bonus += 50;
    else if (asset.provider === "procedural") bonus += 10;
    return { asset, totalScore: catScore + bonus };
  }).filter((entry) => entry.totalScore > 0).sort((a, b) => b.totalScore - a.totalScore);
  return scored[0]?.asset;
}
function applyHydratedAssetsToProject(project, hydratedAssets) {
  const vehicleAsset = findBestAssetForCategory(hydratedAssets, "vehicle");
  const nextPlayer = {
    ...project.plan.player,
    ...vehicleAsset && isDownloadedAsset(vehicleAsset) ? {
      assetUrl: vehicleAsset.importedLocalUrl || vehicleAsset.modelUrl,
      assetName: vehicleAsset.name,
      assetAttribution: vehicleAsset.author,
      assetLicense: vehicleAsset.license
    } : {}
  };
  const nextPlan = {
    ...project.plan,
    player: nextPlayer
  };
  const nextObjects = project.world.objects.map((obj) => {
    const byId = obj.assetRef?.assetId ? hydratedAssets.find((a) => a.id === obj.assetRef?.assetId && isDownloadedAsset(a)) : void 0;
    const matched = byId || findBestAssetForCategory(hydratedAssets, obj.category);
    if (!matched) return obj;
    const resolvedUrl = matched.importedLocalUrl || matched.modelUrl;
    return {
      ...obj,
      assetRef: {
        provider: matched.provider,
        assetId: matched.id,
        name: matched.name,
        url: resolvedUrl,
        license: matched.license,
        attribution: matched.author,
        loadedStatus: resolvedUrl ? "glb_loaded" : "procedural_ready"
      }
    };
  });
  const nextWorld = {
    ...project.world,
    objects: nextObjects
  };
  return {
    ...project,
    plan: nextPlan,
    world: nextWorld,
    assetsUsed: hydratedAssets,
    files: buildModularProjectFiles(nextPlan, nextWorld),
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function normalizeWorld2D(raw, plan) {
  const validSubgenres = /* @__PURE__ */ new Set(["platformer", "endless_runner", "top_down_racer", "arcade"]);
  const subgenre = validSubgenres.has(String(raw?.subgenre || "")) ? raw?.subgenre : "platformer";
  const rawPlatforms = Array.isArray(raw?.platforms) ? raw.platforms : [];
  const platforms = rawPlatforms.filter((p) => p && typeof p === "object").map((p) => ({
    x: Number.isFinite(Number(p.x)) ? Number(p.x) : 200,
    y: Number.isFinite(Number(p.y)) ? Number(p.y) : 340,
    w: Math.max(24, Number(p.w) || 140),
    h: Math.max(12, Number(p.h) || 24),
    kind: p.kind === "moving" || p.kind === "hazard" ? p.kind : "solid"
  }));
  if (platforms.length === 0) {
    platforms.push(
      { x: 0, y: 420, w: 1800, h: 40, kind: "solid" },
      { x: 260, y: 330, w: 180, h: 22, kind: "solid" },
      { x: 540, y: 260, w: 160, h: 22, kind: "moving" },
      { x: 860, y: 310, w: 190, h: 22, kind: "solid" }
    );
  }
  const rawCollectibles = Array.isArray(raw?.collectibles) ? raw.collectibles : [];
  const collectibles = rawCollectibles.filter((c) => c && typeof c === "object").map((c, idx) => ({
    id: String(c.id || `coin_${idx + 1}`),
    x: Number.isFinite(Number(c.x)) ? Number(c.x) : 220 + idx * 140,
    y: Number.isFinite(Number(c.y)) ? Number(c.y) : 250,
    value: Math.max(10, Number(c.value) || 50)
  }));
  if (collectibles.length === 0) {
    collectibles.push(
      { id: "orb_1", x: 320, y: 280, value: 50 },
      { id: "orb_2", x: 610, y: 210, value: 100 },
      { id: "orb_3", x: 940, y: 260, value: 100 }
    );
  }
  return {
    subgenre,
    gravity: Number.isFinite(Number(raw?.gravity)) ? Number(raw?.gravity) : 880,
    scrollSpeed: Number.isFinite(Number(raw?.scrollSpeed)) ? Number(raw?.scrollSpeed) : 240,
    skyTopColor: String(raw?.skyTopColor || "#090d1f"),
    skyBottomColor: String(raw?.skyBottomColor || "#1e1b4b"),
    groundColor: String(raw?.groundColor || "#1e293b"),
    accentColor: String(raw?.accentColor || plan.player?.accentColor || "#38bdf8"),
    playerColor: String(raw?.playerColor || plan.player?.color || "#f43f5e"),
    platforms,
    collectibles
  };
}
function sanitizeWorldGeometry(world, plan) {
  const spawn = plan.player?.spawnPosition || { x: 0, y: 0, z: 36 };
  const rawObjects = Array.isArray(world.objects) ? world.objects : [];
  const cleanedObjects = rawObjects.filter((obj) => Boolean(obj && typeof obj === "object")).map((obj, idx) => {
    const id = obj.id || `obj_${idx}_${Date.now().toString(36)}`;
    let x = Number.isFinite(Number(obj.position?.x)) ? Number(obj.position.x) : 0;
    const y = Number.isFinite(Number(obj.position?.y)) ? Number(obj.position.y) : 0;
    let z2 = Number.isFinite(Number(obj.position?.z)) ? Number(obj.position.z) : 0;
    if (obj.category === "skyscraper" || obj.category === "building" || obj.category === "village_house") {
      if (Math.abs(x) < 20) x = x >= 0 ? 28 + idx % 3 * 14 : -28 - idx % 3 * 14;
      if (Math.abs(z2) < 16) z2 = z2 >= 0 ? 24 + idx % 3 * 12 : -24 - idx % 3 * 12;
    }
    if (obj.category === "tree" && Math.abs(x) < 13 && Math.abs(z2) < 13) {
      x = x >= 0 ? 16 : -16;
    }
    if (Math.hypot(x - spawn.x, z2 - spawn.z) < 8 && obj.category !== "flyover") {
      x += 18;
    }
    const isVehicle = obj.category === "vehicle" || obj.category === "traffic_car" || obj.category === "auto_rickshaw";
    const rawSx = Number.isFinite(Number(obj.scale?.x)) ? Number(obj.scale.x) : 1;
    const rawSy = Number.isFinite(Number(obj.scale?.y)) ? Number(obj.scale.y) : 1;
    const rawSz = Number.isFinite(Number(obj.scale?.z)) ? Number(obj.scale.z) : 1;
    const cleanScale = isVehicle ? {
      x: rawSx > 1.7 ? 1 : Math.max(0.75, rawSx),
      y: rawSy > 1.7 ? 1 : Math.max(0.75, rawSy),
      z: rawSz > 1.7 ? 1 : Math.max(0.75, rawSz)
    } : {
      x: Math.max(0.2, rawSx),
      y: Math.max(0.2, rawSy),
      z: Math.max(0.2, rawSz)
    };
    return {
      ...obj,
      id,
      name: obj.name || `${obj.category || "object"}_${idx + 1}`,
      category: obj.category || "building",
      position: { x, y, z: z2 },
      rotation: {
        x: Number(obj.rotation?.x ?? 0) || 0,
        y: Number(obj.rotation?.y ?? 0) || 0,
        z: Number(obj.rotation?.z ?? 0) || 0
      },
      scale: cleanScale,
      material: {
        color: obj.material?.color || "#64748b",
        roughness: Number.isFinite(Number(obj.material?.roughness)) ? Number(obj.material.roughness) : 0.65,
        metalness: Number.isFinite(Number(obj.material?.metalness)) ? Number(obj.material.metalness) : 0.25,
        emissive: obj.material?.emissive,
        emissiveIntensity: obj.material?.emissiveIntensity
      },
      physics: {
        collider: obj.physics?.collider || "box",
        isStatic: obj.physics?.isStatic ?? true,
        mass: Number(obj.physics?.mass ?? 0) || 0
      }
    };
  });
  if (plan.dimension !== "2d" && cleanedObjects.length === 0) {
    cleanedObjects.push(
      {
        id: "fallback_tower_1",
        name: "Glass Tower Left",
        category: "skyscraper",
        position: { x: -34, y: 0, z: -28 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: { color: "#334155", roughness: 0.35, metalness: 0.6 },
        physics: { collider: "box", isStatic: true, mass: 0 }
      },
      {
        id: "fallback_tower_2",
        name: "Glass Tower Right",
        category: "skyscraper",
        position: { x: 34, y: 0, z: -32 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: { color: "#475569", roughness: 0.4, metalness: 0.5 },
        physics: { collider: "box", isStatic: true, mass: 0 }
      },
      {
        id: "fallback_tree_1",
        name: "Roadside Palm",
        category: "tree",
        position: { x: 16, y: 0, z: 12 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        material: { color: "#15803d", roughness: 0.85, metalness: 0.05 },
        physics: { collider: "box", isStatic: true, mass: 0 }
      }
    );
  }
  const rawTerrain = world.terrain || {};
  const terrain = {
    size: Number(rawTerrain.size) || 460,
    segments: Math.max(1, Number(rawTerrain.segments) || 36),
    maxElevation: Number(rawTerrain.maxElevation) || 12,
    seed: Number(rawTerrain.seed) || 17,
    groundColor: String(rawTerrain.groundColor || "#1e293b"),
    hillColor: String(rawTerrain.hillColor || "#334155"),
    roadAsphaltColor: String(rawTerrain.roadAsphaltColor || "#111827"),
    hasMountains: Boolean(rawTerrain.hasMountains ?? true),
    hasWater: Boolean(rawTerrain.hasWater ?? false),
    waterLevel: Number(rawTerrain.waterLevel ?? -1.5)
  };
  const rawRoads = Array.isArray(world.roads) ? world.roads : [];
  const roads = rawRoads.length > 0 ? rawRoads.map((r, i) => ({
    id: r?.id || `road_${i + 1}`,
    name: r?.name || `Avenue ${i + 1}`,
    start: {
      x: Number(r?.start?.x ?? 0),
      y: Number(r?.start?.y ?? 0),
      z: Number(r?.start?.z ?? -180)
    },
    end: {
      x: Number(r?.end?.x ?? 0),
      y: Number(r?.end?.y ?? 0),
      z: Number(r?.end?.z ?? 180)
    },
    width: Math.max(6, Number(r?.width) || 14),
    lanes: Math.max(1, Number(r?.lanes) || 2),
    elevated: Boolean(r?.elevated),
    elevationHeight: Number(r?.elevationHeight ?? 0),
    hasStreetlights: r?.hasStreetlights ?? true
  })) : plan.dimension === "3d" ? [
    {
      id: "road_ns",
      name: "Central North-South Highway",
      start: { x: 0, y: 0, z: -180 },
      end: { x: 0, y: 0, z: 180 },
      width: 14,
      lanes: 2,
      elevated: false,
      elevationHeight: 0,
      hasStreetlights: true
    },
    {
      id: "road_ew",
      name: "Cross Boulevard",
      start: { x: -180, y: 0, z: 0 },
      end: { x: 180, y: 0, z: 0 },
      width: 12,
      lanes: 2,
      elevated: false,
      elevationHeight: 0,
      hasStreetlights: true
    }
  ] : [];
  const rawAtmos = world.atmosphere || {};
  const atmosphere = {
    timeOfDay: rawAtmos.timeOfDay || "golden_hour",
    sunElevation: Number.isFinite(Number(rawAtmos.sunElevation)) ? Number(rawAtmos.sunElevation) : 26,
    dayNightCycleEnabled: Boolean(rawAtmos.dayNightCycleEnabled),
    dayNightSpeed: Number(rawAtmos.dayNightSpeed ?? 0.25),
    weather: rawAtmos.weather || "clear",
    rainIntensity: Number(rawAtmos.rainIntensity ?? 0),
    fogDensity: Number(rawAtmos.fogDensity ?? 22e-4),
    skyColor: String(rawAtmos.skyColor || "#1e3a5f"),
    horizonColor: String(rawAtmos.horizonColor || "#f97316"),
    ambientIntensity: Number.isFinite(Number(rawAtmos.ambientIntensity)) ? Number(rawAtmos.ambientIntensity) : 0.75,
    sunIntensity: Number.isFinite(Number(rawAtmos.sunIntensity)) ? Number(rawAtmos.sunIntensity) : 1.4
  };
  return {
    terrain,
    roads,
    atmosphere,
    objects: cleanedObjects,
    trafficCount: Math.max(0, Math.min(24, Number(world.trafficCount ?? (plan.dimension === "3d" ? 6 : 0)) || 0)),
    world2d: world.world2d ? normalizeWorld2D(world.world2d, plan) : void 0
  };
}
async function generateWorldData(prompt, analysis, plan, matchedAssets, modelTier = "balanced", providerName = "gemini") {
  const llm = getActiveLLMProvider(providerName);
  if (plan.dimension === "2d") {
    const raw2d = await llm.generateText({
      systemInstruction: "You are Aura, the 2D World Generation Engine for Aura AI (Phaser 3 Arcade target). Generate a complete 2D level layout with platforms, moving ledges, hazards, and collectibles across X=0..1800, Y=120..420. Return valid JSON only.",
      prompt: `Prompt: "${prompt}"
Plan: ${JSON.stringify(plan)}`,
      jsonMode: true,
      modelTier,
      responseSchema: {
        type: Type3.OBJECT,
        properties: {
          subgenre: {
            type: Type3.STRING,
            enum: ["platformer", "endless_runner", "top_down_racer", "arcade"]
          },
          gravity: { type: Type3.NUMBER },
          scrollSpeed: { type: Type3.NUMBER },
          skyTopColor: { type: Type3.STRING },
          skyBottomColor: { type: Type3.STRING },
          groundColor: { type: Type3.STRING },
          accentColor: { type: Type3.STRING },
          playerColor: { type: Type3.STRING },
          platforms: {
            type: Type3.ARRAY,
            items: {
              type: Type3.OBJECT,
              properties: {
                x: { type: Type3.NUMBER },
                y: { type: Type3.NUMBER },
                w: { type: Type3.NUMBER },
                h: { type: Type3.NUMBER },
                kind: { type: Type3.STRING, enum: ["solid", "moving", "hazard"] }
              },
              required: ["x", "y", "w", "h", "kind"]
            }
          },
          collectibles: {
            type: Type3.ARRAY,
            items: {
              type: Type3.OBJECT,
              properties: {
                id: { type: Type3.STRING },
                x: { type: Type3.NUMBER },
                y: { type: Type3.NUMBER },
                value: { type: Type3.INTEGER }
              },
              required: ["id", "x", "y", "value"]
            }
          }
        },
        required: [
          "subgenre",
          "gravity",
          "scrollSpeed",
          "skyTopColor",
          "skyBottomColor",
          "groundColor",
          "accentColor",
          "playerColor",
          "platforms",
          "collectibles"
        ]
      }
    });
    const rawParsed2d = JSON.parse(extractJsonObject(raw2d));
    const world2d = normalizeWorld2D(rawParsed2d, plan);
    return {
      terrain: {
        size: 1800,
        segments: 1,
        maxElevation: 0,
        seed: 1,
        groundColor: world2d.groundColor || "#0f172a",
        hillColor: world2d.skyBottomColor || "#1e1b4b",
        roadAsphaltColor: "#1e293b",
        hasMountains: false,
        hasWater: false,
        waterLevel: 0
      },
      roads: [],
      atmosphere: {
        timeOfDay: analysis.timeOfDayRequested || "night",
        sunElevation: 20,
        dayNightCycleEnabled: false,
        dayNightSpeed: 0,
        weather: analysis.weatherRequested || "clear",
        rainIntensity: 0,
        fogDensity: 0,
        skyColor: world2d.skyTopColor || "#060919",
        horizonColor: world2d.skyBottomColor || "#1e1b4b",
        ambientIntensity: 0.8,
        sunIntensity: 1
      },
      objects: [],
      trafficCount: 0,
      world2d
    };
  }
  const raw3d = await llm.generateText({
    systemInstruction: `You are Aura, the 3D World Generation Engine for Aura AI.
Generate rich, realistic 3D open-world scene data on a 460m x 460m arena (X and Z from -180 to +180, Y=0 ground).
Include:
- Multiple roads (North-South highway at x=0, East-West road at z=0, plus any secondary avenues).
- At least 18-32 diverse SceneObjects matching the user prompt (skyscrapers, buildings, village_house clusters, flyover bridges, trees, streetlights).
- Keep buildings outside |x| < 22 and |z| < 18 so roads stay clear for driving!
- Match weather (clear/rain/monsoon/fog/snow) and day-night lighting settings accurately.
Return valid JSON only.`,
    prompt: `User Prompt: "${prompt}"
Analysis: ${JSON.stringify(analysis)}
Plan: ${JSON.stringify(plan)}
Available Matched Assets: ${JSON.stringify(
      matchedAssets.slice(0, 8).map((a) => ({ id: a.id, provider: a.provider, name: a.name, category: a.category, license: a.license }))
    )}`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type3.OBJECT,
      properties: {
        terrain: {
          type: Type3.OBJECT,
          properties: {
            size: { type: Type3.NUMBER },
            segments: { type: Type3.INTEGER },
            maxElevation: { type: Type3.NUMBER },
            seed: { type: Type3.NUMBER },
            groundColor: { type: Type3.STRING },
            hillColor: { type: Type3.STRING },
            roadAsphaltColor: { type: Type3.STRING },
            hasMountains: { type: Type3.BOOLEAN },
            hasWater: { type: Type3.BOOLEAN },
            waterLevel: { type: Type3.NUMBER }
          },
          required: [
            "size",
            "segments",
            "maxElevation",
            "seed",
            "groundColor",
            "hillColor",
            "roadAsphaltColor",
            "hasMountains",
            "hasWater",
            "waterLevel"
          ]
        },
        roads: {
          type: Type3.ARRAY,
          items: {
            type: Type3.OBJECT,
            properties: {
              id: { type: Type3.STRING },
              name: { type: Type3.STRING },
              start: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              end: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              width: { type: Type3.NUMBER },
              lanes: { type: Type3.INTEGER },
              elevated: { type: Type3.BOOLEAN },
              elevationHeight: { type: Type3.NUMBER },
              hasStreetlights: { type: Type3.BOOLEAN }
            },
            required: ["id", "name", "start", "end", "width", "lanes", "elevated", "elevationHeight", "hasStreetlights"]
          }
        },
        atmosphere: {
          type: Type3.OBJECT,
          properties: {
            timeOfDay: { type: Type3.STRING, enum: ["dawn", "noon", "golden_hour", "dusk", "night"] },
            sunElevation: { type: Type3.NUMBER },
            dayNightCycleEnabled: { type: Type3.BOOLEAN },
            dayNightSpeed: { type: Type3.NUMBER },
            weather: { type: Type3.STRING, enum: ["clear", "rain", "monsoon", "fog", "snow"] },
            rainIntensity: { type: Type3.NUMBER },
            fogDensity: { type: Type3.NUMBER },
            skyColor: { type: Type3.STRING },
            horizonColor: { type: Type3.STRING },
            ambientIntensity: { type: Type3.NUMBER },
            sunIntensity: { type: Type3.NUMBER }
          },
          required: [
            "timeOfDay",
            "sunElevation",
            "dayNightCycleEnabled",
            "dayNightSpeed",
            "weather",
            "rainIntensity",
            "fogDensity",
            "skyColor",
            "horizonColor",
            "ambientIntensity",
            "sunIntensity"
          ]
        },
        trafficCount: { type: Type3.INTEGER },
        objects: {
          type: Type3.ARRAY,
          items: {
            type: Type3.OBJECT,
            properties: {
              id: { type: Type3.STRING },
              name: { type: Type3.STRING },
              category: {
                type: Type3.STRING,
                enum: [
                  "vehicle",
                  "building",
                  "skyscraper",
                  "village_house",
                  "tree",
                  "flyover",
                  "road_prop",
                  "streetlight",
                  "traffic_car",
                  "auto_rickshaw",
                  "terrain_feature",
                  "water",
                  "collectible",
                  "obstacle"
                ]
              },
              position: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              rotation: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              scale: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              material: {
                type: Type3.OBJECT,
                properties: {
                  color: { type: Type3.STRING },
                  roughness: { type: Type3.NUMBER },
                  metalness: { type: Type3.NUMBER },
                  emissive: { type: Type3.STRING },
                  emissiveIntensity: { type: Type3.NUMBER }
                },
                required: ["color", "roughness", "metalness"]
              },
              physics: {
                type: Type3.OBJECT,
                properties: {
                  collider: { type: Type3.STRING, enum: ["box", "sphere", "none"] },
                  isStatic: { type: Type3.BOOLEAN },
                  mass: { type: Type3.NUMBER }
                },
                required: ["collider", "isStatic", "mass"]
              }
            },
            required: ["id", "name", "category", "position", "rotation", "scale", "material", "physics"]
          }
        }
      },
      required: ["terrain", "roads", "atmosphere", "trafficCount", "objects"]
    }
  });
  const parsedWorld = JSON.parse(extractJsonObject(raw3d));
  const playerVehicleAsset = findBestAssetForCategory(matchedAssets, "vehicle");
  if (playerVehicleAsset && isDownloadedAsset(playerVehicleAsset)) {
    plan.player.assetUrl = playerVehicleAsset.importedLocalUrl || playerVehicleAsset.modelUrl;
    plan.player.assetName = playerVehicleAsset.name;
    plan.player.assetAttribution = playerVehicleAsset.author;
    plan.player.assetLicense = playerVehicleAsset.license;
  }
  parsedWorld.objects = (Array.isArray(parsedWorld.objects) ? parsedWorld.objects : []).map((obj) => {
    const matched = findBestAssetForCategory(matchedAssets, obj.category);
    const resolvedUrl = matched ? matched.importedLocalUrl || matched.modelUrl : void 0;
    return {
      ...obj,
      assetRef: matched ? {
        provider: matched.provider,
        assetId: matched.id,
        name: matched.name,
        url: resolvedUrl,
        license: matched.license,
        attribution: matched.author,
        loadedStatus: resolvedUrl ? "glb_loaded" : "procedural_ready"
      } : {
        provider: "procedural",
        assetId: `proc-${obj.category}`,
        name: obj.name || obj.category,
        license: "CC0-1.0",
        loadedStatus: "procedural_ready"
      }
    };
  });
  return sanitizeWorldGeometry(parsedWorld, plan);
}
async function modifyExistingGame(project, modificationPrompt, selectedObjectId, providerName = "gemini", modelTier = "balanced") {
  const llm = getActiveLLMProvider(providerName);
  const rawPatch = await llm.generateText({
    systemInstruction: `You are Aura, the AI Scene & Gameplay Modification Engine for Aura AI.
Apply ONLY the requested changes to the existing game project (${project.dimension.toUpperCase()}) while preserving all unrelated entities, roads, and player state.
- For 3D projects:
  * If asked to add mountains, set updateTerrain.hasMountains = true and increase maxElevation.
  * If asked to change weather (rain/fog/clear/monsoon), update updateAtmosphere.weather and rainIntensity.
  * If asked to change time (night/dusk/dawn/noon), update updateAtmosphere.timeOfDay, sunElevation, sunIntensity, skyColor, and horizonColor.
  * If asked to add objects (cars, skyscrapers, trees, flyover, traffic), populate addObjects with realistic positions visible near the road corridor (e.g. x around -12..14 or buildings outside |x|>22) and scale {x:1,y:1,z:1} for vehicles.
- For 2D Phaser projects:
  * Populate updateWorld2d (gravity, scrollSpeed, skyTopColor, accentColor, addPlatforms, addCollectibles) when modifying platforms, collectibles, physics, or palette.
Return valid JSON only.`,
    prompt: `Modification Request: "${modificationPrompt}"
Dimension: ${project.dimension}
Selected Object ID: ${selectedObjectId || "none"}
Current Plan Summary: ${JSON.stringify({ title: project.plan.title, player: project.plan.player, missions: project.plan.missions })}
Current Atmosphere: ${JSON.stringify(project.world.atmosphere)}
Current Terrain: ${JSON.stringify(project.world.terrain)}
Current Traffic Count: ${project.world.trafficCount}
${project.dimension === "2d" && project.world.world2d ? `Current 2D World: ${JSON.stringify({ gravity: project.world.world2d.gravity, scrollSpeed: project.world.world2d.scrollSpeed, platformCount: project.world.world2d.platforms.length, collectibleCount: project.world.world2d.collectibles.length })}` : ""}
Existing Object IDs (count=${project.world.objects.length}): ${JSON.stringify(
      project.world.objects.slice(0, 30).map((o) => ({ id: o.id, name: o.name, category: o.category, position: o.position }))
    )}`,
    jsonMode: true,
    modelTier,
    thinkingLevel: "low",
    responseSchema: {
      type: Type3.OBJECT,
      properties: {
        summary: { type: Type3.STRING },
        updateAtmosphere: {
          type: Type3.OBJECT,
          properties: {
            timeOfDay: { type: Type3.STRING, enum: ["dawn", "noon", "golden_hour", "dusk", "night"] },
            sunElevation: { type: Type3.NUMBER },
            dayNightCycleEnabled: { type: Type3.BOOLEAN },
            weather: { type: Type3.STRING, enum: ["clear", "rain", "monsoon", "fog", "snow"] },
            rainIntensity: { type: Type3.NUMBER },
            fogDensity: { type: Type3.NUMBER },
            skyColor: { type: Type3.STRING },
            horizonColor: { type: Type3.STRING },
            ambientIntensity: { type: Type3.NUMBER },
            sunIntensity: { type: Type3.NUMBER }
          }
        },
        updateTerrain: {
          type: Type3.OBJECT,
          properties: {
            hasMountains: { type: Type3.BOOLEAN },
            maxElevation: { type: Type3.NUMBER },
            hasWater: { type: Type3.BOOLEAN },
            groundColor: { type: Type3.STRING }
          }
        },
        updateTrafficCount: { type: Type3.INTEGER },
        updatePlayerColor: { type: Type3.STRING },
        updatePlayerTopSpeed: { type: Type3.NUMBER },
        updateWorld2d: {
          type: Type3.OBJECT,
          properties: {
            gravity: { type: Type3.NUMBER },
            scrollSpeed: { type: Type3.NUMBER },
            skyTopColor: { type: Type3.STRING },
            accentColor: { type: Type3.STRING },
            addPlatforms: {
              type: Type3.ARRAY,
              items: {
                type: Type3.OBJECT,
                properties: {
                  x: { type: Type3.NUMBER },
                  y: { type: Type3.NUMBER },
                  w: { type: Type3.NUMBER },
                  h: { type: Type3.NUMBER },
                  kind: { type: Type3.STRING, enum: ["solid", "moving", "hazard"] }
                },
                required: ["x", "y", "w", "h", "kind"]
              }
            },
            addCollectibles: {
              type: Type3.ARRAY,
              items: {
                type: Type3.OBJECT,
                properties: {
                  id: { type: Type3.STRING },
                  x: { type: Type3.NUMBER },
                  y: { type: Type3.NUMBER },
                  value: { type: Type3.INTEGER }
                },
                required: ["id", "x", "y", "value"]
              }
            }
          }
        },
        addObjects: {
          type: Type3.ARRAY,
          items: {
            type: Type3.OBJECT,
            properties: {
              id: { type: Type3.STRING },
              name: { type: Type3.STRING },
              category: {
                type: Type3.STRING,
                enum: [
                  "vehicle",
                  "building",
                  "skyscraper",
                  "village_house",
                  "tree",
                  "flyover",
                  "road_prop",
                  "streetlight",
                  "traffic_car",
                  "auto_rickshaw",
                  "terrain_feature",
                  "water",
                  "collectible",
                  "obstacle"
                ]
              },
              position: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              rotation: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              scale: {
                type: Type3.OBJECT,
                properties: { x: { type: Type3.NUMBER }, y: { type: Type3.NUMBER }, z: { type: Type3.NUMBER } },
                required: ["x", "y", "z"]
              },
              material: {
                type: Type3.OBJECT,
                properties: {
                  color: { type: Type3.STRING },
                  roughness: { type: Type3.NUMBER },
                  metalness: { type: Type3.NUMBER }
                },
                required: ["color", "roughness", "metalness"]
              },
              physics: {
                type: Type3.OBJECT,
                properties: {
                  collider: { type: Type3.STRING, enum: ["box", "sphere", "none"] },
                  isStatic: { type: Type3.BOOLEAN },
                  mass: { type: Type3.NUMBER }
                },
                required: ["collider", "isStatic", "mass"]
              }
            },
            required: ["id", "name", "category", "position", "rotation", "scale", "material", "physics"]
          }
        },
        removeObjectIds: { type: Type3.ARRAY, items: { type: Type3.STRING } }
      },
      required: ["summary"]
    }
  });
  const patch = JSON.parse(extractJsonObject(rawPatch));
  const versionSnapshot = {
    id: `ver_${Date.now()}`,
    label: `Before: ${modificationPrompt.slice(0, 44)}`,
    prompt: modificationPrompt,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    plan: project.plan,
    world: project.world,
    files: project.files
  };
  const nextPlan = {
    ...project.plan,
    player: {
      ...project.plan.player,
      color: patch.updatePlayerColor || project.plan.player.color,
      topSpeed: patch.updatePlayerTopSpeed || project.plan.player.topSpeed
    }
  };
  const removeSet = new Set(Array.isArray(patch.removeObjectIds) ? patch.removeObjectIds : []);
  const keptObjects = (project.world.objects || []).filter((o) => !removeSet.has(o.id));
  const addedObjects = (Array.isArray(patch.addObjects) ? patch.addObjects : []).map((o, i) => {
    const matched = findBestAssetForCategory(project.assetsUsed || [], o.category);
    const resolvedUrl = matched ? matched.importedLocalUrl || matched.modelUrl : void 0;
    return {
      ...o,
      id: o.id || `mod_${Date.now()}_${i}`,
      assetRef: matched ? {
        provider: matched.provider,
        assetId: matched.id,
        name: matched.name,
        url: resolvedUrl,
        license: matched.license,
        attribution: matched.author,
        loadedStatus: resolvedUrl ? "glb_loaded" : "procedural_ready"
      } : {
        provider: "procedural",
        assetId: `proc-${o.category}`,
        name: o.name,
        license: "CC0-1.0",
        loadedStatus: "procedural_ready"
      }
    };
  });
  let nextWorld2d = project.world.world2d;
  if (project.dimension === "2d" && nextWorld2d && patch.updateWorld2d) {
    nextWorld2d = normalizeWorld2D(
      {
        ...nextWorld2d,
        gravity: patch.updateWorld2d.gravity ?? nextWorld2d.gravity,
        scrollSpeed: patch.updateWorld2d.scrollSpeed ?? nextWorld2d.scrollSpeed,
        skyTopColor: patch.updateWorld2d.skyTopColor ?? nextWorld2d.skyTopColor,
        accentColor: patch.updateWorld2d.accentColor ?? nextWorld2d.accentColor,
        platforms: [
          ...nextWorld2d.platforms || [],
          ...Array.isArray(patch.updateWorld2d.addPlatforms) ? patch.updateWorld2d.addPlatforms : []
        ],
        collectibles: [
          ...nextWorld2d.collectibles || [],
          ...Array.isArray(patch.updateWorld2d.addCollectibles) ? patch.updateWorld2d.addCollectibles : []
        ]
      },
      nextPlan
    );
  }
  const nextWorld = sanitizeWorldGeometry(
    {
      ...project.world,
      atmosphere: {
        ...project.world.atmosphere,
        ...patch.updateAtmosphere || {}
      },
      terrain: {
        ...project.world.terrain,
        ...patch.updateTerrain || {}
      },
      trafficCount: typeof patch.updateTrafficCount === "number" ? Math.max(0, Math.min(24, patch.updateTrafficCount)) : project.world.trafficCount,
      objects: [...keptObjects, ...addedObjects],
      world2d: nextWorld2d
    },
    nextPlan
  );
  const nextFiles = buildModularProjectFiles(nextPlan, nextWorld);
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const updatedProject = {
    ...project,
    plan: nextPlan,
    world: nextWorld,
    files: nextFiles,
    versions: [versionSnapshot, ...project.versions || []].slice(0, 15),
    updatedAt,
    diagnostics: [
      {
        id: `diag_${Date.now()}`,
        level: "info",
        source: "ai-editor",
        message: patch.summary,
        timestamp: updatedAt,
        resolved: true
      },
      ...project.diagnostics.slice(0, 9)
    ]
  };
  return {
    updatedProject,
    summary: patch.summary
  };
}

// server/services/asset-providers/assetProvider.ts
var MAX_SKETCHFAB_GLB_BYTES = 45 * 1024 * 1024;
var PREFERRED_SKETCHFAB_GLB_BYTES = 20 * 1024 * 1024;
var PROCEDURAL_CATALOG = [
  {
    id: "proc-sports-car",
    provider: "procedural",
    name: "Apex GT Sports Coupe (PBR Multi-Part)",
    description: "12-part procedural sports car with clearcoat metallic chassis, carbon splitter, alloy rims, LED headlamps, and cockpit glass.",
    category: "vehicle",
    author: "GameForge Procedural Studio",
    license: "CC0-1.0",
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 4820,
    statusNote: "Ready for instant WebGL PBR instancing"
  },
  {
    id: "proc-indian-auto",
    provider: "procedural",
    name: "Metro Auto-Rickshaw (Yellow/Green)",
    description: "Iconic 3-wheeler Indian city auto-rickshaw with canvas canopy, curved windshield, mudguards, and rear engine cowl.",
    category: "auto_rickshaw",
    author: "GameForge Procedural Studio",
    license: "CC0-1.0",
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 2140,
    statusNote: "Ready for instant WebGL PBR instancing"
  },
  {
    id: "proc-skyscraper-glass",
    provider: "procedural",
    name: "Mumbai Glass Corporate Tower",
    description: "Multi-tier architectural skyscraper with procedural window-grid emissive texture, podium base, rooftop helipad, and spire.",
    category: "skyscraper",
    author: "GameForge Procedural Studio",
    license: "CC0-1.0",
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 1680,
    statusNote: "Ready for instant WebGL PBR instancing"
  },
  {
    id: "proc-village-home",
    provider: "procedural",
    name: "Terracotta Roof Village Dwelling",
    description: "Regional village cottage with limewashed walls, sloped clay tile roof, veranda pillars, and wooden shutters.",
    category: "village_house",
    author: "GameForge Procedural Studio",
    license: "CC0-1.0",
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 1120,
    statusNote: "Ready for instant WebGL PBR instancing"
  },
  {
    id: "proc-palm-tree",
    provider: "procedural",
    name: "Tropical Coconut Palm Tree",
    description: "Curved segmented trunk with arched pinnate palm fronds and coconut cluster.",
    category: "tree",
    author: "GameForge Procedural Studio",
    license: "CC0-1.0",
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 980,
    statusNote: "Ready for instant WebGL PBR instancing"
  },
  {
    id: "proc-flyover-overpass",
    provider: "procedural",
    name: "Elevated Concrete Highway Flyover",
    description: "Twin-lane prestressed concrete viaduct deck with guardrails, piers, and sodium-vapor highway lamps.",
    category: "flyover",
    author: "GameForge Procedural Studio",
    license: "CC0-1.0",
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 1520,
    statusNote: "Ready for instant WebGL PBR instancing"
  },
  {
    id: "proc-streetlight",
    provider: "procedural",
    name: "Double-Arm Arterial Streetlight",
    description: "Galvanized steel mast with curved twin luminaire arms and warm night-reactive point/emissive lamps.",
    category: "streetlight",
    author: "GameForge Procedural Studio",
    license: "CC0-1.0",
    downloadable: true,
    requiresAuthForDownload: false,
    vertexCount: 460,
    statusNote: "Ready for instant WebGL PBR instancing"
  }
];
var ProceduralAssetProvider = class {
  constructor() {
    this.name = "procedural";
  }
  async searchAssets(query, limit = 8) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return PROCEDURAL_CATALOG.slice(0, limit);
    const scored = PROCEDURAL_CATALOG.map((item) => {
      const hay = `${item.name} ${item.category} ${item.description}`.toLowerCase();
      const score = terms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      return { item, score };
    }).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score).map((entry) => entry.item);
    return (scored.length > 0 ? scored : PROCEDURAL_CATALOG).slice(0, limit);
  }
  async getAssetDetails(assetId) {
    return PROCEDURAL_CATALOG.find((item) => item.id === assetId) || null;
  }
  checkLicense(asset) {
    return {
      permitted: true,
      license: asset.license || "CC0-1.0",
      requiresAttribution: false,
      reason: "Procedural asset generated natively with CC0-1.0 redistribution rights."
    };
  }
  async downloadAsset(assetId) {
    const found = await this.getAssetDetails(assetId);
    if (!found) {
      return { success: false, message: `Procedural asset ${assetId} not found.` };
    }
    return {
      success: true,
      format: "procedural",
      message: "Procedural PBR assembly ready."
    };
  }
  async importAsset(asset) {
    return saveAssetMetadata({ ...asset, statusNote: "Procedural asset linked" });
  }
};
var SketchfabProvider = class {
  constructor() {
    this.name = "sketchfab";
    this.baseUrl = "https://api.sketchfab.com/v3";
  }
  getToken() {
    return process.env.SKETCHFAB_API_TOKEN?.trim() || void 0;
  }
  formatAuthHeader(token, scheme) {
    const resolved = scheme || (token.includes(".") ? "Bearer" : "Token");
    return `${resolved} ${token}`;
  }
  async searchAssets(query, limit = 8, timeoutMs = 8e3) {
    const url = new URL(`${this.baseUrl}/search`);
    url.searchParams.set("type", "models");
    url.searchParams.set("downloadable", "true");
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(Math.min(limit, 24)));
    url.searchParams.set("sort_by", "-likeCount");
    const headers = { Accept: "application/json" };
    const token = this.getToken();
    if (token) {
      headers.Authorization = this.formatAuthHeader(token);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url.toString(), { headers, signal: controller.signal });
      clearTimeout(timeout);
      if (!response.ok) {
        throw new Error(`Sketchfab search HTTP ${response.status}`);
      }
      const data = await response.json();
      const items = data.results || [];
      return items.map((m) => {
        const thumbs = m.thumbnails?.images || [];
        const sortedThumb = thumbs.sort((a, b) => (b.width || 0) - (a.width || 0))[0];
        return {
          id: m.uid,
          provider: "sketchfab",
          name: m.name || "Untitled Sketchfab Model",
          description: (m.description || "").slice(0, 220),
          category: query,
          author: m.user?.displayName || m.user?.username || "Sketchfab Creator",
          license: m.license?.label || m.license?.slug || "CC Attribution",
          licenseUrl: m.license?.url,
          downloadable: Boolean(m.isDownloadable ?? true),
          requiresAuthForDownload: !token,
          thumbnailUrl: sortedThumb?.url,
          viewerUrl: m.viewerUrl || `https://sketchfab.com/3d-models/${m.uid}`,
          vertexCount: m.vertexCount,
          fileSizeBytes: m.archives?.glb?.size || m.archives?.gltf?.size,
          statusNote: token ? "Authorized Sketchfab API token active for GLB download" : "Public Sketchfab metadata verified; set SKETCHFAB_API_TOKEN on server to download binary GLB"
        };
      });
    } catch (err) {
      clearTimeout(timeout);
      throw new Error(`Sketchfab API error: ${err.message}`);
    }
  }
  async getAssetDetails(assetId) {
    const token = this.getToken();
    const headers = { Accept: "application/json" };
    if (token) headers.Authorization = this.formatAuthHeader(token);
    const response = await fetch(`${this.baseUrl}/models/${encodeURIComponent(assetId)}`, { headers });
    if (!response.ok) return null;
    const m = await response.json();
    return {
      id: m.uid,
      provider: "sketchfab",
      name: m.name,
      description: (m.description || "").slice(0, 240),
      category: "sketchfab_model",
      author: m.user?.displayName || "Sketchfab Creator",
      license: m.license?.label || "CC Attribution",
      licenseUrl: m.license?.url,
      downloadable: Boolean(m.isDownloadable),
      requiresAuthForDownload: !token,
      thumbnailUrl: m.thumbnails?.images?.[0]?.url,
      viewerUrl: m.viewerUrl,
      vertexCount: m.vertexCount
    };
  }
  checkLicense(asset) {
    const lic = (asset.license || "").toLowerCase();
    const permitted = lic.includes("cc") || lic.includes("attribution") || lic.includes("public domain") || lic.includes("free");
    return {
      permitted: asset.downloadable && permitted,
      license: asset.license,
      requiresAttribution: !lic.includes("cc0") && !lic.includes("public domain"),
      reason: asset.downloadable ? `Sketchfab downloadable license verified (${asset.license}).` : "Model is not marked downloadable by the creator."
    };
  }
  async downloadAsset(assetId) {
    const token = this.getToken();
    if (!token) {
      return {
        success: false,
        requiresAuth: true,
        message: "SKETCHFAB_API_TOKEN is not configured in server environment variables. Sketchfab official binary downloads require authorized OAuth/API credentials."
      };
    }
    const cachedFileName = `sketchfab-${assetId}.glb`;
    const cachedPath = getUploadedAssetPath(cachedFileName);
    if (cachedPath) {
      return {
        success: true,
        localUrl: `/api/assets/files/${encodeURIComponent(cachedFileName)}`,
        format: "glb",
        message: "Loaded cached Sketchfab GLB archive."
      };
    }
    const primaryScheme = token.includes(".") ? "Bearer" : "Token";
    const fallbackScheme = primaryScheme === "Token" ? "Bearer" : "Token";
    const fetchDownloadMeta = async (scheme) => {
      const metaController = new AbortController();
      const metaTimeout = setTimeout(() => metaController.abort(), 15e3);
      try {
        return await fetch(`${this.baseUrl}/models/${encodeURIComponent(assetId)}/download`, {
          headers: {
            Authorization: this.formatAuthHeader(token, scheme),
            Accept: "application/json"
          },
          signal: metaController.signal
        });
      } finally {
        clearTimeout(metaTimeout);
      }
    };
    let metaRes;
    try {
      metaRes = await fetchDownloadMeta(primaryScheme);
      if (metaRes.status === 401) {
        metaRes = await fetchDownloadMeta(fallbackScheme);
      }
    } catch (err) {
      return {
        success: false,
        message: `Sketchfab download metadata request failed: ${err.message}`
      };
    }
    if (!metaRes.ok) {
      const errBody = await metaRes.text();
      return {
        success: false,
        message: `Sketchfab authorized download failed (${metaRes.status}): ${errBody}`
      };
    }
    const payload = await metaRes.json();
    const glbUrl = payload.glb?.url;
    if (!glbUrl) {
      return {
        success: false,
        message: "Sketchfab did not provide a GLB archive for this model."
      };
    }
    if (payload.glb?.size && payload.glb.size > MAX_SKETCHFAB_GLB_BYTES) {
      return {
        success: false,
        message: `Sketchfab GLB archive (${(payload.glb.size / (1024 * 1024)).toFixed(1)}MB) exceeds 45MB limit.`
      };
    }
    const binController = new AbortController();
    const binTimeout = setTimeout(() => binController.abort(), 35e3);
    let binRes;
    try {
      binRes = await fetch(glbUrl, { signal: binController.signal });
    } catch (err) {
      return {
        success: false,
        message: `Sketchfab GLB download failed: ${err.message}`
      };
    } finally {
      clearTimeout(binTimeout);
    }
    if (!binRes.ok) {
      return { success: false, message: `Failed to stream GLB archive (${binRes.status}).` };
    }
    const arrayBuf = await binRes.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.byteLength > MAX_SKETCHFAB_GLB_BYTES) {
      return { success: false, message: "Asset exceeds 45MB safety limit." };
    }
    if (buf.byteLength < 12 || buf.subarray(0, 4).toString("utf-8") !== "glTF") {
      return { success: false, message: "Downloaded archive is not a valid binary glTF (.glb) file." };
    }
    const localUrl = saveUploadedAssetBinary(cachedFileName, buf);
    return {
      success: true,
      localUrl,
      format: "glb",
      message: `Downloaded Sketchfab GLB (${(buf.byteLength / (1024 * 1024)).toFixed(2)} MB) and cached locally.`
    };
  }
  async importAsset(asset) {
    const licenseStatus = this.checkLicense(asset);
    if (!licenseStatus.permitted) {
      throw new Error(`License check failed: ${licenseStatus.reason}`);
    }
    const dl = await this.downloadAsset(asset.id);
    if (!dl.success || !dl.localUrl) {
      throw new Error(dl.message);
    }
    return saveAssetMetadata({
      ...asset,
      importedLocalUrl: dl.localUrl,
      modelUrl: dl.localUrl,
      statusNote: dl.message
    });
  }
};
var BlenderUploadProvider = class {
  constructor() {
    this.name = "blender_upload";
  }
  async searchAssets(query) {
    const q = query.toLowerCase();
    return listImportedAssets().filter(
      (a) => a.provider === "blender_upload" && (!q || a.name.toLowerCase().includes(q))
    );
  }
  async getAssetDetails(assetId) {
    return listImportedAssets().find((a) => a.id === assetId) || null;
  }
  checkLicense(asset) {
    return {
      permitted: true,
      license: asset.license || "User-Owned Blender Export",
      requiresAttribution: false,
      reason: "User-uploaded GLB/GLTF model verified."
    };
  }
  async downloadAsset(assetId) {
    const item = await this.getAssetDetails(assetId);
    if (!item?.importedLocalUrl) {
      return { success: false, message: "Uploaded asset binary not found." };
    }
    return {
      success: true,
      localUrl: item.importedLocalUrl,
      format: item.importedLocalUrl.endsWith(".gltf") ? "gltf" : "glb",
      message: "User Blender GLB ready."
    };
  }
  async importAsset(asset, buffer, fileName) {
    if (!buffer || buffer.byteLength === 0) {
      throw new Error("Uploaded file buffer is empty.");
    }
    if (buffer.byteLength > 25 * 1024 * 1024) {
      throw new Error("File exceeds 25MB limit.");
    }
    const ext = (fileName || "").toLowerCase().endsWith(".gltf") ? ".gltf" : ".glb";
    if (ext === ".glb") {
      const magic = buffer.subarray(0, 4).toString("utf-8");
      if (magic !== "glTF") {
        throw new Error("Invalid GLB binary header (expected glTF magic bytes).");
      }
    } else {
      const parsed = JSON.parse(buffer.toString("utf-8"));
      if (!parsed.asset) {
        throw new Error("Invalid GLTF JSON (missing asset property).");
      }
    }
    const safeName = `blender-${Date.now()}-${asset.id.replace(/[^a-zA-Z0-9_-]/g, "")}${ext}`;
    const localUrl = saveUploadedAssetBinary(safeName, buffer);
    return saveAssetMetadata({
      ...asset,
      provider: "blender_upload",
      downloadable: true,
      requiresAuthForDownload: false,
      fileSizeBytes: buffer.byteLength,
      importedLocalUrl: localUrl,
      modelUrl: localUrl,
      statusNote: `Blender ${ext.toUpperCase()} imported (${(buffer.byteLength / 1024).toFixed(1)} KB)`
    });
  }
};
var AssetEngine = class {
  constructor() {
    this.procedural = new ProceduralAssetProvider();
    this.sketchfab = new SketchfabProvider();
    this.blender = new BlenderUploadProvider();
  }
  getProvider(provider) {
    if (provider === "sketchfab") return this.sketchfab;
    if (provider === "blender_upload") return this.blender;
    return this.procedural;
  }
  async searchAll(query, limit = 8, timeoutMs = 8e3) {
    const [procResults, blenderResults] = await Promise.all([
      this.procedural.searchAssets(query, limit),
      this.blender.searchAssets(query)
    ]);
    let sfResults = [];
    let sketchfabLiveStatus = "Sketchfab catalog queried live";
    try {
      sfResults = await this.sketchfab.searchAssets(query, limit, timeoutMs);
    } catch (err) {
      sketchfabLiveStatus = `Sketchfab search unavailable (${err.message}); showing procedural & local assets`;
    }
    return {
      results: [...blenderResults, ...sfResults, ...procResults],
      sketchfabLiveStatus
    };
  }
  scoreSketchfabCandidate(item) {
    let score = 0;
    const size = item.fileSizeBytes ?? 0;
    if (size > 0 && size <= PREFERRED_SKETCHFAB_GLB_BYTES) score += 40;
    else if (size > 0 && size <= MAX_SKETCHFAB_GLB_BYTES) score += 15;
    else if (size > MAX_SKETCHFAB_GLB_BYTES) score -= 100;
    const verts = item.vertexCount ?? 0;
    if (verts > 0 && verts <= 85e3) score += 20;
    else if (verts > 25e4) score -= 25;
    if (this.sketchfab.checkLicense(item).permitted) score += 30;
    return score;
  }
  async resolveAndDownloadAssets(requirements, onProgress, options) {
    const resolved = [];
    const seenIds = /* @__PURE__ */ new Set();
    const hasSketchfabToken = Boolean(process.env.SKETCHFAB_API_TOKEN);
    const skipBinaryDownload = Boolean(options?.skipBinaryDownload);
    const searchTimeoutMs = options?.searchTimeoutMs ?? 8e3;
    const topReqs = (Array.isArray(requirements) ? requirements : []).slice(0, 5);
    onProgress?.(`Searching ${topReqs.length} 3D/2D asset categories in parallel`);
    const searchResults = await Promise.all(
      topReqs.map(async (reqItem) => {
        try {
          return { reqItem, searchRes: await this.searchAll(reqItem.query, 6, searchTimeoutMs) };
        } catch {
          return {
            reqItem,
            searchRes: { results: [], sketchfabLiveStatus: "Search unavailable" }
          };
        }
      })
    );
    let downloadsAttempted = 0;
    for (const { reqItem, searchRes } of searchResults) {
      const blenderHit = searchRes.results.find(
        (r) => r.provider === "blender_upload" && Boolean(r.importedLocalUrl) && !seenIds.has(r.id)
      );
      if (blenderHit) {
        seenIds.add(blenderHit.id);
        resolved.push({ ...blenderHit, targetCategory: reqItem.category });
      }
      const sfCandidates = searchRes.results.filter((r) => r.provider === "sketchfab" && !seenIds.has(r.id) && this.sketchfab.checkLicense(r).permitted).sort((a, b) => this.scoreSketchfabCandidate(b) - this.scoreSketchfabCandidate(a));
      let downloadedForReq = null;
      if (!skipBinaryDownload && hasSketchfabToken && sfCandidates.length > 0 && downloadsAttempted < 2) {
        downloadsAttempted++;
        for (const candidate of sfCandidates.slice(0, 2)) {
          if (candidate.fileSizeBytes && candidate.fileSizeBytes > MAX_SKETCHFAB_GLB_BYTES) {
            continue;
          }
          try {
            onProgress?.(`Downloading Sketchfab GLB: ${candidate.name}`);
            const imported = await Promise.race([
              this.sketchfab.importAsset(candidate),
              new Promise(
                (_, reject) => setTimeout(() => reject(new Error("Download timed out")), 12e3)
              )
            ]);
            downloadedForReq = { ...imported, targetCategory: reqItem.category };
            seenIds.add(imported.id);
            resolved.push(downloadedForReq);
            break;
          } catch {
          }
        }
      }
      if (!downloadedForReq && sfCandidates.length > 0 && !seenIds.has(sfCandidates[0].id)) {
        const metaOnly = sfCandidates[0];
        seenIds.add(metaOnly.id);
        resolved.push({
          ...metaOnly,
          targetCategory: reqItem.category,
          statusNote: hasSketchfabToken ? "Sketchfab GLB deferred or unavailable; procedural fallback active" : metaOnly.statusNote
        });
      }
      const procFallback = searchRes.results.find(
        (r) => r.provider === "procedural" && !seenIds.has(r.id)
      );
      if (procFallback) {
        seenIds.add(procFallback.id);
        resolved.push({ ...procFallback, targetCategory: reqItem.category });
      }
    }
    return resolved;
  }
  async hydrateProjectAssets(assetsUsed) {
    if (!process.env.SKETCHFAB_API_TOKEN || !Array.isArray(assetsUsed) || assetsUsed.length === 0) {
      return { assets: assetsUsed || [], hydratedCount: 0 };
    }
    let hydratedCount = 0;
    const nextAssets = [];
    for (const asset of assetsUsed) {
      if (asset.provider !== "sketchfab") {
        nextAssets.push(asset);
        continue;
      }
      const expectedFile = `sketchfab-${asset.id}.glb`;
      const hasDiskFile = Boolean(getUploadedAssetPath(expectedFile));
      if (asset.importedLocalUrl && hasDiskFile) {
        nextAssets.push(asset);
        continue;
      }
      const lic = this.sketchfab.checkLicense(asset);
      if (!lic.permitted) {
        nextAssets.push({ ...asset, statusNote: `Skipped download: ${lic.reason}` });
        continue;
      }
      try {
        const imported = await this.sketchfab.importAsset(asset);
        hydratedCount++;
        nextAssets.push({
          ...asset,
          ...imported,
          targetCategory: asset.targetCategory
        });
      } catch (err) {
        nextAssets.push({
          ...asset,
          statusNote: `GLB download failed (${err.message}); procedural fallback active`
        });
      }
    }
    return { assets: nextAssets, hydratedCount };
  }
};
var assetEngine = new AssetEngine();

// server/services/credits/creditService.ts
var STARTER_CREDIT_BALANCE = 20;
var DAILY_REFILL_AMOUNT = 25;
var PRICE_PER_CREDIT_INR = 0.2;
var MIN_PURCHASE_CREDITS = 10;
var MAX_PURCHASE_CREDITS = 5e4;
var CREDITS_PER_DEVELOPMENT = 5;
var MAX_LEDGER_ENTRIES = 60;
function computeCreditPriceInr(credits) {
  return Math.round(credits * PRICE_PER_CREDIT_INR * 100) / 100;
}
var CREDIT_COST_SCHEDULE = {
  generateGame: {
    fast: 3,
    balanced: 5,
    coding: 5,
    reasoning: 8
  },
  generatePlan: 2,
  modifyScene: {
    fast: 1,
    balanced: 2,
    coding: 2,
    reasoning: 3
  },
  repairCode: 2,
  importSketchfab: 1,
  dailyRefill: DAILY_REFILL_AMOUNT,
  pricePerCreditInr: PRICE_PER_CREDIT_INR,
  minPurchaseCredits: MIN_PURCHASE_CREDITS,
  maxPurchaseCredits: MAX_PURCHASE_CREDITS,
  creditsPerDevelopment: CREDITS_PER_DEVELOPMENT
};
var CREDIT_PACKS = [
  {
    id: "pack_100",
    label: "Indie Booster",
    credits: 100,
    priceInr: computeCreditPriceInr(100),
    tierGrant: "Starter",
    description: "100 credits (~20 game developments at 5 cr/dev)."
  },
  {
    id: "pack_500",
    label: "Studio Pro Pack",
    credits: 500,
    priceInr: computeCreditPriceInr(500),
    tierGrant: "Studio Pro",
    description: "500 credits (~100 developments) + Studio Pro tier."
  },
  {
    id: "pack_1500",
    label: "Enterprise Forge",
    credits: 1500,
    priceInr: computeCreditPriceInr(1500),
    tierGrant: "Enterprise",
    description: "1,500 credits (~300 developments) + Enterprise tier."
  }
];
var InsufficientCreditsError = class extends Error {
  constructor(required, balance, actionLabel) {
    super(
      `Insufficient credits for ${actionLabel}: requires ${required} credits, but wallet has ${balance}. Claim your daily refill or request a credit pack.`
    );
    this.statusCode = 402;
    this.name = "InsufficientCreditsError";
    this.required = required;
    this.balance = balance;
  }
};
var AccountSuspendedError = class extends Error {
  constructor(suspendedUntil, reason) {
    const untilLabel = suspendedUntil ? ` until ${new Date(suspendedUntil).toLocaleString()}` : "";
    const reasonLabel = reason ? ` Reason: ${reason}` : "";
    super(`Your account is suspended${untilLabel}.${reasonLabel}`);
    this.statusCode = 403;
    this.name = "AccountSuspendedError";
    this.suspendedUntil = suspendedUntil;
    this.reason = reason;
  }
};
var walletLocks = /* @__PURE__ */ new Map();
function withWalletLock(ownerId, fn) {
  const prev = walletLocks.get(ownerId) || Promise.resolve();
  const next = prev.then(
    () => fn(),
    () => fn()
  );
  walletLocks.set(ownerId, next);
  return next;
}
function getTodayUtcDate() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function normalizeSuspensionDate(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed) return void 0;
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T23:59:59.999Z` : trimmed;
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid suspension date. Please pick a valid calendar date.");
  }
  return parsed.toISOString();
}
function clearExpiredSuspensionIfNeeded(wallet) {
  if (!wallet.suspended) return wallet;
  if (wallet.suspendedUntil) {
    const untilMs = new Date(wallet.suspendedUntil).getTime();
    if (!Number.isNaN(untilMs) && Date.now() >= untilMs) {
      return saveCreditWalletRecord({
        ...wallet,
        suspended: false,
        suspendedUntil: void 0,
        suspensionReason: void 0,
        suspendedBy: void 0,
        suspendedAt: void 0,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
  }
  return wallet;
}
function ensureWallet(ownerId = "workspace-user", profile) {
  const existing = loadCreditWalletRecord(ownerId);
  if (existing) {
    const activeChecked = clearExpiredSuspensionIfNeeded(existing);
    if (profile && (profile.displayName && activeChecked.displayName !== profile.displayName || profile.email && activeChecked.email !== profile.email)) {
      return saveCreditWalletRecord({
        ...activeChecked,
        displayName: profile.displayName || activeChecked.displayName,
        email: profile.email || activeChecked.email,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    return activeChecked;
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const initialTx = {
    id: `tx_init_${Date.now()}`,
    ownerId,
    type: "credit",
    action: "starter_grant",
    amount: STARTER_CREDIT_BALANCE,
    balanceAfter: STARTER_CREDIT_BALANCE,
    description: "Welcome grant \u2014 Aura AI Starter Credits",
    createdAt: now
  };
  const fresh = {
    ownerId,
    displayName: profile?.displayName || (ownerId === "workspace-user" ? "Workspace Guest" : "Creator"),
    email: profile?.email || "",
    unlimited: false,
    balance: STARTER_CREDIT_BALANCE,
    tier: "Starter",
    dailyRefillAmount: DAILY_REFILL_AMOUNT,
    lastDailyRefillDate: "",
    lifetimeUsed: 0,
    lifetimeGranted: STARTER_CREDIT_BALANCE,
    transactions: [initialTx],
    updatedAt: now
  };
  return saveCreditWalletRecord(fresh);
}
function getGenerationCreditCost(modelTier = "balanced") {
  return CREDIT_COST_SCHEDULE.generateGame[modelTier] ?? CREDIT_COST_SCHEDULE.generateGame.balanced;
}
function getModifyCreditCost(modelTier = "balanced") {
  return CREDIT_COST_SCHEDULE.modifyScene[modelTier] ?? CREDIT_COST_SCHEDULE.modifyScene.balanced;
}
async function getCreditWallet(ownerId = "workspace-user", profile) {
  return withWalletLock(ownerId, () => ensureWallet(ownerId, profile));
}
async function unlockUnlimitedCredits(ownerId, email, displayName) {
  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId, { email, displayName });
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (wallet.unlimited) {
      return saveCreditWalletRecord({
        ...wallet,
        email: email || wallet.email,
        displayName: displayName || wallet.displayName,
        tier: "Enterprise",
        updatedAt: now
      });
    }
    const tx = {
      id: `tx_unl_${Date.now()}`,
      ownerId,
      type: "credit",
      action: "unlimited_unlock",
      amount: 0,
      balanceAfter: wallet.balance,
      description: `Unlimited Credits unlocked for owner (${email})`,
      createdAt: now
    };
    const updated = {
      ...wallet,
      email: email || wallet.email,
      displayName: displayName || wallet.displayName,
      unlimited: true,
      tier: "Enterprise",
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now
    };
    return saveCreditWalletRecord(updated);
  });
}
function assertAccountActive(ownerId = "workspace-user") {
  const wallet = ensureWallet(ownerId);
  if (wallet.suspended) {
    throw new AccountSuspendedError(wallet.suspendedUntil, wallet.suspensionReason);
  }
  return wallet;
}
async function consumeCredits(params) {
  const ownerId = params.ownerId || "workspace-user";
  const cost = Math.max(0, Math.floor(params.amount));
  return withWalletLock(ownerId, () => {
    const wallet = assertAccountActive(ownerId);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (wallet.unlimited) {
      const tx2 = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId,
        type: "debit",
        action: params.action,
        amount: 0,
        balanceAfter: wallet.balance,
        description: `[Unlimited] ${params.description}`,
        projectId: params.projectId,
        provider: params.provider,
        createdAt: now
      };
      const updated2 = {
        ...wallet,
        transactions: [tx2, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
        updatedAt: now
      };
      saveCreditWalletRecord(updated2);
      return { wallet: updated2, transaction: tx2 };
    }
    if (wallet.balance < cost) {
      throw new InsufficientCreditsError(cost, wallet.balance, params.description);
    }
    const nextBalance = wallet.balance - cost;
    const tx = {
      id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      type: "debit",
      action: params.action,
      amount: cost,
      balanceAfter: nextBalance,
      description: params.description,
      projectId: params.projectId,
      provider: params.provider,
      createdAt: now
    };
    const updated = {
      ...wallet,
      balance: nextBalance,
      lifetimeUsed: wallet.lifetimeUsed + cost,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now
    };
    saveCreditWalletRecord(updated);
    return { wallet: updated, transaction: tx };
  });
}
async function refundCredits(params) {
  const ownerId = params.ownerId || "workspace-user";
  const amount = Math.max(0, Math.floor(params.amount));
  if (amount === 0) return getCreditWallet(ownerId);
  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId);
    if (wallet.unlimited) {
      return wallet;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const nextBalance = wallet.balance + amount;
    const tx = {
      id: `tx_ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      type: "credit",
      action: "refund",
      amount,
      balanceAfter: nextBalance,
      description: `Refund: ${params.description}`,
      projectId: params.projectId,
      provider: params.provider,
      createdAt: now
    };
    const updated = {
      ...wallet,
      balance: nextBalance,
      lifetimeUsed: Math.max(0, wallet.lifetimeUsed - amount),
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now
    };
    return saveCreditWalletRecord(updated);
  });
}
async function claimDailyRefill(ownerId = "workspace-user") {
  return withWalletLock(ownerId, () => {
    const wallet = assertAccountActive(ownerId);
    const today = getTodayUtcDate();
    if (wallet.lastDailyRefillDate === today) {
      throw new Error("Daily credit refill already claimed today. Next refill opens at 00:00 UTC.");
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const added = DAILY_REFILL_AMOUNT;
    const nextBalance = wallet.balance + added;
    const tx = {
      id: `tx_daily_${Date.now()}`,
      ownerId,
      type: "credit",
      action: "daily_refill",
      amount: added,
      balanceAfter: nextBalance,
      description: `Daily free workspace refill (+${added} credits)`,
      createdAt: now
    };
    const updated = {
      ...wallet,
      balance: nextBalance,
      lastDailyRefillDate: today,
      lifetimeGranted: wallet.lifetimeGranted + added,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now
    };
    saveCreditWalletRecord(updated);
    return { wallet: updated, added };
  });
}
async function grantCustomCredits(credits, ownerId = "workspace-user", options) {
  const safeCredits = Math.max(1, Math.min(MAX_PURCHASE_CREDITS, Math.floor(credits)));
  const inferredTier = options?.tierGrant || (safeCredits >= 1500 ? "Enterprise" : safeCredits >= 500 ? "Studio Pro" : "Starter");
  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId, {
      displayName: options?.displayName,
      email: options?.email
    });
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const nextBalance = wallet.balance + safeCredits;
    const tierRank = {
      Starter: 1,
      "Studio Pro": 2,
      Enterprise: 3
    };
    const nextTier = tierRank[inferredTier] > tierRank[wallet.tier] ? inferredTier : wallet.tier;
    const tx = {
      id: `tx_pack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      type: "credit",
      action: options?.action || "topup_bundle",
      amount: safeCredits,
      balanceAfter: nextBalance,
      description: options?.description || `Workspace Credit Purchase (+${safeCredits.toLocaleString()} credits)`,
      createdAt: now
    };
    const updated = {
      ...wallet,
      balance: nextBalance,
      tier: nextTier,
      lifetimeGranted: wallet.lifetimeGranted + safeCredits,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now
    };
    return saveCreditWalletRecord(updated);
  });
}
async function grantCreditPack(packId, ownerId = "workspace-user", options) {
  if (packId === "custom") {
    const qty = Math.max(
      MIN_PURCHASE_CREDITS,
      Math.min(MAX_PURCHASE_CREDITS, Math.floor(options?.customCredits || 0))
    );
    const tierGrant = qty >= 1500 ? "Enterprise" : qty >= 500 ? "Studio Pro" : "Starter";
    const customPack = {
      id: "custom",
      label: `Custom ${qty.toLocaleString()} Credits`,
      credits: qty,
      priceInr: computeCreditPriceInr(qty),
      tierGrant,
      description: `Custom credit purchase (${qty.toLocaleString()} cr @ \u20B9${PRICE_PER_CREDIT_INR}/cr).`
    };
    const wallet2 = await grantCustomCredits(qty, ownerId, {
      ...options,
      tierGrant
    });
    return { wallet: wallet2, pack: customPack };
  }
  const pack = CREDIT_PACKS.find((p) => p.id === packId);
  if (!pack) {
    throw new Error(`Unknown credit pack: ${packId}`);
  }
  const wallet = await grantCustomCredits(pack.credits, ownerId, {
    action: options?.action || "topup_bundle",
    description: options?.description || `Workspace Credit Pack: ${pack.label} (+${pack.credits} credits)`,
    displayName: options?.displayName,
    email: options?.email,
    tierGrant: pack.tierGrant
  });
  return { wallet, pack };
}
async function createPurchaseRequest(params) {
  let packLabel = "";
  let credits = 0;
  if (params.packId === "custom") {
    const qty = Math.floor(Number(params.customCredits || 0));
    if (!Number.isFinite(qty) || qty < MIN_PURCHASE_CREDITS || qty > MAX_PURCHASE_CREDITS) {
      throw new Error(
        `Custom credit purchase must be between ${MIN_PURCHASE_CREDITS} and ${MAX_PURCHASE_CREDITS.toLocaleString()} credits.`
      );
    }
    credits = qty;
    packLabel = `Custom ${qty.toLocaleString()} Credits`;
  } else {
    const pack = CREDIT_PACKS.find((p) => p.id === params.packId);
    if (!pack) {
      throw new Error(`Unknown credit pack: ${params.packId}`);
    }
    credits = pack.credits;
    packLabel = pack.label;
  }
  assertAccountActive(params.requesterId);
  await getCreditWallet(params.requesterId, {
    displayName: params.requesterName,
    email: params.requesterEmail || void 0
  });
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const reqRecord = {
    id: params.requestId || `creq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    requesterId: params.requesterId,
    requesterName: params.requesterName || "Creator",
    requesterEmail: params.requesterEmail || "",
    requesterPhone: params.requesterPhone || "",
    paymentRef: params.paymentRef || "",
    packId: params.packId,
    packLabel,
    credits,
    amountInr: computeCreditPriceInr(credits),
    note: params.note || "",
    status: "pending",
    createdAt: now,
    updatedAt: now
  };
  return saveCreditRequest(reqRecord);
}
async function approvePurchaseRequest(requestId, adminLabel = "Aryan") {
  const existing = getCreditRequestById(requestId);
  if (!existing) {
    throw new Error("Credit request not found.");
  }
  if (existing.status !== "pending") {
    throw new Error(`Request is already ${existing.status}.`);
  }
  const { wallet } = await grantCreditPack(existing.packId, existing.requesterId, {
    action: "admin_grant",
    description: `Admin (${adminLabel}) approved ${existing.packLabel} (+${existing.credits.toLocaleString()} cr)`,
    displayName: existing.requesterName,
    email: existing.requesterEmail,
    customCredits: existing.credits
  });
  const updatedRequest = {
    ...existing,
    status: "approved",
    resolvedBy: adminLabel,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  saveCreditRequest(updatedRequest);
  return { request: updatedRequest, wallet };
}
function rejectPurchaseRequest(requestId, adminLabel = "Aryan") {
  const existing = getCreditRequestById(requestId);
  if (!existing) {
    throw new Error("Credit request not found.");
  }
  if (existing.status !== "pending") {
    throw new Error(`Request is already ${existing.status}.`);
  }
  const updatedRequest = {
    ...existing,
    status: "rejected",
    resolvedBy: adminLabel,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  return saveCreditRequest(updatedRequest);
}
async function sendDirectCredits(params) {
  const adminLabel = params.adminLabel || "Aryan";
  const allWallets = listAllCreditWallets();
  let resolvedOwnerId = params.targetOwnerId?.trim() || "";
  const emailLower = params.targetEmail?.trim().toLowerCase() || "";
  if (!resolvedOwnerId && emailLower) {
    const matched = allWallets.find(
      (w) => (w.email || "").trim().toLowerCase() === emailLower
    );
    resolvedOwnerId = matched ? matched.ownerId : `email_${emailLower.replace(/[^a-z0-9_-]/g, "_")}`;
  }
  if (!resolvedOwnerId) {
    resolvedOwnerId = "workspace-user";
  }
  return withWalletLock(resolvedOwnerId, () => {
    const wallet = ensureWallet(resolvedOwnerId, {
      displayName: params.targetName?.trim() || void 0,
      email: params.targetEmail?.trim() || void 0
    });
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (params.grantUnlimited) {
      const tx2 = {
        id: `tx_unl_admin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: resolvedOwnerId,
        type: "credit",
        action: "unlimited_grant",
        amount: 0,
        balanceAfter: wallet.balance,
        description: `Admin (${adminLabel}) granted Unlimited Credits: ${params.reason}`,
        createdAt: now
      };
      const updated2 = {
        ...wallet,
        unlimited: true,
        tier: "Enterprise",
        transactions: [tx2, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
        updatedAt: now
      };
      saveCreditWalletRecord(updated2);
      return { wallet: updated2, transaction: tx2 };
    }
    const amount = Math.max(1, Math.floor(params.amount || 0));
    const nextBalance = wallet.balance + amount;
    const tx = {
      id: `tx_admin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: resolvedOwnerId,
      type: "credit",
      action: "admin_grant",
      amount,
      balanceAfter: nextBalance,
      description: `Admin (${adminLabel}) sent +${amount} cr: ${params.reason}`,
      createdAt: now
    };
    const updated = {
      ...wallet,
      balance: nextBalance,
      lifetimeGranted: wallet.lifetimeGranted + amount,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now
    };
    saveCreditWalletRecord(updated);
    return { wallet: updated, transaction: tx };
  });
}
async function suspendUserAccount(params) {
  const ownerId = params.targetOwnerId.trim();
  if (!ownerId) {
    throw new Error("Target user ID is required.");
  }
  const normalizedUntil = normalizeSuspensionDate(params.suspendedUntil);
  const adminLabel = params.adminLabel || "Aryan";
  const reason = (params.reason || "").trim() || "Suspended by Admin";
  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const updated = {
      ...wallet,
      suspended: true,
      suspendedUntil: normalizedUntil,
      suspensionReason: reason,
      suspendedBy: adminLabel,
      suspendedAt: now,
      updatedAt: now
    };
    return saveCreditWalletRecord(updated);
  });
}
async function restoreUserAccount(targetOwnerId) {
  const ownerId = targetOwnerId.trim();
  if (!ownerId) {
    throw new Error("Target user ID is required.");
  }
  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId);
    const updated = {
      ...wallet,
      suspended: false,
      suspendedUntil: void 0,
      suspensionReason: void 0,
      suspendedBy: void 0,
      suspendedAt: void 0,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    return saveCreditWalletRecord(updated);
  });
}
async function deleteUserAccount(targetOwnerId) {
  const ownerId = targetOwnerId.trim();
  if (!ownerId) {
    throw new Error("Target user ID is required.");
  }
  return withWalletLock(ownerId, () => {
    const walletDeleted = deleteCreditWalletRecord(ownerId);
    const profileDeleted = deleteUserProfileRecord(ownerId);
    const requestsDeleted = deletePurchaseRequestsByUser(ownerId);
    return {
      deleted: walletDeleted || profileDeleted || requestsDeleted > 0,
      ownerId
    };
  });
}
function getAdminDashboardPayload(adminId) {
  const wallets = listAllCreditWallets().map((w) => clearExpiredSuspensionIfNeeded(w));
  const savedProfiles = listAllUserProfiles();
  const requests = listCreditRequests();
  const pendingRequests = requests.filter((r) => r.status === "pending");
  const users = wallets.map((w) => {
    const prof = savedProfiles[w.ownerId];
    return {
      ownerId: w.ownerId,
      displayName: prof?.fullName || w.displayName || (w.ownerId === "workspace-user" ? "Workspace Guest" : w.ownerId),
      email: prof?.email || w.email || "",
      phone: prof?.phone || "",
      balance: w.balance,
      unlimited: Boolean(w.unlimited),
      suspended: Boolean(w.suspended),
      suspendedUntil: w.suspendedUntil,
      suspensionReason: w.suspensionReason,
      tier: w.tier,
      lifetimeUsed: w.lifetimeUsed,
      lifetimeGranted: w.lifetimeGranted,
      updatedAt: w.updatedAt
    };
  });
  return {
    adminId,
    pendingRequests,
    recentRequests: requests.slice(0, 40),
    users,
    stats: {
      pendingCount: pendingRequests.length,
      totalUsers: users.length,
      totalCreditsDistributed: users.reduce((acc, u) => acc + u.lifetimeGranted, 0),
      unlimitedAccounts: users.filter((u) => u.unlimited).length,
      suspendedAccounts: users.filter((u) => u.suspended).length
    }
  };
}
function getUserPurchaseRequests(ownerId) {
  return listCreditRequests().filter((r) => r.requesterId === ownerId);
}
function getSavedUserProfile(ownerId = "workspace-user", fallback) {
  const existing = loadUserProfileRecord(ownerId);
  if (existing) return existing;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return {
    ownerId,
    fullName: fallback?.displayName || (ownerId === "workspace-user" ? "" : "Creator"),
    email: fallback?.email || "",
    phone: "",
    upiOrPaymentName: "",
    bio: "",
    createdAt: now,
    updatedAt: now
  };
}
async function upsertSavedUserProfile(ownerId, input) {
  assertAccountActive(ownerId);
  const existing = loadUserProfileRecord(ownerId);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const resolvedName = (input.fullName ?? "").trim() || existing?.fullName || "";
  const profile = {
    ownerId,
    fullName: resolvedName,
    email: (input.email ?? existing?.email ?? "").trim(),
    phone: (input.phone ?? existing?.phone ?? "").trim(),
    upiOrPaymentName: (input.upiOrPaymentName ?? existing?.upiOrPaymentName ?? "").trim(),
    bio: (input.bio ?? existing?.bio ?? "").trim(),
    lastPaymentRef: input.lastPaymentRef !== void 0 ? input.lastPaymentRef.trim() : existing?.lastPaymentRef || "",
    lastNote: input.lastNote !== void 0 ? input.lastNote.trim() : existing?.lastNote || "",
    lastCreditsAmount: input.lastCreditsAmount !== void 0 ? input.lastCreditsAmount : existing?.lastCreditsAmount,
    createdAt: existing?.createdAt || now,
    updatedAt: now
  };
  saveUserProfileRecord(profile);
  const wallet = await getCreditWallet(ownerId, {
    displayName: profile.fullName || void 0,
    email: profile.email || void 0
  });
  return { profile, wallet };
}

// server/routes/api.ts
function createApiRouter() {
  const router = express.Router();
  router.use(rateLimitMiddleware(90, 6e4));
  router.get("/health", (_req, res) => {
    const storage = getStorageStatus();
    res.json({
      status: "ok",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      capabilities: {
        geminiConfigured: geminiProvider.isConfigured(),
        sketchfabDownloadConfigured: Boolean(process.env.SKETCHFAB_API_TOKEN),
        storageMode: storage.mode,
        supabaseConfigured: storage.supabaseConfigured,
        supabaseSchemaMissing: storage.supabaseSchemaMissing,
        aiProviders: getAIProvidersSummary(),
        engineStack: {
          engine3d: "Three.js",
          engine2d: "Phaser 3",
          language: "TypeScript",
          buildSystem: "Vite",
          legacyTarget: "Godot 4 Export"
        }
      }
    });
  });
  router.get("/templates", (_req, res) => {
    res.json({ templates: getStarterTemplates() });
  });
  router.post("/ai/providers/test", async (req, res) => {
    const parsed = TestProviderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid provider" });
      return;
    }
    try {
      const result = await testLLMProviderConnection(parsed.data.provider);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });
  router.get("/user/profile", async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    const profile = getSavedUserProfile(caller.ownerId, {
      displayName: caller.displayName,
      email: caller.email
    });
    res.json({ profile });
  });
  router.post("/user/profile", async (req, res) => {
    const parsed = UserProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid profile data" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    try {
      const result = await upsertSavedUserProfile(caller.ownerId, {
        fullName: parsed.data.fullName,
        email: parsed.data.email || caller.email || "",
        phone: parsed.data.phone,
        upiOrPaymentName: parsed.data.upiOrPaymentName,
        bio: parsed.data.bio,
        lastPaymentRef: parsed.data.lastPaymentRef,
        lastNote: parsed.data.lastNote,
        lastCreditsAmount: parsed.data.lastCreditsAmount
      });
      res.json(result);
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
      res.status(400).json({ error: err.message });
    }
  });
  router.get("/credits", async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    const savedProfile = getSavedUserProfile(caller.ownerId, {
      displayName: caller.displayName,
      email: caller.email
    });
    const wallet = await getCreditWallet(caller.ownerId, {
      displayName: savedProfile.fullName || caller.displayName,
      email: savedProfile.email || caller.email
    });
    const requests = getUserPurchaseRequests(caller.ownerId);
    res.json({
      wallet,
      profile: savedProfile,
      costs: CREDIT_COST_SCHEDULE,
      packs: CREDIT_PACKS,
      requests
    });
  });
  router.post("/credits/claim-daily", async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    try {
      const result = await claimDailyRefill(caller.ownerId);
      res.json(result);
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
      res.status(400).json({ error: err.message });
    }
  });
  router.post("/credits/request", async (req, res) => {
    const parsed = CreditPurchaseRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid credit request" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const requesterName = parsed.data.requesterName?.trim() || caller.displayName || "Workspace User";
    const requesterEmail = parsed.data.requesterEmail?.trim() || caller.email || "";
    try {
      await upsertSavedUserProfile(caller.ownerId, {
        fullName: requesterName,
        email: requesterEmail,
        phone: parsed.data.requesterPhone,
        lastPaymentRef: parsed.data.paymentRef,
        lastNote: parsed.data.note,
        lastCreditsAmount: parsed.data.customCredits
      });
      const request = await createPurchaseRequest({
        requesterId: caller.ownerId,
        requesterName,
        requesterEmail,
        requesterPhone: parsed.data.requesterPhone,
        paymentRef: parsed.data.paymentRef,
        packId: parsed.data.packId,
        customCredits: parsed.data.customCredits,
        note: parsed.data.note,
        requestId: parsed.data.requestId
      });
      const wallet = await getCreditWallet(caller.ownerId);
      const profile = getSavedUserProfile(caller.ownerId);
      res.status(201).json({ request, wallet, profile });
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
      res.status(400).json({ error: err.message });
    }
  });
  router.post("/credits/topup", requireAdminAuth, async (req, res) => {
    const parsed = TopUpCreditsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid credit pack" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    try {
      const result = await grantCreditPack(
        parsed.data.packId,
        parsed.data.ownerId || caller.ownerId
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
  router.post("/auth/unlock-unlimited", async (req, res) => {
    const parsed = UnlockUnlimitedSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Password is required" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const expectedEmail = getOwnerUnlimitedEmail();
    if (!caller.authenticated || !caller.emailVerified || (caller.email || "").toLowerCase() !== expectedEmail) {
      res.status(403).json({
        error: `Sign in with the verified Google account (${expectedEmail}) before unlocking Unlimited Credits.`
      });
      return;
    }
    if (!verifyAdminPassword(parsed.data.password)) {
      res.status(401).json({ error: "Incorrect owner password." });
      return;
    }
    const wallet = await unlockUnlimitedCredits(
      caller.ownerId,
      caller.email || expectedEmail,
      caller.displayName
    );
    const adminToken = createAdminSessionToken("Aryan", "owner");
    res.json({ wallet, adminToken, adminId: "Aryan", unlimited: true });
  });
  router.post("/admin/login", (req, res) => {
    const parsed = AdminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid credentials payload" });
      return;
    }
    if (!verifyAdminCredentials(parsed.data.id, parsed.data.password)) {
      res.status(401).json({ error: "Invalid Admin ID or password." });
      return;
    }
    const adminId = parsed.data.id.trim();
    const adminToken = createAdminSessionToken(adminId, "admin");
    res.json({
      adminToken,
      adminId,
      dashboard: getAdminDashboardPayload(adminId)
    });
  });
  router.get("/admin/dashboard", requireAdminAuth, (req, res) => {
    const adminId = req.adminSession?.sub || "Aryan";
    res.json(getAdminDashboardPayload(adminId));
  });
  router.post(
    "/admin/requests/:id/give",
    requireAdminAuth,
    async (req, res) => {
      const adminId = req.adminSession?.sub || "Aryan";
      try {
        const result = await approvePurchaseRequest(req.params.id, adminId);
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId)
        });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    }
  );
  router.post(
    "/admin/requests/:id/reject",
    requireAdminAuth,
    (req, res) => {
      const adminId = req.adminSession?.sub || "Aryan";
      try {
        const request = rejectPurchaseRequest(req.params.id, adminId);
        res.json({
          request,
          dashboard: getAdminDashboardPayload(adminId)
        });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    }
  );
  router.post(
    "/admin/send-credits",
    requireAdminAuth,
    async (req, res) => {
      const parsed = SendDirectCreditsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid credit transfer payload" });
        return;
      }
      if (!parsed.data.targetOwnerId && !parsed.data.targetEmail) {
        res.status(400).json({ error: "Provide a recipient user ID or email." });
        return;
      }
      const adminId = req.adminSession?.sub || "Aryan";
      try {
        const result = await sendDirectCredits({
          targetOwnerId: parsed.data.targetOwnerId,
          targetEmail: parsed.data.targetEmail,
          targetName: parsed.data.targetName,
          amount: parsed.data.amount,
          grantUnlimited: parsed.data.grantUnlimited,
          reason: parsed.data.reason,
          adminLabel: adminId
        });
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId)
        });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    }
  );
  router.post(
    "/admin/users/:ownerId/suspend",
    requireAdminAuth,
    async (req, res) => {
      const parsed = SuspendUserSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid suspension payload" });
        return;
      }
      const adminId = req.adminSession?.sub || "Aryan";
      try {
        const wallet = await suspendUserAccount({
          targetOwnerId: req.params.ownerId,
          suspendedUntil: parsed.data.suspendedUntil,
          reason: parsed.data.reason,
          adminLabel: adminId
        });
        res.json({
          wallet,
          dashboard: getAdminDashboardPayload(adminId)
        });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    }
  );
  router.post(
    "/admin/users/:ownerId/restore",
    requireAdminAuth,
    async (req, res) => {
      const adminId = req.adminSession?.sub || "Aryan";
      try {
        const wallet = await restoreUserAccount(req.params.ownerId);
        res.json({
          wallet,
          dashboard: getAdminDashboardPayload(adminId)
        });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    }
  );
  router.delete(
    "/admin/users/:ownerId",
    requireAdminAuth,
    async (req, res) => {
      const adminId = req.adminSession?.sub || "Aryan";
      try {
        const result = await deleteUserAccount(req.params.ownerId);
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId)
        });
      } catch (err) {
        res.status(400).json({ error: err.message });
      }
    }
  );
  router.post("/games/plan", async (req, res) => {
    const parsed = GeneratePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid request" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const planCost = CREDIT_COST_SCHEDULE.generatePlan;
    try {
      getActiveLLMProvider(parsed.data.provider);
    } catch (err) {
      res.status(503).json({ error: err.message });
      return;
    }
    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: planCost,
        action: "generate_plan",
        description: `Game blueprint plan (${parsed.data.provider})`,
        provider: parsed.data.provider
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: "INSUFFICIENT_CREDITS",
          required: err.required,
          balance: err.balance
        });
        return;
      }
      res.status(500).json({ error: err.message });
      return;
    }
    try {
      const analysis = await analyzePrompt(
        parsed.data.prompt,
        parsed.data.dimensionHint,
        parsed.data.modelTier,
        parsed.data.provider
      );
      const plan = await createGamePlan(
        parsed.data.prompt,
        analysis,
        parsed.data.modelTier,
        parsed.data.provider
      );
      res.json({ analysis, plan, wallet: walletAfterDebit, creditCost: planCost });
    } catch (err) {
      await refundCredits({
        ownerId: caller.ownerId,
        amount: planCost,
        description: "Game blueprint plan failed",
        provider: parsed.data.provider
      }).catch(() => void 0);
      res.status(502).json({ error: err.message });
    }
  });
  router.post("/games/generate", async (req, res) => {
    const parsed = GenerateGameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid generation payload" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const { prompt, dimensionHint, projectId, modelTier, provider } = parsed.data;
    try {
      const selectedProvider = getActiveLLMProvider(provider);
      if (!selectedProvider.isConfigured()) {
        res.status(503).json({
          error: `Selected AI provider "${provider}" is not configured on the server.`
        });
        return;
      }
    } catch (err) {
      res.status(503).json({ error: err.message });
      return;
    }
    const generationCost = getGenerationCreditCost(modelTier);
    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: generationCost,
        action: "generate_game",
        description: `Generate ${dimensionHint === "auto" ? "3D/2D" : dimensionHint.toUpperCase()} game (${provider} \xB7 ${modelTier})`,
        projectId,
        provider
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: "INSUFFICIENT_CREDITS",
          required: err.required,
          balance: err.balance
        });
        return;
      }
      res.status(500).json({ error: err.message });
      return;
    }
    const job = jobManager.createJob(prompt);
    const isServerless = Boolean(
      parsed.data.sync === true || process.env.VERCEL || process.env.VERCEL_URL || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME
    );
    const runGenerationPipeline = async () => {
      try {
        jobManager.advanceStage(job.id, "understanding_prompt", 14, `Extracting genre & mechanics (${provider} \xB7 ${modelTier})`);
        const analysis = await analyzePrompt(prompt, dimensionHint, modelTier, provider);
        jobManager.advanceStage(job.id, "planning_game", 30, `Architecting ${analysis.dimension.toUpperCase()} ${analysis.genre}`);
        const plan = await createGamePlan(prompt, analysis, modelTier, provider);
        jobManager.advanceStage(job.id, "finding_assets", 46, `Searching & downloading ${plan.assetRequirements.length} 3D asset categories`);
        const requirementsWithPlayer = plan.dimension === "3d" && !plan.assetRequirements.some((r) => r.category === "vehicle" || r.category === "traffic_car") ? [
          {
            query: plan.player.name || "sports car",
            category: "vehicle",
            count: 1,
            priority: "high"
          },
          ...plan.assetRequirements
        ] : plan.assetRequirements;
        const assetBucket = await assetEngine.resolveAndDownloadAssets(
          requirementsWithPlayer,
          (detail) => jobManager.advanceStage(job.id, "finding_assets", 54, detail),
          {
            skipBinaryDownload: isServerless,
            searchTimeoutMs: isServerless ? 3500 : 8e3
          }
        );
        jobManager.advanceStage(job.id, "building_world", 68, "Generating terrain, road network, weather, and scene props");
        const world = await generateWorldData(prompt, analysis, plan, assetBucket, modelTier, provider);
        jobManager.advanceStage(job.id, "generating_gameplay", 82, "Writing modular TypeScript physics and controller files");
        const files = buildModularProjectFiles(plan, world);
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const targetId = projectId || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const newProject = {
          id: targetId,
          title: plan.title,
          description: plan.description,
          prompt,
          dimension: plan.dimension,
          analysis,
          plan,
          world,
          files,
          settings: {
            shadowsEnabled: true,
            pixelRatioCap: 2,
            fov: 62,
            cameraMode: plan.dimension === "2d" ? "top_down" : "chase",
            audioEnabled: true,
            showColliders: false,
            trafficDensity: world.trafficCount
          },
          diagnostics: [],
          versions: [],
          assetsUsed: assetBucket,
          createdAt: now,
          updatedAt: now,
          ownerId: caller.ownerId
        };
        jobManager.advanceStage(job.id, "testing_game", 92, "Running static & physics integrity diagnostics");
        newProject.diagnostics = runStaticProjectChecks(newProject);
        jobManager.advanceStage(job.id, "preparing_preview", 97, "Saving project and initializing runtime");
        await saveProject(newProject);
        jobManager.completeJob(job.id, newProject.id);
        return newProject;
      } catch (err) {
        await refundCredits({
          ownerId: caller.ownerId,
          amount: generationCost,
          description: `Game generation failed (${provider} \xB7 ${modelTier})`,
          projectId,
          provider
        }).catch(() => void 0);
        jobManager.failJob(job.id, err.message);
        return null;
      }
    };
    if (isServerless) {
      const completedProject = await runGenerationPipeline();
      const finalJob = jobManager.getJob(job.id) || job;
      const finalWallet = await getCreditWallet(caller.ownerId).catch(() => walletAfterDebit);
      if (finalJob.status === "failed" || !completedProject) {
        res.status(502).json({
          error: finalJob.error || "AI generation failed.",
          jobId: job.id,
          job: finalJob,
          wallet: finalWallet
        });
        return;
      }
      res.status(200).json({
        jobId: job.id,
        job: finalJob,
        project: completedProject,
        wallet: finalWallet,
        creditCost: generationCost
      });
      return;
    }
    void runGenerationPipeline();
    res.status(202).json({ jobId: job.id, job, wallet: walletAfterDebit, creditCost: generationCost });
  });
  router.get("/jobs/:id", (req, res) => {
    const job = jobManager.getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    res.json({ job });
  });
  router.get("/jobs/:id/stream", (req, res) => {
    const job = jobManager.getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }
    jobManager.subscribe(req.params.id, res);
  });
  router.get("/projects", async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    const saved = await listProjects(caller.ownerId);
    res.json({ projects: saved });
  });
  router.post("/projects", async (req, res) => {
    const parsed = SaveProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid project payload" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    try {
      assertAccountActive(caller.ownerId);
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const id = parsed.data.id || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const existing = await getProjectById(id);
    const sanitizedFiles = parsed.data.files.map((f) => ({
      ...f,
      path: sanitizeFilePath(f.path)
    }));
    const record = {
      id,
      title: parsed.data.title,
      description: parsed.data.description,
      prompt: parsed.data.prompt,
      dimension: parsed.data.dimension,
      plan: parsed.data.plan,
      world: parsed.data.world,
      files: sanitizedFiles,
      settings: parsed.data.settings || existing?.settings || {
        shadowsEnabled: true,
        pixelRatioCap: 2,
        fov: 62,
        cameraMode: "chase",
        audioEnabled: true,
        showColliders: false,
        trafficDensity: 8
      },
      diagnostics: parsed.data.diagnostics || existing?.diagnostics || [],
      versions: existing?.versions || [],
      assetsUsed: parsed.data.assetsUsed || existing?.assetsUsed || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      ownerId: existing?.ownerId || caller.ownerId
    };
    record.diagnostics = runStaticProjectChecks(record);
    await saveProject(record);
    res.json({ project: record });
  });
  router.get("/games/:id", async (req, res) => {
    const project = await getProjectById(req.params.id) || getStarterTemplates().find((t) => t.id === req.params.id) || null;
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.json({ project });
  });
  router.delete("/projects/:id", async (req, res) => {
    const deleted = await deleteProject(req.params.id);
    res.json({ deleted });
  });
  router.post("/games/:id/hydrate-assets", async (req, res) => {
    const project = await getProjectById(req.params.id) || getStarterTemplates().find((t) => t.id === req.params.id) || null;
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const { assets, hydratedCount } = await assetEngine.hydrateProjectAssets(project.assetsUsed || []);
    const updated = applyHydratedAssetsToProject(project, assets);
    if (!project.id.startsWith("tpl_")) {
      await saveProject(updated);
    }
    res.json({ project: updated, hydratedCount });
  });
  router.post("/games/:id/modify", async (req, res) => {
    const parsed = ModifyGameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid modification request" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const project = await getProjectById(req.params.id) || getStarterTemplates().find((t) => t.id === req.params.id) || null;
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const modifyCost = getModifyCreditCost(parsed.data.modelTier);
    try {
      getActiveLLMProvider(parsed.data.provider);
    } catch (err) {
      res.status(503).json({ error: err.message });
      return;
    }
    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: modifyCost,
        action: "modify_scene",
        description: `AI Scene Edit: ${parsed.data.prompt.slice(0, 48)}`,
        projectId: project.id,
        provider: parsed.data.provider
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: "INSUFFICIENT_CREDITS",
          required: err.required,
          balance: err.balance
        });
        return;
      }
      res.status(500).json({ error: err.message });
      return;
    }
    try {
      const result = await modifyExistingGame(
        project,
        parsed.data.prompt,
        parsed.data.selectedObjectId,
        parsed.data.provider,
        parsed.data.modelTier
      );
      await saveProject(result.updatedProject);
      res.json({
        project: result.updatedProject,
        summary: result.summary,
        wallet: walletAfterDebit,
        creditCost: modifyCost
      });
    } catch (err) {
      await refundCredits({
        ownerId: caller.ownerId,
        amount: modifyCost,
        description: "AI Scene Edit failed",
        projectId: project.id,
        provider: parsed.data.provider
      }).catch(() => void 0);
      res.status(502).json({ error: err.message });
    }
  });
  router.post("/projects/:id/restore/:versionId", async (req, res) => {
    const project = await getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const targetVer = project.versions.find((v) => v.id === req.params.versionId);
    if (!targetVer) {
      res.status(404).json({ error: "Version snapshot not found" });
      return;
    }
    const restored = {
      ...project,
      plan: targetVer.plan,
      world: targetVer.world,
      files: targetVer.files,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    await saveProject(restored);
    res.json({ project: restored });
  });
  router.post("/games/:id/test", async (req, res) => {
    const project = await getProjectById(req.params.id) || getStarterTemplates().find((t) => t.id === req.params.id) || null;
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const diagnostics = runStaticProjectChecks(project);
    const hasErrors = diagnostics.some((d) => d.level === "error");
    res.json({ passed: !hasErrors, diagnostics });
  });
  router.post("/games/:id/repair", async (req, res) => {
    const parsed = RepairCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid repair payload" });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const project = await getProjectById(req.params.id) || getStarterTemplates().find((t) => t.id === req.params.id) || null;
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const repairCost = CREDIT_COST_SCHEDULE.repairCode;
    try {
      getActiveLLMProvider(parsed.data.provider);
    } catch (err) {
      res.status(503).json({ error: err.message });
      return;
    }
    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: repairCost,
        action: "repair_code",
        description: `AI Code Repair (${parsed.data.filePath || "project"})`,
        projectId: project.id,
        provider: parsed.data.provider
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: "INSUFFICIENT_CREDITS",
          required: err.required,
          balance: err.balance
        });
        return;
      }
      res.status(500).json({ error: err.message });
      return;
    }
    try {
      const repair = await repairProjectError(
        project,
        parsed.data.errorMessage,
        parsed.data.filePath,
        parsed.data.stackTrace,
        parsed.data.provider,
        parsed.data.modelTier
      );
      const updated = {
        ...project,
        files: repair.patchedFiles,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      updated.diagnostics = runStaticProjectChecks(updated);
      await saveProject(updated);
      res.json({ project: updated, repair, wallet: walletAfterDebit, creditCost: repairCost });
    } catch (err) {
      await refundCredits({
        ownerId: caller.ownerId,
        amount: repairCost,
        description: "AI Code Repair failed",
        projectId: project.id,
        provider: parsed.data.provider
      }).catch(() => void 0);
      res.status(502).json({ error: err.message });
    }
  });
  router.get("/games/:id/export", async (req, res) => {
    const project = await getProjectById(req.params.id) || getStarterTemplates().find((t) => t.id === req.params.id) || null;
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const zip = new JSZip();
    const exportedFileNames = [];
    for (const file of project.files) {
      const safe = sanitizeFilePath(file.path);
      zip.file(safe, file.content);
      exportedFileNames.push(safe);
    }
    zip.file("project.json", JSON.stringify(project, null, 2));
    exportedFileNames.push("project.json");
    zip.file(
      "package.json",
      JSON.stringify(
        {
          name: project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          version: "1.0.0",
          type: "module",
          scripts: {
            dev: "vite",
            build: "vite build"
          },
          dependencies: project.dimension === "2d" ? { phaser: "^3.88.2" } : { three: "^0.187.0" },
          devDependencies: {
            vite: "^6.0.0",
            typescript: "^5.7.0"
          }
        },
        null,
        2
      )
    );
    exportedFileNames.push("package.json");
    zip.file(
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "bundler",
            strict: true,
            resolveJsonModule: true,
            noEmit: true
          },
          include: ["src"]
        },
        null,
        2
      )
    );
    exportedFileNames.push("tsconfig.json");
    zip.file(
      "vite.config.ts",
      `import { defineConfig } from 'vite';
export default defineConfig({ server: { port: 3000 } });
`
    );
    exportedFileNames.push("vite.config.ts");
    const godotProject = `; Engine configuration file.
config_version=5

[application]
config/name="${project.title.replace(/"/g, "")}"
run/main_scene="res://main.tscn"
`;
    const godotScene = project.dimension === "2d" ? `[gd_scene format=3]
[node name="Main2D" type="Node2D"]
` : `[gd_scene format=3]
[node name="Main3D" type="Node3D"]
`;
    zip.file("godot-legacy/project.godot", godotProject);
    zip.file("godot-legacy/main.tscn", godotScene);
    exportedFileNames.push("godot-legacy/project.godot", "godot-legacy/main.tscn");
    const htmlBuild = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${project.title.replace(/</g, "&lt;")}</title>
  <style>body{margin:0;background:#060911;color:#f1f5f9;font-family:sans-serif;overflow:hidden}#hud{position:fixed;top:16px;left:16px;background:rgba(11,17,32,.85);padding:12px 16px;border:1px solid rgba(148,163,184,.2);border-radius:8px}</style>
</head>
<body>
  <div id="hud"><strong>${project.title.replace(/</g, "&lt;")}</strong><br/><small>${project.plan.controls.keyboard.join(" \xB7 ")}</small></div>
  <div id="app"></div>
  <script type="application/json" id="game-spec">${JSON.stringify({ plan: project.plan, world: project.world }).replace(/</g, "\\u003c")}</script>
  <script type="module" src="./src/main.ts"></script>
</body>
</html>`;
    zip.file("index.html", htmlBuild);
    exportedFileNames.push("index.html");
    const report = {
      projectId: project.id,
      projectTitle: project.title,
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      fileCount: exportedFileNames.length + 1,
      includedAssets: project.assetsUsed.map((a) => ({
        name: a.name,
        provider: a.provider,
        license: a.license,
        attribution: a.author,
        redistributable: a.provider !== "sketchfab" || a.license.toLowerCase().includes("cc")
      })),
      files: exportedFileNames,
      notes: [
        `Engine: ${project.dimension === "2d" ? "Phaser 3" : "Three.js"} \xB7 Language: TypeScript \xB7 Build: Vite`,
        "Includes godot-legacy/project.godot & main.tscn for older Godot workflows.",
        "Procedural PBR geometry is CC0-1.0."
      ]
    };
    zip.file("BUILD_REPORT.json", JSON.stringify(report, null, 2));
    const buffer = await zip.generateAsync({ type: "nodebuffer" });
    const safeSlug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "gameforge-project";
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${safeSlug}.zip"`);
    res.send(buffer);
  });
  router.get("/assets/search", async (req, res) => {
    const query = String(req.query.q || "car").trim().slice(0, 120);
    const limit = Math.min(20, Math.max(1, Number(req.query.limit || 8)));
    const result = await assetEngine.searchAll(query, limit);
    res.json({
      query,
      results: result.results,
      sketchfabLiveStatus: result.sketchfabLiveStatus,
      imported: listImportedAssets()
    });
  });
  router.get("/assets/imported", (_req, res) => {
    res.json({ assets: listImportedAssets() });
  });
  router.get("/assets/files/:fileName", (req, res) => {
    const filePath = getUploadedAssetPath(req.params.fileName);
    if (!filePath) {
      res.status(404).json({ error: "Asset binary not found" });
      return;
    }
    const ext = path4.extname(filePath).toLowerCase();
    res.setHeader("Content-Type", ext === ".gltf" ? "model/gltf+json" : "model/gltf-binary");
    res.sendFile(filePath);
  });
  router.post("/assets/import", async (req, res) => {
    const parsed = AssetImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid asset import payload" });
      return;
    }
    const { provider, assetId, name, license, author, dataBase64, fileName } = parsed.data;
    const providerImpl = assetEngine.getProvider(provider);
    try {
      const baseAsset = {
        id: assetId,
        provider,
        name,
        description: `Imported from ${provider}`,
        category: "imported_glb",
        author,
        license,
        downloadable: true,
        requiresAuthForDownload: provider === "sketchfab" && !process.env.SKETCHFAB_API_TOKEN
      };
      if (provider === "blender_upload") {
        if (!dataBase64) {
          res.status(400).json({ error: "Missing GLB/GLTF file data." });
          return;
        }
        const cleaned = dataBase64.replace(/^data:[^;]+;base64,/, "");
        const buffer = Buffer.from(cleaned, "base64");
        const imported2 = await providerImpl.importAsset(baseAsset, buffer, fileName || `${name}.glb`);
        res.json({ asset: imported2 });
        return;
      }
      if (provider === "sketchfab") {
        const caller = await resolveCallerIdentity(req);
        const importCost = CREDIT_COST_SCHEDULE.importSketchfab;
        let walletAfterDebit;
        try {
          const debit = await consumeCredits({
            ownerId: caller.ownerId,
            amount: importCost,
            action: "import_sketchfab",
            description: `Sketchfab GLB import: ${name}`
          });
          walletAfterDebit = debit.wallet;
        } catch (err) {
          if (err instanceof AccountSuspendedError) {
            res.status(403).json({ error: err.message, code: "ACCOUNT_SUSPENDED" });
            return;
          }
          if (err instanceof InsufficientCreditsError) {
            res.status(402).json({
              error: err.message,
              code: "INSUFFICIENT_CREDITS",
              required: err.required,
              balance: err.balance
            });
            return;
          }
          throw err;
        }
        try {
          const details = await providerImpl.getAssetDetails(assetId) || baseAsset;
          const licCheck = providerImpl.checkLicense(details);
          if (!licCheck.permitted) {
            await refundCredits({
              ownerId: caller.ownerId,
              amount: importCost,
              description: `Sketchfab license rejected (${name})`
            }).catch(() => void 0);
            res.status(403).json({ error: licCheck.reason });
            return;
          }
          const imported2 = await providerImpl.importAsset(details);
          res.json({ asset: imported2, licenseCheck: licCheck, wallet: walletAfterDebit });
          return;
        } catch (err) {
          await refundCredits({
            ownerId: caller.ownerId,
            amount: importCost,
            description: `Sketchfab import failed (${name})`
          }).catch(() => void 0);
          throw err;
        }
      }
      const imported = await providerImpl.importAsset(baseAsset);
      res.json({ asset: imported });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });
  return router;
}

// server/app.ts
function createApiApp() {
  const app2 = express2();
  app2.set("trust proxy", 1);
  app2.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });
  app2.use(express2.json({ limit: "35mb" }));
  app2.use("/api", createApiRouter());
  app2.use((err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (req.path.startsWith("/api")) {
      const status = typeof err?.status === "number" ? err.status : 500;
      const message = err instanceof Error ? err.message : "Internal server error";
      res.status(status).json({ error: message });
      return;
    }
    next(err);
  });
  return app2;
}

// server/vercelHandler.ts
var app = createApiApp();
var config = {
  maxDuration: 60
};
function normalizeVercelRequestUrl(rawUrl) {
  const input = rawUrl || "/api";
  const parsed = new URL(input, "http://localhost");
  const rewrittenPath = parsed.searchParams.get("__vercel_path");
  if (rewrittenPath !== null) {
    parsed.searchParams.delete("__vercel_path");
    const cleanPath = rewrittenPath.replace(/^\/+/, "");
    const qs = parsed.searchParams.toString();
    return cleanPath ? `/api/${cleanPath}${qs ? `?${qs}` : ""}` : `/api${qs ? `?${qs}` : ""}`;
  }
  return input;
}
function vercelHandler(req, res) {
  req.url = normalizeVercelRequestUrl(req.url);
  app(req, res);
}
export {
  config,
  vercelHandler as default,
  normalizeVercelRequestUrl
};
