export const RPS_GAME_ID = "rock-paper-scissors";
export const RPS_SIGNS = ["rock", "paper", "scissors"] as const;
export const RPS_TARGET_WINS = 3;
export const RPS_ROUND_DURATION_MS = 15_000;
export const RPS_MAX_ROUNDS = 12;
export const RPS_MAX_DURATION_MS = RPS_ROUND_DURATION_MS * RPS_MAX_ROUNDS;

export type RpsSign = (typeof RPS_SIGNS)[number];
export type RpsOutcome = "win" | "loss" | "tie";
export type RpsEndReason = "completed" | "round-limit" | "inactivity" | "forfeit" | "disconnect";

const beats: Record<RpsSign, RpsSign> = {
  rock: "scissors",
  paper: "rock",
  scissors: "paper",
};

export function rpsOutcome(a: RpsSign, b: RpsSign): RpsOutcome {
  if (a === b) return "tie";
  return beats[a] === b ? "win" : "loss";
}

export function isRpsSign(value: unknown): value is RpsSign {
  return RPS_SIGNS.some((sign) => sign === value);
}

export type RpsSyncPayload = { matchId: string };
export type RpsForfeitPayload = { matchId: string };
export type RpsSubmitPayload = { matchId: string; round: number; sign: RpsSign };

export type RpsRoundResult = {
  round: number;
  yourSign: RpsSign | null;
  opponentSign: RpsSign | null;
  outcome: RpsOutcome;
  reason: "choices" | "timeout";
};

export type RpsStatePayload = {
  matchId: string;
  round: number;
  serverTime: number;
  deadlineAt: number;
  /** Server time by which both players must reconnect after a restart. */
  resumeBy?: number;
  yourSign: RpsSign | null;
  opponentLocked: boolean;
  yourScore: number;
  opponentScore: number;
  lastRound: RpsRoundResult | null;
};

export type RpsEndedPayload = RpsStatePayload & {
  outcome: RpsOutcome;
  reason: RpsEndReason;
  winnerId: string | null;
};

export type RpsErrorCode = "MATCH_ENDED" | "NOT_A_PARTICIPANT" | "WRONG_ROUND" | "INVALID_SIGN" | "ALREADY_LOCKED";
export type RpsErrorPayload = { matchId: string; code: RpsErrorCode; message: string };
