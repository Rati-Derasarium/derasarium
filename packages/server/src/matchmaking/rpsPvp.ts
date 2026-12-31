import {
  RPS_GAME_ID,
  RPS_MAX_ROUNDS,
  RPS_ROUND_DURATION_MS,
  RPS_TARGET_WINS,
  isRpsSign,
  rpsOutcome,
  type MatchResolvedPayload,
  type RpsEndedPayload,
  type RpsEndReason,
  type RpsErrorCode,
  type RpsForfeitPayload,
  type RpsRoundResult,
  type RpsSign,
  type RpsStatePayload,
  type RpsSubmitPayload,
  type RpsSyncPayload,
} from "@derasarium/shared";
import { initialRpsCheckpoint, parseRpsCheckpoint, type RpsCheckpoint } from "./rpsCheckpoint";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

const RECEIPT_TTL_MS = 5 * 60_000;
const MAX_RECENT_RECEIPTS = 2_000;
const seatIds = ["p1", "p2"] as const;
type SeatId = (typeof seatIds)[number];
type SeatPlayer = { userId: string; socket?: MatchmakingSocket };
type Seat = SeatPlayer & { sign: RpsSign | null; score: number };
type Session = {
  revision: number;
  queueReady?: [boolean, boolean];
  save?: (row: RpsCheckpoint) => Promise<void>;
  queue: Array<() => void>;
  busy: boolean;
  paused?: RpsCheckpoint;
  returnBy?: number;
  matchId: string;
  seats: Record<SeatId, Seat>;
  round: number;
  deadlineAt: number;
  hardDeadlineAt: number;
  lastRound: Record<SeatId, RpsRoundResult> | null;
  timer?: ReturnType<typeof setTimeout>;
  onComplete: (completion: RpsMatchCompletion) => void | Promise<void>;
};
type Receipt = { ended: RpsEndedPayload; resolution?: MatchResolvedPayload };
type MatchReceipt = { expiresAt: number; players: Map<string, Receipt> };

export type RpsMatchCompletion = {
  winnerSeat: SeatId | null;
  scoreP1: number;
  scoreP2: number;
  reason: RpsEndReason;
};

const opponentOf = (seat: SeatId): SeatId => (seat === "p1" ? "p2" : "p1");

export class RpsPvpRuntime {
  private readonly sessions = new Map<string, Session>();
  private readonly receipts = new Map<string, MatchReceipt>();

  constructor(private readonly clock = () => performance.timeOrigin + performance.now()) {}

  public isSupported(gameId: string): boolean {
    return gameId === RPS_GAME_ID;
  }

  private listening = true;
  private readonly writes = new Set<Promise<void>>();

  // Boot recovery may begin before HTTP accepts a single connection.
  setListening(value: boolean) {
    this.listening = value;
    if (value) for (const s of this.sessions.values()) if (s.paused) this.waitForPlayers(s);
  }

  isRecovering(matchId: string) {
    return !!this.sessions.get(matchId)?.paused;
  }

  public startSession(args: {
    matchId: string;
    p1: SeatPlayer;
    p2: SeatPlayer;
    onComplete: Session["onComplete"];
    checkpoint?: RpsCheckpoint;
    save?: (row: RpsCheckpoint) => Promise<void>;
    recovering?: boolean;
  }): void {
    if (args.recovering) this.receipts.delete(args.matchId);
    if (this.sessions.has(args.matchId) || this.receipts.has(args.matchId)) return;
    const now = this.clock();
    const row = args.checkpoint
      ? parseRpsCheckpoint(args.checkpoint, args.matchId, args.p1.userId, args.p2.userId)
      : initialRpsCheckpoint(args.matchId, args.p1.userId, args.p2.userId);
    const session: Session = {
      matchId: args.matchId,
      revision: row.revision,
      queueReady: row.queueReady,
      save: args.save,
      queue: [],
      busy: false,
      seats: { p1: { ...row.p1, ...args.p1 }, p2: { ...row.p2, ...args.p2 } },
      round: row.round,
      deadlineAt: now + row.remainingMs,
      hardDeadlineAt: now + row.hardRemainingMs,
      lastRound: row.lastRound,
      onComplete: args.onComplete,
      paused: args.recovering && !row.completion ? row : undefined,
    };
    this.sessions.set(session.matchId, session);
    if (row.completion) {
      this.publishFinish(session, row.completion.winnerSeat, row.completion.reason, now);
    } else if (session.paused) {
      if (this.listening) this.waitForPlayers(session);
    } else {
      this.schedule(session);
      this.broadcast(session, now);
    }
  }

  markQueueReady(matchId: string, userId: string) {
    const s = this.sessions.get(matchId);
    if (!s?.queueReady) return;
    const index = seatIds.findIndex(id => s.seats[id].userId === userId);
    if (index < 0 || s.queueReady[index]) return;
    if (this.defer(s, () => this.markQueueReady(matchId, userId))) return;
    s.queueReady = index === 0 ? [true, s.queueReady[1]] : [s.queueReady[0], true];
    this.commit(s, this.clock(), false);
  }

  private waitForPlayers(s: Session) {
    if (!s.paused || s.timer) return;
    s.returnBy ??= this.clock() + 60_000;
    s.timer = setTimeout(() => {
      if (!s.paused || this.sessions.get(s.matchId) !== s) return;
      const a = s.seats.p1.socket?.connected,
        b = s.seats.p2.socket?.connected;
      if (this.resume(s)) return;
      // Unacknowledged queue seats are no-shows. Never create a winner receipt for them.
      const winner = s.queueReady?.includes(false) ? null : a ? "p1" : b ? "p2" : null;
      this.finish(s, winner, "disconnect", this.clock());
    }, Math.max(0, Math.ceil(s.returnBy - this.clock())));
    s.timer.unref();
    if (!this.resume(s)) this.broadcast(s, this.clock());
  }

  private resume(s: Session) {
    if (!this.listening || !s.paused || s.queueReady?.includes(false) || !s.seats.p1.socket?.connected || !s.seats.p2.socket?.connected) return false;
    const now = this.clock();
    s.deadlineAt = now + s.paused.remainingMs;
    s.hardDeadlineAt = now + s.paused.hardRemainingMs;
    s.paused = undefined;
    this.schedule(s);
    this.broadcast(s, now);
    return true;
  }

  private schedule(s: Session) {
    clearTimeout(s.timer);
    const left = Math.max(0, Math.ceil(s.deadlineAt - this.clock()));
    // A bounded clock sample also protects an abrupt kill with no shutdown hook.
    s.timer = setTimeout(
      () => {
        if (this.sessions.get(s.matchId) !== s || s.busy) return;
        const now = this.clock();
        if (!this.advance(s, now)) this.commit(s, now, false);
      },
      s.save ? Math.min(1000, left) : left,
    );
    s.timer.unref();
  }

  private snapshot(s: Session, now: number, completion: RpsMatchCompletion | null): RpsCheckpoint {
    const seat = ({ userId, sign, score }: Seat) => ({ userId, sign, score });
    return {
      version: 1,
      matchId: s.matchId,
      revision: ++s.revision,
      ...(s.queueReady ? { queueReady: s.queueReady } : {}),
      round: s.round,
      p1: seat(s.seats.p1),
      p2: seat(s.seats.p2),
      lastRound: s.lastRound,
      completion,
      remainingMs: s.paused?.remainingMs ?? Math.max(0, Math.ceil(s.deadlineAt - now)),
      hardRemainingMs: s.paused?.hardRemainingMs ?? Math.max(0, Math.ceil(s.hardDeadlineAt - now)),
    };
  }

  // Serialize transitions per duel. Pending state must never reach either socket
  // or the settlement callback before the matching database commit.
  private defer(s: Session, action: () => void) {
    if (!s.busy) return false;
    if (s.queue.length < 96) s.queue.push(action);
    return true;
  }
  private commit(s: Session, now: number, notify: boolean, completion: RpsMatchCompletion | null = null) {
    const publish = () => {
      if (this.sessions.get(s.matchId) !== s) return;
      s.busy = false;
      if (completion) {
        this.publishFinish(s, completion.winnerSeat, completion.reason, this.clock());
        return;
      }
      if (s.paused) {
        s.timer = undefined;
        if (this.listening) this.waitForPlayers(s);
      } else this.schedule(s);
      if (notify) this.broadcast(s, this.clock());
      while (!s.busy && s.queue.length && this.sessions.get(s.matchId) === s) s.queue.shift()!();
    };
    if (!s.save) {
      publish();
      return;
    }
    clearTimeout(s.timer);
    s.busy = true;
    const row = this.snapshot(s, now, completion);
    const save = s.save;
    const attempt = () => {
      const write = Promise.resolve()
        .then(() => save(row))
        .then(publish, () => {
          if (this.sessions.get(s.matchId) !== s) return;
          logger.warn("[rps] Checkpoint pending; holding publication");
          s.timer = setTimeout(attempt, 1000);
          s.timer.unref();
        });
      this.writes.add(write);
      void write.finally(() => this.writes.delete(write));
    };
    attempt();
  }

  // Snapshot the final running clock before socket teardown. In-flight writes
  // already include the accepted input and are drained by the shutdown guard.
  flush(): Promise<void> {
    for (const s of this.sessions.values()) {
      if (!s.save || s.busy || s.paused) continue;
      this.commit(s, this.clock(), false);
    }
    return Promise.all([...this.writes]).then(() => undefined);
  }

  private state(session: Session, id: SeatId, now: number): RpsStatePayload {
    const seat = session.seats[id];
    const opponent = session.seats[opponentOf(id)];
    return {
      matchId: session.matchId,
      round: session.round,
      serverTime: now,
      deadlineAt: session.paused ? now + session.paused.remainingMs : session.deadlineAt,
      ...(session.paused ? { resumeBy: session.returnBy } : {}),
      yourSign: seat.sign,
      opponentLocked: opponent.sign !== null,
      yourScore: seat.score,
      opponentScore: opponent.score,
      lastRound: session.lastRound?.[id] ?? null,
    };
  }

  private broadcast(session: Session, now: number): void {
    for (const id of seatIds) {
      const { socket } = session.seats[id];
      if (socket?.connected) socket.emit("rps:state", this.state(session, id, now));
    }
  }

  private error(socket: MatchmakingSocket, matchId: string, code: RpsErrorCode, message: string): false {
    socket.emit("rps:error", { matchId, code, message });
    return false;
  }

  private controller(socket: MatchmakingSocket, payload: RpsSyncPayload) {
    if (!socket.connected || typeof payload?.matchId !== "string") return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;
    const id = seatIds.find((seatId) => {
      const seat = session.seats[seatId];
      return seat.userId === socket.data.userId && seat.socket === socket;
    });
    if (id) return { session, id };
    this.error(socket, session.matchId, "NOT_A_PARTICIPANT", "This socket does not control a seat in the match.");
  }

  public handleSubmit(socket: MatchmakingSocket, payload: RpsSubmitPayload, receivedAt = this.clock()): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) {
      if (
        socket.connected &&
        typeof payload?.matchId === "string" &&
        this.hasCompletedReport(payload.matchId, socket.data.userId)
      ) {
        return this.error(socket, payload.matchId, "MATCH_ENDED", "The match has ended.");
      }
      return false;
    }
    const { session, id } = controller;
    if (session.paused)
      return this.error(socket, session.matchId, "WRONG_ROUND", "Waiting for both players to resume.");
    if (this.defer(session, () => this.handleSubmit(socket, payload, receivedAt))) return true;
    const now = receivedAt;
    this.advance(session, now);
    if (session.busy) return this.error(socket, session.matchId, "WRONG_ROUND", "That round has ended.");
    if (!this.sessions.has(session.matchId)) {
      return this.error(socket, session.matchId, "MATCH_ENDED", "The match has ended.");
    }
    if (payload.round !== session.round) {
      return this.error(socket, session.matchId, "WRONG_ROUND", "This choice does not match the current round.");
    }
    const seat = session.seats[id];
    if (seat.sign !== null) {
      return this.error(socket, session.matchId, "ALREADY_LOCKED", "Your choice is locked.");
    }
    if (!isRpsSign(payload.sign)) {
      return this.error(socket, session.matchId, "INVALID_SIGN", "Choose rock, paper or scissors.");
    }

    seat.sign = payload.sign;
    const { p1, p2 } = session.seats;
    if (p1.sign !== null && p2.sign !== null) {
      const outcome = rpsOutcome(p1.sign, p2.sign);
      this.resolveRound(session, outcome === "tie" ? null : outcome === "win" ? "p1" : "p2", "choices", now);
    } else {
      this.commit(session, now, true);
    }
    return true;
  }

  public handleForfeit(socket: MatchmakingSocket, payload: RpsForfeitPayload): void {
    const controller = this.controller(socket, payload);
    if (!controller) return;
    const { session, id } = controller;
    const now = this.clock();
    if (this.defer(session, () => this.handleForfeit(socket, payload))) return;
    this.advance(session, now);
    if (this.defer(session, () => this.handleForfeit(socket, payload))) return;
    this.finish(session, opponentOf(id), "forfeit", now);
  }

  public handleSync(socket: MatchmakingSocket, payload: RpsSyncPayload): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) {
      return typeof payload?.matchId === "string" && this.restoreResolvedMatch(socket, payload.matchId);
    }
    const { session, id } = controller;
    const now = this.clock();
    if (this.defer(session, () => this.handleSync(socket, payload))) return true;
    if (session.paused && this.resume(session)) return true;
    if (!this.advance(session, now)) socket.emit("rps:state", this.state(session, id, now));
    return true;
  }

  public rebindSocket(matchId: string, userId: string, socket: MatchmakingSocket): boolean {
    if (!socket.connected || socket.data.userId !== userId) return false;
    const session = this.sessions.get(matchId);
    if (!session) return this.restoreResolvedMatch(socket, matchId);
    const id = seatIds.find((seatId) => session.seats[seatId].userId === userId);
    if (!id) return false;
    session.seats[id].socket = socket;
    return this.handleSync(socket, { matchId });
  }

  public forfeitByDisconnect(matchId: string, userId: string): boolean {
    const session = this.sessions.get(matchId);
    if (!session) return false;
    const id = seatIds.find((seatId) => session.seats[seatId].userId === userId);
    if (!id || session.seats[id].socket?.connected) return false;
    const now = this.clock();
    if (session.paused || this.defer(session, () => this.forfeitByDisconnect(matchId, userId))) return true;
    this.advance(session, now);
    if (this.defer(session, () => this.forfeitByDisconnect(matchId, userId))) return true;
    const opponent = opponentOf(id);
    this.finish(session, session.seats[opponent].socket?.connected ? opponent : null, "disconnect", now);
    return true;
  }

  private advance(session: Session, now: number): boolean {
    if (session.paused || this.sessions.get(session.matchId) !== session || now < session.deadlineAt) return false;
    const { p1, p2 } = session.seats;
    const winner = p1.sign !== null ? "p1" : p2.sign !== null ? "p2" : null;
    this.resolveRound(session, winner, "timeout", now);
    return true;
  }

  private resolveRound(session: Session, winner: SeatId | null, reason: RpsRoundResult["reason"], now: number): void {
    const roundResult = (id: SeatId): RpsRoundResult => ({
      round: session.round,
      yourSign: session.seats[id].sign,
      opponentSign: reason === "choices" ? session.seats[opponentOf(id)].sign : null,
      outcome: winner === null ? "tie" : winner === id ? "win" : "loss",
      reason,
    });
    session.lastRound = { p1: roundResult("p1"), p2: roundResult("p2") };
    const { p1, p2 } = session.seats;
    p1.sign = p2.sign = null;
    if (winner !== null && ++session.seats[winner].score === RPS_TARGET_WINS) {
      this.finish(session, winner, "completed", now);
    } else if (winner === null && reason === "timeout") {
      this.finish(session, null, "inactivity", now);
    } else if (session.round >= RPS_MAX_ROUNDS || now >= session.hardDeadlineAt) {
      const leader = p1.score === p2.score ? null : p1.score > p2.score ? "p1" : "p2";
      this.finish(session, leader, "round-limit", now);
    } else {
      session.round += 1;
      session.deadlineAt = Math.min(now + RPS_ROUND_DURATION_MS, session.hardDeadlineAt);
      this.commit(session, now, true);
    }
  }

  private finish(session: Session, winnerSeat: SeatId | null, reason: RpsEndReason, now: number) {
    if (this.sessions.get(session.matchId) !== session) return;
    this.commit(session, now, false, {
      winnerSeat,
      reason,
      scoreP1: session.seats.p1.score,
      scoreP2: session.seats.p2.score,
    });
  }

  private publishFinish(session: Session, winnerSeat: SeatId | null, reason: RpsEndReason, now: number): void {
    if (this.sessions.get(session.matchId) !== session) return;
    this.cleanupSession(session.matchId);
    const winnerId = winnerSeat === null ? null : session.seats[winnerSeat].userId;
    if (this.receipts.size >= MAX_RECENT_RECEIPTS) {
      const oldest = this.receipts.keys().next();
      if (!oldest.done) this.receipts.delete(oldest.value);
    }
    const players = new Map<string, Receipt>();
    this.receipts.set(session.matchId, { expiresAt: now + RECEIPT_TTL_MS, players });
    for (const id of seatIds) {
      const { socket, userId } = session.seats[id];
      const ended: RpsEndedPayload = {
        ...this.state(session, id, now),
        outcome: winnerSeat === null ? "tie" : winnerSeat === id ? "win" : "loss",
        reason,
        winnerId,
      };
      players.set(userId, { ended });
      if (socket?.connected) socket.emit("rps:ended", ended);
    }
    const completion: RpsMatchCompletion = {
      winnerSeat,
      scoreP1: session.seats.p1.score,
      scoreP2: session.seats.p2.score,
      reason,
    };
    try {
      void Promise.resolve(session.onComplete(completion)).catch((err) =>
        logger.error("[rps] Completion failed", err),
      );
    } catch (err) {
      logger.error("[rps] Completion failed", err);
    }
  }

  private receipt(matchId: string, userId: string): Receipt | undefined {
    const entry = this.receipts.get(matchId);
    if (!entry) return;
    if (entry.expiresAt <= this.clock()) {
      this.receipts.delete(matchId);
      return;
    }
    return entry.players.get(userId);
  }

  public hasCompletedReport(matchId: string, userId: string): boolean {
    return this.receipt(matchId, userId) !== undefined;
  }

  public rememberResolution(userId: string, resolution: MatchResolvedPayload): void {
    const receipt = this.receipt(resolution.matchId, userId);
    if (receipt) receipt.resolution = { ...resolution, canRematch: false, rematchMeta: undefined };
  }

  public restoreResolvedMatch(socket: MatchmakingSocket, matchId: string): boolean {
    const receipt = socket.connected ? this.receipt(matchId, socket.data.userId) : undefined;
    if (!receipt) return false;
    socket.emit("rps:ended", receipt.ended);
    if (receipt.resolution) socket.emit("matchResolved", receipt.resolution);
    return true;
  }

  public cleanupSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session) return;
    clearTimeout(session.timer);
    this.sessions.delete(matchId);
  }

  public close(): void {
    for (const matchId of this.sessions.keys()) this.cleanupSession(matchId);
    this.receipts.clear();
  }
}

export const rpsPvpRuntime = new RpsPvpRuntime();
