import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import JSZip from 'jszip';
import { createApiRouter } from '../server/routes/api.ts';
import vercelHandler, { normalizeVercelRequestUrl } from '../server/vercelHandler.ts';
import { sanitizeFilePath, sanitizeGeneratedCode } from '../server/security/validation.ts';
import { runStaticProjectChecks } from '../server/services/ai/debugEngine.ts';
import {
  extractJsonObject,
  getActiveLLMProvider,
  getAIProvidersSummary,
} from '../server/services/ai/providers/geminiProvider.ts';
import {
  AssetEngine,
  BlenderUploadProvider,
  ProceduralAssetProvider,
  SketchfabProvider,
} from '../server/services/asset-providers/assetProvider.ts';
import { normalizeAnalysis, normalizePlan } from '../server/services/ai/promptEngine.ts';
import {
  applyHydratedAssetsToProject,
  enrichGeneratedWorld,
  findBestAssetForCategory,
  sanitizeWorldGeometry,
} from '../server/services/ai/worldCodeEngine.ts';
import {
  InsufficientCreditsError,
  claimDailyRefill,
  consumeCredits,
  getAdminDashboardPayload,
  getCreditWallet,
  grantCreditPack,
  refundCredits,
  unlockUnlimitedCredits,
} from '../server/services/credits/creditService.ts';
import { isOwnerUnlimitedEmail } from '../server/security/adminAuth.ts';
import { saveUserProfileRecord } from '../server/database/store.ts';
import { getStarterTemplates } from '../server/templates/starterTemplates.ts';

async function withTestServer(fn: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter());

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('GameForge AI Core Systems', () => {
  it('provides complete 3D Indian City and 2D Runner starter templates', () => {
    const templates = getStarterTemplates();
    assert.equal(templates.length, 3);
    const indianCity = templates.find((t) => t.id === 'tpl_indian_city_drive');
    assert.ok(indianCity);
    assert.equal(indianCity.dimension, '3d');
    assert.ok(indianCity.world.objects.some((o) => o.category === 'flyover'));
    assert.ok(indianCity.world.objects.some((o) => o.category === 'skyscraper'));
    assert.ok(indianCity.world.objects.some((o) => o.category === 'village_house'));
    assert.ok(indianCity.world.objects.some((o) => o.category === 'tree'));
    assert.ok(indianCity.world.roads.length >= 2);
    assert.equal(indianCity.world.atmosphere.weather, 'rain');

    const runner2d = templates.find((t) => t.id === 'tpl_cyber_runner_2d');
    assert.ok(runner2d);
    assert.equal(runner2d.dimension, '2d');
    assert.equal(runner2d.plan.engine, 'phaser3-arcade');
    assert.ok(runner2d.world.world2d && runner2d.world.world2d.platforms.length >= 5);
  });

  it('sanitizes file paths and blocks dangerous client script patterns', () => {
    assert.equal(sanitizeFilePath('/src/main.ts'), 'src/main.ts');
    assert.throws(() => sanitizeFilePath('../../etc/passwd'));

    const res = sanitizeGeneratedCode('const x = process.env.SECRET;');
    assert.equal(res.safe, false);
    assert.ok(res.sanitized.includes('blocked-by-sandbox'));
  });

  it('extracts JSON cleanly from fenced or preamble-wrapped Claude responses', () => {
    const fenced = 'Here is the requested JSON:\n```json\n{"status":"ok","count":3}\n```\nHope that helps!';
    assert.deepEqual(JSON.parse(extractJsonObject(fenced)), { status: 'ok', count: 3 });

    const preambled = 'Sure! {"title":"Mumbai Drift","nested":{"ok":true}} Done.';
    assert.deepEqual(JSON.parse(extractJsonObject(preambled)), {
      title: 'Mumbai Drift',
      nested: { ok: true },
    });
  });

  it('registers Claude and Llama Labs providers with tier models and enforces server API key checks', () => {
    const prevKey = process.env.ANTHROPIC_API_KEY;
    const prevLlama = process.env.LLAMA_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.LLAMA_API_KEY;

    const summaryUnconfigured = getAIProvidersSummary();
    const claudeEntry = summaryUnconfigured.find((p) => p.id === 'anthropic');
    assert.ok(claudeEntry);
    assert.equal(claudeEntry.configured, false);
    assert.throws(() => getActiveLLMProvider('anthropic'), /ANTHROPIC_API_KEY/);

    const llamaEntry = summaryUnconfigured.find((p) => p.id === 'llama');
    assert.ok(llamaEntry);
    assert.equal(llamaEntry.configured, false);
    assert.throws(() => getActiveLLMProvider('llama'), /LLAMA_API_KEY/);

    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-placeholder-only';
    process.env.LLAMA_API_KEY = 'llama-test-placeholder-only';
    try {
      const claude = getActiveLLMProvider('anthropic');
      assert.equal(claude.name, 'anthropic');
      assert.equal(claude.isConfigured(), true);
      assert.ok(claude.getModelId('fast').includes('haiku'));
      assert.ok(claude.getModelId('coding').includes('claude'));

      const llama = getActiveLLMProvider('llama');
      assert.equal(llama.name, 'llama');
      assert.equal(llama.isConfigured(), true);
      assert.ok(llama.getModelId('balanced').toLowerCase().includes('llama'));
    } finally {
      if (prevKey !== undefined) {
        process.env.ANTHROPIC_API_KEY = prevKey;
      } else {
        delete process.env.ANTHROPIC_API_KEY;
      }
      if (prevLlama !== undefined) {
        process.env.LLAMA_API_KEY = prevLlama;
      } else {
        delete process.env.LLAMA_API_KEY;
      }
    }
  });

  it('verifies asset providers and honest Sketchfab auth requirement', async () => {
    const proc = new ProceduralAssetProvider();
    const hits = await proc.searchAssets('sports car');
    assert.ok(hits.length >= 1);
    assert.equal(proc.checkLicense(hits[0]).permitted, true);

    const sf = new SketchfabProvider();
    const prevToken = process.env.SKETCHFAB_API_TOKEN;
    delete process.env.SKETCHFAB_API_TOKEN;
    const dl = await sf.downloadAsset('dummy-uid');
    assert.equal(dl.success, false);
    assert.equal(dl.requiresAuth, true);
    if (prevToken) process.env.SKETCHFAB_API_TOKEN = prevToken;

    const blender = new BlenderUploadProvider();
    await assert.rejects(() =>
      blender.importAsset(
        {
          id: 'bad-glb',
          provider: 'blender_upload',
          name: 'Bad',
          description: '',
          category: 'imported_glb',
          author: 'Test',
          license: 'Custom',
          downloadable: true,
          requiresAuthForDownload: false,
        },
        Buffer.from('NOT_A_GLB'),
        'bad.glb'
      )
    );
  });

  it('runs static diagnostics cleanly on starter templates', () => {
    const [indianCity] = getStarterTemplates();
    const diags = runStaticProjectChecks(indianCity);
    assert.ok(diags.length >= 1);
    assert.equal(diags.some((d) => d.level === 'error'), false);
  });

  it('serves REST APIs, provider validation, project persistence, diagnostics, and valid ZIP exports', async () => {
    await withTestServer(async (baseUrl) => {
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as {
        status: string;
        capabilities: {
          engineStack?: { engine3d: string; engine2d: string; language: string; buildSystem: string };
          aiProviders?: Array<{ id: string }>;
        };
      };
      assert.equal(health.status, 'ok');
      assert.equal(health.capabilities.engineStack?.engine3d, 'Three.js');
      assert.equal(health.capabilities.engineStack?.engine2d, 'Phaser 3');
      assert.ok(Array.isArray(health.capabilities.aiProviders) && health.capabilities.aiProviders.length >= 5);
      assert.ok(health.capabilities.aiProviders.some((p) => p.id === 'anthropic'));
      assert.ok(health.capabilities.aiProviders.some((p) => p.id === 'llama'));

      // Invalid provider rejection
      const invalidProvRes = await fetch(`${baseUrl}/api/ai/providers/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'unknown_llm' }),
      });
      assert.equal(invalidProvRes.status, 400);

      // Unconfigured Claude returns clean 400 JSON instead of crashing
      const prevAnt = process.env.ANTHROPIC_API_KEY;
      delete process.env.ANTHROPIC_API_KEY;
      try {
        const unconfiguredRes = await fetch(`${baseUrl}/api/ai/providers/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'anthropic' }),
        });
        assert.equal(unconfiguredRes.status, 400);
        const body = (await unconfiguredRes.json()) as { ok: boolean; error: string };
        assert.equal(body.ok, false);
        assert.match(body.error, /ANTHROPIC_API_KEY/);
      } finally {
        if (prevAnt !== undefined) process.env.ANTHROPIC_API_KEY = prevAnt;
      }

      const tplRes = await fetch(`${baseUrl}/api/templates`);
      assert.equal(tplRes.status, 200);
      const { templates } = (await tplRes.json()) as { templates: ReturnType<typeof getStarterTemplates> };
      assert.equal(templates.length, 3);

      const testRes = await fetch(`${baseUrl}/api/games/tpl_indian_city_drive/test`, {
        method: 'POST',
      });
      assert.equal(testRes.status, 200);
      const testData = (await testRes.json()) as { passed: boolean };
      assert.equal(testData.passed, true);

      const zipRes = await fetch(`${baseUrl}/api/games/tpl_cyber_runner_2d/export`);
      assert.equal(zipRes.status, 200);
      assert.ok(zipRes.headers.get('content-type')?.includes('application/zip'));
      const buf = Buffer.from(await zipRes.arrayBuffer());
      const zip = await JSZip.loadAsync(buf);
      assert.ok(zip.file('src/main.ts'));
      assert.ok(zip.file('standalone.html'));
      assert.ok(zip.file('index.html'));
      assert.ok(zip.file('project.json'));
      assert.ok(zip.file('vite.config.ts'));
      assert.ok(zip.file('tsconfig.json'));
      assert.ok(zip.file('godot-legacy/project.godot'));
      assert.ok(zip.file('BUILD_REPORT.json'));
      const pkgText = await zip.file('package.json')!.async('string');
      assert.ok(pkgText.includes('phaser'));
      const standalone2d = await zip.file('standalone.html')!.async('string');
      assert.ok(standalone2d.includes('touch-left') && standalone2d.includes('Phaser.Scene'));

      const zip3dRes = await fetch(`${baseUrl}/api/games/tpl_indian_city_drive/export`);
      assert.equal(zip3dRes.status, 200);
      const zip3d = await JSZip.loadAsync(Buffer.from(await zip3dRes.arrayBuffer()));
      assert.ok(zip3d.file('standalone.html'));
      assert.ok(zip3d.file('src/systems/apiBridge.ts'));
      const apiBridgeTs = await zip3d.file('src/systems/apiBridge.ts')!.async('string');
      assert.ok(apiBridgeTs.includes('syncLiveWeatherFromApi') && apiBridgeTs.includes('submitGameScoreWebhook'));
      const main3dTs = await zip3d.file('src/main.ts')!.async('string');
      assert.ok(main3dTs.includes('THREE.WebGLRenderer') && main3dTs.includes('RoomEnvironment'));
      const standalone3d = await zip3d.file('standalone.html')!.async('string');
      assert.ok(standalone3d.includes('joy-base') && standalone3d.includes('ExtrudeGeometry') && standalone3d.includes('roughnessMap') && standalone3d.includes('sunDisc'));

      const hydrateRes = await fetch(`${baseUrl}/api/games/tpl_indian_city_drive/hydrate-assets`, {
        method: 'POST',
      });
      assert.equal(hydrateRes.status, 200);
      const hydrateData = (await hydrateRes.json()) as { project: { id: string }; hydratedCount: number };
      assert.equal(hydrateData.project.id, 'tpl_indian_city_drive');
      assert.equal(hydrateData.hydratedCount, 0);
    });
  });

  it('wires downloaded GLB assets onto player vehicle and matching scene categories cleanly', () => {
    const [indianCity] = getStarterTemplates();
    const assets = [
      {
        id: 'sf-rickshaw-1',
        provider: 'sketchfab' as const,
        name: 'Auto-rickshaw',
        description: 'Indian 3-wheeler auto rickshaw',
        category: 'indian auto rickshaw',
        targetCategory: 'auto_rickshaw' as const,
        author: 'Creator A',
        license: 'CC Attribution',
        downloadable: true,
        requiresAuthForDownload: false,
        importedLocalUrl: '/api/assets/files/sketchfab-sf-rickshaw-1.glb',
        modelUrl: '/api/assets/files/sketchfab-sf-rickshaw-1.glb',
      },
      {
        id: 'sf-sedan-1',
        provider: 'sketchfab' as const,
        name: '2017 Skoda Superb',
        description: 'Modern sedan car',
        category: 'modern Indian sedan car',
        targetCategory: 'vehicle' as const,
        author: 'Creator B',
        license: 'CC Attribution',
        downloadable: true,
        requiresAuthForDownload: false,
        importedLocalUrl: '/api/assets/files/sketchfab-sf-sedan-1.glb',
        modelUrl: '/api/assets/files/sketchfab-sf-sedan-1.glb',
      },
    ];

    const bestVehicle = findBestAssetForCategory(assets, 'vehicle');
    assert.equal(bestVehicle?.id, 'sf-sedan-1');
    const bestRickshaw = findBestAssetForCategory(assets, 'auto_rickshaw');
    assert.equal(bestRickshaw?.id, 'sf-rickshaw-1');

    const hydrated = applyHydratedAssetsToProject(indianCity, assets);
    assert.equal(hydrated.plan.player.assetUrl, '/api/assets/files/sketchfab-sf-sedan-1.glb');
    assert.equal(hydrated.plan.player.assetName, '2017 Skoda Superb');
    const linkedCars = hydrated.world.objects.filter(
      (o) => o.category === 'vehicle' || o.category === 'traffic_car'
    );
    for (const car of linkedCars) {
      assert.equal(car.assetRef?.url, '/api/assets/files/sketchfab-sf-sedan-1.glb');
      assert.equal(car.assetRef?.loadedStatus, 'glb_loaded');
    }
  });

  it('enforces atomic credits, unlimited owner bypass, admin auth, purchase approvals, user Save Data, and direct credit transfers', async () => {
    const creditsFile = path.resolve(process.cwd(), '.gameforge-data', 'credits.json');
    const requestsFile = path.resolve(process.cwd(), '.gameforge-data', 'credit-requests.json');
    const usersFile = path.resolve(process.cwd(), '.gameforge-data', 'users.json');
    const hadCreditsFile = fs.existsSync(creditsFile);
    const prevCreditsRaw = hadCreditsFile ? fs.readFileSync(creditsFile, 'utf-8') : null;
    const hadRequestsFile = fs.existsSync(requestsFile);
    const prevRequestsRaw = hadRequestsFile ? fs.readFileSync(requestsFile, 'utf-8') : null;
    const hadUsersFile = fs.existsSync(usersFile);
    const prevUsersRaw = hadUsersFile ? fs.readFileSync(usersFile, 'utf-8') : null;

    try {
      const testOwner = `test-owner-${Date.now()}`;
      const initial = await getCreditWallet(testOwner);
      assert.equal(initial.balance, 20);

      // Consume 10 credits, leaving 10
      const afterDebit = await consumeCredits({
        ownerId: testOwner,
        amount: 10,
        action: 'generate_game',
        description: 'Test generation debit',
      });
      assert.equal(afterDebit.wallet.balance, 10);

      // Attempting to spend 15 should throw InsufficientCreditsError (402)
      await assert.rejects(
        () =>
          consumeCredits({
            ownerId: testOwner,
            amount: 15,
            action: 'generate_game',
            description: 'Over-budget debit',
          }),
        (err: unknown) => err instanceof InsufficientCreditsError && err.statusCode === 402
      );

      // Refund restores balance and decrements lifetimeUsed
      const refunded = await refundCredits({
        ownerId: testOwner,
        amount: 15,
        description: 'Failed job refund',
      });
      assert.equal(refunded.balance, 25);

      // Daily refill works once per UTC day
      const daily = await claimDailyRefill(testOwner);
      assert.equal(daily.added, 25);
      assert.equal(daily.wallet.balance, 50);
      await assert.rejects(() => claimDailyRefill(testOwner), /already claimed today/);

      // Server credit pack grant upgrades tier and balance
      const topup = await grantCreditPack('pack_500', testOwner);
      assert.equal(topup.wallet.balance, 550);
      assert.equal(topup.wallet.tier, 'Studio Pro');

      // Unlimited owner wallet never throws 402 and never decreases balance
      const unlimitedOwner = `owner-unlimited-${Date.now()}`;
      await unlockUnlimitedCredits(unlimitedOwner, 'arryanprratap@gmail.com', 'Aryan');
      const unlimitedDebit = await consumeCredits({
        ownerId: unlimitedOwner,
        amount: 9999,
        action: 'generate_game',
        description: 'Unlimited stress test',
      });
      assert.equal(unlimitedDebit.wallet.unlimited, true);
      assert.equal(unlimitedDebit.wallet.balance, 20);
      assert.equal(unlimitedDebit.transaction.amount, 0);

      // HTTP routes verification: Save Data User Profile, Admin Auth, Purchase Requests -> Give, Direct Send, Unlock Guard
      await withTestServer(async (baseUrl) => {
        // Save user profile via POST /api/user/profile and verify persistence on GET /api/user/profile
        const saveProfRes = await fetch(`${baseUrl}/api/user/profile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: 'Rohan Sharma',
            email: 'rohan@example.com',
            phone: '+91 9876543210',
            upiOrPaymentName: 'Rohan S UPI',
            bio: '3D racer builder',
          }),
        });
        assert.equal(saveProfRes.status, 200);
        const savedProfJson = (await saveProfRes.json()) as {
          profile: { fullName: string; phone: string; upiOrPaymentName: string };
        };
        assert.equal(savedProfJson.profile.fullName, 'Rohan Sharma');
        assert.equal(savedProfJson.profile.phone, '+91 9876543210');

        const getProfRes = await fetch(`${baseUrl}/api/user/profile`);
        assert.equal(getProfRes.status, 200);
        const getProfJson = (await getProfRes.json()) as {
          profile: { fullName: string; phone: string; bio: string };
        };
        assert.equal(getProfJson.profile.fullName, 'Rohan Sharma');
        assert.equal(getProfJson.profile.phone, '+91 9876543210');
        assert.equal(getProfJson.profile.bio, '3D racer builder');

        const res = await fetch(`${baseUrl}/api/credits`);
        assert.equal(res.status, 200);
        const data = (await res.json()) as {
          wallet: { balance: number };
          profile?: { fullName: string; phone: string };
          costs: {
            repairCode: number;
            creditsPerDevelopment?: number;
            pricePerCreditInr?: number;
            maxPurchaseCredits?: number;
            generateGame: { balanced: number };
          };
          packs: Array<{ id: string }>;
        };
        assert.ok(typeof data.wallet.balance === 'number');
        assert.equal(data.profile?.fullName, 'Rohan Sharma');
        assert.equal(data.costs.repairCode, 2);
        assert.equal(data.costs.generateGame.balanced, 5);
        assert.equal(data.costs.creditsPerDevelopment, 5);
        assert.equal(data.costs.pricePerCreditInr, 0.2);
        assert.equal(data.costs.maxPurchaseCredits, 50000);
        assert.equal(data.packs.length, 3);

        // Partial/auto-save credit purchase draft (empty fullName + empty email + UTR/note/credits) succeeds without error
        const autoSaveRes = await fetch(`${baseUrl}/api/user/profile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: '',
            email: '',
            phone: '+91 9876543210',
            lastPaymentRef: 'AUTOSAVE-UTR-99',
            lastNote: 'Auto saved draft',
            lastCreditsAmount: 2500,
          }),
        });
        assert.equal(autoSaveRes.status, 200);
        const autoSaveJson = (await autoSaveRes.json()) as {
          profile: { fullName: string; lastPaymentRef?: string; lastNote?: string; lastCreditsAmount?: number };
        };
        assert.equal(autoSaveJson.profile.fullName, 'Rohan Sharma');
        assert.equal(autoSaveJson.profile.lastPaymentRef, 'AUTOSAVE-UTR-99');
        assert.equal(autoSaveJson.profile.lastNote, 'Auto saved draft');
        assert.equal(autoSaveJson.profile.lastCreditsAmount, 2500);

        // Unauthenticated unlock-unlimited must reject with 403
        const unauthUnlock = await fetch(`${baseUrl}/api/auth/unlock-unlimited`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: 'Aryan@#2014' }),
        });
        assert.equal(unauthUnlock.status, 403);

        // Unauthenticated admin dashboard / topup must reject with 401
        const unauthDash = await fetch(`${baseUrl}/api/admin/dashboard`);
        assert.equal(unauthDash.status, 401);
        const unauthTopup = await fetch(`${baseUrl}/api/credits/topup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: 'pack_100' }),
        });
        assert.equal(unauthTopup.status, 401);

        // Wrong admin password rejected with 401
        const badLogin = await fetch(`${baseUrl}/api/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'Aryan', password: 'wrong-password' }),
        });
        assert.equal(badLogin.status, 401);

        // Valid admin login succeeds
        const goodLogin = await fetch(`${baseUrl}/api/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'Aryan', password: 'Aryan@#2014' }),
        });
        assert.equal(goodLogin.status, 200);
        const loginData = (await goodLogin.json()) as { adminToken: string; adminId: string };
        assert.ok(loginData.adminToken);
        assert.equal(loginData.adminId, 'Aryan');

        // User submits a scanner purchase request with phone & paymentRef (UTR)
        const reqRes = await fetch(`${baseUrl}/api/credits/request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            packId: 'pack_500',
            requesterName: 'Rohan Sharma',
            requesterEmail: 'rohan@example.com',
            requesterPhone: '+91 9876543210',
            paymentRef: 'UTR412345678901',
            note: 'Need credits for 3D racing build',
          }),
        });
        assert.equal(reqRes.status, 201);
        const reqJson = (await reqRes.json()) as {
          request: { id: string; status: string; requesterPhone?: string; paymentRef?: string };
        };
        assert.equal(reqJson.request.status, 'pending');
        assert.equal(reqJson.request.requesterPhone, '+91 9876543210');
        assert.equal(reqJson.request.paymentRef, 'UTR412345678901');

        // Admin sees the pending request + UTR/phone on dashboard
        const dashRes = await fetch(`${baseUrl}/api/admin/dashboard`, {
          headers: { 'X-Admin-Token': loginData.adminToken },
        });
        assert.equal(dashRes.status, 200);
        const dashJson = (await dashRes.json()) as {
          pendingRequests: Array<{ id: string; requesterName: string; paymentRef?: string }>;
        };
        assert.ok(
          dashJson.pendingRequests.some(
            (r) =>
              r.id === reqJson.request.id &&
              r.requesterName === 'Rohan Sharma' &&
              r.paymentRef === 'UTR412345678901'
          )
        );

        // Admin clicks "Give" -> buyer receives +500 credits
        const giveRes = await fetch(
          `${baseUrl}/api/admin/requests/${encodeURIComponent(reqJson.request.id)}/give`,
          {
            method: 'POST',
            headers: { 'X-Admin-Token': loginData.adminToken },
          }
        );
        assert.equal(giveRes.status, 200);
        const giveJson = (await giveRes.json()) as {
          request: { status: string };
          wallet: { balance: number };
        };
        assert.equal(giveJson.request.status, 'approved');
        assert.equal(giveJson.wallet.balance, data.wallet.balance + 500);

        // User submits a MAX (50,000) custom credit purchase request via scroller -> server computes ₹50,000 and Admin Give credits +50,000
        const maxReqRes = await fetch(`${baseUrl}/api/credits/request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            packId: 'custom',
            customCredits: 50000,
            requesterName: 'Rohan Sharma',
            requesterEmail: '',
            requesterPhone: '+91 9876543210',
            paymentRef: 'UTR-MAX-50000',
            note: 'Max pack scroller purchase',
          }),
        });
        assert.equal(maxReqRes.status, 201);
        const maxReqJson = (await maxReqRes.json()) as {
          request: { id: string; credits: number; amountInr?: number; packId: string };
        };
        assert.equal(maxReqJson.request.packId, 'custom');
        assert.equal(maxReqJson.request.credits, 50000);
        assert.equal(maxReqJson.request.amountInr, 10000);

        const giveMaxRes = await fetch(
          `${baseUrl}/api/admin/requests/${encodeURIComponent(maxReqJson.request.id)}/give`,
          {
            method: 'POST',
            headers: { 'X-Admin-Token': loginData.adminToken },
          }
        );
        assert.equal(giveMaxRes.status, 200);
        const giveMaxJson = (await giveMaxRes.json()) as {
          wallet: { balance: number; tier: string };
        };
        assert.equal(giveMaxJson.wallet.balance, data.wallet.balance + 50500);
        assert.equal(giveMaxJson.wallet.tier, 'Enterprise');

        // Admin sends credits directly to a user by email
        const sendRes = await fetch(`${baseUrl}/api/admin/send-credits`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Token': loginData.adminToken,
          },
          body: JSON.stringify({
            targetEmail: 'creator2@example.com',
            targetName: 'Creator Two',
            amount: 300,
            reason: 'Direct gift from Admin',
          }),
        });
        assert.equal(sendRes.status, 200);
        const sendJson = (await sendRes.json()) as {
          wallet: { ownerId: string; balance: number; email: string };
        };
        assert.equal(sendJson.wallet.balance, 320); // 20 starter + 300 direct gift
        assert.equal(sendJson.wallet.email, 'creator2@example.com');

        // Admin grants Unlimited Credits directly from dashboard
        const unlRes = await fetch(`${baseUrl}/api/admin/send-credits`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Token': loginData.adminToken,
          },
          body: JSON.stringify({
            targetOwnerId: sendJson.wallet.ownerId,
            grantUnlimited: true,
            reason: 'VIP unlimited gift',
          }),
        });
        assert.equal(unlRes.status, 200);
        const unlJson = (await unlRes.json()) as {
          wallet: { unlimited: boolean; tier: string };
        };
        assert.equal(unlJson.wallet.unlimited, true);
        assert.equal(unlJson.wallet.tier, 'Enterprise');

        // Unauthenticated admin deduct-credits must reject with 401
        const unauthDeduct = await fetch(`${baseUrl}/api/admin/deduct-credits`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetOwnerId: sendJson.wallet.ownerId, amount: 50, reason: 'Unauthorized test' }),
        });
        assert.equal(unauthDeduct.status, 401);

        // Admin deducts 120 credits from creator2 -> balance drops from 320 to 200 with debit ledger record
        const deductRes = await fetch(`${baseUrl}/api/admin/deduct-credits`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Token': loginData.adminToken,
          },
          body: JSON.stringify({
            targetEmail: 'creator2@example.com',
            amount: 120,
            reason: 'Refund adjustment',
          }),
        });
        assert.equal(deductRes.status, 200);
        const deductJson = (await deductRes.json()) as {
          deducted: number;
          wallet: { balance: number; unlimited: boolean };
          transaction: { type: string; action: string; amount: number; balanceAfter: number };
          dashboard: { users: Array<{ ownerId: string; balance: number }> };
        };
        assert.equal(deductJson.deducted, 120);
        assert.equal(deductJson.wallet.balance, 200);
        assert.equal(deductJson.transaction.type, 'debit');
        assert.equal(deductJson.transaction.action, 'admin_deduct');
        assert.equal(deductJson.transaction.amount, 120);
        assert.equal(deductJson.transaction.balanceAfter, 200);
        assert.equal(
          deductJson.dashboard.users.find((u) => u.ownerId === sendJson.wallet.ownerId)?.balance,
          200
        );

        // Deducting more than available balance clamps cleanly at 0 and revokes Unlimited when requested
        const clampDeductRes = await fetch(`${baseUrl}/api/admin/deduct-credits`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Token': loginData.adminToken,
          },
          body: JSON.stringify({
            targetOwnerId: sendJson.wallet.ownerId,
            amount: 9999,
            revokeUnlimited: true,
            reason: 'Clear balance and revoke VIP',
          }),
        });
        assert.equal(clampDeductRes.status, 200);
        const clampDeductJson = (await clampDeductRes.json()) as {
          deducted: number;
          wallet: { balance: number; unlimited: boolean; tier: string };
        };
        assert.equal(clampDeductJson.deducted, 200);
        assert.equal(clampDeductJson.wallet.balance, 0);
        assert.equal(clampDeductJson.wallet.unlimited, false);
        assert.equal(clampDeductJson.wallet.tier, 'Starter');

        // Unauthenticated admin suspend/restore/delete must reject with 401
        const unauthSuspend = await fetch(`${baseUrl}/api/admin/users/workspace-user/suspend`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ suspendedUntil: '2030-01-01', reason: 'Test' }),
        });
        assert.equal(unauthSuspend.status, 401);

        // Admin suspends workspace-user with a chosen future suspension date -> user actions blocked with 403
        const suspendRes = await fetch(`${baseUrl}/api/admin/users/workspace-user/suspend`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Token': loginData.adminToken,
          },
          body: JSON.stringify({
            suspendedUntil: '2030-12-31',
            reason: 'Cooldown period',
          }),
        });
        assert.equal(suspendRes.status, 200);
        const suspendJson = (await suspendRes.json()) as {
          wallet: { suspended: boolean; suspendedUntil?: string; suspensionReason?: string };
        };
        assert.equal(suspendJson.wallet.suspended, true);
        assert.ok(suspendJson.wallet.suspendedUntil?.startsWith('2030-12-31'));

        const blockedProfile = await fetch(`${baseUrl}/api/user/profile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullName: 'Blocked Player' }),
        });
        assert.equal(blockedProfile.status, 403);

        const blockedReq = await fetch(`${baseUrl}/api/credits/request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: 'pack_100', requesterName: 'Blocked' }),
        });
        assert.equal(blockedReq.status, 403);

        // Admin gives account back -> player immediately unlocked
        const restoreRes = await fetch(`${baseUrl}/api/admin/users/workspace-user/restore`, {
          method: 'POST',
          headers: { 'X-Admin-Token': loginData.adminToken },
        });
        assert.equal(restoreRes.status, 200);
        const restoreJson = (await restoreRes.json()) as { wallet: { suspended: boolean } };
        assert.equal(restoreJson.wallet.suspended, false);

        const unblockedProfile = await fetch(`${baseUrl}/api/user/profile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullName: 'Restored Player' }),
        });
        assert.equal(unblockedProfile.status, 200);

        // Admin deletes player account -> removed from dashboard user directory
        const delRes = await fetch(
          `${baseUrl}/api/admin/users/${encodeURIComponent(sendJson.wallet.ownerId)}`,
          {
            method: 'DELETE',
            headers: { 'X-Admin-Token': loginData.adminToken },
          }
        );
        assert.equal(delRes.status, 200);
        const delJson = (await delRes.json()) as {
          deleted: boolean;
          dashboard: { users: Array<{ ownerId: string }> };
        };
        assert.equal(delJson.deleted, true);
        assert.equal(
          delJson.dashboard.users.some((u) => u.ownerId === sendJson.wallet.ownerId),
          false
        );

        // Bootstrapped owner emails allow both arryanprratap@gmail.com and minecorer@gmail.com
        assert.equal(isOwnerUnlimitedEmail('arryanprratap@gmail.com'), true);
        assert.equal(isOwnerUnlimitedEmail('minecorer@gmail.com'), true);
        assert.equal(isOwnerUnlimitedEmail('player@example.com'), false);

        // Profile-only user without wallet still appears in getAdminDashboardPayload
        const profileOnlyUid = `profile-only-${Date.now()}`;
        saveUserProfileRecord({
          ownerId: profileOnlyUid,
          fullName: 'Profile Only Player',
          email: 'profileonly@example.com',
          phone: '+91 9000011111',
          upiOrPaymentName: '',
          bio: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        const mergedPayload = getAdminDashboardPayload('Aryan');
        assert.ok(
          mergedPayload.users.some(
            (u) => u.ownerId === profileOnlyUid && u.email === 'profileonly@example.com'
          )
        );

        // Unauthenticated /api/admin/sync-firestore rejects with 401
        const unauthSync = await fetch(`${baseUrl}/api/admin/sync-firestore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ users: [], requests: [] }),
        });
        assert.equal(unauthSync.status, 401);

        // Authenticated /api/admin/sync-firestore imports cloud Firestore users & requests without overwriting existing local wallet balances
        const cloudUid = `cloud-uid-${Date.now()}`;
        const syncRes = await fetch(`${baseUrl}/api/admin/sync-firestore`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Token': loginData.adminToken,
          },
          body: JSON.stringify({
            users: [
              {
                uid: cloudUid,
                displayName: 'Cloud Player',
                email: 'cloudplayer@example.com',
                phone: '+91 9988776655',
                balance: 75,
                tier: 'Starter',
                lifetimeGranted: 75,
                lifetimeUsed: 0,
              },
              {
                uid: 'workspace-user',
                displayName: 'Workspace User Cloud',
                balance: 99999,
              },
            ],
            requests: [
              {
                id: `creq_cloud_${Date.now()}`,
                requesterId: cloudUid,
                requesterName: 'Cloud Player',
                requesterEmail: 'cloudplayer@example.com',
                packId: 'pack_100',
                packLabel: '100 Credits',
                credits: 100,
                status: 'pending',
              },
            ],
          }),
        });
        assert.equal(syncRes.status, 200);
        const syncJson = (await syncRes.json()) as {
          syncedUsers: number;
          syncedRequests: number;
          dashboard: {
            users: Array<{ ownerId: string; email?: string; balance: number }>;
            pendingRequests: Array<{ requesterId: string; status: string }>;
          };
        };
        assert.equal(syncJson.syncedUsers, 2);
        assert.equal(syncJson.syncedRequests, 1);
        const syncedCloudUser = syncJson.dashboard.users.find((u) => u.ownerId === cloudUid);
        assert.ok(syncedCloudUser);
        assert.equal(syncedCloudUser?.email, 'cloudplayer@example.com');
        assert.equal(syncedCloudUser?.balance, 75);
        const existingLocalWorkspace = syncJson.dashboard.users.find(
          (u) => u.ownerId === 'workspace-user'
        );
        assert.ok(existingLocalWorkspace && existingLocalWorkspace.balance !== 99999);
        assert.ok(
          syncJson.dashboard.pendingRequests.some(
            (r) => r.requesterId === cloudUid && r.status === 'pending'
          )
        );
      });
    } finally {
      if (hadCreditsFile && prevCreditsRaw !== null) {
        fs.writeFileSync(creditsFile, prevCreditsRaw, 'utf-8');
      } else if (fs.existsSync(creditsFile)) {
        fs.unlinkSync(creditsFile);
      }
      if (hadRequestsFile && prevRequestsRaw !== null) {
        fs.writeFileSync(requestsFile, prevRequestsRaw, 'utf-8');
      } else if (fs.existsSync(requestsFile)) {
        fs.unlinkSync(requestsFile);
      }
      if (hadUsersFile && prevUsersRaw !== null) {
        fs.writeFileSync(usersFile, prevUsersRaw, 'utf-8');
      } else if (fs.existsSync(usersFile)) {
        fs.unlinkSync(usersFile);
      }
    }
  });

  it('routes rewritten Vercel /api/* paths through vercelHandler cleanly with env API key detection', async () => {
    assert.equal(normalizeVercelRequestUrl('/api/index?__vercel_path=health'), '/api/health');
    assert.equal(
      normalizeVercelRequestUrl('/api/index?q=sedan&limit=4&__vercel_path=assets/search'),
      '/api/assets/search?q=sedan&limit=4'
    );
    assert.equal(normalizeVercelRequestUrl('/api/credits'), '/api/credits');

    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-vercel-gemini-placeholder-key';
    const server = http.createServer((req, res) => vercelHandler(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/index?__vercel_path=health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as {
        status: string;
        capabilities: { geminiConfigured: boolean };
      };
      assert.equal(health.status, 'ok');
      assert.equal(health.capabilities.geminiConfigured, true);

      const creditsRes = await fetch(`${baseUrl}/api/index?__vercel_path=credits`);
      assert.equal(creditsRes.status, 200);
      const credits = (await creditsRes.json()) as { wallet: { balance: number } };
      assert.equal(typeof credits.wallet.balance, 'number');
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      } else {
        delete process.env.GEMINI_API_KEY;
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('normalizes partial LLM outputs, enriches generated 3D worlds, and skips blocking GLB downloads when serverless option is enabled', async () => {
    const analysis = normalizeAnalysis({ genre: 'Drift Racer' }, 'neon night rain 3d driving game', 'auto');
    assert.equal(analysis.dimension, '3d');
    assert.equal(analysis.weatherRequested, 'rain');
    assert.equal(analysis.timeOfDayRequested, 'night');
    assert.ok(analysis.mechanics.length >= 1);

    const plan = normalizePlan({}, 'neon night rain 3d driving game', analysis);
    assert.equal(plan.engine, 'threejs-pbr');
    assert.ok(plan.assetRequirements.length >= 1);
    assert.equal(typeof plan.player.spawnPosition.x, 'number');
    assert.equal(typeof plan.player.spawnPosition.z, 'number');
    assert.ok(plan.missions.length >= 4);
    assert.ok(plan.controls.keyboard.length >= 1);
    assert.ok(plan.controls.touch.length >= 1);

    const baseWorld = sanitizeWorldGeometry({}, plan);
    const enriched = enrichGeneratedWorld(baseWorld, plan, analysis);
    assert.ok(enriched.roads.length >= 4);
    assert.ok(enriched.objects.filter((o) => o.category === 'skyscraper' || o.category === 'building').length >= 14);
    assert.ok(enriched.objects.filter((o) => o.category === 'collectible').length >= 5);
    assert.ok(enriched.objects.filter((o) => o.category === 'streetlight').length >= 8);
    assert.ok(enriched.trafficCount >= 8);

    const engine = new AssetEngine();
    const assets = await engine.resolveAndDownloadAssets(
      [{ query: 'sports car', category: 'vehicle', count: 1, priority: 'high' }],
      undefined,
      { skipBinaryDownload: true, searchTimeoutMs: 1200 }
    );
    assert.ok(Array.isArray(assets) && assets.length >= 1);
    assert.ok(assets.some((a) => a.provider === 'procedural'));
  });

  it('infers realistic hero rig types and biome-tailored 3D environments for diverse user prompts', () => {
    // 1. Snowy Himalayan 4x4 SUV prompt
    const snowAnalysis = normalizeAnalysis(null, 'Drive an armored 4x4 SUV through snowy Himalayan mountain blizzard', 'auto');
    assert.equal(snowAnalysis.dimension, '3d');
    assert.equal(snowAnalysis.weatherRequested, 'snow');
    assert.equal(snowAnalysis.visualStyle, 'Photorealistic Three.js PBR');
    const snowPlan = normalizePlan(null, 'Drive an armored 4x4 SUV through snowy Himalayan mountain blizzard', snowAnalysis);
    assert.equal(snowPlan.player.type, 'suv');
    const snowWorld = enrichGeneratedWorld(sanitizeWorldGeometry({}, snowPlan), snowPlan, snowAnalysis);
    assert.equal(snowWorld.atmosphere.weather, 'snow');
    assert.equal(snowWorld.terrain.hasMountains, true);
    assert.equal(snowWorld.terrain.groundColor, '#cbd5e1');
    assert.ok(snowWorld.objects.filter((o) => o.category === 'terrain_feature').length >= 4);
    assert.ok(snowWorld.objects.filter((o) => o.category === 'road_prop').length >= 4);

    // 2. Desert rally offroad prompt
    const desertAnalysis = normalizeAnalysis(null, 'Baja desert rally off-road race across sand canyons', 'auto');
    const desertPlan = normalizePlan(null, 'Baja desert rally off-road race across sand canyons', desertAnalysis);
    assert.equal(desertPlan.player.type, 'rally_car');
    const desertWorld = enrichGeneratedWorld(sanitizeWorldGeometry({}, desertPlan), desertPlan, desertAnalysis);
    assert.equal(desertWorld.terrain.groundColor, '#b45309');
    assert.equal(desertWorld.terrain.hasMountains, true);

    // 3. On-foot tactical explorer in coastal island world
    const charAnalysis = normalizeAnalysis(null, 'Third person tactical soldier exploring tropical coastal island ocean', 'auto');
    const charPlan = normalizePlan(null, 'Third person tactical soldier exploring tropical coastal island ocean', charAnalysis);
    assert.equal(charPlan.player.type, 'character');
    const charWorld = enrichGeneratedWorld(sanitizeWorldGeometry({}, charPlan), charPlan, charAnalysis);
    assert.equal(charWorld.terrain.hasWater, true);
  });

  it('supports server-proxied HTTPS API integrations with SSRF blocks, env var auth checks, and CRUD', async () => {
    const integrationsFile = path.resolve(process.cwd(), '.gameforge-data', 'integrations.json');
    const hadIntegrationsFile = fs.existsSync(integrationsFile);
    const prevIntegrationsRaw = hadIntegrationsFile ? fs.readFileSync(integrationsFile, 'utf-8') : null;
    const prevCustomKey = process.env.TEST_GAME_WEBHOOK_KEY;

    try {
      await withTestServer(async (baseUrl) => {
        // List includes built-in Open-Meteo Weather preset & serverEnvStatus
        const listRes = await fetch(`${baseUrl}/api/integrations`);
        assert.equal(listRes.status, 200);
        const listJson = (await listRes.json()) as {
          integrations: Array<{ id: string; builtin?: boolean; category: string }>;
          serverEnvStatus: Record<string, boolean>;
        };
        assert.ok(listJson.integrations.some((i) => i.id === 'builtin_open_meteo_mumbai' && i.builtin));
        assert.equal(typeof listJson.serverEnvStatus.GEMINI_API_KEY, 'boolean');

        // Rejects insecure http:// or localhost/private IP endpoints (SSRF protection)
        for (const badUrl of [
          'http://api.example.com/feed',
          'https://localhost/secret',
          'https://127.0.0.1/admin',
          'https://192.168.1.10/api',
        ]) {
          const badRes = await fetch(`${baseUrl}/api/integrations`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: 'Blocked Endpoint',
              category: 'custom_rest',
              endpointUrl: badUrl,
            }),
          });
          assert.equal(badRes.status, 400);
        }

        // Rejects malformed env var names
        const badEnvRes = await fetch(`${baseUrl}/api/integrations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Invalid Env Var',
            category: 'leaderboard',
            endpointUrl: 'https://example.com/scores',
            authEnvVarName: 'lowercase_secret_value',
          }),
        });
        assert.equal(badEnvRes.status, 400);

        // Built-in integration cannot be deleted
        const delBuiltin = await fetch(`${baseUrl}/api/integrations/builtin_open_meteo_mumbai`, {
          method: 'DELETE',
        });
        assert.equal(delBuiltin.status, 400);

        // Register valid HTTPS integration referencing server env var TEST_GAME_WEBHOOK_KEY
        delete process.env.TEST_GAME_WEBHOOK_KEY;
        const createRes = await fetch(`${baseUrl}/api/integrations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Global Lap Leaderboard',
            category: 'leaderboard',
            method: 'POST',
            endpointUrl: 'https://example.com/api/scores',
            authEnvVarName: 'TEST_GAME_WEBHOOK_KEY',
            sampleBody: '{"score":1200}',
            description: 'Posts verified lap times',
          }),
        });
        assert.equal(createRes.status, 201);
        const createdJson = (await createRes.json()) as {
          integration: { id: string; authConfigured: boolean; authEnvVarName?: string };
        };
        assert.equal(createdJson.integration.authConfigured, false);
        assert.equal(createdJson.integration.authEnvVarName, 'TEST_GAME_WEBHOOK_KEY');

        // Proxy call fails cleanly when server env var is missing
        const missingEnvProxy = await fetch(
          `${baseUrl}/api/integrations/${encodeURIComponent(createdJson.integration.id)}/proxy`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
        );
        assert.equal(missingEnvProxy.status, 400);
        const missingErr = (await missingEnvProxy.json()) as { error: string };
        assert.match(missingErr.error, /TEST_GAME_WEBHOOK_KEY/);

        // When env var is set on server, GET /api/integrations marks authConfigured: true without exposing value
        process.env.TEST_GAME_WEBHOOK_KEY = 'server-side-token-never-exposed';
        const refreshedRes = await fetch(`${baseUrl}/api/integrations`);
        const refreshedRaw = await refreshedRes.text();
        assert.equal(refreshedRaw.includes('server-side-token-never-exposed'), false);
        const refreshedJson = JSON.parse(refreshedRaw) as {
          integrations: Array<{ id: string; authConfigured: boolean }>;
        };
        assert.equal(
          refreshedJson.integrations.find((i) => i.id === createdJson.integration.id)?.authConfigured,
          true
        );

        // Delete custom integration cleanly
        const delRes = await fetch(
          `${baseUrl}/api/integrations/${encodeURIComponent(createdJson.integration.id)}`,
          { method: 'DELETE' }
        );
        assert.equal(delRes.status, 200);
        const delJson = (await delRes.json()) as { deleted: boolean };
        assert.equal(delJson.deleted, true);
      });
    } finally {
      if (prevCustomKey !== undefined) {
        process.env.TEST_GAME_WEBHOOK_KEY = prevCustomKey;
      } else {
        delete process.env.TEST_GAME_WEBHOOK_KEY;
      }
      if (hadIntegrationsFile && prevIntegrationsRaw !== null) {
        fs.writeFileSync(integrationsFile, prevIntegrationsRaw, 'utf-8');
      } else if (fs.existsSync(integrationsFile)) {
        fs.unlinkSync(integrationsFile);
      }
    }
  });
});



