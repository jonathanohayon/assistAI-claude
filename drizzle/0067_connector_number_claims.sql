CREATE TABLE IF NOT EXISTS "connector_number_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"site" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"e164" text NOT NULL,
	"country_code" text NOT NULL,
	"provider" text NOT NULL,
	"twilio_sid" text DEFAULT '' NOT NULL,
	"phone_number_id" uuid,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "connector_number_claims_user_key_unique" UNIQUE("user_id","idempotency_key"),
	CONSTRAINT "connector_number_claims_site_check" CHECK ("connector_number_claims"."site" IN ('reception', 'leads', 'vox')),
	CONSTRAINT "connector_number_claims_provider_check" CHECK ("connector_number_claims"."provider" IN ('twilio', 'dry')),
	CONSTRAINT "connector_number_claims_status_check" CHECK ("connector_number_claims"."status" IN ('pending', 'active', 'releasing', 'released', 'failed'))
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "connector_number_claims" ADD CONSTRAINT "connector_number_claims_phone_number_id_phone_numbers_id_fk" FOREIGN KEY ("phone_number_id") REFERENCES "public"."phone_numbers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "connector_number_claims_status_idx" ON "connector_number_claims" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "connector_number_claims_phone_number_id_idx" ON "connector_number_claims" USING btree ("phone_number_id");
