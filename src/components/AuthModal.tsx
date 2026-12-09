import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Infinity as InfinityIcon,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Save,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { CreditWallet, UserProfileRecord } from '../types/game';

interface AuthModalProps {
  open: boolean;
  user: User | null;
  wallet: CreditWallet | null;
  userProfile: UserProfileRecord | null;
  onClose: () => void;
  onGoogleSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onUnlockUnlimited: (password: string) => Promise<void>;
  onSaveUserProfile: (payload: {
    fullName: string;
    email?: string;
    phone?: string;
    upiOrPaymentName?: string;
    bio?: string;
  }) => Promise<void>;
  onOpenAdminDashboard: () => void;
}

const OWNER_EMAIL = 'arryanprratap@gmail.com';

export const AuthModal: React.FC<AuthModalProps> = ({
  open,
  user,
  wallet,
  userProfile,
  onClose,
  onGoogleSignIn,
  onSignOut,
  onUnlockUnlimited,
  onSaveUserProfile,
  onOpenAdminDashboard,
}) => {
  const [busy, setBusy] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [ownerPassword, setOwnerPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [upiOrPaymentName, setUpiOrPaymentName] = useState('');
  const [bio, setBio] = useState('');

  useEffect(() => {
    if (!open) return;
    setFullName(
      userProfile?.fullName ||
        user?.displayName ||
        wallet?.displayName ||
        ''
    );
    setEmail(userProfile?.email || user?.email || wallet?.email || '');
    setPhone(userProfile?.phone || '');
    setUpiOrPaymentName(userProfile?.upiOrPaymentName || '');
    setBio(userProfile?.bio || '');
  }, [open, userProfile, user, wallet]);

  if (!open) return null;

  const isOwnerGoogleAccount =
    Boolean(user?.emailVerified) && user?.email?.toLowerCase() === OWNER_EMAIL;

  const handleSignIn = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await onGoogleSignIn();
      setSuccessMsg('Signed in with Google.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await onSignOut();
      setOwnerPassword('');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerPassword) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await onUnlockUnlimited(ownerPassword);
      setOwnerPassword('');
      setSuccessMsg('Unlimited Credits and Owner Admin access unlocked.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDataSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = fullName.trim();
    if (!cleanName) {
      setErrorMsg('Please enter your Full Name before saving.');
      return;
    }
    setSavingProfile(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await onSaveUserProfile({
        fullName: cleanName.slice(0, 120),
        email: email.trim().slice(0, 254),
        phone: phone.trim().slice(0, 30),
        upiOrPaymentName: upiOrPaymentName.trim().slice(0, 120),
        bio: bio.trim().slice(0, 240),
      });
      setSuccessMsg('User information saved! It will stay saved across sessions.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-[#0b1120] border border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#080d18] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-violet-500/15 border border-violet-500/30 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-violet-400" />
            </div>
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Account, Saved Info &amp; Access
              </h3>
              <p className="text-xs text-slate-400">
                Google Authentication + persistent user profile storage
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="rounded-lg bg-rose-950/70 border border-rose-700/60 px-3.5 py-2.5 text-xs text-rose-100">
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="rounded-lg bg-emerald-950/70 border border-emerald-700/60 px-3.5 py-2.5 text-xs text-emerald-100 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {!user ? (
            <div className="space-y-3">
              <div className="rounded-xl bg-[#060911] border border-slate-800 p-3.5 text-xs text-slate-300 leading-relaxed">
                Sign in with your Google account to sync your credit wallet and saved user profile across sessions, or save your creator details below right away.
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignIn()}
                className="w-full py-2.5 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                <span>Continue with Google</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl bg-[#060911] border border-slate-800 p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'User'}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full border border-slate-700 shrink-0 object-cover"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-violet-600/30 border border-violet-500/40 flex items-center justify-center text-sm font-bold text-violet-200 shrink-0">
                      {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">
                      {user.displayName || 'Creator'}
                    </div>
                    <div className="text-xs text-slate-400 truncate">{user.email}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>

              {isOwnerGoogleAccount && (
                <div className="rounded-xl bg-gradient-to-br from-violet-950/60 to-sky-950/40 border border-violet-500/40 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <InfinityIcon className="w-4 h-4 text-sky-400" />
                      <span className="text-xs font-semibold text-white">
                        Owner Account Verified
                      </span>
                    </div>
                    {wallet?.unlimited && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300">
                        UNLIMITED ACTIVE
                      </span>
                    )}
                  </div>

                  {wallet?.unlimited ? (
                    <div className="space-y-2.5">
                      <p className="text-xs text-slate-300">
                        Your account has unlimited AI game generation, scene edits, and code repairs enabled.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenAdminDashboard();
                        }}
                        className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold"
                      >
                        Open Admin Dashboard
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-2.5">
                      <p className="text-xs text-slate-300">
                        Enter your owner password to activate Unlimited Credits and Admin access on this account:
                      </p>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <KeyRound className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="password"
                            value={ownerPassword}
                            onChange={(e) => setOwnerPassword(e.target.value)}
                            placeholder="Owner password"
                            className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#060911] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={busy || !ownerPassword}
                          className="px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold shrink-0"
                        >
                          {busy ? 'Verifying...' : 'Unlock'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Save Data — Persistent User Information */}
          <form
            onSubmit={(e) => void handleSaveDataSubmit(e)}
            className="rounded-xl bg-[#060911] border border-slate-800 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserIcon className="w-4 h-4 text-sky-400" />
                <span className="text-xs font-semibold text-white">
                  Save Data · User Information
                </span>
              </div>
              {userProfile?.updatedAt && (
                <span className="text-[10px] text-emerald-400">
                  Saved {new Date(userProfile.updatedAt).toLocaleDateString()}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Full Name *</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your name"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Phone / WhatsApp</label>
                <input
                  type="tel"
                  maxLength={30}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98XXXXXXXX"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Email Address</label>
                <input
                  type="email"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">UPI / Payer Name</label>
                <input
                  type="text"
                  maxLength={120}
                  value={upiOrPaymentName}
                  onChange={(e) => setUpiOrPaymentName(e.target.value)}
                  placeholder="Name on PhonePe / UPI"
                  className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Creator Bio / Notes (optional)</label>
              <input
                type="text"
                maxLength={240}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="3D indie dev, racing & action games"
                className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
              />
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              {savingProfile ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{savingProfile ? 'Saving Data...' : 'Save Data'}</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
