// The vox contract as an OpenAPI 3.1 document: what YOUR agent's address must
// accept and answer. Built from the SAME facts as the help page
// (./help-contract.ts voxHelpFacts, which reads the code that sends the
// request): the request's fields and their JSON types come from the example
// body (exampleRequestBody, same keys and order as the real request), the
// header, response field, ports, size and time limits from the facts. No value
// typed twice: the test pins each one to its fact. Served by ./contrat/route.ts
// as openapi.json. SERVER-ONLY by import (help-contract uses node:crypto).
// The `language` field's description is /fonctionnement's own words
// (contract-facts.ts voxLanguageFieldText, M7), in the document's locale.
import { voxLanguageFieldText } from "@/components/vox/contract-facts";
import type { VoxLocale } from "@/components/vox/locales";
import { exampleRequestBody } from "@/lib/tools/client-agent-help";

import { REQUEST_METHOD, voxHelpFacts, type VoxHelpFacts } from "./help-contract";

/** The /aide sub-path that serves the document (no extension: a vox path with one is a file 404 in proxy.ts). */
export const HELP_CONTRACT_SEGMENT = "contrat";
/** The downloaded file's name. */
export const HELP_CONTRACT_FILENAME = "openapi.json";

type Schema = Record<string, unknown>;

/** A JSON Schema for one example value (its JSON type; arrays and objects recursively). */
function schemaOf(v: unknown): Schema {
  if (Array.isArray(v)) return { type: "array", items: v.length ? schemaOf(v[0]) : {} };
  if (v === null) return { type: "null" };
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return { type: "object", required: Object.keys(o), properties: Object.fromEntries(Object.entries(o).map(([k, x]) => [k, schemaOf(x)])) };
  }
  if (typeof v === "number") return { type: Number.isInteger(v) ? "integer" : "number" };
  return { type: typeof v };
}

export function voxOpenApi(f: VoxHelpFacts = voxHelpFacts, method: string = REQUEST_METHOD, locale: VoxLocale = "fr") {
  const example = exampleRequestBody("fr", { question: "…", callerSaid: "…", prevUser: "…", prevAgent: "…", answer: "…" });
  const requestSchema = schemaOf(example);
  const properties = requestSchema.properties as Record<string, Schema>;
  if (properties.language) properties.language = { ...properties.language, description: voxLanguageFieldText(locale) };
  const url = new URL(f.exampleUrl);
  const op = {
    operationId: "askAgent",
    summary: "Tamara asks your agent what to say",
    parameters: [
      {
        name: f.header,
        in: "header",
        required: true,
        description: "Hex HMAC-SHA256 of the raw request body, keyed with the agent's signing secret.",
        schema: { type: "string" },
      },
    ],
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: { ...requestSchema, required: [...f.fields] },
          example,
        },
      },
    },
    responses: {
      [f.okStatus.toUpperCase()]: {
        description: `Your agent's answer, at most ${f.maxKb} KB.`,
        content: {
          "application/json": {
            schema: { type: "object", required: [f.responseField], properties: { [f.responseField]: { type: "string", minLength: 1 } } },
          },
        },
      },
    },
    "x-tamara-limits": {
      voiceBudgetMs: f.voiceBudgetMs,
      leadBudgetMs: f.leadBudgetMs,
      holdMs: f.holdMs,
      maxResponseBytes: f.maxKb * 1024,
      historyTurns: f.historyTurns,
    },
  };
  return {
    openapi: "3.1.0",
    info: { title: "Vox Tamara: your agent's address", version: "1" },
    servers: f.ports.map((port) => ({ url: `${url.protocol}//${url.hostname}:${port}`, description: "Your agent's HTTPS address (allowed ports only)." })),
    "x-tamara-user-agent": f.userAgent,
    "x-tamara-modes": [...f.modes],
    // The modes in which Tamara says the holding line (x-tamara-limits.holdMs): "voice" only (M1).
    "x-tamara-hold-modes": [...f.holdModes],
    paths: { [url.pathname]: { [method.toLowerCase()]: op } },
  };
}
