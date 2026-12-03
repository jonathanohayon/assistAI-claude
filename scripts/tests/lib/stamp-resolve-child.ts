// Child process for scripts/tests/vox-action-redirect-site.test.ts: a FRESH
// process (its own module instance) resolves the site of one request.
// argv[2] = JSON headers; env carries SITE_HOSTS / SITE_PROXY_SECRET / AUTH_SECRET.
// Prints the resolved site.
import { resolveSite } from "../../../lib/site-resolve";

const headers = new Headers(JSON.parse(process.argv[2] ?? "{}") as Record<string, string>);
process.stdout.write(resolveSite(headers).site);
