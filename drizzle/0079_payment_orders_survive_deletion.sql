-- A DELETED ACCOUNT KEEPS ITS PAYMENT RECORD. payment_orders.user_id was
-- ON DELETE CASCADE (0018): deleting an account (lib/release-user.ts
-- fullyDeleteUser) erased what the customer paid (amount, currency, status,
-- HYP transaction id, plan / period, dates). Now ON DELETE SET NULL: the
-- order row stays with user_id NULL. Its one personal column, raw_response
-- (the provider's VERIFY payload: card digits, payer name), is set NULL by
-- fullyDeleteUser in the same transaction, before the users row goes.
-- Schema only, no data step: DROP NOT NULL rewrites no row; the FK is
-- dropped and re-added under its own name (re-adding validates the existing
-- rows, which already match users). Idempotent: DROP NOT NULL on a nullable
-- column is a no-op, DROP CONSTRAINT IF EXISTS, then ADD inside a DO block.
ALTER TABLE "payment_orders" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_orders" DROP CONSTRAINT IF EXISTS "payment_orders_user_id_users_id_fk";--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
