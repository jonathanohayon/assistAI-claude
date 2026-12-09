// Guard: no script under scripts/ compares against a git ref that MOVES.
// Three times in two days a DB suite compared the branch with `origin/main`;
// once the PR merged, main == branch and the check went red or, worse,
// vacuous ("a check that passes while proving nothing is worse than a red").
//
// Scans every scripts/**/*.{sh,ts,mjs,js} (comments skipped) and fails on:
//   - a moving ref anywhere in code: origin/<x>, refs/remotes/, FETCH_HEAD,
//     @{u}, HEAD~ / HEAD^, git merge-base (a human message line without any
//     git call, e.g. an assert text or a sentence-like string argument on its
//     own line, is not a ref and is let through);
//   - a moving-ref DEFAULT: ${X:-origin/main}, `|| "origin/main"`, `?? "main"`;
//   - a git command that reads a ref (show / archive / rev-parse / diff / log /
//     checkout / ls-tree / cat-file / rev-list / worktree add …) whose ref is
//     not a full 40-char SHA listed in ALLOW for that file (directly, or
//     through a shell variable assigned that SHA, or a TS variable read from a
//     required env / a SHA-validating argument parser). `HEAD` is accepted
//     only for display, by file:line in DISPLAY_ONLY.
// Every ALLOW entry names the PR and what the pinned comparison proves.
// Self-check: the same scanner on temp files with planted mutants.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const SELF = "scripts/tests/pinned-baselines.test.ts";

type Allow = { file: string; sha: string; pr: string; proves: string };
type DisplayOnly = { file: string; line: number; reason: string };
type Finding = { file: string; line: number; why: string };

/** Every pinned baseline under scripts/: the file, the full SHA, the PR, what it proves. */
const ALLOW: Allow[] = [
  {
    file: "scripts/reception-stored-voice-db.sh",
    sha: "68e2250df307f5b635732b3c2445cefc1f953f21",
    pr: "M5 (feat/reception-stored-voice)",
    proves: "the main M5 merged onto (after #618): RECEPTION_STORED_VOICE off = byte-identical payloads + openers; on = only the expected leaves",
  },
  {
    file: "scripts/agent-routes-worker-bytes-record.sh",
    sha: "37188698c70b4c8dd00c88331c90980ba93342f7",
    pr: "W2 (fix/safe-errors-wire-w2)",
    proves: "W2's branch base (the #613 merge): the worker's (INTERNAL_SECRET) calendar / sheets responses, success and every error case, byte-identical after W2",
  },
  {
    file: "scripts/demo-latest-model-db.sh",
    sha: "a46687d3d0a40ef00b19bbc847dd5ba9caee120c",
    pr: "feat/demo-latest-model",
    proves: "the branch base (the #609 merge): the landing demo's session bodies before the OpenAI-latest rule vs the branch (only model moves)",
  },
  {
    file: "scripts/openai-latest-model-db.sh",
    sha: "4f59e3871e7629840529bc66ed24f864fcde6101",
    pr: "#606",
    proves: "#606's branch base (the #604 merge): payload snapshots before the OpenAI-latest default vs the branch",
  },
  {
    file: "scripts/campaign-analysis-db.sh",
    sha: "1d4362a5b55e7a55da4439f2551d9eb8b699c1d4",
    pr: "#346",
    proves: "#346's branch base (the #349 merge): migration 0053 add-only, results GET / campaign-result / cron bytes unchanged",
  },
  {
    file: "scripts/campaign-capture-db.sh",
    sha: "bf9d3320728f7688d5eb61d711f9bf61fc7afddb",
    pr: "#284",
    proves: "#284's branch base (the #282 merge): capture OFF leaves the campaign-result POST and the cron tick byte-identical",
  },
  {
    file: "scripts/agent-webhook-limit-db.sh",
    sha: "416ca763186db88f04007fc5f345629feb0c4717",
    pr: "#361",
    proves: "#357's merge, the route with the in-memory limiter only: every response under #361's shared limit is byte-identical",
  },
  {
    file: "scripts/campaign-calls-call-id-db.sh",
    sha: "333fd9e1b04ed213830731a4d8a5ff560e3da979",
    pr: "#277",
    proves: "main without worker_call_id: the migration and the dashboard calls response bytes",
  },
  {
    file: "scripts/client-confirm-db.sh",
    sha: "e1968760af7bc00e179269a227954fbaa9a05212",
    pr: "#306",
    proves: "the calls/end route before #306's fix: the 'before still has the flaw' check",
  },
  {
    file: "scripts/client-confirm-db.sh",
    sha: "e782b813e666221329fd539e41764694743986da",
    pr: "#328",
    proves: "calls/end + calendar/cancel as on main before the confirm follow-ups (re-pinned after #328): their responses stay byte-identical",
  },
  {
    file: "scripts/owner-recap-email-db.sh",
    sha: "2c4e2e96462fe539daabcb29968d5e838dbadad1",
    pr: "#297",
    proves: "the parent of #297's merge: calls/end responses identical for every account without the owner recap email",
  },
  {
    file: "scripts/demo-sheet-db.sh",
    sha: "8567c7a2e4b45c40c5edb9df2104e354e38f4899",
    pr: "#323",
    proves: "the parent of #323's merge, the tree that leaked the stored account text: the demo-sheet payloads vs the fix",
  },
];

/** `git rev-parse --short HEAD` used only to PRINT which tree ran (never compared). */
const DISPLAY_ONLY: DisplayOnly[] = [
  { file: "scripts/openai-latest-model-db.sh", line: 75, reason: "prints the branch commit next to the pinned base; never compared" },
];

const SHA40 = /^[0-9a-f]{40}$/;
const MOVING = /origin\/[A-Za-z]|refs\/remotes\/|FETCH_HEAD|@\{u(?:pstream)?\}|\bHEAD[~^]|\bmerge-base\b/;
const MOVING_DEFAULT = /(?::-|\|\||\?\?)\s*["'`]?\s*(?:origin\/|refs\/remotes\/|main\b|master\b|HEAD\b|FETCH_HEAD)/;
const GIT_CONTEXT = /\bgit\b|execFileSync|execSync|spawnSync|\bspawn\s*\(|\bexec\s*\(/;
const MESSAGE_LINE = /console\.(?:log|error|warn|info)\s*\(|\bassert(?:\.\w+)?\s*\(|\b(?:test|it|describe)\s*\(|throw new Error|^\s*(?:echo|printf)\b|^\s*[`"'][^`"']*\s[^`"']*[`"'],?\s*$/;
const REF_CMDS = "show|archive|rev-parse|diff|log|checkout|switch|ls-tree|cat-file|rev-list|merge-base|reset|worktree\\s+add";
const SHELL_GIT = new RegExp(`\\bgit\\s+(?:-C\\s+\\S+\\s+)?(${REF_CMDS})\\b([^|;&>)]*)`, "g");
const TS_GIT = /(?:execFileSync|spawnSync|spawn|execFile)\(\s*["'`]git["'`]\s*,\s*\[([^\]]*)\]/g;

/** The file's lines with comments blanked (line numbers kept). */
function codeLines(rel: string, text: string): string[] {
  const lines = text.split("\n");
  if (rel.endsWith(".sh")) {
    return lines.map((l) => (l.trimStart().startsWith("#") ? "" : l.replace(/(^|\s)#(?![{!]).*$/, "$1")));
  }
  let inBlock = false;
  return lines.map((l) => {
    let out = "";
    let i = 0;
    while (i < l.length) {
      if (inBlock) {
        const end = l.indexOf("*/", i);
        if (end < 0) return out;
        inBlock = false;
        i = end + 2;
        continue;
      }
      const start = l.indexOf("/*", i);
      const chunk = start < 0 ? l.slice(i) : l.slice(i, start);
      const lc = chunk.search(/(^|\s)\/\//);
      if (lc >= 0) return out + chunk.slice(0, lc);
      out += chunk;
      if (start < 0) break;
      inBlock = true;
      i = start + 2;
    }
    return out;
  });
}

/** Splits shell args, keeping quoted parts together, quotes removed. */
function shellTokens(rest: string): string[] {
  return (rest.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^["']|["']$/g, ""));
}

/** The ref part of `<ref>:<path>` (a `${…}` is kept whole) without a `^{…}` peel. */
function refPart(token: string): string {
  let ref = token;
  if (ref.startsWith("${")) {
    const close = ref.indexOf("}");
    const after = ref.slice(close + 1);
    ref = ref.slice(0, close + 1) + (after.includes(":") ? after.slice(0, after.indexOf(":")) : after);
  } else if (ref.includes(":")) {
    ref = ref.slice(0, ref.indexOf(":"));
  }
  return ref.replace(/\^\{[a-z]*\}$/, "");
}

/** The refs a git command reads (options and paths after `--` dropped). */
function refsOf(cmd: string, args: string[]): string[] {
  const out: string[] = [];
  let positional = 0;
  for (const a of args) {
    if (a === "--") break;
    if (a.startsWith("-") || a === "" || a === "\\") continue;
    positional++;
    if (/^worktree\s+add$/.test(cmd) && positional === 1) continue; // the worktree's path
    out.push(refPart(a));
  }
  return out;
}

/** All findings for one file. `allow` / `display` are injected for the self-check. */
function scan(rel: string, text: string, allow: Allow[], display: DisplayOnly[]): Finding[] {
  const found: Finding[] = [];
  const lines = codeLines(rel, text);
  const isSh = rel.endsWith(".sh");
  const flag = (line: number, why: string): void => {
    found.push({ file: rel, line, why });
  };

  const checkSha = (sha: string, n: number) => {
    const e = allow.find((a) => a.file === rel && a.sha === sha);
    if (!e) flag(n, `${sha.slice(0, 8)}: full SHA not in ALLOW for this file`);
    else if (!e.pr.trim() || !e.proves.trim()) flag(n, `${sha.slice(0, 8)}: ALLOW entry has no pr / proves`);
  };

  const resolveShellVar = (name: string, n: number, depth = 0): void => {
    const re = new RegExp(`^\\s*(?:export\\s+|local\\s+|readonly\\s+)?${name}=(.*)$`);
    const values = lines.map((l) => re.exec(l)?.[1]).filter((v): v is string => v !== undefined);
    if (!values.length) return flag(n, `$${name}: a ref variable never assigned in this file`);
    for (const raw of values) {
      const v = raw.trim().replace(/^["']|["']$/g, "");
      const env = /^\$\{\w+:-([^}]*)\}$/.exec(v);
      const inner = /^\$\(git\s+rev-parse\b(.*)\)$/.exec(v);
      if (SHA40.test(v)) checkSha(v, n);
      else if (env && SHA40.test(env[1])) checkSha(env[1], n);
      else if (inner && depth < 3) refsOf("rev-parse", shellTokens(inner[1])).forEach((r) => classify(r, n, depth + 1));
      else flag(n, `$${name}=${v}: not a pinned 40-char SHA`);
    }
  };

  const resolveTsVar = (name: string, n: number): void => {
    const re = new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*(?::[^=]+)?=\\s*([^;]+)`);
    const decl = lines.map((l) => re.exec(l)?.[1]).find((v) => v !== undefined);
    if (!decl) return flag(n, `\${${name}}: a ref variable never declared in this file`);
    const v = decl.trim();
    if (/\|\||\?\?/.test(v)) return flag(n, `\${${name}}: a ref with a default`);
    const lit = /^["'`]([^"'`]*)["'`]$/.exec(v);
    if (lit) return classify(lit[1], n);
    if (/^process\.env\.\w+$/.test(v)) return; // required env, no default: the runner pins it
    const call = /^(\w+)\(/.exec(v);
    if (call && new RegExp(`function\\s+${call[1]}\\b[\\s\\S]*?\\{40\\}`).test(text)) return; // validated as a 40-char SHA
    flag(n, `\${${name}} = ${v}: not a pinned SHA`);
  };

  const classify = (ref: string, n: number, depth = 0): void => {
    const shVar = /^\$\{?(\w+)(?::[^}]*)?\}?$/.exec(ref);
    const tsVar = /^\$\{(\w+)\}$/.exec(ref);
    if (SHA40.test(ref)) checkSha(ref, n);
    else if (isSh && shVar) resolveShellVar(shVar[1], n, depth);
    else if (!isSh && tsVar) resolveTsVar(tsVar[1], n);
    else if (ref === "HEAD" && display.some((d) => d.file === rel && d.line === n && d.reason.trim())) return;
    else flag(n, `git ref "${ref}": not a pinned 40-char SHA`);
  };

  lines.forEach((l, i) => {
    const n = i + 1;
    if (MOVING_DEFAULT.test(l)) flag(n, "a moving-ref default");
    if (MOVING.test(l) && (GIT_CONTEXT.test(l) || !MESSAGE_LINE.test(l))) flag(n, `a moving ref: ${l.match(MOVING)![0]}`);
    for (const m of l.matchAll(SHELL_GIT)) refsOf(m[1].replace(/\s+/g, " "), shellTokens(m[2])).forEach((r) => classify(r, n));
    if (!isSh) {
      for (const m of l.matchAll(TS_GIT)) {
        const items = (m[1].match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? []).map((s) => s.slice(1, -1));
        const sub = items[0] === "worktree" ? `worktree ${items[1]}` : items[0];
        if (!sub || !new RegExp(`^(?:${REF_CMDS})$`).test(sub)) continue;
        refsOf(sub, items.slice(sub.startsWith("worktree") ? 2 : 1)).forEach((r) => classify(r, n));
      }
    }
  });
  return found;
}

/** ALLOW itself: full SHA, non-empty pr / proves, and (for the real tree) still used. */
function checkAllow(allow: Allow[], display: DisplayOnly[], read: (rel: string) => string | null): string[] {
  const bad: string[] = [];
  for (const a of allow) {
    if (!SHA40.test(a.sha)) bad.push(`${a.file}: "${a.sha}" is not a full 40-char SHA`);
    if (!a.pr?.trim() || !a.proves?.trim()) bad.push(`${a.file} ${a.sha.slice(0, 8)}: no pr / proves`);
    const text = read(a.file);
    if (text !== null && !text.includes(a.sha)) bad.push(`${a.file} ${a.sha.slice(0, 8)}: stale entry (SHA not in the file)`);
  }
  for (const d of display) {
    const line = read(d.file)?.split("\n")[d.line - 1] ?? "";
    if (!/git rev-parse --short HEAD/.test(line) || !d.reason.trim()) bad.push(`${d.file}:${d.line}: not a display-only rev-parse --short HEAD`);
  }
  return bad;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(sh|ts|mjs|js)$/.test(e.name))
    .map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"))
    .filter((rel) => !rel.split("/").some((p) => p === "node_modules" || p.startsWith(".")))
    .sort();
}

// ── 1. Self-check on temp files (mutants) ──────────────────────────────────
{
  const tmp = mkdtempSync(path.join(os.tmpdir(), "pinned-baselines-"));
  try {
    const sha = "1111111111111111111111111111111111111111";
    const ok: Allow = { file: "scripts/fake-suite.sh", sha, pr: "#999", proves: "mock behaviour" };
    const run = (name: string, body: string, allow: Allow[] = [ok], display: DisplayOnly[] = []) => {
      const file = path.join(tmp, name);
      writeFileSync(file, body);
      const rel = `scripts/${name}`;
      const text = readFileSync(file, "utf8");
      // Staleness is checked on the real tree only (the planted ok entry is shared by every case).
      const allowBad = checkAllow(allow, display, (r) => (r === rel ? text : null)).filter((why) => !why.includes("stale entry"));
      return [...scan(rel, text, allow, display), ...allowBad.map((why) => ({ file: rel, line: 0, why }))];
    };
    assert.ok(run("fake-suite.sh", "MAIN=$(git rev-parse origin/main)\n").length > 0, "git rev-parse origin/main → red");
    assert.deepEqual(run("fake-suite.sh", `MAIN=$(git rev-parse ${sha})\n`), [], "the same pinned to an allow-listed full SHA → green");
    assert.deepEqual(run("fake-suite.sh", `BASE="\${FAKE_BASE_REF:-${sha}}"\ngit archive "$BASE" | tar -x -C "$M"\n`), [], "an env override defaulting to the allow-listed SHA → green");
    assert.ok(run("fake-suite.sh", `git archive ${sha} | tar -x\n`, [{ ...ok, pr: "" }]).length > 0, "allow-listed SHA without pr → red");
    assert.ok(run("fake-suite.sh", `git archive ${sha} | tar -x\n`, [{ ...ok, proves: "" }]).length > 0, "allow-listed SHA without proves → red");
    assert.ok(run("fake-suite.sh", `REF="\${REF:-origin/main}"\ngit archive "$REF" | tar -x\n`).length > 0, "${REF:-origin/main} default → red");
    assert.ok(run("fake-suite.sh", 'git archive origin/main | tar -x -C "$MAIN"\n').length > 0, "git archive origin/main → red");
    assert.ok(run("fake-suite.sh", "git archive main | tar -x\n").length > 0, "git archive main → red");
    assert.ok(run("fake-suite.sh", 'git show "main:lib/x.ts"\n').length > 0, "git show main:… → red");
    assert.ok(run("fake-suite.sh", "BASE=416ca763\ngit show \"${BASE}:lib/x.ts\"\n").length > 0, "a short SHA → red");
    assert.ok(run("fake-suite.sh", `git archive ${"2".repeat(40)} | tar -x\n`).length > 0, "a full SHA not in ALLOW → red");
    assert.ok(run("fake-suite.sh", "B=$(git merge-base HEAD origin/main)\n").length > 0, "$(git merge-base …) → red");
    assert.ok(run("fake-suite.sh", "git diff HEAD~1 --stat\n").length > 0, "HEAD~ → red");
    assert.ok(run("fake-suite.sh", "git show FETCH_HEAD:x\n").length > 0, "FETCH_HEAD → red");
    assert.ok(run("fake-suite.sh", "git rev-parse @{u}\n").length > 0, "@{u} → red");
    assert.ok(run("fake-suite.sh", 'git worktree add --detach "$WT" main\n').length > 0, "git worktree add … main → red");
    assert.ok(run("fake-suite.sh", "echo $(git rev-parse --short HEAD)\n").length > 0, "rev-parse HEAD not display-listed → red");
    assert.deepEqual(
      run("fake-suite.sh", "echo $(git rev-parse --short HEAD)\n", [ok], [{ file: "scripts/fake-suite.sh", line: 1, reason: "display" }]),
      [],
      "rev-parse --short HEAD display-listed by file:line → green",
    );
    assert.deepEqual(run("fake-suite.sh", "# compared with origin/main before; now pinned\n"), [], "a comment is not a ref");
    assert.ok(run("fake.test.ts", 'const ref = process.env.REF || "origin/main";\n').length > 0, 'TS `|| "origin/main"` → red');
    assert.ok(
      run("fake.test.ts", 'execFileSync("git", ["show", `origin/main:x.json`], { encoding: "utf8" });\n').length > 0,
      "TS git show origin/main:… → red",
    );
    assert.ok(
      run("fake.test.ts", 'const ref = "main";\nexecFileSync("git", ["show", `${ref}:x.json`]);\n').length > 0,
      'TS ref variable = "main" → red',
    );
    assert.deepEqual(
      run("fake.test.ts", 'const ref = process.env.REF;\nexecFileSync("git", ["show", `${ref}:x.json`]);\n'),
      [],
      "TS ref from a required env (no default) → green",
    );
    assert.deepEqual(run("fake.test.ts", 'assert.equal(a, b, "OFF: identical to origin/main");\n'), [], "an assert message is not a ref");
    assert.deepEqual(run("fake.test.ts", '  `${who}: the same requests as origin/main`,\n'), [], "a message argument on its own line is not a ref");
    assert.ok(run("fake.test.ts", 'execFileSync("git", [\n  "show",\n  "origin/main",\n]);\n').length > 0, "a bare ref string on its own line → red");
    console.log("ok: self-check — 27 planted cases (moving refs, defaults, short / unlisted SHAs, missing pr / proves) behave");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// ── 2. The real tree ───────────────────────────────────────────────────────
{
  const read = (rel: string) => {
    try {
      return readFileSync(path.join(ROOT, rel), "utf8");
    } catch {
      return null;
    }
  };
  const allowBad = checkAllow(ALLOW, DISPLAY_ONLY, read).map((why) => `ALLOW / DISPLAY_ONLY: ${why}`);
  // This file is skipped: its self-check plants moving refs on purpose.
  const files = walk(path.join(ROOT, "scripts")).filter((rel) => rel !== SELF);
  const findings = files.flatMap((rel) => scan(rel, read(rel) ?? "", ALLOW, DISPLAY_ONLY));
  assert.deepEqual(
    [...allowBad, ...findings.map((f) => `${f.file}:${f.line} ${f.why}`)],
    [],
    "a script compares against a moving git ref; pin a full SHA and add it to ALLOW with its PR and what it proves",
  );
  console.log(`ok: ${files.length} files under scripts/ read no moving git ref; ${ALLOW.length} pinned baselines, each with its PR`);
}
