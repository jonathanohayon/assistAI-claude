// Where the ONE voice module is mounted, and what still uses the old reception panel (16/12, VP's conditions).
//   1. VoiceBrick does not exist (deleted by the follow-up PR, which moved the outbound agent editor and the
//      dashboard « wow » preview onto the module) and nothing imports it; the reception mount's importers are
//      exactly the three voice surfaces (reception's config form, the outbound editor, the « wow » preview).
//   2. LiveTestPanelLK's importers are exactly the outbound editor and reception's config form: each one's PAGE
//      column, not rendered on the voice tile, where the module owns the test card; the panel stays for every
//      other tile.
//   3. The theme-bleed premise: the reception mount lives only under app/[locale]/ and the vox mount only under
//      app/vox-site/. These are two ROOT layouts (app/[locale]/layout.tsx, app/vox-site/[locale]/layout.tsx), and
//      Next navigates across root layouts with a FULL page load, never a client navigation
//      (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/layout.md:145). So the two themes
//      can never share a document. If a mount ever moves under the other root, this goes RED and the bleed must
//      be re-examined.
//   4. components/vox/MicTest.tsx does not exist (deleted: unmounted since the module's own mic card, VP 16/12) and
//      nothing under app/ or components/ imports a vox MicTest (static, dynamic or require; "@/…", relative).
// Each check proves its sensor on a planted extra file list.
// Run with: npx tsx scripts/tests/voice-module-mounts.test.ts

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");

function importers(pattern: string): string[] {
  let out = "";
  try {
    out = execFileSync("git", ["grep", "-lE", pattern, "--", "app", "components"], { cwd: ROOT, encoding: "utf8" });
  } catch (e) {
    // git grep exits 1 when nothing matches.
    if ((e as { status?: number }).status !== 1) throw e;
  }
  return out.split("\n").filter(Boolean).sort();
}

const VOICE_BRICK = `/VoiceBrick["']`;
const LIVE_PANEL = `/LiveTestPanelLK["']`;
const RECEPTION_MOUNT = `ReceptionVoiceModule["']`;
const VOX_MOUNT = `voice-module-adapters/VoxVoiceSection["']`;

const SURFACES = ["app/[locale]/dashboard-preview/wow/client.tsx", "app/[locale]/dashboard/campaigns/agents/agent-editor.tsx", "app/[locale]/dashboard/config-form.tsx"];

/** The judgements, pure over file lists, so the sensors can be fed planted lists. */
const sameSet = (got: string[], want: string[]) => JSON.stringify([...got].sort()) === JSON.stringify([...want].sort());
const allUnder = (files: string[], dir: string) => files.length > 0 && files.every((f) => f.startsWith(dir));

// 1. VoiceBrick is gone; the three voice surfaces mount the module.
assert.ok(!existsSync(path.join(ROOT, "components/bricks/voice/VoiceBrick.tsx")), "VoiceBrick does not exist");
assert.ok(!existsSync(path.join(ROOT, "components/bricks/voice/VoiceAdminFields.tsx")), "VoiceAdminFields does not exist");
const brick = importers(VOICE_BRICK);
assert.deepEqual(brick, [], `nothing imports VoiceBrick; got ${JSON.stringify(brick)}`);
assert.ok(existsSync(path.join(ROOT, "components/bricks/voice/ReceptionVoiceModule.tsx")), "presence: the existence check sees an existing file");
const surfaces = importers(RECEPTION_MOUNT).filter((f) => !f.startsWith("components/bricks/voice/ReceptionVoiceModule"));
assert.ok(sameSet(surfaces, SURFACES), `the reception mount's importers are the three voice surfaces; got ${JSON.stringify(surfaces)}`);
assert.ok(!sameSet([...surfaces, "app/[locale]/dashboard/other.tsx"], SURFACES), "presence: a fourth importer is refused");
console.log(`ok: VoiceBrick does not exist; the voice module is mounted by ${surfaces.join(", ")}`);

// 2. LiveTestPanelLK.
const panel = importers(LIVE_PANEL);
const PANEL_WANT = ["app/[locale]/dashboard/campaigns/agents/agent-editor.tsx", "app/[locale]/dashboard/config-form.tsx"];
assert.ok(sameSet(panel, PANEL_WANT), `LiveTestPanelLK's importers: the outbound editor's and the config form's page columns; got ${JSON.stringify(panel)}`);
assert.ok(!sameSet([...panel, "components/vox/X.tsx"], PANEL_WANT), "presence: another importer is refused");
console.log("ok: LiveTestPanelLK is imported only by the outbound editor's and the config form's page columns");

// 3. The two mounts stay under their own root layouts.
const reception = importers(RECEPTION_MOUNT).filter((f) => !f.startsWith("components/bricks/voice/ReceptionVoiceModule"));
const vox = importers(VOX_MOUNT).filter((f) => !f.startsWith("components/voice-module-adapters/"));
assert.ok(allUnder(reception, "app/[locale]/"), `the reception mount lives under app/[locale]/ only; got ${JSON.stringify(reception)}`);
assert.ok(allUnder(vox, "app/vox-site/"), `the vox mount lives under app/vox-site/ only; got ${JSON.stringify(vox)}`);
assert.ok(!allUnder([...vox, "app/[locale]/dashboard/x.tsx"], "app/vox-site/"), "presence: a vox mount under reception's root is refused");
assert.ok(!allUnder([], "app/vox-site/"), "presence: no mount at all is refused (the check is not vacuous)");
console.log(`ok: reception mounts under app/[locale]/ (${reception.join(", ")}), vox under app/vox-site/ (${vox.join(", ")}): separate root layouts, never one document`);

// 4. The vox MicTest view is gone, and nothing imports it.
// POSIX ERE (git grep -E has no « (?: »): plain groups only.
const MIC_TEST = `(/|["'])\\.?/?MicTest(\\.tsx)?["']`;
const micTestRe = new RegExp(MIC_TEST);
assert.ok(!existsSync(path.join(ROOT, "components/vox/MicTest.tsx")), "components/vox/MicTest.tsx does not exist");
const micImporters = importers(MIC_TEST);
assert.deepEqual(micImporters, [], `nothing imports a vox MicTest; got ${JSON.stringify(micImporters)}`);
// Presence: the pattern catches each planted import form (git grep -E and the RegExp read the same pattern), and
// the existence check sees a real file.
for (const planted of [
  'import { MicTest } from "@/components/vox/MicTest";',
  "import { MicTest } from './MicTest';",
  'import { MicTestView } from "../vox/MicTest.tsx";',
  'const m = await import("@/components/vox/MicTest");',
  'require("./MicTest")',
]) {
  assert.ok(micTestRe.test(planted), `RED on a planted import: ${planted}`);
}
for (const fine of ['import { useMicTest } from "./use-mic-test";', 'import { MicTestNote } from "./MicTestNote";', "// the deleted MicTest view"]) {
  assert.ok(!micTestRe.test(fine), `not a MicTest import: ${fine}`);
}
assert.ok(existsSync(path.join(ROOT, "components/vox/use-mic-test.ts")), "presence: the mic hook (a different file) stays");
console.log("ok: components/vox/MicTest.tsx does not exist and nothing imports a vox MicTest (planted imports RED)");

console.log("voice-module-mounts: all passed");
