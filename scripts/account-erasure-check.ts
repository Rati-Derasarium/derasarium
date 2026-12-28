import "./require-disposable-test-database.ts";
import { createHash, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import { SESSION_COOKIE_NAME, signSessionToken, verifySessionToken } from "../packages/server/src/auth/jwt";
import { hashPassword } from "../packages/server/src/auth/password";
import { sessionIsRevoked } from "../packages/server/src/auth/session";
import { httpSecurity } from "../packages/server/src/config/httpSecurity";
import { pool } from "../packages/server/src/db/client";
import { accountRouter } from "../packages/server/src/routes/account";
import { previewErasure, rehearseErasure } from "./privacy/playerErasure";
import { tournamentTestDatabase } from "./tournament-test-database";

function check(label: string, value: unknown): asserts value {
  if (!value) throw Error("FAIL " + label);
  console.log("PASS " + label);
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  const server = createServer(express().use(httpSecurity, cookieParser(), express.json()).use("/api/account", accountRouter));
  const localFetch = globalThis.fetch;
  const id = "erase_me";
  const password = "DeletionRegression-Password1!";
  const hash = await hashPassword(password);
  const token = signSessionToken({ sub: id }, hash);
  const approvals = { trafficStopped: true, noRetentionHold: true, operatorConfirmed: true };
  const query = (sql: string, params: string[] = []) => pool.query(sql, params);
  const one = async (sql: string) => (await query(sql)).rows[0];
  const snapshot = async () => JSON.stringify(await one(`SELECT
    (SELECT json_agg(u ORDER BY id) FROM users u) AS users,
    (SELECT json_agg(t ORDER BY id) FROM support_threads t) AS tickets,
    (SELECT json_agg(s ORDER BY provider) FROM social_identities s) AS providers,
    (SELECT json_agg(r) FROM auth_session_revocations r) AS sessions`));
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/account/deletion-request";
    const headers = { cookie: SESSION_COOKIE_NAME + "=" + token, "content-type": "application/json" };
    await query(`INSERT INTO users (id,username,email,password_hash,is_email_verified,avatar_url)
      SELECT id,id,id||'@example.invalid',$1,true,'avatar' FROM unnest(ARRAY['erase_me','untouched']) AS fixture(id)`, [hash]);
    const res = await localFetch(url, { headers, method: "POST", body: JSON.stringify({
      currentPassword: password, confirm: true, expectedUserId: id,
    }) });
    const receipt = (await res.json()).request?.id;
    check("password-confirmed intake issues a real reference", res.status === 201 && receipt);
    const item = { userId: id, receipt };
    const held = async (reason: string, candidate = item) => {
      const decision = await previewErasure(candidate);
      return decision.state === "held" && decision.reason === reason;
    };
    check("wrong owner and fabricated receipts rejected", await held("receipt", { userId: "untouched", receipt }) &&
      await held("receipt", { userId: id, receipt: "account-deletion-made-up" }));
    process.env.APP_ENV = "staging";
    try {
      check("refuses non-test application mode", await previewErasure(item).then(() => false, () => true));
    } finally { process.env.APP_ENV = "test"; }
    await query("UPDATE users SET email='someone@example.org' WHERE id='erase_me'");
    check("refuses addresses outside the synthetic fixture domain", await held("identity"));
    await query("UPDATE users SET email='erase_me@example.invalid' WHERE id='erase_me'");
    await query("UPDATE users SET role='SUPPORT' WHERE id='erase_me'");
    check("staff excluded", await held("identity"));
    await query("UPDATE users SET role='user', status='suspended' WHERE id='erase_me'");
    check("suspensions cannot be cleared by erasure", await held("identity"));
    await query("UPDATE users SET status='active' WHERE id='erase_me'");
    await query("INSERT INTO support_threads (id,user_id,category,subject) VALUES ('prior','erase_me','ACCOUNT','private message')");
    check("unresolved dispute held", await held("dispute"));
    await query("UPDATE support_threads SET status='CLOSED', closed_at=now() WHERE id='prior'");
    await query("INSERT INTO matches_history (id,game_id,player1_id,player2_id,seed) VALUES ('game','sudoku','erase_me','untouched',42)");
    check("active game held", await held("play"));
    await query("UPDATE matches_history SET status='COMPLETED',ended_at=now(),stake=10 WHERE id='game'");
    check("unsettled stake held", await held("play"));
    await query("UPDATE matches_history SET stake=0,currency='GEL' WHERE id='game'");
    check("non-coin history held for review", await held("financial"));
    await query("UPDATE matches_history SET currency='COINS' WHERE id='game'");
    await query(`
      INSERT INTO ledger_entries (id,user_id,currency,amount,reason) VALUES ('entry','erase_me','COINS',200,'fixture');
      INSERT INTO policy_acceptances (id,user_id,policy_type,policy_version,ip_address,user_agent)
        VALUES ('terms','erase_me','TERMS','1','192.0.2.25','fixture');
      INSERT INTO friendships (id,requester_id,addressee_id) VALUES ('friend','untouched','erase_me');
      INSERT INTO player_game_ratings (user_id,game_id) VALUES ('erase_me','sudoku');
      INSERT INTO product_events (id,user_id,event_name) VALUES ('event','erase_me','signup');
      INSERT INTO email_verification_otps (id,email,code_hash,expires_at,resend_available_at)
        VALUES ('otp','ERASE_ME@example.invalid','hash',now(),now());
      INSERT INTO email_verification_tokens (id,user_id,token_hash,expires_at) VALUES ('one','erase_me','hash',now());
      INSERT INTO password_reset_tokens (id,user_id,token_hash,expires_at) VALUES ('two','erase_me','hash',now());
    `);
    const before = await snapshot();
    const initial = await previewErasure(item);
    check("review is read-only and contains no contact details", initial.state === "ready" &&
      before === await snapshot() && !JSON.stringify(initial).includes("@"));
    const candidate = initial.candidate;
    for (const flag of Object.keys(approvals)) {
      const attempt = await rehearseErasure(candidate, { ...approvals, [flag]: false });
      check("requires " + flag, attempt.state === "held" && attempt.reason === "clearance" && before === await snapshot());
    }
    const apple = createHash("sha256").update("apple:fixture").digest("hex");
    await query(`INSERT INTO social_identities (provider,subject_hash,user_id)
      VALUES ('apple',$1,'erase_me'),('google',repeat('b',64),'erase_me'),('apple',repeat('c',64),'untouched')`, [apple]);
    const stale = await rehearseErasure(candidate, approvals);
    check("link changes invalidate approval", stale.state === "held" && stale.reason === "changed");
    const current = await previewErasure(item);
    check("linked account recognized", current.state === "ready" && current.candidate.appleSubject === apple);
    const next = current.candidate;
    const locked = await snapshot();
    const noGrant = await rehearseErasure(next, approvals);
    check("missing Apple approval holds deletion", noGrant.state === "held" && noGrant.reason === "apple");
    const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const kid = "offline";
    const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
    Object.assign(process.env, {
      APPLE_SERVICE_ID: "com.example.derasarium", APPLE_TEAM_ID: "ABCDEFGHIJ", APPLE_KEY_ID: "1234567890",
      APPLE_PRIVATE_KEY: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }),
    });
    const consent = { ...approvals, appleAuthorization: { redirectUri: "https://example.invalid/callback", code: "test", nonce: "bound" } };
    let sub = "other";
    let status = 400;
    let revocations = 0;
    let hint = "refresh_token";
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url === "https://appleid.apple.com/auth/keys") return Response.json({ keys: [jwk] });
      if (url === "https://appleid.apple.com/auth/token") return Response.json({
        [hint]: "stub-grant", id_token: jwt.sign({
          nonce: "bound", sub, iss: "https://appleid.apple.com", aud: "com.example.derasarium",
        }, keys.privateKey, { expiresIn: 180, algorithm: "RS256", keyid: kid }),
      });
      const form = init?.body;
      revocations++;
      if (url !== "https://appleid.apple.com/auth/revoke" || init?.method !== "POST" ||
          !(form instanceof URLSearchParams) || init.redirect !== "error" || !init.signal ||
          form.get("token_type_hint") !== hint || form.get("token") !== "stub-grant" ||
          form.get("client_id") !== "com.example.derasarium" || !form.get("client_secret")) throw Error("Invalid grant");
      return new Response(null, { status });
    };
    check("wrong Apple subject cannot revoke another grant", (await rehearseErasure(next, consent)).state === "held" && !revocations);
    sub = "fixture";
    check("provider failure preserves access and receipt", (await rehearseErasure(next, consent)).state === "held" &&
      Number(revocations) === 1 && await snapshot() === locked);
    status = 200;
    await query(`CREATE FUNCTION reject_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'simulated write failure'; END $$;
      CREATE TRIGGER rollback_check BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION reject_update();`);
    const rolledBack = await rehearseErasure(next, consent).then(() => false, () => true);
    check("late failure rolls back identity and session changes", rolledBack && await snapshot() === locked);
    await query("DROP TRIGGER rollback_check ON users");
    const retained = async () => JSON.stringify(await one(`SELECT
      (SELECT to_jsonb(u) FROM users u WHERE id='untouched') AS opponent,
      (SELECT to_jsonb(l) FROM ledger_entries l WHERE id='entry') AS coins,
      (SELECT to_jsonb(m) FROM matches_history m WHERE id='game') AS game`));
    const history = await retained();
    hint = "access_token";
    const done = await rehearseErasure(next, consent);
    check("grant bound to account, refresh and access token paths", done.state === "deidentified" &&
      done.receipt === receipt && Number(revocations) === 3 && !JSON.stringify(done).includes("stub-grant"));
    check("opponent, match and ledger preserved byte-for-byte", history === await retained());
    const user = await one("SELECT * FROM users WHERE id='erase_me'");
    check("identity removed and credentials disabled", !user.email && !user.avatar_url && !user.is_email_verified &&
      user.username.startsWith("deleted-") && user.password_hash !== hash && user.status === "suspended");
    const old = await localFetch(url + "?expectedUserId=" + id, { headers });
    check("old session revoked and denied", await sessionIsRevoked(verifySessionToken(token)!) && old.status === 401);
    check("second identity remains linked", (await one("SELECT user_id FROM social_identities")).user_id === "untouched" &&
      (await query("SELECT 1 FROM social_identities")).rowCount === 1);
    const removed = await one(`SELECT NOT EXISTS (
      SELECT 1 FROM friendships UNION ALL SELECT 1 FROM product_events UNION ALL SELECT 1 FROM player_game_ratings
      UNION ALL SELECT 1 FROM support_messages UNION ALL SELECT 1 FROM password_reset_tokens
      UNION ALL SELECT 1 FROM email_verification_tokens UNION ALL SELECT 1 FROM email_verification_otps
    ) AS ok`);
    check("friendships, analytics, ratings, support content and all recovery material cleared", removed.ok);
    const policy = await one("SELECT * FROM policy_acceptances WHERE id='terms'");
    check("policy proof retained without IP or client", !policy.ip_address && !policy.user_agent);
    const threads = await query("SELECT * FROM support_threads");
    check("only minimal closed receipt remains", threads.rowCount === 1 && threads.rows[0].id === receipt &&
      threads.rows[0].status === "CLOSED" && threads.rows[0].closed_at);
    check("replay denied without repeating revocation", (await rehearseErasure(next, consent)).state === "held" && Number(revocations) === 3);
  } finally {
    globalThis.fetch = localFetch;
    server.close();
    await cleanup();
  }
}
main().catch(error => { console.error("FAIL erasure rehearsal", error); process.exitCode = 1; });
