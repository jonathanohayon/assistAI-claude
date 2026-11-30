# G1c: session-config diff (mock seed account a: one place "Centre A")

Source: scripts/config-bytes-snapshot.ts (41 cases) on one seeded throwaway Postgres
(scripts/fixtures/mission-m2a-seed.sql), origin/main e40b818 vs feat/g1-booking-hours.

- BOOKING_HOURS unset: main vs branch BYTE-IDENTICAL (41/41, md5 48272001d3a3015702a092817ebe6567 both).
- BOOKING_HOURS=admin, no admin account: byte-identical to unset.
- BOOKING_HOURS=on (or a = admin + admin): exactly 5 changed leaves, all `calendarPlaces` ADDED on
  account a's inbound cases (config phone/web a, session phone/web/call_me a). b (no place),
  c (empty list), campaigns, outbound tests, previews: unchanged.
- Served between `ordersEnabled` / clientAgent fields and `updatedAt`. `business` unchanged.

## session phone a: before / after

Before (main, or the switch unset): key ABSENT.

After:
```json
{
  "calendarPlaces": [
    {
      "id": "c1",
      "name": "Centre A",
      "hours": {
        "mon": {
          "open": true,
          "openTime": "09:00",
          "closeTime": "18:00"
        },
        "tue": {
          "open": false,
          "openTime": "09:00",
          "closeTime": "18:00"
        },
        "wed": {
          "open": true,
          "openTime": "10:00",
          "closeTime": "14:00"
        },
        "thu": {
          "open": true,
          "openTime": "09:00",
          "closeTime": "18:00"
        },
        "fri": {
          "open": true,
          "openTime": "09:00",
          "closeTime": "13:00"
        },
        "sat": {
          "open": false,
          "openTime": "09:00",
          "closeTime": "18:00"
        },
        "sun": {
          "open": true,
          "openTime": "09:00",
          "closeTime": "18:00"
        }
      }
    }
  ]
}
```
No address, no e-mail. A place with invalid hours would be served with `"hours": null` (+ one admin alert per account per day).
