// scripts/patch-postgres.mjs: the driver's changes are checked line by line,
// made once, and looked for in the built site.

import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { BEFORE, checkBuilt, NEW, patched, patchPostgres, REVISION, VERSION } from "../patch-postgres.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FILES = ["src/connection.js", "src/index.js", "cjs/src/connection.js", "cjs/src/index.js"];
const within = (run: (dir: string) => void) => {
  const dir = mkdtempSync(path.join(tmpdir(), "patch-postgres-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("the installed driver takes the changes; a second run changes nothing", () =>
  within((dir) => {
    const copy = path.join(dir, "postgres");
    cpSync(path.join(root, "node_modules/postgres"), copy, { recursive: true });
    const read = () => FILES.map((f) => readFileSync(path.join(copy, f), "utf8"));
    patchPostgres(copy);
    const once = read();
    for (const [i, text] of once.entries()) assert.equal(text.split(REVISION).length, 2, FILES[i]);
    patchPostgres(copy);
    assert.deepEqual(read(), once);
    // The set before this one: brought to the same files.
    for (const [i, f] of FILES.entries()) {
      let text = once[i].replace(REVISION, BEFORE);
      for (const [from, to] of NEW[path.basename(f) as keyof typeof NEW]) {
        assert.equal(text.split(to).length, 2, f);
        text = text.replace(to, () => from);
      }
      writeFileSync(path.join(copy, f), text);
    }
    assert.notDeepEqual(read(), once);
    patchPostgres(copy);
    assert.deepEqual(read(), once);
    // Any other: refused, and nothing written.
    writeFileSync(path.join(copy, FILES[1]), once[1].replace(REVISION, "connections-renewed-0"));
    const earlier = read();
    assert.throws(() => patchPostgres(copy), /npm ci/);
    assert.deepEqual(read(), earlier);
    writeFileSync(path.join(copy, "package.json"), JSON.stringify({ version: "3.4.12" }));
    assert.throws(() => patchPostgres(copy), /made for 3\.4\.9, found 3\.4\.12/);
  }));

test("a text that differs is refused, half-changed ones included", () => {
  const changes = [["a", "a1"], ["b", "b1"]];
  assert.equal(patched("a b", changes, "x"), "a1 b1");
  assert.equal(patched("a1 b1", changes, "x"), "a1 b1");
  assert.throws(() => patched("a c", changes, "x"), /not the expected text/);
  assert.throws(() => patched("a a b", changes, "x"), /not the expected text/);
});

test("the version is exact in package.json and in the lock", () => {
  const read = (f: string) => JSON.parse(readFileSync(path.join(root, f), "utf8"));
  assert.equal(read("package.json").dependencies.postgres, VERSION);
  assert.equal(read("package-lock.json").packages["node_modules/postgres"].version, VERSION);
  assert.match(read("package.json").scripts.build, /patch-postgres\.mjs && next build && node scripts\/patch-postgres\.mjs --built$/);
});

test("the built site: every copy of the driver is the changed one", () =>
  within((dir) => {
    const put = (f: string, text: string) => (mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }), writeFileSync(path.join(dir, f), text));
    const driver = '"CONNECT_TIMEOUT","CONNECTION_DESTROYED","CONNECTION_ENDED"';
    assert.throws(() => checkBuilt(dir), /not in the built site/);
    put("chunks/a.js", `${driver},"${REVISION}","${REVISION}"`);
    put("chunks/other.js", "nothing");
    assert.equal(checkBuilt(dir), 1);
    put("chunks/b.js", `${driver},"${REVISION}"`);
    assert.throws(() => checkBuilt(dir), /b\.js holds the driver without its changes/);
  }));
