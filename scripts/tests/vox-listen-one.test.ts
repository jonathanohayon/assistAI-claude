// 25/12: in the set-up, a second « Écouter » stops the first (npx tsx scripts/tests/vox-listen-one.test.ts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { listenOne } from "../../components/vox/listen-one";

const on = new Set<string>();
const make = (id: string) => (url: string) => ({
  play: async () => void on.add(`${id} ${url}`),
  pause: () => void on.delete(`${id} ${url}`),
});

listenOne("/liat", make("1"));
assert.deepEqual([...on], ["1 /liat"]);
listenOne("/noam", make("2"));
assert.deepEqual([...on], ["2 /noam"], "another voice: the first one stops");
listenOne("/noam", make("3"));
assert.deepEqual([...on], ["3 /noam"], "the same voice again: from the start, once");
listenOne("/dana", () => ({ play: () => Promise.reject(new Error("refused")), pause: () => undefined }));
assert.deepEqual([...on], [], "a refused one is silent, and stops the last one too");

const button = readFileSync(path.resolve(__dirname, "../../components/vox/ListenButton.tsx"), "utf8");
assert.ok(button.split("listenOne(url)").length === 3 && !/new Audio/.test(button), "both buttons (the row's, the card's) go through it");
console.log("vox-listen-one: ok");
