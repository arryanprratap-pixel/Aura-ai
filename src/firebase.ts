import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { CreditPackSpec, CreditPurchaseRequest, CreditWallet } from './types/game';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_ADMIN_EMAILS = [
  'arryanprratap@gmail.com',
  'minecorer@gmail.com',
];

export function isAdminEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  return Boolean(clean && BOOTSTRAPPED_ADMIN_EMAILS.includes(clean));
}

export async function checkIsFirestoreAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (isAdminEmail(user.email)) return true;
  if (!VALID_ID_RE.test(user.uid)) return false;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    return adminSnap.exists();
  } catch {
    return false;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGooglePopup(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeId(raw: string, fallbackPrefix = 'id'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (VALID_ID_RE.test(cleaned)) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function timestampToIso(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value;
  if (value && typeof value === 'object' && 'toDate' in value) {
    const fn = (value as { toDate?: () => Date }).toDate;
    if (typeof fn === 'function') {
      return fn.call(value).toISOString();
    }
  }
  return new Date().toISOString();
}

export interface FirestoreUserProfileDoc {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  phone?: string;
  upiOrPaymentName?: string;
  bio?: string;
  unlimited: boolean;
  suspended?: boolean;
  suspendedUntil?: string;
  suspensionReason?: string;
  tier: 'Starter' | 'Studio Pro' | 'Enterprise';
  balance?: number;
  lifetimeUsed?: number;
  lifetimeGranted?: number;
  createdAt: string;
  updatedAt: string;
}

export async function syncUserProfileToFirestore(
  user: User,
  wallet?: CreditWallet | null,
  extraProfile?: {
    fullName?: string;
    phone?: string;
    upiOrPaymentName?: string;
    bio?: string;
  }
): Promise<void> {
  if (!user.emailVerified || !VALID_ID_RE.test(user.uid)) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const displayName = (
    extraProfile?.fullName ||
    user.displayName ||
    user.email?.split('@')[0] ||
    'Creator'
  ).slice(0, 120);
  const email = (user.email || '').slice(0, 254);
  if (email.length < 3) return;
  const photoURL =
    typeof user.photoURL === 'string' && user.photoURL.length > 0
      ? user.photoURL.slice(0, 512)
      : undefined;
  const phone = extraProfile?.phone ? extraProfile.phone.slice(0, 30) : undefined;
  const upiOrPaymentName = extraProfile?.upiOrPaymentName
    ? extraProfile.upiOrPaymentName.slice(0, 120)
    : undefined;
  const bio = extraProfile?.bio ? extraProfile.bio.slice(0, 240) : undefined;
  const callerIsAdmin = await checkIsFirestoreAdmin(user);

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      const safeStarterBalance = Math.min(20, Math.max(0, Math.floor(wallet?.balance ?? 20)));
      const safeStarterGranted = Math.min(
        20,
        Math.max(0, Math.floor(wallet?.lifetimeGranted ?? 20))
      );
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        email,
        unlimited: callerIsAdmin ? Boolean(wallet?.unlimited) : false,
        tier: callerIsAdmin ? wallet?.tier || 'Starter' : 'Starter',
        balance: callerIsAdmin && wallet ? Math.max(0, Math.floor(wallet.balance)) : safeStarterBalance,
        lifetimeUsed: callerIsAdmin && wallet ? Math.max(0, Math.floor(wallet.lifetimeUsed)) : 0,
        lifetimeGranted:
          callerIsAdmin && wallet
            ? Math.max(0, Math.floor(wallet.lifetimeGranted))
            : safeStarterGranted,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      if (phone !== undefined) payload.phone = phone;
      if (upiOrPaymentName !== undefined) payload.upiOrPaymentName = upiOrPaymentName;
      if (bio !== undefined) payload.bio = bio;
      await setDoc(ref, payload);
    } else {
      const patch: Record<string, unknown> = {
        displayName,
        email,
        updatedAt: serverTimestamp(),
      };
      if (photoURL) patch.photoURL = photoURL;
      if (phone !== undefined) patch.phone = phone;
      if (upiOrPaymentName !== undefined) patch.upiOrPaymentName = upiOrPaymentName;
      if (bio !== undefined) patch.bio = bio;
      if (callerIsAdmin && wallet) {
        patch.balance = Math.max(0, Math.floor(wallet.balance));
        patch.lifetimeUsed = Math.max(0, Math.floor(wallet.lifetimeUsed));
        patch.lifetimeGranted = Math.max(0, Math.floor(wallet.lifetimeGranted));
        patch.unlimited = Boolean(wallet.unlimited);
        patch.tier = wallet.unlimited ? 'Enterprise' : wallet.tier;
      }
      await updateDoc(ref, patch);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createCreditRequestInFirestore(params: {
  requestId: string;
  user: User;
  requesterName: string;
  requesterPhone?: string;
  paymentRef?: string;
  pack: CreditPackSpec;
  note: string;
}): Promise<void> {
  if (!params.user.emailVerified) return;
  const safeId = sanitizeId(params.requestId, 'creq');
  const path = `creditRequests/${safeId}`;
  try {
    await setDoc(doc(db, 'creditRequests', safeId), {
      id: safeId,
      requesterUid: params.user.uid,
      requesterName: (params.requesterName || params.user.displayName || 'Creator').slice(0, 120),
      requesterEmail: (params.user.email || 'user@gameforge.ai').slice(0, 254),
      requesterPhone: (params.requesterPhone || '').slice(0, 30),
      paymentRef: (params.paymentRef || '').slice(0, 120),
      packId: params.pack.id,
      packLabel: params.pack.label.slice(0, 80),
      credits: Math.floor(params.pack.credits),
      note: params.note.slice(0, 300),
      status: 'pending',
      resolvedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchAllUsersFromFirestoreAdmin(): Promise<FirestoreUserProfileDoc[]> {
  const user = auth.currentUser;
  if (!(await checkIsFirestoreAdmin(user))) {
    return [];
  }
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(250));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        uid: typeof raw.uid === 'string' && raw.uid ? raw.uid : d.id,
        displayName:
          typeof raw.displayName === 'string' && raw.displayName
            ? raw.displayName
            : typeof raw.email === 'string'
              ? raw.email.split('@')[0]
              : d.id,
        email: typeof raw.email === 'string' ? raw.email : '',
        photoURL: typeof raw.photoURL === 'string' ? raw.photoURL : undefined,
        phone: typeof raw.phone === 'string' ? raw.phone : '',
        upiOrPaymentName:
          typeof raw.upiOrPaymentName === 'string' ? raw.upiOrPaymentName : '',
        bio: typeof raw.bio === 'string' ? raw.bio : '',
        unlimited: Boolean(raw.unlimited),
        suspended: Boolean(raw.suspended),
        suspendedUntil:
          typeof raw.suspendedUntil === 'string' && raw.suspendedUntil
            ? raw.suspendedUntil
            : undefined,
        suspensionReason:
          typeof raw.suspensionReason === 'string' && raw.suspensionReason
            ? raw.suspensionReason
            : undefined,
        tier:
          raw.tier === 'Enterprise' || raw.tier === 'Studio Pro' || raw.tier === 'Starter'
            ? raw.tier
            : 'Starter',
        balance: typeof raw.balance === 'number' ? raw.balance : undefined,
        lifetimeUsed: typeof raw.lifetimeUsed === 'number' ? raw.lifetimeUsed : undefined,
        lifetimeGranted: typeof raw.lifetimeGranted === 'number' ? raw.lifetimeGranted : undefined,
        createdAt: timestampToIso(raw.createdAt),
        updatedAt: timestampToIso(raw.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllCreditRequestsFromFirestoreAdmin(): Promise<CreditPurchaseRequest[]> {
  const user = auth.currentUser;
  if (!(await checkIsFirestoreAdmin(user))) {
    return [];
  }
  const path = 'creditRequests';
  try {
    const q = query(collection(db, path), limit(250));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      const credits = typeof raw.credits === 'number' ? Math.max(1, Math.floor(raw.credits)) : 100;
      const packId =
        raw.packId === 'pack_100' ||
        raw.packId === 'pack_500' ||
        raw.packId === 'pack_1500' ||
        raw.packId === 'custom'
          ? raw.packId
          : 'custom';
      const status =
        raw.status === 'approved' || raw.status === 'rejected' || raw.status === 'pending'
          ? raw.status
          : 'pending';
      return {
        id: typeof raw.id === 'string' && raw.id ? raw.id : d.id,
        requesterId: typeof raw.requesterUid === 'string' ? raw.requesterUid : '',
        requesterName:
          typeof raw.requesterName === 'string' && raw.requesterName
            ? raw.requesterName
            : 'Creator',
        requesterEmail: typeof raw.requesterEmail === 'string' ? raw.requesterEmail : '',
        requesterPhone: typeof raw.requesterPhone === 'string' ? raw.requesterPhone : '',
        paymentRef: typeof raw.paymentRef === 'string' ? raw.paymentRef : '',
        packId,
        packLabel:
          typeof raw.packLabel === 'string' && raw.packLabel
            ? raw.packLabel
            : `${credits} Credits`,
        credits,
        amountInr: Math.round(credits * 0.2 * 100) / 100,
        note: typeof raw.note === 'string' ? raw.note : '',
        status,
        resolvedBy: typeof raw.resolvedBy === 'string' && raw.resolvedBy ? raw.resolvedBy : undefined,
        createdAt: timestampToIso(raw.createdAt),
        updatedAt: timestampToIso(raw.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function resolveCreditRequestInFirestore(
  requestId: string,
  status: 'approved' | 'rejected',
  resolvedBy: string
): Promise<void> {
  const user = auth.currentUser;
  if (!(await checkIsFirestoreAdmin(user))) {
    return;
  }
  const safeId = sanitizeId(requestId, 'creq');
  const path = `creditRequests/${safeId}`;
  try {
    const ref = doc(db, 'creditRequests', safeId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    if (snap.data()?.status !== 'pending') return;
    await updateDoc(ref, {
      status,
      resolvedBy: resolvedBy.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordCreditGrantInFirestore(params: {
  grantId: string;
  recipientUid: string;
  recipientEmail: string;
  amount: number;
  reason: string;
  grantedBy: string;
  requestId?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!(await checkIsFirestoreAdmin(user))) {
    return;
  }
  const safeGrantId = sanitizeId(params.grantId, 'grant');
  const safeRecipientUid = sanitizeId(params.recipientUid || 'workspace_user', 'usr');
  const path = `creditGrants/${safeGrantId}`;
  try {
    await setDoc(doc(db, 'creditGrants', safeGrantId), {
      id: safeGrantId,
      recipientUid: safeRecipientUid,
      recipientEmail: (params.recipientEmail || '').slice(0, 254),
      amount: Math.max(1, Math.floor(params.amount)),
      reason: params.reason.slice(0, 240),
      grantedBy: params.grantedBy.slice(0, 120),
      requestId: (params.requestId || '').slice(0, 128),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export interface FirestoreCreditRequestDoc {
  id: string;
  requesterUid: string;
  requesterName: string;
  requesterEmail: string;
  packId: CreditPackSpec['id'];
  packLabel: string;
  credits: number;
  note: string;
  status: 'pending' | 'approved' | 'rejected';
  resolvedBy: string;
}

export function subscribeToPendingCreditRequestsAdmin(
  onItems: (items: FirestoreCreditRequestDoc[]) => void
): () => void {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return () => undefined;
  }
  const path = 'creditRequests';
  const q = query(
    collection(db, path),
    where('status', '==', 'pending'),
    limit(25)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => d.data() as FirestoreCreditRequestDoc);
      onItems(items);
    },
    (error) => {
      console.warn('Firestore admin subscription unavailable:', error?.message || error);
    }
  );
}

export function subscribeToUserCreditRequests(
  uid: string,
  onItems: (items: FirestoreCreditRequestDoc[]) => void
): () => void {
  if (!uid) return () => undefined;
  const path = 'creditRequests';
  const q = query(
    collection(db, path),
    where('requesterUid', '==', uid),
    limit(20)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => d.data() as FirestoreCreditRequestDoc);
      onItems(items);
    },
    (error) => {
      console.warn('Firestore user subscription unavailable:', error?.message || error);
    }
  );
}

export async function adminSyncUserAccountInFirestore(
  targetUid: string,
  patch: {
    unlimited?: boolean;
    tier?: 'Starter' | 'Studio Pro' | 'Enterprise';
    balance?: number;
    lifetimeUsed?: number;
    lifetimeGranted?: number;
    suspended?: boolean;
    suspendedUntil?: string;
    suspensionReason?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!(await checkIsFirestoreAdmin(user))) {
    return;
  }
  if (!VALID_ID_RE.test(targetUid)) return;
  const path = `users/${targetUid}`;
  try {
    const ref = doc(db, 'users', targetUid);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.unlimited !== undefined) payload.unlimited = patch.unlimited;
    if (patch.tier !== undefined) payload.tier = patch.tier;
    if (typeof patch.balance === 'number' && Number.isFinite(patch.balance)) {
      payload.balance = Math.max(0, Math.min(100_000_000, Math.floor(patch.balance)));
    }
    if (typeof patch.lifetimeUsed === 'number' && Number.isFinite(patch.lifetimeUsed)) {
      payload.lifetimeUsed = Math.max(0, Math.min(100_000_000, Math.floor(patch.lifetimeUsed)));
    }
    if (typeof patch.lifetimeGranted === 'number' && Number.isFinite(patch.lifetimeGranted)) {
      payload.lifetimeGranted = Math.max(
        0,
        Math.min(100_000_000, Math.floor(patch.lifetimeGranted))
      );
    }
    if (patch.suspended !== undefined) payload.suspended = patch.suspended;
    if (patch.suspendedUntil !== undefined) payload.suspendedUntil = patch.suspendedUntil.slice(0, 64);
    if (patch.suspensionReason !== undefined) payload.suspensionReason = patch.suspensionReason.slice(0, 240);
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminDeleteUserInFirestore(targetUid: string): Promise<void> {
  const user = auth.currentUser;
  if (!(await checkIsFirestoreAdmin(user))) {
    return;
  }
  if (!VALID_ID_RE.test(targetUid)) return;
  const path = `users/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'users', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
