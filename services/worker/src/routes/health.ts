/** Liveness endpoint for the Worker. */
import type { Hono } from 'hono';
import type { AppEnv } from '../env.js';

export function registerHealthRoutes(app: Hono<AppEnv>): void {
  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      service: 'biyahey-worker',
      environment: c.env.ENVIRONMENT ?? 'development',
    }),
  );
}
