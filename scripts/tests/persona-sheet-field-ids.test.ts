// A refused persona / company-sheet save names the failing field by a NEUTRAL
// id (lib/persona/field-ids.ts, lib/knowledge/field-ids.ts through the shared
// builder lib/api/refusal.ts), never validator text, never a reflected value:
//   - both ways: every contract path (walked from the zod schema, array indexes
//     collapsed) maps into its list; every id of the list is the image of a path;
//   - no id names a supplier;
//   - unlisted → dropped; the bare object → the root id;
//   - planners: tenant → neutral ids; admin → the full text as before.
// Run with:  npx tsx scripts/tests/persona-sheet-field-ids.test.ts
import assert from "node:assert/strict";

import {
  COMPANY_SHEET_REFUSAL_FIELD_IDS,
  PERSONA_REFUSAL_FIELD_IDS,
  personaWireId,
  refusalFields,
  sheetWireId,
} from "../../lib/api/refusal";
import { COMPANY_SHEET_FIELD_IDS, sheetFieldIdOf } from "../../lib/knowledge/field-ids";
import { companySheetSchema, EMPTY_COMPANY_SHEET } from "../../lib/knowledge/contract";
import { planSheetWrite } from "../../lib/knowledge/store";
import { planCappedSheetWrite } from "../../lib/locations-cap";
import { PERSONA_FIELD_IDS, personaFieldIdOf } from "../../lib/persona/field-ids";
import { DEFAULT_PERSONA, personaSchema } from "../../lib/persona/contract";
import { inboundPersonaUpdates, outboundPersonaUpdates } from "../../lib/persona/store";
import { wireWords } from "../wire-words.mjs";
import { PATTERN } from "../tenant-bundle-match.mjs";

const SUPPLIER = new RegExp((PATTERN as RegExp).source, "i");

/** Every path of a zod 4 schema (objects, arrays collapsed, unions, wrappers). */
function schemaPaths(schema: unknown, prefix: string[] = []): string[] {
  const def = (schema as { _zod: { def: Record<string, unknown> } })._zod.def;
  const here = prefix.length ? [prefix.join(".")] : [];
  switch (def.type) {
    case "object":
      return [...here, ...Object.entries(def.shape as Record<string, unknown>).flatMap(([k, v]) => schemaPaths(v, [...prefix, k]))];
    case "array":
      return [...new Set([...here, ...schemaPaths(def.element, prefix)])];
    case "union":
      return [...new Set([...here, ...(def.options as unknown[]).flatMap((o) => schemaPaths(o, prefix))])];
    case "nullable":
    case "optional":
    case "default":
      return [...new Set([...here, ...schemaPaths(def.innerType, prefix)])];
    default:
      return here;
  }
}

function bothWays(label: string, schema: unknown, ids: readonly string[], idOf: (p: string) => string | null, prefix: string, wire: (r: unknown) => string | null) {
  const paths = [...new Set(schemaPaths(schema))].sort();
  assert.ok(paths.length >= ids.length && paths.length > 5, `${label}: the walker saw the schema (${paths.length})`);
  const images = new Set<string>();
  for (const p of paths) {
    const id = idOf(p);
    assert.ok(id !== null && ids.includes(id), `${label}: contract path ${p} maps into the list`);
    assert.equal(id, p, `${label}: the id is the path itself (${p})`);
    assert.equal(idOf(`${prefix}.${p}`), id, `${label}: the ${prefix}. prefix is stripped (${p})`);
    assert.equal(wire(`${prefix}.${p}: any validator text`), `${prefix}.${id}`, `${label}: wire form (${p})`);
    images.add(id!);
  }
  assert.deepEqual([...images].sort(), [...ids].sort(), `${label}: no id without a contract path, none outside the list`);
  assert.equal(new Set(ids).size, ids.length, `${label}: no duplicate id`);
  for (const id of ids) {
    assert.doesNotMatch(id, SUPPLIER, `${label}: id ${id} names no supplier`);
    assert.deepEqual([...wireWords(id)], [], `${label}: id ${id} has no wire word`);
  }
}

function main() {
  // ── 1. The two lists, both ways ────────────────────────────────────────
  bothWays("persona", personaSchema, PERSONA_FIELD_IDS, personaFieldIdOf, "persona", personaWireId);
  bothWays("companySheet", companySheetSchema, COMPANY_SHEET_FIELD_IDS, sheetFieldIdOf, "companySheet", sheetWireId);
  for (const id of [...PERSONA_REFUSAL_FIELD_IDS, ...COMPANY_SHEET_REFUSAL_FIELD_IDS]) assert.doesNotMatch(id, SUPPLIER, `wire id ${id}`);
  console.log(`ok: 1. both ways: ${PERSONA_FIELD_IDS.length} persona ids, ${COMPANY_SHEET_FIELD_IDS.length} sheet ids`);

  // ── 2. The mappers ────────────────────────────────────────────────────
  assert.equal(personaFieldIdOf("persona.languages.2: Invalid option"), "languages", "array indexes collapse");
  assert.equal(sheetFieldIdOf('companySheet.services.3.locationIds: unknown location "x"'), "services.locationIds");
  assert.equal(sheetFieldIdOf("companySheet.locations.0.hours.mon.openTime: Too big"), "locations.hours.mon.openTime");
  assert.equal(personaFieldIdOf("persona.PLANT_openai_key: x"), null, "unlisted → null");
  assert.equal(sheetFieldIdOf("companySheet.PLANT_openai_key"), null, "unlisted → null");
  assert.equal(personaFieldIdOf("persona"), null, "the bare object is not a field id");
  assert.equal(personaWireId("persona: invalid"), "persona", "root (not an object)");
  assert.equal(personaWireId('persona.: Unrecognized key: "PLANT_openai_key"'), "persona", "root (unknown top-level key)");
  assert.equal(sheetWireId("companySheet: invalid"), "companySheet");
  assert.equal(sheetWireId('companySheet.: Unrecognized key: "x"'), "companySheet");
  assert.equal(personaWireId("voice.engine: x"), null, "another domain's path is dropped");
  assert.equal(sheetWireId("persona.name: x"), null, "another domain's path is dropped");
  assert.equal(personaWireId(3), null);
  assert.deepEqual(
    refusalFields(["persona.greeting.mode: Invalid option: expected one of \"auto\"|\"custom\"", "persona.zzz: y", 3, "persona.greeting.mode: again"], "tenant", personaWireId),
    ["persona.greeting.mode"],
    "tenant: neutral, deduped, unlisted dropped",
  );
  assert.deepEqual(refusalFields(["persona.zzz: raw text"], "admin", personaWireId), ["persona.zzz: raw text"], "admin: as given");
  console.log("ok: 2. mappers + builder");

  // ── 3. Planners: tenant neutral, admin full text ──────────────────────
  const inRow = { agentName: "Mock", primaryLanguage: "fr", greetingInstructions: "", aiDisclosureEnabled: true, aiDisclosureText: "", personaConfig: null } as never;
  const outRow = { agentName: "Mock", language: "fr", greeting: "", personaConfig: null } as never;
  const cases: [unknown, string[]][] = [
    [{ greeting: { mode: "zzz" } }, ["persona.greeting.mode"]],
    [{ name: 123 }, ["persona.name"]],
    [{ PLANT_openai_key: 1 }, ["persona"]],
    [{ aiDisclosure: { text: "Je suis Mock." } }, ["persona.aiDisclosure.text"]],
    [{ primaryLanguage: "he", languages: ["he"] }, ["persona.languages"]],
  ];
  for (const [patch, want] of cases) {
    for (const [side, run] of [
      ["inbound", (a: boolean) => inboundPersonaUpdates({ personaConfig: patch }, inRow, a)],
      ["outbound", (a: boolean) => outboundPersonaUpdates({ personaConfig: patch }, outRow, a)],
    ] as const) {
      const t = run(false);
      assert.ok(t && "error" in t && t.error.status === 400, `${side} tenant ${JSON.stringify(patch)} → 400`);
      assert.deepEqual(t.error.body, { error: "invalid_persona_config", fields: want }, `${side} tenant ${JSON.stringify(patch)}`);
      const a = run(true);
      assert.ok(a && "error" in a && a.error.status === 400, `${side} admin ${JSON.stringify(patch)} → 400`);
      const f = String(a.error.body.fields?.[0]);
      assert.ok(f.includes(":") && f.startsWith("persona"), `${side} admin keeps the full text: ${f}`);
    }
  }
  assert.ok(personaSchema.safeParse(DEFAULT_PERSONA).success);

  const sheet = { ...EMPTY_COMPANY_SHEET, locations: [{ id: "a", name: "Mock", address: "", hours: Object.fromEntries(["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map((d) => [d, { open: false, openTime: "", closeTime: "" }])) }] } as never;
  const sheetCases: [unknown, string[], RegExp][] = [
    [{ locations: [(sheet as { locations: unknown[] }).locations[0], (sheet as { locations: unknown[] }).locations[0]] }, ["companySheet.locations.id"], /duplicate id "a"/],
    [{ services: [{ id: "s", name: "S", durationMinutes: 1, priceILS: 1, locationIds: ["PLANT_openai_key"], description: "" }] }, ["companySheet.services.locationIds"], /unknown location "PLANT_openai_key"/],
    [{ identity: { email: "nope" } }, ["companySheet.identity.email"], /invalid/],
    [{ notes: 7 }, ["companySheet.notes"], /:/],
    [{ PLANT_openai_key: 1 }, ["companySheet"], /PLANT_openai_key/],
    [null, ["companySheet"], /companySheet: invalid/],
  ];
  for (const [patch, want, adminText] of sheetCases) {
    const t = planSheetWrite(sheet, patch);
    assert.ok(!t.ok && t.status === 400, `sheet tenant ${JSON.stringify(patch)}`);
    assert.deepEqual({ error: t.error, fields: t.fields }, { error: "invalid_company_sheet", fields: want }, `sheet tenant ${JSON.stringify(patch)}`);
    const a = planSheetWrite(sheet, patch, "admin");
    assert.ok(!a.ok && a.fields.some((f) => adminText.test(f)), `sheet admin keeps the full text: ${!a.ok && a.fields}`);
    const row = { companySheet: sheet, business: {}, plan: "pro" };
    const ct = planCappedSheetWrite(row, patch);
    assert.ok(!ct.ok && "fields" in ct && JSON.stringify(ct.fields) === JSON.stringify(want), `capped tenant default: ${JSON.stringify(ct)}`);
    const ca = planCappedSheetWrite(row, patch, "admin");
    assert.ok(!ca.ok && "fields" in ca && ca.fields.some((f) => adminText.test(f)), "capped admin: full text");
  }
  console.log("ok: 3. planners: tenant neutral ids, admin full text");
  console.log("ALL PERSONA-SHEET-FIELD-IDS TESTS PASSED");
}
main();
