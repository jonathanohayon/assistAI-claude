// lib/supplier-words.ts is the RUNTIME copy of the build check's word lists
// (scripts/tenant-bundle-match.mjs): every list is pinned EQUAL here, so the
// owner's fail-closed net and the bundle check cannot drift. Also pins the
// owner allow-list's failure codes equal to lib/whatsapp.ts.
// Run with:  npx tsx scripts/tests/supplier-words.test.ts
import assert from "node:assert/strict";

import { OWNER_WHATSAPP_FAILURES } from "../../lib/event-owner-metadata";
import {
  hasSupplierWord,
  isSnakeCaseCode,
  SUPPLIER_MODEL_IDS,
  SUPPLIER_TOOL_NAMES,
  SUPPLIER_WORD_DOMAINS,
  SUPPLIER_WORD_GUARDS,
  SUPPLIER_WORDS,
} from "../../lib/supplier-words";
import { WHATSAPP_FAILURES } from "../../lib/whatsapp";
import { MODEL_IDS, SUPPLIER_DOMAINS, SUPPLIER_GUARDS, SUPPLIERS, TOOL_NAMES } from "../tenant-bundle-match.mjs";

// The lists: equal, in order.
assert.deepEqual([...SUPPLIER_WORDS], SUPPLIERS, "SUPPLIER_WORDS = SUPPLIERS");
assert.deepEqual({ ...SUPPLIER_WORD_GUARDS }, SUPPLIER_GUARDS, "guards equal");
assert.deepEqual([...SUPPLIER_WORD_DOMAINS], SUPPLIER_DOMAINS, "domains equal");
assert.deepEqual([...SUPPLIER_MODEL_IDS], MODEL_IDS, "model ids equal");
assert.deepEqual([...SUPPLIER_TOOL_NAMES], TOOL_NAMES, "tool names equal");
assert.deepEqual([...OWNER_WHATSAPP_FAILURES], [...WHATSAPP_FAILURES], "the owner's failure codes = lib/whatsapp.ts");

// The matcher: every word, any case, anywhere; the guards and domains hold.
for (const w of SUPPLIERS) {
  assert.ok(hasSupplierWord(`Erreur ${w.toUpperCase()} 21211`), `${w}: matched (upper case, in a sentence)`);
}
assert.ok(hasSupplierWord("served by x.ai"), "domain");
assert.ok(hasSupplierWord("model gpt-4o-mini"), "model id");
assert.ok(hasSupplierWord("tool book_appointment failed"), "tool name");
assert.ok(!hasSupplierWord("cartesian grid"), "cartesia guard");
assert.ok(!hasSupplierWord("Rendez-vous confirmé pour demain à 10:00"), "plain copy");
assert.ok(!hasSupplierWord("Le résumé d'appel n'a pas pu vous être envoyé sur WhatsApp : numéro invalide."), "WhatsApp is not a supplier word");

// Snake-case codes: a whole message only.
assert.ok(isSnakeCaseCode("appointment_reminder_failed"));
assert.ok(isSnakeCaseCode(" whatsapp_failed_owner "));
assert.ok(!isSnakeCaseCode("Appel reçu"));
assert.ok(!isSnakeCaseCode("Push Appels échoué : sheet_not_found"), "a code inside a sentence is not the whole message");
assert.ok(!isSnakeCaseCode("single"), "one word is not a snake_case code");

console.log("supplier-words: OK");
