CREATE TABLE IF NOT EXISTS "expired_number_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"first_tried_at" timestamp with time zone NOT NULL,
	"last_tried_at" timestamp with time zone NOT NULL,
	"warned_at" timestamp with time zone,
	"release_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	CONSTRAINT "expired_number_releases_once" UNIQUE("user_id","period_end"),
	CONSTRAINT "expired_number_releases_warned_check" CHECK (("expired_number_releases"."warned_at" IS NULL) = ("expired_number_releases"."release_at" IS NULL))
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "expired_number_releases" ADD CONSTRAINT "expired_number_releases_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
