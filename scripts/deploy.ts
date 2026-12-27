import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Deploys the committed code to the server (PLAN.md section 15.3), from this machine over SSH.
// The server gets a copy of HEAD made by git archive, so it needs no access to GitHub and holds
// no repository credentials. Releases sit in /srv/openhood/releases/<commit>, the newest three
// are kept, and /srv/openhood/current points at the running one.
//
//   pnpm server:setup    first time: upload, then run infra/host/setup.sh with sudo
//   pnpm server:deploy   every time after: upload, build and start, wait until healthy
//
// DEPLOY_HOST says where, for example ubuntu@203.0.113.7, from the environment or from .env.

const ROOT = '/srv/openhood';
const COMPOSE = `docker compose -f infra/docker-compose.prod.yml --env-file ${ROOT}/.env`;
const GEO_LOCAL = join('packages', 'geo', 'data', 'dbip');
const GEO_FILES = ['dbip-asn-lite.mmdb', 'dbip-city-lite.mmdb', 'SOURCE.txt'];

function fail(message: string): never {
  console.error(`deploy: ${message}`);
  process.exit(1);
}

function run(cmd: string, args: string[], input?: string): string {
  const res = spawnSync(cmd, args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });
  if (res.status !== 0) fail(`${cmd} ${args.join(' ')} exited with ${res.status}`);
  return res.stdout.trim();
}

/** Runs a shell command on the server, its output shown here. */
function remote(host: string, command: string): void {
  const res = spawnSync('ssh', [host, command], { stdio: 'inherit' });
  if (res.status !== 0) fail(`on the server: ${command} (exit ${res.status})`);
}

/** Runs a command on the server and returns its output; null when it fails. */
function remoteRead(host: string, command: string): string | null {
  const res = spawnSync('ssh', [host, command], { encoding: 'utf8' });
  return res.status === 0 ? res.stdout.trim() : null;
}

/** Streams git archive of the commit into the release folder on the server. */
function upload(host: string, commit: string): Promise<void> {
  const dir = `${ROOT}/releases/${commit}`;
  return new Promise((resolve, reject) => {
    const archive = spawn('git', ['archive', '--format=tar', commit], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const ssh = spawn('ssh', [host, `rm -rf ${dir} && mkdir -p ${dir} && tar -x -C ${dir}`], {
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    archive.stdout.pipe(ssh.stdin);
    let pending = 2;
    const done = (name: string) => (code: number | null) => {
      if (code !== 0) reject(new Error(`${name} exited with ${code}`));
      else if (--pending === 0) resolve();
    };
    archive.on('close', done('git archive'));
    ssh.on('close', done('ssh tar'));
  });
}

/** Sends the DB-IP files when the server's copy is missing or from another download. */
function syncGeo(host: string): void {
  const local = join(GEO_LOCAL, 'SOURCE.txt');
  if (!existsSync(local)) {
    console.log('deploy: no DB-IP files here (pnpm geo:download); hosting locations stay empty');
    return;
  }
  const there = remoteRead(host, `cat ${ROOT}/geo/SOURCE.txt`);
  if (there === readFileSync(local, 'utf8').trim()) return;
  console.log('deploy: sending the DB-IP databases');
  const res = spawnSync(
    'scp',
    [...GEO_FILES.map((f) => join(GEO_LOCAL, f)), `${host}:${ROOT}/geo/`],
    {
      stdio: 'inherit',
    },
  );
  if (res.status !== 0) fail('scp of the DB-IP files failed');
}

async function main() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const setup = process.argv.includes('--setup');
  const host = process.env.DEPLOY_HOST ?? '';
  if (!/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.:-]+$/.test(host)) {
    fail('set DEPLOY_HOST to user@address, for example ubuntu@203.0.113.7');
  }

  // Only committed, pushed code goes to the server, so what runs is always in the history.
  if (run('git', ['status', '--porcelain']) !== '') fail('commit or stash your changes first');
  const commit = run('git', ['rev-parse', '--short=12', 'HEAD']);
  if (run('git', ['branch', '-r', '--contains', commit]) === '') {
    fail(`${commit} is not pushed; push it first`);
  }

  if (setup) {
    remote(
      host,
      `sudo mkdir -p ${ROOT}/releases && sudo chown "$(id -un):" ${ROOT} ${ROOT}/releases`,
    );
  } else if (remoteRead(host, `test -s ${ROOT}/.env && echo ok`) !== 'ok') {
    fail(`no ${ROOT}/.env on the server; run pnpm server:setup first`);
  }

  console.log(`deploy: uploading ${commit}`);
  await upload(host, commit);
  const release = `${ROOT}/releases/${commit}`;

  if (setup) {
    remote(host, `sudo sh ${release}/infra/host/setup.sh`);
    syncGeo(host);
    console.log(
      `deploy: server ready. Fill in ${ROOT}/.env on the server, then pnpm server:deploy`,
    );
    return;
  }

  syncGeo(host);
  console.log('deploy: building and starting (the first build takes several minutes)');
  remote(
    host,
    `cd ${release} && ${COMPOSE} up -d --build --remove-orphans --wait --wait-timeout 600 && ln -sfn ${release} ${ROOT}/current`,
  );
  // Keep the newest three releases and drop unused images.
  remote(
    host,
    `cd ${ROOT}/releases && ls -1dt */ | tail -n +4 | xargs -r rm -rf && docker image prune -f >/dev/null`,
  );

  const site = remoteRead(host, `sed -n 's/^SITE_ADDRESS=//p' ${ROOT}/.env`);
  if (site) {
    const res = await fetch(`https://${site}/healthz`).catch((error: unknown) => error as Error);
    if (res instanceof Error || !res.ok) {
      fail(
        `https://${site}/healthz did not answer: ${res instanceof Error ? res.message : res.status}`,
      );
    }
    console.log(`deploy: ${commit} is live at https://${site}/`);
  }
}

await main();
