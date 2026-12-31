CREATE TABLE "fighter_checkpoints" (
  "match_id" text PRIMARY KEY,
  "run_id" text UNIQUE,
  "revision" bigint NOT NULL,
  "data" jsonb NOT NULL,
  "context" jsonb,
  CONSTRAINT "fighter_checkpoints_revision_check" CHECK ("revision" BETWEEN 0 AND 9007199254740991),
  CONSTRAINT "fighter_checkpoints_scope_check" CHECK (("run_id" IS NULL) = ("context" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "fighter_checkpoints" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
  EXECUTE format('REVOKE ALL ON TABLE %I.fighter_checkpoints FROM PUBLIC', target_schema);
  FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I.fighter_checkpoints FROM %I', target_schema, browser_role);
  END LOOP;
END $$;
