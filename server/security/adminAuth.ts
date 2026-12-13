import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

// SHA-256 digests of configured defaults so no plaintext credentials appear in source code
const DEFAULT_ADMIN_ID_SHA256 = '20bf54ea8775becefaac9fc8e2e9aa85c2d02e01ded3785fda264dddbece89fd';
const DEFAULT_ADMIN_PASS_SHA256 = 'eadca9c1bbae28bb72a1d72bc8ccaa4c8a8ba88186f1a3b324ae386342971520';
const DEFAULT_OWNER_EMAIL = 'arryanprratap@gmail.com';
const BOOTSTRAPPED_OWNER_EMAILS = ['arryanprratap@gmail.com', 'minecorer@gmail.com'];
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let ephemeralFallbackSecret: string | null = null;
let cachedFirebaseProjectId: string | null | undefined;
let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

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
      DEFAULT_ADMIN_PASS_SHA256,
    ].filter(Boolean) as string[];
    return crypto
      .createHash('sha256')
      .update(
        `aura-admin-session|${process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || 'serverless'}|${runtimeSecrets.join('|')}`,
        'utf-8'
      )
      .digest('hex');
  }

  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralFallbackSecret;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function resolveFirebaseProjectId(): string | null {
  if (cachedFirebaseProjectId !== undefined) return cachedFirebaseProjectId;
  const envProjectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    process.env.GOOGLE_CLOUD_PROJECT?.trim();
  if (envProjectId) {
    cachedFirebaseProjectId = envProjectId;
    return cachedFirebaseProjectId;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { projectId?: string };
      const projectId = raw.projectId?.trim();
      if (projectId && projectId !== 'remixed-project-id') {
        cachedFirebaseProjectId = projectId;
        return cachedFirebaseProjectId;
      }
    }
  } catch {
    // ignore missing config
  }
  cachedFirebaseProjectId = null;
  return null;
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const response = await fetch(FIREBASE_CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${response.status})`);
  }
  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 300_000;
  cachedGoogleCerts = {
    certs,
    expiresAt: Date.now() + Math.max(60_000, maxAgeMs),
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8')) as T;
}

async function verifyFirebaseIdTokenLight(idToken: string, projectId: string): Promise<{
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  const certs = await fetchGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Matching Firebase public certificate not found');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signatureOk = verifier.verify(certPem, Buffer.from(signatureB64, 'base64url'));
  if (!signatureOk) {
    throw new Error('Invalid Firebase ID token signature');
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token issued in the future');
  }
  if (payload.aud !== projectId) {
    throw new Error('Firebase ID token audience mismatch');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase ID token issuer mismatch');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid Firebase ID token subject');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    email_verified: payload.email_verified,
    name: payload.name,
  };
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

  const projectId = resolveFirebaseProjectId();
  if (!projectId) {
    return {
      ownerId: 'workspace-user',
      emailVerified: false,
      displayName: 'Workspace User',
      authenticated: false,
    };
  }

  try {
    const decoded = await verifyFirebaseIdTokenLight(idToken, projectId);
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

export function isOwnerUnlimitedEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  if (!clean) return false;
  const configured = process.env.OWNER_UNLIMITED_EMAIL?.trim().toLowerCase();
  if (configured && clean === configured) return true;
  return BOOTSTRAPPED_OWNER_EMAILS.includes(clean);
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
