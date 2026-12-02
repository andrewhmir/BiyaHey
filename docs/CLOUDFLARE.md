# Cloudflare platform deployment

This is the **hosted platform deployment** for BiyaHey!: the PWA, the platform
API, D1 and R2 on Cloudflare, with MOTIS and the Fastify BFF on a small VPS
behind a Cloudflare Tunnel.

It is an additional deployment shape, not a replacement. The self-hosted
deployment — static PWA plus the compose stack on your own machine or server —
is unchanged and is documented in [INTEGRATION.md](INTEGRATION.md). Choose this
page if you want rider submissions, moderator review, developer API keys and
published data exports on Cloudflare.

Nothing in this repository is deployed, and no Cloudflare account is configured:
the Worker config ships with development placeholders and the deploy workflow is
manual-only. This page is the exact sequence to follow once the account and
domain exist.

## What runs where

| Piece | Runs on | Notes |
|---|---|---|
| PWA assets and `/api/*` | **Cloudflare Worker** `biyahey` | One origin for the app and the API; no CORS in production. |
| Submissions, moderation, API keys, rate counters | **D1** database `biyahey` | Schema in `services/worker/migrations/`; the Worker applies it with `wrangler d1 migrations apply`. |
| Rider evidence photos | **R2** bucket `biyahey-media` | Private until a moderator approves the submission. |
| Published artifacts (GTFS, route index, API exports) | **R2** bucket `biyahey-exports` | Written by the data build, read by the Worker. |
| Moderator login | **Cloudflare Access** (Zero Trust) | Access apps on `/moderate*` and `/api/admin/*`. |
| Bot check on writes | **Turnstile** | Site key in the PWA build; secret in the Worker. |
| MOTIS router, Fastify BFF, data build, `cloudflared` | **VPS** | Reached only through the Tunnel and the planner gate; see [../infra/vps/README.md](../infra/vps/README.md). |

The Worker proxies only `/api/plan`, `/api/search`, `/api/route-sketch` and
`/api/reverse-geocode` to the VPS; everything else it serves natively. The full
contract is in [ARCHITECTURE.md](ARCHITECTURE.md) and [API.md](API.md).

## Placeholders used on this page

Copy these into the commands as you fill them in:

| Placeholder | Meaning | Where it comes from |
|---|---|---|
| `<app-domain>` | The public Worker origin, e.g. `app.biyahey.example` | The custom domain you attach in step 10. |
| `<account-id>` | Cloudflare account id | `npx wrangler whoami`, or the dashboard URL. |
| `<d1-database-id>` | D1 database UUID | Printed by `npx wrangler d1 create biyahey`. |
| `<team-domain>` | Zero Trust team domain, e.g. `biyahey.cloudflareaccess.com` | Zero Trust → Settings → General. |
| `<aud-tag>` | Access application audience tag | The Access application's overview page. |
| `<tunnel-id>` | Cloudflare Tunnel UUID | `cloudflared tunnel create` on the VPS. |
| `<repo-root>` | Your checkout of this repository | `git clone https://github.com/andrewhmir/BiyaHey.git` |

Run Worker commands **from `services/worker/`** unless a step says otherwise:
Wrangler reads `wrangler.toml` from the current directory.

## Before you start

- A Cloudflare account. The free plan is enough for the Worker, D1, R2 (R2 needs
  to be enabled once in the dashboard) and Access; the dashboard shows the
  current plan limits, and the API's own rate limits in D1 are the hard backstop.
- A domain added to Cloudflare as a zone (nameservers pointed at Cloudflare).
- The repository checked out locally with dependencies installed (`npm ci`).
- A VPS with Docker, prepared per [../infra/vps/README.md](../infra/vps/README.md).
  You can do the Cloudflare steps first, but the planner endpoints stay
  unavailable until the VPS side is up.
- Repository admin rights, to create the GitHub Environment and its reviewers.

## Step 1 — Cloudflare account, domain and zone

1. Sign in at <https://dash.cloudflare.com>.
2. **Add a domain** → enter your domain → choose the Free plan → review the
   imported DNS records → copy the two nameserver hostnames.
3. At your domain registrar, replace the nameservers with Cloudflare's two.
   Wait for the zone to show **Active** (usually minutes; up to 24 hours).

Do not add the `app` or `edge` DNS records by hand: the Worker custom domain and
`cloudflared tunnel route dns` create them.

## Step 2 — Install and authenticate Wrangler

Wrangler is already a dev dependency of `services/worker`, so no global install
is needed:

```bash
cd <repo-root>/services/worker
npx wrangler login        # opens a browser; approve the account
npx wrangler whoami       # prints the account id and token scopes
```

For CI, create a scoped API token instead of logging in a browser: dashboard →
**My Profile → API Tokens → Create Token → Custom token** with:

| Permission | Why |
|---|---|
| Account → Workers Scripts → Edit | deploy the Worker |
| Account → D1 → Edit | apply migrations |
| Account → Workers R2 Storage → Edit | upload artifacts and media in operations |
| Account → Account Settings → Read | resolve the account id |

Store the token in GitHub (step 10), never in the repository. The account id is
not sensitive and can live in a GitHub Environment variable.

## Step 3 — Create the D1 database and apply migrations

```bash
cd <repo-root>/services/worker
npx wrangler d1 create biyahey
```

The command prints the database UUID. Fill the production bindings in
`services/worker/wrangler.toml` (the file ships with the block commented out):
uncomment the `[[d1_databases]]` block and set `database_id` to the printed UUID,
and keep `migrations_dir = "migrations"`. The migration files themselves live in
`services/worker/migrations/` and are owned by the platform code; list them
before applying:

```bash
npx wrangler d1 migrations list DB --remote
npx wrangler d1 migrations apply DB --remote --force
npx wrangler d1 execute DB --remote \
  --command "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
```

The last command must list `submissions`, `submission_photos`,
`moderation_events`, `api_keys`, `rate_counters` and `blocklist` (plus D1's own
migration tables). Wrangler captures a backup while applying migrations.

The database name and id are not secrets, but they are deployment-specific. Fill
them on the branch you deploy from so the deploy workflow's checkout has them;
the workflow refuses to run if the block is still commented or still contains
the `<d1-database-id>` placeholder.

## Step 4 — Create the R2 buckets

Dashboard → **R2 Object Storage** → enable R2 once for the account, then:

```bash
cd <repo-root>/services/worker
npx wrangler r2 bucket create biyahey-media
npx wrangler r2 bucket create biyahey-exports
npx wrangler r2 bucket list
```

Uncomment both `[[r2_buckets]]` blocks in `services/worker/wrangler.toml`; the
bucket names and binding names (`MEDIA`, `EXPORTS`) are already written there.
Uploads to `biyahey-exports` are done with `scripts/r2-sync.mjs` after a data
build; `biyahey-media` is written by the Worker at runtime.

After filling the D1 and R2 blocks, a local `npm run worker:dry-run` (from the
repository root, after `npm run build`) must list `env.DB`, `env.MEDIA` and
`env.EXPORTS` in its bindings table — it bundles and validates the config
without uploading anything.

## Step 5 — Turnstile

Dashboard → **Turnstile** → **Add site**:

- Widget name: `BiyaHey submissions`
- Hostnames: `app.<app-domain>` (add `localhost` if you want the widget in local
  development)
- Widget mode: **Managed**

Create it and copy both keys:

- **Site key** (public) → the GitHub Environment variable `TURNSTILE_SITE_KEY`,
  which the deploy workflow passes to the PWA build as
  `VITE_TURNSTILE_SITE_KEY`;
- **Secret key** → the Worker secret `TURNSTILE_SECRET` (step 6).

The submission form must render the widget and send its token as
`turnstileToken`; the Worker verifies it with `siteverify`. Without a matching
secret every write fails with `403 TURNSTILE_FAILED`.

## Step 6 — Worker secrets

Secrets are set once per Worker (they persist across deploys) and are never
written to the repository:

```bash
cd <repo-root>/services/worker
npx wrangler secret put TURNSTILE_SECRET        # Turnstile secret key from step 5
npx wrangler secret put API_KEY_PEPPER          # openssl rand -base64 32
npx wrangler secret put IP_HASH_PEPPER          # openssl rand -base64 32 (separate value)
npx wrangler secret put ROUTER_SHARED_SECRET    # openssl rand -hex 32 (see below)
npx wrangler secret list                        # names only, never values
```

| Secret | Value | Used for |
|---|---|---|
| `TURNSTILE_SECRET` | Turnstile widget secret key | server-side bot check on writes |
| `API_KEY_PEPPER` | `openssl rand -base64 32` | hashing developer API keys; rotating it invalidates every issued key |
| `IP_HASH_PEPPER` | a different `openssl rand -base64 32` | hashing client IPs; rotating it resets duplicate/rate history |
| `ROUTER_SHARED_SECRET` | `openssl rand -hex 32` | the header the Worker sends to the VPS planner gate; the **same** value goes in the VPS `.env` |

`ROUTER_SHARED_SECRET` is the one secret that exists on both sides. Generate it
once, paste it into `wrangler secret put` here and into `ROUTER_SHARED_SECRET=`
in the VPS `.env`; see [../infra/vps/README.md](../infra/vps/README.md) for the
gate and the zero-downtime rotation procedure (old value in
`ROUTER_SHARED_SECRET_PREVIOUS` while the new Worker secret propagates).

The non-secret values — `ENVIRONMENT=production`, `PUBLIC_ORIGIN`,
`ROUTER_URL`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `ADMIN_EMAILS`,
`MODERATOR_EMAILS` — are supplied per deploy by the workflow's `--var` flags
from the GitHub Environment (step 10). If you deploy manually instead, put them
in the `[vars]` section of `wrangler.toml` or on the `wrangler deploy` command
line.

## Step 7 — Cloudflare Access for moderation

Moderators sign in with Cloudflare Access; the Worker then verifies the Access
JWT itself and maps the email to a role. Neither step may be skipped: Access is
the login, and the Worker is the authorisation check.

1. Dashboard → **Zero Trust** → **Access** → **Applications** → **Add an
   application** → **Self-hosted**.
2. Application name: `BiyaHey moderation`.
3. Application domain: subdomain `app`, domain `<app-domain>`, path
   `moderate*` (the dashboard prepends `/`). Add a second domain row for the
   same hostname with path `api/admin/*` (or create a second application if your
   dashboard only allows one path here).
4. Session duration: `24 hours`.
5. Policy: **Allow** → include the moderator and admin email addresses, or
   their email domain.
6. Save, then copy the **Application Audience (AUD) Tag** from the application
   overview. It becomes the GitHub Environment variable `CF_ACCESS_AUD`.
7. Copy the team domain from **Zero Trust → Settings → General** (for example
   `biyahey.cloudflareaccess.com`, no `https://`). It becomes
   `CF_ACCESS_TEAM_DOMAIN`.
8. Put the same emails in the GitHub Environment variables `ADMIN_EMAILS` and
   `MODERATOR_EMAILS` (comma-separated). An admin can do everything, including
   issuing API keys; a moderator can review the queue and decide submissions.

One-time PIN email works with no identity-provider setup. Google or GitHub can
be added under **Zero Trust → Settings → Authentication** later.

Optional: to let moderators use the queue from a phone or on a network where the
Access cookie is awkward, create a **service token** as well; it is not required
for the browser flow.

## Step 8 — VPS, Tunnel and planner gate

Follow [../infra/vps/README.md](../infra/vps/README.md). In summary, on the VPS:

1. Build `data/build/` with the Python pipeline.
2. Copy `infra/vps/.env.example` to `.env`, set `BIYAHEY_APP_ORIGIN` and
   `ROUTER_SHARED_SECRET`, then start the stack through the systemd unit.
3. Create the tunnel and DNS record:
   `cloudflared tunnel create biyahey-edge` and
   `cloudflared tunnel route dns biyahey-edge edge.<app-domain>`.
4. Install [../infra/cloudflared/config.yml](../infra/cloudflared/config.yml) as
   `/etc/cloudflared/config.yml`, replacing `<tunnel-id>` and
   `edge.<app-domain>`, and enable
   [../infra/systemd/biyahey-cloudflared.service](../infra/systemd/biyahey-cloudflared.service).
5. Set `ROUTER_URL=https://edge.<app-domain>` in the Worker's environment
   variables (step 10).

The tunnel forwards only `/plan`, `/search`, `/route-sketch` and
`/reverse-geocode` to the planner gate on `127.0.0.1:8790`. The gate rejects a
request whose `x-biyahey-router-secret` header does not match the VPS secret with
`403`, before the BFF is called; MOTIS is never exposed directly.

## Step 9 — WAF rate rules

The Worker's D1 counters are the hard limit; WAF rules are the cheap outer layer
that stops floods before they reach the Worker. Dashboard → **Security** → **WAF**
→ **Rate limiting rules** → **Create rule**. Available periods and rule counts
depend on the zone's plan — apply the submission rule first if the plan allows
only one.

| Rule | Expression | Rate | Action |
|---|---|---|---|
| Submissions | `starts_with(http.request.uri.path, "/api/submissions")` | 30 requests / minute per IP | Block for 60 s |
| Developer API | `starts_with(http.request.uri.path, "/api/v1/")` | 300 requests / minute per IP | Block for 60 s |
| Planner proxy | `http.request.uri.path in {"/api/plan" "/api/search" "/api/route-sketch" "/api/reverse-geocode"}` | 120 requests / minute per IP | Block for 60 s |

Counting characteristic: IP source. The Worker still enforces the per-bucket
limits from [API.md](API.md) (including the 5/hour and 20/day submission quotas),
so a blocked WAF rule never replaces a correct Worker answer.

Optional defence in depth: a **Custom rule** on `edge.<app-domain>` that blocks
requests without the `x-biyahey-router-secret` header. The planner gate already
enforces this on the VPS, and a WAF copy of the secret must be updated on every
rotation — the gate is the primary control.

## Step 10 — Deploy the Worker

### The gated GitHub workflow (recommended)

`.github/workflows/deploy.yml` is manual-only (`workflow_dispatch`) and runs in a
GitHub Environment, so you can require a reviewer before anything deploys. It
never runs on push.

One-time setup:

1. Repository **Settings → Environments → New environment**: create
   `production` (and optionally `staging`). Add **Required reviewers** (and a
   wait timer if you want a cooling-off period) to each.
2. In each Environment, add these **variables**:
   `APP_ORIGIN` (`https://app.<app-domain>`), `ROUTER_URL`
   (`https://edge.<app-domain>`), `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`,
   `ADMIN_EMAILS`, `MODERATOR_EMAILS`, `TURNSTILE_SITE_KEY`,
   `CLOUDFLARE_ACCOUNT_ID`.
3. In each Environment, add the **secret** `CLOUDFLARE_API_TOKEN` (from step 2).
4. Install the Worker secrets from step 6 (once per Worker).
5. Confirm `services/worker/wrangler.toml` has the D1 and both R2 bindings filled
   in (steps 3 and 4).

Then: **Actions → Deploy Worker → Run workflow**, choose the environment, type
`deploy`, and approve the run when the Environment asks. The workflow:

1. installs dependencies and verifies the required Environment variables;
2. regenerates the Worker's bundled data (`npm run worker:data`);
3. builds the PWA with `VITE_API_URL=/api` and the Turnstile site key;
4. applies any unapplied D1 migrations to the remote database;
5. runs `wrangler deploy` with the environment's non-secret variables;
6. smoke-tests `/api/health`, `/api/sources`, `/api/fares/status` and the Access
   redirect on `/moderate`, then prints the deployment list.

### Manual deploy fallback

```bash
cd <repo-root>
npm ci
npm run worker:data
VITE_API_URL=/api VITE_TURNSTILE_SITE_KEY=<site-key> npm run build
cd services/worker
npx wrangler d1 migrations apply DB --remote --force
npx wrangler deploy
npx wrangler deployments list
```

The manual path uses the `[vars]` in `wrangler.toml`, so change
`ENVIRONMENT` to `production` and set `PUBLIC_ORIGIN`, `ROUTER_URL`,
`CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `ADMIN_EMAILS` and `MODERATOR_EMAILS`
there first (or pass them as `--var NAME:VALUE` flags on the deploy command).

## Step 11 — Custom domain and PWA origin

1. Dashboard → **Workers & Pages** → `biyahey` → **Settings → Domains &
   Routes → Add → Custom domain** → enter `app.<app-domain>` → **Add domain**.
   Cloudflare creates the DNS record and certificate automatically.
2. Wait until the domain shows **Active** and
   `https://app.<app-domain>/api/health` answers `200`.
3. The PWA is served by the same Worker, so the origin is one hostname: build
   with `VITE_API_URL=/api` (the workflow does this) and set `PUBLIC_ORIGIN` to
   `https://app.<app-domain>` so status links are absolute.

No CORS configuration is needed in production: the PWA and the API share an
origin. Set `BIYAHEY_APP_ORIGIN` in the VPS `.env` to the same origin so a
direct-to-BFF test still passes.

## Prove the deploy worked

Run these from any machine with the public origin in `APP=https://app.<app-domain>`:

```bash
# Worker-native API
curl -fsS "$APP/api/health"                 # {"ok":true,"service":"biyahey-worker","environment":"production"}
curl -fsS "$APP/api/sources" | head -c 400  # provenance rows from the bundled data
curl -fsS "$APP/api/fares/status"           # fare matrix status
```

| Check | Expected |
|---|---|
| `curl -sS -o /dev/null -w '%{http_code}' "$APP/"` | `200` — the PWA HTML |
| `curl -sS -o /dev/null -w '%{http_code}' "$APP/plan?from=..."` | `200` — SPA deep-link fallback |
| `curl -sS -o /dev/null -w '%{http_code}' "$APP/moderate"` | `302` — redirect to `<team-domain>` Access login |
| `curl -sS -o /dev/null -w '%{http_code}' "$APP/api/admin/me"` | `302` (Access) or `401` (Worker JWT check if the request bypassed Access) |
| `curl -sS -o /dev/null -w '%{http_code}' https://edge.<app-domain>/plan` | `403` from the planner gate — the edge is not a public proxy |
| `curl -fsS https://edge.<app-domain>/plan -X POST` with the secret header, `-d '{}'` | whatever the BFF returns for a bad body (`400 INVALID_BODY`) — proves the tunnel reaches the BFF |
| `cd services/worker && npx wrangler deployments list` | the deploy you just ran is the current deployment |
| `npx wrangler tail biyahey` while using the app | request logs, no unhandled errors |

Then exercise the platform once, with a real (disposable) submission:

1. Open `https://app.<app-domain>/contribute`, submit a test route, solve the
   Turnstile widget, and copy the status link `/<lang>/s/<manageToken>`.
2. Open the status link; it must show `pending`.
3. `cd services/worker && npx wrangler d1 execute DB --remote --command "SELECT id, kind, status FROM submissions ORDER BY submitted_at DESC LIMIT 3"`
   must list the new row.
4. With the same manage token, withdraw it (`POST /api/submissions/<id>/withdraw`)
   so the test row does not reach the moderator queue. The row stays as
   `withdrawn` for the audit trail.
5. Open `https://app.<app-domain>/moderate`; Access must ask you to sign in, then
   the queue must load. If the queue is empty, the pending submission from a
   teammate (or a second disposable submission left pending) is the fixture.
6. After the data build and `node scripts/r2-sync.mjs`, check the exports:
   `cd services/worker && npx wrangler r2 object list biyahey-exports` must show
   `gtfs.zip`, `route-index.json` and `api/manifest.json`.

## Roll back

Worker code:

```bash
cd services/worker
npx wrangler deployments list          # find the last known-good Version ID
npx wrangler rollback <version-id> --message "rollback: reason"
npx wrangler deployments list          # confirm the rollback deployment is current
```

Then re-run the HTTP checks above. Rollback returns the Worker code and bindings
to that deployment; it does **not** touch D1 schema or data.

Database:

- Migrations are forward-only. To undo a schema change, write a new migration
  (`services/worker/migrations/000N_*.sql`) and apply it — never edit a migration
  that has already run.
- Break-glass only: `npx wrangler d1 time-travel info DB` to inspect bookmarks,
  then `npx wrangler d1 time-travel restore DB --timestamp <RFC3339>`. This
  replaces the whole database at that point in time. Time Travel keeps 7 days on
  Workers Free and 30 days on Workers Paid; export a backup first
  (`npx wrangler d1 export DB --remote --output d1-$(date +%F).sql`).

R2:

- `biyahey-exports` is reproducible: rebuild the data and re-run
  `node scripts/r2-sync.mjs`.
- `biyahey-media` is the evidence of record and has no rollback. Enable R2
  object versioning for the bucket if your account offers it, or accept that a
  delete is permanent. The D1 photo rows and moderation events are the index for
  what should exist.

The deploy workflow has no automatic rollback; a rollback is a manual,
operator-gated `wrangler` command.

## Backups

| Data | Backup |
|---|---|
| D1 | Export on a schedule you control: `npx wrangler d1 export DB --remote --output d1-$(date +%F).sql` and store the file off Cloudflare. Keep the Time Travel window as the emergency path (7/30 days). |
| R2 `biyahey-exports` | Not worth backing up separately — it is derived from `data/build/` by a reproducible build; rebuild and re-upload. |
| R2 `biyahey-media` | Enable object versioning if available; otherwise a 30-day lifecycle rule is a safety net against accidental deletes, not a version history. |
| `wrangler.toml` and environment variables | Keep the filled bindings and the GitHub Environment's variables in your deployment branch; the secret values are re-issued, never stored in git. |

Store the API token, Turnstile secret and the two peppers in a password manager:
losing `API_KEY_PEPPER` invalidates all issued developer keys, and losing
`IP_HASH_PEPPER` breaks duplicate detection continuity.

## Staging (optional)

A second Worker keeps staging and production separate. Add an `[env.staging]`
section to `services/worker/wrangler.toml` (top-level configuration stays
production):

```toml
[env.staging]
name = "biyahey-staging"

[[env.staging.d1_databases]]
binding = "DB"
database_name = "biyahey-staging"
database_id = "<staging-d1-database-id>"
migrations_dir = "migrations"

[[env.staging.r2_buckets]]
binding = "MEDIA"
bucket_name = "biyahey-media-staging"

[[env.staging.r2_buckets]]
binding = "EXPORTS"
bucket_name = "biyahey-exports-staging"
```

Create the staging D1 database, buckets and Access application, point the
`staging` GitHub Environment's variables at the staging hostnames, and deploy
with the workflow's `environment: staging` input (it adds `--env staging`).
Repeat the Worker secrets for the staging Worker
(`npx wrangler secret put NAME --env staging`).

## What is blocked until the account exists

Everything below is a placeholder today; none of it can be completed from this
repository alone:

1. The account id, the zone and its nameservers (step 1).
2. The D1 database UUID and the first remote migration (step 3).
3. The two R2 buckets and their bindings (step 4).
4. The Turnstile site/secret keys (step 5).
5. The four Worker secrets, including the shared secret the VPS must match
   (step 6).
6. The Access application, its audience tag, team domain and policies (step 7).
7. The tunnel UUID, its DNS route and the VPS secrets/env (step 8).
8. The WAF rate rules (step 9).
9. The GitHub Environment, its variables and reviewer gate (step 10).
10. The custom domain and certificate (step 11).

Local verification stops at `npm run worker:dry-run` (a bundle that lists the
bindings without uploading), the worker tests, and `npm run build`.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `wrangler` asks to log in during the deploy workflow | `CLOUDFLARE_API_TOKEN` is missing from the Environment, or lacks Workers Scripts Edit. |
| Workflow fails with "uncomment and fill `[[d1_databases]]`" | Fill `services/worker/wrangler.toml` (steps 3–4) on the branch you deploy. |
| `/api/*` returns `500` with "DB is not defined" | The D1 binding is still commented out or has the wrong `database_id`; the deploy workflow's preflight should catch the commented block. |
| Portal login loops or `/moderate` redirects forever | The Access application path does not match the request (use `moderate*` and `api/admin/*`) or the policy excludes the email. |
| `/api/admin/*` returns `401 UNAUTHORIZED` after Access sign-in | `CF_ACCESS_AUD` or `CF_ACCESS_TEAM_DOMAIN` is wrong; the Worker verifies the JWT's `aud` against the Access app. |
| Writes return `403 TURNSTILE_FAILED` | `TURNSTILE_SECRET` does not match the widget, or the PWA was built without the site key. |
| Planner requests return `502 ROUTER_UNAVAILABLE` | The VPS stack, tunnel or planner gate is down, or `ROUTER_URL` is wrong; see [../infra/vps/README.md](../infra/vps/README.md) section 8. |
| Planner requests return `403` at `edge.<app-domain>` | The Worker's `ROUTER_SHARED_SECRET` and the VPS `ROUTER_SHARED_SECRET` differ — re-issue one and set both. The Worker forwards an upstream 401/403 unchanged (it only maps network failure/timeout to `502 ROUTER_UNAVAILABLE`), so a gate rejection reaches the browser as that status. |
| `/api/v1/*` returns `503 SERVICE_NOT_READY` | No data has been published to `biyahey-exports`; run the data build and `node scripts/r2-sync.mjs`. |
| Cloudflare error `1033` on `edge.<app-domain>` | The tunnel is not connected or the DNS route was created for a different tunnel. |
| Custom domain stays "Pending" | A conflicting DNS record exists for `app.<app-domain>`; remove it and re-add the custom domain. |
| `docker compose` rejects `!override` | Docker Compose is older than 2.24; upgrade the plugin on the VPS. |

## Related documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — components, request lifecycle and data flow.
- [INTEGRATION.md](INTEGRATION.md) — the self-hosted deployment, unchanged by this page.
- [API.md](API.md) — the HTTP contract the Worker serves and proxies.
- [PIPELINES.md](PIPELINES.md) — the data build that produces the R2 exports.
- [README.md](README.md) — the documentation index.
- [../infra/vps/README.md](../infra/vps/README.md) — the VPS, tunnel and planner gate.
- [../infra/cloudflared/config.yml](../infra/cloudflared/config.yml) — the tunnel ingress.
- [../services/worker/.dev.vars.example](../services/worker/.dev.vars.example) — every Worker variable and where it comes from.
- [../services/worker/wrangler.toml](../services/worker/wrangler.toml) — the Worker configuration you fill in.
- [../scripts/r2-sync.mjs](../scripts/r2-sync.mjs) — artifact upload to R2.
- [../.github/workflows/ci.yml](../.github/workflows/ci.yml),
  [../.github/workflows/deploy.yml](../.github/workflows/deploy.yml) and
  [../.github/workflows/data-refresh.yml](../.github/workflows/data-refresh.yml) —
  the workflows this page configures.
