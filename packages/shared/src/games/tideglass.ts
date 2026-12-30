export const TIDEGLASS_GAME_ID = "tideglass" as const;
export const TIDEGLASS_DURATION_MS = 180_000;

export type TideglassSeat = "p1" | "p2";
export type TideglassPhase = "countdown" | "playing" | "ended";
export type TideglassEndReason = "completed" | "forfeit" | "disconnect";

/** Row-major cells on a hex grid with odd rows shifted right. */
export type TideglassPuzzle = {
  cols: number;
  rows: number;
  blocked: number[];
  pairs: { start: number; end: number; via: number[] }[];
};

export type TideglassSyncPayload = { matchId: string };
export type TideglassForfeitPayload = { matchId: string };
export type TideglassSubmitPayload = {
  matchId: string;
  round: number;
  paths: number[][];
};

export type TideglassStatePayload = {
  matchId: string;
  yourSeat: TideglassSeat;
  /** An empty board is sent outside active play. */
  puzzle: TideglassPuzzle;
  round: number;
  score: number;
  opponentScore: number;
  serverTimeMs: number;
  startsAtMs: number;
  endsAtMs: number;
  phase: TideglassPhase;
};

export type TideglassEndedPayload = {
  matchId: string;
  winnerSeat: TideglassSeat | null;
  reason: TideglassEndReason;
  scoreP1: number;
  scoreP2: number;
};

export type TideglassErrorCode =
  | "MATCH_ENDED"
  | "NOT_A_PARTICIPANT"
  | "NOT_STARTED"
  | "WRONG_ROUND"
  | "INVALID_SOLUTION";

export type TideglassErrorPayload = {
  matchId: string;
  code: TideglassErrorCode;
  message: string;
};
