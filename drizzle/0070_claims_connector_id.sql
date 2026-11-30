ALTER TABLE "connector_number_claims" ADD COLUMN IF NOT EXISTS "connector_id" uuid;--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "connector_number_claims" ADD CONSTRAINT "connector_number_claims_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "connector_number_claims_connector_id_idx" ON "connector_number_claims" USING btree ("connector_id");
