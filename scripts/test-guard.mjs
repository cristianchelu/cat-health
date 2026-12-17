#!/usr/bin/env node
/**
 * Runs a test command in its own process group and kills the whole group when
 * one process passes TEST_GUARD_PROCESS_MB of resident memory or the group
 * passes TEST_GUARD_TOTAL_MB, so a runaway test fails instead of taking the
 * machine down. It polls `ps` rather than trusting --max-old-space-size because
 * the known runaway, a failing node:assert diff (packages/ui/src/test/domSafeAssert.ts),
 * allocates outside the V8 heap.
 */
import { execFile, spawn } from 'node:child_process';
import { totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const MB = 1024 * 1024;
const POLL_MS = 100;
const totalLimitMb = Number(
  process.env.TEST_GUARD_TOTAL_MB ??
    Math.min(8192, Math.floor((totalmem() * 0.6) / MB)),
);
const processLimitMb = Number(
  process.env.TEST_GUARD_PROCESS_MB ?? Math.min(3072, totalLimitMb),
);
const verbose = process.env.TEST_GUARD_VERBOSE === '1';

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('usage: node scripts/test-guard.mjs <command> [args...]');
  process.exit(2);
}

// Test processes keep V8's compiled code between runs: most of a short test
// file's time is compiling jsdom and the app's modules before any test runs.
const env = {
  NODE_COMPILE_CACHE: fileURLToPath(
    new URL('../node_modules/.cache/node-compile-cache', import.meta.url),
  ),
  ...process.env,
};

const child = spawn(command, args, { stdio: 'inherit', detached: true, env });
const groupId = child.pid;
let stoppedBy = '';
let peakProcessMb = 0;
let peakTotalMb = 0;

const run = promisify(execFile);

/** Resident memory of every process in the group, in megabytes, by pid. */
async function groupMemory() {
  const { stdout } = await run('ps', ['-A', '-o', 'pgid=,pid=,rss=']);
  const usage = new Map();
  for (const line of stdout.split('\n')) {
    const [pgid, pid, rssKb] = line.trim().split(/\s+/).map(Number);
    if (pgid === groupId) usage.set(pid, rssKb / 1024);
  }
  return usage;
}

function stop(reason) {
  if (stoppedBy) return;
  stoppedBy = reason;
  try {
    process.kill(-groupId, 'SIGKILL');
  } catch {
    // The group already exited.
  }
}

let polling = false;
const poller = setInterval(async () => {
  if (polling || stoppedBy) return;
  polling = true;
  try {
    const usage = await groupMemory();
    let totalMb = 0;
    for (const [pid, mb] of usage) {
      totalMb += mb;
      peakProcessMb = Math.max(peakProcessMb, mb);
      if (mb > processLimitMb) {
        stop(
          `process ${pid} reached ${Math.round(mb)} MB (limit ${processLimitMb} MB)`,
        );
      }
    }
    peakTotalMb = Math.max(peakTotalMb, totalMb);
    if (totalMb > totalLimitMb) {
      stop(
        `the test processes reached ${Math.round(totalMb)} MB together (limit ${totalLimitMb} MB)`,
      );
    }
  } catch {
    // `ps` failed once; the next poll tries again.
  } finally {
    polling = false;
  }
}, POLL_MS);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    try {
      process.kill(-groupId, signal);
    } catch {
      // The group already exited.
    }
  });
}

child.on('exit', (code, signal) => {
  clearInterval(poller);
  if (verbose) {
    console.error(
      `test-guard: peak ${Math.round(peakProcessMb)} MB in one process, ${Math.round(peakTotalMb)} MB together`,
    );
  }
  if (stoppedBy) {
    console.error(`\ntest-guard: stopped the tests because ${stoppedBy}.`);
    process.exit(1);
  }
  process.exit(code ?? (signal ? 1 : 0));
});
