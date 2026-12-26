import type { AuthorityControls } from "@derasarium/shared";

export const BASE_CONTROL_KEYS = [
  "sessionId",
  "instanceId",
  "matchId",
  "gameId",
  "version",
  "nonce",
  "epoch",
  "seq",
  "snapshot",
] as const;

export class ControlGuard {
  seq = -1;
  tokens = 12;
  refill = 0;
  lastInput = -Infinity;

  validateAndConsume(p: AuthorityControls, now: number, snapshotTimes: Map<number, number>): void {
    if (!Number.isSafeInteger(p.seq) || p.seq <= this.seq) throw Error("INPUT_SEQUENCE");
    if (!Number.isSafeInteger(p.snapshot) || now - (snapshotTimes.get(p.snapshot) ?? -Infinity) > 500) {
      throw Error("INPUT_STALE");
    }
    this.tokens = Math.min(12, this.tokens + Math.max(0, now - this.refill) * 0.06);
    this.refill = now;
    if (this.tokens < 1) throw Error("INPUT_RATE");
  }

  commit(seq: number, now: number): void {
    this.tokens--;
    this.seq = seq;
    this.lastInput = now;
  }
}
