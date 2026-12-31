import { performance } from "node:perf_hooks";
import type { MatchResolvedPayload } from "@derasarium/shared";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

const START_GRACE_MS = 2_400;
const INPUT_TTL_MS = 500;
const RECEIPT_TTL_MS = 5 * 60_000;
const MAX_RECEIPTS = 256;
const TIMESTAMP_EPSILON_MS = 0.0001;

type SeatIndex = 0 | 1;
type Reason = "completed" | "forfeit" | "disconnect" | "inactivity";
type DuelInputPayload<Input> = DuelSyncPayload & { seq: number; input: Input };
type DuelSyncPayload = { matchId: string };
type DuelState = { tick: number; done: boolean; fighters: [{ hp: number }, { hp: number }] };
type DuelStatePayload<State> = DuelSyncPayload & { seq: number; seat: SeatIndex; state: State };
type DuelEndedPayload<State> = DuelStatePayload<State> & {
  outcome: "win" | "loss" | "tie";
  winnerId: string | null;
  reason: Reason;
};
type DuelErrorPayload = DuelSyncPayload & { code: string; message: string };
type Transport = MatchmakingSocket | MatchmakingSocket["volatile"];
type Button<Input> = { [Key in keyof Input]-?: Input[Key] extends boolean ? Key : never }[keyof Input];
type DuelDefinition<Input, State> = {
  gameId: string;
  title: string;
  hz: number;
  durationMs: number;
  readyTimeoutMs?: number;
  buttons: readonly Button<Input>[];
  neutral: () => Input;
  isInput: (value: unknown) => value is Input;
  create: (seed: number) => State;
  step: (state: State, first: Input, second: Input) => void;
  resetControls: (state: State, seat: SeatIndex) => void;
  emitState: (transport: Transport, payload: DuelStatePayload<State>) => void;
  emitEnded: (socket: MatchmakingSocket, payload: DuelEndedPayload<State>) => void;
  emitError: (socket: MatchmakingSocket, payload: DuelErrorPayload) => void;
};
type Participant = { userId: string; socket?: MatchmakingSocket };
type Seat<Input> = Participant & {
  index: SeatIndex;
  ready: boolean;
  acted: boolean;
  seq: number;
  inputAt: number;
  input: Input;
  pendingButtons: Map<Button<Input>, boolean[]>;
  applied: Input;
};
export type RealtimeMatchCompletion = {
  winnerSeat: "p1" | "p2" | null;
  scoreP1: number;
  scoreP2: number;
  reason: Reason;
};
type Session<Input, State> = {
  matchId: string;
  seats: [Seat<Input>, Seat<Input>];
  state: State;
  startsAt: number | null;
  readyDeadline: number;
  onNoShow?: () => void | Promise<void>;
  timer?: ReturnType<typeof setInterval>;
  lastBroadcastTick: number;
  onComplete: (completion: RealtimeMatchCompletion) => void | Promise<void>;
};
type Receipt<State> = {
  ended: DuelEndedPayload<State>;
  expiresAt: number;
  resolution?: MatchResolvedPayload;
};

// Preserve a tap between two simulation ticks, but never accumulate a backlog
// of actions. Each button can make at most one transition per simulation tick.
function bufferButton(queue: boolean[], applied: boolean, next: boolean): void {
  if ((queue.at(-1) ?? applied) === next) return;
  if (queue.length === 2) queue.length = 1;
  if ((queue.at(-1) ?? applied) !== next) queue.push(next);
}

export class RealtimeDuelRuntime<Input extends object, State extends DuelState> {
  private readonly sessions = new Map<string, Session<Input, State>>();
  private readonly receipts = new Map<string, Map<string, Receipt<State>>>();
  private readonly tickMs: number;
  private readonly finalTick: number;

  constructor(
    private readonly game: DuelDefinition<Input, State>,
    private readonly clock: () => number = () => performance.now(),
  ) {
    this.tickMs = 1000 / game.hz;
    this.finalTick = Math.round(game.durationMs / this.tickMs);
  }

  private makeSeat(player: Participant, index: SeatIndex): Seat<Input> {
    return {
      ...player,
      index,
      ready: false,
      acted: false,
      seq: -1,
      inputAt: -Infinity,
      input: this.game.neutral(),
      pendingButtons: new Map(this.game.buttons.map(button => [button, []])),
      applied: this.game.neutral(),
    };
  }

  public isSupported(gameId: string): boolean {
    return gameId === this.game.gameId;
  }

  public startSession(params: {
    matchId: string;
    seed: number;
    p1: Participant;
    p2: Participant;
    onComplete: Session<Input, State>["onComplete"];
    onNoShow?: Session<Input, State>["onNoShow"];
    readyTimeoutMs?: number;
  }): boolean {
    if (this.sessions.has(params.matchId)) return false;

    const now = this.clock();
    const readyTimeoutMs = params.readyTimeoutMs ?? this.game.readyTimeoutMs;
    const session: Session<Input, State> = {
      matchId: params.matchId,
      seats: [this.makeSeat(params.p1, 0), this.makeSeat(params.p2, 1)],
      state: this.game.create(params.seed),
      startsAt: readyTimeoutMs === undefined ? now + START_GRACE_MS : null,
      readyDeadline: now + (readyTimeoutMs ?? START_GRACE_MS),
      onNoShow: params.onNoShow,
      lastBroadcastTick: 0,
      onComplete: params.onComplete,
    };
    this.sessions.set(session.matchId, session);
    session.timer = setInterval(() => this.advance(session, this.clock()), this.tickMs);
    session.timer.unref();
    this.broadcast(session, true);
    return true;
  }

  private clearControls(session: Session<Input, State>, seat: Seat<Input>): void {
    if (seat.inputAt === -Infinity) return;
    seat.inputAt = -Infinity;
    seat.input = this.game.neutral();
    seat.applied = this.game.neutral();
    for (const queue of seat.pendingButtons.values()) queue.length = 0;
    this.game.resetControls(session.state, seat.index);
  }

  private consumeInput(session: Session<Input, State>, seat: Seat<Input>, tickAt: number): Input {
    if (!seat.socket?.connected || tickAt - seat.inputAt > INPUT_TTL_MS) {
      this.clearControls(session, seat);
      return seat.applied;
    }
    const next = { ...seat.input };
    for (const [button, queue] of seat.pendingButtons) {
      next[button] = (queue.shift() ?? seat.applied[button]) as Input[typeof button];
    }
    seat.applied = next;
    if (Object.values(next).some(Boolean)) seat.acted = true;
    return seat.applied;
  }

  private advance(session: Session<Input, State>, now: number): void {
    if (this.sessions.get(session.matchId) !== session) return;
    const { startsAt } = session;
    if (startsAt === null) {
      if (now >= session.readyDeadline) this.noShow(session);
      return;
    }
    if (now < startsAt) return;
    const tickTarget = Math.min(this.finalTick, Math.floor((now - startsAt + TIMESTAMP_EPSILON_MS) / this.tickMs));
    const [a, b] = session.seats;
    while (session.state.tick < tickTarget && !session.state.done) {
      const tickAt = startsAt + (session.state.tick + 1) * this.tickMs;
      const aInput = this.consumeInput(session, a, tickAt);
      const bInput = this.consumeInput(session, b, tickAt);
      this.game.step(session.state, aInput, bInput);
    }
    if (session.state.done || session.state.tick >= this.finalTick) {
      const [p1, p2] = session.state.fighters;
      const inactive = !a.acted && !b.acted;
      const winner = inactive || p1.hp === p2.hp ? null : p1.hp > p2.hp ? a : b;
      this.finish(session, winner, inactive ? "inactivity" : "completed", now);
    } else if (session.state.tick - session.lastBroadcastTick >= 3) {
      session.lastBroadcastTick = session.state.tick;
      this.broadcast(session, false);
    }
  }

  private snapshot(session: Session<Input, State>, seat: Seat<Input>): DuelStatePayload<State> {
    return { matchId: session.matchId, seat: seat.index, state: structuredClone(session.state), seq: seat.seq };
  }

  private emitState(session: Session<Input, State>, seat: Seat<Input>, reliable: boolean): void {
    const socket = seat.socket;
    if (!socket?.connected) return;
    const transport = reliable ? socket : socket.volatile;
    this.game.emitState(transport, this.snapshot(session, seat));
  }

  private broadcast(session: Session<Input, State>, reliable: boolean): void {
    for (const seat of session.seats) this.emitState(session, seat, reliable);
  }

  private controller(socket: MatchmakingSocket, payload: DuelSyncPayload): { session: Session<Input, State>; seat: Seat<Input> } | undefined {
    if (typeof payload?.matchId !== "string" || !socket.connected) return;
    const session = this.sessions.get(payload.matchId);
    const seat = session?.seats.find(player => player.socket === socket && player.userId === socket.data.userId);
    if (session && seat) return { session, seat };
  }

  public handleInput(socket: MatchmakingSocket, payload: DuelInputPayload<Input>): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) return false;
    const { session, seat } = controller;
    if (!this.game.isInput(payload.input) || !Number.isSafeInteger(payload.seq) || payload.seq < 0) {
      this.game.emitError(socket, {
        matchId: session.matchId,
        code: "INVALID_INPUT",
        message: "Invalid " + this.game.title + " controls.",
      });
      return false;
    }
    if (payload.seq <= seat.seq) return false;
    const now = this.clock();
    this.advance(session, now);
    if (session.startsAt === null || !this.sessions.has(session.matchId)) return false;

    seat.seq = payload.seq;
    seat.inputAt = now;
    seat.input = { ...payload.input };
    for (const [button, queue] of seat.pendingButtons) {
      bufferButton(queue, Boolean(seat.applied[button]), Boolean(seat.input[button]));
    }
    return true;
  }

  public handleSync(socket: MatchmakingSocket, payload: DuelSyncPayload): boolean {
    const controller = this.controller(socket, payload);
    if (!controller) {
      return typeof payload?.matchId === "string" && this.restoreResolvedMatch(socket, payload.matchId);
    }
    const { session, seat } = controller;
    const now = this.clock();
    if (session.startsAt === null && now >= session.readyDeadline) {
      this.noShow(session);
      return false;
    }
    seat.ready = true;
    if (session.seats.every(player => player.ready && player.socket?.connected)) {
      session.startsAt = Math.min(session.startsAt ?? now, now);
    }
    this.advance(session, now);
    if (this.sessions.has(session.matchId)) this.emitState(session, seat, true);
    return true;
  }

  public handleForfeit(socket: MatchmakingSocket, payload: DuelSyncPayload): void {
    const controller = this.controller(socket, payload);
    if (!controller) return;
    const { session, seat } = controller;
    const now = this.clock();
    this.advance(session, now);
    if (session.startsAt === null) return;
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

    if (session.startsAt === null) {
      this.noShow(session);
      return true;
    }
    const now = this.clock();
    this.advance(session, now);
    const opponent = session.seats[1 - seat.index];
    this.finish(session, opponent.socket?.connected ? opponent : null, "disconnect", now);
    return true;
  }

  private receipt(matchId: string, userId: string): Receipt<State> | undefined {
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
    this.game.emitEnded(socket, receipt.ended);
    if (receipt.resolution) socket.emit("matchResolved", receipt.resolution);
    return true;
  }

  private finish(session: Session<Input, State>, winner: Seat<Input> | null, reason: Reason, now: number): void {
    if (this.sessions.get(session.matchId) !== session) return;
    this.cleanupSession(session.matchId);
    session.state.done = true;
    if (this.receipts.size >= MAX_RECEIPTS) {
      const oldest = this.receipts.keys().next();
      if (!oldest.done) this.receipts.delete(oldest.value);
    }

    const reports = new Map<string, Receipt<State>>();
    this.receipts.set(session.matchId, reports);
    for (const seat of session.seats) {
      const ended: DuelEndedPayload<State> = {
        ...this.snapshot(session, seat),
        outcome: winner === null ? "tie" : winner === seat ? "win" : "loss",
        reason,
        winnerId: winner?.userId ?? null,
      };
      reports.set(seat.userId, { ended, expiresAt: now + RECEIPT_TTL_MS });
      if (seat.socket?.connected) this.game.emitEnded(seat.socket, ended);
    }
    const [p1, p2] = session.state.fighters;
    const completion: RealtimeMatchCompletion = {
      winnerSeat: winner === null ? null : winner.index === 0 ? "p1" : "p2",
      scoreP1: p1.hp,
      scoreP2: p2.hp,
      reason,
    };
    this.notify(() => session.onComplete(completion));
  }

  private noShow(session: Session<Input, State>): void {
    if (this.sessions.get(session.matchId) !== session) return;
    this.cleanupSession(session.matchId);
    if (session.onNoShow) this.notify(session.onNoShow);
  }

  private notify(callback: () => void | Promise<void>): void {
    const log = (error: unknown) => logger.error("[" + this.game.gameId + "] Completion failed", error);
    try {
      void Promise.resolve(callback()).catch(log);
    } catch (error) {
      log(error);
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
