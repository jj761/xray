import { readdirSync, readFileSync } from 'node:fs';
import pidusage from 'pidusage';

// Process inspection for the browser pool. The pool runs in a Linux container in production,
// where /proc tells us the whole Chrome process tree. On other systems (a Windows or macOS dev
// machine) only the root process is known; RSS and orphan checks are then partial, which is
// fine because production numbers are measured in the container.

export const HAS_PROC = process.platform === 'linux';

interface ProcInfo {
  pid: number;
  ppid: number;
  cmdline: string;
}

/** Every process visible in /proc. Processes that exit while being read are skipped. */
export function listProcesses(): ProcInfo[] {
  if (!HAS_PROC) return [];
  const out: ProcInfo[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      // The command name in /proc/<pid>/stat is in parentheses and may contain spaces, so the
      // parent pid is read after the last ')'.
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      const cmdline = readFileSync(`/proc/${name}/cmdline`, 'utf8').replaceAll('\0', ' ');
      out.push({ pid: Number(name), ppid, cmdline });
    } catch {
      // gone
    }
  }
  return out;
}

/**
 * The root and all of its descendants that are still running; empty when the root has exited.
 * Without /proc, only the root.
 */
export function processTree(rootPid: number, all: ProcInfo[] = listProcesses()): number[] {
  if (!HAS_PROC) return [rootPid];
  if (!all.some((p) => p.pid === rootPid)) return [];
  const children = new Map<number, number[]>();
  for (const p of all) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
  const tree: number[] = [];
  const stack = [rootPid];
  while (stack.length > 0) {
    const pid = stack.pop() as number;
    tree.push(pid);
    stack.push(...(children.get(pid) ?? []));
  }
  return tree;
}

/** Summed resident memory of a set of processes, in bytes. Missing processes count as 0. */
export async function rssOf(pids: number[]): Promise<number> {
  if (pids.length === 0) return 0;
  try {
    const stats = await pidusage(pids);
    return Object.values(stats).reduce((sum, s) => sum + (s?.memory ?? 0), 0);
  } catch {
    return 0;
  }
}

/** Processes whose command line contains the marker (for example a profile directory). */
export function processesWith(marker: string): number[] {
  return listProcesses()
    .filter((p) => p.cmdline.includes(marker) && p.pid !== process.pid)
    .map((p) => p.pid);
}

/** The value of --user-data-dir on a Chrome command line, which is unique per launch. */
export function userDataDirOf(pid: number): string | null {
  if (!HAS_PROC) return null;
  try {
    const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    const arg = cmd.find((a) => a.startsWith('--user-data-dir='));
    return arg ? arg.slice('--user-data-dir='.length) : null;
  } catch {
    return null;
  }
}

export function killPids(pids: number[]): void {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

export function clearRssHistory(): void {
  pidusage.clear();
}
