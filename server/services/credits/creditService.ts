import type {
  AIModelTier,
  AdminDashboardPayload,
  CreditActionId,
  CreditCostSchedule,
  CreditPackSpec,
  CreditPurchaseRequest,
  CreditTransaction,
  CreditWallet,
  UserProfileRecord,
} from '../../../src/types/game.ts';
import {
  deleteCreditWalletRecord,
  deletePurchaseRequestsByUser,
  deleteUserProfileRecord,
  getCreditRequestById,
  listAllCreditWallets,
  listAllProjectsRaw,
  listAllUserProfiles,
  listCreditRequests,
  loadCreditWalletRecord,
  loadUserProfileRecord,
  saveCreditRequest,
  saveCreditWalletRecord,
  saveUserProfileRecord,
} from '../../database/store.ts';

export const STARTER_CREDIT_BALANCE = 20;
export const DAILY_REFILL_AMOUNT = 25;
export const PRICE_PER_CREDIT_INR = 0.2;
export const MIN_PURCHASE_CREDITS = 10;
export const MAX_PURCHASE_CREDITS = 50000;
export const CREDITS_PER_DEVELOPMENT = 5;
const MAX_LEDGER_ENTRIES = 60;

export function computeCreditPriceInr(credits: number): number {
  return Math.round(credits * PRICE_PER_CREDIT_INR * 100) / 100;
}

export const CREDIT_COST_SCHEDULE: CreditCostSchedule = {
  generateGame: {
    fast: 3,
    balanced: 5,
    coding: 5,
    reasoning: 8,
  },
  generatePlan: 2,
  modifyScene: {
    fast: 1,
    balanced: 2,
    coding: 2,
    reasoning: 3,
  },
  repairCode: 2,
  importSketchfab: 1,
  dailyRefill: DAILY_REFILL_AMOUNT,
  pricePerCreditInr: PRICE_PER_CREDIT_INR,
  minPurchaseCredits: MIN_PURCHASE_CREDITS,
  maxPurchaseCredits: MAX_PURCHASE_CREDITS,
  creditsPerDevelopment: CREDITS_PER_DEVELOPMENT,
};

export const CREDIT_PACKS: CreditPackSpec[] = [
  {
    id: 'pack_100',
    label: 'Indie Booster',
    credits: 100,
    priceInr: computeCreditPriceInr(100),
    tierGrant: 'Starter',
    description: '100 credits (~20 game developments at 5 cr/dev).',
  },
  {
    id: 'pack_500',
    label: 'Studio Pro Pack',
    credits: 500,
    priceInr: computeCreditPriceInr(500),
    tierGrant: 'Studio Pro',
    description: '500 credits (~100 developments) + Studio Pro tier.',
  },
  {
    id: 'pack_1500',
    label: 'Enterprise Forge',
    credits: 1500,
    priceInr: computeCreditPriceInr(1500),
    tierGrant: 'Enterprise',
    description: '1,500 credits (~300 developments) + Enterprise tier.',
  },
];

export class InsufficientCreditsError extends Error {
  readonly statusCode = 402;
  readonly required: number;
  readonly balance: number;

  constructor(required: number, balance: number, actionLabel: string) {
    super(
      `Insufficient credits for ${actionLabel}: requires ${required} credits, but wallet has ${balance}. Claim your daily refill or request a credit pack.`
    );
    this.name = 'InsufficientCreditsError';
    this.required = required;
    this.balance = balance;
  }
}

export class AccountSuspendedError extends Error {
  readonly statusCode = 403;
  readonly suspendedUntil?: string;
  readonly reason?: string;

  constructor(suspendedUntil?: string, reason?: string) {
    const untilLabel = suspendedUntil
      ? ` until ${new Date(suspendedUntil).toLocaleString()}`
      : '';
    const reasonLabel = reason ? ` Reason: ${reason}` : '';
    super(`Your account is suspended${untilLabel}.${reasonLabel}`);
    this.name = 'AccountSuspendedError';
    this.suspendedUntil = suspendedUntil;
    this.reason = reason;
  }
}

// Per-owner promise lock so concurrent requests cannot race into negative balances
const walletLocks = new Map<string, Promise<unknown>>();

function withWalletLock<T>(ownerId: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = walletLocks.get(ownerId) || Promise.resolve();
  const next = prev.then(
    () => fn(),
    () => fn()
  );
  walletLocks.set(ownerId, next);
  return next;
}

function getTodayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeSuspensionDate(raw?: string): string | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed) return undefined;
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T23:59:59.999Z`
    : trimmed;
  const parsed = new Date(candidate);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid suspension date. Please pick a valid calendar date.');
  }
  return parsed.toISOString();
}

function clearExpiredSuspensionIfNeeded(wallet: CreditWallet): CreditWallet {
  if (!wallet.suspended) return wallet;
  if (wallet.suspendedUntil) {
    const untilMs = new Date(wallet.suspendedUntil).getTime();
    if (!Number.isNaN(untilMs) && Date.now() >= untilMs) {
      return saveCreditWalletRecord({
        ...wallet,
        suspended: false,
        suspendedUntil: undefined,
        suspensionReason: undefined,
        suspendedBy: undefined,
        suspendedAt: undefined,
        updatedAt: new Date().toISOString(),
      });
    }
  }
  return wallet;
}

function ensureWallet(
  ownerId = 'workspace-user',
  profile?: { displayName?: string; email?: string }
): CreditWallet {
  const existing = loadCreditWalletRecord(ownerId);
  if (existing) {
    const activeChecked = clearExpiredSuspensionIfNeeded(existing);
    if (
      profile &&
      ((profile.displayName && activeChecked.displayName !== profile.displayName) ||
        (profile.email && activeChecked.email !== profile.email))
    ) {
      return saveCreditWalletRecord({
        ...activeChecked,
        displayName: profile.displayName || activeChecked.displayName,
        email: profile.email || activeChecked.email,
        updatedAt: new Date().toISOString(),
      });
    }
    return activeChecked;
  }
  const now = new Date().toISOString();
  const initialTx: CreditTransaction = {
    id: `tx_init_${Date.now()}`,
    ownerId,
    type: 'credit',
    action: 'starter_grant',
    amount: STARTER_CREDIT_BALANCE,
    balanceAfter: STARTER_CREDIT_BALANCE,
    description: 'Welcome grant — Aura AI Starter Credits',
    createdAt: now,
  };
  const fresh: CreditWallet = {
    ownerId,
    displayName: profile?.displayName || (ownerId === 'workspace-user' ? 'Workspace Guest' : 'Creator'),
    email: profile?.email || '',
    unlimited: false,
    balance: STARTER_CREDIT_BALANCE,
    tier: 'Starter',
    dailyRefillAmount: DAILY_REFILL_AMOUNT,
    lastDailyRefillDate: '',
    lifetimeUsed: 0,
    lifetimeGranted: STARTER_CREDIT_BALANCE,
    transactions: [initialTx],
    updatedAt: now,
  };
  return saveCreditWalletRecord(fresh);
}

export function getGenerationCreditCost(modelTier: AIModelTier = 'balanced'): number {
  return CREDIT_COST_SCHEDULE.generateGame[modelTier] ?? CREDIT_COST_SCHEDULE.generateGame.balanced;
}

export function getModifyCreditCost(modelTier: AIModelTier = 'balanced'): number {
  return CREDIT_COST_SCHEDULE.modifyScene[modelTier] ?? CREDIT_COST_SCHEDULE.modifyScene.balanced;
}

export async function getCreditWallet(
  ownerId = 'workspace-user',
  profile?: { displayName?: string; email?: string }
): Promise<CreditWallet> {
  return withWalletLock(ownerId, () => ensureWallet(ownerId, profile));
}

export async function unlockUnlimitedCredits(
  ownerId: string,
  email: string,
  displayName?: string
): Promise<CreditWallet> {
  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId, { email, displayName });
    const now = new Date().toISOString();
    if (wallet.unlimited) {
      return saveCreditWalletRecord({
        ...wallet,
        email: email || wallet.email,
        displayName: displayName || wallet.displayName,
        tier: 'Enterprise',
        updatedAt: now,
      });
    }
    const tx: CreditTransaction = {
      id: `tx_unl_${Date.now()}`,
      ownerId,
      type: 'credit',
      action: 'unlimited_unlock',
      amount: 0,
      balanceAfter: wallet.balance,
      description: `Unlimited Credits unlocked for owner (${email})`,
      createdAt: now,
    };
    const updated: CreditWallet = {
      ...wallet,
      email: email || wallet.email,
      displayName: displayName || wallet.displayName,
      unlimited: true,
      tier: 'Enterprise',
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now,
    };
    return saveCreditWalletRecord(updated);
  });
}

export function assertAccountActive(ownerId = 'workspace-user'): CreditWallet {
  const wallet = ensureWallet(ownerId);
  if (wallet.suspended) {
    throw new AccountSuspendedError(wallet.suspendedUntil, wallet.suspensionReason);
  }
  return wallet;
}

export async function consumeCredits(params: {
  ownerId?: string;
  amount: number;
  action: CreditActionId;
  description: string;
  projectId?: string;
  provider?: string;
}): Promise<{ wallet: CreditWallet; transaction: CreditTransaction }> {
  const ownerId = params.ownerId || 'workspace-user';
  const cost = Math.max(0, Math.floor(params.amount));

  return withWalletLock(ownerId, () => {
    const wallet = assertAccountActive(ownerId);
    const now = new Date().toISOString();

    if (wallet.unlimited) {
      const tx: CreditTransaction = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId,
        type: 'debit',
        action: params.action,
        amount: 0,
        balanceAfter: wallet.balance,
        description: `[Unlimited] ${params.description}`,
        projectId: params.projectId,
        provider: params.provider,
        createdAt: now,
      };
      const updated: CreditWallet = {
        ...wallet,
        transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
        updatedAt: now,
      };
      saveCreditWalletRecord(updated);
      return { wallet: updated, transaction: tx };
    }

    if (wallet.balance < cost) {
      throw new InsufficientCreditsError(cost, wallet.balance, params.description);
    }

    const nextBalance = wallet.balance - cost;
    const tx: CreditTransaction = {
      id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      type: 'debit',
      action: params.action,
      amount: cost,
      balanceAfter: nextBalance,
      description: params.description,
      projectId: params.projectId,
      provider: params.provider,
      createdAt: now,
    };

    const updated: CreditWallet = {
      ...wallet,
      balance: nextBalance,
      lifetimeUsed: wallet.lifetimeUsed + cost,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now,
    };
    saveCreditWalletRecord(updated);
    return { wallet: updated, transaction: tx };
  });
}

export async function refundCredits(params: {
  ownerId?: string;
  amount: number;
  description: string;
  projectId?: string;
  provider?: string;
}): Promise<CreditWallet> {
  const ownerId = params.ownerId || 'workspace-user';
  const amount = Math.max(0, Math.floor(params.amount));
  if (amount === 0) return getCreditWallet(ownerId);

  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId);
    if (wallet.unlimited) {
      return wallet;
    }
    const now = new Date().toISOString();
    const nextBalance = wallet.balance + amount;
    const tx: CreditTransaction = {
      id: `tx_ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      type: 'credit',
      action: 'refund',
      amount,
      balanceAfter: nextBalance,
      description: `Refund: ${params.description}`,
      projectId: params.projectId,
      provider: params.provider,
      createdAt: now,
    };
    const updated: CreditWallet = {
      ...wallet,
      balance: nextBalance,
      lifetimeUsed: Math.max(0, wallet.lifetimeUsed - amount),
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now,
    };
    return saveCreditWalletRecord(updated);
  });
}

export async function claimDailyRefill(ownerId = 'workspace-user'): Promise<{
  wallet: CreditWallet;
  added: number;
}> {
  return withWalletLock(ownerId, () => {
    const wallet = assertAccountActive(ownerId);
    const today = getTodayUtcDate();
    if (wallet.lastDailyRefillDate === today) {
      throw new Error('Daily credit refill already claimed today. Next refill opens at 00:00 UTC.');
    }

    const now = new Date().toISOString();
    const added = DAILY_REFILL_AMOUNT;
    const nextBalance = wallet.balance + added;
    const tx: CreditTransaction = {
      id: `tx_daily_${Date.now()}`,
      ownerId,
      type: 'credit',
      action: 'daily_refill',
      amount: added,
      balanceAfter: nextBalance,
      description: `Daily free workspace refill (+${added} credits)`,
      createdAt: now,
    };

    const updated: CreditWallet = {
      ...wallet,
      balance: nextBalance,
      lastDailyRefillDate: today,
      lifetimeGranted: wallet.lifetimeGranted + added,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now,
    };
    saveCreditWalletRecord(updated);
    return { wallet: updated, added };
  });
}

export async function grantCustomCredits(
  credits: number,
  ownerId = 'workspace-user',
  options?: {
    action?: CreditActionId;
    description?: string;
    displayName?: string;
    email?: string;
    tierGrant?: CreditWallet['tier'];
  }
): Promise<CreditWallet> {
  const safeCredits = Math.max(1, Math.min(MAX_PURCHASE_CREDITS, Math.floor(credits)));
  const inferredTier: CreditWallet['tier'] =
    options?.tierGrant ||
    (safeCredits >= 1500 ? 'Enterprise' : safeCredits >= 500 ? 'Studio Pro' : 'Starter');

  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId, {
      displayName: options?.displayName,
      email: options?.email,
    });
    const now = new Date().toISOString();
    const nextBalance = wallet.balance + safeCredits;
    const tierRank: Record<CreditWallet['tier'], number> = {
      Starter: 1,
      'Studio Pro': 2,
      Enterprise: 3,
    };
    const nextTier =
      tierRank[inferredTier] > tierRank[wallet.tier] ? inferredTier : wallet.tier;

    const tx: CreditTransaction = {
      id: `tx_pack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      type: 'credit',
      action: options?.action || 'topup_bundle',
      amount: safeCredits,
      balanceAfter: nextBalance,
      description:
        options?.description ||
        `Workspace Credit Purchase (+${safeCredits.toLocaleString()} credits)`,
      createdAt: now,
    };

    const updated: CreditWallet = {
      ...wallet,
      balance: nextBalance,
      tier: nextTier,
      lifetimeGranted: wallet.lifetimeGranted + safeCredits,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now,
    };
    return saveCreditWalletRecord(updated);
  });
}

export async function grantCreditPack(
  packId: CreditPackSpec['id'],
  ownerId = 'workspace-user',
  options?: {
    action?: CreditActionId;
    description?: string;
    displayName?: string;
    email?: string;
    customCredits?: number;
  }
): Promise<{ wallet: CreditWallet; pack: CreditPackSpec }> {
  if (packId === 'custom') {
    const qty = Math.max(
      MIN_PURCHASE_CREDITS,
      Math.min(MAX_PURCHASE_CREDITS, Math.floor(options?.customCredits || 0))
    );
    const tierGrant: CreditWallet['tier'] =
      qty >= 1500 ? 'Enterprise' : qty >= 500 ? 'Studio Pro' : 'Starter';
    const customPack: CreditPackSpec = {
      id: 'custom',
      label: `Custom ${qty.toLocaleString()} Credits`,
      credits: qty,
      priceInr: computeCreditPriceInr(qty),
      tierGrant,
      description: `Custom credit purchase (${qty.toLocaleString()} cr @ ₹${PRICE_PER_CREDIT_INR}/cr).`,
    };
    const wallet = await grantCustomCredits(qty, ownerId, {
      ...options,
      tierGrant,
    });
    return { wallet, pack: customPack };
  }

  const pack = CREDIT_PACKS.find((p) => p.id === packId);
  if (!pack) {
    throw new Error(`Unknown credit pack: ${packId}`);
  }

  const wallet = await grantCustomCredits(pack.credits, ownerId, {
    action: options?.action || 'topup_bundle',
    description:
      options?.description ||
      `Workspace Credit Pack: ${pack.label} (+${pack.credits} credits)`,
    displayName: options?.displayName,
    email: options?.email,
    tierGrant: pack.tierGrant,
  });
  return { wallet, pack };
}

export async function createPurchaseRequest(params: {
  requesterId: string;
  requesterName: string;
  requesterEmail: string;
  requesterPhone?: string;
  paymentRef?: string;
  packId: CreditPackSpec['id'];
  customCredits?: number;
  note?: string;
  requestId?: string;
}): Promise<CreditPurchaseRequest> {
  let packLabel = '';
  let credits = 0;

  if (params.packId === 'custom') {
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
    email: params.requesterEmail || undefined,
  });

  const now = new Date().toISOString();
  const reqRecord: CreditPurchaseRequest = {
    id: params.requestId || `creq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    requesterId: params.requesterId,
    requesterName: params.requesterName || 'Creator',
    requesterEmail: params.requesterEmail || '',
    requesterPhone: params.requesterPhone || '',
    paymentRef: params.paymentRef || '',
    packId: params.packId,
    packLabel,
    credits,
    amountInr: computeCreditPriceInr(credits),
    note: params.note || '',
    status: 'pending',
    createdAt: now,
    updatedAt: now,
  };
  return saveCreditRequest(reqRecord);
}

export async function approvePurchaseRequest(
  requestId: string,
  adminLabel = 'Aryan'
): Promise<{ request: CreditPurchaseRequest; wallet: CreditWallet }> {
  const existing = getCreditRequestById(requestId);
  if (!existing) {
    throw new Error('Credit request not found.');
  }
  if (existing.status !== 'pending') {
    throw new Error(`Request is already ${existing.status}.`);
  }

  const { wallet } = await grantCreditPack(existing.packId, existing.requesterId, {
    action: 'admin_grant',
    description: `Admin (${adminLabel}) approved ${existing.packLabel} (+${existing.credits.toLocaleString()} cr)`,
    displayName: existing.requesterName,
    email: existing.requesterEmail,
    customCredits: existing.credits,
  });

  const updatedRequest: CreditPurchaseRequest = {
    ...existing,
    status: 'approved',
    resolvedBy: adminLabel,
    updatedAt: new Date().toISOString(),
  };
  saveCreditRequest(updatedRequest);
  return { request: updatedRequest, wallet };
}

export function rejectPurchaseRequest(
  requestId: string,
  adminLabel = 'Aryan'
): CreditPurchaseRequest {
  const existing = getCreditRequestById(requestId);
  if (!existing) {
    throw new Error('Credit request not found.');
  }
  if (existing.status !== 'pending') {
    throw new Error(`Request is already ${existing.status}.`);
  }
  const updatedRequest: CreditPurchaseRequest = {
    ...existing,
    status: 'rejected',
    resolvedBy: adminLabel,
    updatedAt: new Date().toISOString(),
  };
  return saveCreditRequest(updatedRequest);
}

export async function sendDirectCredits(params: {
  targetOwnerId?: string;
  targetEmail?: string;
  targetName?: string;
  amount?: number;
  grantUnlimited?: boolean;
  reason: string;
  adminLabel?: string;
}): Promise<{ wallet: CreditWallet; transaction: CreditTransaction }> {
  const adminLabel = params.adminLabel || 'Aryan';
  const allWallets = listAllCreditWallets();
  const allProfiles = Object.values(listAllUserProfiles());
  const allRequests = listCreditRequests();

  let resolvedOwnerId = params.targetOwnerId?.trim() || '';
  const emailLower = params.targetEmail?.trim().toLowerCase() || '';

  if (!resolvedOwnerId && emailLower) {
    const matchedWallet = allWallets.find(
      (w) => (w.email || '').trim().toLowerCase() === emailLower
    );
    const matchedProfile = matchedWallet
      ? null
      : allProfiles.find((p) => (p.email || '').trim().toLowerCase() === emailLower);
    const matchedRequest =
      matchedWallet || matchedProfile
        ? null
        : allRequests.find((r) => (r.requesterEmail || '').trim().toLowerCase() === emailLower);
    resolvedOwnerId =
      matchedWallet?.ownerId ||
      matchedProfile?.ownerId ||
      matchedRequest?.requesterId ||
      `email_${emailLower.replace(/[^a-z0-9_-]/g, '_')}`;
  }
  if (!resolvedOwnerId) {
    resolvedOwnerId = 'workspace-user';
  }

  return withWalletLock(resolvedOwnerId, () => {
    const wallet = ensureWallet(resolvedOwnerId, {
      displayName: params.targetName?.trim() || undefined,
      email: params.targetEmail?.trim() || undefined,
    });
    const now = new Date().toISOString();

    if (params.grantUnlimited) {
      const tx: CreditTransaction = {
        id: `tx_unl_admin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: resolvedOwnerId,
        type: 'credit',
        action: 'unlimited_grant',
        amount: 0,
        balanceAfter: wallet.balance,
        description: `Admin (${adminLabel}) granted Unlimited Credits: ${params.reason}`,
        createdAt: now,
      };
      const updated: CreditWallet = {
        ...wallet,
        unlimited: true,
        tier: 'Enterprise',
        transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
        updatedAt: now,
      };
      saveCreditWalletRecord(updated);
      return { wallet: updated, transaction: tx };
    }

    const amount = Math.max(1, Math.floor(params.amount || 0));
    const nextBalance = wallet.balance + amount;
    const tx: CreditTransaction = {
      id: `tx_admin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: resolvedOwnerId,
      type: 'credit',
      action: 'admin_grant',
      amount,
      balanceAfter: nextBalance,
      description: `Admin (${adminLabel}) sent +${amount} cr: ${params.reason}`,
      createdAt: now,
    };
    const updated: CreditWallet = {
      ...wallet,
      balance: nextBalance,
      lifetimeGranted: wallet.lifetimeGranted + amount,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now,
    };
    saveCreditWalletRecord(updated);
    return { wallet: updated, transaction: tx };
  });
}

export async function deductDirectCredits(params: {
  targetOwnerId?: string;
  targetEmail?: string;
  amount?: number;
  revokeUnlimited?: boolean;
  reason: string;
  adminLabel?: string;
}): Promise<{ wallet: CreditWallet; transaction: CreditTransaction; deducted: number }> {
  const adminLabel = params.adminLabel || 'Aryan';
  const allWallets = listAllCreditWallets();
  const allProfilesMap = listAllUserProfiles();
  const allProfiles = Object.values(allProfilesMap);
  const allRequests = listCreditRequests();

  let resolvedOwnerId = params.targetOwnerId?.trim() || '';
  const emailLower = params.targetEmail?.trim().toLowerCase() || '';

  if (!resolvedOwnerId && emailLower) {
    const matchedWallet = allWallets.find(
      (w) => (w.email || '').trim().toLowerCase() === emailLower
    );
    const matchedProfile = matchedWallet
      ? null
      : allProfiles.find((p) => (p.email || '').trim().toLowerCase() === emailLower);
    const matchedRequest =
      matchedWallet || matchedProfile
        ? null
        : allRequests.find((r) => (r.requesterEmail || '').trim().toLowerCase() === emailLower);
    const foundId =
      matchedWallet?.ownerId || matchedProfile?.ownerId || matchedRequest?.requesterId || '';
    if (!foundId) {
      throw new Error(`No player account found with email "${params.targetEmail}".`);
    }
    resolvedOwnerId = foundId;
  }

  if (!resolvedOwnerId) {
    throw new Error('Select a player or enter a recipient user ID / email.');
  }

  const targetExists =
    allWallets.some((w) => w.ownerId === resolvedOwnerId) ||
    Boolean(allProfilesMap[resolvedOwnerId]) ||
    allRequests.some((r) => r.requesterId === resolvedOwnerId);
  if (!targetExists && resolvedOwnerId !== 'workspace-user') {
    throw new Error(`No player account found with ID "${resolvedOwnerId}".`);
  }

  return withWalletLock(resolvedOwnerId, () => {
    const wallet = ensureWallet(resolvedOwnerId);
    const now = new Date().toISOString();
    const requestedAmount =
      typeof params.amount === 'number' && Number.isFinite(params.amount)
        ? Math.max(1, Math.floor(params.amount))
        : 0;

    if (!params.revokeUnlimited && requestedAmount < 1) {
      throw new Error('Enter a valid credit amount to deduct.');
    }

    const actualDeducted = requestedAmount > 0 ? Math.min(wallet.balance, requestedAmount) : 0;
    const nextBalance = Math.max(0, wallet.balance - actualDeducted);
    const nextUnlimited = params.revokeUnlimited ? false : Boolean(wallet.unlimited);
    const nextTier: CreditWallet['tier'] = nextUnlimited
      ? 'Enterprise'
      : params.revokeUnlimited
      ? nextBalance >= 5000
        ? 'Enterprise'
        : nextBalance >= 500
        ? 'Studio Pro'
        : 'Starter'
      : wallet.tier;

    const description =
      params.revokeUnlimited && actualDeducted === 0
        ? `Admin (${adminLabel}) revoked Unlimited Credits: ${params.reason}`
        : params.revokeUnlimited
        ? `Admin (${adminLabel}) deducted -${actualDeducted} cr & revoked Unlimited: ${params.reason}`
        : `Admin (${adminLabel}) deducted -${actualDeducted} cr: ${params.reason}`;

    const tx: CreditTransaction = {
      id: `tx_deduct_admin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: resolvedOwnerId,
      type: 'debit',
      action: 'admin_deduct',
      amount: actualDeducted,
      balanceAfter: nextBalance,
      description,
      createdAt: now,
    };

    const updated: CreditWallet = {
      ...wallet,
      balance: nextBalance,
      unlimited: nextUnlimited,
      tier: nextTier,
      transactions: [tx, ...wallet.transactions].slice(0, MAX_LEDGER_ENTRIES),
      updatedAt: now,
    };
    saveCreditWalletRecord(updated);
    return { wallet: updated, transaction: tx, deducted: actualDeducted };
  });
}

export async function suspendUserAccount(params: {
  targetOwnerId: string;
  suspendedUntil?: string;
  reason?: string;
  adminLabel?: string;
}): Promise<CreditWallet> {
  const ownerId = params.targetOwnerId.trim();
  if (!ownerId) {
    throw new Error('Target user ID is required.');
  }
  const normalizedUntil = normalizeSuspensionDate(params.suspendedUntil);
  const adminLabel = params.adminLabel || 'Aryan';
  const reason = (params.reason || '').trim() || 'Suspended by Admin';

  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId);
    const now = new Date().toISOString();
    const updated: CreditWallet = {
      ...wallet,
      suspended: true,
      suspendedUntil: normalizedUntil,
      suspensionReason: reason,
      suspendedBy: adminLabel,
      suspendedAt: now,
      updatedAt: now,
    };
    return saveCreditWalletRecord(updated);
  });
}

export async function restoreUserAccount(
  targetOwnerId: string
): Promise<CreditWallet> {
  const ownerId = targetOwnerId.trim();
  if (!ownerId) {
    throw new Error('Target user ID is required.');
  }
  return withWalletLock(ownerId, () => {
    const wallet = ensureWallet(ownerId);
    const updated: CreditWallet = {
      ...wallet,
      suspended: false,
      suspendedUntil: undefined,
      suspensionReason: undefined,
      suspendedBy: undefined,
      suspendedAt: undefined,
      updatedAt: new Date().toISOString(),
    };
    return saveCreditWalletRecord(updated);
  });
}

export async function deleteUserAccount(
  targetOwnerId: string
): Promise<{ deleted: boolean; ownerId: string }> {
  const ownerId = targetOwnerId.trim();
  if (!ownerId) {
    throw new Error('Target user ID is required.');
  }
  return withWalletLock(ownerId, () => {
    const walletDeleted = deleteCreditWalletRecord(ownerId);
    const profileDeleted = deleteUserProfileRecord(ownerId);
    const requestsDeleted = deletePurchaseRequestsByUser(ownerId);
    return {
      deleted: walletDeleted || profileDeleted || requestsDeleted > 0,
      ownerId,
    };
  });
}

export function getAdminDashboardPayload(adminId: string): AdminDashboardPayload {
  const wallets = listAllCreditWallets().map((w) => clearExpiredSuspensionIfNeeded(w));
  const walletMap = new Map<string, CreditWallet>();
  for (const w of wallets) {
    walletMap.set(w.ownerId, w);
  }

  const savedProfiles = listAllUserProfiles();
  const requests = listCreditRequests();
  const pendingRequests = requests.filter((r) => r.status === 'pending');

  const latestRequestByOwner = new Map<string, CreditPurchaseRequest>();
  for (const req of requests) {
    if (req.requesterId && !latestRequestByOwner.has(req.requesterId)) {
      latestRequestByOwner.set(req.requesterId, req);
    }
  }

  const allOwnerIds = new Set<string>();
  for (const w of wallets) allOwnerIds.add(w.ownerId);
  for (const ownerId of Object.keys(savedProfiles)) allOwnerIds.add(ownerId);
  for (const req of requests) {
    if (req.requesterId) allOwnerIds.add(req.requesterId);
  }
  for (const proj of listAllProjectsRaw()) {
    if (proj.ownerId && proj.ownerId !== 'template') {
      allOwnerIds.add(proj.ownerId);
    }
  }

  const users = Array.from(allOwnerIds)
    .map((ownerId) => {
      const w = walletMap.get(ownerId);
      const prof = savedProfiles[ownerId];
      const req = latestRequestByOwner.get(ownerId);

      const displayName =
        prof?.fullName ||
        w?.displayName ||
        req?.requesterName ||
        (ownerId === 'workspace-user' ? 'Workspace Guest' : ownerId);

      return {
        ownerId,
        displayName,
        email: prof?.email || w?.email || req?.requesterEmail || '',
        phone: prof?.phone || req?.requesterPhone || '',
        balance: w ? w.balance : STARTER_CREDIT_BALANCE,
        unlimited: Boolean(w?.unlimited),
        suspended: Boolean(w?.suspended),
        suspendedUntil: w?.suspendedUntil,
        suspensionReason: w?.suspensionReason,
        tier: w?.tier || 'Starter',
        lifetimeUsed: w?.lifetimeUsed ?? 0,
        lifetimeGranted: w?.lifetimeGranted ?? STARTER_CREDIT_BALANCE,
        updatedAt: w?.updatedAt || prof?.updatedAt || req?.updatedAt || new Date(0).toISOString(),
      };
    })
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  return {
    adminId,
    pendingRequests,
    recentRequests: requests.slice(0, 200),
    users,
    stats: {
      pendingCount: pendingRequests.length,
      totalUsers: users.length,
      totalCreditsDistributed: users.reduce((acc, u) => acc + u.lifetimeGranted, 0),
      unlimitedAccounts: users.filter((u) => u.unlimited).length,
      suspendedAccounts: users.filter((u) => u.suspended).length,
    },
  };
}

export async function syncFirestoreSnapshotToLocal(snapshot: {
  users?: Array<{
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
    tier?: CreditWallet['tier'];
    balance?: number;
    lifetimeUsed?: number;
    lifetimeGranted?: number;
    createdAt?: string;
    updatedAt?: string;
  }>;
  requests?: Array<{
    id: string;
    requesterId: string;
    requesterName?: string;
    requesterEmail?: string;
    requesterPhone?: string;
    paymentRef?: string;
    packId: CreditPackSpec['id'];
    packLabel?: string;
    credits: number;
    amountInr?: number;
    note?: string;
    status: 'pending' | 'approved' | 'rejected';
    resolvedBy?: string;
    createdAt?: string;
    updatedAt?: string;
  }>;
}): Promise<{ syncedUsers: number; syncedRequests: number }> {
  let syncedUsers = 0;
  let syncedRequests = 0;
  const now = new Date().toISOString();

  for (const u of snapshot.users || []) {
    const ownerId = (u.uid || '').trim();
    if (!ownerId) continue;

    await withWalletLock(ownerId, () => {
      const existingProfile = loadUserProfileRecord(ownerId);
      const profile: UserProfileRecord = {
        ownerId,
        fullName:
          (u.displayName || '').trim() ||
          existingProfile?.fullName ||
          (u.email ? u.email.split('@')[0] : 'Creator'),
        email: (u.email || '').trim() || existingProfile?.email || '',
        phone: (u.phone || '').trim() || existingProfile?.phone || '',
        upiOrPaymentName:
          (u.upiOrPaymentName || '').trim() || existingProfile?.upiOrPaymentName || '',
        bio: (u.bio || '').trim() || existingProfile?.bio || '',
        lastPaymentRef: existingProfile?.lastPaymentRef || '',
        lastNote: existingProfile?.lastNote || '',
        lastCreditsAmount: existingProfile?.lastCreditsAmount,
        createdAt: existingProfile?.createdAt || u.createdAt || now,
        updatedAt: u.updatedAt || existingProfile?.updatedAt || now,
      };
      saveUserProfileRecord(profile);

      const existingWallet = loadCreditWalletRecord(ownerId);
      if (!existingWallet) {
        const initBalance =
          typeof u.balance === 'number' && Number.isFinite(u.balance)
            ? Math.max(0, Math.floor(u.balance))
            : STARTER_CREDIT_BALANCE;
        const freshWallet: CreditWallet = {
          ownerId,
          displayName: profile.fullName,
          email: profile.email,
          unlimited: Boolean(u.unlimited),
          balance: initBalance,
          tier: u.tier || (u.unlimited ? 'Enterprise' : 'Starter'),
          dailyRefillAmount: DAILY_REFILL_AMOUNT,
          lastDailyRefillDate: '',
          lifetimeUsed:
            typeof u.lifetimeUsed === 'number' && Number.isFinite(u.lifetimeUsed)
              ? Math.max(0, Math.floor(u.lifetimeUsed))
              : 0,
          lifetimeGranted:
            typeof u.lifetimeGranted === 'number' && Number.isFinite(u.lifetimeGranted)
              ? Math.max(0, Math.floor(u.lifetimeGranted))
              : initBalance,
          suspended: Boolean(u.suspended),
          suspendedUntil: u.suspendedUntil || undefined,
          suspensionReason: u.suspensionReason || undefined,
          transactions: [
            {
              id: `tx_init_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
              ownerId,
              type: 'credit',
              action: 'starter_grant',
              amount: initBalance,
              balanceAfter: initBalance,
              description: 'Synced account wallet from Firestore',
              createdAt: u.createdAt || now,
            },
          ],
          updatedAt: u.updatedAt || now,
        };
        saveCreditWalletRecord(freshWallet);
      } else {
        const nextName = profile.fullName || existingWallet.displayName;
        const nextEmail = profile.email || existingWallet.email;
        if (nextName !== existingWallet.displayName || nextEmail !== existingWallet.email) {
          saveCreditWalletRecord({
            ...existingWallet,
            displayName: nextName,
            email: nextEmail,
          });
        }
      }
      syncedUsers++;
    });
  }

  for (const r of snapshot.requests || []) {
    const reqId = (r.id || '').trim();
    if (!reqId || !r.requesterId) continue;
    const existingReq = getCreditRequestById(reqId);
    if (!existingReq) {
      saveCreditRequest({
        id: reqId,
        requesterId: r.requesterId,
        requesterName: (r.requesterName || '').trim() || 'Creator',
        requesterEmail: (r.requesterEmail || '').trim(),
        requesterPhone: (r.requesterPhone || '').trim(),
        paymentRef: (r.paymentRef || '').trim(),
        packId: r.packId,
        packLabel: (r.packLabel || '').trim() || `${r.credits} Credits`,
        credits: Math.max(1, Math.floor(r.credits)),
        amountInr:
          typeof r.amountInr === 'number' && Number.isFinite(r.amountInr)
            ? r.amountInr
            : computeCreditPriceInr(Math.max(1, Math.floor(r.credits))),
        note: (r.note || '').trim(),
        status: r.status,
        resolvedBy: r.resolvedBy || undefined,
        createdAt: r.createdAt || now,
        updatedAt: r.updatedAt || r.createdAt || now,
      });
      syncedRequests++;
    }
  }

  return { syncedUsers, syncedRequests };
}

export function getUserPurchaseRequests(ownerId: string): CreditPurchaseRequest[] {
  return listCreditRequests().filter((r) => r.requesterId === ownerId);
}

export function getSavedUserProfile(
  ownerId = 'workspace-user',
  fallback?: { displayName?: string; email?: string }
): UserProfileRecord {
  const existing = loadUserProfileRecord(ownerId);
  if (existing) return existing;
  const now = new Date().toISOString();
  return {
    ownerId,
    fullName: fallback?.displayName || (ownerId === 'workspace-user' ? '' : 'Creator'),
    email: fallback?.email || '',
    phone: '',
    upiOrPaymentName: '',
    bio: '',
    createdAt: now,
    updatedAt: now,
  };
}

export async function upsertSavedUserProfile(
  ownerId: string,
  input: {
    fullName?: string;
    email?: string;
    phone?: string;
    upiOrPaymentName?: string;
    bio?: string;
    lastPaymentRef?: string;
    lastNote?: string;
    lastCreditsAmount?: number;
  }
): Promise<{ profile: UserProfileRecord; wallet: CreditWallet }> {
  assertAccountActive(ownerId);
  const existing = loadUserProfileRecord(ownerId);
  const now = new Date().toISOString();
  const resolvedName =
    (input.fullName ?? '').trim() || existing?.fullName || '';
  const profile: UserProfileRecord = {
    ownerId,
    fullName: resolvedName,
    email: (input.email ?? existing?.email ?? '').trim(),
    phone: (input.phone ?? existing?.phone ?? '').trim(),
    upiOrPaymentName: (input.upiOrPaymentName ?? existing?.upiOrPaymentName ?? '').trim(),
    bio: (input.bio ?? existing?.bio ?? '').trim(),
    lastPaymentRef:
      input.lastPaymentRef !== undefined
        ? input.lastPaymentRef.trim()
        : existing?.lastPaymentRef || '',
    lastNote:
      input.lastNote !== undefined
        ? input.lastNote.trim()
        : existing?.lastNote || '',
    lastCreditsAmount:
      input.lastCreditsAmount !== undefined
        ? input.lastCreditsAmount
        : existing?.lastCreditsAmount,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
  saveUserProfileRecord(profile);
  const wallet = await getCreditWallet(ownerId, {
    displayName: profile.fullName || undefined,
    email: profile.email || undefined,
  });
  return { profile, wallet };
}

