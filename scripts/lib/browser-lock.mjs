// The machine-wide browser lock of `npm run test:browser`: one browser run at
// a time on this Mac, never two in parallel.
//
// The lock is a directory, `mkdir <root>/aitamara-browser.lock` (atomic),
// holding three files: pid, worktree, since. The root is /tmp (not $TMPDIR:
// it differs between sessions, and the lock only works if every session sees
// the same one); BROWSER_LOCK_ROOT overrides it (tests only).
//
// A second run WAITS: it prints who holds the lock (PID + worktree + since),
// then checks again every second until the lock is free, up to its timeout
// (a failure naming the holder). A STALE lock (its PID is dead, or it has no
// PID file and is over a minute old: its owner died between mkdir and the
// write) is taken over, with a line saying so. Another run is NEVER killed.
// The take-over runs under a second mkdir mutex (<lock>.reclaim) and
// re-checks the staleness there, so two waiters never remove each other's
// fresh lock.
//
// Released on exit (the caller's exit trap calls release()), and only if the
// PID file is still ours.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const LOCK_NAME = "aitamara-browser.lock";

export function lockPath(root = process.env.BROWSER_LOCK_ROOT || "/tmp") {
  return path.join(root, LOCK_NAME);
}

/** Is this PID a live process? EPERM = alive (another user's process). */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
}

const read = (f) => {
  try {
    return readFileSync(f, "utf8").trim();
  } catch {
    return "";
  }
};

/** Who holds the lock: { pid, worktree, since } (empty strings when unknown). */
export function lockHolder(lock) {
  return { pid: read(path.join(lock, "pid")), worktree: read(path.join(lock, "worktree")), since: read(path.join(lock, "since")) };
}

function ageMs(p) {
  try {
    return Date.now() - statSync(p).mtimeMs;
  } catch {
    return 0;
  }
}

/** Stale: its PID is dead, or no PID file and the dir is over a minute old. */
export function lockIsStale(lock) {
  const { pid } = lockHolder(lock);
  if (pid) return !pidAlive(Number(pid));
  return ageMs(lock) > 60_000;
}

function tryTake(lock, me) {
  try {
    mkdirSync(lock);
  } catch (e) {
    if (e?.code === "EEXIST") return false;
    throw e;
  }
  writeFileSync(path.join(lock, "pid"), String(me.pid));
  writeFileSync(path.join(lock, "worktree"), me.worktree);
  writeFileSync(path.join(lock, "since"), new Date().toISOString());
  return true;
}

/** Removes a stale lock under the mutex; true if it removed it. */
function reclaim(lock) {
  const mutex = `${lock}.reclaim`;
  try {
    mkdirSync(mutex);
  } catch {
    // A reclaimer that died mid-way leaves its mutex: drop it once old.
    if (ageMs(mutex) > 60_000) rmSync(mutex, { recursive: true, force: true });
    return false;
  }
  try {
    if (existsSync(lock) && lockIsStale(lock)) {
      rmSync(lock, { recursive: true, force: true });
      return true;
    }
    return false;
  } finally {
    rmSync(mutex, { recursive: true, force: true });
  }
}

/**
 * Takes the lock, waiting while a live run holds it.
 * @param {{ root?: string, worktree?: string, pid?: number, log?: (s: string) => void, timeoutMs?: number, pollMs?: number }} [options]
 * @returns {Promise<{ lock: string, release: () => void }>}
 */
export async function acquireBrowserLock({
  root,
  worktree = process.cwd(),
  pid = process.pid,
  log = (s) => console.log(s),
  timeoutMs = 30 * 60_000,
  pollMs = 1000,
} = {}) {
  const lock = lockPath(root);
  const me = { pid, worktree };
  const deadline = Date.now() + timeoutMs;
  let announced = "";
  for (;;) {
    if (tryTake(lock, me)) {
      log(`browser lock: taken (${lock}, PID ${pid}, worktree ${worktree})`);
      return { lock, release: () => releaseBrowserLock(lock, pid) };
    }
    if (lockIsStale(lock)) {
      const h = lockHolder(lock);
      if (reclaim(lock)) {
        log(`browser lock: STALE lock taken over: its PID ${h.pid || "(none written)"} is dead (worktree ${h.worktree || "?"}, since ${h.since || "?"}); no process was killed`);
      }
      continue;
    }
    const h = lockHolder(lock);
    const who = `PID ${h.pid || "?"} (worktree ${h.worktree || "?"}, since ${h.since || "?"})`;
    if (who !== announced) {
      log(`browser lock: held by ${who}; waiting for it to be released (never run in parallel)`);
      announced = who;
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${Math.round(timeoutMs / 1000)}s waiting for the browser lock ${lock} held by ${who}`);
    }
    // The condition is re-checked every pollMs until the lock is free (or stale).
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

/** Removes the lock if it is still ours (sync: safe in an exit handler). */
export function releaseBrowserLock(lock, pid = process.pid) {
  if (read(path.join(lock, "pid")) === String(pid)) rmSync(lock, { recursive: true, force: true });
}
