import { performance } from "node:perf_hooks";
import {
  createEnergy,
  ENERGY_DURATION_MS,
  ENERGY_GAME_ID,
  ENERGY_HZ,
  isEnergyInput,
  neutralEnergy,
  resetEnergyControls,
  stepEnergy,
  type EnergyEndedPayload,
  type EnergyInput,
  type EnergyInputPayload,
  type EnergyState,
  type EnergyStatePayload,
  type EnergySyncPayload,
  type MatchResolvedPayload,
} from "@derasarium/shared";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

const START_GRACE_MS = 2_400;
const INPUT_TTL_MS = 500;
const RECEIPT_TTL_MS = 5 * 60_000;
const MAX_RECEIPTS = 256;
const TICK_MS = 1000 / ENERGY_HZ;
const FINAL_TICK = Math.round(ENERGY_DURATION_MS / TICK_MS);
const TIMESTAMP_EPSILON_MS = 0.0001;

type SeatIndex = 0 | 1;
type Reason = EnergyEndedPayload["reason"];
type Participant = { userId: string; socket?: MatchmakingSocket };
type Seat = Participant & {
  index: SeatIndex;
  ready: boolean;
  acted: boolean;
  seq: number;
  inputAt: number;
  input: EnergyInput;
  fire: boolean[];
  blink: boolean[];
  applied: EnergyInput;
};
export type EnergyMatchCompletion = {
  winnerSeat: "p1" | "p2" | null;
  scoreP1: number;
  scoreP2: number;
  reason: Reason;
};
type Session = {
  matchId: string;
  seats: [Seat, Seat];
  state: EnergyState;
  startsAt: number;
  timer?: ReturnType<typeof setInterval>;
  lastBroadcastTick: number;
  onComplete: (completion: EnergyMatchCompletion) => void | Promise<void>;
};
type Receipt = {
  ended: EnergyEndedPayload;
  expiresAt: number;
  resolution?: MatchResolvedPayload;
};

function makeSeat(player: Participant, index: SeatIndex): Seat {
  return {
    ...player,
    index,
    ready: false,
    acted: false,
    seq: -1,
    inputAt: -Infinity,
    input: neutralEnergy(),
    fire: [],
    blink: [],
    applied: neutralEnergy(),
  };
}

// Preserve a tap between two simulation ticks, but never accumulate a backlog
// of actions. Each button can make at most one transition per simulation tick.
function bufferButton(queue: boolean[], applied: boolean, next: boolean): void {
  if ((queue.at(-1) ?? applied) === next) return;
  if (queue.length === 2) queue.length = 1;
  if ((queue.at(-1) ?? applied) !== next) queue.push(next);
}

export class EnergyPvpRuntime {
  private readonly sessions = new Map<string, Session>();
  private readonly receipts = new Map<string, Map<string, Receipt>>();

  constructor(private readonly clock: () => number = () => performance.now()) {}

  public isSupported(gameId: string): boolean {
    return gameId === ENERGY_GAME_ID;
  }

  public startSession(params: {
    matchId: string;
    seed: number;
    p1: Participant;
    p2: Participant;
    onComplete: Session["onComplete"];
  }): boolean {
    if (this.sessions.has(params.matchId)) return false;

    const session: Session = {
      matchId: params.matchId,
      seats: [makeSeat(params.p1, 0), makeSeat(params.p2, 1)],
      state: createEnergy(params.seed),
      startsAt: this.clock() + START_GRACE_MS,
      lastBroadcastTick: 0,
      onComplete: params.onComplete,
    };
    this.sessions.set(session.matchId, session);
    session.timer = setInterval(() => this.advance(session, this.clock()), TICK_MS);
    session.timer.unref();
    this.broadcast(session, true);
    return true;
  }

  private clearControls(session: Session, seat: Seat): void {
    if (seat.inputAt === -Infinity) return;
    seat.inputAt = -Infinity;
    seat.input = neutralEnergy();
    seat.applied = neutralEnergy();
    seat.fire.length = 0;
    seat.blink.length = 0;
    resetEnergyControls(session.state, seat.index);
  }

  private consumeInput(session: Session, seat: Seat, tickAt: number): EnergyInput {
    if (!seat.socket?.connected || tickAt - seat.inputAt > INPUT_TTL_MS) {
      this.clearControls(session, seat);
      return seat.applied;
    }
    seat.applied = {
      x: seat.input.x,
      y: seat.input.y,
      fire: seat.fire.shift() ?? seat.applied.fire,
      blink: seat.blink.shift() ?? seat.applied.blink,
    };
    const { x, y, fire, blink } = seat.applied;
    if (x || y || fire || blink) seat.acted = true;
    return seat.applied;
  }

  private advance(session: Session, now: number): void {
    if (!this.sessions.has(session.matchId) || now < session.startsAt) return;
    const tickTarget = Math.min(FINAL_TICK, Math.floor((now - session.startsAt + TIMESTAMP_EPSILON_MS) / TICK_MS));
    const [a, b] = session.seats;
    while (session.state.tick < tickTarget && !session.state.done) {
      const tickAt = session.startsAt + (session.state.tick + 1) * TICK_MS;
      const aInput = this.consumeInput(session, a, tickAt);
      const bInput = this.consumeInput(session, b, tickAt);
      stepEnergy(session.state, aInput, bInput);
    }
    if (session.state.done || session.state.tick >= FINAL_TICK) {
      const [p1, p2] = session.state.fighters;
      const inactive = !a.acted && !b.acted;
      const winner = inactive || p1.hp === p2.hp ? null : p1.hp > p2.hp ? a : b;
      this.finish(session, winner, inactive ? "inactivity" : "completed", now);
    } else if (session.state.tick - session.lastBroadcastTick >= 3) {
      session.lastBroadcastTick = session.state.tick;
      this.broadcast(session, false);
    }
  }

  private snapshot(session: Session, seat: Seat): EnergyStatePayload {
    return { matchId: session.matchId, seat: seat.index, state: structuredClone(session.state), seq: seat.seq };
  }

  private emitState(session: Session, seat: Seat, reliable: boolean): void {
    const socket = seat.socket;
    if (!socket?.connected) return;
    const transport = reliable ? socket : socket.volatile;
    transport.emit("energy:state", this.snapshot(session, seat));
  }

  private broadcast(session: Session, reliable: boolean): void {
    for (const seat of session.seats) this.emitState(session, seat, reliable);
  }

  private controller(socket: MatchmakingSocket, payload: EnergySyncPayload): { session: Session; seat: Seat } | undefined {
    if (typeof payload?.matchId !== "string" || !socket.connected) return;
    const session = this.sessions.get(payload.matchId);
    const seat = session?.seats.find(player => player.socket === socket && player.userId === socket.data.userId);
    if (session && seat) return { session, seat };
  }

  public handleInput(socket: MatchmakingSocket, payload: EnergyInputPayload): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) return false;
    const { session, seat } = controller;
    if (!isEnergyInput(payload.input) || !Number.isSafeInteger(payload.seq) || payload.seq < 0) {
      socket.emit("energy:error", {
        matchId: session.matchId,
        code: "INVALID_INPUT",
        message: "Invalid Energy Fight controls.",
      });
      return false;
    }
    if (payload.seq <= seat.seq) return false;
    const now = this.clock();
    this.advance(session, now);
    if (!this.sessions.has(session.matchId)) return false;

    const { x, y, fire, blink } = payload.input;
    seat.seq = payload.seq;
    seat.inputAt = now;
    seat.input = { x, y, fire, blink };
    bufferButton(seat.fire, seat.applied.fire, fire);
    bufferButton(seat.blink, seat.applied.blink, blink);
    return true;
  }

  public handleSync(socket: MatchmakingSocket, payload: EnergySyncPayload): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) {
      return typeof payload?.matchId === "string" && this.restoreResolvedMatch(socket, payload.matchId);
    }
    const { session, seat } = controller;
    const now = this.clock();
    seat.ready = true;
    if (session.seats.every(player => player.ready && player.socket?.connected)) {
      session.startsAt = Math.min(session.startsAt, now);
    }
    this.advance(session, now);
    if (this.sessions.has(session.matchId)) this.emitState(session, seat, true);
    return true;
  }

  public handleForfeit(socket: MatchmakingSocket, payload: EnergySyncPayload): void {
    const controller = this.controller(socket, payload);
    if (!controller) return;
    const { session, seat } = controller;
    const now = this.clock();
    this.advance(session, now);
    this.finish(session, session.seats[1 - seat.index], "forfeit", now);
  }

  public rebindSocket(matchId: string, userId: string, socket: MatchmakingSocket): boolean {
    if (userId !== socket.data.userId || !socket.connected) return false;
    const session = this.sessions.get(matchId);
    const seat = session?.seats.find(player => player.userId === userId);
    if (!session || !seat) return this.restoreResolvedMatch(socket, matchId);

    if (seat.socket !== socket) {
      this.clearControls(session, seat);
      seat.socket = socket;
      seat.ready = false;
      seat.seq = -1;
    }
    // A socket can rebind before its gameplay listeners have been installed.
    // Only an explicit sync releases the ready countdown for this transport.
    this.emitState(session, seat, true);
    return true;
  }

  public disconnectSocket(socket: MatchmakingSocket): void {
    for (const session of this.sessions.values()) {
      const seat = session.seats.find(player => player.socket === socket);
      if (seat) {
        this.clearControls(session, seat);
        seat.ready = false;
      }
    }
  }

  public forfeitByDisconnect(matchId: string, userId: string): boolean {
    const session = this.sessions.get(matchId);
    const seat = session?.seats.find(player => player.userId === userId);
    if (!session || !seat || seat.socket?.connected) return false;

    const now = this.clock();
    this.advance(session, now);
    const opponent = session.seats[1 - seat.index];
    this.finish(session, opponent.socket?.connected ? opponent : null, "disconnect", now);
    return true;
  }

  private receipt(matchId: string, userId: string): Receipt | undefined {
    const receipt = this.receipts.get(matchId)?.get(userId);
    if (receipt && receipt.expiresAt > this.clock()) return receipt;
  }

  public hasCompletedReport(matchId: string, userId: string): boolean {
    return Boolean(this.receipt(matchId, userId));
  }

  public rememberResolution(userId: string, resolution: MatchResolvedPayload): void {
    const receipt = this.receipt(resolution.matchId, userId);
    if (receipt) receipt.resolution = { ...resolution, canRematch: false, rematchMeta: undefined };
  }

  public restoreResolvedMatch(socket: MatchmakingSocket, matchId: string): boolean {
    if (!socket.connected) return false;
    const receipt = this.receipt(matchId, socket.data.userId);
    if (!receipt) return false;
    socket.emit("energy:ended", receipt.ended);
    if (receipt.resolution) socket.emit("matchResolved", receipt.resolution);
    return true;
  }

  private finish(session: Session, winner: Seat | null, reason: Reason, now: number): void {
    if (!this.sessions.has(session.matchId)) return;
    this.cleanupSession(session.matchId);
    session.state.done = true;
    if (this.receipts.size >= MAX_RECEIPTS) {
      const oldest = this.receipts.keys().next();
      if (!oldest.done) this.receipts.delete(oldest.value);
    }

    const reports = new Map<string, Receipt>();
    this.receipts.set(session.matchId, reports);
    for (const seat of session.seats) {
      const ended: EnergyEndedPayload = {
        ...this.snapshot(session, seat),
        outcome: winner === null ? "tie" : winner === seat ? "win" : "loss",
        reason,
        winnerId: winner?.userId ?? null,
      };
      reports.set(seat.userId, { ended, expiresAt: now + RECEIPT_TTL_MS });
      if (seat.socket?.connected) seat.socket.emit("energy:ended", ended);
    }
    const [p1, p2] = session.state.fighters;
    const completion: EnergyMatchCompletion = {
      winnerSeat: winner === null ? null : winner.index === 0 ? "p1" : "p2",
      scoreP1: p1.hp,
      scoreP2: p2.hp,
      reason,
    };
    try {
      void Promise.resolve(session.onComplete(completion)).catch(err => logger.error("[energy] Completion failed", err));
    } catch (err) {
      logger.error("[energy] Completion failed", err);
    }
  }

  public cleanupSession(matchId: string): void {
    const session = this.sessions.get(matchId);
    if (!session) return;
    clearInterval(session.timer);
    this.sessions.delete(matchId);
  }

  public close(): void {
    for (const matchId of this.sessions.keys()) this.cleanupSession(matchId);
    this.receipts.clear();
  }
}

export const energyPvpRuntime = new EnergyPvpRuntime();
