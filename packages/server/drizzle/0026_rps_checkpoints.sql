CREATE TABLE "rps_checkpoint_owner" (
  "singleton" boolean PRIMARY KEY DEFAULT true,
  "token" uuid NOT NULL,
  CONSTRAINT "rps_checkpoint_owner_singleton_check" CHECK ("singleton")
);
--> statement-breakpoint
CREATE TABLE "rps_checkpoints" (
  "match_id" text PRIMARY KEY,
  "run_id" text UNIQUE,
  "revision" bigint NOT NULL,
  "data" jsonb NOT NULL,
  "context" jsonb,
  CONSTRAINT "rps_checkpoints_revision_check" CHECK ("revision" BETWEEN 0 AND 9007199254740991),
  CONSTRAINT "rps_checkpoints_scope_check" CHECK (("run_id" IS NULL) = ("context" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "rps_checkpoint_owner" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "rps_checkpoints" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
  EXECUTE format('REVOKE ALL ON TABLE %I.rps_checkpoint_owner, %I.rps_checkpoints FROM PUBLIC', target_schema, target_schema);
  FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I.rps_checkpoint_owner, %I.rps_checkpoints FROM %I', target_schema, target_schema, browser_role);
  END LOOP;
END $$;
