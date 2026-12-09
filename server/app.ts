import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createApiRouter } from './routes/api.ts';

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers & JSON limit for GLB base64 uploads (up to 35MB encoded)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '35mb' }));
  app.use('/api', createApiRouter());

  // Always return JSON for API/body-parser errors instead of default HTML error pages
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (req.path.startsWith('/api')) {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      const message = err instanceof Error ? err.message : 'Internal server error';
      res.status(status).json({ error: message });
      return;
    }
    next(err);
  });

  return app;
}
