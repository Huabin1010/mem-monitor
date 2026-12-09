'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MEMINFO_FILE = '/proc/meminfo';
const CGROUP_FILE = '/proc/self/cgroup';
const CGROUP_ROOT = '/sys/fs/cgroup';
const PKEXEC = '/usr/bin/pkexec';
const HELPER = path.join(ROOT, 'bin', 'reclaim-cache');

// Filesystem cache is re-readable, so reclaiming it is always safe for running
// processes. These bounds keep a single click from turning into a multi-minute
// kernel stall or a no-op.
const MIN_REQUEST_BYTES = 16 * 1024 * 1024;
const MAX_REQUEST_BYTES = 32 * 1024 ** 3;
// Ask the kernel in small steps and stop if anonymous memory starts being
// swapped out, so a desktop workload that refaults files cannot turn a cache
// clean into a swap storm.
const CHUNK_BYTES = 64 * 1024 * 1024;
const SWAP_GUARD_BYTES = 32 * 1024 * 1024;
const SETTLE_MS = 350;

function readMeminfo() {
  const values = {};
  const raw = fs.readFileSync(MEMINFO_FILE, 'utf8');
  for (const line of raw.split('\n')) {
    const match = /^([A-Za-z_()]+):\s+(\d+)/.exec(line);
    if (match) values[match[1]] = Number(match[2]) * 1024;
  }
  return {
    total: values.MemTotal || 0,
    available: values.MemAvailable || 0,
    cached: values.Cached || 0,
    swapFree: values.SwapFree || 0,
  };
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function ownCgroupDir() {
  try {
    const line = fs
      .readFileSync(CGROUP_FILE, 'utf8')
      .split('\n')
      .find((entry) => entry.startsWith('0::'));
    if (!line) return null;
    return line.slice(3).trim() || '/';
  } catch {
    return null;
  }
}

function isWritable(file) {
  try {
    fs.accessSync(file, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// Prefer the delegated systemd user service cgroup: it covers every process of
// the signed-in user and nothing owned by root or other users.
function sessionCgroup() {
  const own = ownCgroupDir();
  if (!own) return null;
  const parts = own.split('/').filter(Boolean);
  let fallback = null;
  for (let depth = parts.length; depth > 0; depth--) {
    const dir = path.join(CGROUP_ROOT, ...parts.slice(0, depth));
    const file = path.join(dir, 'memory.reclaim');
    if (!fs.existsSync(file) || !isWritable(file)) continue;
    if (/^user@\d+\.service$/.test(path.basename(dir))) return { dir, file };
    if (!fallback) fallback = { dir, file };
  }
  return fallback;
}

function cgroupStat(dir) {
  const stat = {};
  try {
    const raw = fs.readFileSync(path.join(dir, 'memory.stat'), 'utf8');
    for (const line of raw.split('\n')) {
      const [key, value] = line.trim().split(/\s+/);
      if (key) stat[key] = Number(value);
    }
  } catch {
    return null;
  }
  return stat;
}

function helperAvailable() {
  try {
    fs.accessSync(HELPER, fs.constants.X_OK);
    return fs.existsSync(PKEXEC);
  } catch {
    return false;
  }
}

// polkit has no "list agents" API, but every desktop authentication agent runs
// as a process in the user's session. Without one, pkexec waits forever, so we
// look for a plausible agent before handing off to it.
const AUTH_AGENT_HINT = /(polkit|policykit|authentication-agent|gnome-shell|plasmashell)/i;

function hasAuthAgent() {
  const uid = process.getuid();
  let entries;
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    return true;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const base = path.join('/proc', entry);
    try {
      if (fs.statSync(base).uid !== uid) continue;
      const comm = fs.readFileSync(path.join(base, 'comm'), 'utf8').trim();
      if (AUTH_AGENT_HINT.test(comm)) return true;
    } catch {
      // Process exited while scanning.
    }
  }
  return false;
}

function capabilities() {
  const session = sessionCgroup();
  const helper = helperAvailable();
  return {
    session: session
      ? { available: true, scope: path.basename(session.dir) }
      : { available: false, reason: 'unsupported' },
    system: helper
      ? { available: true, agent: hasAuthAgent() }
      : { available: false, reason: 'unsupported' },
  };
}

async function writeSessionReclaim(file, bytes) {
  try {
    await fs.promises.writeFile(file, String(bytes));
    return null;
  } catch (error) {
    return error.code || 'failed';
  }
}

function runHelper() {
  return new Promise((resolve) => {
    if (!hasAuthAgent()) return resolve({ ok: false, error: 'noagent' });
    execFile(
      PKEXEC,
      [HELPER, '1'],
      { timeout: 90000, maxBuffer: 64 * 1024 },
      (error, _stdout, stderr) => {
        if (!error) return resolve({ ok: true });
        const text = `${stderr || ''} ${error.message || ''}`;
        if (/authentication agent/i.test(text)) return resolve({ ok: false, error: 'noagent' });
        if (error.killed) return resolve({ ok: false, error: 'timeout' });
        if (/not authorized|cancel|dismiss|denied/i.test(text)) {
          return resolve({ ok: false, error: 'denied' });
        }
        if (error.code === 126 || error.code === 127) return resolve({ ok: false, error: 'denied' });
        return resolve({ ok: false, error: 'failed' });
      }
    );
  });
}

function mapWriteError(code) {
  if (code === 'EACCES' || code === 'EPERM') return 'denied';
  if (code === 'ENOENT' || code === 'EINVAL') return 'unsupported';
  return 'failed';
}

async function measure(before, mode, writeError) {
  await delay(SETTLE_MS);
  const after = readMeminfo();
  const released = Math.max(0, before.cached - after.cached);
  const availableGain = Math.max(0, after.available - before.available);
  const swapDelta = after.swapFree - before.swapFree;
  const partial = Boolean(writeError) && released > MIN_REQUEST_BYTES;
  const result = { mode, released, availableGain, swapDelta, partial };

  if (writeError && !partial) {
    return { ...result, ok: false, error: mapWriteError(writeError) };
  }
  if (released < MIN_REQUEST_BYTES) {
    return { ...result, ok: true, empty: true };
  }
  return { ...result, ok: true };
}

async function reclaimSession() {
  const cgroup = sessionCgroup();
  if (!cgroup) return { ok: false, mode: 'session', error: 'unsupported' };

  const stat = cgroupStat(cgroup.dir);
  const inactiveFile = stat ? stat.inactive_file || 0 : 0;
  if (inactiveFile < MIN_REQUEST_BYTES) {
    return { ok: true, mode: 'session', released: 0, availableGain: 0, swapDelta: 0, empty: true };
  }

  // Only request inactive file pages: active cache stays hot, and a request that
  // never exceeds file pages keeps the kernel from swapping anonymous memory.
  const request = Math.min(Math.floor(inactiveFile * 0.95), MAX_REQUEST_BYTES);
  const before = readMeminfo();
  let remaining = request;
  let writeError = null;
  while (remaining > 0) {
    const chunk = Math.min(CHUNK_BYTES, remaining);
    writeError = await writeSessionReclaim(cgroup.file, chunk);
    if (writeError) break;
    remaining -= chunk;
    const now = readMeminfo();
    if (before.swapFree - now.swapFree > SWAP_GUARD_BYTES) break;
    if (before.cached - now.cached >= request) break;
  }
  return measure(before, 'session', writeError);
}

async function reclaimSystem() {
  if (!helperAvailable()) return { ok: false, mode: 'system', error: 'unsupported' };
  const before = readMeminfo();
  const outcome = await runHelper();
  if (!outcome.ok) return { ok: false, mode: 'system', error: outcome.error };
  return measure(before, 'system', null);
}

function reclaim(mode) {
  if (mode === 'system') return reclaimSystem();
  if (mode === 'session') return reclaimSession();
  return Promise.resolve({ ok: false, error: 'unsupported' });
}

module.exports = { capabilities, reclaim };
