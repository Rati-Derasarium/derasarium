import { performance } from "node:perf_hooks";
import { parseFighterCheckpoint, type FighterCheckpoint } from "./fighterCheckpoint";
import type { MatchResolvedPayload } from "@derasarium/shared";
import { logger } from "../utils/safeLogger";
import type { MatchmakingSocket } from "./socketAuth";

const RECOVERY_MS = 60_000;
const START_GRACE_MS = 2_400;
const INPUT_TTL_MS = 500;
const RECEIPT_TTL_MS = 5 * 60_000;
const MAX_RECEIPTS = 256;
const TIMESTAMP_EPSILON_MS = 0.0001;

type SeatIndex = 0 | 1;
type Reason = "completed" | "forfeit" | "disconnect" | "inactivity";
type DuelInputPayload<Input> = DuelSyncPayload & { seq: number; input: Input };
type DuelSyncPayload = { matchId: string };
type DuelState = FighterCheckpoint["state"];
type DuelStatePayload<State> = DuelSyncPayload & { recovering?: boolean; seq: number; seat: SeatIndex; state: State };
type DuelEndedPayload<State> = DuelStatePayload<State> & {
  outcome: "win" | "loss" | "tie";
  winnerId: string | null;
  reason: Reason;
};
type DuelErrorPayload = DuelSyncPayload & { code: string; message: string };
type Transport = MatchmakingSocket | MatchmakingSocket["volatile"];
type Button<Input> = { [Key in keyof Input]-?: NonNullable<Input[Key]> extends boolean ? Key : never }[keyof Input];
type DuelDefinition<Input, State> = {
  gameId: string;
  title: string;
  hz: number;
  durationMs: number;
  readyTimeoutMs?: number;
  buttons: readonly Button<Input>[];
  acted?: (input: Input) => boolean;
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
type SavedFrame = {
  row: FighterCheckpoint;
  controllers: (MatchmakingSocket | undefined)[];
  sequences: number[];
};
type Persistence = {
  save: (row: FighterCheckpoint) => Promise<void>;
  committed: SavedFrame;
  pending?: SavedFrame;
  writing?: Promise<void>;
  draining?: boolean;
  stalledAt?: number;
};
type Session<Input, State> = {
  storage?: Persistence;
  returning: boolean;
  terminal: boolean;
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
  private listening = true;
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

  public setListening(value: boolean): void {
    this.listening = value;
    for (const session of this.sessions.values()) {
      if (session.returning) session.readyDeadline = value ? this.clock() + RECOVERY_MS : Infinity;
    }
  }

  public isRecovering(matchId: string) {
    return !!this.sessions.get(matchId)?.returning;
  }

  public startSession(params: {
    matchId: string;
    seed: number;
    p1: Participant;
    p2: Participant;
    onComplete: Session<Input, State>["onComplete"];
    onNoShow?: Session<Input, State>["onNoShow"];
    readyTimeoutMs?: number;
    checkpoint?: FighterCheckpoint;
    recovering?: boolean;
    save?: Persistence["save"];
  }): boolean {
    if (this.sessions.has(params.matchId)) return false;

    const now = this.clock();
    const readyTimeoutMs = params.readyTimeoutMs ?? this.game.readyTimeoutMs;
    const row = params.checkpoint && parseFighterCheckpoint(
      params.checkpoint, this.game.gameId, params.matchId, params.seed, params.p1.userId, params.p2.userId,
    );
    if (Boolean(row) !== Boolean(params.save) || (params.recovering && !row)) throw Error("FIGHTER_STORAGE_REQUIRED");
    const returning = !!params.recovering;
    if (returning) this.receipts.delete(params.matchId);
    const session: Session<Input, State> = {
      storage: row && params.save ? {
        save: params.save, committed: { row, controllers: [], sequences: [] },
      } : undefined,
      returning,
      terminal: false,
      matchId: params.matchId,
      seats: [this.makeSeat(params.p1, 0), this.makeSeat(params.p2, 1)],
      state: row ? structuredClone(row.state) as State : this.game.create(params.seed),
      startsAt: !returning && readyTimeoutMs === undefined ? now + START_GRACE_MS : null,
      readyDeadline: returning ? (this.listening ? now + RECOVERY_MS : Infinity) : now + (readyTimeoutMs ?? START_GRACE_MS),
      onNoShow: params.onNoShow,
      lastBroadcastTick: row?.state.tick ?? 0,
      onComplete: params.onComplete,
    };
    this.sessions.set(session.matchId, session);
    if (row) for (const seat of session.seats) seat.acted = row.acted[seat.index];
    if (row?.completion || row?.noShow) {
      session.terminal = true;
      this.publishTerminal(session, row.completion);
      return true;
    }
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
    // Moving the Energy reticle alone must not turn an idle duel into a rated game.
    if (this.game.acted?.(next) ?? Object.values(next).some(Boolean)) seat.acted = true;
    return seat.applied;
  }

  // A booted session waits for fresh, authenticated controllers. Neither
  // socket attachment alone nor wall time while the API is down counts.
  private expireRecovery(session: Session<Input, State>, now: number) {
    // Both players checked in before the deadline. Wait for the durable
    // start to finish, even if the database stalls across that deadline.
    if (now < session.readyDeadline || !this.listening || session.storage?.writing) return;
    if (!session.storage?.committed.row.started) return this.noShow(session);
    const present = session.seats.filter(seat => seat.ready && seat.socket?.connected);
    this.finish(session, present.length === 1 ? present[0] : null, "disconnect", now);
  }

  private resumeIfReady(session: Session<Input, State>): boolean {
    if (!this.listening || !session.seats.every(player => player.ready && player.socket?.connected)) return false;
    const store = session.storage!;
    if (!store.committed.row.started) {
      // Stay paused, including controls and forfeits, until the first start
      // commits. Repeated syncs must not enqueue additional starts.
      if (!store.writing) this.enqueue(session);
      return false;
    }
    session.returning = false;
    session.startsAt = this.clock() - session.state.tick * this.tickMs;
    this.broadcast(session, true);
    return true;
  }

  private advance(session: Session<Input, State>, now: number): void {
    if (this.sessions.get(session.matchId) !== session || session.terminal || session.storage?.stalledAt !== undefined) return;
    if (session.returning) return this.expireRecovery(session, now);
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
      if (session.storage) this.enqueue(session);
      else this.broadcast(session, false);
    }
  }

  // At most one transaction in flight and one pending frame per duel. We
  // can skip intermediate frames, never an already published state or result.
  private enqueue(session: Session<Input, State>, completion: RealtimeMatchCompletion | null = null) {
    const store = session.storage!;
    const [a, b] = session.seats;
    store.pending = {
      row: {
        ...store.committed.row,
        state: structuredClone(session.state),
        acted: [a.acted, b.acted],
        started: !session.terminal || !!completion,
        queueReady: [true, true],
        noShow: session.terminal && !completion,
        completion,
      },
      controllers: [a.socket, b.socket],
      sequences: [a.seq, b.seq],
    };
    if (store.writing) return;
    store.writing = this.writeFrames(session, store);
  }

  private async writeFrames(session: Session<Input, State>, store: Persistence) {
    const live = () => this.sessions.get(session.matchId) === session;
    try {
      while (store.pending && (live() || store.draining)) {
        const frame = store.pending;
        store.pending = undefined;
        frame.row.revision = store.committed.row.revision + 1;
        for (;;) {
          try {
            await store.save(frame.row);
            break;
          } catch {
            if (!live() || store.draining) return;
            // Retry this exact revision even if the connection failed after COMMIT.
            store.stalledAt ??= this.clock();
            logger.warn("[" + this.game.gameId + "] Checkpoint pending, holding publication");
            await new Promise<void>(resolve => setTimeout(resolve, 1000).unref());
            if (!live() && !store.draining) return;
          }
        }
        store.committed = frame;
        if (!live()) continue;
        if (store.stalledAt !== undefined) {
          if (session.startsAt !== null) session.startsAt += this.clock() - store.stalledAt;
          store.stalledAt = undefined;
        }
        if (frame.row.completion || frame.row.noShow) this.publishTerminal(session, frame.row.completion);
        else if (session.returning) {
          // No controls were accepted during the write. A replacement
          // controller still needs a fresh sync before play can resume.
          frame.controllers = [];
          this.resumeIfReady(session);
        } else if (!session.terminal) this.broadcast(session, false);
      }
    } finally {
      store.writing = undefined;
    }
  }

  public async flush() {
    await Promise.all([...this.sessions.values()].map(async session => {
      const store = session.storage;
      if (!store?.writing) return;
      store.draining = true;
      try { await store.writing; }
      finally { store.draining = false; }
    }));
  }

  private snapshot(session: Session<Input, State>, seat: Seat<Input>): DuelStatePayload<State> {
    const frame = session.storage?.committed;
    return {
      matchId: session.matchId, seat: seat.index,
      state: structuredClone(frame?.row.state ?? session.state) as State,
      seq: frame ? (frame.controllers[seat.index] === seat.socket ? frame.sequences[seat.index] ?? -1 : -1) : seat.seq,
      ...(session.returning ? { recovering: true } : {}),
    };
  }

  private emitState(session: Session<Input, State>, seat: Seat<Input>, reliable: boolean): void {
    const socket = seat.socket;
    if (!socket?.connected || session.terminal) return;
    // Wait for a new controller's first committed frame after a live handover.
    const frame = session.storage?.committed;
    if (frame?.controllers.length && frame.controllers[seat.index] !== socket) return;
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
    if (session.terminal || session.storage?.stalledAt !== undefined || session.startsAt === null || !this.sessions.has(session.matchId)) return false;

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
    if (session.terminal) return false;
    if (session.returning) {
      if (!this.listening || now >= session.readyDeadline) {
        this.expireRecovery(session, now);
        return false;
      }
      seat.ready = true;
      if (!this.resumeIfReady(session)) this.emitState(session, seat, true);
      return true;
    }
    if (session.startsAt === null && now >= session.readyDeadline) {
      this.noShow(session);
      return false;
    }
    seat.ready = true;
    if (session.seats.every(player => player.ready && player.socket?.connected)) {
      const starting = session.startsAt === null || session.startsAt > now;
      session.startsAt = Math.min(session.startsAt ?? now, now);
      if (session.storage && starting) this.enqueue(session);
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
    if (session.terminal || session.startsAt === null) return;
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
    if (!session || !seat || seat.socket?.connected || session.returning || session.terminal) return false;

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
    if (this.sessions.get(session.matchId) !== session || session.terminal) return;
    session.terminal = true;
    session.returning = false;
    session.state.done = true;
    const [p1, p2] = session.state.fighters;
    const completion: RealtimeMatchCompletion = {
      winnerSeat: winner === null ? null : winner.index === 0 ? "p1" : "p2",
      scoreP1: p1.hp, scoreP2: p2.hp, reason,
    };
    if (session.storage) this.enqueue(session, completion);
    else this.publishTerminal(session, completion, now);
  }

  private publishTerminal(session: Session<Input, State>, completion: RealtimeMatchCompletion | null, now = this.clock()) {
    this.cleanupSession(session.matchId);
    if (!completion) {
      if (session.onNoShow) this.notify(session.onNoShow);
      return;
    }
    session.returning = false;
    const { winnerSeat, reason } = completion;
    const winner = winnerSeat === null ? null : session.seats[winnerSeat === "p1" ? 0 : 1];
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
    this.notify(() => session.onComplete(completion));
  }

  private noShow(session: Session<Input, State>): void {
    if (this.sessions.get(session.matchId) !== session || session.terminal) return;
    session.terminal = true;
    if (session.storage) this.enqueue(session);
    else this.publishTerminal(session, null);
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
