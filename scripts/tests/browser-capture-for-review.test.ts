// captureForReview (scripts/tests/browser/helpers.ts): a capture for a human
// reviewer NEVER fails a browser suite. A throwing screenshot prints ONE line
// "capture missing: <name>: <reason>" and returns false, without throwing;
// a working one writes the file (presence: the sensor sees a success); no
// captures folder → nothing is taken. No browser. Run with:
//   npx tsx scripts/tests/browser-capture-for-review.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { captureForReview } from "./browser/helpers";

async function main() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "capture-for-review-"));
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    // no captures folder → nothing taken, no screenshot call
    delete process.env.BROWSER_CAPTURES_DIR;
    let calls = 0;
    const counting = { screenshot: async () => (calls++, Buffer.alloc(0)) };
    assert.equal(await captureForReview(counting as never, "none"), true);
    assert.equal(calls, 0, "no captures folder: no screenshot taken");

    process.env.BROWSER_CAPTURES_DIR = dir;
    // presence: a working screenshot writes its file and returns true
    const working = {
      screenshot: async (o: { path?: string }) => {
        if (o.path) writeFileSync(o.path, "png");
        return Buffer.from("png");
      },
    };
    assert.equal(await captureForReview(working as never, "ok-shot"), true);
    assert.ok(existsSync(path.join(dir, `${path.basename(process.argv[1] ?? "suite")}-ok-shot.png`)), "a working capture writes its file");

    // a throwing screenshot: one line, false, no throw
    const throwing = {
      screenshot: async () => {
        throw new Error("planted: the page is gone\nsecond line");
      },
    };
    lines.length = 0;
    const r = await captureForReview(throwing as never, "vp390-context-signup-fr");
    assert.equal(r, false, "a failed capture returns false");
    assert.deepEqual(lines, ["capture missing: vp390-context-signup-fr: planted: the page is gone"], "exactly one line, naming the capture and the reason (first line)");
  } finally {
    console.log = log;
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("ok: captureForReview: a throwing screenshot → « capture missing: <name>: <reason> », false, no throw; a working one → its file; no folder → nothing taken");
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
