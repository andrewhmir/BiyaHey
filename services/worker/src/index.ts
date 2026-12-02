/**
 * Worker entry point.
 *
 * One Hono app serves every `/api/*` request; everything else is the PWA,
 * served from the `ASSETS` binding by the assets router configured in
 * `wrangler.toml`. The app is built once per isolate, not per request.
 */
import type { Env } from './env.js';
import { buildApp } from './app.js';

const app = buildApp();

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
