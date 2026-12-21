#!/usr/bin/env bash
# =============================================================================
# QashFlow Rewards V2.0 — Install Operational Cron Jobs
#   - Hourly Double-Entry Ledger Trial Balance audit
#   - Daily 03:00 UTC PostgreSQL compressed backup
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "${ROOT_DIR}/backups/logs"

CRON_LEDGER="0 * * * * cd ${ROOT_DIR} && docker compose -f docker-compose.prod.yml --env-file .env.production exec -T api node scripts/verify-trial-balance.mjs >> ${ROOT_DIR}/backups/logs/ledger-audit.log 2>&1"
CRON_BACKUP="0 3 * * * bash ${ROOT_DIR}/deploy/backup-postgres.sh >> ${ROOT_DIR}/backups/logs/pg-backup.log 2>&1"

(
  crontab -l 2>/dev/null | grep -v "verify-trial-balance.mjs" | grep -v "backup-postgres.sh" || true
  echo "${CRON_LEDGER}"
  echo "${CRON_BACKUP}"
) | crontab -

echo "[OK] Installed hourly Ledger Trial Balance check & daily 03:00 UTC PostgreSQL backup."
crontab -l | grep -E "verify-trial-balance|backup-postgres"
