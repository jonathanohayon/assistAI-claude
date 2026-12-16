// The standalone browser run's FAKE-TRANSPORT app (--voice-fake): the mic test card driven through its live
// states (asking, « Tamara parle », each ended reason, « Micro bloqué ») with NO room and NO call.
// The fake is behind a CODE constant (components/voice-module-adapters/test-fake-gate.ts VOICE_TEST_FAKE = false:
// no env, no page hook), so the fake app is built from a THROWAWAY COPY of this checkout with that one line
// flipped to true, in its OWN directory: the run's own build (the default run's, ROOT/.next) is never the fake
// one and is scanned fake-free on every standalone run (scripts/check-voice-fake-absent.mjs).
//   - the copy: git's tracked + untracked-not-ignored files into <run dir>/voice-fake-tree, plus a clone of
//     node_modules (APFS clone on macOS, reflink-or-copy on Linux); the main checkout is never written;
//   - the flip: voiceFakeFlippedOn (the OFF line EXACTLY once, else it throws: never a silent real copy);
//   - `next build` there, its .next scanned: the marker MUST be present (else the pass is not the fake's);
//   - `next start` there on --voice-fake-port, the run's database, prod's switches (Chromium only);
//   - the suites read its origin as BROWSER_VOICE_FAKE_BASE_URL (suites 91 and 96 run ONLY their live-states
//     section then); at the end: stopped by its exact PID, the copy removed (only its own path).
// Pure helpers + the copy / removal; pinned by scripts/tests/voice-fake-gate.test.ts.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const VOICE_FAKE_FLAG = "--voice-fake";
export const VOICE_FAKE_PORT_FLAG = "--voice-fake-port";
export const VOICE_FAKE_BASE_URL_FLAG = "--voice-fake-base-url";
/** The suites read the fake app's origin here. */
export const VOICE_FAKE_ENV = "BROWSER_VOICE_FAKE_BASE_URL";
/** The flow suites that hold a live-states section (and, in a fake run, run only it). */
export const VOICE_FAKE_SUITES = ["tile-open", "vox-voice"];

/** The door, relative to the repo root, and its exact OFF / ON lines. */
export const GATE_FILE = "components/voice-module-adapters/test-fake-gate.ts";
export const GATE_OFF_LINE = "const VOICE_TEST_FAKE: boolean = false;";
export const GATE_ON_LINE = "const VOICE_TEST_FAKE: boolean = true;";

/** The gate's source with the OFF line flipped ON. Throws unless the OFF line appears exactly once. */
export function voiceFakeFlippedOn(source) {
  const parts = String(source).split(GATE_OFF_LINE);
  if (parts.length !== 2) throw new Error(`${VOICE_FAKE_FLAG}: ${GATE_FILE}: expected exactly one « ${GATE_OFF_LINE} », found ${parts.length - 1}`);
  return parts.join(GATE_ON_LINE);
}

export const VOICE_FAKE_COPY_NAME = "voice-fake-tree";
export const voiceFakeCopyDir = (runDir) => path.join(path.resolve(runDir), VOICE_FAKE_COPY_NAME);

/** The refusal for this combination of options, or null when it is fine. */
export function voiceFakeOptionProblem({ standalone, voiceFake, voiceFakePort, voiceFakeBaseUrl, port, pgPort, engine = "chromium", appShell = false, numbersDry = false, passOnly = false }) {
  const any = voiceFake || voiceFakeBaseUrl;
  if (!voiceFake && voiceFakePort) return `${VOICE_FAKE_PORT_FLAG} goes with ${VOICE_FAKE_FLAG}`;
  if (!any) return null;
  if (engine !== "chromium") return `the fake-transport pass runs on Chromium only (got --engine ${engine})`;
  if (appShell || numbersDry || passOnly) return `the fake-transport pass runs alone (not with --app-shell, --numbers-dry or a named --pass)`;
  if (voiceFakeBaseUrl) {
    if (voiceFake) return `${VOICE_FAKE_FLAG} and ${VOICE_FAKE_BASE_URL_FLAG} are exclusive`;
    if (standalone) return `${VOICE_FAKE_BASE_URL_FLAG} goes with --base-url (the fake app must share the run's database); standalone, use ${VOICE_FAKE_FLAG}`;
    return null;
  }
  if (!standalone) return `${VOICE_FAKE_FLAG} is for standalone mode (the run builds the fake app itself); with --base-url pass ${VOICE_FAKE_BASE_URL_FLAG}`;
  if (!Number.isInteger(voiceFakePort) || voiceFakePort < 1024 || voiceFakePort > 65535) return `${VOICE_FAKE_FLAG} needs ${VOICE_FAKE_PORT_FLAG} <port> from your range`;
  if (voiceFakePort === port || voiceFakePort === pgPort) return `${VOICE_FAKE_PORT_FLAG} ${voiceFakePort} must differ from --port and --pg-port`;
  return null;
}

const sh = (cmd, args, opts, what) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.status !== 0) throw new Error(`${VOICE_FAKE_FLAG}: ${what} failed (${r.status}): ${(r.stderr || r.error?.message || "").trim().split("\n")[0]}`);
  return r.stdout;
};

/**
 * Copies the checkout `root` into voiceFakeCopyDir(runDir) and flips the gate there. Returns the copy's path.
 * Writes nothing outside it. (The same copy as scripts/lib/app-shell-app.mjs makeAppShellCopy, its own dir.)
 */
export function makeVoiceFakeCopy(root, runDir, { platform = process.platform } = {}) {
  const dir = voiceFakeCopyDir(runDir);
  if (existsSync(dir)) throw new Error(`${VOICE_FAKE_FLAG}: ${dir} already exists`);
  mkdirSync(dir, { recursive: true });
  const files = sh("git", ["ls-files", "-z", "-co", "--exclude-standard"], { cwd: root }, "git ls-files");
  const pack = spawnSync("tar", ["--null", "-T", "-", "-cf", "-"], { cwd: root, input: files, maxBuffer: 2 * 1024 ** 3 });
  if (pack.status !== 0) throw new Error(`${VOICE_FAKE_FLAG}: tar (pack) failed: ${String(pack.stderr).trim().split("\n")[0]}`);
  const unpack = spawnSync("tar", ["-xf", "-", "-C", dir], { input: pack.stdout });
  if (unpack.status !== 0) throw new Error(`${VOICE_FAKE_FLAG}: tar (unpack) failed: ${String(unpack.stderr).trim().split("\n")[0]}`);
  const nm = path.join(root, "node_modules");
  if (existsSync(nm)) {
    const cp = platform === "darwin" ? ["-cR", nm, path.join(dir, "node_modules")] : ["-a", "--reflink=auto", nm, path.join(dir, "node_modules")];
    sh("cp", cp, {}, "the node_modules clone");
  }
  const file = path.join(dir, GATE_FILE);
  if (!existsSync(file)) throw new Error(`${VOICE_FAKE_FLAG}: ${GATE_FILE} is not in the copy: the fake app cannot be built`);
  writeFileSync(file, voiceFakeFlippedOn(readFileSync(file, "utf8")));
  return dir;
}

/** Removes the copy: ONLY voiceFakeCopyDir(runDir), only a real directory. Returns "removed" | "absent". */
export function removeVoiceFakeCopy(runDir, dir) {
  const own = voiceFakeCopyDir(runDir);
  if (path.resolve(dir) !== own) throw new Error(`${VOICE_FAKE_FLAG}: refusing to remove ${dir}: only ${own} is the copy`);
  if (!existsSync(own)) return "absent";
  if (lstatSync(own).isSymbolicLink() || !lstatSync(own).isDirectory()) throw new Error(`${VOICE_FAKE_FLAG}: refusing to remove ${own}: not a real directory`);
  rmSync(own, { recursive: true, force: true });
  return "removed";
}

// ── The source guard (scripts/tests/voice-fake-gate.test.ts runs it on the tree and on planted mutants) ──
/** The fake module's import specifier, as the gate writes it. */
export const FAKE_SPECIFIER = "./test-fake-transport";
export const FAKE_FILE = "components/voice-module-adapters/test-fake-transport.ts";
/** The ONE allowed reference to the fake: a dynamic import on the line guarded by the constant. */
const GUARDED_IMPORT = /^\s*if \(VOICE_TEST_FAKE\) return async \([^)]*\) => \(await import\("\.\/test-fake-transport"\)\)\.fakeStartTest\(/m;

/**
 * What is wrong with the door, or [] when it is shut. `gate`: the gate's source; `others`: [{ path, text }] of
 * every other app source file (what a build can bundle). Rules:
 *   - the gate holds the OFF line exactly once and never the ON line; it reads no env, window or storage;
 *   - its ONLY reference to the fake is the dynamic import on the `if (VOICE_TEST_FAKE)` line (no static import,
 *     no second import);
 *   - no other app file names the fake module or the constant.
 */
export function fakeGateProblems(gate, others) {
  const out = [];
  const offs = gate.split(GATE_OFF_LINE).length - 1;
  if (offs !== 1) out.push(`${GATE_FILE}: the OFF line « ${GATE_OFF_LINE} » appears ${offs} times (must be once)`);
  if (gate.includes(GATE_ON_LINE)) out.push(`${GATE_FILE}: the door is ON (« ${GATE_ON_LINE} »)`);
  // The code, its line comments dropped (the header may name what it guards).
  const code = gate.replace(/^\s*\/\/.*$/gm, "");
  if (/process\.env|window\.|localStorage|searchParams|location\./.test(code)) out.push(`${GATE_FILE}: reads a runtime value (env / window / storage / URL): the door must be a code constant only`);
  const refs = code.split(FAKE_SPECIFIER).length - 1;
  if (!GUARDED_IMPORT.test(gate)) out.push(`${GATE_FILE}: the fake's import is not the dynamic one on the « if (VOICE_TEST_FAKE) » line`);
  if (refs !== 1) out.push(`${GATE_FILE}: the fake module is referenced ${refs} times (must be once: the guarded dynamic import)`);
  for (const f of others) {
    if (f.path === GATE_FILE || f.path === FAKE_FILE) continue;
    if (f.text.includes("test-fake-transport")) out.push(`${f.path}: names the fake module (only ${GATE_FILE} may, behind its constant)`);
    if (/\bVOICE_TEST_FAKE\b/.test(f.text)) out.push(`${f.path}: names the door's constant (only ${GATE_FILE} may)`);
  }
  return out;
}
