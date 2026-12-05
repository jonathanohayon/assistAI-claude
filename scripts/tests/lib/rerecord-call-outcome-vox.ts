// F4: re-records the VOX entries of scripts/tests/fixtures/call-outcome/
// null-main.json (the vox list / detail now name the account's zone once),
// and refuses unless the ONLY change per entry is that zone line. The
// reception entries are never touched.
// Run with:  npx tsx scripts/tests/lib/rerecord-call-outcome-vox.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { nullCases } from "./call-outcome-render";

const FILE = join(new URL("../../../", import.meta.url).pathname, "scripts/tests/fixtures/call-outcome/null-main.json");
const before = JSON.parse(readFileSync(FILE, "utf8")) as Record<string, string>;
const now = nullCases();
const ZONE_LINE = /<p class="vx-cap" data-zone-line="[^"]+">[^<]*<bdi dir="ltr">[^<]+<\/bdi><\/p>/g;
const out: Record<string, string> = { ...before };
for (const k of Object.keys(before)) {
  if (!k.startsWith("vox.")) continue;
  if (now[k].replace(ZONE_LINE, "") !== before[k]) throw new Error(`${k}: changed beyond the zone line`);
  out[k] = now[k];
}
writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`);
console.log("re-recorded:", Object.keys(out).filter((k) => out[k] !== before[k]).join(", "));
