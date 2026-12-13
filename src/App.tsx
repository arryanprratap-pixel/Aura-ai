import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Ban,
  BellRing,
  Box,
  Check,
  Code2,
  Coins,
  Download,
  Gamepad2,
  Infinity as InfinityIcon,
  Layers,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { AssetBrowser } from './assets/AssetBrowser';
import { CodeWorkspace } from './code-editor/CodeWorkspace';
import { ApiIntegrationHub } from './components/ApiIntegrationHub';
import { AuthModal } from './components/AuthModal';
import { CreditsModal } from './components/CreditsModal';
import { LeftPanel } from './editor/LeftPanel';
import { RightInspector } from './editor/RightInspector';
import {
  adminDeleteUserInFirestore,
  adminSyncUserAccountInFirestore,
  auth,
  checkIsFirestoreAdmin,
  createCreditRequestInFirestore,
  fetchAllCreditRequestsFromFirestoreAdmin,
  fetchAllUsersFromFirestoreAdmin,
  recordCreditGrantInFirestore,
  resolveCreditRequestInFirestore,
  signInWithGooglePopup,
  signOutFirebase,
  subscribeToPendingCreditRequestsAdmin,
  subscribeToUserCreditRequests,
  syncUserProfileToFirestore,
  type FirestoreUserProfileDoc,
} from './firebase';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { OverviewPage } from './pages/OverviewPage';
import {
  ApiRequestError,
  adminLogin,
  approveCreditRequestAdmin,
  claimDailyCredits,
  deductCreditsAdmin,
  deleteProjectFromServer,
  deleteUserAccountAdmin,
  fetchAdminDashboard,
  fetchCredits,
  fetchHealth,
  fetchProjectById,
  fetchProjects,
  fetchTemplates,
  hydrateProjectAssets,
  modifyGameWithAI,
  registerAuthTokenProvider,
  rejectCreditRequestAdmin,
  repairProjectCode,
  requestCreditPack,
  restoreProjectVersion,
  restoreUserAccountAdmin,
  runProjectDiagnostics,
  saveProjectToServer,
  saveUserProfile,
  sendDirectCreditsAdmin,
  startGameGeneration,
  subscribeToJob,
  suspendUserAccountAdmin,
  syncFirestoreAdminSnapshot,
  testAIProvider,
  unlockUnlimitedCreditsWithPassword,
  type BackendCapabilities,
} from './services/apiClient';
import type {
  AIModelTier,
  AIProviderId,
  AdminDashboardPayload,
  AssetSearchResult,
  CameraMode,
  CreditCostSchedule,
  CreditPackSpec,
  CreditPurchaseRequest,
  CreditWallet,
  GameSettings,
  GameWorldData,
  GenerationJob,
  ProjectFile,
  ProjectRecord,
  SceneObjectSpec,
  UserProfileRecord,
} from './types/game';
import { getLocalStarterTemplates } from './data/starterTemplates';
import { GameViewport } from './viewport/GameViewport';

type AppPage = 'overview' | 'projects' | 'editor' | 'assets' | 'settings' | 'admin';
type MobileEditorPane = 'viewport' | 'ai' | 'code' | 'assets';

const ADMIN_TOKEN_STORAGE_KEY = 'aura_admin_session_token_v1';

function readStoredAdminToken(): string | null {
  try {
    return window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function writeStoredAdminToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore private browsing quota errors
  }
}

function mergeAdminDashboardWithFirestore(
  serverDash: AdminDashboardPayload,
  fsUsers: FirestoreUserProfileDoc[],
  fsRequests: CreditPurchaseRequest[]
): AdminDashboardPayload {
  const userMap = new Map<string, AdminDashboardPayload['users'][number]>();
  for (const u of serverDash.users) {
    userMap.set(u.ownerId, u);
  }
  for (const fu of fsUsers) {
    const existing = userMap.get(fu.uid);
    if (!existing) {
      userMap.set(fu.uid, {
        ownerId: fu.uid,
        displayName: fu.displayName || fu.email || fu.uid,
        email: fu.email || '',
        phone: fu.phone || '',
        balance: typeof fu.balance === 'number' ? fu.balance : 20,
        unlimited: Boolean(fu.unlimited),
        suspended: Boolean(fu.suspended),
        suspendedUntil: fu.suspendedUntil,
        suspensionReason: fu.suspensionReason,
        tier: fu.tier || 'Starter',
        lifetimeUsed: typeof fu.lifetimeUsed === 'number' ? fu.lifetimeUsed : 0,
        lifetimeGranted: typeof fu.lifetimeGranted === 'number' ? fu.lifetimeGranted : 20,
        updatedAt: fu.updatedAt || fu.createdAt || new Date().toISOString(),
      });
    } else {
      userMap.set(fu.uid, {
        ...existing,
        displayName: existing.displayName || fu.displayName || fu.email || fu.uid,
        email: existing.email || fu.email || '',
        phone: existing.phone || fu.phone || '',
        unlimited: existing.unlimited || Boolean(fu.unlimited),
        suspended: existing.suspended || Boolean(fu.suspended),
        suspendedUntil: existing.suspendedUntil || fu.suspendedUntil,
        suspensionReason: existing.suspensionReason || fu.suspensionReason,
      });
    }
  }

  const reqMap = new Map<string, CreditPurchaseRequest>();
  for (const r of serverDash.recentRequests) {
    reqMap.set(r.id, r);
  }
  for (const r of serverDash.pendingRequests) {
    reqMap.set(r.id, r);
  }
  for (const fr of fsRequests) {
    if (!reqMap.has(fr.id)) {
      reqMap.set(fr.id, fr);
    }
  }

  const allUsers = Array.from(userMap.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
  const allReqs = Array.from(reqMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const pendingRequests = allReqs.filter((r) => r.status === 'pending');

  return {
    adminId: serverDash.adminId,
    pendingRequests,
    recentRequests: allReqs.slice(0, 200),
    users: allUsers,
    stats: {
      pendingCount: pendingRequests.length,
      totalUsers: allUsers.length,
      totalCreditsDistributed: allUsers.reduce((acc, u) => acc + u.lifetimeGranted, 0),
      unlimitedAccounts: allUsers.filter((u) => u.unlimited).length,
      suspendedAccounts: allUsers.filter((u) => u.suspended).length,
    },
  };
}

export default function App() {
  const [initialTemplates] = useState<ProjectRecord[]>(() => getLocalStarterTemplates());
  const [page, setPage] = useState<AppPage>('overview');
  const [mobilePane, setMobilePane] = useState<MobileEditorPane>('viewport');

  const [capabilities, setCapabilities] = useState<BackendCapabilities>({
    geminiConfigured: false,
    sketchfabDownloadConfigured: false,
    storageMode: 'local_json',
    supabaseConfigured: false,
  });
  const [templates, setTemplates] = useState<ProjectRecord[]>(initialTemplates);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectRecord | null>(
    () => initialTemplates[0] || null
  );

  const [prompt, setPrompt] = useState(
    'Create a realistic open-world Indian city driving game. Include a detailed city, roads, flyovers, traffic, cars, trees, buildings, a day-night cycle, rain, realistic lighting, vehicle physics, a third-person camera, mobile touch controls and PC keyboard controls.'
  );
  const [dimensionHint, setDimensionHint] = useState<'auto' | '3d' | '2d'>('auto');
  const [modelTier, setModelTier] = useState<AIModelTier>('balanced');
  const [aiProvider, setAiProvider] = useState<AIProviderId>('gemini');
  const [providerTestResults, setProviderTestResults] = useState<
    Record<string, { testing: boolean; message?: string; ok?: boolean }>
  >({});
  const [activeJob, setActiveJob] = useState<GenerationJob | null>(null);
  const [isModifying, setIsModifying] = useState(false);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [aiChatHistory, setAiChatHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([
    {
      role: 'assistant',
      text: 'Hi, I am Aura! Describe changes to the active world (weather, time of day, mountains, vehicles, traffic) and I will patch the scene while preserving your project history.',
    },
  ]);
  const [consoleLogs, setConsoleLogs] = useState<string[]>([
    '[Aura AI] Studio initialized. Ready for 3D Three.js PBR & 2D Phaser 3 simulation.',
  ]);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const [showBottomDrawer, setShowBottomDrawer] = useState(true);
  const [liveAssetStatuses, setLiveAssetStatuses] = useState<string[]>([]);
  const [wallet, setWallet] = useState<CreditWallet | null>(null);
  const [creditCosts, setCreditCosts] = useState<CreditCostSchedule | null>(null);
  const [creditPacks, setCreditPacks] = useState<CreditPackSpec[]>([]);
  const [creditRequests, setCreditRequests] = useState<CreditPurchaseRequest[]>([]);
  const [creditsModalOpen, setCreditsModalOpen] = useState(false);
  const [creditsAlert, setCreditsAlert] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [adminToken, setAdminTokenState] = useState<string | null>(() => readStoredAdminToken());
  const setAdminToken = (token: string | null) => {
    writeStoredAdminToken(token);
    setAdminTokenState(token);
  };
  const [isFirestoreAdmin, setIsFirestoreAdmin] = useState(false);
  const [firestoreSyncInfo, setFirestoreSyncInfo] = useState<{
    synced: boolean;
    cloudUserCount: number;
    error?: string;
  }>({ synced: false, cloudUserCount: 0 });
  const [adminDashboard, setAdminDashboard] = useState<AdminDashboardPayload | null>(null);
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [dismissedPopupIds, setDismissedPopupIds] = useState<Record<string, boolean>>({});

  const showToast = (msg: string) => {
    setToastNotice(msg);
    window.setTimeout(() => {
      setToastNotice((cur) => (cur === msg ? null : cur));
    }, 3400);
  };

  const refreshCredits = async () => {
    try {
      const data = await fetchCredits();
      setWallet(data.wallet);
      if (data.profile) setUserProfile(data.profile);
      setCreditCosts(data.costs);
      setCreditPacks(data.packs);
      setCreditRequests(data.requests || []);
      return { wallet: data.wallet, profile: data.profile };
    } catch {
      return null;
    }
  };

  const handleSaveUserProfile = async (
    payload: {
      fullName?: string;
      email?: string;
      phone?: string;
      upiOrPaymentName?: string;
      bio?: string;
      lastPaymentRef?: string;
      lastNote?: string;
      lastCreditsAmount?: number;
    },
    options?: { silent?: boolean }
  ) => {
    const res = await saveUserProfile(payload);
    setUserProfile(res.profile);
    setWallet(res.wallet);
    if (firebaseUser?.emailVerified) {
      await syncUserProfileToFirestore(firebaseUser, res.wallet, {
        fullName: res.profile.fullName,
        phone: res.profile.phone,
        upiOrPaymentName: res.profile.upiOrPaymentName,
        bio: res.profile.bio,
      }).catch(() => undefined);
    }
    if (adminToken && !options?.silent) {
      void refreshAdminDashboard(adminToken);
    }
    if (!options?.silent) {
      showToast('User data saved!');
    }
  };

  const refreshAdminDashboard = async (tokenOverride?: string | null) => {
    const token = tokenOverride ?? adminToken;
    if (!token) return;
    try {
      let dash = await fetchAdminDashboard(token);
      const currentUser = auth.currentUser;
      const canQueryFirestore = await checkIsFirestoreAdmin(currentUser);
      setIsFirestoreAdmin(canQueryFirestore);

      if (canQueryFirestore) {
        try {
          const [fsUsers, fsRequests] = await Promise.all([
            fetchAllUsersFromFirestoreAdmin(),
            fetchAllCreditRequestsFromFirestoreAdmin(),
          ]);

          if (fsUsers.length > 0 || fsRequests.length > 0) {
            const syncRes = await syncFirestoreAdminSnapshot(token, {
              users: fsUsers,
              requests: fsRequests,
            }).catch(() => null);
            if (syncRes?.dashboard) {
              dash = syncRes.dashboard;
            }
            dash = mergeAdminDashboardWithFirestore(dash, fsUsers, fsRequests);
          }

          setFirestoreSyncInfo({
            synced: true,
            cloudUserCount: fsUsers.length,
          });
        } catch (fsErr) {
          setFirestoreSyncInfo({
            synced: false,
            cloudUserCount: 0,
            error: (fsErr as Error)?.message || 'Firestore admin sync unavailable.',
          });
        }
      } else {
        setFirestoreSyncInfo({ synced: false, cloudUserCount: 0 });
      }

      setAdminDashboard(dash);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setAdminToken(null);
        setAdminDashboard(null);
      }
    }
  };

  const openCreditsWithAlert = (msg: string) => {
    setCreditsAlert(msg);
    setCreditsModalOpen(true);
    void refreshCredits();
  };

  const autosaveTimer = useRef<number | null>(null);
  const hydratingProjectsRef = useRef<Set<string>>(new Set());
  const jobUnsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      jobUnsubRef.current?.();
      jobUnsubRef.current = null;
    };
  }, []);

  const logConsole = (msg: string) => {
    setConsoleLogs((prev) => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev].slice(0, 80));
  };

  const maybeHydrateProject = async (proj: ProjectRecord, sketchfabEnabled: boolean) => {
    if (!sketchfabEnabled || hydratingProjectsRef.current.has(proj.id)) return;
    const needsHydration = (proj.assetsUsed || []).some(
      (a) => a.provider === 'sketchfab' && !a.importedLocalUrl
    );
    if (!needsHydration) return;

    hydratingProjectsRef.current.add(proj.id);
    logConsole(`Downloading Sketchfab 3D GLB assets for "${proj.title}"...`);
    try {
      const { project: hydrated, hydratedCount } = await hydrateProjectAssets(proj.id);
      setActiveProject((cur) => (cur?.id === hydrated.id ? hydrated : cur));
      setProjects((prev) => prev.map((p) => (p.id === hydrated.id ? hydrated : p)));
      if (hydratedCount > 0) {
        logConsole(`Downloaded and linked ${hydratedCount} Sketchfab GLB model(s) into "${hydrated.title}".`);
      }
    } catch (err) {
      logConsole(`Asset hydration skipped: ${(err as Error).message}`);
    } finally {
      hydratingProjectsRef.current.delete(proj.id);
    }
  };

  useEffect(() => {
    registerAuthTokenProvider(async () => {
      if (!auth.currentUser) return null;
      return auth.currentUser.getIdToken();
    });

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      void (async () => {
        const creditSnapshot = await refreshCredits();
        const saved = await fetchProjects().catch(() => null);
        if (saved) setProjects(saved);
        if (user && user.emailVerified) {
          await syncUserProfileToFirestore(user, creditSnapshot?.wallet, creditSnapshot?.profile ? {
            fullName: creditSnapshot.profile.fullName,
            phone: creditSnapshot.profile.phone,
            upiOrPaymentName: creditSnapshot.profile.upiOrPaymentName,
            bio: creditSnapshot.profile.bio,
          } : undefined).catch((err) => {
            console.warn('Firestore profile sync skipped:', err);
          });
        }
        const adminOk = await checkIsFirestoreAdmin(user);
        setIsFirestoreAdmin(adminOk);
      })();
    });

    return () => {
      unsubAuth();
      registerAuthTokenProvider(null);
    };
  }, []);

  // Live user request updates when signed into Firebase
  useEffect(() => {
    const uid = firebaseUser?.uid;
    if (!authReady || !uid) return;
    const unsub = subscribeToUserCreditRequests(uid, () => {
      void refreshCredits();
    });
    return unsub;
  }, [authReady, firebaseUser?.uid]);

  // Live Admin Dashboard polling + Firestore real-time pending request listener
  useEffect(() => {
    if (!adminToken) return;
    void refreshAdminDashboard(adminToken);
    const interval = window.setInterval(() => {
      void refreshAdminDashboard(adminToken);
    }, 5000);

    let unsubFirestore: () => void = () => undefined;
    if (authReady && firebaseUser?.emailVerified && isFirestoreAdmin) {
      unsubFirestore = subscribeToPendingCreditRequestsAdmin(() => {
        void refreshAdminDashboard(adminToken);
      });
    }

    return () => {
      window.clearInterval(interval);
      unsubFirestore();
    };
  }, [adminToken, authReady, firebaseUser?.uid, isFirestoreAdmin, page]);

  useEffect(() => {
    void (async () => {
      const [healthRes, tplsRes, savedRes, creditsRes] = await Promise.allSettled([
        fetchHealth(),
        fetchTemplates(),
        fetchProjects(),
        fetchCredits(),
      ]);

      const errors: string[] = [];
      let sketchfabEnabled = false;

      if (healthRes.status === 'fulfilled' && healthRes.value?.capabilities) {
        setCapabilities(healthRes.value.capabilities);
        sketchfabEnabled = Boolean(healthRes.value.capabilities.sketchfabDownloadConfigured);
      } else if (healthRes.status === 'rejected') {
        errors.push((healthRes.reason as Error)?.message || 'Backend health check unavailable.');
      }

      const resolvedTpls =
        tplsRes.status === 'fulfilled' && Array.isArray(tplsRes.value) && tplsRes.value.length > 0
          ? tplsRes.value
          : initialTemplates;
      setTemplates(resolvedTpls);

      if (savedRes.status === 'fulfilled' && Array.isArray(savedRes.value)) {
        setProjects(savedRes.value);
        if (savedRes.value.length > 0) {
          setActiveProject(savedRes.value[0]);
          void maybeHydrateProject(savedRes.value[0], sketchfabEnabled);
        } else if (resolvedTpls.length > 0) {
          setActiveProject((cur) => cur || resolvedTpls[0]);
        }
      } else if (resolvedTpls.length > 0) {
        setActiveProject((cur) => cur || resolvedTpls[0]);
      }

      if (creditsRes.status === 'fulfilled' && creditsRes.value) {
        if (creditsRes.value.wallet) setWallet(creditsRes.value.wallet);
        if (creditsRes.value.profile) setUserProfile(creditsRes.value.profile);
        if (creditsRes.value.costs) setCreditCosts(creditsRes.value.costs);
        if (Array.isArray(creditsRes.value.packs)) setCreditPacks(creditsRes.value.packs);
        if (Array.isArray(creditsRes.value.requests)) setCreditRequests(creditsRes.value.requests);
      }

      if (errors.length > 0) {
        setBannerError(errors[0]);
      }
    })();
  }, []);

  // Debounced autosave for active user projects
  const scheduleAutosave = (proj: ProjectRecord) => {
    if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(() => {
      void saveProjectToServer(proj)
        .then((saved) => {
          setProjects((prev) => {
            const exists = prev.some((p) => p.id === saved.id);
            return exists ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev];
          });
        })
        .catch(() => {
          // ignore background autosave warning
        });
    }, 1500);
  };

  const syncWorldFiles = (proj: ProjectRecord): ProjectRecord => {
    const worldJson = JSON.stringify(
      {
        roads: proj.world.roads,
        objectCount: proj.world.objects.length,
        objects: proj.world.objects,
        world2d: proj.world.world2d || null,
      },
      null,
      2
    );
    const hasWorldFile = proj.files.some((f) => f.path === 'src/worldScene.json');
    const nextFiles: ProjectFile[] = hasWorldFile
      ? proj.files.map((f) => (f.path === 'src/worldScene.json' ? { ...f, content: worldJson } : f))
      : [...proj.files, { path: 'src/worldScene.json', language: 'json', content: worldJson }];
    return { ...proj, files: nextFiles, updatedAt: new Date().toISOString() };
  };

  const updateActiveProject = (updater: (prev: ProjectRecord) => ProjectRecord, autoSave = true) => {
    setActiveProject((prev) => {
      if (!prev) return prev;
      const next = syncWorldFiles(updater(prev));
      if (autoSave) scheduleAutosave(next);
      return next;
    });
  };

  const handleGenerateGame = async (
    customPrompt?: string,
    customDim?: 'auto' | '3d' | '2d',
    customProvider?: AIProviderId
  ) => {
    if (activeJob && activeJob.status === 'running') return;
    const targetPrompt = (customPrompt ?? prompt).trim();
    const targetDim = customDim ?? dimensionHint;
    const targetProvider = customProvider ?? aiProvider;
    if (targetPrompt.length < 5) {
      setBannerError('Please enter a game description of at least 5 characters.');
      return;
    }

    setBannerError(null);
    setPage('editor');
    setMobilePane('viewport');
    logConsole(
      `Starting AI generation job (${
        targetProvider === 'anthropic'
          ? 'Claude'
          : targetProvider === 'llama'
          ? 'Llama Labs'
          : targetProvider
      }) for: "${targetPrompt.slice(0, 80)}..."`
    );

    try {
      jobUnsubRef.current?.();
      jobUnsubRef.current = null;
      const {
        jobId,
        job,
        project: completedProject,
        wallet: nextWallet,
      } = await startGameGeneration(targetPrompt, targetDim, undefined, modelTier, targetProvider);
      if (nextWallet) setWallet(nextWallet);
      setActiveJob(job);

      const finalizeCompletedJob = async (projectIdToLoad?: string, preloadedProject?: ProjectRecord) => {
        try {
          const generated =
            preloadedProject || (projectIdToLoad ? await fetchProjectById(projectIdToLoad) : null);
          if (!generated) {
            throw new Error('Generated project could not be loaded.');
          }
          setActiveProject(generated);
          const allProjects = await fetchProjects().catch(() => null);
          if (allProjects && allProjects.some((p) => p.id === generated.id)) {
            setProjects(allProjects);
          } else {
            setProjects((prev) => [generated, ...prev.filter((p) => p.id !== generated.id)]);
          }
          setSelectedObjectId(null);
          logConsole(`Generated "${generated.title}" (${generated.world.objects.length} objects).`);
          showToast(`Generated "${generated.title}"`);
          void refreshCredits();
          setTimeout(() => setActiveJob(null), 500);
        } catch (err) {
          setBannerError((err as Error).message);
          setActiveJob(null);
        }
      };

      if (job.status === 'completed') {
        await finalizeCompletedJob(job.projectId, completedProject);
        return;
      }

      if (job.status === 'failed') {
        setBannerError(job.error || 'AI generation failed.');
        logConsole(`ERROR: ${job.error || 'Generation failed'} — credits refunded.`);
        void refreshCredits();
        setTimeout(() => setActiveJob(null), 900);
        return;
      }

      let handledTerminal = false;
      jobUnsubRef.current = subscribeToJob(
        jobId,
        async (updatedJob) => {
          setActiveJob(updatedJob);
          if (updatedJob.status === 'completed' && updatedJob.projectId && !handledTerminal) {
            handledTerminal = true;
            await finalizeCompletedJob(updatedJob.projectId);
          } else if (updatedJob.status === 'failed' && !handledTerminal) {
            handledTerminal = true;
            setBannerError(updatedJob.error || 'AI generation failed.');
            logConsole(`ERROR: ${updatedJob.error || 'Generation failed'} — credits refunded.`);
            void refreshCredits();
            setTimeout(() => setActiveJob(null), 900);
          }
        },
        (err) => {
          if (!handledTerminal) {
            handledTerminal = true;
            setBannerError(err);
            void refreshCredits();
            setActiveJob(null);
          }
        }
      );
    } catch (err) {
      setActiveJob(null);
      if (err instanceof ApiRequestError && err.status === 402) {
        openCreditsWithAlert(err.message);
      } else {
        setBannerError((err as Error).message);
      }
      void refreshCredits();
      logConsole(`Generation request rejected: ${(err as Error).message}`);
    }
  };

  const handleSendModification = async (modText: string) => {
    if (!activeProject) return;
    setBannerError(null);
    setIsModifying(true);
    setAiChatHistory((h) => [...h, { role: 'user', text: modText }]);
    try {
      // Ensure project exists on server before modifying
      await saveProjectToServer(activeProject);
      const { project: updated, summary, wallet: nextWallet } = await modifyGameWithAI(
        activeProject.id,
        modText,
        selectedObjectId || undefined,
        aiProvider,
        modelTier
      );
      if (nextWallet) setWallet(nextWallet);
      setActiveProject(updated);
      setProjects((prev) =>
        prev.some((p) => p.id === updated.id)
          ? prev.map((p) => (p.id === updated.id ? updated : p))
          : [updated, ...prev]
      );
      setAiChatHistory((h) => [...h, { role: 'assistant', text: summary }]);
      logConsole(`AI Modification applied: ${summary}`);
      showToast(summary);
    } catch (err) {
      const msg = (err as Error).message;
      if (err instanceof ApiRequestError && err.status === 402) {
        openCreditsWithAlert(msg);
      } else {
        setBannerError(msg);
      }
      void refreshCredits();
      setAiChatHistory((h) => [...h, { role: 'assistant', text: `Modification failed: ${msg}` }]);
    } finally {
      setIsModifying(false);
    }
  };

  const inferCategoryFromAsset = (
    asset: AssetSearchResult,
    requestedCategory?: SceneObjectSpec['category']
  ): SceneObjectSpec['category'] => {
    if (requestedCategory && requestedCategory !== 'building' && requestedCategory !== 'imported_glb') {
      return requestedCategory;
    }
    const hay = `${asset.targetCategory || ''} ${asset.category} ${asset.name} ${asset.description || ''}`.toLowerCase();
    if (hay.includes('rickshaw') || hay.includes('tuk')) return 'auto_rickshaw';
    if (/\b(car|sedan|suv|coupe|porsche|skoda|superb|datsun|vehicle|sports car)\b/.test(hay)) {
      return 'vehicle';
    }
    if (hay.includes('skyscraper') || hay.includes('tower')) return 'skyscraper';
    if (hay.includes('tree') || hay.includes('palm')) return 'tree';
    if (hay.includes('village') || hay.includes('cottage') || hay.includes('house')) return 'village_house';
    if (hay.includes('flyover') || hay.includes('bridge')) return 'flyover';
    if (hay.includes('streetlight') || hay.includes('lamp')) return 'streetlight';
    if (hay.includes('building')) return 'building';
    return 'imported_glb';
  };

  const handleInsertAssetToScene = (
    asset: AssetSearchResult,
    category?: SceneObjectSpec['category']
  ) => {
    const targetProject = activeProject || templates[0];
    if (!targetProject) {
      setBannerError('Project workspace is still loading. Try again in a moment.');
      return;
    }
    if (!activeProject) {
      setActiveProject(targetProject);
    }

    if (targetProject.dimension === '2d') {
      const existing2d = targetProject.world.world2d;
      if (existing2d) {
        const idx = existing2d.platforms.length;
        const addShard = asset.category === 'collectible';
        const nextWorld2d = addShard
          ? {
              ...existing2d,
              collectibles: [
                ...existing2d.collectibles,
                {
                  id: `shard_${Date.now()}`,
                  x: 220 + (existing2d.collectibles.length % 6) * 140,
                  y: 260,
                  value: 150,
                },
              ],
            }
          : {
              ...existing2d,
              platforms: [
                ...existing2d.platforms,
                {
                  x: 240 + (idx % 5) * 150,
                  y: 340 - (idx % 3) * 55,
                  w: 130,
                  h: 22,
                  kind: 'moving' as const,
                },
              ],
            };
        const apply2d = (prev: ProjectRecord): ProjectRecord => ({
          ...prev,
          world: { ...prev.world, world2d: nextWorld2d },
          assetsUsed: prev.assetsUsed.some((a) => a.id === asset.id) ? prev.assetsUsed : [asset, ...prev.assetsUsed],
        });
        if (activeProject) {
          updateActiveProject(apply2d);
        } else {
          setActiveProject(syncWorldFiles(apply2d(targetProject)));
        }
        setMobilePane('viewport');
        logConsole(`Added "${asset.name}" element to 2D Phaser world.`);
        showToast(`Added "${asset.name}" to 2D scene`);
      }
      return;
    }

    const cat = inferCategoryFromAsset(asset, category);
    const addedCount = targetProject.world.objects.filter((o) => o.id.startsWith('asset_')).length;
    const spawn = targetProject.plan.player.spawnPosition || { x: 4, y: 0, z: 42 };
    const laneSide = addedCount % 2 === 0 ? -1 : 1;
    const posX =
      cat === 'skyscraper' || cat === 'building' || cat === 'village_house'
        ? laneSide * (28 + (addedCount % 3) * 10)
        : laneSide * 8;
    const posZ = Math.max(-140, spawn.z - 14 - (addedCount % 6) * 10);

    const resolvedUrl = asset.importedLocalUrl || asset.modelUrl;
    const newObj: SceneObjectSpec = {
      id: `asset_${Date.now()}_${addedCount}`,
      name: asset.name,
      category: cat,
      position: { x: posX, y: 0, z: posZ },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: '#64748b', roughness: 0.45, metalness: 0.35 },
      physics: { collider: cat === 'vehicle' ? 'box' : 'box', isStatic: cat !== 'vehicle', mass: cat === 'vehicle' ? 1400 : 0 },
      assetRef: {
        provider: asset.provider,
        assetId: asset.id,
        name: asset.name,
        url: resolvedUrl,
        license: asset.license,
        attribution: asset.author,
        loadedStatus: resolvedUrl ? 'glb_loaded' : 'procedural_ready',
      },
    };

    const apply3d = (prev: ProjectRecord): ProjectRecord => ({
      ...prev,
      world: {
        ...prev.world,
        objects: [...prev.world.objects, newObj],
      },
      assetsUsed: prev.assetsUsed.some((a) => a.id === asset.id)
        ? prev.assetsUsed
        : [asset, ...prev.assetsUsed],
    });
    if (activeProject) {
      updateActiveProject(apply3d);
    } else {
      const next = syncWorldFiles(apply3d(targetProject));
      setActiveProject(next);
      scheduleAutosave(next);
    }
    setSelectedObjectId(newObj.id);
    setMobilePane('viewport');
    logConsole(`Inserted "${asset.name}" [${cat}] at (${posX}, 0, ${posZ}).`);
    showToast(`Added "${asset.name}" to scene`);
  };

  const handleAddQuickObject = (kind: string) => {
    if (!activeProject) return;

    if (activeProject.dimension === '2d' && activeProject.world.world2d) {
      const w2d = activeProject.world.world2d;
      if (kind === 'shard_2d') {
        const idx = w2d.collectibles.length;
        const newShard = {
          id: `shard_${Date.now()}`,
          x: 180 + (idx % 7) * 160,
          y: 230 + (idx % 2) * 50,
          value: 100,
        };
        updateActiveProject((prev) => ({
          ...prev,
          world: {
            ...prev.world,
            world2d: prev.world.world2d
              ? { ...prev.world.world2d, collectibles: [...prev.world.world2d.collectibles, newShard] }
              : prev.world.world2d,
          },
        }));
        logConsole(`Added Energy Shard at (${newShard.x}, ${newShard.y}).`);
        showToast('Added Energy Shard to 2D level');
        return;
      }

      const platKind =
        kind === 'moving_platform' ? 'moving' : kind === 'hazard_platform' ? 'hazard' : 'solid';
      const idx = w2d.platforms.length;
      const newPlat = {
        x: 200 + (idx % 6) * 160,
        y: 330 - (idx % 3) * 55,
        w: platKind === 'hazard' ? 84 : 130,
        h: platKind === 'hazard' ? 18 : 22,
        kind: platKind as 'solid' | 'moving' | 'hazard',
      };
      updateActiveProject((prev) => ({
        ...prev,
        world: {
          ...prev.world,
          world2d: prev.world.world2d
            ? { ...prev.world.world2d, platforms: [...prev.world.world2d.platforms, newPlat] }
            : prev.world.world2d,
        },
      }));
      logConsole(`Added ${platKind} platform to 2D level.`);
      showToast(`Added ${platKind} platform`);
      return;
    }

    const cat = kind as SceneObjectSpec['category'];
    const count = activeProject.world.objects.filter((o) => o.id.startsWith('quick_')).length;
    const spawn = activeProject.plan.player.spawnPosition || { x: 4, y: 0, z: 42 };
    const side = count % 2 === 0 ? -1 : 1;
    const isLargeBuilding = cat === 'skyscraper' || cat === 'building' || cat === 'village_house';
    const posX = isLargeBuilding ? side * (28 + (count % 3) * 10) : side * 8;
    const posZ = Math.max(-140, spawn.z - 12 - (count % 6) * 9);

    const labels: Record<string, string> = {
      vehicle: 'Apex Sports Car',
      auto_rickshaw: 'City Auto-Rickshaw',
      skyscraper: 'Glass Skyscraper',
      building: 'Modern City Block',
      village_house: 'Village Cottage',
      tree: 'Coconut Palm Tree',
      streetlight: 'Highway Streetlight',
      road_prop: 'Highway Barrier',
      collectible: 'Energy Crystal',
    };
    const colors: Record<string, string> = {
      vehicle: '#ef4444',
      auto_rickshaw: '#facc15',
      skyscraper: '#1e293b',
      building: '#334155',
      village_house: '#e2d5c3',
      tree: '#2d6a4f',
      streetlight: '#94a3b8',
      road_prop: '#cbd5e1',
      collectible: '#38bdf8',
    };

    const newObj: SceneObjectSpec = {
      id: `quick_${cat}_${Date.now()}`,
      name: `${labels[cat] || cat} ${count + 1}`,
      category: cat,
      position: { x: posX, y: 0, z: posZ },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      material: { color: colors[cat] || '#64748b', roughness: 0.45, metalness: 0.35 },
      physics: { collider: cat === 'collectible' ? 'none' : 'box', isStatic: cat !== 'vehicle', mass: cat === 'vehicle' ? 1400 : 0 },
      assetRef: {
        provider: 'procedural',
        assetId: `proc-${cat}`,
        name: labels[cat] || cat,
        license: 'CC0-1.0',
        loadedStatus: 'procedural_ready',
      },
    };

    updateActiveProject((prev) => ({
      ...prev,
      world: { ...prev.world, objects: [...prev.world.objects, newObj] },
    }));
    setSelectedObjectId(newObj.id);
    logConsole(`Added ${newObj.name} to 3D scene.`);
    showToast(`Added ${newObj.name}`);
  };

  const handleExportZip = async () => {
    if (!activeProject) return;
    try {
      await saveProjectToServer(activeProject);
      window.location.href = `/api/games/${encodeURIComponent(activeProject.id)}/export`;
      logConsole(`Exported ZIP archive for "${activeProject.title}".`);
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleNewBlankProject = async (dim: '3d' | '2d') => {
    let available = templates;
    if (available.length === 0) {
      try {
        available = await fetchTemplates();
        setTemplates(available);
      } catch (err) {
        setBannerError((err as Error).message);
        return;
      }
    }
    const base = available.find((t) => t.dimension === dim) || available[0];
    if (!base) return;
    const now = new Date().toISOString();
    const clone: ProjectRecord = {
      ...base,
      id: `proj_${Date.now()}`,
      title: dim === '3d' ? 'Custom 3D World' : 'Custom 2D Arcade',
      createdAt: now,
      updatedAt: now,
      versions: [],
    };
    setActiveProject(clone);
    setProjects((prev) => [clone, ...prev]);
    setSelectedObjectId(null);
    setPage('editor');
    setMobilePane('viewport');
    logConsole(`Created new ${dim.toUpperCase()} project "${clone.title}".`);
    showToast(`Created ${clone.title}`);
    void saveProjectToServer(clone).catch(() => {
      // will retry on next autosave
    });
  };

  const handleGivePurchaseRequest = async (req: CreditPurchaseRequest) => {
    if (!adminToken) return;
    setBusyRequestId(req.id);
    try {
      const res = await approveCreditRequestAdmin(adminToken, req.id);
      if (isFirestoreAdmin) {
        await resolveCreditRequestInFirestore(req.id, 'approved', res.dashboard.adminId).catch(
          () => undefined
        );
        await recordCreditGrantInFirestore({
          grantId: `grant_${req.id}`,
          recipientUid: req.requesterId,
          recipientEmail: req.requesterEmail,
          amount: req.credits,
          reason: `Approved ${req.packLabel}`,
          grantedBy: res.dashboard.adminId,
          requestId: req.id,
        }).catch(() => undefined);
        await adminSyncUserAccountInFirestore(res.wallet.ownerId, {
          balance: res.wallet.balance,
          lifetimeUsed: res.wallet.lifetimeUsed,
          lifetimeGranted: res.wallet.lifetimeGranted,
          tier: res.wallet.tier,
          unlimited: res.wallet.unlimited,
        }).catch(() => undefined);
      }
      await refreshAdminDashboard(adminToken);
      await refreshCredits();
      showToast(`Gave +${req.credits} credits to ${req.requesterName}`);
    } catch (err) {
      setBannerError((err as Error).message);
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleRejectPurchaseRequest = async (req: CreditPurchaseRequest) => {
    if (!adminToken) return;
    setBusyRequestId(req.id);
    try {
      const res = await rejectCreditRequestAdmin(adminToken, req.id);
      if (isFirestoreAdmin) {
        await resolveCreditRequestInFirestore(req.id, 'rejected', res.dashboard.adminId).catch(
          () => undefined
        );
      }
      await refreshAdminDashboard(adminToken);
      showToast(`Declined request from ${req.requesterName}`);
    } catch (err) {
      setBannerError((err as Error).message);
    } finally {
      setBusyRequestId(null);
    }
  };

  const navLinks: Array<{ id: AppPage; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'projects', label: 'Projects' },
    { id: 'editor', label: 'Editor' },
    { id: 'assets', label: 'Assets' },
    { id: 'settings', label: 'Settings' },
    { id: 'admin', label: 'Admin' },
  ];

  const activePopupRequest =
    adminToken && adminDashboard
      ? adminDashboard.pendingRequests.find((r) => !dismissedPopupIds[r.id]) || null
      : null;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#060911] text-slate-100 overflow-hidden">
      {/* Three-Zone Top Bar */}
      <header className="h-13 shrink-0 flex items-center justify-between gap-3 sm:gap-6 px-4 sm:px-6 border-b border-slate-800/90 bg-[#080d18]">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => setPage('overview')}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <Gamepad2 className="w-5 h-5 text-violet-400" />
          <span>Aura AI</span>
          <span className="hidden sm:inline text-[11px] font-medium text-sky-400/90 border-l border-slate-700 pl-2">
            × Llama Labs
          </span>
        </button>

        {/* Zone 2: Single-line Nav Links */}
        <nav className="hidden md:flex items-center gap-5 text-xs sm:text-sm font-medium text-slate-400">
          {navLinks.map((link) => (
            <button
              key={link.id}
              type="button"
              onClick={() => setPage(link.id)}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors flex items-center gap-1.5 ${
                page === link.id
                  ? 'text-white border-b-2 border-violet-500'
                  : 'hover:text-slate-200'
              }`}
            >
              <span>{link.label}</span>
              {link.id === 'admin' && adminDashboard && adminDashboard.stats.pendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500 text-[#060911] text-[10px] font-bold">
                  {adminDashboard.stats.pendingCount}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* Zone 3: Credits Balance + Google Account + Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCreditsAlert(null);
              setCreditsModalOpen(true);
            }}
            title="View Credits & Usage Ledger"
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors ${
              wallet?.unlimited
                ? 'bg-sky-950/60 border-sky-500/50 text-sky-200 hover:bg-sky-900/60'
                : wallet && wallet.balance < 20
                ? 'bg-amber-950/60 border-amber-600/60 text-amber-200 hover:bg-amber-900/60'
                : 'bg-[#0b1120] border-slate-800 text-slate-200 hover:border-amber-500/50'
            }`}
          >
            {wallet?.unlimited ? (
              <>
                <InfinityIcon className="w-3.5 h-3.5 text-sky-400" />
                <span>Unlimited</span>
              </>
            ) : (
              <>
                <Coins className="w-3.5 h-3.5 text-amber-400" />
                <span className="tabular-nums">{wallet ? `${wallet.balance} cr` : '... cr'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            title={firebaseUser ? `Signed in as ${firebaseUser.email}` : 'Sign in with Google'}
            className="px-2.5 py-1.5 rounded-lg border border-slate-800 bg-[#0b1120] hover:border-violet-500/50 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            {firebaseUser ? (
              <>
                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline max-w-[110px] truncate">
                  {firebaseUser.displayName?.split(' ')[0] || firebaseUser.email?.split('@')[0]}
                </span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5 text-violet-400" />
                <span className="hidden sm:inline">Sign In</span>
              </>
            )}
          </button>

          {page === 'editor' && activeProject ? (
            <button
              type="button"
              onClick={() => void handleExportZip()}
              className="px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export ZIP</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setPage('editor')}
              className="px-3.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Open Studio
            </button>
          )}
        </div>
      </header>

      {/* Mobile Compact Page Switcher (<= md) */}
      <div className="md:hidden flex items-center justify-around border-b border-slate-800 bg-[#080d18] px-2 py-1 overflow-x-auto">
        {navLinks.map((link) => (
          <button
            key={link.id}
            type="button"
            onClick={() => setPage(link.id)}
            className={`px-2 py-1.5 rounded text-xs font-medium whitespace-nowrap flex items-center gap-1 ${
              page === link.id ? 'bg-violet-600 text-white' : 'text-slate-400'
            }`}
          >
            <span>{link.label}</span>
            {link.id === 'admin' && adminDashboard && adminDashboard.stats.pendingCount > 0 && (
              <span className="px-1 rounded bg-amber-400 text-[#060911] text-[10px] font-bold">
                {adminDashboard.stats.pendingCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Honest Error / Diagnostic Banner */}
      {bannerError && (
        <div className="shrink-0 bg-rose-950/90 border-b border-rose-700/60 px-4 py-2 text-xs text-rose-100 flex items-center justify-between gap-4">
          <span>{bannerError}</span>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-rose-200 hover:text-white font-medium shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {toastNotice && (
        <div className="shrink-0 bg-emerald-950/90 border-b border-emerald-700/60 px-4 py-1.5 text-xs text-emerald-100 flex items-center justify-between gap-4">
          <span>{toastNotice}</span>
          <button
            type="button"
            onClick={() => setToastNotice(null)}
            className="text-emerald-200 hover:text-white font-medium shrink-0"
          >
            OK
          </button>
        </div>
      )}

      {wallet?.suspended && (
        <div className="shrink-0 bg-amber-950/95 border-b border-amber-600/70 px-4 py-2 text-xs text-amber-100 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Ban className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>Account Suspended</strong>
              {wallet.suspendedUntil
                ? ` until ${new Date(wallet.suspendedUntil).toLocaleString()}`
                : ' until restored by Admin'}
              {wallet.suspensionReason ? ` — ${wallet.suspensionReason}` : ''}
            </span>
          </div>
          <span className="text-[11px] text-amber-300 shrink-0">
            AI actions &amp; purchases paused
          </span>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-hidden">
        {page === 'overview' && (
          <OverviewPage
            templates={templates}
            geminiConfigured={capabilities.geminiConfigured}
            aiProvider={aiProvider}
            onAiProviderChange={setAiProvider}
            aiProviders={capabilities.aiProviders}
            onGenerateFromPrompt={(p, d, prov) => {
              setPrompt(p);
              setDimensionHint(d);
              setAiProvider(prov);
              void handleGenerateGame(p, d, prov);
            }}
            onLaunchTemplate={(tpl) => {
              setActiveProject(tpl);
              setSelectedObjectId(null);
              setPage('editor');
              logConsole(`Loaded starter template "${tpl.title}".`);
            }}
            onOpenEditor={() => setPage('editor')}
          />
        )}

        {page === 'projects' && (
          <div className="h-full overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl font-semibold text-white">
                  Projects & Saved Worlds
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  Storage backend:{' '}
                  {capabilities.storageMode === 'supabase'
                    ? 'Supabase PostgreSQL'
                    : capabilities.supabaseSchemaMissing
                    ? 'Local Server Storage (run supabase/schema.sql to enable Supabase)'
                    : 'Local Server Storage'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleNewBlankProject('3d')}
                  className="px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-medium"
                >
                  New 3D Game
                </button>
                <button
                  type="button"
                  onClick={() => handleNewBlankProject('2d')}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium"
                >
                  New 2D Game
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl bg-[#0b1120] border border-slate-800 p-4 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="text-[11px] text-sky-400 mb-1">
                      {p.dimension.toUpperCase()} · {p.world.objects.length} objects
                    </div>
                    <h3 className="text-base font-semibold text-white">{p.title}</h3>
                    <p className="text-xs text-slate-400 mt-1 line-clamp-2">{p.description}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveProject(p);
                        setPage('editor');
                        void maybeHydrateProject(p, capabilities.sketchfabDownloadConfigured);
                      }}
                      className="flex-1 py-2 rounded-lg bg-slate-800 hover:bg-violet-600 text-white text-xs font-medium"
                    >
                      Open Editor
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void deleteProjectFromServer(p.id).then(() =>
                          setProjects((prev) => prev.filter((item) => item.id !== p.id))
                        )
                      }
                      className="p-2 rounded-lg bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-300"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {page === 'assets' && (
          <div className="h-full overflow-hidden p-4 sm:p-6 max-w-6xl mx-auto flex flex-col gap-4">
            <div>
              <h2 className="font-display text-2xl font-semibold text-white">
                3D Asset Engine & Blender Importer
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Search Sketchfab API v3 downloadable models, upload Blender .GLB/.GLTF files, or insert procedural PBR assets.
              </p>
            </div>
            <div className="flex-1 min-h-0">
              <AssetBrowser
                onInsertAssetToScene={(asset, cat) => {
                  handleInsertAssetToScene(asset, cat);
                  setPage('editor');
                }}
                onWalletUpdate={setWallet}
                onInsufficientCredits={openCreditsWithAlert}
              />
            </div>
          </div>
        )}

        {page === 'settings' && (
          <div className="h-full overflow-y-auto p-4 sm:p-6 max-w-4xl mx-auto space-y-6">
            <div>
              <h2 className="font-display text-2xl font-semibold text-white">
                Platform & Integration Settings
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Server-managed credentials and workspace defaults. Private API tokens remain server-side only.
              </p>
            </div>

            <div className="rounded-xl bg-[#0b1120] border border-slate-800 divide-y divide-slate-800">
              <div className="p-4">
                <div className="text-sm font-semibold text-white mb-2">Engine &amp; Build Architecture</div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                    <div className="text-slate-400 text-[11px]">3D Engine</div>
                    <div className="text-white font-semibold mt-0.5">{capabilities.engineStack?.engine3d || 'Three.js'}</div>
                  </div>
                  <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                    <div className="text-slate-400 text-[11px]">2D Engine</div>
                    <div className="text-white font-semibold mt-0.5">{capabilities.engineStack?.engine2d || 'Phaser 3'}</div>
                  </div>
                  <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                    <div className="text-slate-400 text-[11px]">Language</div>
                    <div className="text-white font-semibold mt-0.5">{capabilities.engineStack?.language || 'TypeScript'}</div>
                  </div>
                  <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                    <div className="text-slate-400 text-[11px]">Build System</div>
                    <div className="text-white font-semibold mt-0.5">{capabilities.engineStack?.buildSystem || 'Vite'}</div>
                  </div>
                  <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                    <div className="text-slate-400 text-[11px]">Legacy Export</div>
                    <div className="text-white font-semibold mt-0.5">{capabilities.engineStack?.legacyTarget || 'Godot 4 Export'}</div>
                  </div>
                </div>
              </div>
              {(capabilities.aiProviders && capabilities.aiProviders.length > 0
                ? capabilities.aiProviders.map((p) => ({
                    id: p.id as string,
                    name: `${p.label} (${p.modelId})`,
                    ready: p.configured,
                    detail: p.configured
                      ? `Active — ${p.role}`
                      : `Not configured on server — ${p.role}`,
                  }))
                : [
                    {
                      id: 'gemini' as string,
                      name: 'Gemini AI Pipeline (gemini-4-hydrogen)',
                      ready: capabilities.geminiConfigured,
                      detail: capabilities.geminiConfigured
                        ? 'Configured via server GEMINI_API_KEY.'
                        : 'Not configured — set GEMINI_API_KEY in Settings > Secrets.',
                    },
                  ]
              )
                .concat([
                  {
                    id: 'sketchfab',
                    name: 'Sketchfab Official Download API',
                    ready: capabilities.sketchfabDownloadConfigured,
                    detail: capabilities.sketchfabDownloadConfigured
                      ? 'Configured via server SKETCHFAB_API_TOKEN.'
                      : 'Search works publicly; set SKETCHFAB_API_TOKEN on the server for authorized binary GLB downloads.',
                  },
                  {
                    id: 'database',
                    name: 'Database & Project Persistence',
                    ready: !capabilities.supabaseSchemaMissing,
                    detail:
                      capabilities.storageMode === 'supabase'
                        ? 'Connected to Supabase PostgreSQL.'
                        : capabilities.supabaseSchemaMissing
                        ? 'Supabase credentials detected, but table public.projects was not found. Run /supabase/schema.sql in Supabase SQL Editor; saving locally in .gameforge-data/ meanwhile.'
                        : 'Using local server persistence (.gameforge-data/); set SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY for Supabase.',
                  },
                ])
                .map((row) => {
                  const isLlm =
                    row.id === 'gemini' ||
                    row.id === 'llama' ||
                    row.id === 'anthropic' ||
                    row.id === 'openai' ||
                    row.id === 'kimi';
                  const testState = providerTestResults[row.id];
                  return (
                    <div key={row.name} className="p-4 flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-white">{row.name}</div>
                        <div className="text-xs text-slate-400">{row.detail}</div>
                        {testState?.message && (
                          <div
                            className={`text-xs font-mono ${
                              testState.ok ? 'text-emerald-400' : 'text-rose-300'
                            }`}
                          >
                            {testState.message}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isLlm && row.ready && (
                          <button
                            type="button"
                            disabled={testState?.testing}
                            onClick={() => {
                              const pid = row.id as AIProviderId;
                              setProviderTestResults((prev) => ({
                                ...prev,
                                [pid]: { testing: true },
                              }));
                              void testAIProvider(pid)
                                .then((res) => {
                                  setProviderTestResults((prev) => ({
                                    ...prev,
                                    [pid]: { testing: false, ok: res.ok, message: res.message },
                                  }));
                                })
                                .catch((err) => {
                                  setProviderTestResults((prev) => ({
                                    ...prev,
                                    [pid]: {
                                      testing: false,
                                      ok: false,
                                      message: (err as Error).message,
                                    },
                                  }));
                                });
                            }}
                            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-violet-600 text-xs text-white font-medium disabled:opacity-50"
                          >
                            {testState?.testing ? 'Testing...' : 'Test API'}
                          </button>
                        )}
                        <span
                          className={`text-xs font-medium shrink-0 ${
                            row.ready ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {row.ready ? 'Active' : 'Optional / Setup'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              <div className="p-4 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-white">
                    Workspace Credits ({wallet?.unlimited ? '∞ Unlimited' : wallet ? `${wallet.balance} cr` : 'Loading...'})
                  </div>
                  <div className="text-xs text-slate-400">
                    Tier: {wallet?.tier || 'Starter'} · Daily +25 free refill · Lifetime used: {wallet?.lifetimeUsed ?? 0} cr
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCreditsAlert(null);
                    setCreditsModalOpen(true);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-semibold shrink-0"
                >
                  Manage Credits
                </button>
              </div>
            </div>

            <ApiIntegrationHub
              hasActive3DProject={Boolean(activeProject && activeProject.dimension === '3d')}
              onNotice={(msg) => {
                logConsole(msg);
                showToast(msg);
              }}
              onSyncWeatherToWorld={(patch, summary) => {
                updateActiveProject((prev) => ({
                  ...prev,
                  world: {
                    ...prev.world,
                    atmosphere: { ...prev.world.atmosphere, ...patch },
                  },
                }));
                logConsole(summary);
                showToast(summary);
                setPage('editor');
              }}
            />
          </div>
        )}

        {page === 'admin' && (
          <AdminDashboardPage
            adminToken={adminToken}
            dashboard={adminDashboard}
            busyRequestId={busyRequestId}
            firebaseAdminReady={isFirestoreAdmin}
            firebaseUserEmail={firebaseUser?.email || null}
            firestoreSyncInfo={firestoreSyncInfo}
            onOpenGoogleAuth={() => setAuthModalOpen(true)}
            onLogin={async (id, password) => {
              const res = await adminLogin(id, password);
              setAdminToken(res.adminToken);
              setAdminDashboard(res.dashboard);
              await refreshAdminDashboard(res.adminToken);
              showToast(`Signed in to Admin Dashboard (${res.adminId})`);
            }}
            onLogout={() => {
              setAdminToken(null);
              setAdminDashboard(null);
            }}
            onRefresh={() => refreshAdminDashboard()}
            onGiveRequest={handleGivePurchaseRequest}
            onRejectRequest={handleRejectPurchaseRequest}
            onSendDirectCredits={async (payload) => {
              if (!adminToken) return;
              const res = await sendDirectCreditsAdmin(adminToken, payload);
              if (isFirestoreAdmin) {
                if (payload.grantUnlimited) {
                  await adminSyncUserAccountInFirestore(res.wallet.ownerId, {
                    unlimited: true,
                    tier: 'Enterprise',
                    balance: res.wallet.balance,
                    lifetimeUsed: res.wallet.lifetimeUsed,
                    lifetimeGranted: res.wallet.lifetimeGranted,
                  }).catch(() => undefined);
                } else if (payload.amount) {
                  await recordCreditGrantInFirestore({
                    grantId: res.transaction.id,
                    recipientUid: res.wallet.ownerId,
                    recipientEmail: res.wallet.email || payload.targetEmail || '',
                    amount: payload.amount,
                    reason: payload.reason,
                    grantedBy: res.dashboard.adminId,
                    requestId: '',
                  }).catch(() => undefined);
                  await adminSyncUserAccountInFirestore(res.wallet.ownerId, {
                    balance: res.wallet.balance,
                    lifetimeUsed: res.wallet.lifetimeUsed,
                    lifetimeGranted: res.wallet.lifetimeGranted,
                    tier: res.wallet.tier,
                    unlimited: res.wallet.unlimited,
                  }).catch(() => undefined);
                }
              }
              await refreshAdminDashboard(adminToken);
              await refreshCredits();
              showToast(
                payload.grantUnlimited
                  ? `Granted Unlimited Credits to ${res.wallet.displayName || res.wallet.ownerId}`
                  : `Sent +${payload.amount} credits`
              );
            }}
            onDeductCredits={async (payload) => {
              if (!adminToken) {
                throw new Error('Admin session expired. Please sign in again.');
              }
              const res = await deductCreditsAdmin(adminToken, payload);
              if (isFirestoreAdmin) {
                await adminSyncUserAccountInFirestore(res.wallet.ownerId, {
                  unlimited: res.wallet.unlimited,
                  tier: res.wallet.tier,
                  balance: res.wallet.balance,
                  lifetimeUsed: res.wallet.lifetimeUsed,
                  lifetimeGranted: res.wallet.lifetimeGranted,
                }).catch(() => undefined);
              }
              await refreshAdminDashboard(adminToken);
              await refreshCredits();
              showToast(
                payload.revokeUnlimited && res.deducted === 0
                  ? `Revoked Unlimited Credits for ${res.wallet.displayName || res.wallet.ownerId}`
                  : `Deducted -${res.deducted} credits from ${res.wallet.displayName || res.wallet.ownerId}`
              );
              return { deducted: res.deducted, wallet: res.wallet };
            }}
            onSuspendUser={async ({ ownerId, suspendedUntil, reason }) => {
              if (!adminToken) return;
              const res = await suspendUserAccountAdmin(adminToken, ownerId, {
                suspendedUntil,
                reason,
              });
              if (isFirestoreAdmin) {
                await adminSyncUserAccountInFirestore(ownerId, {
                  suspended: true,
                  suspendedUntil: res.wallet.suspendedUntil || '',
                  suspensionReason: res.wallet.suspensionReason || 'Suspended by Admin',
                }).catch(() => undefined);
              }
              await refreshAdminDashboard(adminToken);
              await refreshCredits();
              showToast('Player account suspended');
            }}
            onRestoreUser={async (ownerId) => {
              if (!adminToken) return;
              const res = await restoreUserAccountAdmin(adminToken, ownerId);
              if (isFirestoreAdmin) {
                await adminSyncUserAccountInFirestore(ownerId, {
                  suspended: false,
                  suspendedUntil: '',
                  suspensionReason: '',
                }).catch(() => undefined);
              }
              await refreshAdminDashboard(adminToken);
              await refreshCredits();
              showToast('Player account restored');
            }}
            onDeleteUser={async (ownerId) => {
              if (!adminToken) return;
              await deleteUserAccountAdmin(adminToken, ownerId);
              if (isFirestoreAdmin) {
                await adminDeleteUserInFirestore(ownerId).catch(() => undefined);
              }
              await refreshAdminDashboard(adminToken);
              await refreshCredits();
              showToast('Player account deleted');
            }}
          />
        )}

        {page === 'editor' && !activeProject && (
          <div className="h-full flex items-center justify-center p-6 bg-[#060911]">
            {activeJob && activeJob.status === 'running' ? (
              <div className="w-full max-w-md rounded-xl bg-[#0b1120] border border-slate-800 p-5 shadow-2xl">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-white">Forging Game World</h3>
                  <span className="font-mono text-xs text-sky-400 tabular-nums">{activeJob.progress}%</span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mb-4">
                  <div
                    className="h-full bg-gradient-to-r from-violet-500 to-sky-400 transition-all duration-300"
                    style={{ width: `${activeJob.progress}%` }}
                  />
                </div>
                <div className="space-y-2">
                  {activeJob.stages.map((st) => (
                    <div key={st.stage} className="flex items-center justify-between text-xs">
                      <span className={st.status === 'completed' ? 'text-emerald-400' : st.status === 'running' ? 'text-white font-medium' : 'text-slate-500'}>
                        {st.label}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {st.status === 'completed' ? 'Done' : st.status === 'running' ? 'Running' : 'Queued'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-center space-y-3">
                <div className="text-sm text-slate-300">Loading workspace project...</div>
                {templates[0] && (
                  <button
                    type="button"
                    onClick={() => setActiveProject(templates[0])}
                    className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
                  >
                    Load Starter World
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {page === 'editor' && activeProject && (
          <div className="h-full flex flex-col">
            {/* Mobile Permanently Accessible Prompt Strip (< lg) */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleGenerateGame();
              }}
              className="lg:hidden shrink-0 flex items-center gap-2 px-3 py-2 bg-[#0a101d] border-b border-slate-800"
            >
              <input
                type="text"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe a game or modification..."
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
              />
              <button
                type="submit"
                disabled={Boolean(activeJob && activeJob.status === 'running')}
                className="px-3 py-2 rounded-lg bg-violet-600 text-white text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Forge</span>
              </button>
            </form>

            {/* Desktop 3-Column IDE + Bottom Drawer */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
              {/* Left Panel (Desktop) */}
              <aside className="hidden lg:block w-72 shrink-0 h-full overflow-hidden">
                <LeftPanel
                  prompt={prompt}
                  onPromptChange={setPrompt}
                  dimensionHint={dimensionHint}
                  onDimensionHintChange={setDimensionHint}
                  modelTier={modelTier}
                  onModelTierChange={setModelTier}
                  aiProvider={aiProvider}
                  onAiProviderChange={setAiProvider}
                  aiProviders={capabilities.aiProviders}
                  isGenerating={Boolean(activeJob && activeJob.status === 'running')}
                  onGenerate={() => void handleGenerateGame()}
                  projects={projects}
                  templates={templates}
                  activeProjectId={activeProject.id}
                  onSelectProject={(proj) => {
                    setActiveProject(proj);
                    setSelectedObjectId(null);
                    logConsole(`Switched active project to "${proj.title}".`);
                    void maybeHydrateProject(proj, capabilities.sketchfabDownloadConfigured);
                  }}
                  onDeleteProject={(id) =>
                    void deleteProjectFromServer(id).then(() =>
                      setProjects((prev) => prev.filter((p) => p.id !== id))
                    )
                  }
                  onInsertAssetToScene={handleInsertAssetToScene}
                  onWalletUpdate={setWallet}
                  onInsufficientCredits={openCreditsWithAlert}
                  onExportZip={() => void handleExportZip()}
                  onNewBlankProject={(dim) => void handleNewBlankProject(dim)}
                />
              </aside>

              {/* Center Viewport + Bottom Code/Console Drawer */}
              <div className="flex-1 min-w-0 flex flex-col h-full">
                {/* Desktop & Active Mobile Viewport */}
                <div
                  className={`flex-1 min-h-0 relative ${
                    mobilePane !== 'viewport' ? 'hidden lg:block' : 'block'
                  }`}
                >
                  <GameViewport
                    project={activeProject}
                    activeJob={activeJob}
                    selectedObjectId={selectedObjectId}
                    onSelectObject={setSelectedObjectId}
                    onUpdateObjectTransform={(id, pos, rot, scale) => {
                      updateActiveProject((prev) => ({
                        ...prev,
                        world: {
                          ...prev.world,
                          objects: prev.world.objects.map((o) =>
                            o.id === id ? { ...o, position: pos, rotation: rot, scale } : o
                          ),
                        },
                      }));
                    }}
                    onChangeCameraMode={(mode: CameraMode) =>
                      updateActiveProject((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, cameraMode: mode },
                      }))
                    }
                    onToggleAudio={(enabled) =>
                      updateActiveProject((prev) => ({
                        ...prev,
                        settings: { ...prev.settings, audioEnabled: enabled },
                      }))
                    }
                    onRuntimeError={(msg) => {
                      logConsole(`Runtime error: ${msg}`);
                      setBannerError(msg);
                    }}
                    onAssetStatus={setLiveAssetStatuses}
                  />
                </div>

                {/* Desktop Collapsible Bottom Panel */}
                <div className="hidden lg:flex flex-col shrink-0">
                  <div className="flex items-center justify-between px-3 py-1 bg-[#0a101d] border-t border-slate-800 text-[11px] text-slate-400">
                    <button
                      type="button"
                      onClick={() => setShowBottomDrawer((s) => !s)}
                      className="hover:text-white font-medium"
                    >
                      {showBottomDrawer ? 'Hide Code & Diagnostics' : 'Show Code & Diagnostics'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void saveProjectToServer(activeProject).then(() =>
                          logConsole('Saved project manually.')
                        )
                      }
                      className="flex items-center gap-1 text-sky-400 hover:text-sky-300"
                    >
                      <Save className="w-3 h-3" />
                      <span>Save Project</span>
                    </button>
                  </div>
                  {showBottomDrawer && (
                    <div className="h-64">
                      <CodeWorkspace
                        files={activeProject.files}
                        diagnostics={activeProject.diagnostics}
                        consoleLogs={consoleLogs}
                        assetLoadSummary={
                          liveAssetStatuses.length > 0
                            ? liveAssetStatuses
                            : activeProject.world.objects
                                .slice(0, 25)
                                .map(
                                  (o) =>
                                    `${o.name} [${o.category}] — ${o.assetRef?.provider || 'procedural'} (${o.assetRef?.loadedStatus || 'procedural_ready'})`
                                )
                        }
                        onSaveFiles={(nextFiles: ProjectFile[]) =>
                          updateActiveProject((prev) => ({ ...prev, files: nextFiles }))
                        }
                        onRunDiagnostics={async () => {
                          await saveProjectToServer(activeProject);
                          const res = await runProjectDiagnostics(activeProject.id);
                          updateActiveProject(
                            (prev) => ({ ...prev, diagnostics: res.diagnostics }),
                            false
                          );
                          logConsole(
                            `Diagnostics check finished: ${res.passed ? 'PASSED' : 'ERRORS FOUND'}`
                          );
                        }}
                        onRepairError={async (errMsg, filePath) => {
                          try {
                            await saveProjectToServer(activeProject);
                            const { project: repaired, repair, wallet: nextWallet } = await repairProjectCode(
                              activeProject.id,
                              errMsg,
                              filePath,
                              aiProvider,
                              'coding'
                            );
                            if (nextWallet) setWallet(nextWallet);
                            setActiveProject(repaired);
                            logConsole(`AI Repair: ${repair.diagnosis}`);
                          } catch (err) {
                            if (err instanceof ApiRequestError && err.status === 402) {
                              openCreditsWithAlert(err.message);
                            } else {
                              setBannerError((err as Error).message);
                            }
                            void refreshCredits();
                          }
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* Mobile Alternative Panes (AI/Scene, Code, Assets) */}
                {mobilePane === 'ai' && (
                  <div className="lg:hidden flex-1 min-h-0 overflow-hidden">
                    <RightInspector
                      project={activeProject}
                      selectedObjectId={selectedObjectId}
                      aiChatHistory={aiChatHistory}
                      isModifying={isModifying}
                      aiProvider={aiProvider}
                      modelTier={modelTier}
                      onSendModification={handleSendModification}
                      onSelectObject={setSelectedObjectId}
                      onAddQuickObject={handleAddQuickObject}
                      onUpdateObject={(updated) =>
                        updateActiveProject((prev) => ({
                          ...prev,
                          world: {
                            ...prev.world,
                            objects: prev.world.objects.map((o) =>
                              o.id === updated.id ? updated : o
                            ),
                          },
                        }))
                      }
                      onDuplicateObject={(id) =>
                        updateActiveProject((prev) => {
                          const src = prev.world.objects.find((o) => o.id === id);
                          if (!src) return prev;
                          const copy: SceneObjectSpec = {
                            ...src,
                            id: `${src.id}_copy_${Date.now().toString(36)}`,
                            name: `${src.name} Copy`,
                            position: { ...src.position, x: src.position.x + 6 },
                          };
                          return {
                            ...prev,
                            world: { ...prev.world, objects: [...prev.world.objects, copy] },
                          };
                        })
                      }
                      onDeleteObject={(id) =>
                        updateActiveProject((prev) => ({
                          ...prev,
                          world: {
                            ...prev.world,
                            objects: prev.world.objects.filter((o) => o.id !== id),
                          },
                        }))
                      }
                      onUpdateAtmosphere={(patch: Partial<GameWorldData['atmosphere']>) =>
                        updateActiveProject((prev) => ({
                          ...prev,
                          world: {
                            ...prev.world,
                            atmosphere: { ...prev.world.atmosphere, ...patch },
                          },
                        }))
                      }
                      onUpdateTerrain={(patch: Partial<GameWorldData['terrain']>) =>
                        updateActiveProject((prev) => ({
                          ...prev,
                          world: {
                            ...prev.world,
                            terrain: { ...prev.world.terrain, ...patch },
                          },
                        }))
                      }
                      onUpdateSettings={(patch: Partial<GameSettings>) =>
                        updateActiveProject((prev) => ({
                          ...prev,
                          settings: { ...prev.settings, ...patch },
                        }))
                      }
                      onUpdateTraffic={(count) =>
                        updateActiveProject((prev) => ({
                          ...prev,
                          world: { ...prev.world, trafficCount: count },
                        }))
                      }
                      onRestoreVersion={async (verId) => {
                        const restored = await restoreProjectVersion(activeProject.id, verId);
                        setActiveProject(restored);
                      }}
                      onOpenApiIntegrations={() => setPage('settings')}
                    />
                  </div>
                )}

                {mobilePane === 'code' && (
                  <div className="lg:hidden flex-1 min-h-0 overflow-hidden">
                    <CodeWorkspace
                      files={activeProject.files}
                      diagnostics={activeProject.diagnostics}
                      consoleLogs={consoleLogs}
                      assetLoadSummary={
                        liveAssetStatuses.length > 0
                          ? liveAssetStatuses
                          : activeProject.world.objects.map(
                              (o) =>
                                `${o.name} [${o.category}] — ${o.assetRef?.provider || 'procedural'} (${o.assetRef?.loadedStatus || 'procedural_ready'})`
                            )
                      }
                      onSaveFiles={(nextFiles) =>
                        updateActiveProject((prev) => ({ ...prev, files: nextFiles }))
                      }
                      onRunDiagnostics={async () => {
                        await saveProjectToServer(activeProject);
                        const res = await runProjectDiagnostics(activeProject.id);
                        updateActiveProject(
                          (prev) => ({ ...prev, diagnostics: res.diagnostics }),
                          false
                        );
                      }}
                      onRepairError={async (errMsg, filePath) => {
                        try {
                          const { project: repaired, wallet: nextWallet } = await repairProjectCode(
                            activeProject.id,
                            errMsg,
                            filePath,
                            aiProvider,
                            'coding'
                          );
                          if (nextWallet) setWallet(nextWallet);
                          setActiveProject(repaired);
                        } catch (err) {
                          if (err instanceof ApiRequestError && err.status === 402) {
                            openCreditsWithAlert(err.message);
                          } else {
                            setBannerError((err as Error).message);
                          }
                          void refreshCredits();
                        }
                      }}
                    />
                  </div>
                )}

                {mobilePane === 'assets' && (
                  <div className="lg:hidden flex-1 min-h-0 overflow-y-auto p-3">
                    <AssetBrowser
                      onInsertAssetToScene={handleInsertAssetToScene}
                      onWalletUpdate={setWallet}
                      onInsufficientCredits={openCreditsWithAlert}
                      compact
                    />
                  </div>
                )}
              </div>

              {/* Right Panel (Desktop) */}
              <aside className="hidden lg:block w-80 shrink-0 h-full overflow-hidden">
                <RightInspector
                  project={activeProject}
                  selectedObjectId={selectedObjectId}
                  aiChatHistory={aiChatHistory}
                  isModifying={isModifying}
                  aiProvider={aiProvider}
                  modelTier={modelTier}
                  onSendModification={handleSendModification}
                  onSelectObject={setSelectedObjectId}
                  onAddQuickObject={handleAddQuickObject}
                  onUpdateObject={(updated) =>
                    updateActiveProject((prev) => ({
                      ...prev,
                      world: {
                        ...prev.world,
                        objects: prev.world.objects.map((o) =>
                          o.id === updated.id ? updated : o
                        ),
                      },
                    }))
                  }
                  onDuplicateObject={(id) =>
                    updateActiveProject((prev) => {
                      const src = prev.world.objects.find((o) => o.id === id);
                      if (!src) return prev;
                      const copy: SceneObjectSpec = {
                        ...src,
                        id: `${src.id}_copy_${Date.now().toString(36)}`,
                        name: `${src.name} Copy`,
                        position: { ...src.position, x: src.position.x + 6 },
                      };
                      return {
                        ...prev,
                        world: { ...prev.world, objects: [...prev.world.objects, copy] },
                      };
                    })
                  }
                  onDeleteObject={(id) => {
                    if (selectedObjectId === id) setSelectedObjectId(null);
                    updateActiveProject((prev) => ({
                      ...prev,
                      world: {
                        ...prev.world,
                        objects: prev.world.objects.filter((o) => o.id !== id),
                      },
                    }));
                  }}
                  onUpdateAtmosphere={(patch: Partial<GameWorldData['atmosphere']>) =>
                    updateActiveProject((prev) => ({
                      ...prev,
                      world: {
                        ...prev.world,
                        atmosphere: { ...prev.world.atmosphere, ...patch },
                      },
                    }))
                  }
                  onUpdateTerrain={(patch: Partial<GameWorldData['terrain']>) =>
                    updateActiveProject((prev) => ({
                      ...prev,
                      world: {
                        ...prev.world,
                        terrain: { ...prev.world.terrain, ...patch },
                      },
                    }))
                  }
                  onUpdateSettings={(patch: Partial<GameSettings>) =>
                    updateActiveProject((prev) => ({
                      ...prev,
                      settings: { ...prev.settings, ...patch },
                    }))
                  }
                  onUpdateTraffic={(count) =>
                    updateActiveProject((prev) => ({
                      ...prev,
                      world: { ...prev.world, trafficCount: count },
                    }))
                  }
                  onRestoreVersion={async (verId) => {
                    const restored = await restoreProjectVersion(activeProject.id, verId);
                    setActiveProject(restored);
                    logConsole('Restored previous project snapshot.');
                  }}
                  onOpenApiIntegrations={() => setPage('settings')}
                />
              </aside>
            </div>

            {/* Mobile Editor Bottom Tab Bar (< lg) */}
            <nav className="lg:hidden shrink-0 grid grid-cols-4 border-t border-slate-800 bg-[#080d18]">
              {(
                [
                  { id: 'viewport', label: 'Preview', icon: Gamepad2 },
                  { id: 'ai', label: 'Scene / Aura', icon: Layers },
                  { id: 'code', label: 'Code', icon: Code2 },
                  { id: 'assets', label: 'Assets', icon: Box },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMobilePane(t.id)}
                    className={`py-2 flex flex-col items-center gap-0.5 text-[10px] font-medium ${
                      mobilePane === t.id ? 'text-violet-400' : 'text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        )}
      </main>

      <CreditsModal
        open={creditsModalOpen}
        wallet={wallet}
        userProfile={userProfile}
        costs={creditCosts}
        packs={creditPacks}
        requests={creditRequests}
        firebaseUser={firebaseUser}
        alertMessage={creditsAlert}
        onClose={() => {
          setCreditsModalOpen(false);
          setCreditsAlert(null);
        }}
        onClaimDaily={async () => {
          const res = await claimDailyCredits();
          setWallet(res.wallet);
          setCreditsAlert(null);
          showToast(`Claimed +${res.added} daily credits`);
        }}
        onSaveUserProfile={handleSaveUserProfile}
        onRequestPack={async (
          packId,
          requesterName,
          requesterEmail,
          note,
          requesterPhone,
          paymentRef,
          customCredits
        ) => {
          const reqId = `creq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const res = await requestCreditPack({
            packId,
            customCredits,
            requesterName,
            requesterEmail: requesterEmail || undefined,
            requesterPhone: requesterPhone || undefined,
            paymentRef: paymentRef || undefined,
            note,
            requestId: reqId,
          });
          if (res.profile) setUserProfile(res.profile);
          const packSpec: CreditPackSpec =
            creditPacks.find((p) => p.id === packId) || {
              id: packId,
              label: res.request.packLabel,
              credits: res.request.credits,
              priceInr:
                res.request.amountInr ??
                Math.round(res.request.credits * (creditCosts?.pricePerCreditInr ?? 0.2) * 100) / 100,
              tierGrant: res.request.credits >= 1500 ? 'Enterprise' : res.request.credits >= 500 ? 'Studio Pro' : 'Starter',
              description: `${res.request.credits} credits`,
            };
          if (firebaseUser?.emailVerified) {
            await createCreditRequestInFirestore({
              requestId: res.request.id,
              user: firebaseUser,
              requesterName,
              requesterPhone,
              paymentRef,
              pack: packSpec,
              note,
            }).catch(() => undefined);
          }
          await refreshCredits();
          if (adminToken) {
            void refreshAdminDashboard(adminToken);
          }
          setCreditsAlert(null);
          showToast(
            `Request submitted! Credits will come in 24 hours (+${res.request.credits.toLocaleString()} cr · ₹${(res.request.amountInr ?? Math.round(res.request.credits * (creditCosts?.pricePerCreditInr ?? 0.2) * 100) / 100).toLocaleString()})`
          );
        }}
      />

      <AuthModal
        open={authModalOpen}
        user={firebaseUser}
        wallet={wallet}
        userProfile={userProfile}
        onClose={() => setAuthModalOpen(false)}
        onGoogleSignIn={async () => {
          await signInWithGooglePopup();
        }}
        onSignOut={async () => {
          await signOutFirebase();
          setAdminToken(null);
          setAdminDashboard(null);
        }}
        onSaveUserProfile={handleSaveUserProfile}
        onUnlockUnlimited={async (password) => {
          const res = await unlockUnlimitedCreditsWithPassword(password);
          setWallet(res.wallet);
          setAdminToken(res.adminToken);
          if (firebaseUser?.emailVerified) {
            await syncUserProfileToFirestore(firebaseUser, res.wallet).catch(() => undefined);
          }
          await refreshAdminDashboard(res.adminToken);
          showToast('Unlimited Credits & Owner Admin unlocked!');
        }}
        onOpenAdminDashboard={() => setPage('admin')}
      />

      {/* Global Live Admin Credit Purchase Request Popup */}
      {activePopupRequest && (
        <div className="fixed bottom-4 right-4 z-50 w-full max-w-sm rounded-2xl bg-[#0b1120] border border-amber-500/60 shadow-2xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center shrink-0">
                <BellRing className="w-4 h-4 text-amber-400 animate-pulse" />
              </div>
              <div>
                <div className="text-xs font-bold text-amber-300 uppercase tracking-wide">
                  Credit Purchase Request
                </div>
                <div className="text-sm font-semibold text-white">
                  {activePopupRequest.requesterName} wants +{activePopupRequest.credits.toLocaleString()} credits
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setDismissedPopupIds((prev) => ({ ...prev, [activePopupRequest.id]: true }))
              }
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
              title="Dismiss popup"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="rounded-lg bg-[#060911] border border-slate-800 px-3 py-2 text-xs text-slate-300 space-y-0.5">
            <div>
              <span className="text-slate-400">Pack:</span> {activePopupRequest.packLabel} ·{' '}
              <span className="text-emerald-400 font-semibold">
                ₹{(activePopupRequest.amountInr ?? Math.round(activePopupRequest.credits * (creditCosts?.pricePerCreditInr ?? 0.2) * 100) / 100).toLocaleString()}
              </span>
            </div>
            {activePopupRequest.requesterEmail && (
              <div className="truncate">
                <span className="text-slate-400">Email:</span> {activePopupRequest.requesterEmail}
              </div>
            )}
            {activePopupRequest.requesterPhone && (
              <div className="truncate">
                <span className="text-slate-400">Phone:</span> {activePopupRequest.requesterPhone}
              </div>
            )}
            {activePopupRequest.paymentRef && (
              <div className="truncate">
                <span className="text-slate-400">UTR / Ref:</span> {activePopupRequest.paymentRef}
              </div>
            )}
            {activePopupRequest.note && (
              <div className="truncate">
                <span className="text-slate-400">Note:</span> &ldquo;{activePopupRequest.note}&rdquo;
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyRequestId === activePopupRequest.id}
              onClick={() => void handleGivePurchaseRequest(activePopupRequest)}
              className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Give +{activePopupRequest.credits} cr</span>
            </button>
            <button
              type="button"
              disabled={busyRequestId === activePopupRequest.id}
              onClick={() => void handleRejectPurchaseRequest(activePopupRequest)}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-rose-950 text-slate-300 hover:text-rose-200 text-xs font-medium flex items-center gap-1"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Decline</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
