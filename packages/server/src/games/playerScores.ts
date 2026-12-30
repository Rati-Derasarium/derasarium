import {
  SUDOKU_SCORE_BASE,
  LEXIDUEL_DURATION_MS,
  LEXIDUEL_GAME_ID,
  LEXIDUEL_MAX_GUESSES,
  MEMORY_HEIST_GAME_ID,
} from "@derasarium/shared";
import { memoryHeistCorrectAnswers } from "../../../../games/memory-heist/constants";
import { LEXIDUEL_SOLVE_SCORE_UNIT } from "../lexiduel/engine";
import { playerPoints } from "../spot/scoring";

type ScoreSource = "history" | "tournament-history" | "receipt";

// Read-only compatibility for archived matches and recovery of existing receipts.
// Legacy ranks mixed goals, saves and shot quality. Only marked tournament
// receipts contain an exact goal count.
const LEGACY_PENALTY_GAME_ID = "penalty-clash";
const LEGACY_PENALTY_GOALS_BASE = 1_000_000_000;

export function isLegacyScorelessReceipt(gameId: string, score: number | null): boolean {
  return gameId === LEGACY_PENALTY_GAME_ID && (score === 0 || score === LEGACY_PENALTY_GOALS_BASE);
}

/** Project a stored score for display after settlement, ranking, and best selection. */
export function displayGameScore(
  gameId: string,
  score: number | null,
  source: ScoreSource = "history",
): number | string | null {
  if (score === null) return null;

  switch (gameId) {
    case "competitive-sudoku":
      return score === 0 ? "Unsolved" : ((SUDOKU_SCORE_BASE - score) / 1000).toFixed(3) + "s";
    case MEMORY_HEIST_GAME_ID: {
      const correct = memoryHeistCorrectAnswers(score);
      return correct === null ? null : `${correct} correct`;
    }
    case LEXIDUEL_GAME_ID: {
      const solved = score >= LEXIDUEL_SOLVE_SCORE_UNIT;
      if (!solved) return `${score} letter ${score === 1 ? "point" : "points"}`;

      // A friend match can set its own attempt limit and clock. Archived
      // casual scores identify a solve, but those settings were not stored.
      if (source === "history") return "Solved";

      const guesses = LEXIDUEL_MAX_GUESSES + 1 - Math.floor(score / LEXIDUEL_SOLVE_SCORE_UNIT);
      const duration = LEXIDUEL_DURATION_MS - (score % LEXIDUEL_SOLVE_SCORE_UNIT);
      if (guesses < 1 || guesses > LEXIDUEL_MAX_GUESSES || duration < 0) return "Solved";
      const seconds = Number((duration / 1_000).toFixed(2));
      return `Solved in ${guesses} ${guesses === 1 ? "guess" : "guesses"} · ${seconds}s`;
    }
    case LEGACY_PENALTY_GAME_ID:
      return source !== "history" && score >= LEGACY_PENALTY_GOALS_BASE && score < 2 * LEGACY_PENALTY_GOALS_BASE
        ? score - LEGACY_PENALTY_GOALS_BASE
        : null;
    default:
      return source === "receipt" ? playerPoints(gameId, score) : score;
  }
}
