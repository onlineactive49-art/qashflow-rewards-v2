#!/usr/bin/env bash
# =============================================================================
# QashFlow Rewards V2.0 — One-Command Production VPS Deploy Script
# Performs:
#   1. .env.production validation (blocks placeholder secrets)
#   2. Automatic Cloudflare Full (Strict) SSL detection (infra/certs/origin.pem)
#   3. Builds & launches PostgreSQL, Redis, API, Web & Nginx via Docker Compose
#   4. Executes compiled SQL migrations + idempotent core seed inside API container
#   5. Atomically claims initial Super Admin bootstrap (eliminating public race window)
#   6. Verifies live /api/v1/health/ready & Double-Entry Trial Balance = 0
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${ROOT_DIR}"

ENV_FILE="${ROOT_DIR}/.env.production"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.prod.yml"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[ERROR] Missing ${ENV_FILE}. Run: bash deploy/setup-env.sh"
  exit 1
fi

if grep -q "REPLACE_WITH_" "${ENV_FILE}"; then
  echo "[ERROR] ${ENV_FILE} still contains REPLACE_WITH_ placeholders. Fill all secrets first."
  exit 1
fi

# Load env vars safely for docker compose substitution
set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

# Detect Cloudflare Origin Certificate for Full (Strict) SSL
if [[ -f "${ROOT_DIR}/infra/certs/origin.pem" && -f "${ROOT_DIR}/infra/certs/origin.key" ]]; then
  chmod 600 "${ROOT_DIR}/infra/certs/origin.key"
  export NGINX_CONF="./infra/nginx/qashflow-ssl.conf"
  echo "==> SSL Mode: Cloudflare Full (Strict) HTTPS detected (infra/certs/origin.pem)"
else
  export NGINX_CONF="./infra/nginx/qashflow.conf"
  echo "==> SSL Mode: HTTP (Port 80). For Full Strict SSL, place origin.pem & origin.key in infra/certs/ and re-run."
fi

echo "==> 1/5 Building production containers (API & Next.js Web)..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" build

echo "==> 2/5 Starting PostgreSQL & Redis..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" up -d postgres redis

echo "==> 3/5 Running database migrations & idempotent seed..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" run --rm --no-deps api node apps/api/dist/scripts/migrate.js
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" run --rm --no-deps api node apps/api/dist/scripts/seed.js

echo "==> 4/5 Launching API, Next.js Web & Nginx reverse proxy..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" up -d api web nginx

echo "==> 5/5 Verifying live readiness & Double-Entry Ledger Trial Balance..."
for i in $(seq 1 30); do
  if docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T api \
      wget -qO- http://127.0.0.1:4000/api/v1/health/ready >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

READY_JSON="$(docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T api wget -qO- http://127.0.0.1:4000/api/v1/health/ready)"
echo "${READY_JSON}"

# Atomically claim initial Super Admin bootstrap if not yet bootstrapped
if [[ -n "${ADMIN_BOOTSTRAP_EMAIL:-}" && -n "${ADMIN_BOOTSTRAP_PASSWORD:-}" ]]; then
  STATUS_JSON="$(docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T api wget -qO- http://127.0.0.1:4000/api/v1/auth/admin/bootstrap-status || true)"
  if echo "${STATUS_JSON}" | grep -q '"bootstrapped":false'; then
    echo "==> Claiming initial Super Admin account (${ADMIN_BOOTSTRAP_EMAIL})..."
    docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T api node -e "
      fetch('http://127.0.0.1:4000/api/v1/auth/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: process.env.ADMIN_BOOTSTRAP_EMAIL,
          password: process.env.ADMIN_BOOTSTRAP_PASSWORD
        })
      }).then(async r => {
        if (!r.ok) { console.error(await r.text()); process.exit(1); }
        console.log('[OK] Super Admin bootstrapped successfully.');
      });
    "
  fi
fi

echo "==> Running full Ledger Trial Balance & Wallet Reconciliation check..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T api node scripts/verify-trial-balance.mjs

echo ""
echo "=================================================================="
echo "[SUCCESS] QashFlow Rewards V2.0 is LIVE!"
echo "  User App      : ${NEXT_PUBLIC_APP_URL}"
echo "  Admin Console : ${NEXT_PUBLIC_APP_URL}/admin"
echo "  API Health    : ${NEXT_PUBLIC_APP_URL}/api/v1/health/ready"
echo "=================================================================="
