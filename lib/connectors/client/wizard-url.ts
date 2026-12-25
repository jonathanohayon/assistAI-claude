// The wizard's client-side address check (V6): the STATIC part of the
// server's rule (lib/net/safe-url.ts checkAgentUrlShape: https, no user
// info, an allowed port), so an obvious mistake is caught before anything is
// sent. The server checks again, with DNS, at create time.
// safe-url.ts is server-only (node:dns), so the allowed ports are NOT typed
// here: the server page reads ALLOWED_PORTS and hands them over as a prop.
// scripts/tests/vox-wizard.test.ts proves this check agrees with the
// server's shape check on a table of addresses.

export type WizardUrlProblem = "empty" | "invalid" | "not_https" | "userinfo" | "port";

export function wizardUrlProblem(raw: string, allowedPorts: readonly number[]): WizardUrlProblem | null {
  const s = raw.trim();
  if (!s) return "empty";
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return "invalid";
  }
  if (url.protocol !== "https:") return "not_https";
  if (url.username || url.password) return "userinfo";
  const port = url.port ? Number(url.port) : 443;
  if (!allowedPorts.includes(port)) return "port";
  if (!url.hostname) return "invalid";
  return null;
}
