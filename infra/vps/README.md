# VPS side of the Cloudflare deployment

The Cloudflare platform deployment runs the PWA, the platform API, D1 and R2 on
Cloudflare, and keeps three things on a small VPS:

1. **MOTIS** (`services/routing`, port 8080) — route planning and geocoding.
2. **The Fastify BFF** (`services/api`, port 8787) — pricing, provenance, search
   and the planner endpoints the Worker proxies.
3. **The Python data build** — the long, network-heavy build that produces
   `data/build/`; it does not need to run on every deploy.

A **Cloudflare Tunnel** (`cloudflared`) makes the planner endpoints reachable at
a private edge hostname (`edge.<app-domain>`) with no inbound firewall port. In
front of the BFF, a small **planner gate** checks a shared-secret header the
Worker sends, so the tunnel hostname is useless to anyone else and MOTIS never
sees a stray request. Only four planner paths are routed.

This page is the VPS half of the runbook. The Cloudflare-side pages — D1, R2,
Access, Turnstile, secrets, rate rules and the deploy workflow — are in
[../../docs/CLOUDFLARE.md](../../docs/CLOUDFLARE.md). The local, self-hosted
deployment of the same services is in [../../docs/INTEGRATION.md](../../docs/INTEGRATION.md)
and is unchanged by this page.

> Nothing in this repository is deployed. Every hostname, tunnel id and secret in
> this page is a placeholder until the operator runs the commands below.

## What you need

| Requirement | Why |
|---|---|
| Ubuntu 24.04 or Debian 13, 2 vCPU, 4 GB RAM, 40 GB SSD | MOTIS import and the data build are the heavy steps; 4 GB is the practical floor for the NCR graph. |
| Docker Engine 24+ with the Compose plugin, **Compose >= 2.24** | The VPS override uses the `!override` tag so the base stack's public port bindings are replaced by loopback bindings. |
| Outbound HTTPS; inbound only SSH | The tunnel dials out; ports 8080/8787/8790 are bound to loopback. |
| Python 3.10 and the pipeline dependencies | The data build (`pipelines/requirements.txt`). |
| A repository checkout at `/opt/biyahey` | The systemd unit uses this path; adjust the unit if you choose another. |

## 1. Prepare the host

```bash
# Docker Engine + Compose plugin: follow the official install instructions for
# your distribution, then confirm the version is new enough for !override.
docker --version
docker compose version   # must be >= 2.24

sudo mkdir -p /opt/biyahey
sudo chown "$USER":"$USER" /opt/biyahey
git clone https://github.com/andrewhmir/BiyaHey.git /opt/biyahey
cd /opt/biyahey
```

Build the routing data. This is the same build as the self-hosted deployment
(see [../../docs/PIPELINES.md](../../docs/PIPELINES.md)); it needs ~612 MB of
download for the national extract, and roughly 90 minutes for the national graph
(about 20 minutes for the NCR clip) on this class of VPS:

```bash
python3 -m venv pipelines/.venv
pipelines/.venv/bin/pip install -r pipelines/requirements.txt
npm ci
npm run data:build -- --region ncr      # or: npm run data:build -- --region ph
ls -lh data/build/gtfs/gtfs.zip data/build/osm/ncr.osm.pbf
```

`data/build/` is gitignored and must exist before the stack starts: both
containers mount it read-only and MOTIS re-imports whenever its inputs change.

## 2. Configure secrets and start the stack

The VPS holds the shared secret that proves a planner request came from the
Worker. Generate it once and use the **same value** on both sides:

```bash
cp infra/vps/.env.example .env
chmod 600 .env
openssl rand -hex 32
# Put that value in .env as ROUTER_SHARED_SECRET, and also set it as a Worker
# secret later (docs/CLOUDFLARE.md, step 6):
#   cd services/worker && npx wrangler secret put ROUTER_SHARED_SECRET

# Set BIYAHEY_APP_ORIGIN in .env to the public Worker origin,
# for example https://app.example.org.
```

Start the stack:

```bash
docker compose -f docker-compose.yml -f infra/vps/docker-compose.yml up -d --wait
docker compose -f docker-compose.yml -f infra/vps/docker-compose.yml ps
curl -fsS http://127.0.0.1:8787/health      # BFF
curl -fsS http://127.0.0.1:8790/healthz     # planner gate
```

All three services (`routing`, `api`, `planner-gate`) must be running and the two
with healthchecks must report `(healthy)`; `--wait` blocks until they do. The
first start imports the MOTIS graph and can take minutes (the healthcheck allows
up to 1800 s). The base file and its healthchecks are unchanged — the override
only binds the published ports to loopback, locks `CORS_ORIGINS` to the public
origin, adds the planner gate, and caps container log size.

The systemd unit makes the stack survive a reboot:

```bash
sudo cp infra/systemd/biyahey-stack.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now biyahey-stack.service
systemctl status biyahey-stack.service
```

## 3. Create the Cloudflare Tunnel on the VPS

This uses a locally-managed tunnel: the ingress rules are the
[cloudflared config](../cloudflared/config.yml) in this repository, so the path
restriction is reviewable and versioned. (A remotely-managed tunnel installed
with `sudo cloudflared service install <token>` is an alternative, but then the
path allow-list is dashboard state instead of repository state.)

```bash
# Install the cloudflared package from Cloudflare's repository for your distro.
cloudflared --version

# Authenticate. On a headless VPS this prints a URL: open it in any browser,
# choose the zone, and save ~/.cloudflared/cert.pem (needed for DNS routing).
cloudflared tunnel login

# Create the tunnel. Note the printed tunnel UUID.
cloudflared tunnel create biyahey-edge

# Create the DNS record for the edge hostname (edge.<app-domain>).
cloudflared tunnel route dns biyahey-edge edge.example.org
```

Then install the config and credentials where the systemd unit expects them:

```bash
sudo mkdir -p /etc/cloudflared
sudo install -m 0644 infra/cloudflared/config.yml /etc/cloudflared/config.yml
sudo useradd --system --no-create-home --shell /usr/sbin/nologin cloudflared
sudo install -m 0600 -o cloudflared -g cloudflared \
  ~/.cloudflared/<tunnel-id>.json /etc/cloudflared/<tunnel-id>.json
```

Edit `/etc/cloudflared/config.yml` and replace both placeholders: `tunnel:` with
the UUID, `credentials-file:` with the installed path, and `edge.<app-domain>`
with the real edge hostname. Keep the ingress list exactly as shipped — the
first rule matches only the four planner paths and forwards them to the planner
gate on `127.0.0.1:8790`; the last rule returns 404 for everything else.

Test the connector before enabling the service, then enable it:

```bash
sudo -u cloudflared cloudflared --config /etc/cloudflared/config.yml tunnel run
# In another shell: the request has no shared-secret header, so the planner gate
# answers 403. A 403 proves the tunnel and the gate are alive; 404 means the path
# is not routed; 1033 means the connector is not connected.
curl -sS -o /dev/null -w '%{http_code}\n' https://edge.example.org/plan

sudo cp infra/systemd/biyahey-cloudflared.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now biyahey-cloudflared.service
journalctl -u biyahey-cloudflared.service -f
```

In the Cloudflare dashboard the tunnel should show **Healthy** under Zero Trust
→ Networks → Tunnels.

## 4. The shared-secret header and the planner gate

The Worker's planner proxy forwards the four planner paths to `ROUTER_URL`
(`https://edge.<app-domain>`) and adds this header to every upstream request:

```txt
x-biyahey-router-secret: <ROUTER_SHARED_SECRET>
```

The `planner-gate` compose service (the `nginx:1.27-alpine` container in
[../vps/docker-compose.yml](docker-compose.yml), config generated by
[planner-gate-entrypoint.sh](planner-gate-entrypoint.sh)) compares that header
against `ROUTER_SHARED_SECRET` from the VPS `.env` and:

- **403** for any other value or a missing header, before the BFF is called;
- **proxy** to `api:8787` for the four planner paths only, dropping the header so
  the BFF never holds the secret;
- **404** for every other path (the tunnel ingress enforces the same allow-list).

The secret never appears in the repository, a compose file, a systemd unit or a
container image: it lives in the root `.env` (mode 0600) on the VPS and as a
Worker secret on Cloudflare. Verify the rejection locally on the VPS:

```bash
# No header -> 403, never reaches the BFF.
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8790/plan

# Correct header -> the BFF answers (400 for an invalid body proves it got there;
# 403 would mean the secret in .env does not match the one you sent).
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H "x-biyahey-router-secret: $(grep '^ROUTER_SHARED_SECRET=' .env | cut -d= -f2)" \
  -X POST http://127.0.0.1:8790/plan -H 'content-type: application/json' -d '{}'
```

**Rotating the secret without downtime**

1. Generate a new value: `openssl rand -hex 32`.
2. On the VPS, set `ROUTER_SHARED_SECRET_PREVIOUS` to the **old** value and
   `ROUTER_SHARED_SECRET` to the **new** value in `.env`, then
   `sudo systemctl restart biyahey-stack` (the gate now accepts both).
3. Update the Worker secret: `cd services/worker && npx wrangler secret put ROUTER_SHARED_SECRET`
   with the new value. Worker secrets are read at request time; no redeploy is
   needed for the value change alone.
4. Verify planner requests succeed (`npx wrangler tail biyahey` while calling
   `/api/plan`; the gate log shows no 403), then remove
   `ROUTER_SHARED_SECRET_PREVIOUS` from `.env` and restart the stack again.
5. The old value now fails with 403.

Optionally, an outer Cloudflare WAF custom rule can also block requests to
`edge.<app-domain>` without the header (Security → WAF → Custom rules). It is
defence in depth only — the gate is the enforcement point — and it has its own
copy of the secret, so remember to update the rule when you rotate, or leave the
rule out and rely on the gate.

## 5. Firewall

No inbound HTTP/S port is needed: the tunnel is outbound, and compose publishes
8080/8787/8790 on loopback only. On the host:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw enable
```

Docker's published ports bypass `ufw` rules, which is exactly why the override
binds them to `127.0.0.1` instead of relying on the firewall.

## 6. Operating the VPS

| Task | Command |
|---|---|
| Status | `docker compose -f docker-compose.yml -f infra/vps/docker-compose.yml ps` |
| BFF health | `curl -fsS http://127.0.0.1:8787/health` |
| Gate health | `curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8790/healthz` |
| MOTIS health | `curl -fsS "http://127.0.0.1:8080/api/v1/geocode?text=Cubao"` |
| Gate logs | `docker compose -f docker-compose.yml -f infra/vps/docker-compose.yml logs -f planner-gate` |
| BFF logs | `docker compose -f docker-compose.yml -f infra/vps/docker-compose.yml logs -f api` |
| Router logs | `docker compose -f docker-compose.yml -f infra/vps/docker-compose.yml logs -f routing` |
| Tunnel status | `systemctl status biyahey-cloudflared` / `cloudflared tunnel info biyahey-edge` |
| Tunnel logs | `journalctl -u biyahey-cloudflared -f` |
| Restart the stack | `sudo systemctl restart biyahey-stack` |
| Update the code | `cd /opt/biyahey && git pull`, rebuild images if `services/` changed, then `sudo systemctl restart biyahey-stack` |

## 7. Refreshing data and publishing artifacts to R2

The data build is deliberate: downloads, ~90 minutes of CPU and a few GB of
disk. It is not part of any deploy. When the operator has run it (on this VPS or
on another machine with the same prerequisites), upload the artifacts the
Worker reads from the `biyahey-exports` R2 bucket:

```bash
export CLOUDFLARE_API_TOKEN=...       # scoped token, see docs/CLOUDFLARE.md
export CLOUDFLARE_ACCOUNT_ID=...
node scripts/r2-sync.mjs --bucket biyahey-exports --dry-run   # list keys first
node scripts/r2-sync.mjs --bucket biyahey-exports
```

The script uploads exactly these keys with `wrangler r2 object put`:

| Local file | R2 key |
|---|---|
| `data/build/gtfs/gtfs.zip` | `gtfs.zip` |
| `data/build/route-index.json` | `route-index.json` |
| `data/build/api/*.json` | `api/<name>.json` |

The same commands are wrapped by the manual **Data refresh** GitHub workflow
(`.github/workflows/data-refresh.yml`); it is `workflow_dispatch` only because it
needs a runner with pyosmium, ~10 GB of free disk and network access.

MOTIS must re-import the new inputs: `sudo systemctl restart biyahey-stack`
(the import is hash-keyed, so unchanged inputs restart in about 2 seconds).

## 8. Troubleshooting

What to check when the Worker reports `ROUTER_UNAVAILABLE`, reporting a `502`:

1. `systemctl status biyahey-cloudflared` — is the connector running?
2. `cloudflared tunnel info biyahey-edge` — are connectors listed?
3. `curl -fsS http://127.0.0.1:8787/health` — is the BFF healthy?
4. `curl -sS -o /dev/null -w '%{http_code}\n' -H "x-biyahey-router-secret: ..." http://127.0.0.1:8790/plan -X POST -H 'content-type: application/json' -d '{}'`
   — a `403` means the VPS and Worker secrets differ; see step 4.
5. `/etc/cloudflared/config.yml` — wrong hostname gives Cloudflare 1033 or 404;
   a wrong ingress path returns 404 without touching the gate.

The Worker forwards the gate's `401`/`403` unchanged, so a secret mismatch is
visible as a `403` from `/api/plan` rather than a `502`; a `502
ROUTER_UNAVAILABLE` means the Worker could not reach the edge at all (tunnel,
gate or BFF down).

Handler errors (`400`, `422`, `502` JSON bodies) come from the BFF itself and are
covered by [../../docs/API.md](../../docs/API.md).

## Related documentation

- [../../docs/CLOUDFLARE.md](../../docs/CLOUDFLARE.md) — account, D1, R2, Access,
  Turnstile, secrets, WAF rate rules, deploy and rollback.
- [../../docs/INTEGRATION.md](../../docs/INTEGRATION.md) — the self-hosted
  deployment contract for the same services.
- [../../docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md) — components and data flow.
- [../../docs/PIPELINES.md](../../docs/PIPELINES.md) — the data build this VPS runs.
- [../cloudflared/config.yml](../cloudflared/config.yml) — the tunnel ingress.
- [../systemd/biyahey-stack.service](../systemd/biyahey-stack.service) and
  [../systemd/biyahey-cloudflared.service](../systemd/biyahey-cloudflared.service) —
  the two units.
