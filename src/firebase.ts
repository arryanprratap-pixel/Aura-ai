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
import type { CreditPackSpec, CreditWallet } from './types/game';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        email,
        unlimited: Boolean(wallet?.unlimited),
        tier: wallet?.tier || 'Starter',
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
      if (wallet?.unlimited && user.email?.toLowerCase() === 'arryanprratap@gmail.com') {
        patch.unlimited = true;
        patch.tier = 'Enterprise';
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

export async function resolveCreditRequestInFirestore(
  requestId: string,
  status: 'approved' | 'rejected',
  resolvedBy: string
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.email?.toLowerCase() !== 'arryanprratap@gmail.com') {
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
  if (!user || !user.emailVerified || user.email?.toLowerCase() !== 'arryanprratap@gmail.com') {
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
  if (!user || !user.emailVerified || user.email?.toLowerCase() !== 'arryanprratap@gmail.com') {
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
    suspended?: boolean;
    suspendedUntil?: string;
    suspensionReason?: string;
  }
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || user.email?.toLowerCase() !== 'arryanprratap@gmail.com') {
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
  if (!user || !user.emailVerified || user.email?.toLowerCase() !== 'arryanprratap@gmail.com') {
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

