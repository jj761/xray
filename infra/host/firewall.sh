#!/bin/sh
# Defense layer 3 (PLAN.md section 6.7): containers may not reach private, link-local or
# carrier networks, whatever the code inside them does. Rules live in Docker's DOCKER-USER
# chain, which Docker evaluates before its own forwarding rules and never flushes. Run as root
# by openhood-firewall.service after Docker starts; safe to run again (it rebuilds the chain).
set -eu

# Every compose network of the stack sits inside this range (infra/docker-compose.prod.yml).
STACK=172.30.0.0/16
BLOCKED="169.254.0.0/16 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 0.0.0.0/8 127.0.0.0/8 224.0.0.0/4 240.0.0.0/4"

iptables -N DOCKER-USER 2>/dev/null || true
iptables -F DOCKER-USER
# Answers to connections that were allowed.
iptables -A DOCKER-USER -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
# Containers of the stack talking to each other (Docker still keeps the networks apart).
iptables -A DOCKER-USER -s "$STACK" -d "$STACK" -j RETURN
for net in $BLOCKED; do
  iptables -A DOCKER-USER -s "$STACK" -d "$net" -j DROP
done
iptables -A DOCKER-USER -j RETURN

# Containers get no IPv6 (Docker's default); refuse forwarded IPv6 in case that changes.
if command -v ip6tables >/dev/null 2>&1; then
  ip6tables -N DOCKER-USER 2>/dev/null || true
  ip6tables -F DOCKER-USER
  ip6tables -A DOCKER-USER -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
  ip6tables -A DOCKER-USER -j DROP
fi

echo "firewall: DOCKER-USER rebuilt"
iptables -S DOCKER-USER
