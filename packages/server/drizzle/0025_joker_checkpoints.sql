CREATE TABLE "joker_checkpoint_owner" (
  "singleton" boolean PRIMARY KEY DEFAULT true,
  "token" uuid NOT NULL,
  CONSTRAINT "joker_checkpoint_owner_singleton_check" CHECK ("singleton")
);
--> statement-breakpoint
CREATE TABLE "joker_checkpoints" (
  "id" text PRIMARY KEY,
  "revision" bigint NOT NULL,
  "data" jsonb NOT NULL,
  CONSTRAINT "joker_checkpoints_revision_check" CHECK ("revision" BETWEEN 0 AND 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "joker_checkpoint_owner" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "joker_checkpoints" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE browser_role text; target_schema text := current_schema();
BEGIN
  EXECUTE format('REVOKE ALL ON TABLE %I.joker_checkpoint_owner, %I.joker_checkpoints FROM PUBLIC', target_schema, target_schema);
  FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I.joker_checkpoint_owner, %I.joker_checkpoints FROM %I', target_schema, target_schema, browser_role);
  END LOOP;
END $$;
