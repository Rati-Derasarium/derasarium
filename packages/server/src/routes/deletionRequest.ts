import { randomUUID } from "node:crypto";
import { PASSWORD_MAX_LENGTH, SUPPORT_ACTIVE_STATUSES } from "@derasarium/shared";
import { and, desc, eq, inArray, like, sql } from "drizzle-orm";
import { Router } from "express";
import { attachSession, requireAuth } from "../auth/middleware";
import { verifyPassword } from "../auth/password";
import { sessionIsRevoked, type AuthTransaction } from "../auth/session";
import { db } from "../db/client";
import { supportMessages, supportThreads, users } from "../db/schema";
import { emitSupportUpdateToStaff } from "../support/realtime";
import {
  ACCOUNT_DELETION_THREAD_PATTERN,
  ACCOUNT_DELETION_THREAD_PREFIX,
  SUPPORT_LOCK_NAMESPACE,
} from "../support/threadScope";
import { createRateLimiterMiddleware } from "../utils/rateLimiter";

const SUBJECT = "Account deletion request";
const MESSAGE = "I request permanent deletion of my Derasarium account and the personal data associated with it.";
const deletionRequestLimiter = createRateLimiterMiddleware({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: "Too many account deletion request attempts. Please wait 15 minutes.",
});

async function findPendingRequest(source: typeof db | AuthTransaction, userId: string) {
  const [thread] = await source
    .select({ id: supportThreads.id, createdAt: supportThreads.createdAt })
    .from(supportThreads)
    .where(and(
      eq(supportThreads.userId, userId),
      like(supportThreads.id, ACCOUNT_DELETION_THREAD_PATTERN),
      inArray(supportThreads.status, SUPPORT_ACTIVE_STATUSES),
    ))
    .orderBy(desc(supportThreads.createdAt), desc(supportThreads.id))
    .limit(1);
  return thread ? { id: thread.id, createdAt: thread.createdAt.toISOString() } : null;
}

export const deletionRequestRouter = Router();

deletionRequestRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
deletionRequestRouter.use(attachSession, requireAuth);

deletionRequestRouter.get("/", async (req, res) => {
  if (req.query.expectedUserId !== req.userId) {
    res.status(409).json({ error: "Your signed-in account changed. Reload and sign in again." });
    return;
  }
  res.json({ request: await findPendingRequest(db, req.userId!) });
});

deletionRequestRouter.post("/", deletionRequestLimiter, async (req, res) => {
  const body = req.body;
  if (
    !req.is("application/json") ||
    !body || typeof body !== "object" || Array.isArray(body) ||
    Object.keys(body).length !== 3 ||
    typeof body.currentPassword !== "string" ||
    body.currentPassword.length === 0 ||
    body.currentPassword.length > PASSWORD_MAX_LENGTH ||
    body.confirm !== true ||
    typeof body.expectedUserId !== "string" ||
    body.expectedUserId.length === 0
  ) {
    res.status(400).json({ error: "Enter your current password and confirm the deletion request." });
    return;
  }

  const user = req.sessionUser!;
  const session = req.sessionPayload!;
  if (body.expectedUserId !== user.id) {
    res.status(409).json({ error: "Your signed-in account changed. Reopen account settings to continue." });
    return;
  }

  const passwordValid = await verifyPassword(body.currentPassword, user.passwordHash);
  const outcome = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SUPPORT_LOCK_NAMESPACE}, hashtext(${user.id}))`);

    // Serialize writes with credential and account-status changes. Password
    // verification uses the authenticated snapshot to keep hashing outside the lock.
    const [current] = await tx
      .select({ passwordHash: users.passwordHash, status: users.status })
      .from(users)
      .where(eq(users.id, user.id))
      .for("no key update");
    if (
      !current ||
      current.passwordHash !== user.passwordHash ||
      await sessionIsRevoked(session, tx) ||
      !session.exp ||
      session.exp <= Date.now() / 1000
    ) {
      return { status: 401, error: "Not authenticated" } as const;
    }
    if (current.status !== "active") {
      return { status: 403, error: "Account access restricted." } as const;
    }
    if (!passwordValid) {
      return { status: 400, error: "Incorrect current password." } as const;
    }

    const existing = await findPendingRequest(tx, user.id);
    if (existing) return { status: 200, request: existing } as const;

    const id = ACCOUNT_DELETION_THREAD_PREFIX + randomUUID();
    const messageId = `smsg_${randomUUID()}`;
    const now = new Date();
    await tx.insert(supportThreads).values({
      id,
      userId: user.id,
      category: "ACCOUNT",
      subject: SUBJECT,
      status: "OPEN",
      lastMessageAt: now,
      lastMessageBy: "PLAYER",
      playerLastReadAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(supportMessages).values({
      id: messageId,
      threadId: id,
      senderUserId: user.id,
      senderRole: "PLAYER",
      body: MESSAGE,
      createdAt: now,
    });
    return { status: 201, request: { id, createdAt: now.toISOString() }, messageId } as const;
  });

  if ("error" in outcome) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }
  if (outcome.status === 201) {
    const { id, createdAt } = outcome.request;
    emitSupportUpdateToStaff({
      threadId: id,
      event: "created",
      status: "OPEN",
      senderRole: "PLAYER",
      updatedAt: createdAt,
      playerUserId: user.id,
      playerUsername: user.username,
      playerLastReadAt: createdAt,
      staffLastReadAt: null,
      message: {
        id: outcome.messageId,
        threadId: id,
        senderUserId: user.id,
        senderUsername: user.username,
        senderRole: "PLAYER",
        body: MESSAGE,
        createdAt,
      },
    });
  }
  res.status(outcome.status).json({ request: outcome.request });
});
