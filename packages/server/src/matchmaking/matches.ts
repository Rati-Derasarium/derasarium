import { isAtJokerTable } from './jokerRuntime';
import { SudokuDuel } from "./sudokuDuel";
import { BlitzDuel } from "./blitzDuel";
import { SnakeDuel } from "./snakeDuel";
import {TowerDuel} from "./towerDuel";
import { PrismDuel } from "./prismDuel";
import type { AuthorityControls, MatchResolvedPayload, TideglassEndedPayload } from "@derasarium/shared";
import { logger } from '../utils/safeLogger';
import { randomUUID } from "node:crypto";
import type { FriendMatchRules, MatchAbortCode, MatchLookupResponse, PlayerResult, SubmitScorePayload, TurnMatchEndReason, TurnMatchSeat } from "@derasarium/shared";
import { and, asc, eq, or, sql } from "drizzle-orm";
import { determineDisconnectOutcome, determineMatchOutcome, type SidedSubmission } from "../validation/matchOutcome";
import { db } from "../db/client";
import { matchesHistory,rpsCheckpoints,fighterCheckpoints } from "../db/schema";
import {
  ensureMatchSettlementsTable,
  escrowMatchStakes,
  getBalances,
  payoutWinnerInTransaction,
  refundMatchSettlementInTransaction,
} from "../wallet/ledger";
import type { MatchmakingSocket } from "./socketAuth";
import { generateSeed, isValidGameId, removeFromQueue, type QueueEntry } from "./queue";
import { supportsLexi, lexiduelPvpRuntime, type LexiDuelMatchCompletion } from "./lexiduelPvp";
import { spotPvpRuntime, type SpotMatchCompletion } from "./spotPvp";
import { tideglassPvpRuntime } from "./tideglassPvp";
import { energyPvpRuntime, supportsEnergy } from "./energyPvp";
import { duskPvpRuntime } from "./duskPvp";
import type { RealtimeMatchCompletion } from "./realtimeDuel";
import { initialRpsCheckpoint, parseRpsCheckpoint, type RpsCheckpoint } from "./rpsCheckpoint";
import { initialFighterCheckpoint, parseFighterCheckpoint, isFighterGame, type FighterCheckpoint } from "./fighterCheckpoint";
import { claimCasualOwner, insertCasualCheckpoint, saveCasualCheckpoint, removeCasualCheckpoint, parseContext } from "./casualCheckpoints";
import { rpsPvpRuntime, type RpsMatchCompletion } from "./rpsPvp";
import { supportsHeist, memoryHeistPvpRuntime, type MemoryHeistMatchCompletion } from "./memoryHeistPvp";
import { supportsConnect, supportsCheckers, supportsChess, turnBasedPvpRuntime } from "./turnBasedPvp";
import {
  REMATCH_POST_MATCH_WINDOW_MS,
  rematchManager,
  type RematchLaunchOutcome,
  type RematchLaunchParams,
} from "./rematch";
import { applyMatchRatingInTransaction } from "../ratings/ratingService";
import { recordCompletedMatchAnalytics } from "../analytics/productEvents";
import { displayGameScore } from "../games/playerScores";

let historyTableEnsured = false;
export async function ensureMatchesHistoryTable() {
  if (historyTableEnsured) return;
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS matches_history (
        id text PRIMARY KEY,
        game_id text NOT NULL,
        player1_id text NOT NULL,
        player2_id text NOT NULL,
        winner_id text,
        currency varchar(16) NOT NULL DEFAULT 'COINS',
        stake integer NOT NULL DEFAULT 0,
        seed bigint NOT NULL,
        input_log_p1 jsonb,
        input_log_p2 jsonb,
        score_p1 integer NOT NULL DEFAULT 0,
        score_p2 integer NOT NULL DEFAULT 0,
        status varchar(16) NOT NULL DEFAULT 'ACTIVE',
        status_reason text,
        created_at timestamp with time zone NOT NULL DEFAULT NOW(),
        started_at timestamp with time zone,
        ended_at timestamp with time zone
      );
      ALTER TABLE matches_history ALTER COLUMN seed TYPE bigint;
      ALTER TABLE matches_history ADD COLUMN IF NOT EXISTS started_at timestamp with time zone;
      ALTER TABLE matches_history ADD COLUMN IF NOT EXISTS ended_at timestamp with time zone;
      ALTER TABLE matches_history ADD COLUMN IF NOT EXISTS competition_instance_id text;
      CREATE INDEX IF NOT EXISTS idx_matches_p1 ON matches_history (player1_id);
      CREATE INDEX IF NOT EXISTS idx_matches_p2 ON matches_history (player2_id);
      CREATE INDEX IF NOT EXISTS idx_matches_p1_created_id ON matches_history (player1_id, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_matches_p2_created_id ON matches_history (player2_id, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_matches_input_logs_prune ON matches_history (created_at, id) WHERE (input_log_p1 IS NOT NULL OR input_log_p2 IS NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_matches_game ON matches_history (game_id);
      CREATE INDEX IF NOT EXISTS idx_matches_status ON matches_history (status);
      CREATE INDEX IF NOT EXISTS idx_matches_created ON matches_history (created_at);
    `);
    historyTableEnsured = true;
  } catch {
    // Table may already exist
  }
}

// Grace window a player gets to submit a score once their opponent already
// has, before the match is resolved as a forfeit against them. Anchored at
// first submission rather than match start: these games have no fixed round
// length (they end on collision/game-over, not a clock), so a flat timer
// from match creation would risk cutting off a legitimately long, skilled
// run. Starting the clock only once someone is actually waiting means it can
// never fire against a run that's still honestly in progress when the match
// began — it only ever protects whoever already finished.
//
// 120s is generous relative to this project's own 60-180s round-length
// target (see PROGRESS.md's project summary), so it shouldn't cut off a
// top-of-range legitimate run. Deliberately not a void on timeout: the
// submitted score wins outright. Voiding would let a losing player's
// dominant strategy (don't submit, avoid the loss) succeed anyway; forfeit
// closes that off — submit and you have a shot at winning or tying, don't
// submit and you lose outright.
export const FORFEIT_GRACE_MS = 120_000;
export const RECONNECT_GRACE_MS = 10_000;
export const NO_SHOW_ABORT_MS = 20_000;
export const ARCADE_WATCHDOG_MS = 10 * 60_000;

let noShowAbortMsOverrideForTests: number | null = null;
let arcadeWatchdogMsOverrideForTests: number | null = null;
let reconnectGraceMsOverrideForTests: number | null = null;

export function configureMatchTimersForTests(options: {
  noShowAbortMs?: number | null;
  arcadeWatchdogMs?: number | null;
  reconnectGraceMs?: number | null;
}): void {
  if (process.env.NODE_ENV !== "test") throw new Error("Match timer test controls require NODE_ENV=test.");
  if ("noShowAbortMs" in options) noShowAbortMsOverrideForTests = options.noShowAbortMs ?? null;
  if ("arcadeWatchdogMs" in options) arcadeWatchdogMsOverrideForTests = options.arcadeWatchdogMs ?? null;
  if ("reconnectGraceMs" in options) reconnectGraceMsOverrideForTests = options.reconnectGraceMs ?? null;
}

function effectiveNoShowAbortMs(): number {
  return noShowAbortMsOverrideForTests ?? NO_SHOW_ABORT_MS;
}

function effectiveArcadeWatchdogMs(): number {
  return arcadeWatchdogMsOverrideForTests ?? ARCADE_WATCHDOG_MS;
}

function effectiveReconnectGraceMs(): number {
  return reconnectGraceMsOverrideForTests ?? RECONNECT_GRACE_MS;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as { unref: () => void }).unref();
  }
}

type AbortResolutionInfo = {
  abortCode: MatchAbortCode;
  reason: string;
  statusReason: string;
};

type SubmittedResult = {
  settlementRank?: number;
  score: number;
  reason: string;
};

type MatchPlayer = {
  awaitingTransport?: boolean;
  controllerId?: string;
  socket: MatchmakingSocket;
  userId: string;
  username: string;
  result: SubmittedResult | null;
  // Keep verified round or chart scores from a forfeited seat for display and history.
  // Only result participates in settlement, including on a database retry.
  directPvpForfeit?: { score: number; reason: "forfeit" | "disconnect" };
};

export type LiveMatchMode = "PvP" | "Friend" | "Tournament" | "Competition";

export type LiveActiveMatchRecord = {
  matchId: string;
  gameId: string;
  mode: LiveMatchMode;
  players: Array<{ userId: string; username: string }>;
  startedAt: string;
  elapsedSeconds: number;
};

let casualOwner:string | undefined;
type MatchState = {
  checkpointOwner?:string;
  prism?: PrismDuel | TowerDuel | BlitzDuel | SnakeDuel | SudokuDuel;
  prismTimer?: ReturnType<typeof setInterval>;
  id: string;
  gameId: string;
  mode: LiveMatchMode;
  startedAt: number;
  seed: number;
  currency: "COINS";
  stake: number;
  players: [MatchPlayer, MatchPlayer];
  presenceGated: boolean;
  joinedUserIds: Set<string>;
  noShowTimer: ReturnType<typeof setTimeout> | null;
  watchdogTimer: ReturnType<typeof setTimeout> | null;
  forfeitTimer: ReturnType<typeof setTimeout> | null;
  resolutionInFlight: boolean;
  resolutionAttempts: number;
  resolutionRetryTimer: ReturnType<typeof setTimeout> | null;
  rematchOfMatchId: string | null;
  customRules?: FriendMatchRules;
};

export const MAX_TERMINAL_RESOLUTION_ATTEMPTS = 4;
export const TERMINAL_RESOLUTION_RETRY_BASE_MS = 1_000;
export const TERMINAL_RESOLUTION_RETRY_MAX_MS = 4_000;

let terminalResolutionFailureInjectorForTests: ((matchId: string, attempt: number) => void | Promise<void>) | null = null;
let terminalResolutionRetryDelayOverrideForTests: number | null = null;

export function configureTerminalResolutionRetryForTests(options: {
  failureInjector?: ((matchId: string, attempt: number) => void | Promise<void>) | null;
  retryDelayMs?: number | null;
}): void {
  if (process.env.NODE_ENV !== "test") throw new Error("Terminal resolution test controls require NODE_ENV=test.");
  terminalResolutionFailureInjectorForTests = options.failureInjector ?? null;
  terminalResolutionRetryDelayOverrideForTests = options.retryDelayMs ?? null;
}

export function terminalResolutionRetryDelayMs(attempts: number): number {
  if (terminalResolutionRetryDelayOverrideForTests !== null) return terminalResolutionRetryDelayOverrideForTests;
  return Math.min(
    TERMINAL_RESOLUTION_RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1),
    TERMINAL_RESOLUTION_RETRY_MAX_MS,
  );
}

export function isRetryableTerminalResolutionError(error: unknown): boolean {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code ?? "")
    : "";
  if (code === "40001" || code === "40P01" || code.startsWith("08") || code.startsWith("53")) return true;
  if (code.startsWith("22") || code.startsWith("23") || code.startsWith("42")) return false;

  const message = error instanceof Error ? error.message : String(error);
  return !(
    message.startsWith("Settlement conflict for match ") ||
    message.startsWith("Durable match ") ||
    message.startsWith("Invalid currency:") ||
    message.includes("must be a positive integer") ||
    message.startsWith("A player cannot escrow both sides") ||
    message.startsWith("Partial escrow invariant violation")
  );
}

function sanitizedError(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return raw
    .replace(/(postgres(?:ql)?:\/\/)([^\s/@:]+)(?::[^\s/@]*)?@/gi, "$1[REDACTED]@")
    .replace(/\b(password|passwd|pwd)\s*[=:]\s*[^\s,;]+/gi, "$1=[REDACTED]");
}

// In-memory only, same reasoning as queue.ts — see PROGRESS.md for what a
// server restart does to an in-progress match (state is simply gone; both
// sockets drop, each client shows "connection lost").
const matches = new Map<string, MatchState>();
// Reverse index so a disconnecting/submitting socket can find its match
// without scanning every match in the process.
const socketToMatch = new Map<MatchmakingSocket, string>();
// Map key `${matchId}:${userId}` -> disconnect grace period timer
const disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
// Users currently inside an in-flight createMatch DB transaction (tracked synchronously
// before the first await until after the match is registered in `matches` or cleaned up).
const inFlightMatchUsers = new Set<string>();

export function isUserInActiveMatch(userId: string): boolean {
  for (const match of matches.values()) {
    if (match.players[0].userId === userId || match.players[1].userId === userId) {
      return true;
    }
  }
  return false;
}

export function isUserInActiveOrInFlightMatch(userId: string): boolean {
  return inFlightMatchUsers.has(userId) || isUserInActiveMatch(userId);
}

function playerFor(match: MatchState, socket: MatchmakingSocket): MatchPlayer | null {
  if (match.players[0].socket === socket) return match.players[0];
  if (match.players[1].socket === socket) return match.players[1];
  return null;
}

function playerForUserId(match: MatchState, userId: string): MatchPlayer | null {
  if (match.players[0].userId === userId) return match.players[0];
  if (match.players[1].userId === userId) return match.players[1];
  return null;
}

function otherPlayer(match: MatchState, socket: MatchmakingSocket): MatchPlayer {
  return match.players[0].socket === socket ? match.players[1] : match.players[0];
}

function toPlayerResult(gameId: string, player: MatchPlayer, disconnectedPlayer?: MatchPlayer): PlayerResult {
  if (!player.result) {
    if (player.directPvpForfeit) {
      return { username: player.username, ...player.directPvpForfeit, status: "forfeited" };
    }
    if (disconnectedPlayer && player.userId !== disconnectedPlayer.userId) {
      return { username: player.username, score: null, reason: null, status: "opponent_disconnected" };
    }
    return { username: player.username, score: null, reason: null, status: "forfeited" };
  }
  return {
    username: player.username,
    score: displayGameScore(gameId, player.result.score, "history"),
    reason: player.result.reason,
    status: "completed",
  };
}

function toSidedSubmission(player: MatchPlayer): SidedSubmission {
  if (!player.result) return null;
  return { score: player.result.settlementRank ?? player.result.score };
}

function usesBoardSettlement(gameId: string): boolean {
  return gameId === "blitz-chess" || gameId === "checkers" || gameId === "connect-4";
}

function cancelDisconnectTimers(match: MatchState): void {
  for (const player of match.players) {
    const timerKey = `${match.id}:${player.userId}`;
    const timer = disconnectTimers.get(timerKey);
    if (timer) {
      clearTimeout(timer);
      disconnectTimers.delete(timerKey);
    }
  }
}

function realtimeDuel(gameId: string) {
  if (energyPvpRuntime.isSupported(gameId)) return energyPvpRuntime;
  if (duskPvpRuntime.isSupported(gameId)) return duskPvpRuntime;
}

function stopMatchGameplay(match: MatchState): void {
  if (match.noShowTimer) {
    clearTimeout(match.noShowTimer);
    match.noShowTimer = null;
  }
  if (match.watchdogTimer) {
    clearTimeout(match.watchdogTimer);
    match.watchdogTimer = null;
  }
  if (match.forfeitTimer) {
    clearTimeout(match.forfeitTimer);
    match.forfeitTimer = null;
  }
  cancelDisconnectTimers(match);
  clearInterval(match.prismTimer);
  turnBasedPvpRuntime.cleanupSession(match.id);
  lexiduelPvpRuntime.cleanupSession(match.id);
  spotPvpRuntime.cleanupSession(match.id);
  tideglassPvpRuntime.cleanupSession(match.id);
  realtimeDuel(match.gameId)?.cleanupSession(match.id);
  rpsPvpRuntime.cleanupSession(match.id);
  memoryHeistPvpRuntime.cleanupSession(match.id);
}

function endMatch(matchId: string): MatchState | undefined {
  const match = matches.get(matchId);
  if (!match) return undefined;
  stopMatchGameplay(match);
  if (match.resolutionRetryTimer) {
    clearTimeout(match.resolutionRetryTimer);
    match.resolutionRetryTimer = null;
  }
  matches.delete(matchId);
  for (const player of match.players) socketToMatch.delete(player.socket);
  return match;
}

export function clearAllActiveMatchTimers(): void {
  for (const match of matches.values()) {
    clearInterval(match.prismTimer);
    if (match.noShowTimer) {
      clearTimeout(match.noShowTimer);
      match.noShowTimer = null;
    }
    if (match.watchdogTimer) {
      clearTimeout(match.watchdogTimer);
      match.watchdogTimer = null;
    }
    if (match.forfeitTimer) {
      clearTimeout(match.forfeitTimer);
      match.forfeitTimer = null;
    }
    if (match.resolutionRetryTimer) {
      clearTimeout(match.resolutionRetryTimer);
      match.resolutionRetryTimer = null;
    }
  }
  for (const timer of disconnectTimers.values()) {
    clearTimeout(timer);
  }
  disconnectTimers.clear();
  rematchManager.clearAll();
}

export function markMatchPlayerPresent(matchId: string, userId: string): boolean {
  const match = matches.get(matchId);
  if (!match) return false;
  const player = playerForUserId(match, userId);
  if (!player) return false;
  match.joinedUserIds.add(userId);
  if (rpsPvpRuntime.isSupported(match.gameId) && match.presenceGated) rpsPvpRuntime.markQueueReady(matchId, userId);
  if (match.noShowTimer && match.joinedUserIds.size >= 2) {
    clearTimeout(match.noShowTimer);
    match.noShowTimer = null;
    if (energyPvpRuntime.isSupported(match.gameId)) startRealtimeDuel(match);
  }
  return true;
}

// Silent presence acknowledgement (Stage 4b): marks the participant present
// for a presence-gated queue match without re-emitting `matched` or any state.
export function handleMatchReady(socket: MatchmakingSocket, payload: { matchId?: unknown } | null | undefined): boolean {
  if (!payload || typeof payload.matchId !== "string" || payload.matchId.trim().length === 0) {
    return false;
  }
  return markMatchPlayerPresent(payload.matchId.trim(), socket.data.userId);
}

export async function triggerNoShowAbort(matchId: string): Promise<void> {
  const match = matches.get(matchId);
  if (!match || !match.presenceGated || match.joinedUserIds.size >= 2 || match.resolutionAttempts > 0) {
    return;
  }
  if (match.noShowTimer) {
    clearTimeout(match.noShowTimer);
    match.noShowTimer = null;
  }
  await emitResolved(match, undefined, {
    abortCode: "no_show",
    reason: "Match cancelled — opponent failed to join in time. Your stake has been refunded.",
    statusReason: "Aborted: player failed to join in time",
  });
}

export async function triggerWatchdogAbort(matchId: string): Promise<void> {
  const match = matches.get(matchId);
  if (!match || match.resolutionAttempts > 0 || match.prism instanceof BlitzDuel || match.prism instanceof SnakeDuel || match.prism instanceof SudokuDuel) return;
  if (
    turnBasedPvpRuntime.isSupported(match.gameId) ||
    lexiduelPvpRuntime.isSupported(match.gameId) ||
    spotPvpRuntime.isSupported(match.gameId) ||
    tideglassPvpRuntime.isSupported(match.gameId) ||
    realtimeDuel(match.gameId) ||
    rpsPvpRuntime.isSupported(match.gameId) ||
    memoryHeistPvpRuntime.isSupported(match.gameId)
  ) return;
  if (match.players[0].result || match.players[1].result) return;
  if (match.watchdogTimer) {
    clearTimeout(match.watchdogTimer);
    match.watchdogTimer = null;
  }
  await emitResolved(match, undefined, {
    abortCode: "watchdog",
    reason: "Match cancelled — no score was recorded in time. Your stake has been refunded.",
    statusReason: "Aborted: arcade match watchdog timeout (no scores submitted)",
  });
}

export function getMatchDebugStateForTests(matchId: string): {
  inMatches: boolean;
  socketBindings: number;
  inFlight: boolean;
  hasNoShowTimer: boolean;
  hasWatchdogTimer: boolean;
  joinedCount: number;
  presenceGated: boolean;
} {
  if (process.env.NODE_ENV !== "test") throw new Error("Match debug test controls require NODE_ENV=test.");
  const match = matches.get(matchId);
  let socketBindings = 0;
  for (const boundMatchId of socketToMatch.values()) {
    if (boundMatchId === matchId) socketBindings++;
  }
  return {
    inMatches: Boolean(match),
    socketBindings,
    inFlight: match
      ? inFlightMatchUsers.has(match.players[0].userId) || inFlightMatchUsers.has(match.players[1].userId)
      : false,
    hasNoShowTimer: Boolean(match?.noShowTimer),
    hasWatchdogTimer: Boolean(match?.watchdogTimer),
    joinedCount: match ? match.joinedUserIds.size : 0,
    presenceGated: Boolean(match?.presenceGated),
  };
}

// Emits a personalized matchResolved to each still-connected player, built
// from whatever `result` is currently on each MatchPlayer — works unchanged
// for normal, forfeit, disconnect, and abort/watchdog resolutions.
async function emitResolved(
  match: MatchState,
  disconnectedPlayer?: MatchPlayer,
  abortInfo?: AbortResolutionInfo,
): Promise<void> {
  // Freeze play and other terminal triggers before the first database attempt.
  // Only the scheduled retry may resume this decision after a transient failure.
  if (match.resolutionInFlight || match.resolutionRetryTimer) return;
  if (match.resolutionAttempts === 0) stopMatchGameplay(match);
  match.resolutionInFlight = true;
  match.resolutionAttempts++;
  const [p1, p2] = match.players;
  const r1 = toPlayerResult(match.gameId, p1, disconnectedPlayer);
  const r2 = toPlayerResult(match.gameId, p2, disconnectedPlayer);

  let outcome;
  if (abortInfo) {
    outcome = { a: "void" as const, b: "void" as const };
  } else if (disconnectedPlayer) {
    const isP1Disconnected = p1.userId === disconnectedPlayer.userId;
    const sidedOutcome = determineDisconnectOutcome(toSidedSubmission(isP1Disconnected ? p2 : p1));
    outcome = isP1Disconnected ? sidedOutcome : { a: sidedOutcome.b, b: sidedOutcome.a };
  } else {
    outcome = determineMatchOutcome(toSidedSubmission(p1), toSidedSubmission(p2));
  }

  const winnerId = outcome.a === "win" ? p1.userId : outcome.b === "win" ? p2.userId : null;
  const loserId = outcome.a === "win" ? p2.userId : outcome.b === "win" ? p1.userId : null;

  let finalStatus = "COMPLETED";
  if (abortInfo) {
    finalStatus = "ABORTED";
  } else if (disconnectedPlayer) {
    finalStatus = "DISCONNECTED";
  } else if (!p1.result || !p2.result) {
    finalStatus = "FORFEITED";
  } else if (outcome.a === "draw") {
    finalStatus = "DRAW";
  } else if (outcome.a === "void") {
    finalStatus = "VOIDED";
  }

  const statusReason = abortInfo
    ? abortInfo.statusReason
    : winnerId
      ? `Winner: ${winnerId}`
      : `Outcome: ${finalStatus}`;

  try {
    if (terminalResolutionFailureInjectorForTests) {
      await terminalResolutionFailureInjectorForTests(match.id, match.resolutionAttempts);
    }
    const balances = await db.transaction(async (tx) => {
      // Serialize every terminal attempt for this durable match row. A retry
      // after a transient failure sees ACTIVE and repeats the same transaction;
      // a duplicate after commit sees the terminal status and becomes a no-op.
      const locked = await tx.execute(sql`
        select id, status from matches_history where id = ${match.id} for update
      `);
      const row = locked.rows[0] as { id?: string; status?: string } | undefined;
      if (!row?.id) throw new Error(`Durable match ${match.id} does not exist.`);
      if (row.status !== "ACTIVE" && row.status !== "CREATED") return null;

      if(match.checkpointOwner) await removeCasualCheckpoint(tx,match.checkpointOwner,match.id,isFighterGame(match.gameId));
      let p1Balances = null;
      let p2Balances = null;
      if (match.stake > 0) {
        if (winnerId && loserId) {
          const { winnerBalances } = await payoutWinnerInTransaction(
            tx,
            winnerId,
            loserId,
            match.currency,
            match.stake,
            match.id,
          );
          if (p1.userId === winnerId) p1Balances = winnerBalances;
          else p2Balances = winnerBalances;
        } else {
          const refundStatus = finalStatus === "DRAW" ? "DRAW" : "VOIDED";
          const refunded = await refundMatchSettlementInTransaction(
            tx,
            p1.userId,
            p2.userId,
            match.currency,
            match.stake,
            match.id,
            refundStatus,
          );
          p1Balances = refunded.p1Balances;
          p2Balances = refunded.p2Balances;
        }
      }

      await tx
        .update(matchesHistory)
        .set({
          winnerId,
          scoreP1: p1.result?.score ?? p1.directPvpForfeit?.score ?? 0,
          scoreP2: p2.result?.score ?? p2.directPvpForfeit?.score ?? 0,
          status: finalStatus,
          statusReason,
          endedAt: new Date(),
        })
        .where(eq(matchesHistory.id, match.id));

      const isRatedCasualPvp =
        match.mode === "PvP" &&
        !abortInfo &&
        !p1.socket.data.isGuest &&
        !p2.socket.data.isGuest &&
        finalStatus !== "ABORTED" &&
        finalStatus !== "VOIDED" &&
        finalStatus !== "INTERRUPTED" &&
        (outcome.a === "win" || outcome.b === "win" || outcome.a === "draw");

      const ratingResult = isRatedCasualPvp
        ? await applyMatchRatingInTransaction(tx, {
            matchId: match.id,
            gameId: match.gameId,
            player1Id: p1.userId,
            player2Id: p2.userId,
            outcome: outcome.a === "win" ? "p1_win" : outcome.b === "win" ? "p2_win" : "draw",
            source: "CASUAL_PVP",
          })
        : null;

      return { p1Balances, p2Balances, ratingResult };
    });

    // A concurrent duplicate resolver that observes a terminal row must not
    // emit a second final event.
    if (!balances) {
      endMatch(match.id);
      return;
    }

    endMatch(match.id);
    if (p1.socket.connected && balances.p1Balances) {
      // @ts-expect-error custom event emission for live balance update
      p1.socket.emit("balanceUpdate", { balances: balances.p1Balances });
    }
    if (p2.socket.connected && balances.p2Balances) {
      // @ts-expect-error custom event emission for live balance update
      p2.socket.emit("balanceUpdate", { balances: balances.p2Balances });
    }
    const isRematchEligible = Boolean(
      match.mode !== "Tournament" &&
        match.mode !== "Competition" &&
        !abortInfo &&
        !disconnectedPlayer &&
        outcome.a !== "void" &&
        outcome.b !== "void" &&
        finalStatus !== "ABORTED" &&
        finalStatus !== "VOIDED" &&
        finalStatus !== "INTERRUPTED" &&
        match.customRules?.allowRematch !== false &&
        match.currency === "COINS" &&
        p1.userId !== p2.userId &&
        p1.socket.connected &&
        p2.socket.connected,
    );
    const openedRematch = isRematchEligible
      ? rematchManager.openWindow({
          matchId: match.id,
          gameId: match.gameId,
          mode: match.mode,
          currency: match.currency,
          stake: match.stake,
          customRules: match.customRules,
          p1: { userId: p1.userId, username: p1.username, socket: p1.socket },
          p2: { userId: p2.userId, username: p2.username, socket: p2.socket },
        })
      : null;
    const canRematch = Boolean(openedRematch);
    const deliverResult = (player: MatchPlayer, payload: MatchResolvedPayload) => {
      if (match.gameId === "lexiduel") lexiduelPvpRuntime.rememberResolution(player.userId, payload);
      if (match.gameId === "spot-the-difference") spotPvpRuntime.rememberResolution(player.userId, payload);
      if (tideglassPvpRuntime.isSupported(match.gameId)) tideglassPvpRuntime.rememberResolution(player.userId, payload);
      realtimeDuel(match.gameId)?.rememberResolution(player.userId, payload);
      if (rpsPvpRuntime.isSupported(match.gameId)) rpsPvpRuntime.rememberResolution(player.userId, payload);
      if (player.socket.connected) player.socket.emit("matchResolved", payload);
    };
    deliverResult(p1, {
      matchId: match.id,
      outcome: outcome.a,
      you: r1,
      opponent: r2,
      canRematch,
      ...(openedRematch
        ? {
            rematchMeta: {
              gameId: openedRematch.gameId,
              currency: openedRematch.currency,
              stake: openedRematch.stake,
              yourSeat: "p1" as const,
              yourNextSeat: "p2" as const,
              windowExpiresAt: openedRematch.windowExpiresAt,
              windowTtlMs: openedRematch.windowTtlMs,
              serverTimeMs: openedRematch.serverTimeMs,
            },
          }
        : {}),
      ...(abortInfo ? { reason: abortInfo.reason, abortCode: abortInfo.abortCode } : {}),
      ...(balances.ratingResult?.p1 ? { ratingChange: balances.ratingResult.p1 } : {}),
    });
    deliverResult(p2, {
      matchId: match.id,
      outcome: outcome.b,
      you: r2,
      opponent: r1,
      canRematch,
      ...(openedRematch
        ? {
            rematchMeta: {
              gameId: openedRematch.gameId,
              currency: openedRematch.currency,
              stake: openedRematch.stake,
              yourSeat: "p2" as const,
              yourNextSeat: "p1" as const,
              windowExpiresAt: openedRematch.windowExpiresAt,
              windowTtlMs: openedRematch.windowTtlMs,
              serverTimeMs: openedRematch.serverTimeMs,
            },
          }
        : {}),
      ...(abortInfo ? { reason: abortInfo.reason, abortCode: abortInfo.abortCode } : {}),
      ...(balances.ratingResult?.p2 ? { ratingChange: balances.ratingResult.p2 } : {}),
    });
    if (
      !abortInfo &&
      finalStatus !== "ABORTED" &&
      finalStatus !== "VOIDED" &&
      finalStatus !== "INTERRUPTED"
    ) {
      await recordCompletedMatchAnalytics({
        matchId: match.id,
        gameId: match.gameId,
        mode: match.mode,
        participants: [
          { userId: p1.userId, isGuest: Boolean(p1.socket.data.isGuest) },
          { userId: p2.userId, isGuest: Boolean(p2.socket.data.isGuest) },
        ],
        isRematch: Boolean(match.rematchOfMatchId),
        previousMatchId: match.rematchOfMatchId,
      });
    }
  } catch (err) {
    match.resolutionInFlight = false;
    if (matches.get(match.id) !== match) return;
    const fenced = err instanceof Error && ["RPS_OWNER_FENCED", "CASUAL_CHECKPOINT_MISSING"].includes(err.message);
    const retryable = !fenced && isRetryableTerminalResolutionError(err);
    // The same owner must keep settling a durable fighter result during a
    // prolonged outage. Each retry locks the owner again and delays at most 4s.
    const durableFighter = match.checkpointOwner && isFighterGame(match.gameId);
    const exhausted = !durableFighter && match.resolutionAttempts >= MAX_TERMINAL_RESOLUTION_ATTEMPTS;
    if (!retryable || exhausted) {
      logger.error(
        `[matches] Durable resolution stopped for match ${match.id} after ${match.resolutionAttempts} attempt(s): ${sanitizedError(err)}`,
      );
      endMatch(match.id);
      return;
    }

    const delayMs = terminalResolutionRetryDelayMs(match.resolutionAttempts);
    logger.error(
      `[matches] Durable resolution attempt ${match.resolutionAttempts} failed for match ${match.id}; ` +
        `retrying in ${delayMs}ms: ${sanitizedError(err)}`,
    );
    if (matches.get(match.id) === match) {
      if (match.resolutionRetryTimer) clearTimeout(match.resolutionRetryTimer);
      match.resolutionRetryTimer = setTimeout(() => {
        match.resolutionRetryTimer = null;
        void emitResolved(match, disconnectedPlayer, abortInfo);
      }, delayMs);
      unrefTimer(match.resolutionRetryTimer);
    }
  }
}

// Used by index.ts to validate a visibilityHidden report actually belongs
// to a match this socket is in, before logging it — a cheap defensive check
// against a bogus matchId, same spirit as submitScore's own matchId check.
export function isSocketInMatch(socket: MatchmakingSocket, matchId: string): boolean {
  return socketToMatch.get(socket) === matchId;
}

export function getMatchIdForSocket(socket: MatchmakingSocket): string | undefined {
  return socketToMatch.get(socket);
}

export type CreateMatchOutcome = {
  matchId: string | null;
  insufficientUserIds?: string[];
  errorMessage?: string;
};

async function createMatchInternal(
  gameId: string,
  a: QueueEntry,
  b: QueueEntry,
  seed: number,
  requestedMatchId?: string,
  mode: LiveMatchMode = "PvP",
  options?: {
    presenceGated?: boolean;
    suppressQueueErrorOnFailure?: boolean;
    rematchOfMatchId?: string | null;
    customRules?: FriendMatchRules;
  },
): Promise<CreateMatchOutcome> {
  // A direct invite or rematch may outlive its game. Reject it before escrow.
  if (!isValidGameId(gameId)) return { matchId: null, errorMessage: "This game is no longer available." };
  if (a.currency !== "COINS" || b.currency !== "COINS" || a.currency !== b.currency || a.stake !== b.stake) {
    const message = "Only matching casual Coins settings are supported.";
    if (!options?.suppressQueueErrorOnFailure) {
      a.socket.emit("queueError", { message });
      b.socket.emit("queueError", { message });
    }
    return { matchId: null, errorMessage: message };
  }

  if ((gameId === "lexiduel" && (!supportsLexi(a.socket) || !supportsLexi(b.socket))) ||
      (gameId === "connect-4" && (!supportsConnect(a.socket) || !supportsConnect(b.socket))) ||
      (gameId === "checkers" && (!supportsCheckers(a.socket) || !supportsCheckers(b.socket))) ||
      (gameId === "blitz-chess" && (!supportsChess(a.socket) || !supportsChess(b.socket))) ||
      (energyPvpRuntime.isSupported(gameId) && (!supportsEnergy(a.socket) || !supportsEnergy(b.socket))) ||
      (memoryHeistPvpRuntime.isSupported(gameId) && (!supportsHeist(a.socket) || !supportsHeist(b.socket)))) {
    const message = gameId === "lexiduel" ? "Both players must refresh LexiDuel before playing. No Coins were taken." : gameId === "connect-4" ? "Both players must refresh Connect 4 before playing. No Coins were taken." : gameId === "checkers" ? "Both players must refresh Checkers before playing. No Coins were taken." : gameId === "blitz-chess" ? "Both players must refresh Chess before playing. No Coins were taken." : gameId === "energy-fight" ? "Both players must refresh Energy Fight before playing. No Coins were taken." : "Both players must refresh Memory Heist before playing. No Coins were taken.";
    if (!options?.suppressQueueErrorOnFailure) {
      a.socket.emit("queueError", { message });
      b.socket.emit("queueError", { message });
    }
    return { matchId: null, errorMessage: message };
  }

  // Idempotent retry: an already-active match with the same requestedMatchId is a no-op.
  if (requestedMatchId && matches.has(requestedMatchId)) {
    return { matchId: null };
  }

  // Prevent concurrent match creations from double-matching or double-escrowing the same user.
  if (isAtJokerTable(a.userId) || isAtJokerTable(b.userId)) {
    return { matchId: null, errorMessage: "Finish the Joker table before starting another match." };
  }
  if (inFlightMatchUsers.has(a.userId) || inFlightMatchUsers.has(b.userId)) {
    return { matchId: null };
  }

  // SECURITY INVARIANT: Self-match guard is enforced by queue deduplication.
  // Both sides share the exact same server-issued match.seed.
  // GUEST INVARIANT: Matches involving an unauthenticated guest strictly enforce stake = 0 (Free Play).
  const isGuestMatch = Boolean(a.socket.data.isGuest || b.socket.data.isGuest);
  const currency = isGuestMatch ? "COINS" : (a.currency ?? "COINS");
  const stake = isGuestMatch ? 0 : (a.stake ?? 0);
  // Dusk owns readiness for every origin, including friend matches and rematches.
  const presenceGated = Boolean(options?.presenceGated) && !duskPvpRuntime.isSupported(gameId);
  const joinedUserIds = new Set<string>();
  if (presenceGated) {
    // Rolling-deploy compatibility: clients that did not advertise `readyAck: true`
    // in the handshake are pre-marked present so stale tabs and older tests are
    // never aborted by the no-show timer.
    if (a.socket.data.readyAck !== true) joinedUserIds.add(a.userId);
    if (b.socket.data.readyAck !== true) joinedUserIds.add(b.userId);
  }

  logger.info(
    `[matchmaking] DIAGNOSTIC createMatch: gameId=${gameId} seed=${seed} a=${a.username} b=${b.username} guestMatch=${isGuestMatch} currency=${currency} stake=${stake} mode=${mode}`,
  );

  const matchId = requestedMatchId ?? randomUUID();
  const startedAtMs = Date.now();
  const fighter = isFighterGame(gameId) ? initialFighterCheckpoint(gameId,matchId,seed,a.userId,b.userId) : null;
  const checkpoint = rpsPvpRuntime.isSupported(gameId) ? initialRpsCheckpoint(matchId,a.userId,b.userId) : null;
  const admission = checkpoint ?? fighter;
  if (admission && presenceGated) admission.queueReady = [joinedUserIds.has(a.userId), joinedUserIds.has(b.userId)];
  const match: MatchState = {
    id: matchId,
    gameId,
    mode,
    startedAt: startedAtMs,
    checkpointOwner:admission ? casualOwner : undefined,
    seed,
    currency,
    stake,
    players: [
      { socket: a.socket, userId: a.userId, username: a.username, result: null },
      { socket: b.socket, userId: b.userId, username: b.username, result: null },
    ],
    presenceGated,
    joinedUserIds,
    noShowTimer: null,
    watchdogTimer: null,
    forfeitTimer: null,
    resolutionInFlight: false,
    resolutionAttempts: 0,
    resolutionRetryTimer: null,
    rematchOfMatchId: options?.rematchOfMatchId ?? null,
    customRules: options?.customRules,
  };

  inFlightMatchUsers.add(a.userId);
  inFlightMatchUsers.add(b.userId);

  try {
    await ensureMatchesHistoryTable();
    const created = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(matchesHistory)
        .values({
          id: matchId,
          gameId,
          player1Id: a.userId,
          player2Id: b.userId,
          currency,
          stake,
          seed,
          status: "ACTIVE",
          startedAt: new Date(startedAtMs),
        })
        .onConflictDoNothing()
        .returning({ id: matchesHistory.id });

      if (inserted.length === 0) return false;
      if(admission){
        if(!match.checkpointOwner)throw Error('CASUAL_NOT_READY')
        await insertCasualCheckpoint(tx,match.checkpointOwner,admission,{
          mode,customRules:match.customRules,rematchOfMatchId:match.rematchOfMatchId,
          players:[{username:a.username,isGuest:!!a.socket.data.isGuest},{username:b.username,isGuest:!!b.socket.data.isGuest}],
        })
      }
      if (stake > 0) {
        await escrowMatchStakes(tx, a.userId, b.userId, currency, stake, matchId);
      }
      return true;
    });

    // Duplicate creation attempts are an idempotent no-op. In particular,
    // they cannot duplicate escrow or emit a second matched event.
    if (!created) return { matchId: null };

    // In-memory activation and client notification happen only after the DB
    // transaction containing the ACTIVE row and both escrow debits commits,
    // and BEFORE `finally` releases in-flight tracking (zero gap).
    matches.set(matchId, match);
    socketToMatch.set(a.socket, matchId);
    socketToMatch.set(b.socket, matchId);
    a.socket.emit("matched", {
      matchId,
      gameId,
      seed,
      opponentUsername: b.username,
      currency,
      stake,
      ...(match.customRules ? { rules: match.customRules } : {}),
    });
    b.socket.emit("matched", {
      matchId,
      gameId,
      seed,
      opponentUsername: a.username,
      currency,
      stake,
      ...(match.customRules ? { rules: match.customRules } : {}),
    });

    const isTurnBased = turnBasedPvpRuntime.isSupported(gameId);
    const isLexiDuel = lexiduelPvpRuntime.isSupported(gameId);
    const isSpot = spotPvpRuntime.isSupported(gameId);
    const isTideglass = tideglassPvpRuntime.isSupported(gameId);
    const isRealtimeDuel = Boolean(realtimeDuel(gameId));
    const isRps = rpsPvpRuntime.isSupported(gameId);
    const isMemoryHeist = memoryHeistPvpRuntime.isSupported(gameId);
    if (gameId === "competitive-sudoku" || gameId === "prism-drop" || gameId === "stack-tower" || gameId === "2048-blitz" || gameId === "neon-snake") {
      const names: [string, string] = [a.username, b.username];
      const now = performance.now();
      const { durationSec, forfeitGraceSec } = match.customRules ?? {};
      let duel: NonNullable<MatchState["prism"]>;
      switch (gameId) {
        case "competitive-sudoku": duel = new SudokuDuel(matchId, names, now); break;
        case "2048-blitz": duel = new BlitzDuel(matchId, seed, names, now, durationSec); break;
        case "neon-snake": duel = new SnakeDuel(matchId, seed, names, now, durationSec); break;
        case "stack-tower": duel = new TowerDuel(matchId, seed, names, now, forfeitGraceSec, durationSec); break;
        default: duel = new PrismDuel(matchId, seed, names, now, forfeitGraceSec);
      }
      match.prism = duel;
      const waitsForReconnect = duel instanceof TowerDuel || duel instanceof BlitzDuel || duel instanceof SnakeDuel || duel instanceof SudokuDuel;
      // Keep the terminal result during an unresolved disconnect. The player
      // can reclaim that result by rejoining before their forfeit timer fires.
      let heldFinal: ReturnType<typeof duel.advance>;
      match.prismTimer = setInterval(() => {
        const update = heldFinal ?? duel.advance();
        if (!update) return;
        if (update.timeout) {
          void emitResolved(match,undefined,{
            abortCode:"no_show", reason:"Both players need the latest game version. Refresh and try again.",
            statusReason:"Aborted: Duel ready timeout",
          });
          return;
        }
        const pending = (player:MatchPlayer) =>
          waitsForReconnect && !player.result && disconnectTimers.has(match.id+":"+player.userId);
        const waiting = update.done && match.players.some(pending);
        if (waiting && heldFinal) return;
        if (waiting) heldFinal = update;
        update.frames.forEach((frame,i) => {
          const player = match.players[i];
          if (frame.gameOver && !player.result && !pending(player)) {
            const reason = frame.sudoku ? (frame.sudoku.solvedMs !== null ? "solved" : "unsolved")
              : frame.snakeEndCause ?? frame.blitz?.cause ?? (frame.ticksRemaining
              ? frame.stack ? frame.stack.last?.grade === "miss" ? "collision" : "inactive" : "top_out"
              : "time");
            player.result = { score: frame.score, reason };
            const key = match.id + ":" + player.userId;
            clearTimeout(disconnectTimers.get(key));
            disconnectTimers.delete(key);
          }
          if (!waiting && player.socket.connected) {
            const transport = update.done && waitsForReconnect ? player.socket : player.socket.volatile;
            transport.emit("prism:frame", frame);
          }
        });
        if (update.done && !waiting) void emitResolved(match);
      }, 1000/60);
      unrefTimer(match.prismTimer);
    } else if (isTurnBased) {
      turnBasedPvpRuntime.startSession({
        matchId,
        gameId,
        seed,
        mode: mode === "Friend" ? "Friend" : mode === "Tournament" ? "Tournament" : "PvP",
        p1: { userId: a.userId, username: a.username, socket: a.socket },
        p2: { userId: b.userId, username: b.username, socket: b.socket },
        ...(typeof match.customRules?.timeControlSec === "number"
          ? { initialClockMs: match.customRules.timeControlSec * 1000 }
          : {}),
        ...(typeof match.customRules?.incrementSec === "number"
          ? { incrementMs: match.customRules.incrementSec * 1000 }
          : {}),
        onComplete: (winnerSeat, reason) => resolveTurnBasedMatch(matchId, winnerSeat, reason),
      });
    } else if (isLexiDuel) {
      lexiduelPvpRuntime.startSession({
        matchId,
        ...(typeof match.customRules?.durationSec === "number"
          ? { durationMs: match.customRules.durationSec * 1000 }
          : {}),
        ...(typeof match.customRules?.maxGuesses === "number"
          ? { maxGuesses: match.customRules.maxGuesses }
          : {}),
        p1: { userId: a.userId, username: a.username, socket: a.socket },
        p2: { userId: b.userId, username: b.username, socket: b.socket },
        onComplete: (completion) => resolveLexiDuelMatch(matchId, completion),
      });
    } else if (isSpot) {
      spotPvpRuntime.startSession({
        matchId,
        p1: { userId: a.userId, username: a.username, socket: a.socket },
        p2: { userId: b.userId, username: b.username, socket: b.socket },
        onComplete: (completion) => resolveSpotMatch(matchId, completion),
      });
    } else if (isTideglass) {
      tideglassPvpRuntime.startSession({
        matchId,
        p1: { userId: a.userId, socket: a.socket },
        p2: { userId: b.userId, socket: b.socket },
        onComplete: (completion) => resolveTideglassMatch(matchId, completion),
        onUnavailable: () => emitResolved(match, undefined, {
          abortCode: "watchdog",
          reason: "The chart could not be prepared. Match cancelled.",
          statusReason: "Aborted: Tideglass chart unavailable",
        }),
      });
    } else if (isRealtimeDuel) {
      // The second presence acknowledgement starts queue combat. Without a
      // runtime, no early inputs, damage or forfeit can race the no-show refund.
      if (!presenceGated || joinedUserIds.size === 2) startRealtimeDuel(match);
    } else if (isRps) {
      startCasualRps(match,checkpoint!);
    } else if (isMemoryHeist) {
      memoryHeistPvpRuntime.startSession({
        matchId,
        ...(typeof match.customRules?.rounds === "number"
          ? { totalRounds: match.customRules.rounds }
          : {}),
        ...(typeof match.customRules?.roundDurationSec === "number"
          ? { questionDurationMs: match.customRules.roundDurationSec * 1000 }
          : {}),
        p1: { userId: a.userId, username: a.username, socket: a.socket },
        p2: { userId: b.userId, username: b.username, socket: b.socket },
        onRenderFailure: () => emitResolved(match, undefined, {
          abortCode: "watchdog",
          reason: "The scene could not be prepared. Match cancelled.",
          statusReason: "Aborted: Memory Heist observation unavailable",
        }),
        onComplete: (completion) => resolveMemoryHeistMatch(matchId, completion),
      });
    }

    if (presenceGated && match.joinedUserIds.size < 2) {
      const noShowMs = effectiveNoShowAbortMs();
      match.noShowTimer = setTimeout(() => {
        match.noShowTimer = null;
        void triggerNoShowAbort(matchId);
      }, noShowMs);
      unrefTimer(match.noShowTimer);
    }

    if (!match.prism && !isTurnBased && !isLexiDuel && !isSpot && !isTideglass && !isRealtimeDuel && !isRps && !isMemoryHeist) {
      const watchdogMs = effectiveArcadeWatchdogMs();
      match.watchdogTimer = setTimeout(() => {
        match.watchdogTimer = null;
        void triggerWatchdogAbort(matchId);
      }, watchdogMs);
      unrefTimer(match.watchdogTimer);
    }

    return { matchId };
  } catch (err) {
    logger.error(`[matches] Match creation/escrow failed for ${matchId}:`, err);
    if (err instanceof Error && err.message.includes("insufficient")) {
      const insufficientUserIds: string[] = [];
      if (err.message.startsWith("Player 2 has insufficient")) {
        insufficientUserIds.push(b.userId);
      } else if (err.message.startsWith("Player 1 has insufficient")) {
        insufficientUserIds.push(a.userId);
        try {
          const bBalances = await getBalances(b.userId);
          if (bBalances.coins < stake) {
            insufficientUserIds.push(b.userId);
          }
        } catch {
          // If secondary balance read fails, do not blame b.
        }
      } else {
        insufficientUserIds.push(a.userId, b.userId);
      }

      const insufficientMessage = "You do not have enough COINS for this wager.";
      if (!options?.suppressQueueErrorOnFailure) {
        if (insufficientUserIds.includes(a.userId) && a.socket.connected) {
          a.socket.emit("queueError", { message: insufficientMessage });
        }
        if (insufficientUserIds.includes(b.userId) && b.socket.connected) {
          b.socket.emit("queueError", { message: insufficientMessage });
        }
      }
      return { matchId: null, insufficientUserIds, errorMessage: insufficientMessage };
    }

    const message = "Could not reserve both wagers. No match was started.";
    if (!options?.suppressQueueErrorOnFailure) {
      a.socket.emit("queueError", { message });
      b.socket.emit("queueError", { message });
    }
    return { matchId: null, errorMessage: message };
  } finally {
    inFlightMatchUsers.delete(a.userId);
    inFlightMatchUsers.delete(b.userId);
  }
}

export async function createMatchForQueue(
  gameId: string,
  a: QueueEntry,
  b: QueueEntry,
  seed: number,
  requestedMatchId?: string,
  mode: LiveMatchMode = "PvP",
): Promise<CreateMatchOutcome> {
  return createMatchInternal(gameId, a, b, seed, requestedMatchId, mode, { presenceGated: true });
}

export async function createMatch(
  gameId: string,
  a: QueueEntry,
  b: QueueEntry,
  seed: number,
  requestedMatchId?: string,
  mode: LiveMatchMode = "PvP",
  customRules?: FriendMatchRules,
): Promise<string | null> {
  const result = await createMatchInternal(gameId, a, b, seed, requestedMatchId, mode, {
    presenceGated: false,
    customRules,
  });
  return result.matchId;
}

export async function createMatchForFriend(
  gameId: string,
  a: QueueEntry,
  b: QueueEntry,
  seed: number,
  customRules?: FriendMatchRules,
): Promise<CreateMatchOutcome> {
  return createMatchInternal(gameId, a, b, seed, undefined, "Friend", {
    presenceGated: false,
    suppressQueueErrorOnFailure: true,
    customRules,
  });
}

export async function resolveTurnBasedMatch(
  matchId: string,
  winnerSeat: TurnMatchSeat | null,
  reason: TurnMatchEndReason,
): Promise<void> {
  const match = matches.get(matchId);
  if (!match || match.resolutionAttempts > 0) return;

  const [p1, p2] = match.players;
  if (usesBoardSettlement(match.gameId) && reason === "disconnect" && winnerSeat) {
    const winner = winnerSeat === "p1" ? p1 : p2;
    winner.result = { score: 1, reason };
    return emitResolved(match, winner === p1 ? p2 : p1);
  }
  if (winnerSeat === "p1") {
    p1.result = { score: 1, reason };
    p2.result = { score: 0, reason };
  } else if (winnerSeat === "p2") {
    p1.result = { score: 0, reason };
    p2.result = { score: 1, reason };
  } else {
    p1.result = { score: 1, reason };
    p2.result = { score: 1, reason };
  }

  await emitResolved(match);
}

export async function resolveLexiDuelMatch(
  matchId: string,
  completion: LexiDuelMatchCompletion,
): Promise<void> {
  await resolveDirectScoreMatch(matchId, completion);
}

export async function resolveSpotMatch(
  matchId: string,
  completion: SpotMatchCompletion,
): Promise<void> {
  const match = matches.get(matchId);
  if (!match || match.resolutionAttempts > 0) return;

  const [p1, p2] = match.players;
  const lost = completion.reason === "completed" ? undefined : completion.winnerSeat === "p1" ? p2 : p1;
  if (lost !== p1) p1.result = { score: completion.scoreP1, settlementRank: completion.rankP1, reason: completion.reason };
  if (lost !== p2) p2.result = { score: completion.scoreP2, settlementRank: completion.rankP2, reason: completion.reason };
  await emitResolved(match, completion.reason === "disconnect" ? lost : undefined);
}

export async function resolveTideglassMatch(
  matchId: string,
  completion: TideglassEndedPayload,
): Promise<void> {
  const match = matches.get(matchId);
  if (!match || !tideglassPvpRuntime.isSupported(match.gameId)) return;
  if (completion.reason === "disconnect" && completion.winnerSeat === null) {
    await emitResolved(match, undefined, {
      abortCode: "unready_disconnect",
      reason: "Match cancelled because both players disconnected.",
      statusReason: "Aborted: both Tideglass players disconnected",
    });
    return;
  }
  await resolveDirectScoreMatch(matchId, completion);
}

async function resolveRpsMatch(matchId: string, completion: RpsMatchCompletion): Promise<void> {
  const match = matches.get(matchId);
  if (!match || !rpsPvpRuntime.isSupported(match.gameId) || match.resolutionAttempts > 0) return;
  const { reason, winnerSeat, scoreP1, scoreP2 } = completion;
  if (reason === "disconnect" && !winnerSeat && match.presenceGated && match.joinedUserIds.size < 2) {
    return triggerNoShowAbort(matchId);
  }
  if (reason === "inactivity" || (reason === "disconnect" && winnerSeat === null)) {
    const inactive = reason === "inactivity";
    match.players[0].result = { score: scoreP1, reason };
    match.players[1].result = { score: scoreP2, reason };
    await emitResolved(match, undefined, {
      abortCode: inactive ? "watchdog" : "unready_disconnect",
      reason: inactive ? "Match cancelled because neither player chose a sign." : "Match cancelled because both players disconnected.",
      statusReason: inactive ? "Aborted: both Rock Paper Scissors players inactive" : "Aborted: both Rock Paper Scissors players disconnected",
    });
    return;
  }
  await resolveDirectScoreMatch(matchId, completion);
}

async function persistCasual(match: MatchState, row: FighterCheckpoint | RpsCheckpoint) {
  if (!match.checkpointOwner) throw Error("MISSING_CASUAL_OWNER");
  try {
    await saveCasualCheckpoint(match.checkpointOwner, row);
  } catch (err) {
    if (err instanceof Error && ["RPS_OWNER_FENCED", "RPS_CHECKPOINT_FENCED", "FIGHTER_CHECKPOINT_FENCED"].includes(err.message)
        && matches.get(match.id) === match) {
      endMatch(match.id);
      for (const p of match.players) if (p.socket.connected) p.socket.conn?.close();
    }
    throw err;
  }
}

function startRealtimeDuel(match: MatchState, saved?: FighterCheckpoint): void {
  if (match.resolutionAttempts || matches.get(match.id) !== match) return;
  const [a, b] = match.players;
  const runtime = realtimeDuel(match.gameId);
  if (!runtime) return;
  const dusk = runtime === duskPvpRuntime;
  runtime.startSession({
    matchId: match.id,
    seed: match.seed,
    p1: { userId: a.userId, socket: saved ? undefined : a.socket },
    p2: { userId: b.userId, socket: saved ? undefined : b.socket },
    checkpoint: saved ?? initialFighterCheckpoint(match.gameId, match.id, match.seed, a.userId, b.userId),
    recovering: !!saved,
    save: row => persistCasual(match, row),
    onComplete: completion => resolveRealtimeMatch(match.id, completion),
    readyTimeoutMs: dusk ? effectiveNoShowAbortMs() : undefined,
    onNoShow: () => emitResolved(match, undefined, {
      abortCode: "no_show",
      reason: "Match cancelled — a player failed to get ready in time. Your stake has been refunded.",
      statusReason: "Aborted: " + (dusk ? "Dusk Clash" : "Energy Fight") + " readiness timeout",
    }),
  });
}

async function resolveRealtimeMatch(matchId: string, completion: RealtimeMatchCompletion): Promise<void> {
  const match = matches.get(matchId);
  if (!match || !realtimeDuel(match.gameId) || match.resolutionAttempts > 0) return;
  const { reason, winnerSeat, scoreP1, scoreP2 } = completion;
  if (reason === "inactivity" || (reason === "disconnect" && winnerSeat === null)) {
    const inactive = reason === "inactivity";
    const title = duskPvpRuntime.isSupported(match.gameId) ? "Dusk Clash" : "Energy Fight";
    match.players[0].result = { score: scoreP1, reason };
    match.players[1].result = { score: scoreP2, reason };
    await emitResolved(match, undefined, {
      abortCode: inactive ? "watchdog" : "unready_disconnect",
      reason: inactive ? "Match cancelled because neither player moved or attacked." : "Match cancelled because both players disconnected.",
      statusReason: "Aborted: both " + title + (inactive ? " players inactive" : " players disconnected"),
    });
    return;
  }
  await resolveDirectScoreMatch(matchId, completion);
}

async function resolveDirectScoreMatch(
  matchId: string,
  completion: LexiDuelMatchCompletion | TideglassEndedPayload | RpsMatchCompletion | RealtimeMatchCompletion,
): Promise<void> {
  const match = matches.get(matchId);
  if (!match || match.resolutionAttempts > 0) return;

  const [p1, p2] = match.players;
  const { reason, winnerSeat, scoreP1, scoreP2 } = completion;
  const isForfeit = reason === "forfeit" || reason === "disconnect";
  const loser = isForfeit && winnerSeat ? (winnerSeat === "p1" ? p2 : p1) : undefined;
  if (loser && isForfeit && (tideglassPvpRuntime.isSupported(match.gameId) ||
    rpsPvpRuntime.isSupported(match.gameId) || realtimeDuel(match.gameId))) {
    loser.directPvpForfeit = { score: loser === p1 ? scoreP1 : scoreP2, reason };
  }
  p1.result = p1 === loser ? null : { score: scoreP1, reason };
  p2.result = p2 === loser ? null : { score: scoreP2, reason };
  await emitResolved(match, reason === "disconnect" ? loser : undefined);
}

export async function resolveMemoryHeistMatch(
  matchId: string,
  completion: MemoryHeistMatchCompletion,
): Promise<void> {
  const match = matches.get(matchId);
  if (!match || match.resolutionAttempts > 0) return;

  const [p1, p2] = match.players;
  // Keep the winner's encoded score. Record a forfeited seat as absent
  // so the common settlement path retains disconnect/forfeit semantics.
  const lost = completion.reason === "completed" ? undefined :
    completion.winnerSeat === "p1" ? p2 : p1;
  if (lost !== p1) p1.result = { score: completion.scoreP1, reason: completion.reason };
  if (lost !== p2) p2.result = { score: completion.scoreP2, reason: completion.reason };
  await emitResolved(match, completion.reason === "disconnect" ? lost : undefined);
}

export function prismInput(socket: MatchmakingSocket, payload: AuthorityControls) {
  const id = socketToMatch.get(socket);
  if (!id || !payload || payload.matchId !== id) return;
  const match = matches.get(id);
  if (!match?.prism || match.resolutionAttempts > 0) return;
  const player = playerFor(match, socket);
  if (!player) return;
  const accepted = match.prism.accept(match.players.indexOf(player), payload);
  if (accepted && (
    (match.prism instanceof SudokuDuel && payload.sudokuCell === undefined) ||
    (match.prism instanceof BlitzDuel && payload.blitzDir === undefined) ||
    (match.prism instanceof SnakeDuel && payload.snakeDir === undefined)
  )) {
    markMatchPlayerPresent(id, player.userId);
  }
}

export async function submitScore(socket: MatchmakingSocket, payload: SubmitScorePayload): Promise<void> {
  const matchId = socketToMatch.get(socket);
  if (!matchId || matchId !== payload.matchId) return; // stale/bogus matchId — ignore

  const match = matches.get(matchId);
  if (!match || match.resolutionAttempts > 0) return;

  if (match.prism || turnBasedPvpRuntime.isSupported(match.gameId)) return;
  // Direct PvP scores come from their server runtimes.
  if (
    lexiduelPvpRuntime.isSupported(match.gameId) ||
    spotPvpRuntime.isSupported(match.gameId) ||
    tideglassPvpRuntime.isSupported(match.gameId) ||
    realtimeDuel(match.gameId) ||
    rpsPvpRuntime.isSupported(match.gameId) ||
    memoryHeistPvpRuntime.isSupported(match.gameId)
  ) return;

  const player = playerFor(match, socket);
  if (!player || player.result) return; // not a participant, or a duplicate submission — ignore either way

  if (!Number.isSafeInteger(payload.score) || payload.score < 0 || typeof payload.reason !== "string") {
    socket.emit("queueError", { message: "The casual match result was malformed." });
    return;
  }

  player.result = {
    score: payload.score,
    reason: payload.reason,
  };
  markMatchPlayerPresent(matchId, player.userId);
  if (match.watchdogTimer) {
    clearTimeout(match.watchdogTimer);
    match.watchdogTimer = null;
  }

  const opponent = otherPlayer(match, socket);
  if (opponent.result) {
    await emitResolved(match);
    return;
  }

  const forfeitGraceMs =
    typeof match.customRules?.forfeitGraceSec === "number"
      ? match.customRules.forfeitGraceSec * 1000
      : FORFEIT_GRACE_MS;
  match.forfeitTimer = setTimeout(() => {
    const active = matches.get(matchId);
    if (active) void emitResolved(active);
  }, forfeitGraceMs);
  unrefTimer(match.forfeitTimer);
}

async function executeDisconnectForfeit(match: MatchState, disconnected: MatchPlayer): Promise<void> {
  if (match.resolutionAttempts > 0) return;
  if (match.presenceGated && !match.joinedUserIds.has(disconnected.userId)) {
    await emitResolved(match, undefined, {
      abortCode: "unready_disconnect",
      reason: "Match cancelled — opponent disconnected before joining. Your stake has been refunded.",
      statusReason: "Aborted: unready player disconnected before joining",
    });
    return;
  }
  if (spotPvpRuntime.isSupported(match.gameId)) {
    spotPvpRuntime.forfeitByDisconnect(match.id, disconnected.userId);
    return;
  }
  if (lexiduelPvpRuntime.isSupported(match.gameId)) {
    lexiduelPvpRuntime.forfeitByDisconnect(match.id, disconnected.userId);
    return;
  }
  if (memoryHeistPvpRuntime.hasSession(match.id)) {
    memoryHeistPvpRuntime.forfeitByDisconnect(match.id, disconnected.userId);
    return;
  }
  if (usesBoardSettlement(match.gameId)) {
    // A missing session means the game already ended. Never substitute
    // a generic disconnect outcome for the board runtime's decision.
    turnBasedPvpRuntime.forfeitByDisconnect(match.id, disconnected.userId);
    return;
  }
  if (tideglassPvpRuntime.isSupported(match.gameId)) {
    tideglassPvpRuntime.forfeitByDisconnect(match.id, disconnected.userId);
    return;
  }
  const runtime = realtimeDuel(match.gameId);
  if (runtime) {
    if (match.presenceGated && match.joinedUserIds.size < 2) {
      await triggerNoShowAbort(match.id);
      return;
    }
    runtime.forfeitByDisconnect(match.id, disconnected.userId);
    return;
  }
  if (rpsPvpRuntime.isSupported(match.gameId)) {
    rpsPvpRuntime.forfeitByDisconnect(match.id, disconnected.userId);
    return;
  }
  await emitResolved(match, disconnected);
}

// Handles socket disconnect with a 10s grace period (RECONNECT_GRACE_MS).
// If reconnected before grace period expires, match state resumes seamlessly.
export async function handleDisconnect(socket: MatchmakingSocket, graceMs?: number): Promise<void> {
  const effectiveGraceMs = graceMs ?? effectiveReconnectGraceMs();
  removeFromQueue(socket);
  rematchManager.handleDisconnect(socket);

  const matchId = socketToMatch.get(socket);
  if (!matchId) return;

  const match = matches.get(matchId);
  if (!match) return;

  const disconnected = playerFor(match, socket);
  if (!disconnected) return;

  if (disconnected.result || match.resolutionAttempts > 0 || rpsPvpRuntime.isRecovering(matchId) || realtimeDuel(match.gameId)?.isRecovering(matchId)) return;

  const timerKey = `${matchId}:${disconnected.userId}`;
  if (disconnectTimers.has(timerKey)) return;

  if (effectiveGraceMs <= 0) {
    await executeDisconnectForfeit(match, disconnected);
    return;
  }

  const timer = setTimeout(() => {
    disconnectTimers.delete(timerKey);
    void executeDisconnectForfeit(match, disconnected);
  }, effectiveGraceMs);
  unrefTimer(timer);

  disconnectTimers.set(timerKey, timer);
}

// An automatic retry can only follow the same controller. An explicit
// fresh page may take over after participant authorization.
function staleRetry(player: MatchPlayer, socket: MatchmakingSocket) {
  const resume = socket.handshake?.auth?.resumeControllerId;
  return !player.awaitingTransport && player.socket !== socket && resume !== undefined && resume !== (player.controllerId ?? player.socket.id);
}

function bindController(matchId: string, player: MatchPlayer, socket: MatchmakingSocket) {
  const previous = player.socket;
  if (previous === socket) return;
  player.awaitingTransport = false;
  player.controllerId = socket.handshake?.auth?.resumeControllerId ?? socket.id;
  socketToMatch.delete(previous);
  const match = matches.get(matchId);
  if (match?.prism) match.prism.rebind(match.players.indexOf(player));
  player.socket = socket;
  socketToMatch.set(socket, matchId);
  if (previous.connected) previous.emit("match:replaced", { matchId });
}

// Re-attaches a reconnected socket to an active match if within the grace window.
export function handleReconnect(userId: string, newSocket: MatchmakingSocket): boolean {
  rematchManager.rebindSocket(userId, newSocket);
  for (const [matchId, match] of matches) {
    const player = playerForUserId(match, userId);
    if (player && (!player.result || (match.prism && !match.resolutionInFlight) ||
      tideglassPvpRuntime.isSupported(match.gameId) || rpsPvpRuntime.isSupported(match.gameId) ||
      realtimeDuel(match.gameId))) {
      // Bind before Socket.IO flushes buffered inputs for a legitimate retry.
      if (match.gameId === "lexiduel" && !supportsLexi(newSocket)) return false;
      if (match.gameId === "connect-4" && !supportsConnect(newSocket)) return false;
      if (match.gameId === "checkers" && !supportsCheckers(newSocket)) return false;
      if (match.gameId === "blitz-chess" && !supportsChess(newSocket)) return false;
      if (energyPvpRuntime.isSupported(match.gameId) && !supportsEnergy(newSocket)) return false;
      if (memoryHeistPvpRuntime.isSupported(match.gameId) && !supportsHeist(newSocket)) return false;
      if (staleRetry(player, newSocket)) return false;
      const timerKey = `${matchId}:${userId}`;
      const timer = disconnectTimers.get(timerKey);
      if (timer) {
        clearTimeout(timer);
        disconnectTimers.delete(timerKey);
      }
      bindController(matchId, player, newSocket);

      const opponent = otherPlayer(match, newSocket);
      newSocket.emit("matched", {
        matchId,
        gameId: match.gameId,
        seed: match.seed,
        opponentUsername: opponent.username,
      ...((match.checkpointOwner || realtimeDuel(match.gameId))
        ? { currency: match.currency, stake: match.stake, rules: match.customRules }
        : {}),
      });
      turnBasedPvpRuntime.rebindSocket(matchId, userId, newSocket);
      lexiduelPvpRuntime.rebindSocket(matchId, userId, newSocket);
      spotPvpRuntime.rebindSocket(matchId, userId, newSocket);
      tideglassPvpRuntime.rebindSocket(matchId, userId, newSocket);
      realtimeDuel(match.gameId)?.rebindSocket(matchId, userId, newSocket);
      rpsPvpRuntime.rebindSocket(matchId, userId, newSocket);
      memoryHeistPvpRuntime.rebindSocket(matchId, userId, newSocket);
      return true;
    }
  }
  return false;
}

export function getLiveMatchForParticipant(matchId: string, userId: string): MatchLookupResponse | null {
  const match = matches.get(matchId);
  if (!match) return null;

  const viewer = playerForUserId(match, userId);
  if (!viewer) return null;

  const opponent = match.players[0].userId === userId ? match.players[1] : match.players[0];
  return {
    matchId: match.id,
    gameId: match.gameId,
    seed: match.seed,
    currency: match.currency,
    stake: match.stake,
    status: "ACTIVE",
    yourUsername: viewer.username,
    opponentUsername: opponent.username,
    startedAt: new Date(match.startedAt).toISOString(),
    endedAt: null,
    // Never expose opponent's submitted score before match resolution.
    result: null,
    turnMatchState: turnBasedPvpRuntime.getStateForUser(match.id, userId),
  };
}

// Participant join-by-matchId (Stage 2). Re-emits the same live match state
// as the reconnect path without altering handleReconnect or mutating clocks.
// Non-participants and unknown matchIds receive an identical NOT_FOUND error.
export function handleMatchJoin(socket: MatchmakingSocket, payload: { matchId?: unknown } | null | undefined): boolean {
  if (!payload || typeof payload.matchId !== "string" || payload.matchId.trim().length === 0) {
    socket.emit("match:error", {
      matchId: "",
      code: "INVALID_PAYLOAD",
      message: "Invalid match id.",
    });
    return false;
  }

  const matchId = payload.matchId.trim();
  const match = matches.get(matchId);
  const player = match ? playerForUserId(match, socket.data.userId) : null;
  if (!match && supportsLexi(socket) && lexiduelPvpRuntime.restoreResolvedMatch(socket, matchId)) return true;
  if (!match && spotPvpRuntime.restoreResolvedMatch(socket, matchId)) return true;
  if (!match && tideglassPvpRuntime.restoreResolvedMatch(socket, matchId)) return true;
  if (!match && supportsEnergy(socket) && energyPvpRuntime.restoreResolvedMatch(socket, matchId)) return true;
  if (!match && duskPvpRuntime.restoreResolvedMatch(socket, matchId)) return true;
  if (!match && rpsPvpRuntime.restoreResolvedMatch(socket, matchId)) return true;
  if (!match || !player) {
    socket.emit("match:error", {
      matchId,
      code: "NOT_FOUND",
      message: "Match not found.",
    });
    return false;
  }

  if (match.gameId === "lexiduel" && !supportsLexi(socket)) {
    socket.emit("match:error", { matchId, code: "INVALID_PAYLOAD", message: "Refresh LexiDuel to reconnect." });
    return false;
  }
  if (match.gameId === "connect-4" && !supportsConnect(socket)) {
    socket.emit("match:error", { matchId, code: "INVALID_PAYLOAD", message: "Refresh Connect 4 to reconnect." });
    return false;
  }
  if (match.gameId === "checkers" && !supportsCheckers(socket)) {
    socket.emit("match:error", { matchId, code: "INVALID_PAYLOAD", message: "Refresh Checkers to reconnect." });
    return false;
  }
  if (match.gameId === "blitz-chess" && !supportsChess(socket)) {
    socket.emit("match:error", { matchId, code: "INVALID_PAYLOAD", message: "Refresh Chess to reconnect." });
    return false;
  }
  if (energyPvpRuntime.isSupported(match.gameId) && !supportsEnergy(socket)) {
    socket.emit("match:error", { matchId, code: "INVALID_PAYLOAD", message: "Refresh Energy Fight to reconnect." });
    return false;
  }
  if (memoryHeistPvpRuntime.isSupported(match.gameId) && !supportsHeist(socket)) {
    socket.emit("match:error", { matchId, code: "INVALID_PAYLOAD", message: "Refresh Memory Heist to reconnect." });
    return false;
  }

  if (staleRetry(player, socket)) {
    socket.emit("match:replaced", { matchId });
    return false;
  }

  const timerKey = matchId + ":" + player.userId;
  const timer = disconnectTimers.get(timerKey);
  if (timer) {
    clearTimeout(timer);
    disconnectTimers.delete(timerKey);
  }

  bindController(matchId, player, socket);
  markMatchPlayerPresent(matchId, player.userId);

  const opponent = match.players[0].userId === player.userId ? match.players[1] : match.players[0];
  if (socket.connected) {
    socket.emit("matched", {
      matchId,
      gameId: match.gameId,
      seed: match.seed,
      opponentUsername: opponent.username,
      ...((match.checkpointOwner || realtimeDuel(match.gameId))
        ? { currency: match.currency, stake: match.stake, rules: match.customRules }
        : {}),
      ...(player.result && !match.prism ? { submittedScore: player.result.score } : {}),
    });
  }
  turnBasedPvpRuntime.rebindSocket(matchId, player.userId, socket);
  lexiduelPvpRuntime.rebindSocket(matchId, player.userId, socket);
  spotPvpRuntime.rebindSocket(matchId, player.userId, socket);
  tideglassPvpRuntime.rebindSocket(matchId, player.userId, socket);
  realtimeDuel(match.gameId)?.rebindSocket(matchId, player.userId, socket);
  rpsPvpRuntime.rebindSocket(matchId, player.userId, socket);
  memoryHeistPvpRuntime.rebindSocket(matchId, player.userId, socket);
  return true;
}

export function getActiveMatchesSummary() {
  return Array.from(matches.values()).map((m) => ({
    matchId: m.id,
    gameId: m.gameId,
    player1Id: m.players[0].userId,
    player1Username: m.players[0].username,
    player2Id: m.players[1].userId,
    player2Username: m.players[1].username,
    currency: m.currency,
    stake: m.stake,
    status: "ACTIVE",
  }));
}

export function getActiveMatchesLive(nowMs = Date.now()): LiveActiveMatchRecord[] {
  return Array.from(matches.values()).map((m) => ({
    matchId: m.id,
    gameId: m.gameId,
    mode: m.mode,
    players: m.players.map((p) => ({
      userId: p.userId,
      username: p.username,
    })),
    startedAt: new Date(m.startedAt).toISOString(),
    elapsedSeconds: Math.max(0, Math.floor((nowMs - m.startedAt) / 1000)),
  }));
}

function startCasualRps(match:MatchState, checkpoint:RpsCheckpoint, recovering=false) {
  const token=match.checkpointOwner
  if(!token)throw Error('MISSING_RPS_OWNER')
  const [p1,p2]=match.players
  rpsPvpRuntime.startSession({
    matchId:match.id, checkpoint,recovering,
    p1:{userId:p1.userId,socket:recovering?undefined:p1.socket},
    p2:{userId:p2.userId,socket:recovering?undefined:p2.socket},
    save: row => persistCasual(match, row),
    onComplete:completion=>resolveRpsMatch(match.id,completion),
  })
}

// No real transport exists at boot. These disconnected seat records never
// enter socketToMatch; only authenticated participant rebinds can replace them.
function restoreCasualMatch(m:typeof matchesHistory.$inferSelect, saved:typeof rpsCheckpoints.$inferSelect,token:string){
  if(saved.runId!==null||m.status!=='ACTIVE'||m.currency!=='COINS'||!m.startedAt)throw Error('INVALID_CASUAL_MATCH')
  const checkpoint = isFighterGame(m.gameId)
    ? parseFighterCheckpoint(saved.data,m.gameId,m.id,m.seed,m.player1Id,m.player2Id)
    : parseRpsCheckpoint(saved.data,m.id,m.player1Id,m.player2Id)
  if(checkpoint.revision!==saved.revision)throw Error('INVALID_CASUAL_REVISION')
  const context=parseContext(saved.context,m.stake)
  function seat(userId:string,index:0|1):MatchPlayer {
    const {username,isGuest}=context.players[index]
    const socket={connected:false,data:{userId,username,isGuest}} as MatchmakingSocket
    return {userId,username,socket,result:null,awaitingTransport:true}
  }
  const match:MatchState={
    id:m.id,gameId:m.gameId,mode:context.mode,seed:m.seed,stake:m.stake,currency:'COINS',
    players:[seat(m.player1Id,0),seat(m.player2Id,1)],checkpointOwner:token,startedAt:m.startedAt.getTime(),
    customRules:context.customRules,rematchOfMatchId:context.rematchOfMatchId,
    presenceGated: !("gameId" in checkpoint) && checkpoint.queueReady !== undefined,
    joinedUserIds: new Set([m.player1Id, m.player2Id].filter((_, i) => checkpoint.queueReady?.[i])),
    noShowTimer:null,watchdogTimer:null,forfeitTimer:null,
    resolutionInFlight:false,resolutionAttempts:0,resolutionRetryTimer:null,
  }
  endMatch(m.id)
  matches.set(m.id,match)
  if ("gameId" in checkpoint) startRealtimeDuel(match,checkpoint)
  else startCasualRps(match,checkpoint,true)
}

export function clearCheckpointedMatches(){
  for(const m of matches.values())if(m.checkpointOwner)endMatch(m.id)
}

export async function recoverOrphanMatches(): Promise<number> {
  await ensureMatchSettlementsTable();
  await ensureMatchesHistoryTable();
  const owner=await claimCasualOwner();
  casualOwner=owner;
  const activeMatches = await db.query.matchesHistory.findMany({
    where: or(eq(matchesHistory.status, "ACTIVE"), eq(matchesHistory.status, "CREATED")),
    orderBy: asc(matchesHistory.createdAt),
  });

  if (!activeMatches || activeMatches.length === 0) return 0;

  logger.info(`[matches] Found ${activeMatches.length} orphan active match(es) from previous server run. Recovering...`);

  let recoveredCount = 0;
  for (const m of activeMatches) {
    if (m.competitionInstanceId) continue; // Competition accounting has its own recovery owner.
    if(isFighterGame(m.gameId) || rpsPvpRuntime.isSupported(m.gameId)){
      const saved = isFighterGame(m.gameId)
        ? await db.query.fighterCheckpoints.findFirst({where:eq(fighterCheckpoints.matchId,m.id)})
        : await db.query.rpsCheckpoints.findFirst({where:eq(rpsCheckpoints.matchId,m.id)})
      if(saved){
        restoreCasualMatch(m,saved,owner)
        recoveredCount++
        continue
      }
      // Legacy matches created before their checkpoint migration have no game state to restore.
    }
    try {
      const now = new Date();
      await db.transaction(async (tx) => {
        const updated = await tx
          .update(matchesHistory)
          .set({
            status: "INTERRUPTED",
            statusReason: "Server restarted during active gameplay",
            endedAt: now,
          })
          .where(and(eq(matchesHistory.id, m.id), eq(matchesHistory.status, m.status)))
          .returning({ id: matchesHistory.id });
        if (!updated.length) return;

        if (m.stake > 0) {
          await refundMatchSettlementInTransaction(
            tx,
            m.player1Id,
            m.player2Id,
            m.currency as "COINS",
            m.stake,
            m.id,
            "VOIDED",
          );
        }
      });
      endMatch(m.id);
      recoveredCount++;
    } catch (err) {
      logger.error(`[matches] Failed to recover orphan match ${m.id}; continuing: ${sanitizedError(err)}`);
    }
  }
  return recoveredCount;
}

export const REMATCH_WINDOW_MS = REMATCH_POST_MATCH_WINDOW_MS;

export async function createMatchForRematch(params: RematchLaunchParams): Promise<RematchLaunchOutcome> {
  if (isUserInActiveOrInFlightMatch(params.p1.userId) || isUserInActiveOrInFlightMatch(params.p2.userId)) {
    return { matchId: null, errorMessage: "A player is already in another match." };
  }
  const a: QueueEntry = {
    socket: params.p1.socket,
    userId: params.p1.userId,
    username: params.p1.username,
    currency: params.currency,
    stake: params.stake,
  };
  const b: QueueEntry = {
    socket: params.p2.socket,
    userId: params.p2.userId,
    username: params.p2.username,
    currency: params.currency,
    stake: params.stake,
  };
  return createMatchInternal(params.gameId, a, b, params.seed, undefined, params.mode, {
    presenceGated: false,
    suppressQueueErrorOnFailure: true,
    rematchOfMatchId: params.previousMatchId ?? null,
    customRules: params.customRules,
  });
}

rematchManager.configureDeps({
  isUserBusy: id => isAtJokerTable(id) || isUserInActiveOrInFlightMatch(id),
  removeFromQueue,
  generateSeed,
  launchMatch: createMatchForRematch,
});

export function handleRequestRematch(socket: MatchmakingSocket, payload: { matchId?: unknown }): void {
  rematchManager.handleLegacyRequestRematch(socket, payload);
}

export function handleDeclineRematch(socket: MatchmakingSocket, payload: { matchId?: unknown }): void {
  rematchManager.declineRematch(socket, payload);
}
