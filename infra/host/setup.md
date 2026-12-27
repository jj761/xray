# Server setup and operations

One Oracle Cloud Always Free Arm server (VM.Standard.A1.Flex, 2 OCPU, 12 GB, Ubuntu 24.04
aarch64). Everything below runs from the development machine unless it says "on the server".

## First time

1. The cloud side: the instance's VCN security list must allow TCP 80 and 443 and UDP 443 from
   anywhere, and TCP 22 (already there by default).
2. Put `DEPLOY_HOST=ubuntu@<server address>` in `.env` and check `ssh ubuntu@<address>` works.
3. `pnpm server:setup`. It uploads the pushed HEAD and runs `infra/host/setup.sh` with sudo:
   - packages upgraded, unattended security upgrades on;
   - Docker from Docker's own apt repository;
   - SSH by key only, no root login;
   - folders under `/srv/openhood`;
   - the container firewall (`firewall.sh`, run by `openhood-firewall.service` each time Docker
     starts) and the nightly backup timer;
   - `/srv/openhood/.env` made from `infra/env.production.example`, with a new database
     password, mode 600.
4. On the server, fill in the empty values in `/srv/openhood/.env` (`nano /srv/openhood/.env`).
5. `pnpm server:deploy`.

## Every deploy

`pnpm server:deploy` refuses uncommitted or unpushed code. It uploads HEAD with git archive (the
server needs no GitHub access), sends the DB-IP files if the server's copy differs, runs
`docker compose up -d --build --wait`, points `/srv/openhood/current` at the release, keeps the
newest three releases and checks `https://<SITE_ADDRESS>/healthz`. Migrations run when the API
starts.

## Firewalls

- Host: Oracle's Ubuntu image refuses every incoming port except 22 (`/etc/iptables/rules.v4`).
  Ports published by Docker (80, 443) are forwarded to Caddy, not handled by that INPUT chain.
  ufw is not used; Oracle advises against it on its images.
- Containers (defense layer 3, PLAN.md 6.7): `DOCKER-USER` drops traffic from the stack's
  networks (172.30.0.0/16) to link-local (including the cloud metadata address
  169.254.169.254), private, carrier-grade NAT, loopback and multicast ranges. Containers use
  1.1.1.1 and 9.9.9.9 for DNS, because Oracle's resolver sits at 169.254.169.254.
- Docker networks: the workers are on `queue` (Redis only, no route out) and `egress`
  (internet); they cannot reach the API or Postgres. The API reaches Redis on `store`.
  Postgres is only on `data`, which only the API and the backup job join.

Check on the server:

```
sudo iptables -S DOCKER-USER
docker compose -p openhood exec worker node -e "require('node:net').connect(80,'169.254.169.254').on('connect',()=>console.log('OPEN')).on('error',e=>console.log('blocked',e.code)).setTimeout(5000,function(){console.log('blocked (timeout)');this.destroy()})"
```

## Backups

`openhood-backup.timer` runs `infra/backup/backup.sh` at 03:15 UTC: a pg_dump to
`r2:<BACKUP_BUCKET>/backups/daily/<date>.dump`, a weekly copy on Sundays, keeping 7 daily and 4
weekly. Run one now with `sudo systemctl start openhood-backup.service`; see the result with
`journalctl -u openhood-backup.service`.

Restore, on the server, into the running database:

```
cd /srv/openhood/current
docker compose -f infra/docker-compose.prod.yml --env-file /srv/openhood/.env run --rm --entrypoint sh backup -c \
  'rclone cat r2:$BACKUP_BUCKET/backups/daily/<date>.dump | pg_restore --clean --if-exists --no-owner -d openhood'
```

## Logs

`docker compose -p openhood logs -f api` (pino JSON). Caddy's access log leaves out visitor
addresses, headers and query strings. Each container keeps at most 5 files of 10 MB.

## Retention

The API deletes finished scans older than 90 days, their reports and screenshots, at start and
every 6 hours (`apps/api/src/retention.ts`).
