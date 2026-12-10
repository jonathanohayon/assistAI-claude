// The standalone browser run's fresh build: before `next build`, the runner
// deletes THIS worktree's .next (no build cache carried over from an older
// tree, see #630), and only that path. Pure apart from the one
// removal; refuses anything that is not exactly `<root>/.next` as a real
// directory (a symlink, a file, a relative root, a root that is "/").
import { existsSync, lstatSync, rmSync } from "node:fs";
import path from "node:path";

/** Why `target` may not be removed as `root`'s build directory, or null when it may. */
export function buildDirRefusal(root, target) {
  if (typeof root !== "string" || !path.isAbsolute(root)) return `the worktree root must be an absolute path (got ${JSON.stringify(root)})`;
  const r = path.resolve(root);
  if (r === path.parse(r).root) return `the worktree root is the file-system root (${r})`;
  if (typeof target !== "string" || path.resolve(r, target) !== path.join(r, ".next")) {
    return `only ${path.join(r, ".next")} may be removed (got ${JSON.stringify(target)})`;
  }
  return null;
}

/**
 * Removes `<root>/.next` before a fresh build. Returns "removed" or "absent".
 * Throws (nothing removed) on any refusal: a path other than `<root>/.next`,
 * or a .next that is a symlink or not a directory.
 */
export function removeBuildDir(root, target = path.join(root, ".next")) {
  const why = buildDirRefusal(root, target);
  if (why) throw new Error(`refusing to remove the build directory: ${why}`);
  const dir = path.join(path.resolve(root), ".next");
  if (!existsSync(dir) && !isLink(dir)) return "absent";
  const st = lstatSync(dir);
  if (st.isSymbolicLink()) throw new Error(`refusing to remove the build directory: ${dir} is a symlink`);
  if (!st.isDirectory()) throw new Error(`refusing to remove the build directory: ${dir} is not a directory`);
  rmSync(dir, { recursive: true, force: true });
  return "removed";
}

function isLink(p) {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
