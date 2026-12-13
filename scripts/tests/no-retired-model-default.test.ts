// E0: no OpenAI model the supplier is retiring runs as a DEFAULT. When nothing
// names a model (REALTIME_MODEL unset, as in production; no request model; no
// stored model), the web serves the catalogue's latest offered model through
// lib/openai-latest-model.ts envOrDefaultOpenaiModel, never a typed id:
//   1. the degraded fallbacks: /api/session's model when nothing is requested
//      (the same function) and the sales / outbound model (lib/voice/serve.ts
//      outboundModel, served in every campaign / outbound-test voice) =
//      the offered latest, NOT on the retiring list (lib/openai-retiring-models.ts);
//   2. REALTIME_MODEL still wins when set (a blank value counts as unset);
//   3. fail-open: a throwing resolver → the legacy column default + ONE alert,
//      never a throw;
//   4. the normal path is unchanged: a default-marker account
//      ("gpt-realtime-2", the column default) is served the offered latest,
//      an explicit id is kept as is;
//   5. the browser fallback catalogue (lib/realtime.ts REALTIME_MODELS) offers
//      no retiring id.
// The route-level check (POST /api/session, dashboard with no model) is in the
// DB suite scripts/demo-latest-model-db.sh ("dashboard:none").
// Mock data only, no network, no database.
// Run with:  npx tsx scripts/tests/no-retired-model-default.test.ts
import assert from "node:assert/strict";

import {
  LEGACY_DEFAULT_OPENAI_MODEL as TV_LEGACY,
  offeredModels,
} from "tamara-voice/catalogue";

import {
  envOrDefaultOpenaiModel,
  LEGACY_DEFAULT_OPENAI_MODEL,
  latestOpenaiModel,
  OPENAI_LATEST_MODEL_ALERT_KEY,
  openaiServedVoice,
  servedOpenaiModel,
  setOpenaiCatalogueForTests,
} from "../../lib/openai-latest-model";
import { isRetiringOpenaiModel } from "../../lib/openai-retiring-models";
import { REALTIME_MODELS } from "../../lib/realtime";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { outboundModel, servedOutboundVoice } from "../../lib/voice/serve";

async function main() {
  delete process.env.REALTIME_MODEL;

  // Read from the catalogue, never typed here.
  const LATEST = offeredModels("openai")[0]!;
  assert.ok(LATEST, "the catalogue offers an OpenAI model");
  assert.ok(
    !isRetiringOpenaiModel(LATEST),
    `the offered latest (${LATEST}) is not on the retiring list`,
  );
  assert.equal(
    LEGACY_DEFAULT_OPENAI_MODEL,
    TV_LEGACY,
    "the web re-exports tamara-voice's marker",
  );

  // No real alert sink: a recording one (no database).
  const alerts: Array<{ key: string }> = [];
  const restoreSink = setOpenaiCatalogueForTests({
    alert: async (a) => void alerts.push(a),
  });

  // ── 1. The degraded fallbacks ─────────────────────────────────────────────
  assert.equal(
    envOrDefaultOpenaiModel(),
    LATEST,
    "/api/session with no model: the offered latest",
  );
  assert.equal(
    outboundModel(),
    LATEST,
    "sales / outbound model: the offered latest",
  );
  assert.ok(!isRetiringOpenaiModel(envOrDefaultOpenaiModel()));
  assert.ok(!isRetiringOpenaiModel(outboundModel()));
  const out = servedOutboundVoice({
    voice: "marin",
    personality: null,
    noiseReductionLevel: 8,
  } as never);
  assert.equal(
    out.advanced.model,
    LATEST,
    "a served outbound voice names the offered latest",
  );
  assert.equal(alerts.length, 0, "a healthy catalogue raises no alert");
  console.log(
    `ok: nothing named → ${LATEST} (session + outbound), not retiring`,
  );

  // ── 2. REALTIME_MODEL wins; blank = unset ─────────────────────────────────
  process.env.REALTIME_MODEL = "mock-env-model";
  assert.equal(envOrDefaultOpenaiModel(), "mock-env-model");
  assert.equal(outboundModel(), "mock-env-model");
  process.env.REALTIME_MODEL = "   ";
  assert.equal(
    envOrDefaultOpenaiModel(),
    LATEST,
    "a blank env counts as unset",
  );
  delete process.env.REALTIME_MODEL;
  console.log("ok: REALTIME_MODEL wins when set; blank counts as unset");

  // ── 3. Fail-open ──────────────────────────────────────────────────────────
  {
    const restore = setOpenaiCatalogueForTests({
      resolve: () => {
        throw new Error("mock: no OpenAI model offered");
      },
      alert: async (a) => void alerts.push(a),
    });
    try {
      assert.equal(
        envOrDefaultOpenaiModel(),
        LEGACY_DEFAULT_OPENAI_MODEL,
        "fail-open: the legacy column default",
      );
      assert.equal(outboundModel(), LEGACY_DEFAULT_OPENAI_MODEL);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(alerts.length, 1, "ONE alert for both calls (throttled)");
      assert.equal(alerts[0]!.key, OPENAI_LATEST_MODEL_ALERT_KEY);
    } finally {
      restore();
    }
  }
  console.log(
    "ok: a throwing resolver → the legacy column default + one alert, never a throw",
  );

  // ── 4. The normal path, unchanged ─────────────────────────────────────────
  assert.equal(
    servedOpenaiModel(LEGACY_DEFAULT_OPENAI_MODEL),
    LATEST,
    "a default-marker account → the offered latest",
  );
  assert.equal(servedOpenaiModel(null), LATEST);
  assert.equal(
    servedOpenaiModel("gpt-realtime-2.1"),
    "gpt-realtime-2.1",
    "an explicit id is kept",
  );
  assert.equal(latestOpenaiModel(), LATEST);
  const markerVoice = {
    ...DEFAULT_VOICE,
    engine: "openai" as const,
    advanced: { ...DEFAULT_VOICE.advanced, model: LEGACY_DEFAULT_OPENAI_MODEL },
  };
  assert.equal(
    openaiServedVoice(markerVoice).advanced.model,
    LATEST,
    "the inbound served voice of a marker account: the offered latest",
  );
  console.log(
    "ok: a default-marker account is served the offered latest, as before",
  );

  // ── 5. The browser fallback catalogue ─────────────────────────────────────
  const offered = REALTIME_MODELS.map((m) => m.id).filter(
    isRetiringOpenaiModel,
  );
  assert.deepEqual(offered, [], "the fallback catalogue offers no retiring id");
  console.log("ok: the fallback catalogue offers no retiring id");

  restoreSink();
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
