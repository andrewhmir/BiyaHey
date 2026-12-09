#!/bin/sh
# Entrypoint for the planner-gate container.
#
# The gate sits between cloudflared and the Fastify BFF: it rejects any request
# whose `x-biyahey-router-secret` header does not match the secret held in this
# VPS environment, so a stray caller of the tunnel hostname never reaches the
# BFF (and therefore never reaches MOTIS). nginx cannot read environment
# variables in its config, so this script renders the config at container start.
#
# The secret is never committed: it comes from the repository-root `.env` on the
# VPS (see infra/vps/.env.example) and from `wrangler secret put` on the Worker
# side. Use a hex value (`openssl rand -hex 32`) so it is safe inside the nginx
# map key and the header value.
set -eu

: "${ROUTER_SHARED_SECRET:?ROUTER_SHARED_SECRET must be set in the VPS .env (openssl rand -hex 32)}"

# Reject values that would need quoting in the generated nginx config.
case "${ROUTER_SHARED_SECRET}" in
  *[!A-Za-z0-9]*)
    echo "planner-gate: ROUTER_SHARED_SECRET must be alphanumeric (use: openssl rand -hex 32)" >&2
    exit 1
    ;;
esac

CONFIG=/etc/nginx/conf.d/default.conf

cat > "${CONFIG}" <<EOF
# Generated at container start from the VPS environment. Do not edit in place.
# 1 = the caller presented the current (or, during rotation, the previous)
# shared secret; anything else is rejected with 403 before the BFF is called.
map \$http_x_biyahey_router_secret \$biyahey_gate_ok {
    default 0;
    "${ROUTER_SHARED_SECRET}" 1;
EOF

if [ -n "${ROUTER_SHARED_SECRET_PREVIOUS:-}" ]; then
  case "${ROUTER_SHARED_SECRET_PREVIOUS}" in
    *[!A-Za-z0-9]*)
      echo "planner-gate: ROUTER_SHARED_SECRET_PREVIOUS must be alphanumeric" >&2
      exit 1
      ;;
  esac
  printf '    "%s" 1;\n' "${ROUTER_SHARED_SECRET_PREVIOUS}" >> "${CONFIG}"
fi

cat >> "${CONFIG}" <<'EOF'
}

# Local liveness probe for the compose healthcheck; never routed by the tunnel.
server {
    listen 8790;
    location = /healthz {
        return 204;
    }

    # The four planner paths the Worker proxies. The tunnel ingress enforces the
    # same allow-list; this is defence in depth so a future ingress change
    # cannot expose another BFF route.
    location ~ ^/(plan|search|route-sketch|reverse-geocode)$ {
        if ($biyahey_gate_ok = 0) {
            return 403;
        }
        proxy_pass http://api:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
        # The BFF has no auth and does not need the shared secret: drop it.
        proxy_set_header x-biyahey-router-secret "";
    }

    location / {
        return 404;
    }
}
EOF

exec nginx -g 'daemon off;'
