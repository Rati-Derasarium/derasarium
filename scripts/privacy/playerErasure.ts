// Operator rehearsal for synthetic players only. This module has no HTTP entry point.
// Never run a destructive step while the game server is accepting work for the player.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { revokeAppleGrant } from "../../packages/server/src/auth/socialProviders";
import { credentialVersion } from "../../packages/server/src/auth/jwt";
import { disconnectUserSessions, revokeAllUserSessions, type AuthTransaction } from "../../packages/server/src/auth/session";
import { db } from "../../packages/server/src/db/client";
import { ACCOUNT_DELETION_THREAD_PREFIX, SUPPORT_LOCK_NAMESPACE } from "../../packages/server/src/support/threadScope";

export type Case = { userId: string; receipt: string };
type Candidate = Case & { digest: string; appleSubject: string | null };
type Decision = { state: "held"; reason: string } | { state: "ready"; candidate: Candidate };
const hold = (reason: string) => ({ state: "held", reason }) as const;

async function checkDestination(tx: AuthTransaction) {
  if (process.env.APP_ENV !== "test" || process.env.NODE_ENV !== "test" ||
      !process.env.TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
      process.env.RENDER || process.env.VERCEL) throw Error("Disposable test environment required");
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
      [...url.searchParams.keys()].some(key => !["sslmode", "application_name", "connect_timeout"].includes(key)) || !/^\/derasarium(?:_[a-z0-9]+)*_test$/.test(url.pathname)) {
    throw Error("Explicit loopback test destination required");
  }
  const { rows: [actual] } = await tx.execute(sql`SELECT current_database() AS db,
    current_schema() AS schema, host(inet_server_addr()) AS ip, inet_server_port() AS port`);
  if (actual.db !== url.pathname.slice(1) || !["127.0.0.1", "::1"].includes(String(actual.ip)) ||
      actual.port !== Number(url.port || 5432) || !/^ko_test_[a-f0-9]{32}$/.test(String(actual.schema))) {
    throw Error("An isolated test schema is required");
  }
}

async function inspect(tx: AuthTransaction, item: Case): Promise<Decision> {
  await checkDestination(tx);
  const { userId: id, receipt } = item;
  const suffix = receipt.slice(ACCOUNT_DELETION_THREAD_PREFIX.length);
  if (!receipt.startsWith(ACCOUNT_DELETION_THREAD_PREFIX) ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(suffix)) return hold("receipt");
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUPPORT_LOCK_NAMESPACE}, hashtext(${id}))`);
  const { rows: [player] } = await tx.execute(sql`SELECT role, status, password_hash, email,
      is_email_verified, referred_by_partner_id FROM users WHERE id=${id} FOR UPDATE`);
  if (!player || player.role !== "user" || player.status !== "active" || player.referred_by_partner_id ||
      typeof player.email !== "string" || !player.email.endsWith("@example.invalid") || !player.is_email_verified) return hold("identity");
  const { rows: [thread] } = await tx.execute(sql`SELECT t.created_at FROM support_threads t
    WHERE t.id=${receipt} AND t.user_id=${id} AND t.status='OPEN' AND t.closed_at IS NULL
      AND t.category='ACCOUNT' AND EXISTS (SELECT 1 FROM support_messages m WHERE m.thread_id=t.id
        AND m.sender_user_id=t.user_id AND m.sender_role='PLAYER') FOR UPDATE`);
  if (!thread) return hold("receipt");
  // Claims, existing administrator actions and partner accounts require human review.
  const { rows: [checks] } = await tx.execute(sql`SELECT
    EXISTS (SELECT 1 FROM support_threads WHERE user_id=${id} AND id<>${receipt}
      AND status NOT IN ('CLOSED','RESOLVED')) AS dispute,
    (EXISTS (SELECT 1 FROM admin_audit_logs WHERE admin_user_id=${id} OR target_id=${id})
      OR EXISTS (SELECT 1 FROM partner_profiles WHERE user_id=${id})
      OR EXISTS (SELECT 1 FROM partner_commission_ledger WHERE player_user_id=${id})
      OR EXISTS (SELECT 1 FROM private_tournaments WHERE creator_user_id=${id})
      OR EXISTS (SELECT 1 FROM users WHERE lower(email)=lower(${player.email}) AND id<>${id})) AS review,
    (EXISTS (SELECT 1 FROM commercial_accounts WHERE user_id=${id})
      OR EXISTS (SELECT 1 FROM commercial_operations WHERE user_id=${id})
      OR EXISTS (SELECT 1 FROM commercial_risk_cases WHERE user_id=${id})
      OR EXISTS (SELECT 1 FROM sandbox_entry_reservations WHERE user_id=${id} AND status='RESERVED')
      OR EXISTS (SELECT 1 FROM ledger_entries WHERE user_id=${id} AND currency<>'COINS')
      OR EXISTS (SELECT 1 FROM matches_history WHERE ${id} IN (player1_id,player2_id) AND currency<>'COINS')) AS financial,
    (EXISTS (SELECT 1 FROM matches_history m WHERE ${id} IN (m.player1_id,m.player2_id)
       AND (m.ended_at IS NULL OR m.status NOT IN ('COMPLETED','DRAW','VOIDED','CANCELLED','FORFEIT')
       OR (m.stake>0 AND NOT EXISTS (SELECT 1 FROM match_settlements s WHERE s.match_id=m.id))))
      OR EXISTS (SELECT 1 FROM competition_participants p JOIN competition_instances i ON i.id=p.instance_id
        WHERE p.user_id=${id} AND i.status NOT IN ('CANCELLED','SETTLED','VOIDED'))
      OR EXISTS (SELECT 1 FROM competition_entry_intents WHERE user_id=${id} AND state IN ('PENDING','COMPENSATING'))
      OR EXISTS (SELECT 1 FROM competition_authority_sessions s JOIN competition_authority_runs r ON r.id=s.run_id
        WHERE s.user_id=${id} AND (s.terminal_at IS NULL OR r.terminal_at IS NULL))) AS play`);
  for (const field of ["dispute", "review", "financial", "play"]) if (checks[field] !== false) return hold(field);
  const { rows: links } = await tx.execute(sql`SELECT provider, subject_hash FROM social_identities
    WHERE user_id=${id} ORDER BY provider FOR UPDATE`);
  const appleSubject = links.find(link => link.provider === "apple")?.subject_hash;
  const digest = createHash("sha256").update(JSON.stringify([id, receipt, thread.created_at,
    credentialVersion(String(player.password_hash)), player.email, links])).digest("hex");
  return { state: "ready", candidate: { userId: id, receipt, digest, appleSubject: appleSubject ? String(appleSubject) : null } };
}

export function previewErasure(item: Case) {
  return db.transaction(tx => inspect(tx, item));
}

type Clearance = {
  operatorConfirmed: boolean;
  noRetentionHold: boolean;
  trafficStopped: boolean;
  appleAuthorization?: Parameters<typeof revokeAppleGrant>[0];
};

// Completion is deliberately a separate step. A caller cannot treat an intake receipt
// or a closed support thread as proof that the player has been de-identified.
export async function rehearseErasure(expected: Candidate, clearance: Clearance) {
  if (clearance.operatorConfirmed !== true || clearance.noRetentionHold !== true ||
      clearance.trafficStopped !== true) return hold("clearance");
  const { userId: id, receipt } = expected;
  // Never hold row locks through an identity provider request. Re-check the
  // snapshot inside the write transaction even after successful revocation.
  const snapshot = await previewErasure({ userId: id, receipt });
  if (snapshot.state !== "ready") return snapshot;
  const { digest: approved, appleSubject: subject } = snapshot.candidate;
  if (approved !== expected.digest) return hold("changed");
  if (subject && (process.env.APPLE_SERVICE_ID !== "com.example.derasarium" || !clearance.appleAuthorization ||
      !await revokeAppleGrant(clearance.appleAuthorization, subject))) return hold("apple");
  const result = await db.transaction(async tx => {
    const current = await inspect(tx, { userId: id, receipt });
    if (current.state !== "ready") return current;
    if (current.candidate.digest !== approved) return hold("changed");
    // Retain opaque keys for accounting, settlement and opponent match history.
    // Never edit amounts or foreign identifiers. No record of the old address is returned.
    await revokeAllUserSessions(tx, id, "user");
    await revokeAllUserSessions(tx, id, "admin");
    await tx.execute(sql`DELETE FROM email_verification_otps WHERE lower(email)=(SELECT lower(email) FROM users WHERE id=${id})`);
    await tx.execute(sql`DELETE FROM email_verification_tokens WHERE user_id=${id}`);
    await tx.execute(sql`DELETE FROM password_reset_tokens WHERE user_id=${id}`);
    await tx.execute(sql`DELETE FROM social_identities WHERE user_id=${id}`);
    await tx.execute(sql`DELETE FROM friendships WHERE requester_id=${id} OR addressee_id=${id}`);
    await tx.execute(sql`DELETE FROM product_events WHERE user_id=${id}`);
    await tx.execute(sql`DELETE FROM player_game_ratings WHERE user_id=${id}`);
    await tx.execute(sql`UPDATE policy_acceptances SET ip_address=NULL, user_agent=NULL WHERE user_id=${id}`);
    await tx.execute(sql`DELETE FROM support_messages WHERE sender_user_id=${id}
       OR thread_id IN (SELECT id FROM support_threads WHERE user_id=${id})`);
    await tx.execute(sql`DELETE FROM support_threads WHERE user_id=${id} AND id<>${receipt}`);
    await tx.execute(sql`UPDATE support_threads SET status='CLOSED',subject='Account deletion request',
      assigned_admin_id=NULL, closed_at=now(), updated_at=now() WHERE id=${receipt} AND user_id=${id}`);
    const modified = await tx.execute(sql`UPDATE users SET username=${"deleted-" + randomUUID().replaceAll("-", "").slice(0, 22)},
      email=NULL, password_hash=${"disabled-" + randomBytes(32).toString("hex")}, avatar_url=NULL,
      games_played=0, games_won=0, is_email_verified=false, email_verified_at=NULL,
      status='suspended', status_reason='Account removed' WHERE id=${id} AND role='user' AND status='active'`);
    if (modified.rowCount !== 1) throw Error("Account changed during erasure");
    return { state: "deidentified", receipt } as const;
  }, { isolationLevel: "serializable" });
  if (result.state === "deidentified") disconnectUserSessions(id);
  return result;
}
