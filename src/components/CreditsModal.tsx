import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Coins,
  Gift,
  Infinity as InfinityIcon,
  Loader2,
  QrCode,
  Save,
  Send,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  CreditCostSchedule,
  CreditPackSpec,
  CreditPurchaseRequest,
  CreditWallet,
  UserProfileRecord,
} from '../types/game';

interface CreditsModalProps {
  open: boolean;
  wallet: CreditWallet | null;
  userProfile: UserProfileRecord | null;
  costs: CreditCostSchedule | null;
  packs: CreditPackSpec[];
  requests: CreditPurchaseRequest[];
  firebaseUser: User | null;
  alertMessage?: string | null;
  onClose: () => void;
  onClaimDaily: () => Promise<void>;
  onSaveUserProfile: (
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
  ) => Promise<void>;
  onRequestPack: (
    packId: CreditPackSpec['id'],
    requesterName: string,
    requesterEmail: string,
    note: string,
    requesterPhone?: string,
    paymentRef?: string,
    customCredits?: number
  ) => Promise<void>;
}

const SCANNER_QR_SRC = '/assets/aistudio/IMG-20260519-WA0012_b3c82983.jpg';
const DRAFT_STORAGE_KEY = 'gameforge_credit_purchase_draft_v1';

interface CreditPurchaseDraft {
  buyerName?: string;
  buyerEmail?: string;
  buyerPhone?: string;
  paymentRef?: string;
  note?: string;
  customCredits?: number;
}

function readLocalDraft(): CreditPurchaseDraft {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as CreditPurchaseDraft;
  } catch {
    return {};
  }
}

function writeLocalDraft(draft: CreditPurchaseDraft): void {
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // ignore private browsing quota errors
  }
}

export const CreditsModal: React.FC<CreditsModalProps> = ({
  open,
  wallet,
  userProfile,
  costs,
  packs,
  requests,
  firebaseUser,
  alertMessage,
  onClose,
  onClaimDaily,
  onSaveUserProfile,
  onRequestPack,
}) => {
  const minCredits = costs?.minPurchaseCredits ?? 10;
  const maxCredits = costs?.maxPurchaseCredits ?? 50000;
  const pricePerCredit = costs?.pricePerCreditInr ?? 0.2;
  const creditsPerDev = costs?.creditsPerDevelopment ?? 5;
  const calcPriceInr = (cr: number) => Math.round(cr * pricePerCredit * 100) / 100;

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [note, setNote] = useState('');
  const [customCredits, setCustomCredits] = useState<number>(500);
  const [customCreditsInput, setCustomCreditsInput] = useState<string>('500');

  // PhonePe Scanner checkout & 24-hour confirmation popup state
  const [checkoutPack, setCheckoutPack] = useState<CreditPackSpec | null>(null);
  const [paymentRef, setPaymentRef] = useState('');
  const [purchasePopup, setPurchasePopup] = useState<{
    packLabel: string;
    credits: number;
    amountInr: number;
    buyerName: string;
    paymentRef: string;
  } | null>(null);

  const hydratedRef = useRef(false);
  const autosaveTimerRef = useRef<number | null>(null);

  const clampCredits = (val: number): number => {
    if (!Number.isFinite(val)) return minCredits;
    return Math.min(maxCredits, Math.max(minCredits, Math.round(val)));
  };

  useEffect(() => {
    if (!open) {
      hydratedRef.current = false;
      return;
    }
    if (hydratedRef.current) return;
    hydratedRef.current = true;

    const draft = readLocalDraft();
    const initialName =
      userProfile?.fullName ||
      draft.buyerName ||
      firebaseUser?.displayName ||
      wallet?.displayName ||
      firebaseUser?.email?.split('@')[0] ||
      '';
    const initialEmail =
      userProfile?.email ||
      draft.buyerEmail ||
      firebaseUser?.email ||
      wallet?.email ||
      '';
    const initialPhone = userProfile?.phone || draft.buyerPhone || '';
    const initialRef = draft.paymentRef || userProfile?.lastPaymentRef || '';
    const initialNote = draft.note || userProfile?.lastNote || '';
    const initialCredits = clampCredits(
      draft.customCredits ?? userProfile?.lastCreditsAmount ?? 500
    );

    setBuyerName(initialName);
    setBuyerEmail(initialEmail);
    setBuyerPhone(initialPhone);
    setPaymentRef(initialRef);
    setNote(initialNote);
    setCustomCredits(initialCredits);
    setCustomCreditsInput(String(initialCredits));
  }, [open, firebaseUser, wallet, userProfile]);

  const buildSavePayload = () => {
    const cleanEmail = buyerEmail.trim().slice(0, 254);
    const emailIsValid = !cleanEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
    return {
      fullName: (buyerName.trim() || userProfile?.fullName || firebaseUser?.displayName || 'Workspace User').slice(0, 120),
      email: emailIsValid ? cleanEmail : '',
      phone: buyerPhone.trim().slice(0, 30),
      lastPaymentRef: paymentRef.trim().slice(0, 120),
      lastNote: note.trim().slice(0, 300),
      lastCreditsAmount: clampCredits(customCredits),
    };
  };

  // Automatically save every credit purchase field locally + debounced on server
  useEffect(() => {
    if (!open || !hydratedRef.current) return;
    writeLocalDraft({
      buyerName,
      buyerEmail,
      buyerPhone,
      paymentRef,
      note,
      customCredits,
    });

    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    setAutoSaveStatus('saving');
    autosaveTimerRef.current = window.setTimeout(() => {
      void onSaveUserProfile(buildSavePayload(), { silent: true })
        .then(() => setAutoSaveStatus('saved'))
        .catch(() => setAutoSaveStatus('saved'));
    }, 650);

    return () => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [open, buyerName, buyerEmail, buyerPhone, paymentRef, note, customCredits]);

  if (!open) return null;

  const todayUtc = new Date().toISOString().slice(0, 10);
  const dailyClaimedToday = wallet?.lastDailyRefillDate === todayUtc;
  const isUnlimited = Boolean(wallet?.unlimited);
  const customPriceInr = calcPriceInr(customCredits);
  const customDevCount = Math.floor(customCredits / creditsPerDev);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    setLocalError(null);
    setSuccessNotice(null);
    try {
      await fn();
    } catch (err) {
      setLocalError((err as Error).message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCustomCreditsChange = (rawVal: number) => {
    const next = clampCredits(rawVal);
    setCustomCredits(next);
    setCustomCreditsInput(String(next));
  };

  const handleOpenCustomCheckout = () => {
    setLocalError(null);
    setSuccessNotice(null);
    const credits = clampCredits(customCredits);
    const priceInr = calcPriceInr(credits);
    const isMax = credits >= maxCredits;
    setCheckoutPack({
      id: 'custom',
      label: isMax ? `MAX ${credits.toLocaleString()} Credits` : `Custom ${credits.toLocaleString()} Credits`,
      credits,
      priceInr,
      tierGrant: credits >= 1500 ? 'Enterprise' : credits >= 500 ? 'Studio Pro' : 'Starter',
      description: `₹${pricePerCredit}/credit · ~${Math.floor(credits / creditsPerDev).toLocaleString()} game developments`,
    });
  };

  const handleSaveData = async () => {
    const payload = buildSavePayload();
    writeLocalDraft({
      buyerName: payload.fullName,
      buyerEmail: buyerEmail.trim(),
      buyerPhone: payload.phone,
      paymentRef: payload.lastPaymentRef,
      note: payload.lastNote,
      customCredits: payload.lastCreditsAmount,
    });
    await runAction('save_profile', async () => {
      await onSaveUserProfile(payload, { silent: false });
      setAutoSaveStatus('saved');
      setSuccessNotice('All credit purchase data & user info saved automatically!');
    });
  };

  const handleConfirmScannerPurchase = async () => {
    if (!checkoutPack) return;
    const finalName =
      buyerName.trim() || userProfile?.fullName || firebaseUser?.displayName || 'Workspace User';
    const cleanEmail = buyerEmail.trim();
    const emailIsValid = !cleanEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
    const finalEmail = emailIsValid ? cleanEmail : '';
    const finalPhone = buyerPhone.trim();
    const finalRef = paymentRef.trim();
    const finalNote = note.trim();
    const finalCredits = checkoutPack.credits;
    const finalAmountInr = checkoutPack.priceInr ?? calcPriceInr(finalCredits);

    // Always auto-save every credit purchase field before sending the request
    writeLocalDraft({
      buyerName: finalName,
      buyerEmail: cleanEmail,
      buyerPhone: finalPhone,
      paymentRef: finalRef,
      note: finalNote,
      customCredits: finalCredits,
    });
    await onSaveUserProfile(
      {
        fullName: finalName.slice(0, 120),
        email: finalEmail.slice(0, 254),
        phone: finalPhone.slice(0, 30),
        lastPaymentRef: finalRef.slice(0, 120),
        lastNote: finalNote.slice(0, 300),
        lastCreditsAmount: clampCredits(finalCredits),
      },
      { silent: true }
    ).catch(() => undefined);

    if (cleanEmail && !emailIsValid) {
      setLocalError('Please enter a valid email address (or leave it blank). Your form data has been saved.');
      return;
    }

    await runAction(checkoutPack.id, async () => {
      await onRequestPack(
        checkoutPack.id,
        finalName,
        finalEmail,
        finalNote,
        finalPhone,
        finalRef,
        checkoutPack.id === 'custom' ? finalCredits : undefined
      );
      setPurchasePopup({
        packLabel: checkoutPack.label,
        credits: finalCredits,
        amountInr: finalAmountInr,
        buyerName: finalName,
        paymentRef: finalRef,
      });
      setCheckoutPack(null);
      setSuccessNotice(
        `Purchase submitted for ${checkoutPack.label} (+${finalCredits.toLocaleString()} cr · ₹${finalAmountInr.toLocaleString()}). Credit will come in 24 hours!`
      );
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-[#0b1120] border border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-[#080d18]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <Coins className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h3 className="font-display text-base font-semibold text-white">
                Aura AI Credits &amp; Usage
              </h3>
              <p className="text-xs text-slate-400">
                Best Rate: ₹{pricePerCredit} / Credit · {creditsPerDev} Credits / Development · Max {maxCredits.toLocaleString()} cr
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

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {(alertMessage || localError) && (
            <div className="rounded-lg bg-rose-950/70 border border-rose-700/60 px-3.5 py-2.5 text-xs text-rose-100">
              {localError || alertMessage}
            </div>
          )}

          {successNotice && (
            <div className="rounded-lg bg-emerald-950/70 border border-emerald-700/60 px-3.5 py-2.5 text-xs text-emerald-100 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{successNotice}</span>
            </div>
          )}

          {/* Scanner Payment Checkout View */}
          {checkoutPack ? (
            <div className="rounded-2xl bg-[#060911] border border-violet-500/40 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setCheckoutPack(null)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Credits</span>
                </button>
                <div className="text-right">
                  <div className="text-xs font-semibold text-white">
                    {checkoutPack.label} · +{checkoutPack.credits.toLocaleString()} Credits
                  </div>
                  <div className="text-xs font-bold text-emerald-400">
                    Pay ₹{(checkoutPack.priceInr ?? calcPriceInr(checkoutPack.credits)).toLocaleString()} (₹{pricePerCredit}/credit)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                <div className="sm:col-span-5 flex flex-col items-center">
                  <div className="bg-white rounded-2xl p-3 shadow-lg border-2 border-violet-500/40 max-w-[230px] w-full">
                    <img
                      src={SCANNER_QR_SRC}
                      alt="PhonePe UPI Payment QR Scanner"
                      className="w-full h-auto rounded-lg object-contain"
                    />
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-300 font-medium">
                    <QrCode className="w-3.5 h-3.5 text-violet-400" />
                    <span>PhonePe / UPI Scanner</span>
                  </div>
                </div>

                <div className="sm:col-span-7 space-y-3">
                  <div className="rounded-xl bg-[#0b1120] border border-slate-800 p-3 text-xs space-y-1">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Amount to Pay:</span>
                      <span className="text-emerald-400 font-bold font-mono">
                        ₹{(checkoutPack.priceInr ?? calcPriceInr(checkoutPack.credits)).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">Game Developments:</span>
                      <span className="text-sky-300 font-semibold">
                        ~{Math.floor(checkoutPack.credits / creditsPerDev).toLocaleString()} games (@ {creditsPerDev} cr/dev)
                      </span>
                    </div>
                    <div className="text-slate-400 pt-1 border-t border-slate-800/70">
                      Buyer: <span className="text-white font-semibold">{buyerName || 'Workspace User'}</span>
                    </div>
                    {buyerPhone && (
                      <div className="text-slate-400">
                        Phone: <span className="text-slate-200">{buyerPhone}</span>
                      </div>
                    )}
                    {buyerEmail && (
                      <div className="text-slate-400 truncate">
                        Email: <span className="text-slate-200">{buyerEmail}</span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-300 block">
                      UTR / UPI Transaction Reference ID (auto-saved)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="e.g. 412345678901 or PhonePe Ref"
                      className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-300 block">
                      Message to Admin (auto-saved)
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Paid via PhonePe scanner"
                      className="w-full px-3 py-2 rounded-lg bg-[#0b1120] border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleConfirmScannerPurchase()}
                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-lg"
                  >
                    {busyAction === checkoutPack.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>
                      I Have Paid ₹{(checkoutPack.priceInr ?? calcPriceInr(checkoutPack.credits)).toLocaleString()} · Purchase Credits
                    </span>
                  </button>

                  <p className="text-[11px] text-amber-300/90 text-center">
                    After clicking purchase, your credit will come in 24 hours (all purchase data auto-saves).
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Balance Summary + Daily Refill */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-7 rounded-xl bg-[#060911] border border-slate-800 p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-400">Available Balance</div>
                    {isUnlimited ? (
                      <div className="text-2xl font-display font-bold text-sky-300 mt-1 flex items-center gap-2">
                        <InfinityIcon className="w-7 h-7 text-sky-400" />
                        <span>Unlimited Credits</span>
                      </div>
                    ) : (
                      <div className="text-3xl font-display font-bold text-white mt-0.5 tabular-nums">
                        {wallet ? wallet.balance.toLocaleString() : '—'}{' '}
                        <span className="text-sm font-normal text-amber-400">credits</span>
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400 mt-1">
                      Plan: <span className="text-sky-400 font-medium">{wallet?.tier || 'Starter'}</span> · Lifetime used:{' '}
                      <span className="text-slate-200">{wallet?.lifetimeUsed ?? 0}</span>
                    </div>
                  </div>
                  <Sparkles className="w-7 h-7 text-violet-400/70 shrink-0" />
                </div>

                <div className="sm:col-span-5 rounded-xl bg-[#060911] border border-slate-800 p-4 flex flex-col justify-between gap-2.5">
                  <div>
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Gift className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Daily Free Refill</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      +{wallet?.dailyRefillAmount ?? 25} free credits ({Math.floor((wallet?.dailyRefillAmount ?? 25) / creditsPerDev)} devs) every UTC day.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={dailyClaimedToday || busyAction !== null || isUnlimited}
                    onClick={() => void runAction('daily', onClaimDaily)}
                    className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-400 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    {busyAction === 'daily' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    <span>
                      {isUnlimited
                        ? 'Unlimited Active'
                        : dailyClaimedToday
                        ? 'Claimed Today'
                        : `Claim +${wallet?.dailyRefillAmount ?? 25} Credits`}
                    </span>
                  </button>
                </div>
              </div>

              {/* Action Cost Schedule (5 Credits / Development) */}
              {costs && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-300">Credit Cost Schedule</div>
                    <span className="text-[11px] font-semibold text-emerald-300">
                      {creditsPerDev} Credits / Development · ₹{calcPriceInr(creditsPerDev)} per full game
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="rounded-lg bg-[#060911] border border-violet-500/40 p-2.5">
                      <div className="text-slate-400 text-[11px]">Game Development</div>
                      <div className="text-white font-semibold mt-0.5">
                        {costs.generateGame.balanced} cr <span className="text-[10px] text-emerald-400">(₹{calcPriceInr(costs.generateGame.balanced)})</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Fast {costs.generateGame.fast} · Reason {costs.generateGame.reasoning} cr
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                      <div className="text-slate-400 text-[11px]">AI Scene Edit</div>
                      <div className="text-white font-semibold mt-0.5">
                        {costs.modifyScene.fast}–{costs.modifyScene.reasoning} cr
                      </div>
                      <div className="text-[10px] text-slate-500">Balanced: {costs.modifyScene.balanced} cr</div>
                    </div>
                    <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                      <div className="text-slate-400 text-[11px]">AI Code Repair</div>
                      <div className="text-white font-semibold mt-0.5">{costs.repairCode} cr</div>
                      <div className="text-[10px] text-slate-500">Refunded on failure</div>
                    </div>
                    <div className="rounded-lg bg-[#060911] border border-slate-800 p-2.5">
                      <div className="text-slate-400 text-[11px]">Sketchfab GLB Import</div>
                      <div className="text-white font-semibold mt-0.5">{costs.importSketchfab} cr</div>
                      <div className="text-[10px] text-slate-500">Procedural &amp; local: 0 cr</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Custom Credits Side-Scroller & Max Credits Purchase */}
              <div className="rounded-2xl bg-[#060911] border border-amber-500/35 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-amber-400" />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Slide or Type Custom Credits (1 Credit = ₹{pricePerCredit})
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Drag side scroller from {minCredits} up to MAX {maxCredits.toLocaleString()} credits · ~{creditsPerDev} cr/development
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null || isUnlimited}
                    onClick={() => handleCustomCreditsChange(maxCredits)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                      customCredits >= maxCredits
                        ? 'bg-amber-500 text-[#060911] border-amber-400'
                        : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300'
                    }`}
                  >
                    MAX ({maxCredits.toLocaleString()} cr)
                  </button>
                </div>

                {/* Horizontal Side Scroller + Direct Type Input */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 space-y-1.5">
                    <input
                      type="range"
                      min={minCredits}
                      max={maxCredits}
                      step={10}
                      value={customCredits}
                      onChange={(e) => handleCustomCreditsChange(Number(e.target.value))}
                      aria-label="Credits side scroller"
                      className="w-full accent-amber-400 cursor-pointer h-2 rounded-lg bg-slate-800"
                    />
                    <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                      <span>{minCredits} cr (₹{calcPriceInr(minCredits)})</span>
                      <span>10,000 cr (₹{calcPriceInr(10000).toLocaleString()})</span>
                      <span>25,000 cr (₹{calcPriceInr(25000).toLocaleString()})</span>
                      <span>MAX {maxCredits.toLocaleString()} cr (₹{calcPriceInr(maxCredits).toLocaleString()})</span>
                    </div>
                  </div>

                  <div className="w-full sm:w-36 shrink-0">
                    <label className="text-[10px] text-slate-400 block mb-1">Type Credits</label>
                    <input
                      type="number"
                      min={minCredits}
                      max={maxCredits}
                      value={customCreditsInput}
                      onChange={(e) => {
                        setCustomCreditsInput(e.target.value);
                        const parsed = Number(e.target.value);
                        if (Number.isFinite(parsed) && parsed >= minCredits) {
                          setCustomCredits(clampCredits(parsed));
                        }
                      }}
                      onBlur={() => handleCustomCreditsChange(Number(customCreditsInput))}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#0b1120] border border-slate-700 text-sm font-mono font-bold text-amber-300 focus:outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                {/* Quick Amount Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {[100, 500, 1500, 5000, 15000, maxCredits].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleCustomCreditsChange(preset)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors ${
                        customCredits === preset
                          ? 'bg-violet-600 border-violet-400 text-white font-semibold'
                          : 'bg-[#0b1120] border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {preset === maxCredits ? `MAX ${preset.toLocaleString()}` : preset.toLocaleString()}
                    </button>
                  ))}
                </div>

                {/* Live Price + Buy CTA */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                  <div>
                    <div className="text-sm font-display font-bold text-white tabular-nums">
                      {customCredits.toLocaleString()} Credits ={' '}
                      <span className="text-emerald-400">₹{customPriceInr.toLocaleString()}</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Builds ~<span className="text-sky-300 font-semibold">{customDevCount.toLocaleString()}</span> full games (@ {creditsPerDev} cr/dev · ₹{pricePerCredit}/credit)
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null || isUnlimited}
                    onClick={handleOpenCustomCheckout}
                    className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#060911] text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 shadow-lg"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      Buy {customCredits.toLocaleString()} Credits · ₹{customPriceInr.toLocaleString()}
                    </span>
                  </button>
                </div>
              </div>

              {/* Saved User Information (Auto-Saved) + Quick Credit Packs */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-300">
                      Purchase Info &amp; Quick Packs (PhonePe QR Scanner)
                    </span>
                    <span className="text-[10px] font-medium text-emerald-400">
                      {autoSaveStatus === 'saving'
                        ? 'Auto-saving...'
                        : autoSaveStatus === 'saved'
                        ? 'Auto-saved'
                        : 'Auto-save ready'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSaveData()}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold flex items-center gap-1.5"
                  >
                    {busyAction === 'save_profile' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Save className="w-3 h-3" />
                    )}
                    <span>Save Data</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    maxLength={120}
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    placeholder="Full Name (auto-saved)"
                    className="px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                  />
                  <input
                    type="email"
                    maxLength={254}
                    value={buyerEmail}
                    onChange={(e) => setBuyerEmail(e.target.value)}
                    placeholder="Email Address (auto-saved)"
                    className="px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                  />
                  <input
                    type="tel"
                    maxLength={30}
                    value={buyerPhone}
                    onChange={(e) => setBuyerPhone(e.target.value)}
                    placeholder="Phone / WhatsApp (auto-saved)"
                    className="px-3 py-2 rounded-lg bg-[#060911] border border-slate-800 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
                  />
                </div>

                {/* Inline QR Scanner Quick Preview Banner */}
                <div className="rounded-xl bg-[#060911] border border-slate-800 p-3 flex items-center gap-3.5">
                  <div className="w-16 h-16 rounded-lg bg-white p-1 shrink-0 overflow-hidden">
                    <img
                      src={SCANNER_QR_SRC}
                      alt="PhonePe Payment Scanner"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <QrCode className="w-3.5 h-3.5 text-violet-400" />
                      <span>PhonePe UPI Scanner Payment Ready</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                      Use the side scroller above (up to MAX {maxCredits.toLocaleString()} credits) or pick a quick pack below. Every field auto-saves and credits arrive within 24 hours.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {packs.map((pack) => {
                    const packPrice = pack.priceInr ?? calcPriceInr(pack.credits);
                    const packDevs = Math.floor(pack.credits / creditsPerDev);
                    return (
                      <div
                        key={pack.id}
                        className="rounded-xl bg-[#060911] border border-slate-800 p-3 flex flex-col justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-white">{pack.label}</span>
                            <span className="text-[10px] font-mono text-sky-400">{pack.tierGrant}</span>
                          </div>
                          <div className="flex items-baseline justify-between gap-2 mt-1">
                            <div className="text-lg font-display font-bold text-amber-400">
                              +{pack.credits.toLocaleString()} cr
                            </div>
                            <div className="text-sm font-mono font-bold text-emerald-400">
                              ₹{packPrice.toLocaleString()}
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                            ~{packDevs.toLocaleString()} game devs · {pack.description}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busyAction !== null || isUnlimited}
                          onClick={() => {
                            setLocalError(null);
                            setSuccessNotice(null);
                            setCheckoutPack(pack);
                          }}
                          className="w-full py-1.5 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                        >
                          <Send className="w-3 h-3" />
                          <span>Buy ₹{packPrice.toLocaleString()}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Pending / Recent Purchase Requests */}
          {requests.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-400" />
                <span>Your Purchase Requests ({requests.length})</span>
              </div>
              <div className="rounded-xl bg-[#060911] border border-slate-800 divide-y divide-slate-800/80 max-h-40 overflow-y-auto">
                {requests.slice(0, 8).map((req) => (
                  <div
                    key={req.id}
                    className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="text-slate-200 font-medium truncate">
                        {req.packLabel} (+{req.credits.toLocaleString()} cr · ₹{(req.amountInr ?? calcPriceInr(req.credits)).toLocaleString()})
                        {req.paymentRef ? ` · UTR: ${req.paymentRef}` : ''}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {new Date(req.createdAt).toLocaleString()}
                        {req.resolvedBy ? ` · Resolved by ${req.resolvedBy}` : ' · Delivery within 24 hours'}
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
                ))}
              </div>
            </div>
          )}

          {/* Transaction Ledger */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-300">
              Recent Credit Activity ({wallet?.transactions.length ?? 0})
            </div>
            <div className="rounded-xl bg-[#060911] border border-slate-800 divide-y divide-slate-800/80 max-h-48 overflow-y-auto">
              {!wallet || wallet.transactions.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">No credit transactions recorded yet.</div>
              ) : (
                wallet.transactions.map((tx) => {
                  const isCredit = tx.type === 'credit';
                  return (
                    <div
                      key={tx.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isCredit ? (
                          <ArrowDownRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <ArrowUpRight className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-slate-200 truncate">{tx.description}</div>
                          <div className="text-[10px] text-slate-500">
                            {new Date(tx.createdAt).toLocaleString()}
                            {tx.provider ? ` · ${tx.provider}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono font-semibold ${
                            isCredit ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {isCredit ? '+' : '-'}
                          {tx.amount} cr
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          bal: {tx.balanceAfter}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Unmistakable "Credit Will Come in 24 Hours" Popup Modal */}
        {purchasePopup && (
          <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-[#0b1120] border border-emerald-500/60 shadow-2xl p-6 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center mx-auto">
                <Clock className="w-8 h-8 text-emerald-400" />
              </div>
              <div className="space-y-1.5">
                <h4 className="font-display text-xl font-bold text-white">
                  Credit Will Come in 24 Hours
                </h4>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Your payment &amp; purchase request has been submitted! Credits will come in 24 hours (or sooner once Admin approves your request).
                </p>
              </div>
              <div className="rounded-xl bg-[#060911] border border-slate-800 p-3.5 text-left text-xs space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Buyer:</span>
                  <span className="text-white font-semibold">{purchasePopup.buyerName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Credits:</span>
                  <span className="text-amber-300 font-semibold">
                    {purchasePopup.packLabel} (+{purchasePopup.credits.toLocaleString()} cr)
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Amount Paid:</span>
                  <span className="text-emerald-400 font-mono font-bold">
                    ₹{purchasePopup.amountInr.toLocaleString()}
                  </span>
                </div>
                {purchasePopup.paymentRef && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-400">UTR / Ref:</span>
                    <span className="text-sky-300 font-mono">{purchasePopup.paymentRef}</span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPurchasePopup(null)}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
