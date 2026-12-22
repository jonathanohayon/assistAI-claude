# Connector number purchase: what the code does (before a real purchase test)

Sections 0-2 and 4-5 were read from the code at 3126210a; their line
numbers may have drifted. Section 3 (failures) was refreshed against the
current code: the `unknown` status, the 20-s purchase timeout, the trunk add
and reconcile trunk-removal timeouts, the release retry and the
trunk-removal event. "Not verifiable from
the code" is marked as such: it needs the Twilio console or Railway.

## 0. The setup for ONE real purchase

- `CONNECTOR_NUMBERS=admin` (real Twilio + LiveKit for an ADMIN session only;
  every other session gets 404 `connector_numbers_off`):
  `lib/connectors/numbers-switch.ts:18-28`.
- `CONNECTORS_WRITE=admin` or `on` (checked second): `lib/connectors/numbers-gate.ts:24-28`.
- Do the test from an **admin-role account, on its own account** (not
  `?asUserId` on a tenant). Reasons: the `admin` mode needs an admin session; an
  admin account is never blocked by the daily cap (`lib/connectors/numbers.ts:321`);
  and an admin account's FIRST connector stays deletable, so the release
  path in section 4 works (`lib/connectors/deletable.ts:31-33`). On a
  non-admin trialing account the first connector is LOCKED and the DELETE
  answers 409 `first_connector_active` (`lib/connectors/write.ts:620`).
- Prod needs `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_TRUNK_SID`
  (`lib/twilio-numbers.ts:12-21`, `:95-98`) and `LIVEKIT_URL`,
  `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (+ optional `LIVEKIT_INBOUND_TRUNK_SID`)
  (`lib/livekit-sip.ts:14-22`, `:29-67`).

## 1. The exact sequence (wizard → HTTP → Twilio / LiveKit)

The wizard is `components/vox/AgentWizard.tsx` driving
`lib/connectors/client/wizard-store.ts`; its requests are
`lib/connectors/client/wizard-requests.ts`.

| # | Wizard action | HTTP call | Server side (in order) | Outside calls |
|---|---|---|---|---|
| 1 | Step 1 "Continuer" | `POST /api/dashboard/connectors` `{name,url,mode,voiceConfig?}`, NO number (`wizard-requests.ts:163-165`) | `createConnector` (`lib/connectors/write.ts:414`): connect owned (`:418`), the agent URL checked (`:420`), refusals, then `voxCheck` on the create's numbers (`:432`) | **DNS lookup of the agent's host** (`lib/net/safe-url.ts:58-61`). tamaravox: **none** for a numberless create (`voxCheck([])` makes no call, `write.ts:378-382`) |
| 2 | Step 2 "Tester" | `POST /api/dashboard/connectors/{id}/test` | `testConnector` (`write.ts:666`) → `runClientAgentTest` (`write.ts:701`) | **One HTTPS POST to the customer's agent** (`lib/tools/client-agent-test.ts:175`, `safe-url.ts:317-340`). Not required to continue (`wizard-store.ts:300`) |
| 3 | Step 2 → 3, and each "En voir un autre" | `GET /api/dashboard/connectors/numbers/propose?country=IL[&exclude=…]` (`wizard-requests.ts:190-194`, `wizard-store.ts:212-219`, `:301-305`) | gate (`numbers-gate.ts:16-30`) → `proposeNumber` (`numbers.ts:131-173`): account, rate limit 60 / 10 min (`numbers.ts:111`), search, keep `+972…` numbers not already in `phone_numbers` | **Twilio `GET /2010-04-01/Accounts/{AC}/AvailablePhoneNumbers/IL/Local.json?PageSize=20&VoiceEnabled=true`** (`numbers.ts:109,148`; `lib/phone/twilio-provider.ts:14-16`; `lib/twilio-numbers.ts:44-52`). SEARCH ONLY |
| 4 | "Prendre ce numéro" | `POST /api/dashboard/connectors/numbers/claim` `{connectorId, e164, country:"IL", idempotencyKey}` (key = `crypto.randomUUID()`, reused on retry: `wizard-store.ts:183`, `:226-235`) | `parseClaim` → `claimNumber` (`numbers.ts:263-416`): key replay (`:265-266`), rate limit 10 / h (`:112`, `:267`), then ONE transaction under the account lock: site, key again, account status, connector, in-flight claim, slots, `number_taken`, the daily cap, then the claim row `pending` (`:280-340`) | see 4a-4c |
| 4a | | | `provisionNumber` step 1 (`lib/phone/provision.ts:33`) | **Twilio `POST …/IncomingPhoneNumbers.json`** form `PhoneNumber=<e164>`, `TrunkSid=$TWILIO_TRUNK_SID`, `VoiceMethod=POST`, `FriendlyName=connector claim <claimId>` (`twilio-numbers.ts:100-115`; `numbers.ts:356`) |
| 4b | | | step 2, the LiveKit allow-list (`provision.ts:39`) | **LiveKit `POST /twirp/livekit.SIP/ListSIPInboundTrunk`** (once to resolve the trunk, cached per process, `livekit-sip.ts:29-36`; once more to read its numbers, `:81`), then **`POST /twirp/livekit.SIP/UpdateSIPInboundTrunk`** `numbers.add=[e164]` (`:88-90`), skipped if already listed (`:86`) |
| 4c | | | step 3, ONE DB transaction (`numbers.ts:359-376`): `phone_numbers` row (label "Agent", twilio_sid, country IL), the claim `active`, `connectors.phone_number_id` | none |
| 4d | | → **201** `{phoneNumberId, e164, connectorId, connector, page}` | event `connector_number_claimed` (`numbers.ts:403-409`) + admin alert "Connector number purchased" (`:410-414`) | the alert's e-mail / WhatsApp (`lib/alerts.ts`) |

A `409 claim_in_progress` is retried by the wizard up to 3 times with the
SAME key (`wizard-store.ts:231-235`).

## 2. What is bought, and the price

- **Country**: IL for every account, the one written exception to the country
  rule (`ALWAYS_OPEN_COUNTRY`, `lib/connectors/number-country-rule.ts`). Other
  countries, vox accounts only, once `WORLD_NUMBERS_OPEN` (`numbers-switch.ts`)
  is true: open when a voice number exists, needs no address and no document,
  and costs at most $6 a month. The hourly cron reads the supplier once a day
  and logs ONE line, `number_countries_read` (open codes, and closed ones by
  reason: documents, price, unavailable); the purchase asks the supplier again.
  Closed → 400 `country_unavailable`.
- **Type**: Twilio **Local** (`…/AvailablePhoneNumbers/IL/Local.json`,
  `twilio-numbers.ts:51`), voice-enabled (`VoiceEnabled=true`). Not mobile, not
  toll-free.
- **Twilio params**: `TrunkSid` (the Elastic SIP trunk, `TWILIO_TRUNK_SID`),
  `VoiceMethod=POST`, `FriendlyName`. **No `VoiceUrl`**: voice routing is the
  trunk's (Origination URI → LiveKit). **No `AddressSid` / `BundleSid`**
  (`twilio-numbers.ts:100-105`). Not verifiable from the code: whether
  Twilio requires an Israeli regulatory bundle or address for this account. If
  it does, the purchase answers an error, the claim fails at the
  `purchase` stage, and nothing is bought (section 3, case A). The onboarding
  route sends exactly the same call (`twilio-provider.ts:18`).
- **Price**: read once a day with the list of countries. The purchase alert
  says it ("not known" for Israel until the first list), no screen does; the
  search and the purchase calls themselves read none. The "price" customers
  see for an extra connector is OUR
  catalogue price for an extra connector, display only
  (`lib/connectors/price.ts:1-13`). **Check the monthly price in the Twilio
  console (the number's page or Pricing → Phone Numbers → Israel → Local)
  before the click.**

## 3. Failure half-way

The path: `claimNumber` (`lib/connectors/numbers.ts`) → `provisionNumber`
(`lib/phone/provision.ts`): the Twilio purchase, the LiveKit trunk add, then
ONE DB transaction (the `phone_numbers` row, the claim `active`, the
connector numbered). The claim row is `pending` from just before the
purchase.

**Timeouts.**
- The Twilio purchase: **20 s** (`TWILIO_PURCHASE_TIMEOUT_MS`,
  `lib/twilio-numbers.ts:10`). A timeout, a network error, a 5xx, an
  unreadable answer or an answer without SID / number is an UNKNOWN outcome
  (`PurchaseUnknownError`, `twilio-numbers.ts:133-146`): the number MAY be
  bought.
- The LiveKit trunk removal, in the claim's rollback (case C) and in the
  cron's reconcile: **15 s** (`TRUNK_REMOVE_TIMEOUT_MS`,
  `lib/phone/provision.ts`): a hung LiveKit no longer holds the claim or
  stalls the cron run; the release still runs.
- The LiveKit trunk add (claim only): **15 s** (`TRUNK_ADD_TIMEOUT_MS`,
  `lib/phone/provision.ts:50`). LiveKit's admin calls normally answer in
  well under a second; the add follows the purchase in the same request, so
  the claim answers within about 20 s + 15 s even when both providers hang.
  A late completion of a timed-out add is ignored (nothing is persisted
  after it). The onboarding route has no trunk bound (unchanged).

**The `unknown` status.** A claim whose purchase may have happened without
our record of it. It counts against the daily cap and the account's
entitlement. The customer sees `409 claim_in_progress`. From 5 minutes after
the claim was created (`UNKNOWN_SETTLE_AFTER_MS`, `numbers.ts:502`), the cron
looks the number up at Twilio by its friendly name `connector claim
<claimId>` (`reconcileUnknownClaim`, `numbers.ts:564`) and:
- nothing found → `failed` + event `connector_number_unknown_nothing` +
  a warning alert `connector_number_reconciled:<claimId>`;
- found and still attachable (the account active / trialing or admin, the
  connector its own, live and numberless, the number on no other row) → the
  trunk add (idempotent), the row, the claim `active`, the connector numbered
  + event `connector_number_unknown_attached` + a CRITICAL alert;
- found but not attachable → trunk removal (best effort, bounded at **15 s**,
  `TRUNK_REMOVE_TIMEOUT_MS`), Twilio release, `failed` with its SID + event
  `connector_number_unknown_released` + a CRITICAL alert (a failed release →
  the release retry below). A trunk removal that fails or times out logs ONE
  admin-only `connector_number_trunk_remove_failed` `{where: "reconcile",
  reason}` (reason `timeout` for the bound; never the number) and the
  reconcile carries on: the release still runs. Check: remove the number by
  hand from the inbound trunk's allowed numbers in LiveKit (nothing retries
  that removal);
- the lookup failing → stays `unknown` (event
  `connector_number_lookup_failed`), retried at the next run.

**When the cron runs.** `GET /api/cron/connector-numbers` (header
`x-internal-secret`, `app/api/cron/connector-numbers/route.ts`) runs
**hourly at :20** (Railway schedule `20 * * * *`): anything "settled by the
cron" below is settled at the next :20, **up to an hour later**. It runs
whatever `CONNECTOR_NUMBERS` says (it only ever settles or releases).

| Failure | DB | Twilio | LiveKit trunk | Events / alerts | What to check |
|---|---|---|---|---|---|
| **A.** Twilio answers a clear 4xx | claim `failed`, no SID; no `phone_numbers` row | nothing bought | unchanged | `connector_number_purchase_failed` (error); alert `number_purchase_refused:<country>` (warning, at most one an hour, with the supplier's code); API `502 purchase_failed` | the error in the event (often an IL regulatory bundle / address) |
| **A'.** Purchase timeout (20 s), network error, 5xx, unreadable answer | claim `unknown` | MAYBE bought | unchanged until settled | `connector_number_purchase_unknown` (admin); API `409 claim_in_progress`; then the cron (≥ 5 min, next :20): `_unknown_attached` / `_unknown_released` / `_unknown_nothing` + alert `connector_number_reconciled:<claimId>` (critical if bought) | the cron ran; claims still in `unknown` |
| **A''.** Twilio OK, the trunk add hangs past 15 s | claim `unknown` (only from `pending`); no row | BOUGHT, kept for now | unknown (the late add may land) | `connector_number_trunk_add_timeout` (admin); API `409 claim_in_progress`; then settled as A' (the reconcile re-adds it to the trunk, or removes + releases it) | as A' |
| **B.** Twilio OK, the trunk add fails | claim `failed` WITH the SID; `released_at` set only if the release worked | released INLINE | not added | `connector_number_rollback` `{released}`; API `502 purchase_failed` | `released` in the event |
| **C.** Twilio + trunk OK, the DB transaction fails (or the connector was deleted / numbered meanwhile) | rolled back; claim `failed` with the SID | released inline | removed (best effort, bounded at **15 s**, `TRUNK_REMOVE_TIMEOUT_MS`) | as B. If the trunk **removal** fails or times out (reason `timeout`): ONE `connector_number_trunk_remove_failed` (admin-only, `{claimId, connectorId, provider, where: "claim", reason}`: a reason class, never the number); the release still happens | as B; on `trunk_remove_failed`: the number may still be on the inbound trunk's allowed numbers: remove it by hand in LiveKit (nothing retries a trunk removal once the release worked) |
| **B / C with a FAILED inline release** | claim `failed` + SID + `released_at` NULL | STILL BILLED → the cron retries the release every run (`retryFailedRelease`, `lib/connectors/number-claims.ts:364`) | removed by the retry | first a warning alert `connector_number_release_failed:<claimId>`; `connector_number_release_failed` per failed retry; after **6** failed attempts (`RELEASE_ATTEMPTS_BEFORE_CRITICAL`, `number-claims.ts:143`) a CRITICAL `connector_number_release_stuck:<claimId>`; success → `connector_number_released` + `released_at` | if critical: release it by hand in the Twilio console |
| **D.** The process dies between the purchase and the DB step | claim stays `pending`; after **1 h** (`PENDING_STALE_AFTER_MS`, `number-claims.ts:56`) the cron settles it: a row exists → `active`, else → `unknown` → A' | via A' | via A' | `connector_number_pending_settled` / `connector_number_pending_unknown` (admin) | claims `pending` for more than 1 h; the cron |

Since the trunk add is bounded, a hung LiveKit no longer leaves a claim in
`pending` (A''); D is left to a crash or a redeploy mid-request.

**Success:** `connector_number_claimed` + the admin alert "Connector number
purchased".

## 4. Where to read the result, and how to release it

**Read:**
- The wizard's step 3: the number it shows once claimed (`wizard-store.ts:236`).
  Then the vox agents list `/compte/agents` (the card with its number).
- Admin: `/admin` users table, the account's "numbers" cell (its `phone_numbers`
  rows; this one is labelled "Agent", `numbers.ts:365`).
- Events (the account's logs, `/admin/users/<id>/logs`): `connector_number_claimed`
  `{claimId, connectorId, phoneNumberId, provider:"twilio", country}`; on failure
  `connector_number_purchase_failed` / `connector_number_rollback`; on release
  `connector_deleted` + `connector_number_released` (or `connector_number_release_failed`).
- Admin alert "Connector number purchased" (masked number, count / cap):
  severity `info`, so it is NOT sent during quiet hours
  (`number-cap.ts:107-123`, `lib/monitoring-rules.ts:4`).
- Twilio console: Phone Numbers → Active numbers, friendly name
  `connector claim <claimId>`; the Elastic SIP trunk (`TWILIO_TRUNK_SID`) →
  Numbers. LiveKit: the inbound trunk's allowed numbers.
- DB: `connector_number_claims` (status `active`, `twilio_sid`, `connector_id`).

**Release after the test** (the only right way): **delete the connector**
(vox agent page, or `DELETE /api/dashboard/connectors/{id}`).
`deleteConnector` (`write.ts:595-649`): soft delete + claim → `releasing` in
one transaction (`write.ts:627`, `number-claims.ts:114-122`), then after the
commit `releaseClaim` (`number-claims.ts:146-192`): Twilio
`DELETE …/IncomingPhoneNumbers/{PN}.json` (404 tolerated,
`twilio-numbers.ts:136-148`), LiveKit `numbers.remove` (`livekit-sip.ts:97-105`),
the `phone_numbers` row deleted, claim `released`. The answer says
`numberKept: false, numberRelease: "released"` (or `"pending"`: the release
failed, one alert, the cron retries `releasing` claims hourly, at :20).
Release works whatever `CONNECTOR_NUMBERS` says (`numbers-switch.ts:12-14`).
Check the Twilio console afterwards: the number must be gone.

⚠️ **Do NOT release with the admin table's number delete**
(`DELETE /api/admin/numbers?id=`): it deletes the `phone_numbers` row ONLY,
no Twilio and no LiveKit call. The foreign keys then set the claim's and the
connector's `phone_number_id` to NULL; the cron marks such a claim
`releasing` and releases it at Twilio (confirmed there, never on trust), so
the number is released only at the next cron run (:20), not at the click.

## 5. Guards, and is a purchase gated by payment?

- `CONNECTOR_NUMBERS`: `off` (default, also any unknown value) / `dry` (fake
  provider, +1555 numbers, zero Twilio / LiveKit; the real provider module is
  not even imported: `lib/connectors/numbers-provider.ts:8-11`) / `admin`
  (real path, admin sessions only) / `on` (real path, every account)
  (`numbers-switch.ts:2-28`). **Use `admin` for the test.** Setting it to
  `off` stops every purchase at once; a release is never blocked.
- `CONNECTORS_WRITE`: `off` / `admin` / `on`, checked after `CONNECTOR_NUMBERS`
  (`write-switch.ts:11-19`, `numbers-gate.ts:26-28`).
- Daily cap: `CONNECTOR_NUMBER_DAILY_CAP`, default **5**, invalid → 5
  (`number-cap.ts:36`, `:46-55`). Rolling 24 h, ALL accounts, counted under an
  advisory lock (`number-cap.ts:71-81`). It counts pending / active /
  unknown / releasing / released, and failed WITH a SID (`number-cap.ts:44`).
  At the cap → 409 `daily_purchase_cap` + one `critical` alert a day
  (`numbers.ts:320-324`, `:343`). **An admin account is counted but never
  blocked** (`numbers.ts:321`).
- Idempotency: a client UUID per (attempt, connector, number)
  (`wizard-store.ts:226`). The same key again → the same result, no second
  purchase (`numbers.ts:236-242`, `:265-266`, re-checked under the lock
  `:289-290`, `:348`); the same key for another connector → 409
  `idempotency_conflict`.
- Rate limits: claim 10 / h per account, 200 / h overall; propose 60 / 10 min
  (`numbers.ts:111-112`).
- Verified e-mail: the claim is a POST, so an unverified session gets 403
  `email_unverified` (`numbers-gate.ts:21`, `lib/api/auth-guards.ts:122-134`).
  The propose (a GET) is not write-gated.

**Payment: NO.** Nothing in the claim reads a payment, an order or a paid
plan. What it checks about the account:
- `subscription_status` is `active` or `trialing`, or the account is an admin
  (`numbers.ts:291-293`). **A new sign-up is `trialing` by default**
  (`lib/db/schema.ts:42`), with no payment. `trial_paused` / expired /
  canceled → 409 `account_inactive`.
- Not a leads account (`numbers.ts:288`).
- The connector must exist, and creating one needs the connect product
  (`write.ts:418`, `ownsConnect`; a trialing vox account with `CLIENT_AGENT`
  open has it).
- Slots: in trial **1** connector (`lib/connectors/limits.ts:23`,
  `entitlement.ts:59-60`), so **one number per trial account**; a paid account
  gets its first included and extras are refused (409
  `extra_number_unavailable`, `numbers.ts:312-314`).

So with `CONNECTOR_NUMBERS=on`, **any verified, trialing vox account can buy
ONE real number without paying**, limited only by the global cap of 5 per 24 h
across all accounts. A trial account cannot churn numbers by delete + claim:
its first connector is locked from deletion (`deletable.ts:31-33`). When the
trial account is deleted, its numbers are released at Twilio through
`lib/release-user.ts:43-63`.
