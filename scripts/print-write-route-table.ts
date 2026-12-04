// Prints the PR body's two route tables (Markdown) from
// lib/api/write-route-table.ts, the module the verified-gate test reads, so
// the PR text and the test never drift.
// Run with:  npx tsx scripts/print-write-route-table.ts
import { ALLOW_LISTED, GATED } from "../lib/api/write-route-table";

const cell = (s: string) => s.replace(/\|/g, "\\|");
const out: string[] = [];
out.push(`### Gated: verified e-mail required (${GATED.length} routes)`, "");
out.push("| Route | Methods | Gate | What it creates / buys / writes |", "|---|---|---|---|");
for (const r of GATED) out.push(`| \`${r.path}\` | ${r.methods.join(", ")} | \`${r.gate}\` | ${cell(r.writes)} |`);
out.push("", `### Allow-listed: deliberately left out (${ALLOW_LISTED.length} routes)`, "");
out.push("| Route | Methods | Why |", "|---|---|---|");
for (const r of ALLOW_LISTED) out.push(`| \`${r.path}\` | ${r.methods.join(", ")} | ${cell(r.reason)} |`);
out.push("", "_The tables are generated from `lib/api/write-route-table.ts` (`npx tsx scripts/print-write-route-table.ts`); `scripts/tests/verified-gate-routes.test.ts` fails if a write route is in neither list._");
console.log(out.join("\n"));
