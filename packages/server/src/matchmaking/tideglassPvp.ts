import { createHmac, randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  TIDEGLASS_DURATION_MS,
  TIDEGLASS_GAME_ID,
  type MatchResolvedPayload,
  type TideglassEndedPayload,
  type TideglassEndReason,
  type TideglassErrorCode,
  type TideglassForfeitPayload,
  type TideglassPuzzle,
  type TideglassSeat,
  type TideglassStatePayload,
  type TideglassSubmitPayload,
  type TideglassSyncPayload,
} from "@derasarium/shared";
import { isSolution, makePuzzle } from "../../../../games/tideglass/rules";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

const START_GRACE_MS = 2_400;
const RECEIPT_TTL_MS = 5 * 60_000;
const MAX_RECENT_RECEIPTS = 256;
const EMPTY_PUZZLE: TideglassPuzzle = { cols: 0, rows: 0, blocked: [], pairs: [] };

type Participant = { userId: string; socket?: MatchmakingSocket };
type Seat = Participant & { id: TideglassSeat; score: number; puzzle: TideglassPuzzle };
type ChartSource = (round: number) => TideglassPuzzle;
type Session = {
  matchId: string;
  startsAtMs: number;
  endsAtMs: number;
  phase: TideglassStatePayload["phase"];
  timer?: ReturnType<typeof setTimeout>;
  chartFor: ChartSource;
  p1: Seat;
  p2: Seat;
  onComplete: (completion: TideglassEndedPayload) => void | Promise<void>;
  onUnavailable?: () => void | Promise<void>;
};

function privateChartSource(): ChartSource {
  // The public match seed and disclosed charts cannot predict future charts.
  const secret = randomBytes(32);
  return (round) => {
    const seed = createHmac("sha256", secret).update(String(round)).digest().readUInt32LE();
    return makePuzzle(seed, round);
  };
}

export class TideglassPvpRuntime {
  private readonly sessions = new Map<string, Session>();
  private readonly receipts = new Map<string, {
    ended: TideglassEndedPayload;
    expiresAtMs: number;
    players: Map<string, MatchResolvedPayload | null>;
  }>();
  private readonly clock: () => number;
  private readonly createChartSource: () => ChartSource;

  constructor(options: { clock?: () => number; createChartSource?: () => ChartSource } = {}) {
    this.clock = options.clock ?? (() => Math.floor(performance.timeOrigin + performance.now()));
    this.createChartSource = options.createChartSource ?? privateChartSource;
  }

  public isSupported(gameId: string): boolean {
    return gameId === TIDEGLASS_GAME_ID;
  }

  public startSession(params: {
    matchId: string;
    p1: Participant;
    p2: Participant;
    onComplete: Session["onComplete"];
    onUnavailable?: Session["onUnavailable"];
  }): boolean {
    if (this.sessions.has(params.matchId)) return false;

    const startsAtMs = this.clock() + START_GRACE_MS;
    const session: Session = {
      matchId: params.matchId,
      startsAtMs,
      endsAtMs: startsAtMs + TIDEGLASS_DURATION_MS,
      phase: "countdown",
      chartFor: this.createChartSource(),
      p1: { ...params.p1, id: "p1", score: 0, puzzle: EMPTY_PUZZLE },
      p2: { ...params.p2, id: "p2", score: 0, puzzle: EMPTY_PUZZLE },
      onComplete: params.onComplete,
      onUnavailable: params.onUnavailable,
    };
    this.sessions.set(session.matchId, session);
    this.schedule(session, session.startsAtMs);
    this.broadcast(session, this.clock());
    return true;
  }

  private schedule(session: Session, deadline: number): void {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      const now = this.clock();
      if (now < deadline) this.schedule(session, deadline);
      else this.advance(session, now);
    }, Math.max(1, deadline - this.clock()));
    session.timer.unref?.();
  }

  private advance(session: Session, now: number): void {
    if (session.phase === "ended") return;
    if (now >= session.endsAtMs) {
      const { p1, p2 } = session;
      const winner = p1.score === p2.score ? null : p1.score > p2.score ? "p1" : "p2";
      this.finish(session, winner, "completed", now);
      return;
    }
    if (session.phase === "countdown" && now >= session.startsAtMs) {
      const puzzle = this.prepareChart(session, 0);
      if (!puzzle) return;
      session.phase = "playing";
      session.p1.puzzle = puzzle;
      session.p2.puzzle = puzzle;
      this.schedule(session, session.endsAtMs);
      this.broadcast(session, now);
    }
  }

  private prepareChart(session: Session, round: number): TideglassPuzzle | undefined {
    try {
      return session.chartFor(round);
    } catch (err) {
      this.cleanupSession(session.matchId);
      logger.error("[tideglass] Chart generation failed", err);
      this.notify(session.onUnavailable);
    }
  }

  private opponent(session: Session, seat: Seat): Seat {
    return seat === session.p1 ? session.p2 : session.p1;
  }

  private emitState(session: Session, seat: Seat, now: number): void {
    if (!seat.socket?.connected) return;
    seat.socket.emit("tideglass:state", {
      matchId: session.matchId,
      yourSeat: seat.id,
      puzzle: session.phase === "playing" ? seat.puzzle : EMPTY_PUZZLE,
      round: seat.score,
      score: seat.score,
      opponentScore: this.opponent(session, seat).score,
      serverTimeMs: now,
      startsAtMs: session.startsAtMs,
      endsAtMs: session.endsAtMs,
      phase: session.phase,
    });
  }

  private broadcast(session: Session, now: number): void {
    this.emitState(session, session.p1, now);
    this.emitState(session, session.p2, now);
  }

  private error(socket: MatchmakingSocket, matchId: string, code: TideglassErrorCode, message: string): void {
    socket.emit("tideglass:error", { matchId, code, message });
  }

  private controller(socket: MatchmakingSocket, payload: TideglassSyncPayload): { session: Session; seat: Seat } | undefined {
    if (!payload || typeof payload.matchId !== "string" || !socket.connected) return;
    const session = this.sessions.get(payload.matchId);
    if (!session) return;

    const seat = [session.p1, session.p2].find((player) =>
      player.socket === socket && player.userId === socket.data.userId,
    );
    if (!seat) {
      this.error(socket, session.matchId, "NOT_A_PARTICIPANT", "This socket does not control a seat in the match.");
      return;
    }
    return { session, seat };
  }

  public handleSubmit(socket: MatchmakingSocket, payload: TideglassSubmitPayload): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) return false;
    const { session, seat } = controller;
    const now = this.clock();
    this.advance(session, now);

    if (session.phase === "ended") {
      this.error(socket, session.matchId, "MATCH_ENDED", "The match has ended.");
      return false;
    }
    if (session.phase !== "playing") {
      this.error(socket, session.matchId, "NOT_STARTED", "The race has not started.");
      return false;
    }
    if (payload.round !== seat.score) {
      this.error(socket, session.matchId, "WRONG_ROUND", "This submission does not match your current chart.");
      return false;
    }
    if (!isSolution(seat.puzzle, payload.paths)) {
      this.error(socket, session.matchId, "INVALID_SOLUTION", "Complete every route on the chart before submitting.");
      return false;
    }

    const next = this.prepareChart(session, seat.score + 1);
    if (!next) return false;
    seat.score++;
    seat.puzzle = next;
    this.broadcast(session, now);
    return true;
  }

  public handleForfeit(socket: MatchmakingSocket, payload: TideglassForfeitPayload): void {
    const controller = this.controller(socket, payload);
    if (!controller) return;
    const { session, seat } = controller;
    const now = this.clock();
    this.advance(session, now);
    this.finish(session, this.opponent(session, seat).id, "forfeit", now);
  }

  public handleSync(socket: MatchmakingSocket, payload: TideglassSyncPayload): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) {
      return typeof payload?.matchId === "string" && this.restoreResolvedMatch(socket, payload.matchId);
    }
    const { session, seat } = controller;
    const now = this.clock();
    const phase = session.phase;
    this.advance(session, now);
    if (session.phase === phase) this.emitState(session, seat, now);
    return true;
  }

  private receipt(matchId: string, userId: string) {
    const entry = this.receipts.get(matchId);
    if (!entry) return;
    if (entry.expiresAtMs <= this.clock()) {
      this.receipts.delete(matchId);
      return;
    }
    if (entry.players.has(userId)) return entry;
  }

  public hasCompletedReport(matchId: string, userId: string): boolean {
    return !!this.receipt(matchId, userId)?.players.get(userId);
  }

  public rememberResolution(userId: string, resolution: MatchResolvedPayload): void {
    this.receipt(resolution.matchId, userId)?.players.set(userId, {
      ...resolution, canRematch: false, rematchMeta: undefined,
    });
  }

  public restoreResolvedMatch(socket: MatchmakingSocket, matchId: string): boolean {
    if (!socket.connected) return false;
    const receipt = this.receipt(matchId, socket.data.userId);
    const resolution = receipt?.players.get(socket.data.userId);
    if (!receipt || !resolution) return false;
    socket.emit("tideglass:ended", receipt.ended);
    socket.emit("matchResolved", resolution);
    return true;
  }

  public rebindSocket(matchId: string, userId: string, socket: MatchmakingSocket): boolean {
    const session = this.sessions.get(matchId);
    if (userId !== socket.data.userId || !socket.connected) return false;
    if (!session) {
      const receipt = this.receipt(matchId, userId);
      if (!receipt) return false;
      socket.emit("tideglass:ended", receipt.ended);
      return true;
    }
    const seat = [session.p1, session.p2].find((player) => player.userId === userId);
    if (!seat) return false;
    seat.socket = socket;
    this.handleSync(socket, { matchId });
    return true;
  }

  public finishIfExpired(matchId: string): boolean {
    const session = this.sessions.get(matchId);
    const now = this.clock();
    if (!session || now < session.endsAtMs) return false;
    this.advance(session, now);
    return true;
  }

  public forfeitByDisconnect(matchId: string, userId: string): boolean {
    const session = this.sessions.get(matchId);
    if (!session) return false;
    const seat = [session.p1, session.p2].find((player) => player.userId === userId);
    if (!seat || seat.socket?.connected) return false;

    const now = this.clock();
    this.advance(session, now);
    const opponent = this.opponent(session, seat);
    this.finish(session, opponent.socket?.connected ? opponent.id : null, "disconnect", now);
    return true;
  }

  private finish(session: Session, winnerSeat: TideglassSeat | null, reason: TideglassEndReason, now: number): void {
    if (session.phase === "ended") return;
    this.cleanupSession(session.matchId);

    const result: TideglassEndedPayload = {
      matchId: session.matchId,
      winnerSeat,
      reason,
      scoreP1: session.p1.score,
      scoreP2: session.p2.score,
    };
    if (this.receipts.size >= MAX_RECENT_RECEIPTS) {
      const oldest = this.receipts.keys().next();
      if (!oldest.done) this.receipts.delete(oldest.value);
    }
    this.receipts.set(session.matchId, {
      ended: result,
      expiresAtMs: now + RECEIPT_TTL_MS,
      players: new Map([[session.p1.userId, null], [session.p2.userId, null]]),
    });
    this.broadcast(session, now);
    for (const seat of [session.p1, session.p2]) {
      if (seat.socket?.connected) seat.socket.emit("tideglass:ended", result);
    }
    this.notify(() => session.onComplete(result));
  }

  private notify(callback?: () => void | Promise<void>): void {
    try {
      void Promise.resolve(callback?.()).catch((err) => logger.error("[tideglass] Completion failed", err));
    } catch (err) {
      logger.error("[tideglass] Completion failed", err);
    }
  }

  public cleanupSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session) return;
    session.phase = "ended";
    clearTimeout(session.timer);
    this.sessions.delete(matchId);
  }

  public close(): void {
    for (const matchId of this.sessions.keys()) this.cleanupSession(matchId);
    this.receipts.clear();
  }
}

export const tideglassPvpRuntime = new TideglassPvpRuntime();
