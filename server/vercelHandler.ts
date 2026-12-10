import type { IncomingMessage, ServerResponse } from 'http';
import type { Express, Request, Response } from 'express';
import { createApiApp } from './app.ts';

let cachedApp: Express | null = null;

function getAppInstance(): Express {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}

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

export default async function vercelHandler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const normalizedUrl = normalizeVercelRequestUrl(req.url);
    try {
      req.url = normalizedUrl;
    } catch {
      Object.defineProperty(req, 'url', {
        value: normalizedUrl,
        writable: true,
        configurable: true,
      });
    }

    const app = getAppInstance();
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      res.once('finish', done);
      res.once('close', done);
      app(req as unknown as Request, res as unknown as Response);
    });
  } catch (err) {
    if (!res.headersSent && !res.writableEnded) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Serverless API handler error',
        })
      );
    }
  }
}
