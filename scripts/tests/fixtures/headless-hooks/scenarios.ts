// The connector-panel / client-agent-editor scenarios whose request sequences
// are pinned in ./requests-main.json. ONE source for both drivers:
//   - scripts/tests/headless-connector-hooks.test.ts drives the headless hooks
//     (useConnectors, useClientAgentEditor, useClientAgentSettings) with a fake fetch;
//   - the capture script (run once against a production build of origin/main
//     BEFORE the hooks existed, a browser clicking the real page) wrote
//     requests-main.json with the same steps and the same mocked answers.
// Mock data only: *.example.test addresses, a fixed mock uuid, no real secret.

import { MOCK_PAGES } from "../../../../lib/connectors/mock";
import type { ConnectorsPageView } from "../../../../lib/connectors/types";
import { PREVIEW_CLIENT_AGENT } from "../../../../lib/preview-samples";
import type { ToolsResponse } from "../../../../components/bricks/tools/tools-ui";

export const MOCK_AS_USER_ID = "00000000-0000-4000-8000-0000000000b1";
export const MOCK_EMPTY_USER_ID = "00000000-0000-4000-8000-0000000000c1";
export const MOCK_AGENT_URL = "https://agent.example.test/ask";
// Shaped like a real one (printable, 43 characters); not a secret.
export const MOCK_SERVER_GENERATED = "mockGeneratedSecret_0123456789abcdefABCDEF-";

/** GET /api/dashboard/tools (and a successful PUT's answer): switched on, an address, a secret set. */
export const SERVED_ON: ToolsResponse = {
  ...PREVIEW_CLIENT_AGENT,
  tools: { ...PREVIEW_CLIENT_AGENT.tools, clientAgent: { enabled: true, url: MOCK_AGENT_URL, mode: "lead", secretSet: true } },
};

/** GET /api/dashboard/connectors. */
export const PAGE_LEGACY: ConnectorsPageView = MOCK_PAGES.derivedPaid;
export const PAGE_EMPTY: ConnectorsPageView = MOCK_PAGES.emptyPaid;

/** One user action, as both drivers understand it. */
export type Step =
  | "toggleOff"
  | "toggleOn"
  | "cardTest"
  | "edit"
  | "add"
  | "close"
  | `url:${string}`
  | `mode:${"lead" | "voice"}`
  | "regenerate"
  | "confirmYes"
  | "remove"
  | "undo"
  | "brickTest"
  | "save";

export type Scenario = {
  name: string;
  /** The page the server rendered: the derived legacy card, or the empty card. */
  start: "legacy" | "empty";
  steps: Step[];
  /** The mocked PUT /api/dashboard/tools answer. */
  put?: "ok" | "generatedOnEnable" | "unsafeUrl" | "disabled";
};

export const SCENARIOS: Scenario[] = [
  { name: "switch-off", start: "legacy", steps: ["toggleOff"] },
  { name: "switch-off-on", start: "legacy", steps: ["toggleOff", "toggleOn"] },
  { name: "switch-on-generated", start: "legacy", steps: ["toggleOff", "toggleOn"], put: "generatedOnEnable" },
  { name: "switch-refused", start: "legacy", steps: ["toggleOff"], put: "disabled" },
  { name: "card-test", start: "legacy", steps: ["cardTest"] },
  { name: "edit-save", start: "legacy", steps: ["edit", "url:https://agent.example.test/v2", "mode:voice", "save"] },
  { name: "edit-test", start: "legacy", steps: ["edit", "brickTest"] },
  { name: "edit-regenerate-test-save", start: "legacy", steps: ["edit", "regenerate", "confirmYes", "brickTest", "save"] },
  { name: "edit-remove-save", start: "legacy", steps: ["edit", "remove", "save"] },
  { name: "edit-remove-undo-save", start: "legacy", steps: ["edit", "remove", "undo", "mode:voice", "save"] },
  { name: "edit-save-generated", start: "legacy", steps: ["edit", "url:https://agent.example.test/v4", "save"], put: "generatedOnEnable" },
  { name: "edit-save-refused", start: "legacy", steps: ["edit", "url:https://agent.example.test/v3", "save"], put: "unsafeUrl" },
  { name: "edit-close-reopen", start: "legacy", steps: ["edit", "close", "edit"] },
  { name: "empty-add-save", start: "empty", steps: ["add", "url:https://agent.example.test/new", "save"] },
];

/** The mocked answer for one request, the same in both drivers. */
export function mockAnswer(s: Scenario, method: string, path: string, body: unknown): { status: number; json: unknown } {
  if (path === "/api/dashboard/connectors" && method === "GET") return { status: 200, json: s.start === "empty" ? PAGE_EMPTY : PAGE_LEGACY };
  if (path === "/api/dashboard/tools" && method === "GET") return { status: 200, json: SERVED_ON };
  if (path === "/api/dashboard/tools" && method === "PUT") {
    if (s.put === "unsafeUrl") return { status: 400, json: { error: "unsafe_url", fields: ["tools.clientAgent.url"] } };
    if (s.put === "disabled") return { status: 403, json: { error: "client_agent_disabled", fields: ["tools.clientAgent.enabled"] } };
    const enabling = (body as { tools?: { clientAgent?: { enabled?: unknown } } } | null)?.tools?.clientAgent?.enabled === true;
    if (s.put === "generatedOnEnable" && enabling) return { status: 200, json: { ...SERVED_ON, generatedSecret: MOCK_SERVER_GENERATED } };
    return { status: 200, json: SERVED_ON };
  }
  if (path === "/api/dashboard/tools/client-agent/test" && method === "POST") return { status: 200, json: { ok: true, ms: 42 } };
  return { status: 404, json: { error: "not_mocked" } };
}

/** A request as both drivers record it. */
export type Recorded = { method: string; url: string; contentType: string | null; body: unknown };

/** A secret generated in the browser is random: compared by shape only. */
export function normalize(r: Recorded): Recorded {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, k === "secret" && typeof x === "string" && /^[A-Za-z0-9_-]{43}$/.test(x) ? "<browser-generated:43>" : walk(x)]),
      );
    return v;
  };
  return { ...r, body: walk(r.body) };
}
