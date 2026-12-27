#!/bin/sh
# One-time server setup for Ubuntu 24.04 on Oracle Cloud (PLAN.md section 15.3). Run as root
# from an uploaded release; `pnpm deploy:setup` does this. Safe to run again.
#   sudo sh /srv/openhood/current/infra/host/setup.sh
set -eu

APP_USER=${APP_USER:-ubuntu}
ROOT=/srv/openhood
HERE=$(cd "$(dirname "$0")" && pwd)
export DEBIAN_FRONTEND=noninteractive

echo "== packages and automatic security updates"
apt-get update -q
apt-get upgrade -yq
apt-get install -yq ca-certificates curl gnupg unattended-upgrades netfilter-persistent openssl
dpkg-reconfigure -fnoninteractive unattended-upgrades

echo "== Docker from Docker's own repository"
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
usermod -aG docker "$APP_USER"
systemctl enable --now docker

echo "== SSH: keys only, no root login"
cat > /etc/ssh/sshd_config.d/10-openhood.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
sshd -t
systemctl reload ssh

# The host's own firewall: Oracle's Ubuntu image already refuses every incoming port except 22
# in /etc/iptables/rules.v4, and Docker's published ports (80, 443) are forwarded, not handled
# by that INPUT chain, so nothing else is opened here. Oracle advises against ufw on its images.
# The cloud side (the VCN security list) must allow 80 and 443: docs/HUMAN_STEPS.md, M9.

echo "== folders"
mkdir -p "$ROOT/releases" "$ROOT/geo" "$ROOT/host"
chown "$APP_USER:$APP_USER" "$ROOT" "$ROOT/releases" "$ROOT/geo"

echo "== container firewall and nightly backup"
install -m 0755 "$HERE/firewall.sh" "$ROOT/host/firewall.sh"
install -m 0644 "$HERE/openhood-firewall.service" /etc/systemd/system/
install -m 0644 "$HERE/openhood-backup.service" /etc/systemd/system/
install -m 0644 "$HERE/openhood-backup.timer" /etc/systemd/system/
sed -i "s/^User=.*/User=$APP_USER/" /etc/systemd/system/openhood-backup.service
systemctl daemon-reload
systemctl enable --now openhood-firewall.service
systemctl restart openhood-firewall.service
systemctl enable --now openhood-backup.timer

echo "== settings file"
if [ ! -f "$ROOT/.env" ]; then
  sed "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" \
    "$HERE/../env.production.example" > "$ROOT/.env"
  echo "Created $ROOT/.env with a new database password. Fill in the empty values."
fi
chown "$APP_USER:$APP_USER" "$ROOT/.env"
chmod 600 "$ROOT/.env"

echo "== done. Log out and in again so $APP_USER can use docker without sudo."
