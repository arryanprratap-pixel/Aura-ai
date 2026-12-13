import express from 'express';
import path from 'path';
import JSZip from 'jszip';
import type {
  ApiIntegrationRecord,
  AssetSearchResult,
  AssetSourceType,
  ExportBundleReport,
  ProjectRecord,
} from '../../src/types/game.ts';
import {
  deleteApiIntegration,
  deleteProject,
  getProjectById,
  getStorageStatus,
  getUploadedAssetPath,
  listApiIntegrations,
  listImportedAssets,
  listProjects,
  saveApiIntegration,
  saveProject,
} from '../database/store.ts';
import { jobManager } from '../jobs/jobManager.ts';
import {
  AdminLoginSchema,
  AssetImportSchema,
  CreateApiIntegrationSchema,
  CreditPurchaseRequestSchema,
  DeductCreditsSchema,
  GenerateGameSchema,
  GeneratePlanSchema,
  ModifyGameSchema,
  ProxyApiIntegrationSchema,
  RepairCodeSchema,
  SaveProjectSchema,
  SendDirectCreditsSchema,
  SuspendUserSchema,
  SyncFirestoreAdminSchema,
  TestProviderSchema,
  TopUpCreditsSchema,
  UnlockUnlimitedSchema,
  UserProfileSchema,
  assertSafeHttpsEndpoint,
  rateLimitMiddleware,
  sanitizeFilePath,
} from '../security/validation.ts';
import {
  createAdminSessionToken,
  getOwnerUnlimitedEmail,
  isOwnerUnlimitedEmail,
  requireAdminAuth,
  resolveCallerIdentity,
  verifyAdminCredentials,
  verifyAdminPassword,
  type AuthenticatedAdminRequest,
} from '../security/adminAuth.ts';
import { analyzePrompt, createGamePlan } from '../services/ai/promptEngine.ts';
import {
  geminiProvider,
  getAIProvidersSummary,
  getActiveLLMProvider,
  testLLMProviderConnection,
} from '../services/ai/providers/geminiProvider.ts';
import { repairProjectError, runStaticProjectChecks } from '../services/ai/debugEngine.ts';
import {
  applyHydratedAssetsToProject,
  generateWorldData,
  modifyExistingGame,
} from '../services/ai/worldCodeEngine.ts';
import { assetEngine } from '../services/asset-providers/assetProvider.ts';
import {
  AccountSuspendedError,
  CREDIT_COST_SCHEDULE,
  CREDIT_PACKS,
  InsufficientCreditsError,
  approvePurchaseRequest,
  assertAccountActive,
  claimDailyRefill,
  consumeCredits,
  createPurchaseRequest,
  deductDirectCredits,
  deleteUserAccount,
  getAdminDashboardPayload,
  getCreditWallet,
  getGenerationCreditCost,
  getModifyCreditCost,
  getSavedUserProfile,
  getUserPurchaseRequests,
  grantCreditPack,
  refundCredits,
  rejectPurchaseRequest,
  restoreUserAccount,
  sendDirectCredits,
  suspendUserAccount,
  syncFirestoreSnapshotToLocal,
  unlockUnlimitedCredits,
  upsertSavedUserProfile,
} from '../services/credits/creditService.ts';
import { buildModularProjectFiles, buildStandalonePlayableHtml, getStarterTemplates } from '../templates/starterTemplates.ts';

export function createApiRouter() {
  const baseRouter = express.Router();
  const wrapAsync = <T extends express.RequestHandler>(fn: T): express.RequestHandler => {
    return (req, res, next) => {
      try {
        const result = fn(req, res, next) as unknown;
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          (result as Promise<unknown>).catch(next);
        }
      } catch (err) {
        next(err);
      }
    };
  };

  const router = new Proxy(baseRouter, {
    get(target, prop, receiver) {
      if (prop === 'get' || prop === 'post' || prop === 'put' || prop === 'patch' || prop === 'delete') {
        type RoutePath = string | RegExp | Array<string | RegExp>;
        return (routePath: RoutePath, ...handlers: express.RequestHandler[]) =>
          (target[prop] as (p: RoutePath, ...h: express.RequestHandler[]) => express.Router)(
            routePath,
            ...handlers.map((h) => wrapAsync(h))
          );
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  router.use(rateLimitMiddleware(90, 60_000));

  // Health & Environment Capabilities (never exposes secret values)
  router.get('/health', (_req, res) => {
    const storage = getStorageStatus();
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      capabilities: {
        geminiConfigured: geminiProvider.isConfigured(),
        sketchfabDownloadConfigured: Boolean(process.env.SKETCHFAB_API_TOKEN),
        storageMode: storage.mode,
        supabaseConfigured: storage.supabaseConfigured,
        supabaseSchemaMissing: storage.supabaseSchemaMissing,
        integrationsSupported: true,
        integrationsCount: listApiIntegrations().length,
        aiProviders: getAIProvidersSummary(),
        engineStack: {
          engine3d: 'Three.js',
          engine2d: 'Phaser 3',
          language: 'TypeScript',
          buildSystem: 'Vite',
          legacyTarget: 'Godot 4 Export',
        },
      },
    });
  });

  // Starter Templates
  router.get('/templates', (_req, res) => {
    res.json({ templates: getStarterTemplates() });
  });

  // Server-Proxied External API Integrations (never stores raw API secrets in client UI)
  router.get('/integrations', (_req, res) => {
    const envNames = [
      'GEMINI_API_KEY',
      'LLAMA_API_KEY',
      'ANTHROPIC_API_KEY',
      'OPENAI_API_KEY',
      'MOONSHOT_API_KEY',
      'SKETCHFAB_API_TOKEN',
      'SUPABASE_URL',
    ];
    const serverEnvStatus: Record<string, boolean> = {};
    for (const key of envNames) {
      serverEnvStatus[key] = Boolean(process.env[key]?.trim());
    }
    res.json({
      integrations: listApiIntegrations(),
      serverEnvStatus,
    });
  });

  router.post('/integrations', (req, res) => {
    const parsed = CreateApiIntegrationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid integration payload' });
      return;
    }
    try {
      assertSafeHttpsEndpoint(parsed.data.endpointUrl);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    const record: ApiIntegrationRecord = {
      id: parsed.data.id || `api_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: parsed.data.name,
      category: parsed.data.category,
      endpointUrl: parsed.data.endpointUrl,
      method: parsed.data.method || 'GET',
      authEnvVarName: parsed.data.authEnvVarName?.trim() || undefined,
      sampleBody: parsed.data.sampleBody?.trim() || undefined,
      description: parsed.data.description?.trim() || `${parsed.data.category} integration`,
      enabled: parsed.data.enabled ?? true,
      builtin: false,
      createdAt: new Date().toISOString(),
    };
    const saved = saveApiIntegration(record);
    res.status(201).json({ integration: saved });
  });

  router.delete('/integrations/:id', (req, res) => {
    const targetId = req.params.id;
    const list = listApiIntegrations();
    const match = list.find((item) => item.id === targetId);
    if (!match) {
      res.status(404).json({ error: 'Integration not found' });
      return;
    }
    if (match.builtin) {
      res.status(400).json({ error: 'Built-in integrations cannot be deleted.' });
      return;
    }
    const deleted = deleteApiIntegration(targetId);
    res.json({ deleted });
  });

  router.post('/integrations/:id/proxy', async (req, res) => {
    const parsed = ProxyApiIntegrationSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid proxy payload' });
      return;
    }
    const integration = listApiIntegrations().find((item) => item.id === req.params.id);
    if (!integration) {
      res.status(404).json({ error: 'Integration not found' });
      return;
    }
    if (!integration.enabled) {
      res.status(400).json({ error: 'This API integration is disabled.' });
      return;
    }

    try {
      assertSafeHttpsEndpoint(integration.endpointUrl);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain;q=0.9',
      'User-Agent': 'AuraAI-GameStudio/1.0',
    };
    if (integration.authEnvVarName) {
      const secretVal = process.env[integration.authEnvVarName]?.trim();
      if (!secretVal) {
        res.status(400).json({
          error: `Server environment variable "${integration.authEnvVarName}" is not configured. Add it in server .env / Secrets.`,
        });
        return;
      }
      headers.Authorization = `Bearer ${secretVal}`;
    }

    let requestBody: string | undefined;
    if (integration.method === 'POST') {
      headers['Content-Type'] = 'application/json';
      if (parsed.data.payload) {
        requestBody = JSON.stringify(parsed.data.payload);
      } else if (integration.sampleBody) {
        requestBody = integration.sampleBody;
      } else {
        requestBody = JSON.stringify({ source: 'aura-ai', timestamp: new Date().toISOString() });
      }
    }

    const started = Date.now();
    try {
      const upstream = await fetch(integration.endpointUrl, {
        method: integration.method,
        headers,
        body: requestBody,
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Date.now() - started;
      const rawText = await upstream.text();
      const truncated = rawText.slice(0, 8192);
      let data: unknown = truncated;
      try {
        data = JSON.parse(truncated);
      } catch {
        data = truncated;
      }

      if (!integration.builtin) {
        saveApiIntegration({
          ...integration,
          lastTestedAt: new Date().toISOString(),
          lastStatus: upstream.status,
        });
      }

      res.json({
        ok: upstream.ok,
        status: upstream.status,
        latencyMs,
        integrationId: integration.id,
        data,
      });
    } catch (err) {
      const latencyMs = Date.now() - started;
      res.status(502).json({
        ok: false,
        status: 502,
        latencyMs,
        error: `Upstream request failed: ${(err as Error).message}`,
      });
    }
  });

  // Test AI Provider Connection (server-side key check + ping)
  router.post('/ai/providers/test', async (req, res) => {
    const parsed = TestProviderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid provider' });
      return;
    }
    try {
      const result = await testLLMProviderConnection(parsed.data.provider);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: (err as Error).message });
    }
  });

  // Saved User Profile Data Routes
  router.get('/user/profile', async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    const profile = getSavedUserProfile(caller.ownerId, {
      displayName: caller.displayName,
      email: caller.email,
    });
    res.json({ profile });
  });

  router.post('/user/profile', async (req, res) => {
    const parsed = UserProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data' });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    try {
      const result = await upsertSavedUserProfile(caller.ownerId, {
        fullName: parsed.data.fullName,
        email: parsed.data.email || caller.email || '',
        phone: parsed.data.phone,
        upiOrPaymentName: parsed.data.upiOrPaymentName,
        bio: parsed.data.bio,
        lastPaymentRef: parsed.data.lastPaymentRef,
        lastNote: parsed.data.lastNote,
        lastCreditsAmount: parsed.data.lastCreditsAmount,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Credits, Purchase Requests & Owner Unlimited Routes
  router.get('/credits', async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    const savedProfile = getSavedUserProfile(caller.ownerId, {
      displayName: caller.displayName,
      email: caller.email,
    });
    const wallet = await getCreditWallet(caller.ownerId, {
      displayName: savedProfile.fullName || caller.displayName,
      email: savedProfile.email || caller.email,
    });
    const requests = getUserPurchaseRequests(caller.ownerId);
    res.json({
      wallet,
      profile: savedProfile,
      costs: CREDIT_COST_SCHEDULE,
      packs: CREDIT_PACKS,
      requests,
    });
  });

  router.post('/credits/claim-daily', async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    try {
      const result = await claimDailyRefill(caller.ownerId);
      res.json(result);
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/credits/request', async (req, res) => {
    const parsed = CreditPurchaseRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credit request' });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const requesterName =
      parsed.data.requesterName?.trim() || caller.displayName || 'Workspace User';
    const requesterEmail = parsed.data.requesterEmail?.trim() || caller.email || '';

    try {
      // Automatically persist every purchase field when they submit a request
      await upsertSavedUserProfile(caller.ownerId, {
        fullName: requesterName,
        email: requesterEmail,
        phone: parsed.data.requesterPhone,
        lastPaymentRef: parsed.data.paymentRef,
        lastNote: parsed.data.note,
        lastCreditsAmount: parsed.data.customCredits,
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
        requestId: parsed.data.requestId,
      });
      const wallet = await getCreditWallet(caller.ownerId);
      const profile = getSavedUserProfile(caller.ownerId);
      res.status(201).json({ request, wallet, profile });
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/credits/topup', requireAdminAuth, async (req, res) => {
    const parsed = TopUpCreditsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credit pack' });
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
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Owner Google Sign-In + Password Unlock for Unlimited Credits
  router.post('/auth/unlock-unlimited', async (req, res) => {
    const parsed = UnlockUnlimitedSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Password is required' });
      return;
    }

    const caller = await resolveCallerIdentity(req);
    const expectedEmail = getOwnerUnlimitedEmail();
    if (!caller.authenticated || !caller.emailVerified || !isOwnerUnlimitedEmail(caller.email)) {
      res.status(403).json({
        error: `Sign in with a verified owner Google account (${expectedEmail}) before unlocking Unlimited Credits.`,
      });
      return;
    }

    if (!verifyAdminPassword(parsed.data.password)) {
      res.status(401).json({ error: 'Incorrect owner password.' });
      return;
    }

    const wallet = await unlockUnlimitedCredits(
      caller.ownerId,
      caller.email || expectedEmail,
      caller.displayName
    );
    const adminToken = createAdminSessionToken('Aryan', 'owner');
    res.json({ wallet, adminToken, adminId: 'Aryan', unlimited: true });
  });

  // Admin Dashboard Authentication & Operations
  router.post('/admin/login', (req, res) => {
    const parsed = AdminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials payload' });
      return;
    }

    if (!verifyAdminCredentials(parsed.data.id, parsed.data.password)) {
      res.status(401).json({ error: 'Invalid Admin ID or password.' });
      return;
    }

    const adminId = parsed.data.id.trim();
    const adminToken = createAdminSessionToken(adminId, 'admin');
    res.json({
      adminToken,
      adminId,
      dashboard: getAdminDashboardPayload(adminId),
    });
  });

  router.get('/admin/dashboard', requireAdminAuth, (req: AuthenticatedAdminRequest, res) => {
    const adminId = req.adminSession?.sub || 'Aryan';
    res.json(getAdminDashboardPayload(adminId));
  });

  router.post(
    '/admin/sync-firestore',
    requireAdminAuth,
    async (req: AuthenticatedAdminRequest, res) => {
      const parsed = SyncFirestoreAdminSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Firestore sync payload' });
        return;
      }
      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const result = await syncFirestoreSnapshotToLocal(parsed.data);
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  router.post(
    '/admin/requests/:id/give',
    requireAdminAuth,
    async (req: AuthenticatedAdminRequest, res) => {
      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const result = await approvePurchaseRequest(req.params.id, adminId);
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  router.post(
    '/admin/requests/:id/reject',
    requireAdminAuth,
    (req: AuthenticatedAdminRequest, res) => {
      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const request = rejectPurchaseRequest(req.params.id, adminId);
        res.json({
          request,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  router.post(
    '/admin/send-credits',
    requireAdminAuth,
    async (req: AuthenticatedAdminRequest, res) => {
      const parsed = SendDirectCreditsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credit transfer payload' });
        return;
      }
      if (!parsed.data.targetOwnerId && !parsed.data.targetEmail) {
        res.status(400).json({ error: 'Provide a recipient user ID or email.' });
        return;
      }

      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const result = await sendDirectCredits({
          targetOwnerId: parsed.data.targetOwnerId,
          targetEmail: parsed.data.targetEmail,
          targetName: parsed.data.targetName,
          amount: parsed.data.amount,
          grantUnlimited: parsed.data.grantUnlimited,
          reason: parsed.data.reason,
          adminLabel: adminId,
        });
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  router.post(
    '/admin/deduct-credits',
    requireAdminAuth,
    async (req: AuthenticatedAdminRequest, res) => {
      const parsed = DeductCreditsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credit deduction payload' });
        return;
      }
      if (!parsed.data.targetOwnerId && !parsed.data.targetEmail) {
        res.status(400).json({ error: 'Provide a player user ID or email.' });
        return;
      }

      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const result = await deductDirectCredits({
          targetOwnerId: parsed.data.targetOwnerId,
          targetEmail: parsed.data.targetEmail,
          amount: parsed.data.amount,
          revokeUnlimited: parsed.data.revokeUnlimited,
          reason: parsed.data.reason,
          adminLabel: adminId,
        });
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  router.post(
    '/admin/users/:ownerId/suspend',
    requireAdminAuth,
    async (req: AuthenticatedAdminRequest, res) => {
      const parsed = SuspendUserSchema.safeParse(req.body || {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid suspension payload' });
        return;
      }
      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const wallet = await suspendUserAccount({
          targetOwnerId: req.params.ownerId,
          suspendedUntil: parsed.data.suspendedUntil,
          reason: parsed.data.reason,
          adminLabel: adminId,
        });
        res.json({
          wallet,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  router.post(
    '/admin/users/:ownerId/restore',
    requireAdminAuth,
    async (req: AuthenticatedAdminRequest, res) => {
      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const wallet = await restoreUserAccount(req.params.ownerId);
        res.json({
          wallet,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  router.delete(
    '/admin/users/:ownerId',
    requireAdminAuth,
    async (req: AuthenticatedAdminRequest, res) => {
      const adminId = req.adminSession?.sub || 'Aryan';
      try {
        const result = await deleteUserAccount(req.params.ownerId);
        res.json({
          ...result,
          dashboard: getAdminDashboardPayload(adminId),
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // Plan Only
  router.post('/games/plan', async (req, res) => {
    const parsed = GeneratePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request' });
      return;
    }

    const caller = await resolveCallerIdentity(req);
    const planCost = CREDIT_COST_SCHEDULE.generatePlan;
    try {
      getActiveLLMProvider(parsed.data.provider);
    } catch (err) {
      res.status(503).json({ error: (err as Error).message });
      return;
    }

    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: planCost,
        action: 'generate_plan',
        description: `Game blueprint plan (${parsed.data.provider})`,
        provider: parsed.data.provider,
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: 'INSUFFICIENT_CREDITS',
          required: err.required,
          balance: err.balance,
        });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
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
        description: 'Game blueprint plan failed',
        provider: parsed.data.provider,
      }).catch(() => undefined);
      res.status(502).json({ error: (err as Error).message });
    }
  });

  // Full Generation Pipeline with Background Job ID & Real Progress
  router.post('/games/generate', async (req, res) => {
    const parsed = GenerateGameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid generation payload' });
      return;
    }

    const caller = await resolveCallerIdentity(req);
    const { prompt, dimensionHint, projectId, modelTier, provider } = parsed.data;
    try {
      const selectedProvider = getActiveLLMProvider(provider);
      if (!selectedProvider.isConfigured()) {
        res.status(503).json({
          error: `Selected AI provider "${provider}" is not configured on the server.`,
        });
        return;
      }
    } catch (err) {
      res.status(503).json({ error: (err as Error).message });
      return;
    }

    const generationCost = getGenerationCreditCost(modelTier);
    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: generationCost,
        action: 'generate_game',
        description: `Generate ${dimensionHint === 'auto' ? '3D/2D' : dimensionHint.toUpperCase()} game (${provider} · ${modelTier})`,
        projectId,
        provider,
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: 'INSUFFICIENT_CREDITS',
          required: err.required,
          balance: err.balance,
        });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
      return;
    }

    const job = jobManager.createJob(prompt);
    const isServerless = Boolean(
      parsed.data.sync === true ||
        process.env.VERCEL ||
        process.env.VERCEL_URL ||
        process.env.NOW_REGION ||
        process.env.AWS_LAMBDA_FUNCTION_NAME
    );

    const runGenerationPipeline = async (): Promise<ProjectRecord | null> => {
      try {
        jobManager.advanceStage(job.id, 'understanding_prompt', 14, `Extracting genre & mechanics (${provider} · ${modelTier})`);
        const analysis = await analyzePrompt(prompt, dimensionHint, modelTier, provider);

        jobManager.advanceStage(job.id, 'planning_game', 30, `Architecting ${analysis.dimension.toUpperCase()} ${analysis.genre}`);
        const plan = await createGamePlan(prompt, analysis, modelTier, provider);

        jobManager.advanceStage(job.id, 'finding_assets', 46, `Searching & downloading ${plan.assetRequirements.length} 3D asset categories`);
        const requirementsWithPlayer =
          plan.dimension === '3d' &&
          !plan.assetRequirements.some((r) => r.category === 'vehicle' || r.category === 'traffic_car')
            ? [
                {
                  query: plan.player.name || 'sports car',
                  category: 'vehicle' as const,
                  count: 1,
                  priority: 'high' as const,
                },
                ...plan.assetRequirements,
              ]
            : plan.assetRequirements;

        const assetBucket = await assetEngine.resolveAndDownloadAssets(
          requirementsWithPlayer,
          (detail) => jobManager.advanceStage(job.id, 'finding_assets', 54, detail),
          {
            skipBinaryDownload: isServerless,
            searchTimeoutMs: isServerless ? 3500 : 8000,
          }
        );

        jobManager.advanceStage(job.id, 'building_world', 68, 'Generating terrain, road network, weather, and scene props');
        const world = await generateWorldData(prompt, analysis, plan, assetBucket, modelTier, provider);

        jobManager.advanceStage(job.id, 'generating_gameplay', 82, 'Writing modular TypeScript physics and controller files');
        const files = buildModularProjectFiles(plan, world);
        const now = new Date().toISOString();
        const targetId = projectId || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

        const newProject: ProjectRecord = {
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
            cameraMode: plan.dimension === '2d' ? 'top_down' : 'chase',
            audioEnabled: true,
            showColliders: false,
            trafficDensity: world.trafficCount,
          },
          diagnostics: [],
          versions: [],
          assetsUsed: assetBucket,
          createdAt: now,
          updatedAt: now,
          ownerId: caller.ownerId,
        };

        jobManager.advanceStage(job.id, 'testing_game', 92, 'Running static & physics integrity diagnostics');
        newProject.diagnostics = runStaticProjectChecks(newProject);

        jobManager.advanceStage(job.id, 'preparing_preview', 97, 'Saving project and initializing runtime');
        await saveProject(newProject);

        jobManager.completeJob(job.id, newProject.id);
        return newProject;
      } catch (err) {
        await refundCredits({
          ownerId: caller.ownerId,
          amount: generationCost,
          description: `Game generation failed (${provider} · ${modelTier})`,
          projectId,
          provider,
        }).catch(() => undefined);
        jobManager.failJob(job.id, (err as Error).message);
        return null;
      }
    };

    if (isServerless) {
      const completedProject = await runGenerationPipeline();
      const finalJob = jobManager.getJob(job.id) || job;
      const finalWallet = await getCreditWallet(caller.ownerId).catch(() => walletAfterDebit);
      if (finalJob.status === 'failed' || !completedProject) {
        res.status(502).json({
          error: finalJob.error || 'AI generation failed.',
          jobId: job.id,
          job: finalJob,
          wallet: finalWallet,
        });
        return;
      }
      res.status(200).json({
        jobId: job.id,
        job: finalJob,
        project: completedProject,
        wallet: finalWallet,
        creditCost: generationCost,
      });
      return;
    }

    // Run pipeline asynchronously while streaming progress over SSE / polling
    void runGenerationPipeline();

    res.status(202).json({ jobId: job.id, job, wallet: walletAfterDebit, creditCost: generationCost });
  });

  // Job polling & SSE stream
  router.get('/jobs/:id', (req, res) => {
    const job = jobManager.getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ job });
  });

  router.get('/jobs/:id/stream', (req, res) => {
    const job = jobManager.getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    jobManager.subscribe(req.params.id, res);
  });

  // Projects CRUD
  router.get('/projects', async (req, res) => {
    const caller = await resolveCallerIdentity(req);
    const saved = await listProjects(caller.ownerId);
    res.json({ projects: saved });
  });

  router.post('/projects', async (req, res) => {
    const parsed = SaveProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project payload' });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    try {
      assertAccountActive(caller.ownerId);
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
    }
    const now = new Date().toISOString();
    const id = parsed.data.id || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const existing = await getProjectById(id);
    const sanitizedFiles = parsed.data.files.map((f) => ({
      ...f,
      path: sanitizeFilePath(f.path),
    }));

    const record: ProjectRecord = {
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
        cameraMode: 'chase',
        audioEnabled: true,
        showColliders: false,
        trafficDensity: 8,
      },
      diagnostics: parsed.data.diagnostics || existing?.diagnostics || [],
      versions: existing?.versions || [],
      assetsUsed: parsed.data.assetsUsed || existing?.assetsUsed || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      ownerId: existing?.ownerId || caller.ownerId,
    };
    record.diagnostics = runStaticProjectChecks(record);
    await saveProject(record);
    res.json({ project: record });
  });

  router.get('/games/:id', async (req, res) => {
    const project =
      (await getProjectById(req.params.id)) ||
      getStarterTemplates().find((t) => t.id === req.params.id) ||
      null;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    res.json({ project });
  });

  router.delete('/projects/:id', async (req, res) => {
    const deleted = await deleteProject(req.params.id);
    res.json({ deleted });
  });

  // Hydrate / download missing Sketchfab GLBs for an existing project and re-link references
  router.post('/games/:id/hydrate-assets', async (req, res) => {
    const project =
      (await getProjectById(req.params.id)) ||
      getStarterTemplates().find((t) => t.id === req.params.id) ||
      null;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const { assets, hydratedCount } = await assetEngine.hydrateProjectAssets(project.assetsUsed || []);
    const updated = applyHydratedAssetsToProject(project, assets);
    if (!project.id.startsWith('tpl_')) {
      await saveProject(updated);
    }
    res.json({ project: updated, hydratedCount });
  });

  // AI Modification (Conversational Scene Editing)
  router.post('/games/:id/modify', async (req, res) => {
    const parsed = ModifyGameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid modification request' });
      return;
    }

    const caller = await resolveCallerIdentity(req);
    const project =
      (await getProjectById(req.params.id)) ||
      getStarterTemplates().find((t) => t.id === req.params.id) ||
      null;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const modifyCost = getModifyCreditCost(parsed.data.modelTier);
    try {
      getActiveLLMProvider(parsed.data.provider);
    } catch (err) {
      res.status(503).json({ error: (err as Error).message });
      return;
    }

    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: modifyCost,
        action: 'modify_scene',
        description: `AI Scene Edit: ${parsed.data.prompt.slice(0, 48)}`,
        projectId: project.id,
        provider: parsed.data.provider,
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: 'INSUFFICIENT_CREDITS',
          required: err.required,
          balance: err.balance,
        });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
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
        creditCost: modifyCost,
      });
    } catch (err) {
      await refundCredits({
        ownerId: caller.ownerId,
        amount: modifyCost,
        description: 'AI Scene Edit failed',
        projectId: project.id,
        provider: parsed.data.provider,
      }).catch(() => undefined);
      res.status(502).json({ error: (err as Error).message });
    }
  });

  // Restore Version
  router.post('/projects/:id/restore/:versionId', async (req, res) => {
    const project = await getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const targetVer = project.versions.find((v) => v.id === req.params.versionId);
    if (!targetVer) {
      res.status(404).json({ error: 'Version snapshot not found' });
      return;
    }
    const restored: ProjectRecord = {
      ...project,
      plan: targetVer.plan,
      world: targetVer.world,
      files: targetVer.files,
      updatedAt: new Date().toISOString(),
    };
    await saveProject(restored);
    res.json({ project: restored });
  });

  // Diagnostics / Test Endpoint
  router.post('/games/:id/test', async (req, res) => {
    const project =
      (await getProjectById(req.params.id)) ||
      getStarterTemplates().find((t) => t.id === req.params.id) ||
      null;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const diagnostics = runStaticProjectChecks(project);
    const hasErrors = diagnostics.some((d) => d.level === 'error');
    res.json({ passed: !hasErrors, diagnostics });
  });

  // AI Debugging / Repair Endpoint
  router.post('/games/:id/repair', async (req, res) => {
    const parsed = RepairCodeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid repair payload' });
      return;
    }
    const caller = await resolveCallerIdentity(req);
    const project =
      (await getProjectById(req.params.id)) ||
      getStarterTemplates().find((t) => t.id === req.params.id) ||
      null;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const repairCost = CREDIT_COST_SCHEDULE.repairCode;
    try {
      getActiveLLMProvider(parsed.data.provider);
    } catch (err) {
      res.status(503).json({ error: (err as Error).message });
      return;
    }

    let walletAfterDebit;
    try {
      const debit = await consumeCredits({
        ownerId: caller.ownerId,
        amount: repairCost,
        action: 'repair_code',
        description: `AI Code Repair (${parsed.data.filePath || 'project'})`,
        projectId: project.id,
        provider: parsed.data.provider,
      });
      walletAfterDebit = debit.wallet;
    } catch (err) {
      if (err instanceof AccountSuspendedError) {
        res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
        return;
      }
      if (err instanceof InsufficientCreditsError) {
        res.status(402).json({
          error: err.message,
          code: 'INSUFFICIENT_CREDITS',
          required: err.required,
          balance: err.balance,
        });
        return;
      }
      res.status(500).json({ error: (err as Error).message });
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
      const updated: ProjectRecord = {
        ...project,
        files: repair.patchedFiles,
        updatedAt: new Date().toISOString(),
      };
      updated.diagnostics = runStaticProjectChecks(updated);
      await saveProject(updated);
      res.json({ project: updated, repair, wallet: walletAfterDebit, creditCost: repairCost });
    } catch (err) {
      await refundCredits({
        ownerId: caller.ownerId,
        amount: repairCost,
        description: 'AI Code Repair failed',
        projectId: project.id,
        provider: parsed.data.provider,
      }).catch(() => undefined);
      res.status(502).json({ error: (err as Error).message });
    }
  });

  // Export Project ZIP (with build report & asset attribution)
  router.get('/games/:id/export', async (req, res) => {
    const project =
      (await getProjectById(req.params.id)) ||
      getStarterTemplates().find((t) => t.id === req.params.id) ||
      null;
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }

    const zip = new JSZip();
    const exportedFileNames: string[] = [];

    for (const file of project.files) {
      const safe = sanitizeFilePath(file.path);
      zip.file(safe, file.content);
      exportedFileNames.push(safe);
    }

    if (!exportedFileNames.includes('standalone.html')) {
      zip.file('standalone.html', buildStandalonePlayableHtml(project.plan, project.world));
      exportedFileNames.push('standalone.html');
    }

    zip.file('project.json', JSON.stringify(project, null, 2));
    exportedFileNames.push('project.json');

    zip.file(
      'package.json',
      JSON.stringify(
        {
          name: project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          version: '1.0.0',
          type: 'module',
          scripts: {
            dev: 'vite',
            build: 'vite build',
          },
          dependencies:
            project.dimension === '2d'
              ? { phaser: '^3.88.2' }
              : { three: '^0.187.0' },
          devDependencies: {
            vite: '^6.0.0',
            typescript: '^5.7.0',
          },
        },
        null,
        2
      )
    );
    exportedFileNames.push('package.json');

    zip.file(
      'tsconfig.json',
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            resolveJsonModule: true,
            noEmit: true,
          },
          include: ['src'],
        },
        null,
        2
      )
    );
    exportedFileNames.push('tsconfig.json');

    zip.file(
      'vite.config.ts',
      `import { defineConfig } from 'vite';\nexport default defineConfig({ server: { port: 3000 } });\n`
    );
    exportedFileNames.push('vite.config.ts');

    // Legacy Godot 4 compatibility manifest & root scene for older project workflows
    const godotProject = `; Engine configuration file.\nconfig_version=5\n\n[application]\nconfig/name="${project.title.replace(/"/g, '')}"\nrun/main_scene="res://main.tscn"\n`;
    const godotScene =
      project.dimension === '2d'
        ? `[gd_scene format=3]\n[node name="Main2D" type="Node2D"]\n`
        : `[gd_scene format=3]\n[node name="Main3D" type="Node3D"]\n`;
    zip.file('godot-legacy/project.godot', godotProject);
    zip.file('godot-legacy/main.tscn', godotScene);
    exportedFileNames.push('godot-legacy/project.godot', 'godot-legacy/main.tscn');

    // Include playable Vite HTML entry (with touch control anchors)
    const htmlBuild = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>${project.title.replace(/</g, '&lt;')}</title>
  <style>body{margin:0;background:#060911;color:#f1f5f9;font-family:system-ui,sans-serif;overflow:hidden}#hud{position:fixed;top:16px;left:16px;z-index:10;background:rgba(11,17,32,.85);padding:12px 16px;border:1px solid rgba(148,163,184,.2);border-radius:10px}#app{width:100vw;height:100vh}#touch-controls{position:fixed;inset:auto 16px 18px 16px;z-index:10;display:flex;justify-content:space-between;pointer-events:none}.tbtn{pointer-events:auto;width:58px;height:58px;border-radius:14px;border:1px solid rgba(255,255,255,.25);background:rgba(15,23,42,.75);color:#fff;font-weight:700}</style>
</head>
<body>
  <div id="hud"><strong>${project.title.replace(/</g, '&lt;')}</strong><br/><small>${project.plan.controls.keyboard.join(' · ')}</small></div>
  <div id="app"></div>
  ${
    project.dimension === '2d'
      ? `<div id="touch-controls"><div style="display:flex;gap:10px"><button class="tbtn" id="touch-left">◀</button><button class="tbtn" id="touch-right">▶</button></div><button class="tbtn" id="touch-jump" style="width:82px">JUMP</button></div>`
      : ''
  }
  <script type="application/json" id="game-spec">${JSON.stringify({ plan: project.plan, world: project.world }).replace(/</g, '\\u003c')}</script>
  <script type="module" src="./src/main.ts"></script>
</body>
</html>`;
    zip.file('index.html', htmlBuild);
    exportedFileNames.push('index.html');

    const report: ExportBundleReport = {
      projectId: project.id,
      projectTitle: project.title,
      exportedAt: new Date().toISOString(),
      fileCount: exportedFileNames.length + 1,
      includedAssets: project.assetsUsed.map((a) => ({
        name: a.name,
        provider: a.provider,
        license: a.license,
        attribution: a.author,
        redistributable: a.provider !== 'sketchfab' || a.license.toLowerCase().includes('cc'),
      })),
      files: exportedFileNames,
      notes: [
        `Engine: ${project.dimension === '2d' ? 'Phaser 3' : 'Three.js'} · Language: TypeScript · Build: Vite`,
        'Includes standalone.html for instant zero-install single-file play in any desktop or mobile browser.',
        'Includes godot-legacy/project.godot & main.tscn for older Godot workflows.',
        'Procedural PBR geometry is CC0-1.0.',
      ],
    };
    zip.file('BUILD_REPORT.json', JSON.stringify(report, null, 2));

    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const safeSlug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'gameforge-project';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.zip"`);
    res.send(buffer);
  });

  // Asset Engine Routes
  router.get('/assets/search', async (req, res) => {
    const query = String(req.query.q || 'car').trim().slice(0, 120);
    const limit = Math.min(20, Math.max(1, Number(req.query.limit || 8)));
    const result = await assetEngine.searchAll(query, limit);
    res.json({
      query,
      results: result.results,
      sketchfabLiveStatus: result.sketchfabLiveStatus,
      imported: listImportedAssets(),
    });
  });

  router.get('/assets/imported', (_req, res) => {
    res.json({ assets: listImportedAssets() });
  });

  router.get('/assets/files/:fileName', (req, res) => {
    const filePath = getUploadedAssetPath(req.params.fileName);
    if (!filePath) {
      res.status(404).json({ error: 'Asset binary not found' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', ext === '.gltf' ? 'model/gltf+json' : 'model/gltf-binary');
    res.sendFile(filePath);
  });

  router.post('/assets/import', async (req, res) => {
    const parsed = AssetImportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid asset import payload' });
      return;
    }

    const { provider, assetId, name, license, author, dataBase64, fileName } = parsed.data;
    const providerImpl = assetEngine.getProvider(provider as AssetSourceType);

    try {
      const baseAsset: AssetSearchResult = {
        id: assetId,
        provider,
        name,
        description: `Imported from ${provider}`,
        category: 'imported_glb',
        author,
        license,
        downloadable: true,
        requiresAuthForDownload: provider === 'sketchfab' && !process.env.SKETCHFAB_API_TOKEN,
      };

      if (provider === 'blender_upload') {
        if (!dataBase64) {
          res.status(400).json({ error: 'Missing GLB/GLTF file data.' });
          return;
        }
        const cleaned = dataBase64.replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleaned, 'base64');
        const imported = await providerImpl.importAsset(baseAsset, buffer, fileName || `${name}.glb`);
        res.json({ asset: imported });
        return;
      }

      if (provider === 'sketchfab') {
        const caller = await resolveCallerIdentity(req);
        const importCost = CREDIT_COST_SCHEDULE.importSketchfab;
        let walletAfterDebit;
        try {
          const debit = await consumeCredits({
            ownerId: caller.ownerId,
            amount: importCost,
            action: 'import_sketchfab',
            description: `Sketchfab GLB import: ${name}`,
          });
          walletAfterDebit = debit.wallet;
        } catch (err) {
          if (err instanceof AccountSuspendedError) {
            res.status(403).json({ error: err.message, code: 'ACCOUNT_SUSPENDED' });
            return;
          }
          if (err instanceof InsufficientCreditsError) {
            res.status(402).json({
              error: err.message,
              code: 'INSUFFICIENT_CREDITS',
              required: err.required,
              balance: err.balance,
            });
            return;
          }
          throw err;
        }

        try {
          const details = (await providerImpl.getAssetDetails(assetId)) || baseAsset;
          const licCheck = providerImpl.checkLicense(details);
          if (!licCheck.permitted) {
            await refundCredits({
              ownerId: caller.ownerId,
              amount: importCost,
              description: `Sketchfab license rejected (${name})`,
            }).catch(() => undefined);
            res.status(403).json({ error: licCheck.reason });
            return;
          }
          const imported = await providerImpl.importAsset(details);
          res.json({ asset: imported, licenseCheck: licCheck, wallet: walletAfterDebit });
          return;
        } catch (err) {
          await refundCredits({
            ownerId: caller.ownerId,
            amount: importCost,
            description: `Sketchfab import failed (${name})`,
          }).catch(() => undefined);
          throw err;
        }
      }

      const imported = await providerImpl.importAsset(baseAsset);
      res.json({ asset: imported });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  return router;
}
