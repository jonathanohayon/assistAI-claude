#!/usr/bin/env node
// First step of every CI job: FAIL if the job's environment carries anything
// that could reach a real provider or a real database. CI runs on mock data
// and throwaway local Postgres only; the repo's Actions settings hold NO
// secret, and this proves no step was handed one.
//
//   node scripts/ci/refuse-provider-env.mjs
//
// Prints only variable NAMES, never a value. The provider pattern extends the
// repo's own refusal (scripts/tests/events-scrub-db.test.ts) with the other
// providers the app talks to.
import { pathToFileURL } from "node:url";

/** The repo's provider-env refusal (events-scrub-db.test.ts), verbatim. */
export const REPO_PROVIDER_RE = /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i;
/** The other providers and credentials this app or its hosting use. */
export const EXTRA_PROVIDER_RE =
  /(^|_)(GEMINI|XAI|ELEVENLABS|HYP|ANTHROPIC|RAILWAY|ELEVEN_LABS|STRIPE|SENTRY|AWS|DEEPGRAM|CARTESIA|AI_COUSTICS|APOLLO)(_|$)|^(AUTH_SECRET|NEXTAUTH_SECRET|INTERNAL_SECRET|ADMIN_PASSWORD|ADMIN_EMAIL|SECRETS_KEY|ENCRYPTION_KEY|NPM_TOKEN|GH_TOKEN|GITHUB_PAT)$/i;
/** URL-valued names that must point at a local host when present. */
const DB_URL_NAMES = /(^|_)(DATABASE_URL|PG_?URL|POSTGRES_URL)$/i;

const isLocal = (h) => h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";

/** The problems found in `env` (names only). */
export function providerEnvProblems(env) {
  const problems = [];
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || v === "") continue;
    if (REPO_PROVIDER_RE.test(k) || EXTRA_PROVIDER_RE.test(k)) problems.push(`provider or credential variable set: ${k}`);
    if (DB_URL_NAMES.test(k)) {
      let host = "";
      try {
        host = new URL(v).hostname;
      } catch {
        host = "(unparsable)";
      }
      if (!isLocal(host)) problems.push(`${k} points at a non-local host`);
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = providerEnvProblems(process.env);
  if (problems.length) {
    for (const p of problems) console.log(`  ✗ ${p}`);
    console.log("refuse-provider-env: FAIL, CI runs with mock data only: no provider key, no non-local database");
    process.exit(1);
  }
  console.log(`refuse-provider-env: PASS, ${Object.keys(process.env).length} variables checked, no provider key, no non-local database URL`);
}
