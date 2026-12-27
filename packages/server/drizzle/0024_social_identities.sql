CREATE TABLE "social_identities" (
  "provider" text NOT NULL,
  "subject_hash" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("provider", "subject_hash"),
  CONSTRAINT "social_identities_provider_check" CHECK ("provider" IN ('google','apple')),
  CONSTRAINT "social_identities_hash_check" CHECK ("subject_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_social_identities_user_provider" ON "social_identities" ("user_id", "provider");
--> statement-breakpoint
ALTER TABLE "social_identities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
	EXECUTE format('REVOKE ALL ON TABLE %I.social_identities FROM PUBLIC', target_schema);
	FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
		EXECUTE format('REVOKE ALL ON TABLE %I.social_identities FROM %I', target_schema, browser_role);
	END LOOP;
END $$;
