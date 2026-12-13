import { z } from 'zod';
import type { Request, Response, NextFunction } from 'express';

export const AIProviderEnum = z.enum(['gemini', 'llama', 'openai', 'anthropic', 'kimi']);
export const AIModelTierEnum = z.enum(['balanced', 'reasoning', 'fast', 'coding']);

export const GeneratePlanSchema = z.object({
  prompt: z.string().trim().min(5, 'Prompt must be at least 5 characters').max(2500),
  dimensionHint: z.enum(['auto', '3d', '2d']).optional().default('auto'),
  modelTier: AIModelTierEnum.optional().default('balanced'),
  provider: AIProviderEnum.optional().default('gemini'),
});

export const GenerateGameSchema = z.object({
  prompt: z.string().trim().min(5, 'Prompt must be at least 5 characters').max(2500),
  dimensionHint: z.enum(['auto', '3d', '2d']).optional().default('auto'),
  projectId: z.string().trim().optional(),
  modelTier: AIModelTierEnum.optional().default('balanced'),
  provider: AIProviderEnum.optional().default('gemini'),
  sync: z.boolean().optional(),
});

export const ModifyGameSchema = z.object({
  prompt: z.string().trim().min(2, 'Modification prompt is required').max(2000),
  selectedObjectId: z.string().trim().optional(),
  modelTier: AIModelTierEnum.optional().default('balanced'),
  provider: AIProviderEnum.optional().default('gemini'),
});

export const RepairCodeSchema = z.object({
  errorMessage: z.string().trim().min(1).max(4000),
  filePath: z.string().trim().optional(),
  stackTrace: z.string().trim().max(4000).optional(),
  modelTier: AIModelTierEnum.optional().default('coding'),
  provider: AIProviderEnum.optional().default('gemini'),
});

export const TestProviderSchema = z.object({
  provider: AIProviderEnum,
});

export const TopUpCreditsSchema = z.object({
  packId: z.enum(['pack_100', 'pack_500', 'pack_1500']),
  ownerId: z.string().trim().min(1).max(128).optional(),
});

export const AdminLoginSchema = z.object({
  id: z.string().trim().min(1, 'Admin ID is required').max(120),
  password: z.string().min(1, 'Password is required').max(200),
});

export const UnlockUnlimitedSchema = z.object({
  password: z.string().min(1, 'Owner password is required').max(200),
});

export const CreditPurchaseRequestSchema = z
  .object({
    packId: z.enum(['pack_100', 'pack_500', 'pack_1500', 'custom']),
    customCredits: z.coerce.number().int().min(10, 'Minimum 10 credits').max(50000, 'Maximum 50,000 credits per purchase').optional(),
    requesterName: z.string().trim().max(120).optional().default(''),
    requesterEmail: z.string().trim().email('Valid email required').max(254).or(z.literal('')).optional().default(''),
    requesterPhone: z.string().trim().max(30).optional().default(''),
    paymentRef: z.string().trim().max(120).optional().default(''),
    note: z.string().trim().max(300).optional().default(''),
    requestId: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{3,128}$/)
      .optional(),
  })
  .refine((d) => d.packId !== 'custom' || (typeof d.customCredits === 'number' && d.customCredits >= 10), {
    message: 'Enter a custom credit amount between 10 and 50,000.',
    path: ['customCredits'],
  });

export const UserProfileSchema = z.object({
  fullName: z.string().trim().max(120).optional().default(''),
  email: z.string().trim().email('Valid email required').max(254).or(z.literal('')).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  upiOrPaymentName: z.string().trim().max(120).optional().default(''),
  bio: z.string().trim().max(240).optional().default(''),
  lastPaymentRef: z.string().trim().max(120).optional(),
  lastNote: z.string().trim().max(300).optional(),
  lastCreditsAmount: z.coerce.number().int().min(10).max(50000).optional(),
});

export const SendDirectCreditsSchema = z
  .object({
    targetOwnerId: z.string().trim().max(128).optional(),
    targetEmail: z.string().trim().max(254).optional(),
    targetName: z.string().trim().max(120).optional(),
    amount: z.coerce.number().int().min(1, 'Amount must be at least 1').max(100000, 'Max 100,000 per grant').optional(),
    grantUnlimited: z.boolean().optional().default(false),
    reason: z.string().trim().min(1).max(240).optional().default('Admin credit transfer'),
  })
  .refine((d) => d.grantUnlimited || (typeof d.amount === 'number' && d.amount >= 1), {
    message: 'Provide a valid credit amount or select Unlimited Credits.',
    path: ['amount'],
  });

export const DeductCreditsSchema = z
  .object({
    targetOwnerId: z.string().trim().max(128).optional(),
    targetEmail: z.string().trim().max(254).optional(),
    amount: z.coerce.number().int().min(1, 'Amount must be at least 1').max(100000, 'Max 100,000 per deduction').optional(),
    revokeUnlimited: z.boolean().optional().default(false),
    reason: z.string().trim().min(1).max(240).optional().default('Admin credit deduction'),
  })
  .refine((d) => d.revokeUnlimited || (typeof d.amount === 'number' && d.amount >= 1), {
    message: 'Provide a valid credit amount to deduct or select Revoke Unlimited.',
    path: ['amount'],
  });

export const SuspendUserSchema = z.object({
  suspendedUntil: z.string().trim().max(64).optional().default(''),
  reason: z.string().trim().max(240).optional().default('Suspended by Admin'),
});

export const SyncFirestoreAdminSchema = z.object({
  users: z
    .array(
      z.object({
        uid: z.string().trim().min(1).max(128),
        displayName: z.string().trim().max(120).optional().default(''),
        email: z.string().trim().max(254).optional().default(''),
        phone: z.string().trim().max(30).optional().default(''),
        upiOrPaymentName: z.string().trim().max(120).optional().default(''),
        bio: z.string().trim().max(240).optional().default(''),
        unlimited: z.boolean().optional(),
        suspended: z.boolean().optional(),
        suspendedUntil: z.string().trim().max(64).optional(),
        suspensionReason: z.string().trim().max(240).optional(),
        tier: z.enum(['Starter', 'Studio Pro', 'Enterprise']).optional(),
        balance: z.coerce.number().int().min(0).max(100_000_000).optional(),
        lifetimeUsed: z.coerce.number().int().min(0).max(100_000_000).optional(),
        lifetimeGranted: z.coerce.number().int().min(0).max(100_000_000).optional(),
        createdAt: z.string().trim().max(64).optional(),
        updatedAt: z.string().trim().max(64).optional(),
      })
    )
    .max(500)
    .optional()
    .default([]),
  requests: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128),
        requesterId: z.string().trim().min(1).max(128),
        requesterName: z.string().trim().max(120).optional().default('Creator'),
        requesterEmail: z.string().trim().max(254).optional().default(''),
        requesterPhone: z.string().trim().max(30).optional().default(''),
        paymentRef: z.string().trim().max(120).optional().default(''),
        packId: z.enum(['pack_100', 'pack_500', 'pack_1500', 'custom']),
        packLabel: z.string().trim().max(80).optional().default('Custom Credits'),
        credits: z.coerce.number().int().min(1).max(50000),
        amountInr: z.coerce.number().min(0).max(10_000_000).optional(),
        note: z.string().trim().max(300).optional().default(''),
        status: z.enum(['pending', 'approved', 'rejected']),
        resolvedBy: z.string().trim().max(120).optional(),
        createdAt: z.string().trim().max(64).optional(),
        updatedAt: z.string().trim().max(64).optional(),
      })
    )
    .max(500)
    .optional()
    .default([]),
});


export const SaveProjectSchema = z.object({
  id: z.string().trim().optional(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).optional().default(''),
  prompt: z.string().trim().max(2500).optional().default(''),
  dimension: z.enum(['3d', '2d']),
  plan: z.any(),
  world: z.any(),
  files: z.array(
    z.object({
      path: z.string().trim().min(1).max(200),
      language: z.enum(['typescript', 'javascript', 'json', 'html', 'css', 'markdown']),
      content: z.string().max(300000),
      readOnly: z.boolean().optional(),
    })
  ),
  settings: z.any().optional(),
  diagnostics: z.array(z.any()).optional(),
  assetsUsed: z.array(z.any()).optional(),
});

export const AssetImportSchema = z.object({
  provider: z.enum(['sketchfab', 'blender_upload', 'procedural']),
  assetId: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(200),
  license: z.string().trim().max(200).optional().default('Custom / Verified'),
  author: z.string().trim().max(200).optional().default('Creator'),
  dataBase64: z.string().max(35 * 1024 * 1024).optional(), // ~25MB binary limit
  fileName: z.string().trim().max(260).optional(),
});

export function sanitizeFilePath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (cleaned.includes('..') || /[\0<>:"|?*]/.test(cleaned)) {
    throw new Error(`Invalid file path: ${rawPath}`);
  }
  return cleaned;
}

export function sanitizeGeneratedCode(code: string): { safe: boolean; warnings: string[]; sanitized: string } {
  const warnings: string[] = [];
  const dangerousPatterns: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /\bprocess\.env\b/g, reason: 'Removed server process.env reference from client game code' },
    { pattern: /\brequire\s*\(\s*['"]child_process['"]\s*\)/g, reason: 'Blocked child_process import' },
    { pattern: /\bdocument\.cookie\b/g, reason: 'Blocked cookie access in game script' },
    { pattern: /\blocalStorage\.clear\b/g, reason: 'Blocked storage clear in game script' },
  ];

  let sanitized = code;
  for (const rule of dangerousPatterns) {
    if (rule.pattern.test(sanitized)) {
      warnings.push(rule.reason);
      sanitized = sanitized.replace(rule.pattern, '/* blocked-by-sandbox */');
    }
  }

  return { safe: warnings.length === 0, warnings, sanitized };
}

export const CreateApiIntegrationSchema = z.object({
  id: z.string().trim().regex(/^[a-zA-Z0-9_-]{3,80}$/).optional(),
  name: z.string().trim().min(2, 'Integration name is required').max(120),
  category: z.enum(['weather', 'leaderboard', 'webhook', 'asset_feed', 'custom_rest']),
  endpointUrl: z.string().trim().url('Valid HTTPS URL required').max(600),
  method: z.enum(['GET', 'POST']).optional().default('GET'),
  authEnvVarName: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9_]{2,64}$/, 'Env variable name must be UPPERCASE_SNAKE_CASE (e.g. CUSTOM_GAME_API_KEY)')
    .or(z.literal(''))
    .optional(),
  sampleBody: z.string().max(4000).optional(),
  description: z.string().trim().max(300).optional(),
  enabled: z.boolean().optional().default(true),
});

export const ProxyApiIntegrationSchema = z.object({
  payload: z.record(z.string(), z.unknown()).optional(),
});

export function assertSafeHttpsEndpoint(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS endpoints are permitted for external API integrations.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^0\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Private/local network hosts are blocked for security.');
  }
  return parsed;
}

// Simple in-memory sliding window rate limiter for API protection
const requestBuckets = new Map<string, number[]>();

export function rateLimitMiddleware(maxRequests = 60, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const history = (requestBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait briefly before sending more requests.',
      });
      return;
    }
    history.push(now);
    requestBuckets.set(ip, history);
    next();
  };
}

