import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// SHA-256 digests of configured defaults so no plaintext credentials appear in source code
const DEFAULT_ADMIN_ID_SHA256 = '20bf54ea8775becefaac9fc8e2e9aa85c2d02e01ded3785fda264dddbece89fd';
const DEFAULT_ADMIN_PASS_SHA256 = 'eadca9c1bbae28bb72a1d72bc8ccaa4c8a8ba88186f1a3b324ae386342971520';
const DEFAULT_OWNER_EMAIL = 'arryanprratap@gmail.com';

let ephemeralFallbackSecret: string | null = null;

function getSessionSecret(): string {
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
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    ].filter(Boolean) as string[];
    if (runtimeSecrets.length > 0) {
      return crypto
        .createHash('sha256')
        .update(
          `aura-admin-session|${process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_PROJECT_PRODUCTION_URL || 'serverless'}|${runtimeSecrets.join('|')}`,
          'utf-8'
        )
        .digest('hex');
    }
  }

  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralFallbackSecret;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

let firebaseAdminApp: App | null | undefined;

function getFirebaseAdminApp(): App | null {
  if (firebaseAdminApp !== undefined) return firebaseAdminApp;

  try {
    if (getApps().length > 0) {
      firebaseAdminApp = getApp();
      return firebaseAdminApp;
    }
    const envProjectId =
      process.env.FIREBASE_PROJECT_ID?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim();
    if (envProjectId) {
      firebaseAdminApp = initializeApp({ projectId: envProjectId });
      return firebaseAdminApp;
    }
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) {
      firebaseAdminApp = null;
      return null;
    }
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
    const projectId = raw.projectId?.trim();
    if (!projectId || projectId === 'remixed-project-id') {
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

export interface CallerIdentity {
  ownerId: string;
  email?: string;
  emailVerified: boolean;
  displayName?: string;
  authenticated: boolean;
}

export async function resolveCallerIdentity(req: Request): Promise<CallerIdentity> {
  const authHeader = req.header('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return {
      ownerId: 'workspace-user',
      emailVerified: false,
      displayName: 'Workspace User',
      authenticated: false,
    };
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return {
      ownerId: 'workspace-user',
      emailVerified: false,
      displayName: 'Workspace User',
      authenticated: false,
    };
  }

  const adminApp = getFirebaseAdminApp();
  if (!adminApp) {
    return {
      ownerId: 'workspace-user',
      emailVerified: false,
      displayName: 'Workspace User',
      authenticated: false,
    };
  }

  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    return {
      ownerId: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : undefined,
      emailVerified: decoded.email_verified === true,
      displayName:
        typeof decoded.name === 'string' && decoded.name.trim()
          ? decoded.name.trim()
          : typeof decoded.email === 'string'
            ? decoded.email.split('@')[0]
            : 'Creator',
      authenticated: true,
    };
  } catch {
    return {
      ownerId: 'workspace-user',
      emailVerified: false,
      displayName: 'Workspace User',
      authenticated: false,
    };
  }
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf-8').digest();
}

function getExpectedAdminUsernameDigest(): Buffer {
  const envUser = process.env.ADMIN_USERNAME?.trim();
  if (envUser) return sha256Buffer(envUser);
  return Buffer.from(DEFAULT_ADMIN_ID_SHA256, 'hex');
}

function getExpectedAdminPasswordDigest(): Buffer {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envPass) return sha256Buffer(envPass);
  return Buffer.from(DEFAULT_ADMIN_PASS_SHA256, 'hex');
}

export function getOwnerUnlimitedEmail(): string {
  return (process.env.OWNER_UNLIMITED_EMAIL?.trim() || DEFAULT_OWNER_EMAIL).toLowerCase();
}

export function verifyAdminPassword(candidatePassword: string): boolean {
  if (!candidatePassword || typeof candidatePassword !== 'string') return false;
  const candidateDigest = sha256Buffer(candidatePassword);
  const expectedDigest = getExpectedAdminPasswordDigest();
  if (candidateDigest.length !== expectedDigest.length) return false;
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function verifyAdminCredentials(candidateId: string, candidatePassword: string): boolean {
  if (!candidateId || !candidatePassword) return false;
  const userDigest = sha256Buffer(candidateId.trim());
  const expectedUserDigest = getExpectedAdminUsernameDigest();
  const userMatch =
    userDigest.length === expectedUserDigest.length &&
    crypto.timingSafeEqual(userDigest, expectedUserDigest);
  const passMatch = verifyAdminPassword(candidatePassword);
  return userMatch && passMatch;
}

export interface AdminTokenPayload {
  sub: string;
  role: 'admin' | 'owner';
  exp: number;
}

export function createAdminSessionToken(adminId: string, role: 'admin' | 'owner' = 'admin'): string {
  const payload: AdminTokenPayload = {
    sub: adminId,
    role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifyAdminSessionToken(token: string | undefined | null): AdminTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIndex = token.indexOf('.');
  if (dotIndex <= 0) return null;
  const encoded = token.slice(0, dotIndex);
  const sig = token.slice(dotIndex + 1);
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf-8');
  const expectedBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as AdminTokenPayload;
    if (!parsed || typeof parsed.sub !== 'string' || typeof parsed.exp !== 'number') {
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

export interface AuthenticatedAdminRequest extends Request {
  adminSession?: AdminTokenPayload;
}

export function requireAdminAuth(
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
): void {
  const token = req.header('x-admin-token')?.trim();
  const payload = verifyAdminSessionToken(token);
  if (!payload) {
    res.status(401).json({
      error: 'Admin authentication required. Sign in on the Admin Dashboard first.',
      code: 'ADMIN_AUTH_REQUIRED',
    });
    return;
  }
  req.adminSession = payload;
  next();
}
