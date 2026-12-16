// Guards the standalone browser run's fresh build (scripts/lib/browser-build-dir.mjs):
// before `next build` the runner deletes the worktree's .next, ONLY that path.
//   1. presence: a planted <tmp root>/.next (with a file inside) is removed,
//      and a sibling directory next to it is untouched;
//   2. absent .next → "absent", nothing else touched;
//   3. refusals (nothing removed): a path other than <root>/.next (the root
//      itself, a sibling, a parent escape), a relative root, the file-system
//      root, a .next that is a symlink (its target survives) or a file;
//   4. the runner wires it: standalone without --skip-build removes .next
//      before `next build`, prints "removed .next (fresh build)" and the
//      build duration; --skip-build never removes it.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { buildDirRefusal, removeBuildDir } from "../lib/browser-build-dir.mjs";

const repo = path.resolve(__dirname, "..", "..");
const tmp = mkdtempSync(path.join(os.tmpdir(), "browser-build-dir-"));
try {
  // ── 1. Presence: the planted .next is removed, its sibling kept ─────────
  {
    const root = path.join(tmp, "wt1");
    mkdirSync(path.join(root, ".next", "cache"), { recursive: true });
    writeFileSync(path.join(root, ".next", "BUILD_ID"), "mock");
    mkdirSync(path.join(root, "keep"));
    writeFileSync(path.join(root, "keep", "file.txt"), "kept");
    assert.equal(buildDirRefusal(root, path.join(root, ".next")), null, "<root>/.next is allowed");
    assert.equal(removeBuildDir(root), "removed");
    assert.ok(!existsSync(path.join(root, ".next")), "the planted .next is gone");
    assert.equal(readFileSync(path.join(root, "keep", "file.txt"), "utf8"), "kept", "the sibling directory is untouched");
  }

  // ── 2. Absent .next ──────────────────────────────────────────────────────
  {
    const root = path.join(tmp, "wt2");
    mkdirSync(root);
    assert.equal(removeBuildDir(root), "absent");
    assert.ok(existsSync(root), "the root itself is kept");
  }

  // ── 3. Refusals: nothing removed ─────────────────────────────────────────
  {
    const root = path.join(tmp, "wt3");
    mkdirSync(path.join(root, ".next"), { recursive: true });
    mkdirSync(path.join(root, "src"));
    for (const target of [root, path.join(root, "src"), path.join(root, ".next", ".."), path.join(root, "..", ".next"), path.join(root, ".next", "cache"), ".next/../src"]) {
      assert.ok(buildDirRefusal(root, target), `refused: ${target}`);
      assert.throws(() => removeBuildDir(root, target), /refusing to remove the build directory/, `removeBuildDir refuses ${target}`);
    }
    assert.ok(existsSync(path.join(root, ".next")) && existsSync(path.join(root, "src")), "nothing was removed by a refusal");
    assert.ok(buildDirRefusal("relative/root", "relative/root/.next"), "a relative root is refused");
    assert.ok(buildDirRefusal(path.parse(tmp).root, path.join(path.parse(tmp).root, ".next")), "the file-system root is refused");
    assert.equal(buildDirRefusal(root, ".next"), null, "a relative .next resolves against the root");
  }
  {
    // a symlinked .next: refused, its target survives
    const root = path.join(tmp, "wt4");
    const elsewhere = path.join(tmp, "elsewhere");
    mkdirSync(root);
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, "precious.txt"), "x");
    symlinkSync(elsewhere, path.join(root, ".next"));
    assert.throws(() => removeBuildDir(root), /symlink/);
    assert.ok(existsSync(path.join(elsewhere, "precious.txt")), "the symlink's target survives");
    // a .next that is a file: refused
    const root2 = path.join(tmp, "wt5");
    mkdirSync(root2);
    writeFileSync(path.join(root2, ".next"), "not a dir");
    assert.throws(() => removeBuildDir(root2), /not a directory/);
    assert.ok(existsSync(path.join(root2, ".next")));
  }

  // ── 4. The runner wires it ───────────────────────────────────────────────
  {
    const src = readFileSync(path.join(repo, "scripts", "run-browser-suites.mjs"), "utf8");
    assert.match(src, /import \{ removeBuildDir \} from "\.\/lib\/browser-build-dir\.mjs";/);
    const skip = src.indexOf("if (opts.skipBuild)");
    const removal = src.indexOf("removeBuildDir(ROOT)");
    // The MAIN build (its own build.log), not the --app-shell copy's build (build-app-shell.log, run in the copy).
    const build = src.indexOf('run("node", [next, "build"], { env: cleanEnv(), log: path.join(RUN_DIR, "build.log")');
    const copyBuild = src.indexOf('log: path.join(RUN_DIR, "build-app-shell.log")');
    assert.ok(copyBuild > 0 && /cwd: state\.shellCopy/.test(src.slice(copyBuild, copyBuild + 200)), "the app-shell copy builds in its own tree (cwd: the copy), never the checkout's .next");
    assert.ok(skip > 0 && removal > skip && build > removal, "the removal sits in the non --skip-build branch, before `next build`");
    assert.equal(src.match(/removeBuildDir\(/g)?.length, 1, "removed in one place only");
    assert.match(src, /removed \.next \(fresh build\)/);
    assert.match(src, /build: ok \(\$\{secs\(Date\.now\(\) - tb\)\}\)/, "the build duration is printed");
  }
  console.log("browser-build-dir: ok");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
