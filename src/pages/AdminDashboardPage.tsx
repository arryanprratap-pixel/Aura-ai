import React, { useMemo, useState } from 'react';
import {
  Ban,
  BellRing,
  Calendar,
  Check,
  Cloud,
  Coins,
  Infinity as InfinityIcon,
  KeyRound,
  Loader2,
  LogOut,
  MinusCircle,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type { AdminDashboardPayload, CreditPurchaseRequest, CreditWallet } from '../types/game';

interface AdminDashboardPageProps {
  adminToken: string | null;
  dashboard: AdminDashboardPayload | null;
  busyRequestId: string | null;
  firebaseAdminReady?: boolean;
  firebaseUserEmail?: string | null;
  firestoreSyncInfo?: { synced: boolean; cloudUserCount: number; error?: string };
  onOpenGoogleAuth?: () => void;
  onLogin: (id: string, password: string) => Promise<void>;
  onLogout: () => void;
  onRefresh: () => Promise<void>;
  onGiveRequest: (request: CreditPurchaseRequest) => Promise<void>;
  onRejectRequest: (request: CreditPurchaseRequest) => Promise<void>;
  onSendDirectCredits: (payload: {
    targetOwnerId?: string;
    targetEmail?: string;
    targetName?: string;
    amount?: number;
    grantUnlimited?: boolean;
    reason: string;
  }) => Promise<void>;
  onDeductCredits: (payload: {
    targetOwnerId?: string;
    targetEmail?: string;
    amount?: number;
    revokeUnlimited?: boolean;
    reason: string;
  }) => Promise<{ deducted: number; wallet: CreditWallet }>;
  onSuspendUser: (payload: {
    ownerId: string;
    suspendedUntil?: string;
    reason?: string;
  }) => Promise<void>;
  onRestoreUser: (ownerId: string) => Promise<void>;
  onDeleteUser: (ownerId: string) => Promise<void>;
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({
  adminToken,
  dashboard,
  busyRequestId,
  firebaseAdminReady = false,
  firebaseUserEmail = null,
  firestoreSyncInfo,
  onOpenGoogleAuth,
  onLogin,
  onLogout,
  onRefresh,
  onGiveRequest,
  onRejectRequest,
  onSendDirectCredits,
  onDeductCredits,
  onSuspendUser,
  onRestoreUser,
  onDeleteUser,
}) => {
  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'unlimited' | 'suspended'>('all');

  // Direct send / deduct credits form state
  const [creditActionMode, setCreditActionMode] = useState<'send' | 'deduct'>('send');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [manualEmailOrId, setManualEmailOrId] = useState('');
  const [sendAmount, setSendAmount] = useState('250');
  const [grantUnlimitedMode, setGrantUnlimitedMode] = useState(false);
  const [revokeUnlimitedMode, setRevokeUnlimitedMode] = useState(false);
  const [sendReason, setSendReason] = useState('Admin bonus credits');
  const [sending, setSending] = useState(false);

  // Quick per-user Deduct modal state
  const [deductTarget, setDeductTarget] = useState<{
    ownerId: string;
    displayName: string;
    balance: number;
    unlimited: boolean;
  } | null>(null);
  const [modalDeductAmount, setModalDeductAmount] = useState('50');
  const [modalRevokeUnlimited, setModalRevokeUnlimited] = useState(false);
  const [modalDeductReason, setModalDeductReason] = useState('Admin credit deduction');

  // Suspend / Restore / Delete player account controls
  const [suspendTarget, setSuspendTarget] = useState<{
    ownerId: string;
    displayName: string;
  } | null>(null);
  const [suspendUntilDate, setSuspendUntilDate] = useState('');
  const [suspendIndefinite, setSuspendIndefinite] = useState(false);
  const [suspendReason, setSuspendReason] = useState('Suspended by Admin');
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [userActionBusyId, setUserActionBusyId] = useState<string | null>(null);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginBusy(true);
    setErrorMsg(null);
    try {
      await onLogin(loginId.trim(), loginPassword);
      setLoginPassword('');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoginBusy(false);
    }
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Math.floor(Number(sendAmount));
    const isDeduct = creditActionMode === 'deduct';

    if (isDeduct) {
      if (!revokeUnlimitedMode && (!Number.isFinite(numericAmount) || numericAmount < 1)) {
        setErrorMsg('Enter a valid credit amount to deduct (minimum 1) or check Revoke Unlimited.');
        return;
      }
    } else if (!grantUnlimitedMode && (!Number.isFinite(numericAmount) || numericAmount < 1)) {
      setErrorMsg('Enter a valid credit amount (minimum 1) or select Unlimited Credits.');
      return;
    }

    const manual = manualEmailOrId.trim();
    const targetOwnerId = selectedUserId || (!manual.includes('@') ? manual : undefined);
    const targetEmail = manual.includes('@') ? manual : undefined;

    if (!targetOwnerId && !targetEmail) {
      setErrorMsg('Select a player from the list or enter a recipient email / user ID.');
      return;
    }

    setSending(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      if (isDeduct) {
        const res = await onDeductCredits({
          targetOwnerId,
          targetEmail,
          amount: Number.isFinite(numericAmount) && numericAmount >= 1 ? numericAmount : undefined,
          revokeUnlimited: revokeUnlimitedMode,
          reason: sendReason.trim() || 'Admin credit deduction',
        });
        setSuccessMsg(
          revokeUnlimitedMode && res.deducted === 0
            ? `Revoked Unlimited Credits (∞) for ${res.wallet.displayName || res.wallet.ownerId}.`
            : `Deducted -${res.deducted} credits (new balance: ${res.wallet.balance} cr).`
        );
      } else {
        await onSendDirectCredits({
          targetOwnerId,
          targetEmail,
          amount: grantUnlimitedMode ? undefined : numericAmount,
          grantUnlimited: grantUnlimitedMode,
          reason: sendReason.trim() || (grantUnlimitedMode ? 'Admin Unlimited Credits grant' : 'Admin credit transfer'),
        });
        setSuccessMsg(
          grantUnlimitedMode
            ? 'Granted Unlimited Credits (∞) successfully!'
            : `Sent +${numericAmount} credits successfully!`
        );
      }
      setManualEmailOrId('');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const handleConfirmModalDeduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deductTarget) return;
    const numericAmount = Math.floor(Number(modalDeductAmount));
    if (!modalRevokeUnlimited && (!Number.isFinite(numericAmount) || numericAmount < 1)) {
      setErrorMsg('Enter a valid credit amount to deduct or select Revoke Unlimited.');
      return;
    }

    setUserActionBusyId(deductTarget.ownerId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await onDeductCredits({
        targetOwnerId: deductTarget.ownerId,
        amount: Number.isFinite(numericAmount) && numericAmount >= 1 ? numericAmount : undefined,
        revokeUnlimited: modalRevokeUnlimited,
        reason: modalDeductReason.trim() || 'Admin credit deduction',
      });
      setSuccessMsg(
        modalRevokeUnlimited && res.deducted === 0
          ? `Revoked Unlimited Credits for "${deductTarget.displayName}".`
          : `Deducted -${res.deducted} credits from "${deductTarget.displayName}" (new balance: ${res.wallet.balance} cr).`
      );
      setDeductTarget(null);
      setModalRevokeUnlimited(false);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUserActionBusyId(null);
    }
  };

  const handleConfirmSuspend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    if (!suspendIndefinite && !suspendUntilDate) {
      setErrorMsg('Choose a suspension end date or check Indefinite suspension.');
      return;
    }

    setUserActionBusyId(suspendTarget.ownerId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await onSuspendUser({
        ownerId: suspendTarget.ownerId,
        suspendedUntil: suspendIndefinite ? '' : suspendUntilDate,
        reason: suspendReason.trim() || 'Suspended by Admin',
      });
      setSuccessMsg(
        suspendIndefinite
          ? `Suspended "${suspendTarget.displayName}" until manually restored.`
          : `Suspended "${suspendTarget.displayName}" until ${suspendUntilDate}.`
      );
      setSuspendTarget(null);
      setSuspendUntilDate('');
      setSuspendIndefinite(false);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUserActionBusyId(null);
    }
  };

  const handleRestoreAccount = async (ownerId: string, displayName: string) => {
    setUserActionBusyId(ownerId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await onRestoreUser(ownerId);
      setSuccessMsg(`Restored account for "${displayName}" — player has full access again.`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUserActionBusyId(null);
    }
  };

  const handleDeleteAccount = async (ownerId: string, displayName: string) => {
    setUserActionBusyId(ownerId);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await onDeleteUser(ownerId);
      setConfirmDeleteUserId(null);
      if (selectedUserId === ownerId) setSelectedUserId('');
      setSuccessMsg(`Deleted player account "${displayName}" permanently.`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUserActionBusyId(null);
    }
  };

  const filteredUsers = useMemo(() => {
    const all = dashboard?.users || [];
    const q = userSearchQuery.trim().toLowerCase();
    return all.filter((u) => {
      if (userStatusFilter === 'active' && u.suspended) return false;
      if (userStatusFilter === 'unlimited' && !u.unlimited) return false;
      if (userStatusFilter === 'suspended' && !u.suspended) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        u.ownerId.toLowerCase().includes(q) ||
        (u.phone || '').toLowerCase().includes(q) ||
        u.tier.toLowerCase().includes(q)
      );
    });
  }, [dashboard?.users, userSearchQuery, userStatusFilter]);

  if (adminToken && !dashboard) {
    return (
      <div className="h-full overflow-y-auto p-6 flex items-center justify-center bg-[#060911]">
        <div className="w-full max-w-md rounded-2xl bg-[#0b1120] border border-slate-800 p-6 shadow-2xl text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center mx-auto">
            <Loader2 className="w-6 h-6 text-violet-400 animate-spin" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-white">
              Loading Admin Control Center...
            </h2>
            <p className="text-xs text-slate-400">
              Syncing player accounts, credit wallets, and cloud purchase requests.
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Lock Admin</span>
          </button>
        </div>
      </div>
    );
  }

  if (!adminToken || !dashboard) {
    return (
      <div className="h-full overflow-y-auto p-6 flex items-center justify-center bg-[#060911]">
        <div className="w-full max-w-md rounded-2xl bg-[#0b1120] border border-slate-800 p-6 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-violet-400" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Aura Admin Dashboard
              </h2>
              <p className="text-xs text-slate-400">
                Sign in with your Admin ID and password to manage players, approve purchases, and grant credits.
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg bg-rose-950/70 border border-rose-700/60 px-3.5 py-2.5 text-xs text-rose-100">
              {errorMsg}
            </div>
          )}

          <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-3.5">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300 block">Admin ID</label>
              <input
                type="text"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="Enter Admin ID"
                autoComplete="username"
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#060911] border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300 block">Password</label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter Admin Password"
                  autoComplete="current-password"
                  required
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#060911] border border-slate-800 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              {loginBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
              <span>Sign In to Admin Console</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-2xl font-semibold text-white">
              Admin Control Center
            </h2>
            <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-[11px] font-semibold text-violet-300">
              Admin: {dashboard.adminId}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Approve credit requests, send or deduct credits, grant or revoke Unlimited access, suspend with custom date, restore, or delete player accounts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true);
              void onRefresh().finally(() => setRefreshing(false));
            }}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 border border-slate-800 text-slate-300 hover:text-rose-200 text-xs font-medium flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Lock Admin</span>
          </button>
        </div>
      </div>

      {/* Cloud Firestore Sync Banner */}
      {firestoreSyncInfo?.error ? (
        <div className="rounded-xl bg-amber-950/50 border border-amber-500/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <div className="flex items-center gap-2 min-w-0">
            <Cloud className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="truncate">
              Cloud Firestore sync issue: {firestoreSyncInfo.error}
            </span>
          </div>
          {onOpenGoogleAuth && (
            <button
              type="button"
              onClick={onOpenGoogleAuth}
              className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold shrink-0"
            >
              Check Google Account
            </button>
          )}
        </div>
      ) : firebaseAdminReady ? (
        <div className="rounded-xl bg-emerald-950/35 border border-emerald-500/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-100">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Cloud Firestore + Server synced ·{' '}
              <strong>{firestoreSyncInfo?.cloudUserCount ?? 0}</strong> cloud account(s)
              {firebaseUserEmail ? ` (${firebaseUserEmail})` : ''}
            </span>
          </div>
          <span className="text-[11px] text-emerald-300/90 font-medium">
            Total visible: {dashboard.users.length} user(s)
          </span>
        </div>
      ) : (
        <div className="rounded-xl bg-amber-950/40 border border-amber-500/35 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100">
          <div className="flex items-center gap-2 min-w-0">
            <Cloud className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Showing server accounts ({dashboard.users.length}). Sign in with a verified Google Admin account to also pull cloud Firestore users.
            </span>
          </div>
          {onOpenGoogleAuth && (
            <button
              type="button"
              onClick={onOpenGoogleAuth}
              className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold shrink-0"
            >
              Sign in with Google Admin
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-950/70 border border-rose-700/60 px-4 py-2.5 text-xs text-rose-100">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="rounded-xl bg-emerald-950/70 border border-emerald-700/60 px-4 py-2.5 text-xs text-emerald-100">
          {successMsg}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl bg-[#0b1120] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <BellRing className="w-3.5 h-3.5 text-amber-400" />
            <span>Pending Purchases</span>
          </div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">
            {dashboard.stats.pendingCount}
          </div>
        </div>
        <div className="rounded-xl bg-[#0b1120] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-sky-400" />
            <span>Player Accounts</span>
          </div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">
            {dashboard.stats.totalUsers}
          </div>
        </div>
        <div className="rounded-xl bg-[#0b1120] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Coins className="w-3.5 h-3.5 text-emerald-400" />
            <span>Credits Granted</span>
          </div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">
            {dashboard.stats.totalCreditsDistributed.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl bg-[#0b1120] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <InfinityIcon className="w-3.5 h-3.5 text-violet-400" />
            <span>Unlimited Accounts</span>
          </div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">
            {dashboard.stats.unlimitedAccounts}
          </div>
        </div>
        <div className="rounded-xl bg-[#0b1120] border border-slate-800 p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Ban className="w-3.5 h-3.5 text-rose-400" />
            <span>Suspended</span>
          </div>
          <div className="text-2xl font-display font-bold text-white mt-1 tabular-nums">
            {dashboard.stats.suspendedAccounts ?? 0}
          </div>
        </div>
      </div>

      {/* Pending Requests & Direct Send Credits (including Unlimited) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Pending Purchase Requests Queue */}
        <div className="lg:col-span-7 rounded-2xl bg-[#0b1120] border border-slate-800 overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-800 bg-[#080d18] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">
                Incoming Credit Purchase Requests ({dashboard.pendingRequests.length})
              </h3>
            </div>
          </div>

          <div className="divide-y divide-slate-800/80 max-h-96 overflow-y-auto">
            {dashboard.pendingRequests.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No pending credit purchase requests right now. New requests pop up automatically.
              </div>
            ) : (
              dashboard.pendingRequests.map((req) => {
                const isBusy = busyRequestId === req.id;
                return (
                  <div
                    key={req.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-900/40"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white">
                          {req.requesterName}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-300">
                          +{req.credits.toLocaleString()} cr ({req.packLabel}) · ₹{(req.amountInr ?? Math.round(req.credits * 0.2 * 100) / 100).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 truncate">
                        {req.requesterEmail || `User ID: ${req.requesterId}`}
                        {req.requesterPhone ? ` · Phone: ${req.requesterPhone}` : ''}
                        {req.paymentRef ? ` · UTR: ${req.paymentRef}` : ''}
                        {req.note ? ` · "${req.note}"` : ''}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Requested {new Date(req.createdAt).toLocaleString()}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onGiveRequest(req)}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>Give</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onRejectRequest(req)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-950 text-slate-300 hover:text-rose-200 text-xs font-medium flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Decline</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Direct Send / Deduct Credits */}
        <div className="lg:col-span-5 rounded-2xl bg-[#0b1120] border border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 bg-[#080d18] flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 p-0.5 rounded-lg bg-[#060911] border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setCreditActionMode('send');
                  if (sendReason === 'Admin credit deduction') {
                    setSendReason('Admin bonus credits');
                  }
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  creditActionMode === 'send'
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send Credits</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreditActionMode('deduct');
                  setGrantUnlimitedMode(false);
                  if (sendReason === 'Admin bonus credits') {
                    setSendReason('Admin credit deduction');
                  }
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  creditActionMode === 'deduct'
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <MinusCircle className="w-3.5 h-3.5" />
                <span>Deduct Credits</span>
              </button>
            </div>

            {creditActionMode === 'send' && (
              <button
                type="button"
                onClick={() => setGrantUnlimitedMode((prev) => !prev)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                  grantUnlimitedMode
                    ? 'bg-sky-600 border-sky-400 text-white'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                <InfinityIcon className="w-3.5 h-3.5" />
                <span>{grantUnlimitedMode ? 'Unlimited Selected' : 'Send Unlimited'}</span>
              </button>
            )}
          </div>

          <form onSubmit={(e) => void handleSendSubmit(e)} className="p-4 space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300 block">
                Select Player Account
              </label>
              <select
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
              >
                <option value="">-- Or enter email / UID below --</option>
                {dashboard.users.map((u) => (
                  <option key={u.ownerId} value={u.ownerId}>
                    {u.displayName} {u.email ? `(${u.email})` : `(${u.ownerId})`} —{' '}
                    {u.unlimited ? '∞ Unlimited' : `${u.balance} cr`}
                    {u.suspended ? ' [SUSPENDED]' : ''}
                  </option>
                ))}
              </select>
            </div>

            {!selectedUserId && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-300 block">
                  {creditActionMode === 'deduct' ? 'Player Email or User ID' : 'Recipient Email or User ID'}
                </label>
                <input
                  type="text"
                  value={manualEmailOrId}
                  onChange={(e) => setManualEmailOrId(e.target.value)}
                  placeholder="user@gmail.com or workspace-user"
                  className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
            )}

            {creditActionMode === 'send' && grantUnlimitedMode ? (
              <div className="rounded-xl bg-sky-950/50 border border-sky-500/40 p-3 flex items-center gap-2.5 text-xs text-sky-100">
                <InfinityIcon className="w-5 h-5 text-sky-400 shrink-0" />
                <span>
                  This player will receive <strong>Unlimited Credits (∞)</strong> and Enterprise tier access.
                </span>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-300 block">
                      {creditActionMode === 'deduct' ? 'Credits to Deduct' : 'Credits Amount'}
                    </label>
                    <input
                      type="number"
                      min={creditActionMode === 'deduct' && revokeUnlimitedMode ? 0 : 1}
                      max={100000}
                      value={sendAmount}
                      onChange={(e) => setSendAmount(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-300 block">Quick Presets</label>
                    <div className="flex items-center gap-1">
                      {(creditActionMode === 'deduct' ? ['20', '100', '500'] : ['100', '500', '2000']).map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setSendAmount(amt)}
                          className={`flex-1 py-2 rounded-lg text-[11px] font-mono ${
                            creditActionMode === 'deduct'
                              ? 'bg-rose-950/70 hover:bg-rose-900/70 border border-rose-800/60 text-rose-200'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                          }`}
                        >
                          {creditActionMode === 'deduct' ? `-${amt}` : `+${amt}`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {creditActionMode === 'deduct' && (
                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={revokeUnlimitedMode}
                      onChange={(e) => setRevokeUnlimitedMode(e.target.checked)}
                      className="rounded border-slate-700 bg-[#060911] text-rose-600"
                    />
                    <span>Also revoke Unlimited Credits (∞) if active</span>
                  </label>
                )}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-300 block">
                {creditActionMode === 'deduct' ? 'Deduction Reason' : 'Transfer Note'}
              </label>
              <input
                type="text"
                value={sendReason}
                onChange={(e) => setSendReason(e.target.value)}
                placeholder={creditActionMode === 'deduct' ? 'Reason for deduction' : 'Reason for grant'}
                className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
              />
            </div>

            <button
              type="submit"
              disabled={sending}
              className={`w-full py-2.5 rounded-xl disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 ${
                creditActionMode === 'deduct'
                  ? 'bg-rose-600 hover:bg-rose-500'
                  : grantUnlimitedMode
                  ? 'bg-violet-600 hover:bg-violet-500'
                  : 'bg-sky-600 hover:bg-sky-500'
              }`}
            >
              {sending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : creditActionMode === 'deduct' ? (
                <MinusCircle className="w-3.5 h-3.5" />
              ) : grantUnlimitedMode ? (
                <InfinityIcon className="w-3.5 h-3.5" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>
                {creditActionMode === 'deduct'
                  ? revokeUnlimitedMode
                    ? 'Deduct Credits & Revoke Unlimited'
                    : 'Deduct Credits Now'
                  : grantUnlimitedMode
                  ? 'Send Unlimited Credits Now'
                  : 'Send Credits Now'}
              </span>
            </button>
          </form>
        </div>
      </div>

      {/* Player Accounts & Moderation Table + Recent History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-2xl bg-[#0b1120] border border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 bg-[#080d18] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                Player Accounts &amp; Moderation ({dashboard.users.length})
              </h3>
              <span className="text-[11px] text-slate-400">
                Showing {filteredUsers.length} of {dashboard.users.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearchQuery}
                  onChange={(e) => setUserSearchQuery(e.target.value)}
                  placeholder="Search name, email, UID, phone..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#060911] border border-slate-800">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'active', label: 'Active' },
                    { id: 'unlimited', label: 'Unlimited' },
                    { id: 'suspended', label: 'Suspended' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setUserStatusFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                      userStatusFilter === tab.id
                        ? 'bg-violet-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#060911] text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Player</th>
                  <th className="px-4 py-2.5 font-medium">Credits</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium text-right">Account Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                      {dashboard.users.length === 0
                        ? 'No player accounts registered yet.'
                        : 'No users match the current search or filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const isRowBusy = userActionBusyId === u.ownerId;
                    const confirmingDelete = confirmDeleteUserId === u.ownerId;
                    return (
                      <tr key={u.ownerId} className="hover:bg-slate-900/40">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-white">{u.displayName}</div>
                          {u.email && (
                            <div className="text-[11px] text-slate-300 font-mono truncate max-w-[260px]">
                              {u.email}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-500 font-mono truncate max-w-[260px]">
                            UID: {u.ownerId}
                            {u.phone ? ` · ${u.phone}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono">
                          {u.unlimited ? (
                            <span className="inline-flex items-center gap-1 text-sky-300 font-semibold">
                              <InfinityIcon className="w-3.5 h-3.5" /> Unlimited
                            </span>
                          ) : (
                            <span className="text-amber-300 font-semibold">
                              {u.balance.toLocaleString()} cr
                            </span>
                          )}
                          <div className="text-[10px] text-slate-500 font-sans">
                            {u.tier} · Used {u.lifetimeUsed.toLocaleString()} · Granted {u.lifetimeGranted.toLocaleString()}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          {u.suspended ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/40 text-[10px] font-semibold text-rose-300">
                                <Ban className="w-3 h-3" /> Suspended
                              </span>
                              <div className="text-[10px] text-slate-400">
                                {u.suspendedUntil
                                  ? `Until ${new Date(u.suspendedUntil).toLocaleDateString()}`
                                  : 'Until restored'}
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                              Active
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedUserId(u.ownerId);
                                setCreditActionMode('send');
                              }}
                              className="px-2 py-1 rounded bg-sky-600/20 hover:bg-sky-600/40 border border-sky-500/40 text-[11px] text-sky-200 font-medium inline-flex items-center gap-1"
                              title="Send credits to this user"
                            >
                              <Send className="w-3 h-3" />
                              <span>Send</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setSelectedUserId(u.ownerId)}
                              className="px-2 py-1 rounded bg-slate-800 hover:bg-violet-600 text-[11px] text-white font-medium"
                              title="Select for credit transfer"
                            >
                              Select
                            </button>

                            <button
                              type="button"
                              disabled={isRowBusy}
                              onClick={() => {
                                setDeductTarget({
                                  ownerId: u.ownerId,
                                  displayName: u.displayName,
                                  balance: u.balance,
                                  unlimited: u.unlimited,
                                });
                                setModalDeductAmount(String(Math.min(50, Math.max(10, u.balance || 10))));
                                setModalRevokeUnlimited(false);
                                setModalDeductReason('Admin credit deduction');
                              }}
                              className="px-2 py-1 rounded bg-rose-600/20 hover:bg-rose-600/40 border border-rose-500/40 text-[11px] text-rose-200 font-medium inline-flex items-center gap-1"
                              title="Deduct credits from player"
                            >
                              <MinusCircle className="w-3 h-3" />
                              <span>Deduct</span>
                            </button>

                            {u.suspended ? (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => void handleRestoreAccount(u.ownerId, u.displayName)}
                                className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-[11px] text-white font-semibold inline-flex items-center gap-1"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Give Back</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => {
                                  const tomorrow = new Date(Date.now() + 7 * 86_400_000)
                                    .toISOString()
                                    .slice(0, 10);
                                  setSuspendTarget({
                                    ownerId: u.ownerId,
                                    displayName: u.displayName,
                                  });
                                  setSuspendUntilDate(tomorrow);
                                  setSuspendIndefinite(false);
                                  setSuspendReason('Suspended by Admin');
                                }}
                                className="px-2 py-1 rounded bg-amber-600/20 hover:bg-amber-600/40 border border-amber-500/40 text-[11px] text-amber-200 font-medium inline-flex items-center gap-1"
                              >
                                <Ban className="w-3 h-3" />
                                <span>Suspend</span>
                              </button>
                            )}

                            {confirmingDelete ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isRowBusy}
                                  onClick={() => void handleDeleteAccount(u.ownerId, u.displayName)}
                                  className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-[11px] text-white font-semibold"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(null)}
                                  className="px-1.5 py-1 rounded bg-slate-800 text-[11px] text-slate-300"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => setConfirmDeleteUserId(u.ownerId)}
                                className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-950 text-[11px] text-slate-300 hover:text-rose-200 inline-flex items-center gap-1"
                                title="Delete player account"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-2xl bg-[#0b1120] border border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 bg-[#080d18]">
            <h3 className="text-sm font-semibold text-white">Recent Request Log</h3>
          </div>
          <div className="divide-y divide-slate-800/80 max-h-72 overflow-y-auto">
            {dashboard.recentRequests.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">No credit request history yet.</div>
            ) : (
              dashboard.recentRequests.map((req) => (
                <div key={req.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="text-slate-200 font-medium truncate">
                      {req.requesterName} · +{req.credits.toLocaleString()} cr (₹{(req.amountInr ?? Math.round(req.credits * 0.2 * 100) / 100).toLocaleString()})
                    </div>
                    <div className="text-[10px] text-slate-500 truncate">
                      {req.packLabel} · {new Date(req.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase shrink-0 ${
                      req.status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : req.status === 'rejected'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {req.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Suspend Player Account Modal with Custom Date Picker */}
      {suspendTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1120] border border-amber-500/50 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#080d18]">
              <div className="flex items-center gap-2">
                <Ban className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-white">
                    Suspend Player Account
                  </h3>
                  <p className="text-[11px] text-slate-400">{suspendTarget.displayName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmSuspend(e)} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-sky-400" />
                  <span>Suspend Until Date (Admin Choice)</span>
                </label>
                <input
                  type="date"
                  disabled={suspendIndefinite}
                  value={suspendUntilDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setSuspendUntilDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-700 disabled:opacity-40 text-xs text-white focus:outline-none focus:border-violet-500"
                />
                <label className="flex items-center gap-2 text-xs text-slate-300 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={suspendIndefinite}
                    onChange={(e) => setSuspendIndefinite(e.target.checked)}
                    className="rounded border-slate-700 bg-[#060911] text-violet-600"
                  />
                  <span>Indefinite (stay suspended until I click Give Back)</span>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 block">
                  Suspension Reason
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder="Policy violation / payment check"
                  className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSuspendTarget(null)}
                  className="flex-1 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={userActionBusyId === suspendTarget.ownerId}
                  className="flex-1 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {userActionBusyId === suspendTarget.ownerId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Ban className="w-3.5 h-3.5" />
                  )}
                  <span>Confirm Suspend</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deduct Credits Modal */}
      {deductTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1120] border border-rose-500/50 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#080d18]">
              <div className="flex items-center gap-2">
                <MinusCircle className="w-5 h-5 text-rose-400" />
                <div>
                  <h3 className="font-display text-sm font-semibold text-white">
                    Deduct Credits
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {deductTarget.displayName} · Available:{' '}
                    {deductTarget.unlimited ? '∞ Unlimited' : `${deductTarget.balance.toLocaleString()} cr`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeductTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleConfirmModalDeduct(e)} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 block">
                  Credits to Deduct
                </label>
                <input
                  type="number"
                  min={modalRevokeUnlimited ? 0 : 1}
                  max={100000}
                  value={modalDeductAmount}
                  onChange={(e) => setModalDeductAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-700 text-xs text-white focus:outline-none focus:border-rose-500"
                />
                <div className="flex items-center gap-1.5 pt-1">
                  {['10', '20', '50', '100'].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setModalDeductAmount(amt)}
                      className="flex-1 py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900/70 border border-rose-800/60 text-[11px] font-mono text-rose-200"
                    >
                      -{amt}
                    </button>
                  ))}
                  {deductTarget.balance > 0 && (
                    <button
                      type="button"
                      onClick={() => setModalDeductAmount(String(deductTarget.balance))}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200"
                    >
                      All
                    </button>
                  )}
                </div>
              </div>

              {deductTarget.unlimited && (
                <label className="flex items-center gap-2 text-xs text-rose-200 cursor-pointer rounded-lg bg-rose-950/40 border border-rose-800/50 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={modalRevokeUnlimited}
                    onChange={(e) => setModalRevokeUnlimited(e.target.checked)}
                    className="rounded border-slate-700 bg-[#060911] text-rose-600"
                  />
                  <span>Revoke Unlimited Credits (∞)</span>
                </label>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300 block">
                  Deduction Reason
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={modalDeductReason}
                  onChange={(e) => setModalDeductReason(e.target.value)}
                  placeholder="Chargeback / adjustment / correction"
                  className="w-full px-3 py-2 rounded-lg bg-[#060911] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeductTarget(null)}
                  className="flex-1 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={userActionBusyId === deductTarget.ownerId}
                  className="flex-1 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {userActionBusyId === deductTarget.ownerId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <MinusCircle className="w-3.5 h-3.5" />
                  )}
                  <span>Confirm Deduct</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
