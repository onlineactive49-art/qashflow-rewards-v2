#!/usr/bin/env bash
# =============================================================================
# QashFlow Rewards V2.0 — Fresh Ubuntu 22.04/24.04 VPS Bootstrap Script
# Run as root or via: sudo bash deploy/vps-bootstrap.sh
# Installs Docker Engine + Compose v2, configures UFW (22, 80, 443), Fail2ban,
# and creates 2GB swap if RAM < 4GB.
# =============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Please run with sudo: sudo bash deploy/vps-bootstrap.sh"
  exit 1
fi

echo "==> 1/5 Updating packages & installing core utilities..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg lsb-release jq ufw fail2ban openssl

echo "==> 2/5 Installing Docker Engine & Docker Compose v2..."
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "${VERSION_CODENAME}") stable" | tee /etc/apt/sources.list.d/docker.list >/dev/null
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
else
  echo "    Docker already installed: $(docker --version)"
fi

if [[ -n "${SUDO_USER:-}" ]]; then
  usermod -aG docker "${SUDO_USER}" || true
fi

echo "==> 3/5 Configuring UFW Firewall (allowing ONLY SSH 22, HTTP 80, HTTPS 443)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP'
ufw allow 443/tcp comment 'HTTPS'
ufw --force enable

echo "==> 4/5 Enabling Fail2ban SSH protection..."
systemctl enable --now fail2ban

echo "==> 5/5 Checking memory & configuring 2GB swap if total RAM < 4GB..."
TOTAL_RAM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [[ "${TOTAL_RAM_MB}" -lt 4096 && ! -f /swapfile ]]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "    2GB swap enabled (RAM detected: ${TOTAL_RAM_MB}MB)"
fi

echo ""
echo "[OK] VPS Bootstrap Complete! Next steps:"
echo "  1) bash deploy/setup-env.sh"
echo "  2) (Optional Cloudflare Full Strict SSL) Place origin.pem & origin.key in infra/certs/"
echo "  3) bash deploy/deploy.sh"
