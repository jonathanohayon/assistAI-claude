# Per-host auth: the proof before unsetting AUTH_URL (ops stage 2)

Stage 2 removes `AUTH_URL` from the web service so that Auth.js builds every
sign-in URL on the host the visitor is actually on (reception `aitamara.com`,
vox `vox.aitamara.com`), instead of pinning every flow to `aitamara.com`.
This document lists everything that reads the auth / app URL variables or
builds an absolute URL, says what changes when `AUTH_URL` is unset, lists the
risks and open questions, gives the Google Cloud console URIs, records a
production-like run, and gives the rollback.

**Verdict:** with `AUTH_URL` and `NEXTAUTH_URL` unset and `SITE_HOSTS` in the
production shape, sign-in, sign-out, session renewal, password-reset links,
the Google sign-in start and the vox sign-up e-mails all stay on the host they
were requested from. Session cookies are host-only (no `Domain`). Reception
behaves exactly as it does today. **Before unsetting `AUTH_URL`, the vox
Google callback must be registered in the Google console**, and the two
open questions below (`GOOGLE_REDIRECT_URI`, `AUTH_REDIRECT_PROXY_URL`) must be
answered.

## 0. Production values this document assumes

The values come from tamaraAlbert (relayed by tamaraVlad on 2026-12-04). They
were NOT read from production.

| Variable | Production today | After stage 2 |
|---|---|---|
| `AUTH_URL` | `https://aitamara.com` | **unset** |
| `NEXTAUTH_URL` | unset | unset |
| `APP_URL` | `https://aitamara.com` | unchanged |
| `AUTH_TRUST_HOST` | `true` | unchanged (has no effect, see table 1) |
| `SITE_HOSTS` | `reception=aitamara.com,www.aitamara.com;vox=vox.aitamara.com` | unchanged (no leads host yet) |
| `SITES_LIVE` | unset | unchanged |

`www.aitamara.com` is listed in `SITE_HOSTS` but has **no DNS record today**,
so no browser can reach it.

How "per-host mode" switches on: `lib/auth/site-auth.ts:81-82` `perHostAuth()`
is true when `SITE_HOSTS` is valid and lists reception, and both `AUTH_URL` and
`NEXTAUTH_URL` are unset. With the production values above, removing `AUTH_URL`
turns it on. Nothing else needs to change.

## 1. Every read of AUTH_URL / NEXTAUTH_URL / APP_URL / AUTH_TRUST_HOST

Found with `grep -rnE 'AUTH_URL|NEXTAUTH_URL|APP_URL|AUTH_TRUST_HOST'` over
`app/ lib/ components/ proxy.ts auth.ts auth-handlers.ts` (tests excluded),
plus the reads inside `node_modules/next-auth` and `node_modules/@auth/core`.
The "after" column assumes the production values in section 0.

| # | file:line | Reads | What it does today (AUTH_URL = https://aitamara.com) | With AUTH_URL unset |
|---|---|---|---|---|
| 1 | `node_modules/next-auth/lib/env.js:5-11` `reqWithEnvURL` | `AUTH_URL ?? NEXTAUTH_URL` | Rewrites every Auth.js route request (`/api/admin/auth/*`) to `https://aitamara.com`. On vox, a Google start would have sent Google a reception `redirect_uri`. | Returns the request unchanged. The origin comes from `withSiteAuthOrigin` (row 5). |
| 2 | `node_modules/@auth/core/lib/utils/env.js:66-84` `createActionURL` | `AUTH_URL ?? NEXTAUTH_URL`, otherwise `x-forwarded-host` / `host` + `x-forwarded-proto` | The server-side `signIn` / `signOut` / `auth()` build their URL on `https://aitamara.com`. | Uses `x-forwarded-host`. On page routes, `proxy.ts:101-104` overwrites it with the allow-listed host from `SITE_HOSTS` and sets `x-forwarded-proto: https`. An unknown host's headers are left untouched (row 6 covers the Location). On API routes the proxy does not run: those headers are Railway's. The only effect is the cookie-name prefix: an absent proto defaults to `https`. |
| 3 | `node_modules/@auth/core/lib/utils/env.js:40-41` | `AUTH_URL ?? AUTH_TRUST_HOST ?? …` | Used only when `trustHost` is not set in the config. `auth.ts:33` sets `trustHost: true`, so it is never read. | Same: `AUTH_TRUST_HOST` has no effect either way. |
| 4 | `node_modules/next-auth/lib/env.js:23` `setEnvDefaults` | `AUTH_URL ?? NEXTAUTH_URL` | Would set `basePath` from a URL path. `auth.ts:27` sets `basePath: "/api/admin/auth"` and the URL has no path, so it has no effect. | No effect. |
| 5 | `lib/auth/site-auth.ts:81-82` `perHostAuth`; used by `authOrigin` (:100), `withSiteAuthOrigin` (:117, wired in `auth-handlers.ts:11-12`), `siteRedirect` (:149, `auth.ts:81`), `siteAuthAvailable` / `siteGuardedSignIn` (:182) | `AUTH_URL`, `NEXTAUTH_URL`, `SITE_HOSTS` | Off. The Auth.js sign-in routes on vox answer 404. `signIn("google")` on vox returns `auth_unavailable`. The vox pages and the reception login page on a non-reception site hide the Google button (`app/vox-site/[locale]/auth-deps.ts:19`, `app/[locale]/login/page.tsx:48`). `lib/auth/google-sign-in.ts:75` refuses a Google callback on a non-reception site. | On. The Auth.js route URL is `https://<allow-listed host>`. The host comes from the vox relay pair or the real `Host` header, never from `X-Forwarded-Host`. An unknown host gets reception's canonical origin. The redirect callback keeps the target on that origin (open-redirect guard). Vox gets Google sign-in. |
| 6 | `auth.ts:81` → `siteRedirect` | (via row 5) | Auth.js's default redirect: same-origin as `https://aitamara.com`. | Same-origin as the request's allow-listed host. Any other origin is replaced by that origin. |
| 7 | `lib/google.ts:24-30` `inferAppOrigin` (calendar OAuth `redirect_uri`) | `AUTH_URL ?? APP_URL` | `https://aitamara.com/api/onboarding/google/callback` | `APP_URL` → `https://aitamara.com/api/onboarding/google/callback`: **byte-identical**. **But** `lib/google.ts:34-39`: when `getOAuthClient()` gets no argument (the calendar start, the callback's token exchange and every refresh-token client), **`GOOGLE_REDIRECT_URI` wins over both** if it is set. See ASK 1. |
| 8 | `lib/app-origin.ts:21-37` `getAppOrigin` (only caller: `app/api/onboarding/google/callback/route.ts:27`) | `x-forwarded-host ?? host` first; `AUTH_URL ?? APP_URL` only outside a request | The redirects after the calendar callback use the request's forwarded host. They never read `AUTH_URL` inside a request. | Unchanged: it never reached `AUTH_URL` in a request. It still trusts a header (see RISK 3). |
| 9 | `proxy.ts:220-229` `publicOrigin` → `lib/site-url.ts:53` `siteAppUrl` | `SITE_HOSTS`, else `APP_URL` | The `/<locale>/admin` → `/admin` redirect goes to the site's canonical origin. | Unchanged (does not read `AUTH_URL`). |
| 10 | `lib/site-url.ts:43` `siteBaseUrl` / `:53` `siteAppUrl` | `SITE_HOSTS`, else a constant / `APP_URL` | Every account e-mail link, the HYP return URLs, the owner digest and the renewal reminder. All are built from the **account's** site (`users.site`), never from the request. | Unchanged (does not read `AUTH_URL`). |
| 11 | `lib/payment-base.ts:25-36` `paymentReturnBase` (callers: `app/api/dashboard/hyp/create-payment/route.ts:140`, `lib/order-create.ts`) | via `siteAppUrl` | HYP success / cancel URLs on the account's site origin. | Unchanged. |
| 12 | `lib/renewal-reminder.ts:114-117`, `lib/owner-digest-run.ts:122` | via `siteAppUrl` | Links on the account's site. | Unchanged. |
| 13 | `app/api/twilio/voice-bridge/route.ts:68-72` → `lib/twilio-signature.ts:42-55` | `APP_URL` + `x-forwarded-host` / `host` | Candidate URLs for the Twilio signature check. | Unchanged. |
| 14 | `lib/monitoring.ts:64` | `APP_URL` | The synthetic probe of `/api/agent/config`. | Unchanged. |
| 15 | worker repo `assistAI-claude-agent` (`src/web-api.ts:36`, `src/post-call.ts`, `src/heartbeat.ts`, …) | the **worker service's own** `APP_URL` | Calls the web's internal routes with `INTERNAL_SECRET`. No Auth.js session is involved. | Unchanged (the web's `AUTH_URL` is not visible to the worker). |
| 16 | `node_modules/next-auth/react.js:23-28` | `NEXTAUTH_URL` | Not used: the app never imports `next-auth/react` (`components/IdleWatcher.tsx:67`, `components/vox/auth-client.ts:25-27` call the routes directly with relative URLs). | Not used. |

There is no Stripe code in this repo. The only payment provider is HYP (rows 11 and 17).

## 2. Every place an absolute URL is built, and what it is built from

| Flow | file:line | Built from | AUTH_URL unset changes it? |
|---|---|---|---|
| Auth.js Google `redirect_uri`, error / sign-in page redirects, post-sign-in / sign-out Location | `auth-handlers.ts:11-12` → `lib/auth/site-auth.ts:117-136`; `auth.ts:81` | Today: `AUTH_URL`. After: the request's allow-listed host. | **Yes.** This is the purpose of stage 2. Measured in section 5. |
| Server-action `signIn` / `signOut` (reception login and signup pages, vox `auth-actions.ts`) | `auth.ts:103` `siteGuardedSignIn` → Auth.js `createActionURL` | Today: `AUTH_URL`. After: the proxy-set `x-forwarded-host`. | **Yes.** Measured (reception 303 to its own `/dashboard`, vox 303 to the relative `/fr/compte/agents`). |
| Password-reset e-mail link | `lib/password-reset/policy.ts:89` | `siteBaseUrl(account site)` | No. Measured: each link is on the host it was requested from. |
| Verification-code e-mail | `lib/email.ts:114-185` | No link: the e-mail carries the code only. | No. Measured. |
| "You already have an account" e-mail (sign-up of a verified address) | `lib/email.ts:204-207` | `siteBaseUrl(site)` | No. Measured (vox links on vox). |
| Trial / billing / welcome / order / usage / renewal e-mails | `lib/email.ts:332,425,505,667`, `lib/order-email.ts:69`, `lib/usage-warnings.ts:97`, `lib/renewal-reminder.ts:115` | `siteBaseUrl` / `siteAppUrl` of the account's site | No. |
| Owner digest (WhatsApp) | `lib/owner-digest-run.ts:122` | `siteAppUrl(site)` | No. |
| HYP return URLs | `lib/payment-base.ts:25-36` | `siteAppUrl(site)` | No. |
| HYP callback → billing page | `app/api/dashboard/hyp/callback/route.ts:40` | `resolveSite(request)` with a relative path | No. |
| Calendar OAuth start `redirect_uri` | `app/api/onboarding/google/start/route.ts:35` → `lib/google.ts:33-40` | `GOOGLE_REDIRECT_URI` if set, else `AUTH_URL ?? APP_URL` | Only if `APP_URL` ≠ `AUTH_URL` (both are `https://aitamara.com` in production): no. Measured: `https://<APP_URL host>/api/onboarding/google/callback`. |
| Calendar OAuth callback redirects | `app/api/onboarding/google/callback/route.ts:27-28` | `getAppOrigin()`: `x-forwarded-host ?? host` | No. Reception only: 404 on vox before anything else (`:25`, measured). |
| `/<locale>/admin` redirect | `proxy.ts:231-247` | `SITE_HOSTS` origin, else `APP_URL` | No. |
| `www` → apex redirect (SITE5) | `proxy.ts` `site5Redirect` | `SITE_HOSTS` | No. Measured: `www…/fr/login` → `308 https://aitamara…/fr/login`. |
| Twilio signature candidates | `lib/twilio-signature.ts:42-55` | `APP_URL` + forwarded host | No. |
| Dev-only OAuth helper `/api/auth/login`, `/api/auth/callback` | `app/api/auth/login/route.ts`, `app/api/auth/callback/route.ts` | `lib/google.ts` | 404 in production (`DEV_OAUTH_HELPER_ENABLED` is false). |

## 3. Risks and questions

**Questions to answer before stage 2 (answers from tamaraAlbert; never read prod):**

> **ANSWERED (04/12, read by VP on the web service, relayed by tamaraAlbert):**
> ASK 1: `GOOGLE_REDIRECT_URI` = `https://aitamara.com/api/onboarding/google/callback`
> (set; the same URI as derived, it stays registered). ASK 2: `AUTH_REDIRECT_PROXY_URL`
> is UNSET. ASK 3: `AUTH_SECRET` is set (value not read), `NEXTAUTH_SECRET` unset;
> neither is touched at stage 2 nor on rollback. The vox Google callback was already
> added to the console on 03/12 (stage 1); VP re-reads the list before unsetting
> `AUTH_URL`. `EMAIL_FROM_VOX` must be set BEFORE `AUTH_URL` is unset (#519 refuses
> a vox Google sign-up while the vox sender is unset).

- **ASK 1: is `GOOGLE_REDIRECT_URI` set on the web service, and to what?**
  `lib/google.ts:34-39`: when it is set, it is the calendar `redirect_uri`
  (and the token-exchange `redirect_uri`), whatever `AUTH_URL` / `APP_URL` say.
  Stage 2 does not change that. But the console entry to keep for the calendar
  is whatever this variable says, not the derived URL in section 4.
- **ASK 2: is `AUTH_REDIRECT_PROXY_URL` set on the web service?** Auth.js reads
  it (`@auth/core lib/actions/signin/authorization-url.js:38-42`,
  `provider.redirectProxyUrl`). If it is set, every Google `redirect_uri`
  becomes that one URL on every host, and per-host Google sign-in would break.
  The code never sets it. Expected answer: unset.
- **ASK 3 (for the record): is `AUTH_SECRET` the variable that holds the
  secret (not `NEXTAUTH_SECRET`)?** Stage 2 does not touch it. Sessions survive
  stage 2 and the rollback only because the secret stays the same.

**Risks:**

1. **The vox Google callback must be registered BEFORE `AUTH_URL` is unset.**
   From the moment `AUTH_URL` is unset, the vox sign-in and sign-up pages show
   "Continuer avec Google" (measured), and Google receives
   `redirect_uri=https://vox.aitamara.com/api/admin/auth/callback/google`.
   If that URI is not registered, Google shows `redirect_uri_mismatch` to vox
   visitors. Reception is not affected.
2. **The vox relay must forward `/api/admin/auth/*` with the relay pair.** If
   `vox.aitamara.com` reaches the app through the Cloudflare Worker
   (`x-tamara-site-host` + `x-tamara-site-proxy-secret`), the Google callback
   comes back to vox through that Worker too. Without the pair, the callback
   would resolve as reception: the state cookie would be missing and Auth.js
   would refuse with an error page. Measured both ways: the direct vox `Host`
   and the relay give the same results. Check that the Worker's route covers
   `/api/*`. (The vox password sign-in, sign-up and reset already use
   `/api/admin/auth/*` and `/api/auth/*`, so it most likely does.)
3. **`getAppOrigin` trusts `x-forwarded-host` / `host`** (`lib/app-origin.ts:24`).
   It is used only by the calendar callback's redirects, which is
   reception-only (404 on vox first), so a forged header can only redirect the
   requester itself. This already exists today and stage 2 does not change it.
   Hardening later: build the redirect from `resolveSite(...).origin` /
   `siteAppUrl`, as `proxy.ts` `publicOrigin` does.
4. **The calendar flow cannot be started from vox** (answer to the VP's
   question). The start answers `403 {"error":"calendar_not_available"}` for a
   vox account (`lib/google-oauth-start.ts:64-66`, measured). A reception
   session is not valid on vox (the jwt site check, measured). The callback on
   vox answers 404 before the session or any redirect (measured). So no
   calendar redirect lands on reception from vox. With `AUTH_URL` unset, the
   calendar `redirect_uri` falls back to `APP_URL` (`https://aitamara.com`):
   identical to today for reception (unless ASK 1 says otherwise).
5. **`www.aitamara.com`: unreachable today (no DNS). Do NOT register it.**
   What an apex request vs a www request does:
   - `aitamara.com`: everything is on `https://aitamara.com`, as today.
   - `www.aitamara.com` (if its DNS ever exists): every page answers
     `308 → https://aitamara.com/...` (measured), so a browser never shows a
     sign-in form on www, and every flow a page starts runs on the apex. Only a
     direct call to a www **API** route (`/api/admin/auth/*`, which the proxy
     does not handle) would get the www origin: measured, the Google start sends
     `redirect_uri=https://www.aitamara.com/api/admin/auth/callback/google`
     and the sign-in Location is `https://www.aitamara.com/dashboard`. No page
     links there. If www is ever given DNS **and** something calls its API
     routes directly, register its callback then, or drop www from
     `SITE_HOSTS`.
6. **A host outside `SITE_HOSTS`** (for example Railway's own
   `*.up.railway.app` domain, if it is still public) gets reception's origin
   for every Auth.js URL (measured). That is what `AUTH_URL` did before. The
   cookie itself stays on the host the browser used.
7. **Leads later.** When `leads.aitamara.com` joins `SITE_HOSTS` and
   `SITES_LIVE` names leads, its login page offers Google
   (`siteAuthAvailable` is true in per-host mode). Register
   `https://leads.aitamara.com/api/admin/auth/callback/google` before that
   launch. Not needed for stage 2.
8. **A vox account created with Google during stage 2, after a rollback:**
   Google sign-in on vox is refused again (404 / `auth_unavailable`), and that
   account has no password. It can still get back in through "mot de passe
   oublié": the reset handler sends a link to any account of the site
   (`lib/password-reset/request.ts:155-161`). Its live session cookie survives
   (see section 6).
9. **`x-forwarded-proto` on API routes.** With `AUTH_URL` unset, `auth()` in an
   API route (`requireSession`) picks the cookie name from `x-forwarded-proto`,
   and an absent header defaults to `https`. Railway's edge sends `https`
   (measured by the VP for #520). A client that forges `http` only signs
   itself out. No action needed.

## 4. Google Cloud console: what to register

OAuth client = `GOOGLE_CLIENT_ID` (one client serves Auth.js sign-in and the
calendar). **Authorized redirect URIs:**

| URI | Used by | Status |
|---|---|---|
| `https://aitamara.com/api/admin/auth/callback/google` | Auth.js Google sign-in / sign-up on reception | Already needed today: keep it |
| `https://vox.aitamara.com/api/admin/auth/callback/google` | Auth.js Google sign-in / sign-up on vox | **ADD before stage 2** |
| `https://aitamara.com/api/onboarding/google/callback` | Calendar / Sheets onboarding (reception only) | Already needed today: keep it. If `GOOGLE_REDIRECT_URI` is set (ASK 1), the URI to keep is its value. |

Do **not** add `www.aitamara.com` (no DNS, and every page redirects to the
apex). Do not add a leads URI yet (risk 7). No vox calendar URI exists: the
calendar is reception-only.

**Authorized JavaScript origins: none needed.** Both flows are server-side
redirects (authorization code). The app loads no Google JavaScript (no
`gsi/client`, no `google.accounts`; grep is empty).

Ops order (VP's stage 2): (0) `EMAIL_FROM_VOX` set, verified by a real code
e-mail; the number gate live. (1) Re-read the console list (the vox URI was
added 03/12). (2) ASK 1-3: answered above.
(3) Remove `AUTH_URL` from the web service and redeploy. (4) Smoke test: sign
in on `aitamara.com` (password + Google) and on `vox.aitamara.com` (password +
Google), and check that the vox Google consent screen shows no error.

## 5. Production-like run

**Command:** `bash scripts/per-host-auth-prod-db.sh` (discovered by
`npm run test:db`, so `--only per-host-auth-prod` runs it alone). Set
`PER_HOST_AUTH_REUSE_BUILD=1` to reuse a `.next` already built from the same
tree.

What it does:

- Runs `next build`, then `next start` (`node --import
  scripts/tests/fixtures/per-host-auth/outbound.mjs node_modules/next/dist/bin/next start`).
- Uses a clean env (`env -i`): `AUTH_URL` and `NEXTAUTH_URL` are absent.
- Sets `SITE_HOSTS=reception=aitamara.example.com,www.aitamara.example.com;vox=vox.aitamara.example.com`
  (the production shape with mock hosts), `APP_URL=https://aitamara.example.com`,
  `AUTH_TRUST_HOST=true`, and a mock `SITE_PROXY_SECRET` (for the vox relay).
- Uses a throwaway Postgres (`scripts/lib/pg-free-port.sh`), migrated by
  `scripts/migrate.mjs`.
- Resend is **recorded**, never contacted: a mock key, and `fetch` to
  `api.resend.com` is answered locally. Google is **never contacted**: the
  OIDC discovery document is answered locally, and the consent URL is only
  asserted. Every other outbound request is **blocked**.
- `scripts/tests/per-host-auth-prod-db.test.ts` drives the server over
  `node:http` with `Host` headers (and the vox relay pair).

**Results** (run on 2026-12-04, fresh `next build`, Next 16.4.6, all checks
passed). The output is as printed, with the dates and tokens elided.

(a) Password sign-in. The session cookie has no `Domain` (host-only),
`Secure; HttpOnly; SameSite=Lax`, `Path=/`, on every host and every path.

| Path | Host | Result |
|---|---|---|
| Auth.js route `POST /api/admin/auth/callback/credentials` | reception | `302 https://aitamara.example.com/dashboard` |
| same | vox (`Host`) | `302 https://vox.aitamara.example.com/fr/compte/agents` |
| same | vox (relay) | `302 https://vox.aitamara.example.com/fr/compte/agents` |
| same, wrong site's password | reception / vox | no session cookie; `https://aitamara.example.com/login?error=CredentialsSignin&code=credentials` / `https://vox.aitamara.example.com/login?error=…` (the proxy sends vox `/login` to its own sign-in page) |
| same | www | `Location https://www.aitamara.example.com/dashboard` (www unreachable today) |
| same | host outside `SITE_HOSTS` | `Location https://aitamara.example.com/dashboard` |
| same, forged `X-Forwarded-Host: evil.example` | reception | `Location https://aitamara.example.com/dashboard` (ignored) |
| page `GET /fr/login` | www | `308 https://aitamara.example.com/fr/login` |
| **server action** (the `/fr/login` form, no-JS POST) | reception | `303 https://aitamara.example.com/dashboard` + session cookie |
| **server action** (the `/fr/connexion` form) | vox (`Host`) and vox (relay) | `303 /fr/compte/agents` + session cookie |
| session read of each token | other host | reception token on vox → signed out; vox token on reception → signed out; each token reads its own account on its own host |
| renewal on a full page load (`proxy.ts`) | reception `/fr/dashboard`, vox `/fr/compte/agents` | session cookie re-issued, host-only |

(b) Sign-out (`POST /api/admin/auth/signout`): reception →
`302 https://aitamara.example.com/`, vox → `302 https://vox.aitamara.example.com/`.
The cleared cookie has `Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`
and no `Domain`.

(c) Password-reset request (`POST /api/auth/password-reset/request`, the same
address on both sites), recorded e-mail:

| Requested on | From | Link |
|---|---|---|
| reception | `Tamara <noreply@aitamara.example.com>` | `https://aitamara.example.com/reset-password#token=…` |
| vox (`Host`) | `Tamara Vox <noreply@vox.aitamara.example.com>` | `https://vox.aitamara.example.com/fr/reset-password#token=…` |
| vox (relay) | `Tamara Vox <noreply@vox.aitamara.example.com>` | `https://vox.aitamara.example.com/fr/reset-password#token=…` |

(d) Google sign-in start (`POST /api/admin/auth/signin/google`, the request
the vox button sends). The consent URL is `https://accounts.google.com/o/oauth2/v2/auth`
with this `redirect_uri`:

| Host | `redirect_uri` |
|---|---|
| reception | `https://aitamara.example.com/api/admin/auth/callback/google` |
| reception, **server action** (the login page's Google form) | `https://aitamara.example.com/api/admin/auth/callback/google` |
| vox (`Host`) | `https://vox.aitamara.example.com/api/admin/auth/callback/google` |
| vox (relay) | `https://vox.aitamara.example.com/api/admin/auth/callback/google` |
| www | `https://www.aitamara.example.com/api/admin/auth/callback/google` (unreachable today) |
| host outside `SITE_HOSTS` | `https://aitamara.example.com/api/admin/auth/callback/google` |

The state / PKCE cookies are host-only. Vox `/fr/connexion` and
`/fr/inscription` render the Google button (`vx-auth__google`).

(e) Vox sign-up (the `/fr/inscription` server action):

- A new address: `303 /fr/verification?email=…`. The verification e-mail is
  from `Tamara Vox <noreply@vox.aitamara.example.com>` and contains **no link**
  (a code only).
- An address already verified on vox: the "already registered" e-mail links
  only to `https://vox.aitamara.example.com/fr/connexion` and
  `https://vox.aitamara.example.com/fr/mot-de-passe-oublie`.

(f) Calendar OAuth:

- Reception start: `307` to Google with
  `redirect_uri=https://aitamara.example.com/api/onboarding/google/callback`
  (`APP_URL`'s origin).
- Vox start (vox account): `403 {"error":"calendar_not_available"}`, no
  redirect.
- Vox callback: `404`.

Outbound: 5 e-mails recorded, 6 Google discovery documents answered locally,
**0 blocked attempts** (nothing tried to leave the machine).

Not covered by this run: a real Google round trip (consent → callback →
account creation). That needs Google, and `lib/auth/google-sign-in.ts` is
covered by its own DB suite. The browser itself (cookie storage rules) is not
covered either: the run asserts the `Set-Cookie` attributes a browser
enforces.

## 6. Rollback

**Rollback line:** set `AUTH_URL=https://aitamara.com` again on the web
service and redeploy the web service. `NEXTAUTH_URL` was unset before stage 2,
so it stays unset. (Values from tamaraAlbert, not read from prod.)

**How fast it takes effect:** the code reads `process.env` **per request**:
`reqWithEnvURL`, `createActionURL`, `perHostAuth`, and `lib/google.ts`
`inferAppOrigin` are evaluated on each call. Nothing is cached at boot that
matters here: `setEnvDefaults` runs once, but `basePath` and `trustHost` are
set explicitly in `auth.ts`. Nothing is inlined by `next build`: not
`NEXT_PUBLIC_*`, no `env` in `next.config.ts`, and the auth pages are dynamic
(`ƒ`) in the build output. But a running process's environment only changes
when Railway starts a new deployment. So the rollback is live as soon as the
redeployed web service passes its health check. That takes about one
redeploy's duration: build + start, or only a restart if Railway reuses the
image. No database step is involved.

**What survives (both ways, stage 2 and its rollback):**

- **Every live session.** The cookie name is `__Secure-authjs.session-token`
  in both modes, because every origin is `https`. It is signed with the same
  `AUTH_SECRET` and host-only in both modes. Reception sessions are unaffected
  either way.
- **Vox sessions** created during stage 2 (password or Google) stay valid on
  vox after a rollback: the jwt callback checks the account's site against
  the request's site, not `AUTH_URL`.
- **Lost on rollback:** Google sign-in on vox (the button disappears, and the
  routes answer 404 / `auth_unavailable`). A vox visitor in the middle of a
  Google consent at that moment lands on a refused callback and has to sign in
  again. A Google-only vox account then signs in again through "mot de passe
  oublié" (risk 8).
- Password-reset links already sent keep working: they are built from the
  account's site, never from `AUTH_URL`.
