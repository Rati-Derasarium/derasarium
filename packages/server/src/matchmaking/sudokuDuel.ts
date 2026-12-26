import { randomInt } from "node:crypto";
import { raceDecided, sudokuFrame, sudokuScore, trySudokuEntry } from "../games/sudoku";
import { generatePuzzle, startGrid, type Grid } from "@derasarium/games/competitive-sudoku/rules";
import {
  SUDOKU_DUEL_VERSION, SUDOKU_DURATION_MS,
  type AuthorityControls, type AuthoritySnapshot,
} from "@derasarium/shared";

const keys = new Set(["sessionId", "instanceId", "matchId", "gameId", "version", "nonce",
  "epoch", "seq", "snapshot", "sudokuCell", "sudokuDigit"]);

function makeSeat(grid: Grid, now: number) {
  return {
    grid, epoch: 1, seq: 0, ready: false, tokens: 6, refillAt: now,
    frames: new Map<number, number>(),
  };
}

type Update = { frames: AuthoritySnapshot[]; done: boolean; timeout?: never } |
  { timeout: true; frames?: never; done?: never };

export class SudokuDuel {
  private readonly puzzle;
  private readonly seats;
  private start: number | null = null;
  private startAt: number | null = null;
  private done = false;
  private seq = 0;
  private lastFrame = -Infinity;
  private dirty = true;

  constructor(
    private readonly id: string,
    private readonly names: [string, string],
    private readonly created = performance.now(),
    privateSeed = randomInt(0x100000000),
  ) {
    // The public matched.seed is unrelated. Neither solution nor private seed goes on the wire.
    this.puzzle = generatePuzzle(privateSeed);
    this.seats = names.map(() => makeSeat(startGrid(this.puzzle), created));
  }

  rebind(index: number) {
    const seat = this.seats[index];
    if (!seat || this.done) return;
    seat.epoch++;
    seat.frames.clear();
    seat.seq = 0;
    if (this.start === null) seat.ready = false;
    this.dirty = true;
  }

  private finished(elapsed: number) {
    return raceDecided(this.seats[0].grid, this.seats[1].grid, elapsed);
  }

  accept(index: number, input: AuthorityControls, now = performance.now()) {
    const seat = this.seats[index];
    if (!seat || !input || this.done || seat.grid.solvedMs !== null ||
      input.matchId !== this.id || input.sessionId !== this.id || input.instanceId !== this.id ||
      input.gameId !== "competitive-sudoku" || input.version !== SUDOKU_DUEL_VERSION ||
      input.nonce !== "" || input.epoch !== seat.epoch || !Number.isSafeInteger(input.seq) ||
      input.seq <= seat.seq || Object.keys(input).some(k => !keys.has(k))) return false;
    const cited = seat.frames.get(input.snapshot);
    if (cited === undefined || now < cited || now - cited > 2000) return false;
    if (this.start === null) {
      if (input.sudokuCell !== undefined || input.sudokuDigit !== undefined || now - this.created >= 15000) return false;
      seat.ready = true;
      seat.seq = input.seq;
      return true;
    }
    const elapsed = Math.floor(now - this.start);
    if (cited < this.start || this.finished(elapsed) ||
      input.sudokuCell === undefined || input.sudokuDigit === undefined) return false;
    if (!trySudokuEntry(this.puzzle, seat, input.sudokuCell, input.sudokuDigit, elapsed, now)) return false;
    seat.seq = input.seq;
    this.dirty = true;
    return true;
  }

  advance(now = performance.now()): Update | undefined {
    if (this.done) return;
    const wall = Date.now();
    if (this.start === null) {
      if (this.seats.every(seat => seat.ready)) {
        this.start = now + 3000;
        this.startAt = wall + 3000;
        this.dirty = true;
      } else if (now - this.created >= 15000) {
        this.done = true;
        return { timeout: true };
      }
    }
    const active = this.start !== null && now >= this.start;
    const elapsed = active ? Math.min(SUDOKU_DURATION_MS, Math.floor(now - this.start!)) : 0;
    this.done = active && this.finished(elapsed);
    if (!this.done && !this.dirty && now - this.lastFrame < 100 && !(active && this.lastFrame < this.start!)) return;
    this.dirty = false;
    this.lastFrame = now;
    const seq = ++this.seq;
    const frames = this.seats.map((seat, i): AuthoritySnapshot => {
      for (const [n, t] of seat.frames) if (now - t > 2000) seat.frames.delete(n);
      seat.frames.set(seq, now);
      const grid = seat.grid;
      const rival = this.seats[1 - i].grid;
      const gameOver = this.done || grid.solvedMs !== null;
      return {
        sessionId: this.id, epoch: seat.epoch, createdAt: Math.round(wall + this.created - now),
        emittedAt: wall, serverTime: wall, seq, startAt: this.startAt,
        deadline: this.startAt === null ? null : this.startAt + SUDOKU_DURATION_MS,
        state: gameOver ? "COMPLETED" : active ? "ACTIVE" : "READY",
        tickCount: Math.floor(elapsed * 60 / 1000), ticksRemaining: Math.ceil((SUDOKU_DURATION_MS - elapsed) * 60 / 1000),
        score: sudokuScore(grid), gameOver, sudokuDuel: true,
        ...(active && { sudoku: sudokuFrame(this.puzzle, grid, elapsed, rival, this.names[1 - i]) }),
      };
    });
    return { frames, done: this.done };
  }
}
