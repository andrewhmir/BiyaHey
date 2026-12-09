/**
 * The Hono application. Route modules register themselves here; the Lead owns
 * this wiring file so parallel workstreams never edit it at the same time.
 * Each `register*Routes` function lives in its own module; the order matters
 * only for the planner proxy, which is registered last.
 */
import { Hono } from 'hono';
import type { AppEnv } from './env.js';
import { registerErrorHandler } from './errors.js';
import { corsMiddleware, securityHeaders } from './middleware/http.js';
import { registerPlannerProxy } from './middleware/proxy.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerExportRoutes } from './routes/export.js';
import { registerFaresRoutes } from './routes/fares.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerPhotoRoutes } from './routes/photos.js';
import { registerRouteIndexRoutes } from './routes/route-index.js';
import { registerSourcesRoutes } from './routes/sources.js';
import { registerSubmissionRoutes } from './routes/submissions.js';
import { registerV1Routes } from './routes/v1.js';

/** Build the Worker application. Pure: no I/O happens until a request arrives. */
export function buildApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('/api/*', securityHeaders);
  app.use('/api/*', corsMiddleware);

  registerErrorHandler(app);
  registerHealthRoutes(app);
  registerSourcesRoutes(app);
  registerFaresRoutes(app);
  registerRouteIndexRoutes(app);
  registerSubmissionRoutes(app);
  registerPhotoRoutes(app);
  registerMediaRoutes(app);
  registerAdminRoutes(app);
  registerExportRoutes(app);
  registerV1Routes(app);
  registerPlannerProxy(app);

  return app;
}
