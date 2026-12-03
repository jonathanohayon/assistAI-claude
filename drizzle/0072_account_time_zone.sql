-- G2: the account time zone (IANA name). NULL = Asia/Jerusalem at read time
-- (lib/account-timezone.ts). Add-only, no data step.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "time_zone" text;