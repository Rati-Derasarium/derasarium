import {
  adjustedMs, enterDigit, generatePuzzle, startGrid, type Grid, type Puzzle,
} from "@derasarium/games/competitive-sudoku/rules";
import {
  FIXED_TIMESTEP_SEC, SUDOKU_AUTHORITY_VERSION, SUDOKU_DURATION_MS, SUDOKU_PENALTY_MS,
  SUDOKU_SCORE_BASE, type SudokuSnapshot,
} from "@derasarium/shared";
import type { ServerGamePlugin } from "./contract";
import { BASE_CONTROL_KEYS, ControlGuard } from "./controlGuard";

interface Seat {
  grid: Grid;
  tokens: number;
  refillAt: number;
}

// Preserve the entry budget across controller changes. At ten entries per
// second even a full round of mistakes cannot exhaust SUDOKU_SCORE_BASE.
export function trySudokuEntry(puzzle: Puzzle, seat: Seat, cell: number, digit: number, elapsed: number, now: number) {
  seat.tokens = Math.min(6, seat.tokens + Math.max(0, now - seat.refillAt) / 100);
  seat.refillAt = now;
  if (seat.tokens < 1) return false;
  const grid = enterDigit(puzzle, seat.grid, cell, digit, elapsed);
  if (grid === seat.grid) return false;
  seat.tokens--;
  seat.grid = grid;
  return true;
}

export function raceDecided(a: Grid, b: Grid, elapsed: number) {
  if (elapsed >= SUDOKU_DURATION_MS) return true;
  const first = adjustedMs(a);
  const second = adjustedMs(b);
  // Keep the equal millisecond open so a draw is independent of arrival order.
  if (first !== null) return second !== null || elapsed + b.mistakes * SUDOKU_PENALTY_MS > first;
  return second !== null && elapsed + a.mistakes * SUDOKU_PENALTY_MS > second;
}

export function sudokuScore(grid: Grid) {
  const time = adjustedMs(grid);
  return time === null ? 0 : SUDOKU_SCORE_BASE - time;
}

export function sudokuFrame(puzzle: Puzzle, grid: Grid, elapsedMs: number, rival: Grid, name: string): SudokuSnapshot {
  return {
    givens: puzzle.givens.slice(), board: grid.board.slice(), mistakes: grid.mistakes,
    solvedMs: grid.solvedMs, elapsedMs,
    opponent: { name, filled: rival.board.filter(Boolean).length, mistakes: rival.mistakes, solvedMs: rival.solvedMs },
  };
}

class SudokuState implements Seat {
  readonly puzzle: Puzzle;
  grid: Grid;
  tokens = 6;
  refillAt = 0;
  readonly guard = new ControlGuard();
  ticks = 0;
  startMono = 0;
  durationMs = SUDOKU_DURATION_MS;
  rival: () => Grid;
  rivalName = "Rival";

  constructor(seed: number) {
    this.puzzle = generatePuzzle(seed);
    this.grid = startGrid(this.puzzle);
    const initial = this.grid;
    this.rival = () => initial;
  }
}

export function startSudokuRace(a: unknown, b: unknown, rivalName: string, startMono: number, capTicks: number) {
  if (!(a instanceof SudokuState) || !(b instanceof SudokuState)) throw Error("INVALID_SUDOKU_STATE");
  a.rival = () => b.grid;
  a.rivalName = rivalName;
  a.startMono = startMono;
  a.durationMs = Math.min(SUDOKU_DURATION_MS, Math.round(capTicks * FIXED_TIMESTEP_SEC * 1000));
}

export const sudokuServerPlugin: ServerGamePlugin<SudokuState> = {
  gameId: "competitive-sudoku",
  authorityVersion: SUDOKU_AUTHORITY_VERSION,
  allowedControlKeys: [...BASE_CONTROL_KEYS, "sudokuCell", "sudokuDigit"],
  defaultReferenceEntryMinor: 400,

  createState: seed => new SudokuState(seed),

  applyInput(state, controls, now, snapshots) {
    state.guard.validateAndConsume(controls, now, snapshots);
    const cited = snapshots.get(controls.snapshot)!;
    if (cited < state.startMono || cited > now) throw Error("INPUT_STALE");
    // Compare the exact server arrival millisecond, even between fixed ticks.
    const elapsed = Math.floor(now - state.startMono);
    if (state.grid.solvedMs !== null || elapsed >= state.durationMs ||
        raceDecided(state.grid, state.rival(), elapsed)) throw Error("NOT_ACTIVE");
    const { sudokuCell: cell, sudokuDigit: digit } = controls;
    if (cell !== undefined || digit !== undefined) {
      if (cell === undefined || digit === undefined || !Number.isInteger(cell) || cell < 0 || cell >= 36 ||
          !Number.isInteger(digit) || digit < 1 || digit > 6) throw Error("INPUT_SHAPE");
      // A second tap before the next snapshot cannot change a locked square.
      if (!state.grid.board[cell] && !trySudokuEntry(state.puzzle, state, cell, digit, elapsed, now)) throw Error("INPUT_RATE");
    }
    state.guard.commit(controls.seq, now);
  },

  tick(state) {
    state.ticks++;
    return false;
  },
  getScore: state => sudokuScore(state.grid),
  getTickCount: state => state.ticks,
  isFinished(state, capTicks) {
    const elapsed = Math.floor(state.ticks * FIXED_TIMESTEP_SEC * 1000);
    return state.ticks >= capTicks || state.grid.solvedMs !== null || raceDecided(state.grid, state.rival(), elapsed);
  },

  serializeSnapshot(state, base) {
    const frame = { ...base, score: 0, gameOver: state.grid.solvedMs !== null ||
      base.state === "COMPLETED" || base.state === "FORFEITED" || base.state === "VOIDED" };
    if (base.startAt === null || base.serverTime < base.startAt) return frame;
    const elapsed = Math.min(state.durationMs, base.serverTime - base.startAt);
    frame.sudoku = sudokuFrame(state.puzzle, state.grid, elapsed, state.rival(), state.rivalName);
    frame.ticksRemaining = Math.ceil((state.durationMs - elapsed) / (FIXED_TIMESTEP_SEC * 1000));
    return frame;
  },

  resetControls(state, resetSession) {
    if (resetSession) {
      state.guard.seq = -1;
      state.guard.lastInput = -Infinity;
    }
  },
  getLastInputAt: state => state.guard.lastInput,
  resolveTie: () => null,
};
