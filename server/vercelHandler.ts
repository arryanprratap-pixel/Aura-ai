import type { IncomingMessage, ServerResponse } from 'http';
import type { Request, Response } from 'express';
import { createApiApp } from './app.ts';

const app = createApiApp();

export const config = {
  maxDuration: 60,
};

export function normalizeVercelRequestUrl(rawUrl: string | undefined): string {
  const input = rawUrl || '/api';
  const parsed = new URL(input, 'http://localhost');
  const rewrittenPath = parsed.searchParams.get('__vercel_path');

  if (rewrittenPath !== null) {
    parsed.searchParams.delete('__vercel_path');
    const cleanPath = rewrittenPath.replace(/^\/+/, '');
    const qs = parsed.searchParams.toString();
    return cleanPath ? `/api/${cleanPath}${qs ? `?${qs}` : ''}` : `/api${qs ? `?${qs}` : ''}`;
  }

  return input;
}

export default function vercelHandler(req: IncomingMessage, res: ServerResponse): void {
  req.url = normalizeVercelRequestUrl(req.url);
  app(req as unknown as Request, res as unknown as Response);
}
