import "./require-disposable-test-database.ts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import cookieParser from "cookie-parser";
import express from "express";
import { SUPPORT_MAX_ACTIVE_THREADS } from "@derasarium/shared";
import { SESSION_COOKIE_NAME, signSessionToken, verifySessionToken } from "../packages/server/src/auth/jwt";
import { hashPassword } from "../packages/server/src/auth/password";
import { revokeSession } from "../packages/server/src/auth/session";
import { httpSecurity } from "../packages/server/src/config/httpSecurity";
import { pool } from "../packages/server/src/db/client";
import { accountRouter } from "../packages/server/src/routes/account";
import { adminRouter } from "../packages/server/src/routes/admin";
import { supportRouter } from "../packages/server/src/routes/support";
import {
  ACCOUNT_DELETION_THREAD_PREFIX,
  SUPPORT_LOCK_NAMESPACE,
} from "../packages/server/src/support/threadScope";
import { fixtureAdminCookie } from "./security-test-session";
import { tournamentTestDatabase } from "./tournament-test-database";

const requestPath = "/api/account/deletion-request";
const statusPath = (userId: string) => requestPath + "?expectedUserId=" + encodeURIComponent(userId);
const player = "deletion_player";
const other = "deletion_other";
const staff = "deletion_staff";
const raced = "deletion_raced";
const password = "DeletionRegression-Password1!";
const subject = "Account deletion request";
const message = "I request permanent deletion of my Derasarium account and the personal data associated with it.";

let passed = 0;
let failed = 0;

function check(label: string, condition: unknown): void {
  if (condition) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.error(`  FAIL  ${label}`);
  }
}

const confirmation = (expectedUserId: string) => ({ currentPassword: password, confirm: true, expectedUserId });

async function waitForRequestLock(userId: string): Promise<boolean> {
  const deadline = Date.now() + 3000;
  do {
    const result = await pool.query(
      `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
        AND classid = $1::oid AND objid = (hashtext($2)::bigint & 4294967295)::oid`,
      [SUPPORT_LOCK_NAMESPACE, userId],
    );
    if (result.rows.length > 0) return true;
    await delay(20);
  } while (Date.now() < deadline);
  return false;
}

async function main() {
  const cleanup = await tournamentTestDatabase();
  const app = express();
  app.use(httpSecurity, cookieParser(), express.json());
  app.use("/api/account", accountRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/support", supportRouter);
  const server = createServer(app);

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    async function call(path: string, cookie?: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
      const res = await fetch(origin + path, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, headers: res.headers, body: await res.json() };
    }

    const hash = await hashPassword(password);
    await pool.query(
      `INSERT INTO users (id, username, email, password_hash, role)
       SELECT id, id, id || '@example.invalid', $1, CASE WHEN id = $2 THEN 'SUPPORT' ELSE 'user' END
       FROM unnest($3::text[]) AS fixtures(id)`,
      [hash, staff, [player, other, staff, raced]],
    );
    const playerCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: player }, hash)}`;
    const otherToken = signSessionToken({ sub: other }, hash);
    const otherCookie = `${SESSION_COOKIE_NAME}=${otherToken}`;
    const racedCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: raced }, hash)}`;
    const staffCookie = await fixtureAdminCookie(staff);
    await pool.query(
      `INSERT INTO ledger_entries (id, user_id, currency, amount, reason)
       VALUES ('deletion-coins', $1, 'COINS', 150, 'account deletion regression fixture')`,
      [player],
    );
    await pool.query(
      `INSERT INTO sandbox_ledger_entries (id, accounting_reference_id, user_id, account_id, event_type, amount_minor, balance_type)
       VALUES ('deletion-sandbox', 'deletion-fixture', $1, $2, 'FUND', 100, 'AVAILABLE')`,
      [player, player],
    );
    const readAccountAndLedgers = async () => (await pool.query(
      `SELECT to_jsonb(u) AS player,
        (SELECT jsonb_agg(l ORDER BY l.id) FROM ledger_entries l WHERE l.user_id = u.id) AS coins,
        (SELECT jsonb_agg(s ORDER BY s.id) FROM sandbox_ledger_entries s WHERE s.user_id = u.id) AS sandbox
       FROM users u WHERE u.id = $1`,
      [player],
    )).rows;
    const before = JSON.stringify(await readAccountAndLedgers());

    const guestRead = await call(requestPath);
    const guestWrite = await call(requestPath, undefined, confirmation(player));
    check("Both deletion routes require authentication and forbid caching", [guestRead, guestWrite].every(
      (res) => res.status === 401 && res.headers.get("cache-control") === "no-store",
    ));
    const initial = await call(statusPath(player), playerCookie);
    check("An authenticated account starts without a pending request", initial.status === 200 && initial.body.request === null);

    const badInputs = await Promise.all([
      call(requestPath, otherCookie, { ...confirmation(other), confirm: false }),
      call(requestPath, otherCookie, { currentPassword: password, confirm: true }),
      call(requestPath, otherCookie, { ...confirmation(other), userId: player }),
    ]);
    check("Invalid confirmation, missing account binding and extra fields are rejected", badInputs.every(
      (res) => res.status === 400 && res.headers.get("cache-control") === "no-store",
    ));
    const switched = await call(requestPath, otherCookie, confirmation(player));
    check("Cross-tab account mismatch is rejected even when both accounts share a password",
      switched.status === 409 && switched.headers.get("cache-control") === "no-store");

    const suppliedId = ACCOUNT_DELETION_THREAD_PREFIX + "forged";
    const ordinary = await call("/api/support/threads", playerCookie, { id: suppliedId, category: "ACCOUNT", subject, message });
    check("Ordinary support cannot create a verified request by copying its ID or wording",
      ordinary.status === 201 && !ordinary.body.thread?.id.startsWith(ACCOUNT_DELETION_THREAD_PREFIX) &&
        (await call(statusPath(player), playerCookie)).body.request === null);
    const remainingStatuses = [];
    for (let index = 1; index < SUPPORT_MAX_ACTIVE_THREADS; index++) {
      remainingStatuses.push((await call("/api/support/threads", playerCookie, {
        category: "OTHER",
        subject: `Ordinary support thread ${index}`,
        message: "Support quota fixture",
      })).status);
    }
    check("Ordinary support reaches its existing active thread limit", remainingStatuses.every((status) => status === 201));

    const concurrent = await Promise.all(Array.from({ length: 3 }, () =>
      call(requestPath, playerCookie, confirmation(player))));
    const receipt = concurrent.find((res) => res.status === 201)?.body.request;
    check("A full support quota permits one verified request with idempotent concurrent replays",
      receipt?.id.startsWith(ACCOUNT_DELETION_THREAD_PREFIX) &&
        concurrent.map((res) => res.status).sort().join(",") === "200,200,201" &&
        concurrent.every((res) => res.headers.get("cache-control") === "no-store" &&
          res.body.request?.id === receipt.id && res.body.request?.createdAt === receipt.createdAt));
    if (!receipt) throw Error("Missing deletion receipt after concurrent submissions");

    const pending = await call(statusPath(player), playerCookie);
    const otherPending = await call(statusPath(other) + `&userId=${player}`, otherCookie);
    check("Only the authenticated owner sees the request receipt", pending.status === 200 &&
      pending.headers.get("cache-control") === "no-store" &&
      JSON.stringify(pending.body.request) === JSON.stringify(receipt) &&
      otherPending.status === 200 && otherPending.body.request === null);
    const staleRead = await call(statusPath(other), playerCookie);
    const unbound = await call(requestPath, playerCookie);
    check("A stale tab or missing account cannot expose another account's receipt",
      [staleRead, unbound].every((res) => res.status === 409 && res.headers.get("cache-control") === "no-store" &&
        !JSON.stringify(res.body).includes(receipt.id)));
    const wrongPassword = await call(requestPath, playerCookie, { ...confirmation(player), currentPassword: "incorrect" });
    check("Idempotency still requires the current password", wrongPassword.status === 400);

    const search = "/api/admin/support/threads?status=ACTIVE&category=ACCOUNT&query=Account%20deletion%20request";
    const staffList = await call(search, staffCookie);
    const threadPath = `/api/admin/support/threads/${receipt.id}`;
    const detail = await call(threadPath, staffCookie);
    check("Authorized Command Center staff can find the verified account request by subject",
      staffList.status === 200 && staffList.body.threads?.some((thread: { id: string }) => thread.id === receipt.id) &&
      (await call(search, playerCookie)).status === 401);
    check("A single fixed, password-free opening message belongs to the authenticated player",
      detail.status === 200 &&
        detail.body.thread?.category === "ACCOUNT" && detail.body.thread?.subject === subject &&
        detail.body.messages?.length === 1 &&
        detail.body.messages[0].senderUserId === player && detail.body.messages[0].body === message &&
        !JSON.stringify(detail.body).includes(password) && !JSON.stringify(detail.body).includes(hash));

    const staffReply = await call(threadPath + "/messages", staffCookie, { message: "Manual review pending.", status: "RESOLVED" });
    const afterReply = await call(threadPath, staffCookie);
    check("Staff replies cannot message the player or resolve a verified request",
      staffReply.status === 409 && afterReply.body.thread?.status === "OPEN" && afterReply.body.messages?.length === 1 &&
        (await call(statusPath(player), playerCookie)).body.request?.id === receipt.id);
    const chat = await call("/api/support/chat", playerCookie);
    const chatReply = await call("/api/support/chat/messages", playerCookie, { message: "Normal chat", category: "OTHER" });
    const legacy = await call("/api/support/threads", playerCookie);
    const unread = await call("/api/support/unread-count", playerCookie);
    check("Verified requests stay out of chat, ordinary thread lists, and player unread counts",
      chat.status === 200 && chat.body.messages.every((item: { threadId: string }) => item.threadId !== receipt.id) &&
        chatReply.status === 201 && chatReply.body.conversation?.id !== receipt.id &&
        legacy.body.threads.length === SUPPORT_MAX_ACTIVE_THREADS &&
        legacy.body.threads.every((thread: { id: string }) => thread.id !== receipt.id) &&
        unread.body.activeThreadsCount === SUPPORT_MAX_ACTIVE_THREADS && unread.body.unreadCount === 0);
    const playerThreadPath = `/api/support/threads/${receipt.id}`;
    const directRoutes = await Promise.all([
      call(playerThreadPath, playerCookie),
      call(playerThreadPath + "/read", playerCookie, {}),
      call(playerThreadPath + "/messages", playerCookie, { message: "Try to reopen this request" }),
    ]);
    check("Legacy player endpoints cannot read or mutate a verified request", directRoutes.every((res) => res.status === 404));

    const closed = await call(threadPath + "/status", staffCookie, { status: "CLOSED" }, "PATCH");
    check("A closed staff request no longer appears as outstanding", closed.status === 200 &&
      (await call(statusPath(player), playerCookie)).body.request === null);
    const next = await call(requestPath, playerCookie, confirmation(player));
    check("A confirmed request after closure issues a new receipt", next.status === 201 && next.body.request?.id !== receipt.id);
    const changeStatus = (path: string, status: string) => call(path + "/status", staffCookie, { status }, "PATCH");
    const duplicate = await changeStatus(threadPath, "OPEN");
    const pendingPlayer = await changeStatus(threadPath, "PENDING_PLAYER");
    check("Older receipts cannot be reactivated beside a newer request", duplicate.status === 409 &&
      pendingPlayer.status === 409 && (await call(threadPath, staffCookie)).body.thread?.status === "CLOSED" &&
      (await call(statusPath(player), playerCookie)).body.request?.id === next.body.request.id);

    const nextPath = `/api/admin/support/threads/${next.body.request.id}`;
    const resolved = await changeStatus(nextPath, "RESOLVED");
    const hiddenReply = await call(nextPath + "/messages", staffCookie, { message: "Reopen by reply" });
    check("Ordinary replies cannot reopen resolved receipts", resolved.status === 200 && hiddenReply.status === 409 &&
      (await call(statusPath(player), playerCookie)).body.request === null);
    const reopened = await Promise.all([changeStatus(threadPath, "OPEN"), changeStatus(nextPath, "OPEN")]);
    const reopenedList = await call(search, staffCookie);
    const activeReceipts = reopenedList.body.threads.filter((thread: { id: string }) =>
      thread.id === receipt.id || thread.id === next.body.request.id);
    check("Concurrent staff reopens leave exactly one active receipt", reopened.map(r => r.status).sort().join(",") === "200,409" &&
      activeReceipts.length === 1 && (await call(statusPath(player), playerCookie)).body.request?.id === activeReceipts[0].id);
    const limited = await call(requestPath, playerCookie, confirmation(player));
    check("Repeated submissions are rate-limited with Retry-After and no-store", limited.status === 429 &&
      Number(limited.headers.get("retry-after")) > 0 && limited.headers.get("cache-control") === "no-store");
    check("Request initiation leaves the account and both ledgers intact", before === JSON.stringify(await readAccountAndLedgers()));

    await revokeSession(verifySessionToken(otherToken));
    check("Revoked login cannot submit a request", (await call(requestPath, otherCookie, confirmation(other))).status === 401);

    const rotatedHash = await hashPassword("DeletionRegression-Replaced1!");
    const lock = await pool.connect();
    let racedResponse: ReturnType<typeof call>;
    try {
      await lock.query("BEGIN");
      await lock.query("SELECT pg_advisory_xact_lock($1, hashtext($2))", [SUPPORT_LOCK_NAMESPACE, raced]);
      racedResponse = call(requestPath, racedCookie, confirmation(raced));
      check("The in-flight request waits on the existing per-user support lock", await waitForRequestLock(raced));
      await lock.query("UPDATE users SET password_hash = $1 WHERE id = $2", [rotatedHash, raced]);
      await lock.query("COMMIT");
    } finally {
      await lock.query("ROLLBACK");
      lock.release();
    }
    const racedRead = await pool.query("SELECT 1 FROM support_threads WHERE user_id = $1", [raced]);
    check("An in-flight password rotation prevents a stale request from creating a record",
      (await racedResponse).status === 401 && racedRead.rows.length === 0);
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [raced]);
    const restrictedCookie = `${SESSION_COOKIE_NAME}=${signSessionToken({ sub: raced }, rotatedHash)}`;
    check("A restricted account cannot initiate deletion",
      (await call(requestPath, restrictedCookie, confirmation(raced))).status === 403);
  } finally {
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    await cleanup();
  }

  console.log(`\nAccount deletion request integration check: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error("Account deletion request integration check failed:", error);
  process.exitCode = 1;
});
