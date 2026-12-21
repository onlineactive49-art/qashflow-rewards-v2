#!/usr/bin/env bash
# =============================================================================
# QashFlow Rewards V2.0 — Daily Compressed PostgreSQL Backup (14-day retention)
# Usage: bash deploy/backup-postgres.sh
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env.production"
BACKUP_DIR="${ROOT_DIR}/backups/postgres"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

STAMP="$(date -u +"%Y%m%d_%H%M%SZ")"
OUT_GZ="${BACKUP_DIR}/qashflow_v2_${STAMP}.sql.gz"

docker compose -f "${ROOT_DIR}/docker-compose.prod.yml" --env-file "${ENV_FILE}" exec -T postgres \
  pg_dump -U "${POSTGRES_USER:-qashflow_prod}" -d "${POSTGRES_DB:-qashflow_v2_prod}" --format=plain --no-owner --no-acl \
  | gzip -9 > "${OUT_GZ}"

chmod 600 "${OUT_GZ}"
find "${BACKUP_DIR}" -type f -name 'qashflow_v2_*.sql.gz' -mtime +"${RETENTION_DAYS}" -delete

echo "[OK] PostgreSQL backup written: ${OUT_GZ} ($(du -h "${OUT_GZ}" | cut -f1))"
