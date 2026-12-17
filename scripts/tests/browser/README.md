# Browser suites (`npm run test:browser`)

Browser-only defects (an X under a glow, a fixed bar over a button, a dialog
click that saved the form) are invisible to the unit and DB suites. These
suites drive a real Chromium against a **production build** backed by a
**throwaway database with mock accounts**. Never against production.

- Driver: `playwright-core` (exact version in `package.json`, dev only, no
  bundled browser, no install script), and our own tsx suites with
  `node:assert`, like the unit suites. Not `@playwright/test`.
- **Not part of `npm test`.** A red browser suite blocks a merge for the
  flows below (VP decision 09/12).
- This Mac only: no GitHub CI browser. The proof is the TL's full run + the
  VP's gate.

## One-time browser install (per machine, manual)

`npm ci` fetches the `playwright-core` tarball only; it never downloads a
browser. The pinned version is **playwright-core 1.62.1**, which needs the
Chromium headless shell build **`chromium_headless_shell-1234`** in the
shared cache **`~/Library/Caches/ms-playwright`** (on this Mac; Linux:
`~/.cache/ms-playwright`). On this Mac it is ALREADY there: nothing to
install. On a machine without it, install it ONCE, by hand, from a checkout
after `npm ci`:

```sh
npx playwright-core install --no-remove chromium-headless-shell
```

**Always with `--no-remove`.** Without it, playwright's install DELETES
every other browser build in the shared cache that it believes unused
(other checkouts, other tools and older drivers use them). A
`playwright-core` bump in `package.json` changes the needed build and may
need this step again: the runner says so.

If the browser is missing, the run **fails with a plain sentence** naming
this step. It never downloads anything during a run.

## Running

Against an **already-started** app (a full run's / a gate's bundle-check
server): no build, no extra Postgres. The database URL is that app's
throwaway database (the mock accounts are seeded there). Both must be local.

```sh
npm run test:browser -- --base-url http://localhost:<port> --database-url postgres://postgres@127.0.0.1:<pg>/<db> --auth-secret-file <path>
```

`--auth-secret-file`: a mode-600 file holding that app's `AUTH_SECRET`
(the session-renewal flow needs it, see below). Without it that flow
FAILS with a sentence naming the option; it never skips. Standalone runs
generate their own secret and need nothing.

**Standalone** (its own throwaway Postgres, `next build`, `next start`):
**one heavy job, it needs slot approval**, like a DB suite run. Ports come
from your range; a busy one is refused. Needs ≥ 5 GiB free on the disk.
Without `--skip-build` the runner first deletes this worktree's `.next`
(only that path: a symlink, a file or any other path is refused,
`scripts/lib/browser-build-dir.mjs`) and prints « removed .next (fresh
build) » and the build's duration. `--skip-build` reuses this worktree's
`.next` (e.g. right after a bundle check built it).

```sh
npm run test:browser -- --port <web> --pg-port <pg> [--skip-build]
```

The standalone server lists the vox site on `vox.localhost` (`SITE_HOSTS=vox=vox.localhost`; `localhost` stays reception), and the runner's own Chromium launch arg (`--host-resolver-rules … EXCLUDE *.localhost`) resolves `*.localhost` to loopback: suite 93 reaches the vox public pages there. A `--base-url` caller must start the app with `SITE_HOSTS=vox=vox.localhost`, else suite 93 fails with a sentence saying so. The standalone server runs with prod's switches (the block in `scripts/lib/prod-switches.mjs`: `PROD_SWITCHES` set, `PROD_UNSET` never passed); a `--base-url` caller should start its app the same way.

**Reduced motion:** `MotionConfig reducedMotion="user"` cancels only TRANSFORMS; any looping opacity / box-shadow / script animation must read the reduced-motion store (`lib/use-reduced-motion-after-mount.ts`, which follows `matchMedia` live). Source guard: `scripts/tests/reduced-motion-live.test.ts`; behavioural proof: suite 93's settle check.

Options: `--engine webkit` (WebKit from the cache instead of Chromium, the
default; never downloaded: missing, the run stops with a sentence; suite 91
runs only its presence controls, cold loads and one-write checks there: WebKit,
like Safari / iOS, has no scroll anchoring, but desktop WebKit is NOT an
iPhone; a standalone WebKit run serves the app over a LOCAL HTTPS origin,
`https://localhost:<web>` and `https://vox.localhost:<web>`, because the app's
CSP sends `upgrade-insecure-requests` and WebKit upgrades localhost requests
to https while Chromium does not: on http the sign-in submit never arrived.
`next start` has no HTTPS option (`--experimental-https` is `next dev` only),
so a TLS front in the harness (`scripts/lib/browser-tls.mjs`) owns `<web>` and
forwards to `next start` on an internal loopback port; its self-signed cert is
made per run with `openssl` (missing: the run stops with a sentence) inside
`.tmp/browser-run-<pid>/tls/` and removed with that dir; `AUTH_URL` is the
https origin, so the session cookies are Secure, like prod; only the WebKit
contexts set `ignoreHTTPSErrors`. Chromium runs are unchanged, on http),
`--only <name>` (one flow; the presence controls always run
first), `--captures <dir>` (screenshots, outside the repo or git-ignored;
never committed; default: none), `--numbers-dry` (OPT-IN, standalone
only, outside the flows' time: after the run, ONE more server start with
`CONNECTOR_NUMBERS=dry`, NOT prod's value, runs suite 93's number list alone
as a customer; banner « numbers: dry (not prod's value) »; the create,
propose and claim stay routed in-page; with `--captures` too, the list
captures; since 14/12 prod's `CONNECTOR_NUMBERS` is `on`, so the default run
already runs suite 93's routed number list (fr, 1280) as a customer; the dry
pass keeps the empty / error / refused states and the captures), `--list`.

The run prints each suite's verdict and time, the **blocked requests by
host**, the flows' duration and **each CI group's « flows » time**. Suites
90 and 91 also print `timing: <section> <s>` lines, one per section.

**THE TIMING RULE (VP 17/12; it replaces the old « default local flows
≤ 270 s / ≤ 300 s summed » rule).**
1. **CI's five browser group jobs are the pre-merge proof**
   (`.github/workflows/ci.yml` matrix `focus, tile, switches, landing,
   flows`; `scripts/ci/browser-group.sh`). Each keeps its 300 s hard limit.
   A group whose flows pass 150 s (half) prints an ALERT line, not a
   failure: `ALERT browser group <g>: flows <n> s > 150 s (half of 300)`.
2. **Locally, run only the group(s) you changed:**
   `npm run test:browser -- --port <web> --pg-port <pg> --group <name>`
   (repeatable or a comma list). It runs only those groups' suites (plus the
   presence controls) and prints `group <g>: flows <n> s` for each; a group
   whose flows take **more than 120 s FAILS the local run** with a sentence
   naming the group, its time and the 120 s rule. `--group` and `--only` are
   exclusive (an error says so); `--group` is not for the fake-transport
   pass; with `--pass <name>` it runs the pass's suites inside the group
   (those times are not the default run's: the 120 s rule is not applied).
3. **The full run (no `--group`)** stays available, mainly for `--captures`.
   It enforces NO summed ceiling: it prints each group's time and the rule
   « the proof is CI's per-group jobs; locally run only the group(s) you
   changed (--group) », and a WARNING (not a failure) when the machine's
   1-min load is high at its start (≥ 0.75 × the cores): the full run must
   not run beside other heavy jobs.
4. The group → suites map is defined ONCE, in `scripts/lib/browser-groups.mjs`:
   the CI script reads it through that module's CLI, the runner imports it;
   `bash scripts/ci/browser-group.sh --check` (CI) fails when a flow is in 0
   or 2 groups. No suite moves out of the default CI groups.

**RTL subset (10/12, then under the old 5-min summed ceiling, since replaced
by the per-group rule of 17/12 above).**
Suite 90 walks its focus signs in FULL in fr; in he an RTL subset. Kept in
he because they FAILED in he, each by the suite that found it:
- the persona radio under the save dock at he 390: suite 90's 390 save-dock
  walk (still fr AND he);
- the switch knob out of its track in he: `92-switches`' he passes (1280 +
  390, every switch page);
- the centre drawer's Saturday switch under its footer: `92-switches`' he
  passes (the business tile's centre drawer).

**Named passes (VP 15/12; timing now by the per-group rule of VP 17/12
above: CI's group jobs are the proof, a group's flows stay ≤ 120 s locally,
CI's per-group ceiling stays 300 s).** Checks moved OUT of the default run into a named pass;
nothing is deleted. The default run SKIPS each moved section with ONE line
`skipped: <section>: moved to the pass « <name> » …`, never silently.
`--pass <name>` runs the suites holding that pass and, in them, ONLY its
sections (plus the presence controls they need); `--pass all` = every named
pass; `--pass default,save-dock` = the default run plus a pass (that « flows »
line is not the default run's). Definitions: `scripts/lib/browser-passes.mjs`.

| pass | moved from the default run | measured (15/12 default run) |
| --- | --- | --- |
| `save-dock` | suite 90's he 390 save-dock walk (6 tiles + presence + radio + long message; the fr 390 walk STAYS default) and its (c) landings: fr 390 `/my-agent`, each tile's landing equal across the 4 save-dock CSS variants, + its planted-scroll presence load | 9.9 s + 19.1 s |
| `rtl-desktop` | suite 91 at he × 1280: section 2 (opens, toggle, trace, in-place, one write, cold loads) and section 3 (normal motion); the pass alone also runs section 1's presence controls, the normal-motion plant (fr 1280) and the one-write / listener plants (at he 1280). Suite 92 (switches) at he × 1280 (one pass, with its own presence controls; fr 390 / fr 1280 / he 390 stay default) | 9.3 s + the he 1280 opens / normal-motion lines + ~5 s |

RTL on phone stays in the default run through tile-open's HE 390 (and
switches' he 390).

**THE RULE: a PR touching a pass's area runs that pass before merge.** The
verifier asks the CLI, with the PR's base as a full SHA (never a moving ref):

```sh
node scripts/browser-passes.mjs <base-sha>      # git diff --name-only <base-sha>: the base vs the checkout (a superset of <base-sha>...HEAD)
node scripts/browser-passes.mjs --files <path>…  # the given paths
```

STDOUT is one line per required pass (`pass save-dock`, `pass rtl-desktop`)
or the single line `none`; each path's bucket and reason go to stderr. The
default run is always required and is not listed. Each changed path falls
in ONE bucket, in this order: (1) FAIL-SAFE → every pass: the mapping and its
CLI / test, any `*.css`, the tailwind / postcss config, any `layout.tsx`,
`messages/**`, the harness (`scripts/run-browser-suites.mjs`,
`scripts/lib/browser-*`, `scripts/tests/browser/**`,
`scripts/tests/browser-*.test.ts`); (2) UNRELATED → none: `docs/**`, the
top-level `*.md`, `scripts/*-db.sh`, `scripts/tests/*.test.ts` (nothing in the
app reads docs/ or scripts/); (3) AREA → the pass: what its checks load,
derived by an import walk from the pages they open (`/my-agent`, `/login`,
their layouts; for `rtl-desktop` also suite 92's `/settings` and `/clients`)
plus every `/api/` route those files can request (the list in the module);
(4) anything else → every pass.

**The honest consequence.** Both passes open the same page (`/my-agent`
after `/login`), so they share ONE area (`rtl-desktop` adds the routes of
suite 92's `/settings` and `/clients`), and it covers most FE code
(`components/**`, `lib/**`, the dashboard, the routes it calls): most FE PRs
run BOTH passes before merge. The default run's groups gain headroom; the
total browser time of such a PR does not shrink.

**Repeats are kept where a result can vary, trimmed where it is
deterministic** (10/12): suite 91 opens each tile 2× and cold-loads it 2×
per combo (720 reads over 3 runs before, all at the same place); suite 90's
(c) reads ONE load per tile × CSS variant and asserts EQUAL landings; its
pages that never stand still are measured after 5 s, not 15 s; its VP
context captures run only with `--captures`.

`--mic-off-base-url http://localhost:<port3>` (with `--base-url` only, opt-in): a SECOND already-started app of the SAME build, started with prod's switches but `VOX_MIC_TEST` unset, on the same `--database-url`. Suites read it as `BROWSER_MIC_OFF_BASE_URL`; suite 93 uses it for `--captures` only (the vox home with the mic card off, fr × 1280 + 390). The default run never reads it.

`--voice-try-base-url http://localhost:<port4>` (with `--base-url` only, opt-in): a SECOND already-started app of the SAME build, started with prod's switches + `VOICE_TRY=on` (prod leaves it unset), on the same `--database-url`. Suites read it as `BROWSER_VOICE_TRY_BASE_URL`; suite 93 uses it for `--captures` only (the home try card's voice row, #669: every state, fr + en × 390 + 1280, with `POST /api/public/voice-try` routed in-page and the microphone faked; nothing reaches a room). The default run never reads it.

`--plan-checkout-base-url http://localhost:<port5>` (with `--base-url` only, opt-in): a SECOND already-started app of the SAME build, started with prod's switches + `PLAN_CHECKOUT=on` (prod leaves it unset: the billing page's payment dialog cannot open there), on the same `--database-url`. Suites read it as `BROWSER_PLAN_CHECKOUT_BASE_URL`; suite 94 signs in there with `ACCOUNTS["modal-trap"]` (browser-33, also its every-run mobile-menu account and the admin view's target page on `--base-url`) and proves the billing payment dialog's trap; its create-payment POST is routed in-page (nothing reaches HYP). Without it suite 94 prints « billing payment dialog: not measured ».

**The support-contact app (suite 94 step (g), VP 18/12).** Prod sets `SUPPORT_WHATSAPP`; the run's own server does not (other suites read its absence), so the deferred trial gate WITH its support button is shown by a SECOND `next start` of the SAME build, on the same database, with prod's switches + `SUPPORT_WHATSAPP` = a MOCK number (`+33 1 99 00 12 34`, the fiction range; `scripts/lib/support-contact-app.mjs`), nothing else. Standalone: `--support-contact-port <port>` (Chromium only): the runner starts it right before suite 94 (outside the suite's time), hands its origin to that suite alone (`BROWSER_SUPPORT_CONTACT_BASE_URL`), and stops it by its exact PID right after; a run without suite 94 never starts it. With `--base-url`: `--support-contact-base-url <url>` (an already-started app with that env). CI's `browser-group.sh` passes `--support-contact-port 3989` on every suite (a no-op except for suite 94). Without it step (g) prints ONE « deferred gate with a support contact: skipped: … » line naming the flags. With `--captures`: `modal-trap-vp390-<fr|he>-trial-deferred-gate-contact.png`.

**The app-shell app (suite 95).** The vox app shell is behind a CODE CONSTANT (`VOX_APP_SHELL_SERVED` in `lib/vox-app-shell-switch.ts`: false in prod; no env, no test hook in prod code), so its app is built from a THROWAWAY COPY of the tree with that one literal flipped on. Suite 95 runs ONLY there: without such an app it prints ONE line « app shell: not run (needs --app-shell-base-url) » and is green; given one that does not render the shell, it is RED. With the constant ON in the tree (#750), suite 95 runs against the run's OWN app (no second app; `--app-shell` refuses an ON tree by design): in CI, group `switches` (`scripts/ci/browser-group.sh`), the job's one build, the 300 s ceiling. `--captures` stays local.

`--app-shell --app-shell-port <port6>` (STANDALONE only, opt-in; refused with `--base-url`): after the run's own build, the runner copies this checkout (git's tracked + untracked-not-ignored files, the tree the run's build sees) into `.tmp/browser-run-<pid>/app-shell-tree` with an APFS clone of `node_modules` (Linux: reflink or copy), flips the constant there with the module's own `voxAppShellFlippedOn` (its OFF line found EXACTLY once, else the run stops with a sentence), runs `next build` there (`build-app-shell.log`), then `next start` there on the same throwaway database with prod's switches on `<port6>` (a busy port is refused; `server-app-shell.log`). Under `--engine webkit` it sits behind its OWN TLS front on `<port6>` (the run's per-run cert, `next start` on an internal loopback port, `-H localhost`), so the WebKit sign-in works (the CSP's `upgrade-insecure-requests`, see `--engine webkit`). Suites read its origin as `BROWSER_APP_SHELL_BASE_URL`. At the end it is stopped by its exact PID and the copy removed (only that path); both logs are in the secret scan. A second full build: ~2–4 min on this Mac.

```sh
npm run test:browser -- --port <web> --pg-port <pg> --app-shell --app-shell-port <port6> --only app-shell [--skip-build] [--captures <dir>]
npm run test:browser -- --port <web> --pg-port <pg> --app-shell --app-shell-port <port6> --only app-shell --engine webkit [--skip-build]
```

(`--skip-build` reuses only the run's own `.next`; the copy always builds.)

`--app-shell-base-url http://localhost:<port6>` (with `--base-url` only, opt-in): a SECOND already-started app with the shell ON, on the same `--database-url`, with prod's switches and `SITE_HOSTS=vox=vox.localhost`. Make it from a flipped copy (never flip the literal in a checkout you commit from):

```sh
git worktree add --detach /tmp/app-shell-copy HEAD && cd /tmp/app-shell-copy && cp -cR <checkout>/node_modules .
node -e 'import("./lib/vox-app-shell-switch.ts").then((m) => { const fs = require("fs"); fs.writeFileSync(m.VOX_APP_SHELL_SOURCE, m.voxAppShellFlippedOn(fs.readFileSync(m.VOX_APP_SHELL_SOURCE, "utf8"))); })'
node node_modules/next/dist/bin/next build
SW=$(node -e 'import("./scripts/lib/prod-switches.mjs").then((m) => console.log(Object.entries(m.PROD_SWITCHES).map(([k, v]) => `${k}=${v}`).join(" ")))')
env -i PATH="$PATH" HOME="$HOME" $SW NODE_ENV=production DATABASE_URL=<the run's db> AUTH_SECRET=$(cat <secret-file>) AUTH_TRUST_HOST=true SITE_HOSTS=vox=vox.localhost AUTH_URL=http://localhost:<port6> node node_modules/next/dist/bin/next start -p <port6> &
# then, from the branch: npm run test:browser -- --base-url http://localhost:<web> --database-url <the run's db> --auth-secret-file <secret-file> --app-shell-base-url http://localhost:<port6> --only app-shell
# afterwards: stop that PID, git worktree remove --force /tmp/app-shell-copy
```

(A `--base-url` run is http: WebKit cannot sign in there; use the standalone `--app-shell` for WebKit.)

`--main-base-url http://localhost:<port2>` (with `--base-url` only): a SECOND already-started app built from `origin/main` (its own worktree, `next build` + `next start`), on the SAME `--database-url` (the run seeds the mock accounts there, so they sign in on both). Suites read it as `BROWSER_MAIN_BASE_URL`; suite 91 measures main's behaviour there before judging the branch (section 0). Without it suite 91 prints "main: not measured".

## Rules

- **One browser run per machine.** `mkdir /tmp/aitamara-browser.lock`
  holds the PID + worktree. A second run WAITS and says who holds it; a
  stale lock (its PID dead) is taken over with a line saying so; another
  run is never killed. Released on exit (`scripts/lib/browser-lock.mjs`).
- **No fixed sleeps, no automatic retry.** Every wait is on a condition,
  with a timeout naming what it waited for. A red under load is re-run
  alone, and said. Exception: suite 91's normal-motion settle check needs
  NO re-run-alone rule: it counts the page's scroll WRITES after 300 ms (at
  most one, the landing), which does not depend on the frame cadence.
- **Nothing leaves this machine.** Every request to a non-local host is
  aborted (HTTP of every kind, beacons, WebSockets), service workers are
  blocked, and the browser resolves no non-local host. The presence control
  `00-request-block` plants a fetch, a WebSocket, a beacon and an image and
  must see each blocked, else no flow runs. The scan endpoint is answered
  locally in the flows (no crawl, no extraction).
- **Mock data only (the repo is PUBLIC).** `fixtures/seed.sql`: accounts
  `browser-NN@example.com`, neutral names (`browser-23` has role admin,
  `ACCOUNTS.admin`; `browser-24` and `browser-29` are VOX accounts,
  `users.site = 'vox'`, `ACCOUNTS.vox`: accounts are per site; `browser-29`
  owns ONE mock agent, `connectors` row with an example.com URL, no secret,
  no number, for suite 93's editor captures; `browser-36`, `ACCOUNTS["vox-voice"]`, a vox owner with ONE mock agent, suite 96's); the password is generated at
  seed time, kept in a mode-600 file under `.tmp/` for the run, never
  printed, removed at exit. `scripts/tests/browser-fixtures-guard.test.ts`
  (in `npm test`) refuses anything here that looks like a real phone
  number or a domain other than example.com / example.org / .test /
  localhost.
- **Sign-in through the real sign-in page.**
- **The scan rate limit: handled in the mock data, never in app code.**
  The scan route (`app/api/dashboard/scan-website/route.ts`) counts 5 scans
  per account (user id) and 100 for all accounts per rolling hour
  (`lib/website-scan/scan-limits.ts`) in the shared DB ledger of
  `lib/rate-limit-db.ts`: one `app_settings` row, key
  `rate_limit:website_scan`, value `{"<user id>": [epoch ms, ...]}`. Its
  state is in the run's THROWAWAY database, so the harness handles it there:
  the seed removes the browser accounts' entries from every `rate_limit:*`
  ledger, every flow has its own accounts, and every flow starts with
  `probeScanLimit` (helpers.ts: reads the ledger, asserts each account is
  under the limit). Its presence control in `01-helpers` plants a full
  ledger (per account, then global), sees red, clears it, sees green. No
  test-only branch and no switch that disables the limiter.
  Today's flows never reach that limiter: `stubScan` answers the scan inside
  the browser with a **429 on purpose** (the wizard goes back to its input
  step), so the dialogs in the captures show « too many scans »
  (`WebsiteScan.errorRateLimited`) from the STUB. The scan flows end with
  `assertNoServerScans` (the server's ledger holds 0 scans for their
  accounts). A flow that needs a successful scan needs its own stub.
  Sign-in is the other limited path the flows use: only FAILED sign-ins
  count (`lib/auth/sign-in-limit.ts`), and the flows' sign-ins succeed.

## Suites (in order)

| File | What |
|---|---|
| `00-request-block` | presence control of the request block (always run) |
| `01-helpers` | presence control of every helper's sensor (always run) |
| `10-no-accidental-save` | a pending edit + « Scanner mon site » / the X → 0 PUT, still unsaved (fr × 1280). Then the « Écouter » rate (one load per account, `ACCOUNTS["listen-rate"]`, mock silent samples planted for the run and removed after): an OpenAI account with pace « fast » → the played element's `playbackRate` = the server helper's value (≠ 1, printed) and `preservesPitch` true; a Grok account with pace « fast » → 1. Presence: the rate forced to 1 in-page on the OpenAI account → RED |
| `20-silent-save-block` | invalid Learn address + an edit → saved; invalid sheet e-mail → the dock says why + focus |
| `30-scan-x` | the X on top at its centre, a real click closes (fr/en/he × 1280/390) |
| `40-save-bar-390` | « Scanner mon site » + its note not covered by the dock; the dock's Save clickable (fr/en/he × 390) |
| `50-glow-controls` | every modal that opens today (login notice, campaigns upsell): its close control on top at its centre + a real click closes; the live-test call button on top (fr × 1280/390) |
| `60-scan-dialog-a11y` | the scan dialog: named, focus in on open, 10 Tab + 10 Shift+Tab stay inside, Escape / the X close and focus returns to « Apprendre » (fr/he × 1280) |
| `70-url-field-focus` | the URL fields (« Apprendre », the scan dialog's) show exactly ONE focus frame (fr/he × 390) |
| `80-session-renewal` | active: 55 min after sign-in a page load re-issues the cookie (exp → now + 1 h); 85 min after (25 min past the original expiry) a key press's ping re-issues it again, still signed in. Idle: 59 min → signed in (control); 61 min, cookie still sent → sign-in page, nothing renewed |
| `90-focus-visible` | at 390 (fr/he), on every my-agent tile, no control reached by Tab sits under the floating save dock (`--save-dock-h` follows the dock's real height, also with the long « Rien n'a été enregistré… » message; presence: without the scroll padding a control IS covered; (c) the opened panel, found by its own `data-tile-panel`, lands at ONE place with the 4 CSS variants, one load each; presence: a planted late scroll is RED). And every focusable element of the public landing, sign-in and sign-up (signed out, keys `public: …`) and of the main tenant pages (reception, my-agent + its 6 tenant tiles, calls, clients, billing, settings), in FULL in fr and as an RTL SUBSET in he (tenant: persona, business, notifs tiles; public: the landing; see « RTL subset » below), reached by real Tab presses, shows a focus sign of ≥ 3:1 against its own surface (pixels focused vs blurred, `focus-measure.ts`); failures not in `focus-visible-known-failures.ts` → red, that list only shrinks. Presence, probes on a white card and the scan dialog's violet header: the old pink outline on violet FAILS; the two-tone fallback (teal outline + white band) PASSES on both, also with `shadow-sm` (the band survives a Tailwind shadow); with a non-Tailwind box-shadow the band is lost: PASSES on white (teal), FAILS on violet (the named "teal only" degradation); `focus-visible:focus-ring` on violet PASSES (fr/he × 1280) |
| `91-tile-open` | the panel found by its own id (`data-tile-panel`): every tile of « Mon agent » opened 2× from 2 different open tiles (real clicks): the heading 0–24 px under the sticky header from the first frame after the click, the same place every time; a click on the already-open tile closes it; a 500 ms trace; an in-place open moves nothing (scrollY unchanged); COLD loads of `?tile=<x>` in the band (2 per tile at 390, 1 at 1280); a warm open makes ONE scroll write and leaves no listener; normal motion: AT MOST ONE page scroll write after 300 ms, and it IS the landing (on the final scrollY within 0.5 px, nothing after it; landing by the 400 ms ceiling). Presence controls: the two-writer open, a late jump, a twitch, an extra writer, a leaked listener, the old late-landing animation are RED (fr/he × 390/1280). THE GRID HOLDS STILL (section 4, no extra load: read on section 2's loads, fr/he × 390 plain + `?tile=persona`, fr 1280 `?tile=persona`): the tile grid's document top from first paint until it and the hint held still 1 s (cap 3 s) and settled, Δ ≤ 1 px; presence: a late +4 px move of the grid is RED (fr 390; a 20 px margin collapsing with the 16 px above). With `--main-base-url` (section 0): main's fr 390 `?tile=persona` must show the 20 px shift (`main: Δ N px`, else "the cause is elsewhere"); the branch prints `branch: Δ N px` |
| `92-switches` | every switch is the one Switch (`components/bricks/Switch.tsx`): on every tenant page that shows one (my-agent voice / persona / tools / notifs tiles, the business tile's centre drawer, settings, clients), every switch reached by real Tab presses shows a focus sign of >= 3:1 on its own surface (`focus-measure.ts`), Space flips aria-checked (Enter too on each page's first), and makes the request main made (a form switch: none, the dock says « unsaved »; settings / clients: their PUT / POST with the new state); one voice switch per locale saved on then off through the dock: the same writes, a boolean flipped (`switch-save-diff.ts`). Presence, on the notifs tile's first switch: the old cyan ring (48ff984) FAILS (the BEFORE number), no focus sign FAILS, the switch as shipped PASSES with the teal ring + white band (the AFTER number). Not reachable here: the wow demo (admin), agent-editor (premium / admin), ConnectorsList (CLIENT_AGENT unset). Every day of the centre drawer, focused by Tab, clear of its sticky header / footer (presence: its scroll-padding removed → the last day under the footer). At fr / he 390, every time input of the centre drawer fits its value: text (canvas, its computed font) + 28 px clock icon + 24 px headroom ≤ its content box (VP 15/12, « 09:0 »; presence on fr 390: a planted 60 px width → RED). Trimmed (the #632 way): fr 390 in full (Space + Enter, back again, the requests, the voice save); fr 1280, he 1280, he 390 in one pass (focus sign + one Space flip); presence on fr 390 + he 1280; `timing: switches · …` lines |
| `93-public-landing` | under emulated reduced motion: (a) 4 public pages SETTLE within 6 s (no running animation, no script style / class write for 1 s): the reception landing /fr + /he, sign-in /fr/login, and the vox home /fr on `vox.localhost` (NOT walked: vox fonctionnement, aide, connexion: one shared vox layout and the vox home's own motion components, no PlanCard or other looping component: they add nothing); presence: a planted infinite Web Animation and a planted rAF style loop are RED; (b) the landing scrolled top to bottom makes 0 non-local requests and its 3 industry photos load from the app's origin; presence: a planted remote image is seen; (c) the nav wordmark VISIBLE as a graphic object (a logotype, WCAG 1.4.3 exempt): >= 3:1 against what is behind it (5th percentile of its surface pixels), on the hero and after scrolling (fr × 390 + 1280, he × 390); presence: the white wordmark forced after the scroll is RED; (d) after a Tab-driven scroll to the live demo (fr + he 390), the time the white wordmark sits over light content under a transparent bar, per frame, printed in ms; presence: that state planted 200 ms is counted; (e) signed in as the vox account on `vox.localhost` (fr × 390, one wizard load): « Documentation » → /fr/aide in the account nav, « Besoin d'aide » → /fr/aide/demarrer, the address « i » opens on real Tab focus and on a click (pinned when the mouse leaves), Escape closes it with focus back on it, a press outside closes it, the open note stays inside 390 with no horizontal scroll; presence: a planted hover-only « i » and a planted dead clone are RED; capture `vp390-fr-vox-wizard-infotip` |
| `94-modal-trap` | the modals on `lib/use-modal-dialog.ts`, on the run's engine, the trap loops with a PLAIN Tab on every engine (the trap must win Safari's default Tab; Option-Tab / `TAB_KEY` is for page Tab-order checks only): the sign-in « already registered » notice (fr × 1280, `/fr/login?notice=exists`, every run), the dashboard's mobile menu (fr × 390, signed in as the customer `ACCOUNTS["modal-trap"]`, every run: named by aria-label, its « Menu » button inert under the overlay while open), then ONE admin session and ONE page load, fr × 390, every run (`ACCOUNTS.admin` on `/admin/users/<browser-33>/my-agent?tile=business`): the Business tile's centre drawer and service modal (b3: empty rows Escape drops, nothing saved) and the layout's persona-reset and company-sheet-clear confirmations (b3: opened and cancelled, no reset POST); the reception gate's deferred variant (f) (fr + he × 390, its body matching its links) and, on the support-contact app only (`--support-contact-port` / `--support-contact-base-url`), (g) the same gate WITH its support button (the with-contact body, ONE `Support.waLabel` link to `wa.me/<mock>`, no plan card / pay button / pill; presence: a planted plan price RED; captures `vp390-<l>-trial-deferred-gate-contact`); and, with `--plan-checkout-base-url` only, the billing payment dialog (fr × 1280, create-payment answered in-page). Each: named + aria-modal, focus on its first control on open, 10 Tab + 10 Shift+Tab inside, the page behind `inert` while open and live after, Escape closes, focus back on the trigger. Presence: the same sensors read the page live / focus outside before. One capture (--captures): the first control's focus ring; `timing: modal-trap · …` lines |
| `95-app-shell` | the vox app shell (#725, behind its code constant), as a vox customer (`ACCOUNTS["app-shell"]`: browser-34 with one mock agent, browser-35 none). Runs on the shell-ON app: the run's own app when the constant is ON in the tree (CI group `switches`), else only a flipped copy (standalone `--app-shell`, or `--app-shell-base-url`); without one ONE line « app shell: not run … », green; that app without the shell: RED. There, fr: (a) 1280: one named `<nav>`, the skip link first and landing in the shell's `<main>`, `aria-current` on ONE item (« Mes agents », then the open agent's row) with a visible bar + weight (presence: bar planted away RED), « Documentation » in its own list >= 24 px below the destinations, the trial line not clipped (presence: 40 px nowrap RED), the e-mail's title = the full address; (b) collapsed: every rail control named from its content (presence: labels display:none RED), its label shown as tooltip on keyboard focus and hover, the state survives a reload; 932 × 430 expanded + collapsed: « Se déconnecter » reachable by a wheel over the rail (presence: overflow:hidden RED); (d) each agent row names its state (presence: the word display:none RED); 1280, browser-35: the rail re-reads after each agent write with no reload — the wizard's real create → the new row, a rename → its name (presence: the shell's server actions aborted → the old name stays, RED), « Agent activé » off → the mark `off`, the delete → the row gone; « English » in the account block → the same page under /en (ONE `<nav>`); 390: the drawer from « Menu », 10 plain Tab + 10 plain Shift+Tab inside (WebKit: also Option-Tab), Escape, focus back on « Menu »; on the 6 shell pages no horizontal scroll and the Linux-font width check (every button / select / pill keeps `SHELL_FIT_HEADROOM` = 24 px to spare; presence on « Menu »: a box 10 px over its content RED, 30 px over GREEN). `--captures` only: (c) 1280 × 720 with 5 long-named agents (4 seeded by psql, deleted after): « Appels » in view, the sub-list holds all 5 and scrolls inside itself, not the rail, the open last row in view (presence: the cap planted away RED); captures fr + en × 390 + 1280 of every shell page, the wizard, the drawer, the collapsed rail, 932 × 430. `timing: app-shell · …` lines. Merge rule (after #740 lands, its path → pass mapping): a change to `components/vox/AppShell.tsx`, `BodyChrome.tsx`, `body-frame.tsx`, `app-shell-switch.ts`, `app/vox-site/[locale]/compte/shell-source.ts`, `compte/layout.tsx` or the `.vx-app` sections of `app/vox-site/vox.css` requires THIS suite's pass before merge |
| `96-vox-voice` | the vox agent page's « Voix et style » = the ONE voice module, as the vox OWNER (`ACCOUNTS["vox-voice"]`, browser-36; prod's switches: VOX_MIC_TEST=on → the mic card shows, never clicked, 0 requests to the mic route), fr, ONE sign-in, ONE page (1280, then resized to 390 and reloaded): (1) `[data-voice-site="vox"] [data-voice-module]`, a card's text / background = the resolved `--vx-on-surface` / `--vx-surface-raised` (presence: reception's values, read from its theme CSS, differ); no preset chips, no developer section, no admin fields (presence: a planted element counted by the same selectors); (2) the cards' radiogroup: ONE Tab stop (presence: tabindex planted on every card → more stops), ArrowRight / ArrowDown / Space move aria-checked; (3) the ONE save bar by the page's requests: nothing edited → disabled; a name edit with the voice untouched → the agent PATCH and 0 requests to `/api/vox/connectors/:id/voice` (presence: the keyboard voice edit → that PATCH, profile = only `voiceId`, no agent PATCH); name + voice_config put back after; (4) « Écouter » (mock 6 s silent samples planted, removed after; a play/pause hook): ONE live audio, another card's releases the first (presence: a planted 2nd audio → 2); (5) 390: no horizontal scroll, `fitCheck` on the module, the test card UNDER the panel (presence: at 1280 it is beside). `--captures`: `vox-voice-1280-fr.png`, `vox-voice-390-fr.png`. ~15 s, in the default run; CI group `switches`. `timing: vox-voice · …` lines |

No flow is deferred. A deferral (`deferred: "<reason>"` in
`scripts/lib/browser-verdict.mjs` `FLOWS`) is printed as DEFERRED in every
run.

### The clock jump of `80-session-renewal` (no app code)

The session is an Auth.js JWT (`auth.ts`: `strategy: "jwt"`, `maxAge` 1 h).
The server decides only from the token's own `exp` against its clock, and
re-issues it with `exp = now + 1 h` on every accepted read that can reach
the browser (a full page load: `proxy.ts` → `lib/auth/session-renewal.ts`;
IdleWatcher's activity ping: `lib/auth/session-keepalive.ts`). So "N minutes
pass" = the token ageing by N minutes: the suite decrypts its OWN mock
session's cookie with the run's throwaway `AUTH_SECRET`, re-issues the same
claims with `exp` N minutes earlier, and puts it back in the browser. The
app, its clock and its env are untouched (no fake clock in the server, no
test-only branch). The runner hands the secret to the suites only inside
the mode-600 accounts file under `.tmp/` (removed at exit), never in an
argument, an env var or a log. The ping's 10-minute throttle runs on the
browser's clock: `page.clock.fastForward`.

**No silent skip.** A suite passes only if it exits 0 AND ran at least one
check (`ok()`); exit 0 with no check, or no report, is a FAILURE. A VP flow
with no suite and no deferral stops the run before it starts.

A new suite: `NN-<name>.browser.test.ts` (NN sets the order; `0x` = a
presence control, always run), body inside `runSuite(...)`, its own
accounts in `ACCOUNTS` (`helpers.ts`), and a presence control for any
absence it asserts.
